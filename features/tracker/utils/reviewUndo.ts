/**
 * @file features/tracker/utils/reviewUndo.ts
 * @description Pure helpers for review session undo snapshots, configurable study-day rollover keys
 * (default 4:00 AM), and sibling card burying by normalized problem URL / title.
 */

import { Card } from '../../../types/domain';
import { getLastReviewDate } from '../../common/utils/cardUtils';

/** Default hour of day (0-23) when a new study day begins (4:00 AM local time). */
export const DEFAULT_DAY_ROLLOVER_HOUR = 4;

/** Default maximum number of review undo snapshots kept in memory. */
export const DEFAULT_MAX_UNDO_STACK_SIZE = 20;

/**
 * Snapshot captured immediately before rating a card so Undo (`Z`) can restore
 * the exact pre-review card state and decrement the corresponding `fsrsActivity` day key.
 */
export interface ReviewUndoEntry {
    /** Deep-cloned pre-review card snapshot (including FSRS metrics and historyLog). */
    previousCard: Card;
    /** Study-day `YYYY-MM-DD` key in `fsrsActivity` that was incremented for this review. */
    activityDateKey: string;
    /** Unix timestamp (ms) when the review occurred. */
    reviewedAt: number;
}

/**
 * Normalizes a rollover hour to an integer in `[0, 23]`.
 */
export function normalizeRolloverHour(rolloverHour?: number | null): number {
    if (typeof rolloverHour !== 'number' || !Number.isFinite(rolloverHour)) {
        return DEFAULT_DAY_ROLLOVER_HOUR;
    }
    return Math.max(0, Math.min(23, Math.floor(rolloverHour)));
}

/**
 * Formats a local `Date` as `YYYY-MM-DD`.
 */
