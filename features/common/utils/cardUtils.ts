/**
 * @file Card Processing and Schema Normalization Utilities
 * @module features/common/utils/cardUtils
 * @context Shared across Content Scripts, Background, Popup, and Dashboard
 * @description Provides helper functions for card ID generation, URL normalization,
 * card filtering by URL, ID deduplication, and multi-format review date extraction.
 */

import { Logger } from '@common/logger';
import { Card, DraftEntry } from '../../../types/domain';
import { UIUtils } from './uiUtils';

/**
 * Historical review log entry within a card, accommodating legacy string dates or numeric timestamps.
 */
export interface CardHistoryLogEntry {
    /** Timestamp of the review event (milliseconds number or ISO string) */
    date: number | string;
    /** User assessment rating (1-4) */
    rating?: number;
    /** Review study duration in milliseconds */
    duration?: number;
    /** Additional metadata */
    [key: string]: unknown;
}

/**
 * Flexible structural interface matching both modern and legacy card formats.
 */
export interface CardLike {
    /** Legacy camelCase review timestamp */
    lastReview?: number | string | Date | null;
    /** ts-fsrs standard snake_case review timestamp */
    last_review?: number | string | Date | null;
    /** Chronological review history logs */
    historyLog?: (CardHistoryLogEntry | number | string)[];
    /** Extensible card properties */
    [key: string]: unknown;
}

/**
 * Extracts and normalizes the most recent review timestamp from a card object,
 * handling legacy camelCase (`lastReview`), FSRS snake_case (`last_review`),
 * and the latest entry in `historyLog`.
 * 
 * @param card - The card candidate object from storage.
 * @returns Unix epoch timestamp in milliseconds, or null if the card has never been reviewed.
 * @example
 * ```ts
 * const lastReviewMs = getLastReviewDate(card);
 * if (lastReviewMs) {
 *     console.log(`Reviewed ${new Date(lastReviewMs).toLocaleDateString()}`);
 * }
 * ```
 */
export function getLastReviewDate(card?: CardLike | null): number | null {
    if (!card) return null;
    try {
        let lr = card.lastReview || card.last_review;

        if (!lr && card.historyLog && card.historyLog.length > 0) {
            const lastLog = card.historyLog[card.historyLog.length - 1];
            lr = typeof lastLog === 'object' && lastLog !== null ? lastLog.date : lastLog;
        }

        if (!lr) return null;

        if (typeof lr === 'number') return lr;
        if (typeof lr === 'string') {
            const parsed = Date.parse(lr);
            return isNaN(parsed) ? null : parsed;
        }
        if (lr instanceof Date) return lr.getTime();

        return null;
    } catch (err) {
        UIUtils.catchError('CardUtils', 'Error in getLastReviewDate', err, { card });
        return null;
    }
}

/**
 * Generates an alphanumeric pseudo-unique identifier for a card.
 * Combines base-36 timestamp encoding with random noise.
 * @returns A unique card identifier string.
 */
export function generateCardId(): string {
    try {
        return Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 9);
    } catch (err) {
        UIUtils.catchError('CardUtils', 'Error generating card ID', err);
        return `id_${Date.now()}_${Math.floor(Math.random() * 1000000)}`;
    }
}

/**
 * Normalizes a URL by stripping query parameters (`?query=...`) and hash anchors (`#anchor`).
 * Ensures consistent lookups across variations of problem URLs.
 * @param url - Raw page URL to normalize.
 * @returns Clean canonical URL string without query parameters or hash fragments.
 * @example
 * ```ts
 * cleanUrl('https://leetcode.com/problems/two-sum/?envType=study-plan#solution');
 * // => 'https://leetcode.com/problems/two-sum/'
 * ```
 */
export function cleanUrl(url?: string | null): string {
    if (!url) return '';
    try {
        return url.split('?')[0].split('#')[0];
    } catch (err) {
        UIUtils.catchError('CardUtils', `Error cleaning URL '${url}'`, err, { url });
        return String(url);
    }
}

