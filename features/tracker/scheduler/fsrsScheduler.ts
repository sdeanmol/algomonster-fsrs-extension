/**
 * @file features/tracker/scheduler/fsrsScheduler.ts
 * @description Concrete implementation of the Free Spaced Repetition Scheduler (FSRS) algorithm.
 * Extends the abstract Scheduler base class to provide mathematically precise card
 * stability, difficulty, retrievability, and scheduled review intervals using ts-fsrs.
 * 
 * Context: Shared scheduling module used across background workers, content scripts, and dashboard UI.
 * 
 * Key Exports:
 * - `FsrsScheduler`: Concrete spaced repetition scheduler implementing FSRS-4.5 mathematics,
 *   algorithmic debouncing (< 1m window), rating correction rollbacks, and memory retrievability calculations.
 */

import {
    defineScheduler,
    dateChrono,
    Rating,
    State,
    checkParameters,
    defaultLearningSteps,
    defaultRelearningSteps,
    DEFAULT_MAXIMUM_INTERVAL,
    schedulerDesiredRetentionMiddleware,
    schedulerFuzzingMiddleware,
    schedulerStatsMiddleware,
    schedulerScheduledDaysMiddleware,
    schedulerLearningStepsMiddleware,
    schedulerMaximumIntervalMiddleware,
    schedulerMonotonicIntervalMiddleware
} from 'ts-fsrs';
import {
    FSRS6Model,
    migrateFSRS6Parameters,
    forgettingCurve as forgetting_curve
} from 'ts-fsrs/models/fsrs-6';
import { getLastReviewDate } from '../../common/utils/cardUtils';
import { Card, FSRSParameters, ReviewLog } from '../../../types/domain';
import {
    DEFAULT_FSRS_W,
    DEFAULT_FSRS_DECAY,
    DEFAULT_FSRS_FACTOR,
    DEFAULT_FSRS_REQUEST_RETENTION,
    HIGH_DIFFICULTY_THRESHOLD,
    GRADUATED_STABILITY_THRESHOLD,
    ALGORITHMIC_DEBOUNCE_WINDOW_MS
} from '../../common/constants';
import AbstractScheduler from './scheduler';
import { Logger } from '../../common/logger';

/**
 * Minimal logger interface for scheduler event debugging.
 */
interface AppLogger {
    debug(category: string, message: string, data?: unknown): void;
    info(category: string, message: string, data?: unknown): void;
    error(category: string, message: string, data?: unknown): void;
}

function getLogger(): AppLogger {
    return Logger;
}

/**
 * Optional cognitive/diagnostic metadata attached to a review log entry.
 */
export interface ReviewLogMetadata {
    /** Diagnostic failure mode recorded when rating Again or Hard */
    lapseReason?: string;
    /** Optional short diagnostic note explaining what went wrong on a lapse */
    lapseNote?: string;
    /** Pre-reveal metacognitive confidence rating (1=Low, 2=Medium, 3=High) */
    preConfidence?: 1 | 2 | 3;
}

const fsrs6SchedulerDefinition = defineScheduler({
    model: FSRS6Model,
    chrono: dateChrono,
})
    .use(schedulerDesiredRetentionMiddleware)
    .use(schedulerFuzzingMiddleware)
    .use(schedulerStatsMiddleware)
    .use(schedulerScheduledDaysMiddleware)
    .use(schedulerLearningStepsMiddleware)
    .use(schedulerMaximumIntervalMiddleware)
    .use(schedulerMonotonicIntervalMiddleware);

const elapsedDaysChrono = dateChrono.create({ config: { fractionalDays: true } });

function createFsrs6Scheduler(weights: number[] | undefined, desiredRetention: number) {
    return fsrs6SchedulerDefinition.create({
        config: {
            weights: migrateFSRS6Parameters(weights ? Array.from(weights) : undefined),
            desiredRetention,
            enableFuzz: false,
            enableShortTerm: true,
            learningSteps: Array.from(defaultLearningSteps),
            relearningSteps: Array.from(defaultRelearningSteps),
            numRelearningSteps: defaultRelearningSteps.length,
            maximumInterval: DEFAULT_MAXIMUM_INTERVAL,
            fractionalDays: false,
        }
    });
}

function stateToScheduleStatus(state: State): 'new' | 'learning' | 'review' {
    switch (state) {
        case State.Learning:
        case State.Relearning:
            return 'learning';
        case State.Review:
            return 'review';
        case State.New:
        default:
            return 'new';
    }
}

