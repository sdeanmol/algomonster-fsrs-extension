import { describe, it, expect } from '@jest/globals';
import {
    applyReviewUndo,
    burySiblingCards,
    DEFAULT_DAY_ROLLOVER_HOUR,
    getSiblingGroupKey,
    getStudyDayBounds,
    getStudyDayKey,
    isSameStudyDay,
    ReviewUndoStack
} from '../../../../features/tracker/utils/reviewUndo';
import { Card, Rating, State } from '../../../../types/domain';

function makeCard(overrides: Partial<Card> = {}): Card {
    return {
        id: 'card-1',
        problemTitle: 'Two Sum',
        problemUrl: 'https://leetcode.com/problems/two-sum/description/',
        tags: ['array', 'hash-table'],
        due: 1700000000000,
        stability: 3.5,
        difficulty: 4.2,
        elapsed_days: 2,
        scheduled_days: 4,
        learning_steps: 0,
        reps: 2,
        lapses: 0,
        state: State.Review,
        last_review: 1699800000000,
        previousDue: 1699900000000,
        historyLog: [
            { rating: Rating.Good, date: 1699500000000, state: State.New },
            { rating: Rating.Good, date: 1699800000000, state: State.Review }
        ],
        ...overrides
    };
}

describe('reviewUndo & 4 AM rollover helpers', () => {
    describe('getStudyDayKey', () => {
        it('uses 4 AM rollover by default: 03:59:59 belongs to previous day, 04:00:00 belongs to current day', () => {
            const beforeRollover = new Date(2026, 11, 7, 3, 59, 59, 999);
            const atRollover = new Date(2026, 11, 7, 4, 0, 0, 0);
            const midnight = new Date(2026, 11, 7, 0, 0, 0, 0);

            expect(DEFAULT_DAY_ROLLOVER_HOUR).toBe(4);
            expect(getStudyDayKey(beforeRollover)).toBe('2026-12-06');
            expect(getStudyDayKey(midnight)).toBe('2026-12-06');
            expect(getStudyDayKey(atRollover)).toBe('2026-12-07');
        });

        it('supports custom rollover hours and clamps out-of-range values', () => {
            const at2Am = new Date(2026, 11, 7, 2, 30, 0, 0);
            expect(getStudyDayKey(at2Am, 0)).toBe('2026-12-07');
            expect(getStudyDayKey(at2Am, 3)).toBe('2026-12-06');
            expect(getStudyDayKey(at2Am, -5)).toBe('2026-12-07');
            expect(getStudyDayKey(new Date(2026, 11, 7, 22, 59, 0, 0), 30)).toBe('2026-12-06');
        });

        it('computes study day bounds and same-day checks accurately across rollover', () => {
            const at3Am = new Date(2026, 11, 7, 3, 0, 0, 0).getTime();
            const prev10Pm = new Date(2026, 11, 6, 22, 0, 0, 0).getTime();
            const at4Am = new Date(2026, 11, 7, 4, 0, 0, 0).getTime();

            expect(isSameStudyDay(at3Am, prev10Pm, 4)).toBe(true);
            expect(isSameStudyDay(at3Am, at4Am, 4)).toBe(false);

            const bounds = getStudyDayBounds(at3Am, 4);
            expect(bounds.dayKey).toBe('2026-12-06');
            expect(bounds.startMs).toBe(new Date(2026, 11, 6, 4, 0, 0, 0).getTime());
            expect(bounds.endMs).toBe(new Date(2026, 11, 7, 4, 0, 0, 0).getTime() - 1);
        });
    });

    describe('ReviewUndoStack & applyReviewUndo', () => {
        it('stores isolated deep snapshots and enforces bounded maxSize', () => {
            const stack = new ReviewUndoStack(2);
            const c1 = makeCard({ id: 'c1', reps: 1 });
            const c2 = makeCard({ id: 'c2', reps: 2 });
            const c3 = makeCard({ id: 'c3', reps: 3 });

            stack.push(c1, '2026-12-06', 1000);
            // Mutate original card after pushing to verify snapshot isolation
            c1.reps = 99;
            c1.historyLog?.push({ rating: Rating.Again, date: 2000, state: State.Review });

            stack.push(c2, '2026-12-06', 2000);
            stack.push(c3, '2026-12-07', 3000);

            expect(stack.size).toBe(2);
            expect(stack.peek()?.previousCard.id).toBe('c3');

            const popped3 = stack.pop();
            expect(popped3?.previousCard.id).toBe('c3');
            const popped2 = stack.pop();
            expect(popped2?.previousCard.id).toBe('c2');
            expect(stack.pop()).toBeUndefined();
            expect(stack.isEmpty).toBe(true);

            // Verify c1 snapshot was isolated when pushed
            const stack2 = new ReviewUndoStack(5);
            const cIso = makeCard({ id: 'iso', reps: 4 });
            stack2.push(cIso, '2026-12-07', 4000);
            cIso.reps = 100;
            cIso.historyLog?.push({ rating: Rating.Hard, date: 5000, state: State.Review });
            const restoredIso = stack2.pop()!;
            expect(restoredIso.previousCard.reps).toBe(4);
            expect(restoredIso.previousCard.historyLog).toHaveLength(2);
        });

        it('restores exact card FSRS state, historyLog, and fsrsActivity count on undo', () => {
            const stack = new ReviewUndoStack();
            const beforeCard = makeCard({
                id: 'two-sum',
                stability: 3.5,
                reps: 2,
                lapses: 0,
                due: 1700000000000,
                previousDue: 1699900000000
            });

            stack.push(beforeCard, '2026-12-06', 1700010000000);

            const afterCard: Card = {
                ...beforeCard,
                stability: 1.2,
                reps: 3,
                lapses: 1,
                state: State.Relearning,
                due: 1700020000000,
                previousDue: 1700000000000,
                historyLog: [
                    ...(beforeCard.historyLog || []),
                    { rating: Rating.Again, date: 1700010000000, state: State.Review }
                ]
            };

            const activity: Record<string, number> = {
                '2026-12-06': 1,
                '2026-12-05': 4
            };

            const entry = stack.pop()!;
            const undone = applyReviewUndo([afterCard], activity, entry);

            expect(undone.restoredCard.stability).toBe(3.5);
            expect(undone.restoredCard.reps).toBe(2);
            expect(undone.restoredCard.lapses).toBe(0);
            expect(undone.restoredCard.state).toBe(State.Review);
            expect(undone.restoredCard.historyLog).toHaveLength(2);
            expect(undone.cards[0]).toEqual(beforeCard);
            expect(undone.activity['2026-12-06']).toBeUndefined();
            expect(undone.activity['2026-12-05']).toBe(4);
        });
    });

    describe('getSiblingGroupKey & burySiblingCards', () => {
        it('normalizes problem URLs across /description/, query params, and hashes', () => {
            const c1 = makeCard({ id: 'c1', problemUrl: 'https://leetcode.com/problems/two-sum/description/?envType=daily' });
            const c2 = makeCard({ id: 'c2', problemUrl: 'https://leetcode.com/problems/two-sum/#c2' });
            const c3 = makeCard({ id: 'c3', problemUrl: 'https://leetcode.com/problems/three-sum/' });

            expect(getSiblingGroupKey(c1)).toBe(getSiblingGroupKey(c2));
            expect(getSiblingGroupKey(c1)).not.toBe(getSiblingGroupKey(c3));
        });

        it('buries subsequent due siblings and any sibling already reviewed in the current study day', () => {
            const now = new Date(2026, 11, 7, 10, 0, 0, 0).getTime();
            const reviewedEarlierToday = new Date(2026, 11, 7, 5, 0, 0, 0).getTime();

            const siblingA1 = makeCard({
                id: 'a1',
                problemUrl: 'https://leetcode.com/problems/two-sum/description/',
                last_review: 1690000000000,
                historyLog: []
            });
            const siblingA2 = makeCard({
                id: 'a2',
                problemUrl: 'https://leetcode.com/problems/two-sum/#cloze-2',
                last_review: 1690000000000,
                historyLog: []
            });
            const siblingBAlreadyReviewed = makeCard({
                id: 'b1',
                problemUrl: 'https://leetcode.com/problems/valid-parentheses/',
                last_review: reviewedEarlierToday,
                historyLog: [{ rating: Rating.Good, date: reviewedEarlierToday, state: State.Review }]
            });
            const siblingBDue = makeCard({
                id: 'b2',
                problemUrl: 'https://leetcode.com/problems/valid-parentheses/solutions/',
                last_review: 1690000000000,
                historyLog: []
            });

            const { active, buried } = burySiblingCards([siblingA1, siblingA2, siblingBDue], {
                allCards: [siblingA1, siblingA2, siblingBAlreadyReviewed, siblingBDue],
                now,
                rolloverHour: 4
            });

            expect(active.map((c) => c.id)).toEqual(['a1']);
            expect(buried.map((c) => c.id)).toEqual(['a2', 'b2']);
        });
    });
});
