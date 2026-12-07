import { describe, it, expect } from '@jest/globals';
import { interleaveDueCards } from '@tracker/scheduler/queueInterleaver';
import { Card, State, TagEntry } from '../../../../../types/domain';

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
});