/**
 * Concrete FSRS scheduling algorithm engine wrapping `ts-fsrs`.
 */
function isValidWeightsArray(w: unknown): w is number[] {
    if (!Array.isArray(w)) return false;
    try {
        checkParameters(w);
        return true;
    } catch {
        return false;
    }
}

export class FsrsScheduler extends AbstractScheduler {
    /** 17-parameter weights vector defining initial stability, difficulty, and recall dynamics. */
    public w: number[];
    /** Power-law memory decay constant. */
    public decay: number;
    /** Power-law retrievability scaling factor. */
    public factor: number;
    /** Desired target recall probability (e.g. 0.90 for 90%). */
    public requestRetention: number;
    public hasCustomWeights: boolean;

    /**
     * Initializes the FSRS scheduler with standard FSRS-4.5 weights and constants.
     * 
     * @param {Partial<FSRSParameters> | null} [params=null] - Optional override parameters.
     */
    constructor(params: Partial<FSRSParameters> | null = null) {
        super();
        this.w = [...DEFAULT_FSRS_W];
        this.decay = DEFAULT_FSRS_DECAY;
        this.factor = DEFAULT_FSRS_FACTOR;
        this.requestRetention = DEFAULT_FSRS_REQUEST_RETENTION; // Target memory retention rate
        this.hasCustomWeights = false;

        if (params) {
            if (isValidWeightsArray(params.w)) {
                this.w = params.w;
                this.hasCustomWeights = true;
            }
            if (params.decay !== undefined && !isNaN(Number(params.decay))) {
                this.decay = parseFloat(String(params.decay));
            }
            if (params.factor !== undefined && !isNaN(Number(params.factor))) {
                this.factor = parseFloat(String(params.factor));
            }
            if (params.requestRetention !== undefined && !isNaN(Number(params.requestRetention))) {
                this.requestRetention = parseFloat(String(params.requestRetention));
            }
        }
    }

    /**
     * Initializes a new problem flashcard conforming to standard FSRS state schema.
     * 
     * @param {string} [problemTitle=''] - Name of the algorithmic problem.
     * @param {string} [problemUrl=''] - Canonical problem URL.
     * @param {string} [textRead=''] - Extracted text or summary context.
     * @param {string} [approach=''] - User solution notes.
     * @param {string[]} [tags=[]] - Topic classification tags.
     * @returns {Card} New card instance initialized with empty FSRS metrics.
     */
    createCard(problemTitle: string = '', problemUrl: string = '', textRead: string = '', approach: string = '', tags: string[] = []): Card {
        const logger = getLogger();
        if (logger) {
            logger.debug('FSRS', 'Creating new card', { problemTitle, problemUrl });
        }
        const now = new Date();

        // ts-fsrs v6 scheduler.newCard() scaffolds the standard FSRS structure
        const scheduler = createFsrs6Scheduler(this.hasCustomWeights ? this.w : undefined, this.requestRetention);
        const emptyCard = scheduler.newCard({ now });

        return {
            id: Date.now().toString(),
            problemTitle,
            problemUrl,
            textRead,
            approach,
            tags,
            historyLog: [{ rating: Rating.Manual, date: now.getTime() }],

            // FSRS standardized schema fields:
            due: emptyCard.dueAt.getTime(),
            stability: emptyCard.stability,
            difficulty: emptyCard.difficulty,
            elapsed_days: 0,
            scheduled_days: emptyCard.scheduledDays,
            learning_steps: emptyCard.learningStep ?? 0,
            reps: emptyCard.reps,
            lapses: emptyCard.lapses,
            state: emptyCard.state,
            last_review: emptyCard.lastReviewAt ? emptyCard.lastReviewAt.getTime() : null
        };
    }