/**
 * Normalizes a URL for consistent draft lookup and deduplication by stripping
 * query parameters, hash anchors, surrounding whitespace, and trailing slashes.
 * @param url - Raw page URL or draft key to normalize.
 * @returns Normalized URL string for comparison/deduplication.
 */
export function normalizeDraftUrl(url?: string | null): string {
    if (!url) return '';
    try {
        const cleaned = cleanUrl(url).trim();
        return cleaned.length > 1 ? cleaned.replace(/\/+$/, '') : cleaned;
    } catch (err) {
        UIUtils.catchError('CardUtils', `Error normalizing draft URL '${url}'`, err, { url });
        return String(url);
    }
}

export const NEW_CARD_DRAFT_SUFFIX = '::__new__';

/**
 * Returns true if the given draft storage key represents an isolated `+ Add Card` slot.
 */
export function isNewCardDraftKey(key?: string | null): boolean {
    return typeof key === 'string' && key.endsWith(NEW_CARD_DRAFT_SUFFIX);
}

/**
 * Strips any `::__new__` suffix from a draft key and returns its normalized base URL.
 */
export function extractDraftBaseUrl(key?: string | null): string {
    if (!key) return '';
    const rawBase = isNewCardDraftKey(key) ? key.slice(0, -NEW_CARD_DRAFT_SUFFIX.length) : key;
    return normalizeDraftUrl(rawBase);
}

/**
 * Builds the canonical `approachDrafts` storage key for a URL, isolating `+ Add Card`
 * (`isNewCardSlot = true`) drafts under a `::__new__` suffix so they never collide with
 * first-card drafts or get wiped when deleting existing cards.
 * @param url - Raw page URL.
 * @param isNewCardSlot - Whether this draft belongs to the `+ Add Card` (`__new__`) slot.
 * @returns Canonical draft storage key, or `''` if `url` is empty.
 */
export function getDraftKey(url?: string | null, isNewCardSlot: boolean = false): string {
    const normalized = normalizeDraftUrl(url);
    if (!normalized) return '';
    return isNewCardSlot ? `${normalized}${NEW_CARD_DRAFT_SUFFIX}` : normalized;
}

/**
 * Derives default auto-tags from a problem URL's final path segment,
 * matching the content script's `Utils.getAutoTags()` convention.
 * Falls back to `['AlgoRecall']` when the URL is missing, invalid, or has no path segments.
 * @param url - Problem URL or draft key (may include `::__new__` suffix).
 * @returns Non-empty array of derived tag strings.
 */
export function getAutoTagsForUrl(url?: string | null): string[] {
    if (!url || typeof url !== 'string') {
        return ['AlgoRecall'];
    }
    try {
        const baseUrl = extractDraftBaseUrl(cleanUrl(url));
        if (!baseUrl) {
            return ['AlgoRecall'];
        }
        let pathname = '';
        if (typeof URL === 'function') {
            try {
                pathname = new URL(baseUrl).pathname;
            } catch {
                pathname = '';
            }
        }
        if (!pathname) {
            const schemeMatch = baseUrl.match(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/]*(.*)$/);
            if (schemeMatch) {
                pathname = schemeMatch[1] || '';
            } else if (baseUrl.startsWith('/')) {
                pathname = baseUrl;
            } else {
                return ['AlgoRecall'];
            }
        }
        const segments = pathname.split('/').filter((p) => p.length > 0);
        if (segments.length > 0) {
            const rawTopic = segments[segments.length - 1];
            const formatted = rawTopic
                .split('_')
                .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
                .join(' ')
                .trim();
            if (formatted.length > 0) {
                return [formatted];
            }
        }
    } catch (err) {
        UIUtils.catchError('CardUtils', `Error deriving auto tags from URL '${url}'`, err, { url });
    }
    return ['AlgoRecall'];
}

/**
 * Normalizes a draft's `tags` field (array, comma-separated string, or malformed/missing)
 * into a deduplicated, trimmed `string[]`, falling back to `getAutoTagsForUrl(url)`
 * when no valid tags are present.
 * @param rawTags - Candidate tags value from a draft object.
 * @param fallbackUrl - URL used to derive auto-tags when `rawTags` is empty or invalid.
 * @returns Non-empty array of normalized tag strings.
 */
