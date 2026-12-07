/**
 * @file features/tracker/scheduler/queueInterleaver.ts
 * @description Interleaves due review cards across primary topic tags to avoid blocked practice
 * while preserving earliest-due / lowest-retrievability priority within each tag bucket.
 */

import { Card, State, TagEntry } from '../../../types/domain';
import { getLastReviewDate } from '../../common/utils/cardUtils';
import {
    burySiblingCards,
    DEFAULT_DAY_ROLLOVER_HOUR,
    getStudyDayKey,
    normalizeRolloverHour
} from '../utils/reviewUndo';

const UNTAGGED_BUCKET = '__untagged__';

/**
 * Resolves a card's normalized primary tag key using the optional tag registry.
 */
function resolvePrimaryTag(card: Card, tagNameById: Map<string, string>): string {
    const rawTag = card.tags?.[0];
    if (!rawTag || !rawTag.trim()) {
        return UNTAGGED_BUCKET;
    }
    const hydrated = tagNameById.get(rawTag);
    const normalized = (hydrated ?? rawTag).trim().toLowerCase();
    return normalized || UNTAGGED_BUCKET;
}

/**
 * Compares two cards by urgency: earliest due timestamp first, then lowest stability.
 */
function compareCardUrgency(a: Card, b: Card): number {
    const dueA = Number.isFinite(a.due) ? a.due : Number.MAX_SAFE_INTEGER;
    const dueB = Number.isFinite(b.due) ? b.due : Number.MAX_SAFE_INTEGER;
    if (dueA !== dueB) {
        return dueA - dueB;
    }
    const stabA = Number.isFinite(a.stability) ? a.stability : 0;
    const stabB = Number.isFinite(b.stability) ? b.stability : 0;
    return stabA - stabB;
}

/**
 * Orders due cards so consecutive cards avoid sharing the same primary tag whenever alternatives exist,
 * while preserving earliest-due / lowest-retrievability priority within each tag.
 *
 * @param cards - Due cards to interleave (not mutated).
 * @param tagRegistry - Optional canonical tag registry to resolve tag UUIDs to display names.
 * @returns Newly ordered array of cards.
 */
export function interleaveDueCards(cards: Card[], tagRegistry?: TagEntry[]): Card[] {
    if (!Array.isArray(cards) || cards.length <= 1) {
        return Array.isArray(cards) ? [...cards] : [];
    }

    const tagNameById = new Map<string, string>();
    if (Array.isArray(tagRegistry)) {
        for (const entry of tagRegistry) {
            if (entry?.id && entry?.name) {
                tagNameById.set(entry.id, entry.name);
            }
        }
    }

    const buckets = new Map<string, Card[]>();
    for (const card of cards) {
        const key = resolvePrimaryTag(card, tagNameById);
        let bucket = buckets.get(key);
        if (!bucket) {
            bucket = [];
            buckets.set(key, bucket);
        }
        bucket.push(card);
    }

    for (const bucket of buckets.values()) {
        bucket.sort(compareCardUrgency);
    }

    const result: Card[] = [];
    let lastTag: string | null = null;

    while (result.length < cards.length) {
        const remaining = cards.length - result.length;
        const pigeonholeLimit = Math.ceil(remaining / 2);

        let chosenTag: string | null = null;
        let chosenHead: Card | null = null;
        let chosenBucketSize = 0;
        let chosenIsUrgentCount = false;

        for (const [tag, bucket] of buckets.entries()) {
            if (bucket.length === 0 || tag === lastTag) {
                continue;
            }
            const head = bucket[0];
            const isUrgentCount = bucket.length >= pigeonholeLimit;

            if (!chosenHead) {
                chosenTag = tag;
                chosenHead = head;
                chosenBucketSize = bucket.length;
                chosenIsUrgentCount = isUrgentCount;
                continue;
            }

            // Prioritize buckets at the pigeonhole limit so they do not get stranded at the end.
            if (isUrgentCount !== chosenIsUrgentCount) {
                if (isUrgentCount) {
                    chosenTag = tag;
                    chosenHead = head;
                    chosenBucketSize = bucket.length;
                    chosenIsUrgentCount = true;
                }
                continue;
            }

            const cmp = compareCardUrgency(head, chosenHead);
            if (cmp < 0 || (cmp === 0 && bucket.length > chosenBucketSize)) {
                chosenTag = tag;
                chosenHead = head;
                chosenBucketSize = bucket.length;
                chosenIsUrgentCount = isUrgentCount;
            }
        }

        // Fall back to lastTag only when no alternative tag bucket has remaining cards.
        if (!chosenTag && lastTag !== null) {
            const fallbackBucket = buckets.get(lastTag);
            if (fallbackBucket && fallbackBucket.length > 0) {
                chosenTag = lastTag;
            }
        }

        if (!chosenTag) {
            break;
        }

        const bucket = buckets.get(chosenTag)!;
        result.push(bucket.shift()!);
        lastTag = chosenTag;
    }

    return result;
}

/**
 * Options controlling daily queue construction (caps, sibling burying, rollover, interleaving).
 */