    /**
     * Primary entry point for reviewing a card. Coordinates rapid re-review debouncing,
     * historical logging with pre-state snapshots, and ts-fsrs mathematical calculation.
     * 
     * @param {Card} card - Target card being reviewed.
     * @param {Rating | number} [rating=Rating.Good] - Recall score (1: Again, 2: Hard, 3: Good, 4: Easy).
     * @param {number[] | null} [customWeights=null] - Optional 17-parameter weights override.
     * @param {number} [now=Date.now()] - Timestamp of the review.
     * @param {number | null} [timeTaken=null] - Optional elapsed active review duration in milliseconds.
     * @param {ReviewLogMetadata} [metadata] - Optional diagnostic lapse reason and pre-reveal confidence.
     * @returns {Card} New card instance updated with recalculated FSRS metrics and scheduled due timestamp.
     * @throws {Error} If `card` argument is missing.
     */
    reviewCard(
        card?: Card,
        rating: Rating | number = Rating.Good,
        customWeights: number[] | null = null,
        now: number = Date.now(),
        timeTaken: number | null = null,
        metadata?: ReviewLogMetadata
    ): Card {
        if (!card) {
            throw new Error("Card is required for reviewCard");
        }
        const logger = getLogger();
        if (logger) {
            logger.debug('FSRS', `Reviewing card: ${card.problemTitle} with rating ${rating}`);
        }

        // Step 1: Retrieve the timestamp of the last actual review (ignoring creation events)
        const lastReview = getLastReviewDate(card);

        // Step 2: Check for rapid re-review algorithmic debouncing (< 1 minute window).
        // If debounced or corrected within 1 minute, _handleAlgorithmicDebounce returns the updated card directly.
        const debouncedCard = this._handleAlgorithmicDebounce(card, rating, customWeights, now, timeTaken, lastReview, metadata);
        if (debouncedCard) {
            return debouncedCard;
        }

        // Step 3: Prepare a new card instance and record the review entry with pre-state metrics in historyLog
        const newCard: Card = { ...card };
        newCard.previousDue = card.due;
        newCard.historyLog = newCard.historyLog ? [...newCard.historyLog] : [];
        newCard.historyLog.push(this._createReviewLogEntry(card, rating, now, timeTaken, metadata));

        // Step 4: Compute next FSRS state metrics (stability, difficulty, reps, lapses, due date) using ts-fsrs
        try {
            const nextFsrsMetrics = this._computeNextFsrsState(card, rating, customWeights, now, lastReview);
            Object.assign(newCard, nextFsrsMetrics);
            return newCard;
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            if (logger) logger.error('FSRS', `Error reviewing card ${card.id}: ${errorMessage}`, { cardId: card.id, rating, err });
            throw err;
        }
    }

