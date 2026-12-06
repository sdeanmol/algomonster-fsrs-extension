/**
 * @file features/tracker/scheduler/fsrsOptimizer.ts
 * @description WebAssembly/WASI optimizer binding for training personalized FSRS parameters from card review history.
 * Utilizes `@open-spaced-repetition/binding` to compute optimized 17-parameter weights vectors.
 * 
 * Context: Runs in standalone options or web worker context during background weight optimization.
 * 
 * Key Exports:
 * - `WasmBinding`: Interface describing constructor and function signatures from the WASI binary.
 * - `EligibilityResult`: Metric interface representing review history volume and readiness.
 * - `FsrsOptimizer`: Optimizer class coordinating training set preparation, WASM worker execution, and progress reporting.
 */

import type { FSRSBindingReview, FSRSBindingItem, computeParameters } from '@open-spaced-repetition/binding';
import { initOptimizer } from '@open-spaced-repetition/binding/dynamic-wasi';
import { Rating, dateDiffInDays } from 'ts-fsrs';
import { Card } from '../../../types/domain';
import { OPTIMIZER_DEFAULT_THRESHOLD, OPTIMIZER_MAX_TRAINING_CARDS, DEFAULT_FSRS_REQUEST_RETENTION } from '../../common/constants';
import { Logger } from '@common/logger';
import {
    EligibilityResult,
    computeOptimizerEligibility,
    extractValidReviewLogs
} from './fsrsEligibility';

export type { EligibilityResult };
export { computeOptimizerEligibility, extractValidReviewLogs };

/**
 * Shape of the initialized WebAssembly WASI module binding.
 */
export interface WasmBinding {
    /** Constructor for individual review log items accepted by the WASM optimizer. */
    FSRSBindingReview: new (rating: number, deltaT: number) => FSRSBindingReview;
    /** Constructor for grouped card review sequences accepted by the WASM optimizer. */
    FSRSBindingItem: new (reviews: FSRSBindingReview[]) => FSRSBindingItem;
    /** Calculation method computing optimal weights from training items. */
    computeParameters: typeof computeParameters;
}

let _bindingInstance: WasmBinding | null = null;

const wasmUrl = new URL('@open-spaced-repetition/binding-wasm32-wasi/fsrs-binding.wasm32-wasi.wasm', import.meta.url);

/**
 * Lazily loads and instantiates the WebAssembly WASI optimizer worker.
 * 
 * @async
 * @returns {Promise<WasmBinding>} The initialized WASM binding instance.
 */
async function getBinding(): Promise<WasmBinding> {
    if (!_bindingInstance) {
        _bindingInstance = await initOptimizer({
            wasm: wasmUrl as unknown as string,
            worker: () => new Worker(new URL('@open-spaced-repetition/binding-wasm32-wasi/wasi-worker-browser.mjs', import.meta.url))
        }) as WasmBinding;
    }
    return _bindingInstance;
}

/**
 * WebAssembly-based parameter optimizer for personalized FSRS weights.
 */
export class FsrsOptimizer {
    /** Number of training epochs to run. */
    epochs: number;

    /**
     * Initializes default training hyper-parameters.
     */
    constructor() {
        this.epochs = 50;
    }

    /**
     * Evaluates card collection history to determine if enough multi-review items exist to train weights.
     * 
     * @param {Card[]} history - Array of study cards to evaluate.
     * @param {number} [threshold=OPTIMIZER_DEFAULT_THRESHOLD] - Target review threshold.
     * @returns {EligibilityResult} Eligibility metrics and card count.
     */
    computeEligibility(history: Card[], threshold: number = OPTIMIZER_DEFAULT_THRESHOLD): EligibilityResult {
        return computeOptimizerEligibility(history, threshold);
    }