export function normalizeDraftTags(rawTags: unknown, fallbackUrl?: string | null): string[] {
    const candidates: string[] = [];
    if (Array.isArray(rawTags)) {
        for (const item of rawTags) {
            if (typeof item === 'string') {
                candidates.push(item);
            }
        }
    } else if (typeof rawTags === 'string') {
        candidates.push(...rawTags.split(','));
    }

    const cleaned: string[] = [];
    const seen = new Set<string>();
    for (const item of candidates) {
        const trimmed = item.trim();
        if (trimmed && !seen.has(trimmed.toLowerCase())) {
            seen.add(trimmed.toLowerCase());
            cleaned.push(trimmed);
        }
    }

    return cleaned.length > 0 ? cleaned : getAutoTagsForUrl(fallbackUrl);
}

/**
 * Normalizes a raw draft entry (legacy string or structured object) into a `DraftEntry`
 * with a valid `tags` array (populated via `getAutoTagsForUrl` when missing/empty/malformed)
 * and `updatedAt` timestamp (preserved if finite, or set to `fallbackUpdatedAt` if provided).
 * @param draft - Raw draft value from storage or backup.
 * @param url - Associated problem URL or draft key for auto-tag derivation.
 * @param fallbackUpdatedAt - Optional fallback timestamp (ms) when `draft.updatedAt` is absent/invalid.
 * @returns Normalized `DraftEntry` object, or `null` if `draft` is not a valid string/object.
 */
export function normalizeDraftEntry(
    draft: unknown,
    url?: string | null,
    fallbackUpdatedAt?: number
): DraftEntry | null {
    if (typeof draft === 'string') {
        const entry: DraftEntry = {
            approach: draft,
            tags: getAutoTagsForUrl(url)
        };
        if (typeof fallbackUpdatedAt === 'number' && Number.isFinite(fallbackUpdatedAt)) {
            entry.updatedAt = fallbackUpdatedAt;
        }
        return entry;
    }

    if (typeof draft !== 'object' || draft === null || Array.isArray(draft)) {
        return null;
    }

    const record = draft as Record<string, unknown>;
    const normalized: DraftEntry = {
        ...record,
        tags: normalizeDraftTags(record.tags, url)
    };

    if (typeof record.updatedAt === 'number' && Number.isFinite(record.updatedAt)) {
        normalized.updatedAt = record.updatedAt;
    } else if (typeof fallbackUpdatedAt === 'number' && Number.isFinite(fallbackUpdatedAt)) {
        normalized.updatedAt = fallbackUpdatedAt;
    } else {
        delete normalized.updatedAt;
    }

    return normalized;
}

const MEANINGFUL_DRAFT_TEXT_FIELDS = [
    'approach',
    'timeComplexity',
    'spaceComplexity',
    'triggerCue',
    'mentalModel',
    'plainSummary'
] as const;

/**
 * Determines whether an approach draft entry contains meaningful user-authored content.
 * Auto-populated metadata such as `tags` alone is not considered meaningful.
 * @param draft - Candidate draft value (legacy string or structured draft object).
 * @returns True if the draft contains non-empty user content.
 */
export function hasMeaningfulDraftContent(draft: unknown): boolean {
    if (!draft) return false;
    if (typeof draft === 'string') {
        return draft.trim().length > 0;
    }
    if (typeof draft !== 'object' || Array.isArray(draft)) {
        return false;
    }
    try {
        const record = draft as Record<string, unknown>;
        for (const field of MEANINGFUL_DRAFT_TEXT_FIELDS) {
            const val = record[field];
            if (typeof val === 'string' && val.trim().length > 0) {
                return true;
            }
        }
        if (Array.isArray(record.confusableCardIds) && record.confusableCardIds.length > 0) {
            return true;
        }
        return false;
    } catch (err) {
        UIUtils.catchError('CardUtils', 'Error in hasMeaningfulDraftContent', err);
        return false;
    }
}

