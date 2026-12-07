/**
 * @file tests/unit/features/tracker/clozeParser.test.ts
 * @description Unit tests for cloze deletion parsing, code-block exclusion,
 * malformed tokens, and display state computation.
 */

import { describe, it, expect } from '@jest/globals';
import {
    parseClozeText,
    getClozeIndices,
    computeClozeTokenDisplay
} from '../../../../features/tracker/utils/clozeParser';

describe('clozeParser', () => {
    describe('parseClozeText', () => {
        it('returns empty result for empty or non-string input', () => {
            expect(parseClozeText('')).toEqual({ segments: [], indices: [], hasCloze: false });
            expect(parseClozeText(null as unknown as string)).toEqual({ segments: [], indices: [], hasCloze: false });
        });

        it('parses multiple c1/c2 cloze groups with and without hints', () => {
            const input = 'Use {{c1::monotonic stack::data structure}} in {{c2::O(n)}} time.';
            const result = parseClozeText(input);

            expect(result.hasCloze).toBe(true);
            expect(result.indices).toEqual([1, 2]);
            expect(result.segments).toHaveLength(5);

            expect(result.segments[1]).toMatchObject({
                type: 'cloze',
                clozeIndex: 1,
                answer: 'monotonic stack',
                hint: 'data structure'
            });
            expect(result.segments[3]).toMatchObject({
                type: 'cloze',
                clozeIndex: 2,
                answer: 'O(n)',
                hint: undefined
            });
        });

        it('skips cloze syntax inside fenced code blocks (``` and ~~~)', () => {
            const input = [
                'Outside {{c1::two pointers}}.',
                '```ts',
                'const x = "{{c2::should not parse}}";',
                '```',
                '~~~python',
                'y = "{{c3::also ignored}}"',
                '~~~'
            ].join('\n');

            const result = parseClozeText(input);
            expect(result.indices).toEqual([1]);
            expect(result.segments.filter((s) => s.type === 'code')).toHaveLength(2);
            expect(result.segments.filter((s) => s.type === 'cloze')).toHaveLength(1);
        });

        it('skips cloze syntax inside inline code spans', () => {
            const input = 'Avoid `{{c2::inline}}` and ``{{c3::double}}``, use {{c1::sliding window}}.';
            const result = parseClozeText(input);

            expect(result.indices).toEqual([1]);
            expect(result.segments.filter((s) => s.type === 'code')).toHaveLength(2);
            expect(result.segments.find((s) => s.type === 'cloze')?.answer).toBe('sliding window');
        });

        it('treats malformed, unclosed, c0, or empty cloze tokens as plain text', () => {
            const input = 'Bad: {{c0::zero}} {{c1::}} {{c1::unclosed {{c2::valid}}';
            const result = parseClozeText(input);

            expect(result.indices).toEqual([2]);
            expect(result.segments.filter((s) => s.type === 'cloze')).toHaveLength(1);
            expect(result.segments.find((s) => s.type === 'cloze')?.answer).toBe('valid');
        });
    });

    describe('getClozeIndices & computeClozeTokenDisplay', () => {
        it('returns sorted unique indices', () => {
            expect(getClozeIndices('{{c3::c}} {{c1::a}} {{c3::c2}} {{c2::b}}')).toEqual([1, 2, 3]);
        });

        it('masks active cloze with [...] or [hint] before reveal and highlights after reveal', () => {
            const parsed = parseClozeText('{{c1::binary search::algo}} and {{c2::O(log n)}}');
            const c1 = parsed.segments[0];
            const c2 = parsed.segments[2];

            expect(computeClozeTokenDisplay(c1, 1, false)).toEqual({
                isTarget: true,
                isMasked: true,
                isHighlighted: false,
                displayText: '[algo]',
                hint: 'algo'
            });
            expect(computeClozeTokenDisplay(c2, 1, false)).toEqual({
                isTarget: false,
                isMasked: false,
                isHighlighted: false,
                displayText: 'O(log n)',
                hint: undefined
            });
            expect(computeClozeTokenDisplay(c1, 1, true)).toEqual({
                isTarget: true,
                isMasked: false,
                isHighlighted: true,
                displayText: 'binary search',
                hint: 'algo'
            });
            expect(computeClozeTokenDisplay(c2, 0, false).displayText).toBe('[...]');
        });
    });
});