    /**
     * Handles algorithmic debouncing if a card is reviewed repeatedly within the debounce window (< 1 min).
     * 
     * - Case 1 (Duplicate Rating): If the user submits the exact same rating within 1 minute (e.g. key mashing),
     *   the duplicate calculation is suppressed and historyLog length remains unchanged (duration is accumulated).
     * - Case 2 (Corrected Rating): If the user changes their rating within 1 minute (e.g. Good -> Again),
     *   the previous review log entry is popped, card state is restored from its preState snapshot, and FSRS is
     *   recalculated using the updated rating choice.
     * 
     * Returns a new Card instance if handled by debouncing, or null if standard review execution should continue.
     */
    private _handleAlgorithmicDebounce(
        card: Card,
        rating: Rating | number,
        customWeights: number[] | null,
        now: number,
        timeTaken: number | null,
        lastReview: number | null,
        metadata?: ReviewLogMetadata
    ): Card | null {
        // Step 2a: Bypass debouncing if card has never been reviewed or review occurred outside the 1-minute window
        if (lastReview === null || (now - lastReview) >= ALGORITHMIC_DEBOUNCE_WINDOW_MS) {
            return null;
        }

        if (!card.historyLog || card.historyLog.length === 0) {
            return null;
        }

        // Step 2b: Inspect the most recent history log entry
        const lastLog = card.historyLog[card.historyLog.length - 1];
        let lastRating: number | null = null;
        if (typeof lastLog === 'object' && lastLog !== null && 'rating' in lastLog) {
            lastRating = Number(lastLog.rating);
        } else if (typeof lastLog === 'number') {
            lastRating = lastLog;
        }

        // Step 2c: Ensure debouncing ONLY applies to actual reviews (ratings 1..4), NOT card creation (rating 0 / Rating.Manual)
        if (lastRating === null || lastRating < Rating.Again || lastRating > Rating.Easy) {
            return null;
        }

        const logger = getLogger();

        // Step 2d: Case 1 - Identical rating submitted within 1 minute (rapid button/key mashing).
        // Suppress duplicate FSRS state calculation and append timeTaken duration to existing log entry if applicable.
        if (lastRating === rating) {
            if (logger) {
                logger.debug('FSRS', `Algorithmic Debounce: Suppressing duplicate rapid review rating (${rating}) for card ${card.id}`);
            }
            const sanitizedMeta = this._sanitizeReviewMetadata(metadata);
            const hasMetaUpdate = sanitizedMeta.lapseReason !== undefined
                || sanitizedMeta.lapseNote !== undefined
                || sanitizedMeta.preConfidence !== undefined;
            if ((timeTaken !== null || hasMetaUpdate) && typeof lastLog === 'object' && lastLog !== null) {
                const updatedCard = { ...card };
                const updatedLog: ReviewLog = {
                    ...lastLog,
                    ...(timeTaken !== null ? { duration: ((lastLog.duration as number) || 0) + timeTaken } : {}),
                    ...(sanitizedMeta.lapseReason !== undefined ? { lapseReason: sanitizedMeta.lapseReason } : {}),
                    ...(sanitizedMeta.lapseNote !== undefined ? { lapseNote: sanitizedMeta.lapseNote } : {}),
                    ...(sanitizedMeta.preConfidence !== undefined ? { preConfidence: sanitizedMeta.preConfidence } : {})
                };
                updatedCard.historyLog = [...(card.historyLog.slice(0, -1)), updatedLog];
                return updatedCard;
            }
            return card;
        }

        // Step 2e: Case 2 - Corrected rating within 1 minute (e.g. user mis-clicked Good and changes to Again).
        // Remove the temporary review log entry, revert card metrics to preState, and re-run reviewCard with new rating.
        if (logger) {
            logger.debug('FSRS', `Algorithmic Debounce: Correcting rating from ${lastRating} to ${rating} for card ${card.id}`);
        }

        const historyLogWithoutLast = card.historyLog.slice(0, -1);
        const baseCard: Card = {
            ...card,
            historyLog: historyLogWithoutLast
        };

        // Restore exact preState snapshot metrics if available on the last log entry
        if (typeof lastLog === 'object' && lastLog !== null && 'preState' in lastLog && lastLog.preState) {
            const ps = lastLog.preState as Record<string, unknown>;
            if (typeof ps.stability === 'number') baseCard.stability = ps.stability;
            if (typeof ps.difficulty === 'number') baseCard.difficulty = ps.difficulty;
            if (typeof ps.reps === 'number') baseCard.reps = ps.reps;
            if (typeof ps.lapses === 'number') baseCard.lapses = ps.lapses;
            if (typeof ps.state === 'number' && ps.state >= State.New && ps.state <= State.Relearning) {
                baseCard.state = ps.state as State;
            }
            if (typeof ps.due === 'number') baseCard.due = ps.due;
            baseCard.last_review = typeof ps.last_review === 'number' ? ps.last_review : null;
            if (typeof ps.elapsed_days === 'number') baseCard.elapsed_days = ps.elapsed_days;
            if (typeof ps.scheduled_days === 'number') baseCard.scheduled_days = ps.scheduled_days;
            if (typeof ps.learning_steps === 'number') baseCard.learning_steps = ps.learning_steps;
        } else {
            // Fallback for legacy logs without preState: resolve last review date from previous history entry
            let priorReviewDate: number | null = null;
            if (historyLogWithoutLast.length > 0) {
                const priorLog = historyLogWithoutLast[historyLogWithoutLast.length - 1];
                priorReviewDate = typeof priorLog === 'object' && priorLog !== null ? (priorLog.date as number) : (typeof priorLog === 'number' ? priorLog : null);
            }
            baseCard.last_review = priorReviewDate;
        }

        // Re-execute reviewCard starting from restored baseCard state with the newly selected rating
        return this.reviewCard(baseCard, rating, customWeights, now, timeTaken, metadata);
    }

    private _sanitizeReviewMetadata(metadata?: ReviewLogMetadata): ReviewLogMetadata {
        if (!metadata) return {};
        const result: ReviewLogMetadata = {};
        if (typeof metadata.lapseReason === 'string' && metadata.lapseReason.trim()) {
            result.lapseReason = metadata.lapseReason.trim();
        }
        if (typeof metadata.lapseNote === 'string' && metadata.lapseNote.trim()) {
            result.lapseNote = metadata.lapseNote.trim().slice(0, 280);
        }
        if (metadata.preConfidence === 1 || metadata.preConfidence === 2 || metadata.preConfidence === 3) {
            result.preConfidence = metadata.preConfidence;
        }
        return result;
    }

