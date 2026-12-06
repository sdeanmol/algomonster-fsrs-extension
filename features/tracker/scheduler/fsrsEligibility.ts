/**
 * @file features/tracker/scheduler/fsrsEligibility.ts
 * @description Shared eligibility and review-log normalization helpers for FSRS parameter optimizers.
 * Kept separate from WASM binding imports so pure-JS contexts and tests can evaluate eligibility
 * without loading `@open-spaced-repetition/binding/dynamic-wasi`.
 */

import { Rating, ratingSchema } from 'ts-fsrs';
import { Card, ReviewLog } from '../../../types/domain';
import { OPTIMIZER_DEFAULT_THRESHOLD } from '../../common/constants';

/**
 * Representation of history qualification status for weight training.
 */
export interface EligibilityResult {
    /** Whether review history volume qualifies for training. */
    eligible: boolean;
    /** Number of historical reviews recorded. */
    count: number;
    /** Minimum review threshold required. */
    threshold: number;
    /** Count of unique cards with multiple reviews. */
    uniqueCards?: number;
}

/**
 * Normalized review entry extracted from `Card.historyLog`.
 */
export interface ParsedReviewEntry {
    rating: number;
    date: number;
}

/**
 * Extracts and chronologically sorts valid FSRS review entries (ratings 1-4),
 * filtering out card-creation sentinel logs (`Rating.Manual = 0`).
 */
export function extractValidReviewLogs(historyLog?: Card['historyLog']): ParsedReviewEntry[] {
    if (!historyLog || !Array.isArray(historyLog) || historyLog.length === 0) {
        return [];
    }

    const parsed: ParsedReviewEntry[] = [];
    for (const rawEntry of historyLog as Array<ReviewLog | number | { rating?: unknown; date?: unknown }>) {
        let ratingNum: number = Rating.Good;
        let logDate: number;

        if (typeof rawEntry === 'object' && rawEntry !== null) {
            const rawLog = rawEntry as Record<string, unknown>;
            if (rawLog.rating !== undefined && rawLog.rating !== null) {
                if (typeof rawLog.rating === 'number') {
                    const parsedRating = ratingSchema.safeParse(rawLog.rating);
                    if (!parsedRating.success) {
                        continue;
                    }
                    ratingNum = parsedRating.data;
                } else if (typeof rawLog.rating === 'string') {
                    const normalized = rawLog.rating.trim().toLowerCase();
                    const labelMap: Record<string, number> = {
                        manual: Rating.Manual,
                        again: Rating.Again,
                        hard: Rating.Hard,
                        good: Rating.Good,
                        easy: Rating.Easy
                    };
                    if (normalized in labelMap) {
                        ratingNum = labelMap[normalized];
                    } else {
                        const parsedRating = ratingSchema.safeParse(Number(normalized));
                        if (!parsedRating.success) {
                            continue;
                        }
                        ratingNum = parsedRating.data;
                    }
                } else {
                    continue;
                }
            }
            logDate = typeof rawLog.date === 'number' ? rawLog.date : Date.now();
        } else {
            logDate = typeof rawEntry === 'number' ? rawEntry : Date.now();
        }

        if (ratingNum >= Rating.Again && ratingNum <= Rating.Easy) {
            parsed.push({ rating: ratingNum, date: logDate });
        }
    }

    parsed.sort((a, b) => a.date - b.date);
    return parsed;
}

/**
 * Shared eligibility calculator aligned with `FsrsOptimizer.trainWeights()`:
 * excludes `Rating.Manual` creation logs and counts follow-up reviews (`validReviews.length - 1`).
 */
export function computeOptimizerEligibility(
    history: Card[],
    threshold: number = OPTIMIZER_DEFAULT_THRESHOLD
): EligibilityResult {
    if (!history || !Array.isArray(history)) return { eligible: false, count: 0, threshold };

    let reviewCount = 0;
    const uniqueCards = new Set<string>();

    for (const card of history) {
        const validReviews = extractValidReviewLogs(card.historyLog);
        if (validReviews.length > 1) {
            reviewCount += validReviews.length - 1;
            uniqueCards.add(card.id);
        }
    }

    return {
        eligible: reviewCount >= threshold,
        count: reviewCount,
        uniqueCards: uniqueCards.size,
        threshold
    };
}