export interface StudyQueueOptions {
    /** Optional canonical tag registry to resolve tag UUIDs to display names. */
    tagRegistry?: TagEntry[];
    /** All tracked cards, used to count today's completed new/review cards and reviewed siblings. */
    allCards?: Card[];
    /** Current timestamp in ms (defaults to `Date.now()`). */
    now?: number;
    /** Study day rollover hour 0-23 (defaults to `4`). */
    rolloverHour?: number;
    /** Maximum new cards (`State.New`) allowed per study day. `null`/`undefined` = unlimited. */
    dailyNewLimit?: number | null;
    /** Maximum review/relearning cards allowed per study day. `null`/`undefined` = unlimited. */
    dailyReviewLimit?: number | null;
    /** Whether to defer sibling cards from the same problem URL/base problem until next day. */
    burySiblings?: boolean;
    /** Whether to interleave due cards across primary topic tags (defaults to `true`). */
    interleave?: boolean;
}

/**
 * Result returned by `buildStudyQueue`.
 */
export interface StudyQueueResult {
    /** Ordered active review queue after burying, daily caps, and optional interleaving. */
    queue: Card[];
    /** Sibling cards deferred until the next study day. */
    buriedCards: Card[];
    /** Cards deferred because daily new or review caps were reached. */
    deferredByLimit: Card[];
    /** Current study-day `YYYY-MM-DD` key under the configured rollover hour. */
    studyDayKey: string;
    /** Number of new cards already studied in the current study day. */
    newUsedToday: number;
    /** Number of review cards already studied in the current study day. */
    reviewUsedToday: number;
}

/**
 * Counts how many new vs. review cards have already been studied in `studyDayKey`.
 */
function countTodayUsage(
    allCards: Card[],
    studyDayKey: string,
    rolloverHour: number
): { newUsedToday: number; reviewUsedToday: number } {
    let newUsedToday = 0;
    let reviewUsedToday = 0;

    for (const card of allCards) {
        const log = Array.isArray(card.historyLog) ? card.historyLog : [];
        const todayEntries = log.filter(
            (entry) => typeof entry?.date === 'number' && getStudyDayKey(entry.date, rolloverHour) === studyDayKey
        );

        if (todayEntries.length > 0) {
            const firstToday = todayEntries[0];
            if (firstToday.state === State.New) {
                newUsedToday++;
            } else {
                reviewUsedToday++;
            }
            continue;
        }

        const lastReview = getLastReviewDate(card);
        if (lastReview && getStudyDayKey(lastReview, rolloverHour) === studyDayKey) {
            if ((card.reps ?? 0) <= 1) {
                newUsedToday++;
            } else {
                reviewUsedToday++;
            }
        }
    }

    return { newUsedToday, reviewUsedToday };
}

/**
 * Builds the active study queue from `dueCards` by applying urgency sorting, optional sibling burying,
 * rollover-aware daily new/review caps, and optional topic interleaving.
 */
export function buildStudyQueue(
    dueCards: Card[],
    options: StudyQueueOptions = {}
): StudyQueueResult {
    const now = options.now ?? Date.now();
    const rolloverHour = normalizeRolloverHour(options.rolloverHour ?? DEFAULT_DAY_ROLLOVER_HOUR);
    const studyDayKey = getStudyDayKey(now, rolloverHour);

    const allCards = Array.isArray(options.allCards) ? options.allCards : [];
    const { newUsedToday, reviewUsedToday } = countTodayUsage(allCards, studyDayKey, rolloverHour);

    if (!Array.isArray(dueCards) || dueCards.length === 0) {
        return {
            queue: [],
            buriedCards: [],
            deferredByLimit: [],
            studyDayKey,
            newUsedToday,
            reviewUsedToday
        };
    }

    // Sort a copy by urgency so the highest-priority sibling and capped cards are kept deterministically.
    const sortedDue = [...dueCards].sort(compareCardUrgency);

    let activeCards = sortedDue;
    let buriedCards: Card[] = [];

    if (options.burySiblings) {
        const buryResult = burySiblingCards(sortedDue, {
            allCards,
            now,
            rolloverHour
        });
        activeCards = buryResult.active;
        buriedCards = buryResult.buried;
    }

    let remainingNew =
        typeof options.dailyNewLimit === 'number' && Number.isFinite(options.dailyNewLimit) && options.dailyNewLimit >= 0
            ? Math.max(0, Math.floor(options.dailyNewLimit) - newUsedToday)
            : Number.POSITIVE_INFINITY;

    let remainingReview =
        typeof options.dailyReviewLimit === 'number' && Number.isFinite(options.dailyReviewLimit) && options.dailyReviewLimit >= 0
            ? Math.max(0, Math.floor(options.dailyReviewLimit) - reviewUsedToday)
            : Number.POSITIVE_INFINITY;

    const cappedCards: Card[] = [];
    const deferredByLimit: Card[] = [];

    for (const card of activeCards) {
        if (card.state === State.New) {
            if (remainingNew > 0) {
                remainingNew--;
                cappedCards.push(card);
            } else {
                deferredByLimit.push(card);
            }
        } else {
            if (remainingReview > 0) {
                remainingReview--;
                cappedCards.push(card);
            } else {
                deferredByLimit.push(card);
            }
        }
    }

    const queue = options.interleave === false
        ? cappedCards
        : interleaveDueCards(cappedCards, options.tagRegistry);

    return {
        queue,
        buriedCards,
        deferredByLimit,
        studyDayKey,
        newUsedToday,
        reviewUsedToday
    };
}