    /**
     * Constructs a review history log entry containing rating, date, duration, optional metadata, and preState snapshot.
     * Storing preState allows seamless rollbacks/corrections if a user changes their rating within 1 minute.
     */
    private _createReviewLogEntry(
        card: Card,
        rating: Rating | number,
        now: number,
        timeTaken: number | null,
        metadata?: ReviewLogMetadata
    ): ReviewLog {
        const logEntry: ReviewLog = {
            rating,
            date: now,
            preState: {
                stability: card.stability,
                difficulty: card.difficulty,
                reps: card.reps,
                lapses: card.lapses,
                state: card.state,
                due: card.due,
                last_review: card.last_review ?? null,
                elapsed_days: card.elapsed_days ?? 0,
                scheduled_days: card.scheduled_days ?? 0,
                learning_steps: card.learning_steps ?? 0
            }
        };
        if (timeTaken !== null) {
            logEntry.duration = timeTaken;
        }
        const sanitizedMeta = this._sanitizeReviewMetadata(metadata);
        if (sanitizedMeta.lapseReason !== undefined) {
            logEntry.lapseReason = sanitizedMeta.lapseReason;
        }
        if (sanitizedMeta.lapseNote !== undefined) {
            logEntry.lapseNote = sanitizedMeta.lapseNote;
        }
        if (sanitizedMeta.preConfidence !== undefined) {
            logEntry.preConfidence = sanitizedMeta.preConfidence;
        }
        return logEntry;
    }

    /**
     * Executes ts-fsrs calculation to determine updated stability, difficulty, retrievability, and due date.
     */
    private _computeNextFsrsState(
        card: Card,
        rating: Rating | number,
        customWeights: number[] | null,
        now: number,
        lastReview: number | null
    ): Partial<Card> {
        // Use custom tag/topic weights if provided, otherwise default to scheduler weights
        const w = isValidWeightsArray(customWeights) ? customWeights : this.w;
        const scheduler = createFsrs6Scheduler(w, this.requestRetention);

        // Convert stored card state into ts-fsrs v6 card interface
        const cardExt = card as Card & { scheduledDays?: number; learningSteps?: number };
        const state = (card.state ?? State.New) as State;
        const v6Card = {
            cardId: card.id || 'card',
            dueAt: new Date(card.due),
            stability: card.stability,
            difficulty: card.difficulty,
            scheduledDays: card.scheduled_days !== undefined ? card.scheduled_days : (cardExt.scheduledDays || 0),
            learningStep: card.learning_steps !== undefined ? card.learning_steps : (cardExt.learningSteps || 0),
            reps: card.reps,
            lapses: card.lapses,
            state,
            scheduleStatus: stateToScheduleStatus(state),
            lastReviewAt: lastReview ? new Date(lastReview) : null
        };

        // Invoke ts-fsrs v6 review() algorithm
        const result = scheduler.review({
            card: v6Card,
            now: new Date(now),
            grade: rating as 1 | 2 | 3 | 4
        });
        const elapsedDays = lastReview
            ? Math.floor(Math.max(0, elapsedDaysChrono.difference(new Date(lastReview), new Date(now))))
            : 0;

        // Map computed ts-fsrs output card metrics back to serializable partial Card fields
        return {
            due: result.card.dueAt.getTime(),
            stability: result.card.stability,
            difficulty: result.card.difficulty,
            elapsed_days: elapsedDays,
            scheduled_days: result.card.scheduledDays,
            learning_steps: result.card.learningStep,
            reps: result.card.reps,
            lapses: result.card.lapses,
            state: result.card.state,
            last_review: result.card.lastReviewAt ? result.card.lastReviewAt.getTime() : null
        };
    }



