/**
 * @file features/tracker/scheduler/queueInterleaver.ts
 * @description Interleaves due review cards across primary topic tags to avoid blocked practice
 * while preserving earliest-due / lowest-retrievability priority within each tag bucket.
 */

import { Card, TagEntry } from '../../../types/domain';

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