/**
 * Filters a drafts map to only entries containing meaningful draft content.
 * @param drafts - Map of draft keys to draft values from storage.
 * @returns Array of `[key, value]` tuples for meaningful drafts.
 */
export function getMeaningfulDraftEntries(drafts?: Record<string, unknown> | null): Array<[string, unknown]> {
    if (!drafts || typeof drafts !== 'object' || Array.isArray(drafts)) {
        return [];
    }
    try {
        return Object.entries(drafts).filter(([, val]) => hasMeaningfulDraftContent(val));
    } catch (err) {
        UIUtils.catchError('CardUtils', 'Error in getMeaningfulDraftEntries', err);
        return [];
    }
}

let draftUpdateQueue: Promise<void> = Promise.resolve();

function storageGetDrafts(keys: string[]): Promise<Record<string, any> | null> {
    return new Promise((resolve) => {
        try {
            let settled = false;
            const maybePromise: unknown = chrome.storage.local.get(keys, (res: Record<string, any>) => {
                if (settled) return;
                settled = true;
                if (chrome.runtime?.lastError) {
                    Logger.error('CardUtils', `Chrome storage error getting approachDrafts: ${chrome.runtime.lastError.message}`, { error: chrome.runtime.lastError });
                    resolve(null);
                    return;
                }
                resolve(res || {});
            });
            if (maybePromise && typeof (maybePromise as Promise<unknown>).then === 'function') {
                (maybePromise as Promise<Record<string, any>>).then(
                    (res) => {
                        if (settled) return;
                        settled = true;
                        resolve(res || {});
                    },
                    (err) => {
                        if (settled) return;
                        settled = true;
                        UIUtils.catchError('CardUtils', 'Error getting approachDrafts from storage', err);
                        resolve(null);
                    }
                );
            }
        } catch (err) {
            UIUtils.catchError('CardUtils', 'Error calling chrome.storage.local.get for approachDrafts', err);
            resolve(null);
        }
    });
}

function storageSetDrafts(data: Record<string, any>): Promise<void> {
    return new Promise((resolve) => {
        try {
            let settled = false;
            const maybePromise: unknown = chrome.storage.local.set(data, () => {
                if (settled) return;
                settled = true;
                if (chrome.runtime?.lastError) {
                    Logger.error('CardUtils', `Chrome storage error setting approachDrafts: ${chrome.runtime.lastError.message}`, { error: chrome.runtime.lastError });
                }
                resolve();
            });
            if (maybePromise && typeof (maybePromise as Promise<unknown>).then === 'function') {
                (maybePromise as Promise<void>).then(
                    () => {
                        if (settled) return;
                        settled = true;
                        resolve();
                    },
                    (err) => {
                        if (settled) return;
                        settled = true;
                        UIUtils.catchError('CardUtils', 'Error setting approachDrafts in storage', err);
                        resolve();
                    }
                );
            }
        } catch (err) {
            UIUtils.catchError('CardUtils', 'Error calling chrome.storage.local.set for approachDrafts', err);
            resolve();
        }
    });
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
    return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function deepEqual(a: unknown, b: unknown): boolean {
    if (Object.is(a, b)) return true;
    if (Array.isArray(a) && Array.isArray(b)) {
        if (a.length !== b.length) return false;
        for (let i = 0; i < a.length; i++) {
            if (!deepEqual(a[i], b[i])) return false;
        }
        return true;
    }
    if (isPlainObject(a) && isPlainObject(b)) {
        const keysA = Object.keys(a);
        const keysB = Object.keys(b);
        if (keysA.length !== keysB.length) return false;
        for (const k of keysA) {
            if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
            if (!deepEqual(a[k], b[k])) return false;
        }
        return true;
    }
    return false;
}

function areDraftContentsEqual(a: unknown, b: unknown): boolean {
    if (!isPlainObject(a) || !isPlainObject(b)) {
        return deepEqual(a, b);
    }
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) {
        if (k === 'updatedAt') continue;
        if (!deepEqual(a[k], b[k])) return false;
    }
    return true;
}