export function formatLocalDateKey(date: Date): string {
    const year = String(date.getFullYear()).padStart(4, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

/**
 * Computes the study-day key (`YYYY-MM-DD`) for a given timestamp using a configurable
 * day-rollover hour (default `4` AM local time).
 *
 * Example with `rolloverHour = 4`:
 * - `2026-12-07 03:59:59` -> `"2026-12-06"`
 * - `2026-12-07 04:00:00` -> `"2026-12-07"`
 */
export function getStudyDayKey(
    timestamp: number | Date = Date.now(),
    rolloverHour: number = DEFAULT_DAY_ROLLOVER_HOUR
): string {
    const ms = timestamp instanceof Date ? timestamp.getTime() : timestamp;
    const validMs = typeof ms === 'number' && Number.isFinite(ms) ? ms : Date.now();
    const hour = normalizeRolloverHour(rolloverHour);

    const d = new Date(validMs);
    if (d.getHours() < hour) {
        d.setDate(d.getDate() - 1);
    }
    return formatLocalDateKey(d);
}

/**
 * Returns the inclusive `[startMs, endMs]` epoch bounds and `dayKey` for the study day
 * containing `timestamp`.
 */
export function getStudyDayBounds(
    timestamp: number | Date = Date.now(),
    rolloverHour: number = DEFAULT_DAY_ROLLOVER_HOUR
): { startMs: number; endMs: number; dayKey: string } {
    const hour = normalizeRolloverHour(rolloverHour);
    const dayKey = getStudyDayKey(timestamp, hour);
    const [y, m, d] = dayKey.split('-').map((p) => parseInt(p, 10));

    const start = new Date(y, m - 1, d, hour, 0, 0, 0);
    const end = new Date(y, m - 1, d + 1, hour, 0, 0, 0);
    return {
        startMs: start.getTime(),
        endMs: end.getTime() - 1,
        dayKey
    };
}

/**
 * Returns true when two timestamps fall in the same study day under `rolloverHour`.
 */
export function isSameStudyDay(
    tsA: number | Date,
    tsB: number | Date,
    rolloverHour: number = DEFAULT_DAY_ROLLOVER_HOUR
): boolean {
    return getStudyDayKey(tsA, rolloverHour) === getStudyDayKey(tsB, rolloverHour);
}

/**
 * Creates an isolated snapshot of a `Card` so subsequent mutations to the live card
 * do not corrupt stored undo state.
 */
export function cloneCardSnapshot(card: Card): Card {
    return {
        ...card,
        tags: Array.isArray(card.tags) ? [...card.tags] : card.tags,
        confusableCardIds: Array.isArray(card.confusableCardIds)
            ? [...card.confusableCardIds]
            : card.confusableCardIds,
        historyLog: Array.isArray(card.historyLog)
            ? card.historyLog.map((entry) => ({ ...entry }))
            : card.historyLog
    };
}

/**
 * Bounded LIFO stack of `ReviewUndoEntry` snapshots for a review session.
 */
export class ReviewUndoStack {
    private readonly maxSize: number;
    private entries: ReviewUndoEntry[] = [];

    constructor(maxSize: number = DEFAULT_MAX_UNDO_STACK_SIZE) {
        this.maxSize = Math.max(1, Math.floor(maxSize));
    }

    /** Number of snapshots currently available to undo. */
    get size(): number {
        return this.entries.length;
    }

    /** Whether the undo stack is empty. */
    get isEmpty(): boolean {
        return this.entries.length === 0;
    }

    /**
     * Pushes a pre-review card snapshot onto the stack, evicting the oldest entry
     * if capacity exceeds `maxSize`.
     */
    push(previousCard: Card, activityDateKey: string, reviewedAt: number = Date.now()): ReviewUndoEntry {
        const entry: ReviewUndoEntry = {
            previousCard: cloneCardSnapshot(previousCard),
            activityDateKey,
            reviewedAt
        };
        this.entries.push(entry);
        if (this.entries.length > this.maxSize) {
            this.entries.shift();
        }
        return entry;
    }

    /** Pops and returns the most recent undo snapshot, or `undefined` if empty. */
    pop(): ReviewUndoEntry | undefined {
        const entry = this.entries.pop();
        if (!entry) return undefined;
        return {
            ...entry,
            previousCard: cloneCardSnapshot(entry.previousCard)
        };
    }

    /** Peeks at the most recent undo snapshot without removing it. */
    peek(): ReviewUndoEntry | undefined {
        if (this.entries.length === 0) return undefined;
        const top = this.entries[this.entries.length - 1];
        return {
            ...top,
            previousCard: cloneCardSnapshot(top.previousCard)
        };
    }

    /** Clears all stored undo snapshots. */
    clear(): void {
        this.entries = [];
    }

    /** Returns a shallow copy of the stack entries from oldest to newest. */
    toArray(): ReviewUndoEntry[] {
        return this.entries.map((entry) => ({
            ...entry,
            previousCard: cloneCardSnapshot(entry.previousCard)
        }));
    }
}

/**
 * Applies an undo snapshot to `cards` and `activity` without mutating the inputs.
 */
export function applyReviewUndo(
    cards: Card[],
    activity: Record<string, number>,
    entry: ReviewUndoEntry
): { cards: Card[]; activity: Record<string, number>; restoredCard: Card } {
    const restoredCard = cloneCardSnapshot(entry.previousCard);
    let found = false;
    const nextCards = cards.map((card) => {
        if (card.id === restoredCard.id) {
            found = true;
            return restoredCard;
        }
        return card;
    });
    if (!found) {
        nextCards.push(restoredCard);
    }

    const nextActivity: Record<string, number> = { ...activity };
    const currentCount = nextActivity[entry.activityDateKey] || 0;
    if (currentCount > 1) {
        nextActivity[entry.activityDateKey] = currentCount - 1;
    } else {
        delete nextActivity[entry.activityDateKey];
    }

    return {
        cards: nextCards,
        activity: nextActivity,
        restoredCard
    };
}

/**
 * Derives a canonical sibling-group key from a card's `problemUrl` (stripping hash, query,
 * and common sub-tab suffixes like `/description/`) or falling back to normalized `problemTitle`.
 */
export function getSiblingGroupKey(card: Card): string {
    const rawUrl = (card.problemUrl || '').trim();
    if (rawUrl) {
        try {
            const parsed = new URL(rawUrl);
            let pathname = parsed.pathname
                .replace(/\/(description|solutions?|editorial|submissions)\/?$/i, '')
                .replace(/\/+$/, '');
            if (!pathname) pathname = '/';
            return `url:${parsed.origin.toLowerCase()}${pathname.toLowerCase()}`;
        } catch {
            const stripped = rawUrl
                .split('#')[0]
                .split('?')[0]
                .replace(/\/(description|solutions?|editorial|submissions)\/?$/i, '')
                .replace(/\/+$/, '')
                .toLowerCase();
            if (stripped) {
                return `url:${stripped}`;
            }
        }
    }

    const normalizedTitle = (card.problemTitle || '').trim().toLowerCase();
    if (normalizedTitle) {
        return `title:${normalizedTitle}`;
    }

    return `id:${card.id}`;
}

export interface BurySiblingsOptions {
    /** All tracked cards, used to detect siblings already reviewed in the current study day. */
    allCards?: Card[];
    /** Current timestamp in ms (defaults to `Date.now()`). */
    now?: number;
    /** Study day rollover hour 0-23 (defaults to `4`). */
    rolloverHour?: number;
    /** Pre-computed sibling keys already reviewed today. */
    alreadyReviewedKeys?: Set<string>;
}

/**
 * Filters a list of due cards so at most one card per problem sibling group remains active
 * for the current study day, deferring additional siblings into `buried`.
 */
export function burySiblingCards(
    cards: Card[],
    options: BurySiblingsOptions = {}
): { active: Card[]; buried: Card[] } {
    if (!Array.isArray(cards) || cards.length === 0) {
        return { active: [], buried: [] };
    }

    const now = options.now ?? Date.now();
    const rolloverHour = normalizeRolloverHour(options.rolloverHour);
    const todayKey = getStudyDayKey(now, rolloverHour);

    const seenKeys = new Set<string>(options.alreadyReviewedKeys ?? []);

    if (Array.isArray(options.allCards)) {
        for (const card of options.allCards) {
            const lastReview = getLastReviewDate(card);
            if (lastReview && getStudyDayKey(lastReview, rolloverHour) === todayKey) {
                seenKeys.add(getSiblingGroupKey(card));
            }
        }
    }

    const active: Card[] = [];
    const buried: Card[] = [];

    for (const card of cards) {
        const key = getSiblingGroupKey(card);
        if (seenKeys.has(key)) {
            buried.push(card);
        } else {
            seenKeys.add(key);
            active.push(card);
        }
    }

    return { active, buried };
}