    /**
     * Calculates the card's current recall probability (0.0 to 1.0) using ts-fsrs formula.
     * 
     * @param {Card} [card] - Target card.
     * @param {number} [now=Date.now()] - Current evaluation timestamp.
     * @returns {number} Retrievability probability between 0.0 and 1.0.
     */
    getRetrievability(card?: Card, now: number = Date.now()): number {
        if (!card) return 0;
        const logger = getLogger();
        try {
            const lastReview = getLastReviewDate(card);

            if (card.stability <= 0 || !lastReview || card.state === State.New || !Number.isFinite(card.due)) {
                return 0;
            }

            const scheduler = createFsrs6Scheduler(
                this.hasCustomWeights ? this.w : undefined,
                this.requestRetention
            );
            const elapsedDays = Math.floor(Math.max(0, elapsedDaysChrono.difference(new Date(lastReview), new Date(now))));
            return scheduler.model.forgettingCurve(
                { stability: card.stability, difficulty: card.difficulty },
                elapsedDays
            ) || 0;
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            if (logger) logger.error('FSRS', `Error calculating retrievability for card ${card.id}: ${errorMessage}`, { cardId: card.id, err });
            // Comment: Non-fatal calculation failure, return 0 fallback retrievability
            return 0;
        }
    }

    /**
     * Estimates theoretical retrievability across a given elapsed time span using FSRS power-law forgetting formula:
     * `R = (1 + factor * elapsedDays / stability) ^ decay`.
     * 
     * @param {number} [stability=0] - Current memory stability in days.
     * @param {number} [elapsedDays=0] - Number of days since last review.
     * @returns {number} Retrievability estimate between 0.0 and 1.0.
     */
    getProjectedRetrievability(stability: number = 0, elapsedDays: number = 0): number {
        if (stability <= 0) return 0;
        return forgetting_curve(this.decay, elapsedDays, stability);
    }

    /**
     * Retrieves the configured request retention probability for this scheduler instance.
     * 
     * @returns {number} Retention rate (e.g., 0.90).
     */
    getDefaultRequestRetention(): number {
        return this.requestRetention;
    }

    /**
     * Checks if a card's difficulty exceeds the high difficulty threshold (>= 7.0).
     * 
     * @param {Card} [card] - Target card.
     * @returns {boolean} True if difficulty is high.
     */
    isHighDifficulty(card?: Card): boolean {
        if (!card) return false;
        return card.difficulty >= HIGH_DIFFICULTY_THRESHOLD;
    }

    /**
     * Checks if a card has graduated into the standard Review state with stability exceeding the threshold (> 21 days).
     * 
     * @param {Card} [card] - Target card.
     * @returns {boolean} True if card is graduated.
     */
    isGraduated(card?: Card): boolean {
        if (!card) return false;
        return card.state === State.Review && card.stability > GRADUATED_STABILITY_THRESHOLD;
    }

    /**
     * Resets FSRS weights and parameters back to algorithmic defaults.
     * 
     * @returns {void}
     */
    resetConfiguration(): void {
        this.w = [...DEFAULT_FSRS_W];
        this.decay = DEFAULT_FSRS_DECAY;
        this.factor = DEFAULT_FSRS_FACTOR;
        this.requestRetention = DEFAULT_FSRS_REQUEST_RETENTION;
    }

    /**
     * Exports current weights, decay, factor, and retention configuration.
     * 
     * @returns {FSRSParameters} Exported configuration parameters.
     */
    exportConfiguration(): FSRSParameters {
        return {
            w: [...this.w],
            decay: this.decay,
            factor: this.factor,
            requestRetention: this.requestRetention
        };
    }

    /**
     * Imports and applies partial or full FSRS parameter overrides.
     * 
     * @param {Partial<FSRSParameters>} [config] - Parameters to apply.
     * @returns {void}
     */
    importConfiguration(config?: Partial<FSRSParameters>): void {
        if (!config) return;
        if (isValidWeightsArray(config.w)) {
            this.w = config.w;
        }
        if (config.decay !== undefined && !isNaN(Number(config.decay))) this.decay = parseFloat(String(config.decay));
        if (config.factor !== undefined && !isNaN(Number(config.factor))) this.factor = parseFloat(String(config.factor));
        if (config.requestRetention !== undefined && !isNaN(Number(config.requestRetention))) this.requestRetention = parseFloat(String(config.requestRetention));
    }
}

export default FsrsScheduler;

if (typeof window !== 'undefined') {
    try {
        (window as unknown as { FsrsScheduler?: typeof FsrsScheduler }).FsrsScheduler = FsrsScheduler;
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : String(err);
        Logger.debug('FsrsScheduler', `Safe recovery fallback for window global export: ${errorMessage}`, { err });
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = FsrsScheduler;
    (module.exports as any).default = FsrsScheduler;
    (module.exports as any).FsrsScheduler = FsrsScheduler;
}
