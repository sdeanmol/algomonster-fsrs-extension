import { describe, it, expect } from '@jest/globals';
import { buildStudyQueue, interleaveDueCards } from '@tracker/scheduler/queueInterleaver';
import { Card, Rating, State, TagEntry } from '../../../../../types/domain';

function makeCard(id: string, due: number, tags: string[], stability = 5): Card {
    return {
        id,
        problemTitle: `Problem ${id}`,
        problemUrl: `https://leetcode.com/problems/${id}`,
        tags,
        due,
        stability,
        difficulty: 5,
        elapsed_days: 0,
        scheduled_days: 1,
        learning_steps: 0,
        reps: 1,
        lapses: 0,
        state: State.Review,
        last_review: due - 86400000
    };
}

describe('queueInterleaver', () => {
    it('returns empty or single-element arrays without mutating input', () => {
        expect(interleaveDueCards([])).toEqual([]);
        const single = [makeCard('c1', 1000, ['dp'])];
        const res = interleaveDueCards(single);
        expect(res).toEqual(single);
        expect(res).not.toBe(single);
    });

    it('avoids consecutive cards with the same primary tag across 3+ tags', () => {
        const cards = [
            makeCard('dp1', 100, ['dp']),
            makeCard('dp2', 110, ['dp']),
            makeCard('dp3', 120, ['dp']),
            makeCard('arr1', 130, ['array']),
            makeCard('arr2', 140, ['array']),
            makeCard('graph1', 150, ['graph']),
            makeCard('graph2', 160, ['graph'])
        ];

        const result = interleaveDueCards(cards);
        expect(result).toHaveLength(cards.length);

        for (let i = 1; i < result.length; i++) {
            expect(result[i].tags?.[0]).not.toBe(result[i - 1].tags?.[0]);
        }
    });

    it('preserves earliest-due and lowest-stability priority within each tag bucket', () => {
        const cards = [
            makeCard('dp-late', 500, ['dp'], 10),
            makeCard('dp-early', 100, ['dp'], 10),
            makeCard('dp-tie-high-stab', 100, ['dp'], 20),
            makeCard('dp-tie-low-stab', 100, ['dp'], 2),
            makeCard('arr-1', 200, ['array'], 5),
            makeCard('tree-1', 300, ['tree'], 5)
        ];

        const result = interleaveDueCards(cards);
        const dpOrder = result.filter(c => c.tags?.[0] === 'dp').map(c => c.id);
        expect(dpOrder).toEqual(['dp-tie-low-stab', 'dp-early', 'dp-tie-high-stab', 'dp-late']);
    });

    it('resolves tag UUIDs via tagRegistry when grouping primary tags', () => {
        const registry: TagEntry[] = [
            { id: 'tag-dp-1', name: 'Dynamic Programming' },
            { id: 'tag-dp-2', name: 'dynamic programming' },
            { id: 'tag-arr', name: 'Arrays' }
        ];

        const cards = [
            makeCard('c1', 100, ['tag-dp-1']),
            makeCard('c2', 110, ['tag-dp-2']),
            makeCard('c3', 120, ['tag-arr'])
        ];

        const result = interleaveDueCards(cards, registry);
        expect(result.map(c => c.id)).toEqual(['c1', 'c3', 'c2']);
    });

    it('handles untagged cards alongside tagged cards and falls back when only one tag remains', () => {
        const cards = [
            makeCard('u1', 100, []),
            makeCard('u2', 200, []),
            makeCard('u3', 300, []),
            makeCard('a1', 150, ['array'])
        ];

        const result = interleaveDueCards(cards);
        expect(result.map(c => c.id)).toEqual(['u1', 'a1', 'u2', 'u3']);
    });

    describe('buildStudyQueue (daily limits, sibling burying & rollover)', () => {
        it('enforces dailyNewLimit and dailyReviewLimit accounting for cards already studied today', () => {
            const now = new Date(2026, 11, 7, 10, 0, 0, 0).getTime();
            const todayReviewTs = new Date(2026, 11, 7, 6, 0, 0, 0).getTime();

            const alreadyStudiedNew: Card = {
                ...makeCard('done-new', now + 86400000, ['dp']),
                state: State.Learning,
                reps: 1,
                last_review: todayReviewTs,
                historyLog: [{ rating: Rating.Good, date: todayReviewTs, state: State.New }]
            };
            const alreadyStudiedReview: Card = {
                ...makeCard('done-rev', now + 86400000, ['array']),
                state: State.Review,
                reps: 3,
                last_review: todayReviewTs,
                historyLog: [{ rating: Rating.Good, date: todayReviewTs, state: State.Review }]
            };

            const dueNew1: Card = { ...makeCard('new-1', 100, ['dp']), state: State.New, reps: 0, last_review: null };
            const dueNew2: Card = { ...makeCard('new-2', 200, ['array']), state: State.New, reps: 0, last_review: null };
            const dueRev1 = makeCard('rev-1', 150, ['graph']);
            const dueRev2 = makeCard('rev-2', 250, ['tree']);

            const res = buildStudyQueue([dueNew1, dueNew2, dueRev1, dueRev2], {
                allCards: [alreadyStudiedNew, alreadyStudiedReview, dueNew1, dueNew2, dueRev1, dueRev2],
                now,
                rolloverHour: 4,
                dailyNewLimit: 2,
                dailyReviewLimit: 2
            });

            expect(res.studyDayKey).toBe('2026-12-07');
            expect(res.newUsedToday).toBe(1);
            expect(res.reviewUsedToday).toBe(1);
            expect(res.queue.map(c => c.id).sort()).toEqual(['new-1', 'rev-1']);
            expect(res.deferredByLimit.map(c => c.id)).toEqual(['new-2', 'rev-2']);
        });

        it('buries sibling cards by normalized problem URL before applying caps and interleaving', () => {
            const now = new Date(2026, 11, 7, 3, 30, 0, 0).getTime(); // 3:30 AM -> 2026-12-06 study day

            const sib1 = {
                ...makeCard('sib-1', 100, ['dp']),
                problemUrl: 'https://leetcode.com/problems/coin-change/description/'
            };
            const sib2 = {
                ...makeCard('sib-2', 200, ['dp']),
                problemUrl: 'https://leetcode.com/problems/coin-change/#cloze-2'
            };
            const other = {
                ...makeCard('other', 150, ['array']),
                problemUrl: 'https://leetcode.com/problems/two-sum/'
            };

            const res = buildStudyQueue([sib1, sib2, other], {
                now,
                rolloverHour: 4,
                burySiblings: true,
                dailyReviewLimit: 2
            });

            expect(res.studyDayKey).toBe('2026-12-06');
            expect(res.buriedCards.map(c => c.id)).toEqual(['sib-2']);
            expect(res.queue.map(c => c.id)).toEqual(['sib-1', 'other']);
            expect(res.deferredByLimit).toHaveLength(0);
        });
    });
});
