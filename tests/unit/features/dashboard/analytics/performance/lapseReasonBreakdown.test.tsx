/**
 * @file tests/unit/features/dashboard/analytics/performance/lapseReasonBreakdown.test.tsx
 * @description Unit & component tests for Confidence Score & Lapse Reason diagnostics:
 * - `computeLapseReasonBreakdown` & `LapseReasonBreakdownComponent`
 * - `FsrsScheduler` metadata sanitization (`preConfidence`, `lapseReason`, `lapseNote`)
 * - `BackupManager.sanitizeCardHistoryLogs` backward compatibility & validation
 * - `TrackerCardReviewView` optional `lapseNote` input
 */

import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import {
    computeLapseReasonBreakdown,
    LapseReasonBreakdownComponent
} from '../../../../../../features/dashboard/analytics/performance/lapseReasonBreakdown';
import FsrsScheduler from '../../../../../../features/tracker/scheduler/fsrsScheduler';
import { sanitizeCardHistoryLogs } from '../../../../../../features/common/data/backupManager';
import { TrackerCardReviewView } from '../../../../../../features/tracker/tracker';
import { Card } from '../../../../../../types/domain';

function makeCard(overrides: Partial<Card> = {}): Card {
    return {
        id: 'card-1',
        problemTitle: 'Two Sum',
        problemUrl: 'https://leetcode.com/problems/two-sum/',
        approach: 'Use hash map.',
        due: Date.now(),
        stability: 1,
        difficulty: 5,
        elapsed_days: 0,
        scheduled_days: 1,
        learning_steps: 0,
        reps: 1,
        lapses: 1,
        state: 2,
        tags: ['tag-arrays'],
        historyLog: [],
        ...overrides
    };
}

describe('Confidence Score & Lapse Reason Diagnostics', () => {
    let container: HTMLDivElement;

    beforeEach(() => {
        container = document.createElement('div');
        document.body.appendChild(container);
    });

    afterEach(() => {
        render(null, container);
        container.remove();
        jest.clearAllMocks();
    });

    describe('computeLapseReasonBreakdown & LapseReasonBreakdownComponent', () => {
        it('renders empty state when no attributed lapses exist', () => {
            const cards = [makeCard({ historyLog: [3, { rating: 3, date: Date.now() }] as any })];
            render(<LapseReasonBreakdownComponent cards={cards} />, container);
            expect(container.querySelector('[data-testid="lapse-breakdown-empty"]')).not.toBeNull();
        });

        it('aggregates lapse categories, percentages, recent notes, and respects tag filters', () => {
            const cards = [
                makeCard({
                    id: 'c1',
                    tags: ['tag-arrays'],
                    historyLog: [
                        { rating: 1, date: 1000, lapseReason: 'edge_case', lapseNote: 'Missed empty array' },
                        { rating: 2, date: 2000, lapseReason: 'edge_case', lapseNote: 'Single element case' },
                        { rating: 1, date: 3000, lapseReason: 'time_pressure' }
                    ]
                }),
                makeCard({
                    id: 'c2',
                    tags: ['tag-graphs'],
                    historyLog: [
                        { rating: 1, date: 4000, lapseReason: 'wrong_pattern', lapseNote: 'Used DFS instead of BFS' }
                    ]
                })
            ];

            const allSummary = computeLapseReasonBreakdown(cards);
            expect(allSummary.totalAttributedLapses).toBe(4);
            expect(allSummary.categories[0]).toMatchObject({
                id: 'edge_case',
                label: 'Edge Case',
                count: 2,
                percent: 50,
                recentNotes: ['Missed empty array', 'Single element case']
            });

            render(<LapseReasonBreakdownComponent cards={cards} filterTags={['tag-graphs']} />, container);
            expect(container.querySelector('[data-testid="lapse-breakdown-list"]')?.textContent).toContain('1 attributed lapse');
            expect(container.querySelector('[data-lapse-category="wrong_pattern"]')).not.toBeNull();
            expect(container.querySelector('[data-lapse-category="edge_case"]')).toBeNull();
        });
    });

    describe('FsrsScheduler metadata validation & BackupManager sanitization', () => {
        it('records valid preConfidence, lapseReason, and trimmed/capped lapseNote while ignoring invalid preConfidence', () => {
            const scheduler = new FsrsScheduler();
            const card = makeCard({ historyLog: [] });
            const longNote = `  ${'x'.repeat(320)}  `;
            const reviewed = scheduler.reviewCard(card, 1, null, Date.now(), 1500, {
                preConfidence: 3,
                lapseReason: '  forgot_invariant ',
                lapseNote: longNote
            });

            const lastLog = reviewed.historyLog?.[reviewed.historyLog.length - 1] as any;
            expect(lastLog.preConfidence).toBe(3);
            expect(lastLog.lapseReason).toBe('forgot_invariant');
            expect(lastLog.lapseNote.length).toBe(280);

            const badReviewed = scheduler.reviewCard(makeCard({ historyLog: [] }), 3, null, Date.now(), 1000, {
                preConfidence: 99 as any,
                lapseReason: '   '
            });
            const badLog = badReviewed.historyLog?.[0] as any;
            expect(badLog.preConfidence).toBeUndefined();
            expect(badLog.lapseReason).toBeUndefined();
        });

        it('preserves legacy numeric historyLog entries and strips invalid diagnostic metadata on backup import', () => {
            const cards = [
                makeCard({
                    historyLog: [
                        3,
                        { rating: 1, date: 1000, preConfidence: 2, lapseReason: 'edge_case', lapseNote: '  off-by-one  ' },
                        { rating: 1, date: 2000, preConfidence: 5 as any, lapseReason: '   ', lapseNote: '' }
                    ] as any
                })
            ];

            const sanitized = sanitizeCardHistoryLogs(cards);
            expect(sanitized[0].historyLog?.[0]).toBe(3);
            expect(sanitized[0].historyLog?.[1]).toMatchObject({
                rating: 1,
                preConfidence: 2,
                lapseReason: 'edge_case',
                lapseNote: 'off-by-one'
            });
            expect((sanitized[0].historyLog?.[2] as any).preConfidence).toBeUndefined();
            expect((sanitized[0].historyLog?.[2] as any).lapseReason).toBeUndefined();
            expect((sanitized[0].historyLog?.[2] as any).lapseNote).toBeUndefined();
        });
    });

    describe('TrackerCardReviewView optional lapseNote input', () => {
        it('renders optional lapseNote input when a lapse reason is selected and forwards changes', () => {
            const onLapseNoteChange = jest.fn();
            render(
                <TrackerCardReviewView
                    card={makeCard()}
                    index={1}
                    total={1}
                    isAnswerShown={true}
                    selectedLapseReason="edge_case"
                    lapseNote=""
                    onLapseNoteChange={onLapseNoteChange}
                />,
                container
            );

            let noteInput = container.querySelector('#fsrs-lapse-note-input') as HTMLInputElement | null;
            if (!noteInput) {
                const toggleBtn = container.querySelector('.fsrs-lapse-toggle-btn') as HTMLButtonElement;
                act(() => {
                    toggleBtn.click();
                });
                noteInput = container.querySelector('#fsrs-lapse-note-input') as HTMLInputElement | null;
            }
            expect(noteInput).not.toBeNull();
            noteInput!.value = 'Forgot empty input guard';
            noteInput!.dispatchEvent(new Event('input', { bubbles: true }));
            expect(onLapseNoteChange).toHaveBeenCalledWith('Forgot empty input guard');
        });
    });
});