/**
 * Serialized read-modify-write helper for `chrome.storage.local.approachDrafts`.
 * Queues concurrent updates sequentially, prunes non-meaningful entries, stamps
 * `updatedAt` on new/modified object drafts, and skips redundant storage writes
 * when the resulting map is structurally unchanged.
 * @param updater - Callback that mutates a shallow copy of `approachDrafts` or returns a replacement object.
 */
export function updateApproachDrafts(
    updater: (drafts: Record<string, any>) => void | Record<string, any>
): Promise<void> {
    const next = draftUpdateQueue.then(async () => {
        try {
            const res = await storageGetDrafts(['approachDrafts']);
            if (res === null) {
                return;
            }
            const rawDrafts =
                res && typeof res.approachDrafts === 'object' && res.approachDrafts !== null && !Array.isArray(res.approachDrafts)
                    ? res.approachDrafts
                    : {};
            const draftsCopy: Record<string, any> = { ...rawDrafts };

            const updated = updater(draftsCopy);
            const finalDrafts: Record<string, any> =
                updated && typeof updated === 'object' && !Array.isArray(updated)
                    ? { ...updated }
                    : draftsCopy;

            const now = Date.now();
            for (const key of Object.keys(finalDrafts)) {
                const candidate = finalDrafts[key];
                if (!hasMeaningfulDraftContent(candidate)) {
                    delete finalDrafts[key];
                    continue;
                }
                if (isPlainObject(candidate)) {
                    const prev = rawDrafts[key];
                    const prevObj = isPlainObject(prev) ? prev : undefined;
                    const contentChanged = !prevObj || !areDraftContentsEqual(prevObj, candidate);
                    if (contentChanged) {
                        if (candidate.updatedAt === undefined || (prevObj && candidate.updatedAt === prevObj.updatedAt)) {
                            finalDrafts[key] = { ...candidate, updatedAt: now };
                        }
                    } else if (candidate.updatedAt === undefined && typeof prevObj?.updatedAt === 'number') {
                        finalDrafts[key] = { ...candidate, updatedAt: prevObj.updatedAt };
                    }
                }
            }

            if (deepEqual(rawDrafts, finalDrafts)) {
                return;
            }

            await storageSetDrafts({ approachDrafts: finalDrafts });
        } catch (err) {
            UIUtils.catchError('CardUtils', 'Error in updateApproachDrafts', err);
        }
    });

    draftUpdateQueue = next.catch(() => undefined);
    return next;
}

/**
 * Filters an array of cards to find those matching a target URL, comparing cleaned URLs.
 * @param cards - Collection of cards to search.
 * @param url - Destination problem URL to match against.
 * @returns Array of cards mapped to the cleaned URL.
 */
export function getCardsForUrl(cards: Card[], url: string): Card[] {
    if (!Array.isArray(cards) || !url) return [];
    try {
        const targetClean = cleanUrl(url);
        return cards.filter(c => c && c.problemUrl && cleanUrl(c.problemUrl) === targetClean);
    } catch (err) {
        UIUtils.catchError('CardUtils', `Error filtering cards for URL '${url}'`, err, { url });
        return [];
    }
}

/**
 * Iterates through an array of cards, generating and assigning unique IDs to any card missing an ID.
 * Mutates cards in place and returns the array.
 * @param cards - Array of cards to validate.
 * @returns The validated array of cards where every entity is guaranteed to have a unique ID.
 */
export function ensureCardIds(cards: Card[]): Card[] {
    if (!Array.isArray(cards)) return [];
    try {
        const existingIds = new Set<string>();
        cards.forEach(c => {
            if (c && c.id) {
                existingIds.add(String(c.id));
            }
        });

        cards.forEach(c => {
            if (c && !c.id) {
                let newId = generateCardId();
                while (existingIds.has(newId)) {
                    newId = generateCardId();
                }
                c.id = newId;
                existingIds.add(newId);
            }
        });

        return cards;
    } catch (err) {
        UIUtils.catchError('CardUtils', 'Error in ensureCardIds', err);
        return cards;
    }
}