    /**
     * Prepares review logs and executes the WebAssembly optimizer to calculate personalized weights.
     * 
     * @async
     * @param {Card[]} history - Full array of user cards containing review logs.
     * @param {number[]} currentWeights - Current 17- or 21-parameter weights baseline.
     * @param {number} [targetRetention=DEFAULT_FSRS_REQUEST_RETENTION] - Target memory retention probability.
     * @param {((current: number, total: number) => void) | null} [onProgress=null] - Optional progress notification callback.
     * @returns {Promise<number[]>} Array of optimized weights (17 or 21 parameters).
     * @throws {Error} If WASM compilation or optimization times out or fails.
     */
    async trainWeights(
        history: Card[],
        currentWeights: number[],
        targetRetention: number = DEFAULT_FSRS_REQUEST_RETENTION,
        onProgress: ((current: number, total: number) => void) | null = null
    ): Promise<number[]> {
        if (!history || history.length === 0) return currentWeights;

        let trainSet: FSRSBindingItem[] = [];
        try {
            const binding = await getBinding();
            Logger.debug('FSRS', 'WASM optimizer binding initialized successfully');

            for (const card of history) {
                const validReviews = extractValidReviewLogs(card.historyLog);
                if (validReviews.length < 2) continue;

                const bindingReviews: FSRSBindingReview[] = [];
                let firstValidDeltaTIndex = -1;

                for (let index = 0; index < validReviews.length; index++) {
                    const curr = validReviews[index];
                    // First review MUST have deltaT = 0; subsequent reviews compute elapsed days
                    const deltaT = index === 0
                        ? 0
                        : Math.max(0, dateDiffInDays(new Date(validReviews[index - 1].date), new Date(curr.date)));

                    if (deltaT > 0 && firstValidDeltaTIndex === -1) {
                        firstValidDeltaTIndex = index;
                    }

                    bindingReviews.push(new binding.FSRSBindingReview(curr.rating, deltaT) as FSRSBindingReview);

                    // Emit one FSRSBindingItem per review prefix (lengths 2..N) once deltaT > 0 is present
                    // so fsrs-rs pre-training has 2-review items as well as longer sequences.
                    if (index >= 1 && firstValidDeltaTIndex !== -1) {
                        trainSet.push(new binding.FSRSBindingItem(bindingReviews.slice(0, index + 1)) as FSRSBindingItem);
                    }
                }
            }

            if (trainSet.length === 0) {
                Logger.warn('FSRS', 'Skipping WASM optimization because trainSet is empty (requires cards with deltaT > 0).');
                return currentWeights;
            }

            // Cap the trainSet to a maximum limit to prevent WASM OOM or extreme timeouts
            if (trainSet.length > OPTIMIZER_MAX_TRAINING_CARDS) {
                Logger.info('FSRS', `Limiting train set from ${trainSet.length} to ${OPTIMIZER_MAX_TRAINING_CARDS} items for stability.`);
                trainSet = trainSet.slice(0, OPTIMIZER_MAX_TRAINING_CARDS);
            }

            Logger.info('FSRS', `Training WASM optimizer on ${trainSet.length} review items...`);

            const optimizedWeights = await binding.computeParameters(trainSet, {
                modelVersion: 'FSRS-6',
                enableShortTerm: false,
                timeout: 60000,
                progress: (current: number, total: number) => {
                    if (onProgress) onProgress(current, total);
                }
            });

            Logger.info('FSRS', 'WASM Optimizer success. New weights:', optimizedWeights);
            return optimizedWeights;
        } catch (e) {
            const errorMessage = e instanceof Error ? e.message : String(e);
            if (errorMessage.includes('NotEnoughData')) {
                Logger.error(
                    'FSRS',
                    `WASM training failed: ${errorMessage} (insufficient multi-review history with follow-up intervals; falling back to fast optimizer)`,
                    { error: e, trainSetSize: trainSet.length }
                );
            } else {
                Logger.error('FSRS', `WASM training failed: ${errorMessage}`, { error: e });
            }
            // Re-throw error so caller can trigger fallback fast optimizer
            throw e;
        }
    }
}

export default FsrsOptimizer;

if (typeof window !== 'undefined') {
    (window as unknown as { FsrsOptimizer?: typeof FsrsOptimizer }).FsrsOptimizer = FsrsOptimizer;
}
