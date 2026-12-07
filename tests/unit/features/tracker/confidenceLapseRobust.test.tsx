/**
 * @file tests/unit/features/tracker/confidenceLapseRobust.test.tsx
 * @description Robust unit tests for Confidence Score & Lapse Reason across:
 * - FsrsScheduler metadata sanitization & rapid-review debounce
 * - Tracker & TrackerCardReviewView input sanitization & rating constraints
 * - CalibrationChart & computeCalibrationStats
 * - ConfidenceBand & ConfidenceBandPolygon
 * - LapseReasonBreakdownComponent & computeLapseReasonBreakdown
 * - SummaryGenerator leech lapseReason extraction
 */

jest.mock('../../../../features/common/utils/cardUtils', () => {
    const actual = jest.requireActual('../../../../features/common/utils/cardUtils') as Record<string, any>;
    if (typeof actual.hasMeaningfulDraftContent === 'function' && typeof actual.updateApproachDrafts === 'function') {
        return actual;
    }
    return {
        ...actual,
        hasMeaningfulDraftContent: () => false,
        updateApproachDrafts: () => Promise.resolve()
    };
});

import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import FsrsScheduler from '../../../../features/tracker/scheduler/fsrsScheduler';
import {
    Tracker,
    TrackerCardReviewView,
    LAPSE_REASONS
} from '../../../../features/tracker/tracker';
import {
    CalibrationChart,
    CALIBRATION_MIN_REVIEWS,
    computeCalibrationStats
} from '../../../../features/dashboard/analytics/memory/calibrationChart';
import {
    ConfidenceBand,
    ConfidenceBandPolygon,
    PointR
} from '../../../../features/dashboard/analytics/memory/confidenceBand';
import {
    computeLapseReasonBreakdown,
    LapseReasonBreakdownComponent
} from '../../../../features/dashboard/analytics/performance/lapseReasonBreakdown';
import { generateSummaryReport } from '../../../../features/dashboard/summary/summaryGenerator';
import { DataUtils } from '../../../../features/dashboard/analytics/utils/dataUtils';
import { MAX_LAPSE_NOTE_LENGTH } from '../../../../features/common/constants';
import { Card, State } from '../../../../types/domain';

function makeCard(overrides: Partial<Card> = {}): Card {
    return {
        id: 'card-1',
        problemTitle: 'Two Sum',
        problemUrl: 'https://leetcode.com/problems/two-sum/',
        approach: 'Use a hash map for O(1) complement lookup.',
        due: Date.now() - 1000,
        stability: 3,
        difficulty: 5,
        elapsed_days: 1,
        scheduled_days: 3,
        learning_steps: 0,
        reps: 2,
        lapses: 0,
        state: State.Review,
        tags: ['Arrays'],
        historyLog: [],
        ...overrides
    };
}

describe('FsrsScheduler — confidence & lapse metadata sanitization and debounce', () => {
    it('accepts valid preConfidence (1, 2, 3) and rejects out-of-range or non-numeric values', () => {
        const scheduler = new FsrsScheduler();
        for (const valid of [1, 2, 3] as const) {
            const res = scheduler.reviewCard(makeCard(), 3, null, Date.now(), 1000, { preConfidence: valid });
            expect((res.historyLog?.[0] as any).preConfidence).toBe(valid);
        }

        for (const invalid of [0, 4, -1, NaN, '2', null] as any[]) {
            const res = scheduler.reviewCard(makeCard(), 3, null, Date.now(), 1000, { preConfidence: invalid });
            expect((res.historyLog?.[0] as any).preConfidence).toBeUndefined();
        }
    });

    it('trims lapseReason and caps lapseNote at 280 chars while omitting blank strings', () => {
        const scheduler = new FsrsScheduler();
        const res = scheduler.reviewCard(makeCard(), 1, null, Date.now(), 500, {
            lapseReason: '  edge_case  ',
            lapseNote: `   ${'a'.repeat(350)}   `
        });
        const log = res.historyLog?.[0] as any;
        expect(log.lapseReason).toBe('edge_case');
        expect(log.lapseNote).toBe('a'.repeat(280));

        const blankRes = scheduler.reviewCard(makeCard(), 1, null, Date.now(), 500, {
            lapseReason: '   ',
            lapseNote: '\t\n '
        });
        const blankLog = blankRes.historyLog?.[0] as any;
        expect(blankLog.lapseReason).toBeUndefined();
        expect(blankLog.lapseNote).toBeUndefined();
    });

    it('merges metadata onto existing log entry during rapid duplicate rating debounce (<= 1 min)', () => {
        const scheduler = new FsrsScheduler();
        const t0 = Date.now();
        const first = scheduler.reviewCard(makeCard({ last_review: t0 - 86_400_000 }), 1, null, t0, 1000);
        const second = scheduler.reviewCard(first, 1, null, t0 + 15_000, 500, {
            lapseReason: 'wrong_pattern',
            lapseNote: 'Used BFS instead of Dijkstra'
        });

        expect(second.historyLog?.length).toBe(1);
        expect(second.historyLog?.[0]).toMatchObject({
            rating: 1,
            duration: 1500,
            lapseReason: 'wrong_pattern',
            lapseNote: 'Used BFS instead of Dijkstra'
        });
    });

    it('reverts to preState and applies new metadata when correcting rating within 1 minute', () => {
        const scheduler = new FsrsScheduler();
        const t0 = Date.now();
        const first = scheduler.reviewCard(makeCard({ last_review: t0 - 86_400_000 }), 3, null, t0, 1000, { preConfidence: 3 });
        const corrected = scheduler.reviewCard(first, 1, null, t0 + 10_000, 2000, {
            lapseReason: 'forgot_invariant',
            lapseNote: 'Forgot loop invariant'
        });

        expect(corrected.historyLog?.length).toBe(1);
        const log = corrected.historyLog?.[0] as any;
        expect(log.rating).toBe(1);
        expect(log.lapseReason).toBe('forgot_invariant');
        expect(log.lapseNote).toBe('Forgot loop invariant');
    });

    it('preserves legacy numeric historyLog entries when appending new review with metadata', () => {
        const scheduler = new FsrsScheduler();
        const legacyCard = makeCard({ historyLog: [3, 4] as any });
        const reviewed = scheduler.reviewCard(legacyCard, 3, null, Date.now(), 1200, { preConfidence: 2 });

        expect(reviewed.historyLog?.length).toBe(3);
        expect(reviewed.historyLog?.[0]).toBe(3);
        expect(reviewed.historyLog?.[1]).toBe(4);
        expect((reviewed.historyLog?.[2] as any).preConfidence).toBe(2);
    });
});

describe('Tracker & TrackerCardReviewView — confidence/lapse UI, sanitization, and rating constraints', () => {
    let container: HTMLDivElement;

    beforeEach(() => {
        container = document.createElement('div');
        document.body.appendChild(container);
        (global as any).chrome = {
            runtime: { id: 'ext-test' },
            storage: {
                local: {
                    get: jest.fn((_k: any, cb?: any) => { if (cb) cb({}); return Promise.resolve({}); }),
                    set: jest.fn((_d: any, cb?: any) => { if (cb) cb(); return Promise.resolve(); })
                }
            }
        };
    });

    afterEach(() => {
        render(null, container);
        container.remove();
        jest.clearAllMocks();
    });

    it('renders confidence selector (Low/Medium/High) and toggles selection & clearing', () => {
        const onPreConfidenceChange = jest.fn();
        act(() => {
            render(
                <TrackerCardReviewView
                    card={makeCard()}
                    index={1}
                    total={1}
                    isAnswerShown={true}
                    preConfidence={null}
                    onPreConfidenceChange={onPreConfidenceChange}
                />,
                container
            );
        });

        // Open optional Confidence & Lapse Tag disclosure
        const toggleBtn = container.querySelector('.fsrs-lapse-toggle-btn') as HTMLButtonElement;
        expect(toggleBtn).not.toBeNull();
        act(() => { toggleBtn.click(); });

        const medBtn = container.querySelector('button[data-confidence="2"]') as HTMLButtonElement;
        expect(medBtn).not.toBeNull();
        expect(medBtn.getAttribute('aria-pressed')).toBe('false');

        act(() => { medBtn.click(); });
        expect(onPreConfidenceChange).toHaveBeenLastCalledWith(2);

        act(() => {
            render(
                <TrackerCardReviewView
                    card={makeCard()}
                    index={1}
                    total={1}
                    isAnswerShown={true}
                    preConfidence={2}
                    onPreConfidenceChange={onPreConfidenceChange}
                />,
                container
            );
        });
        expect(medBtn.getAttribute('aria-pressed')).toBe('true');
        expect(medBtn.classList.contains('fsrs-confidence-active')).toBe(true);

        act(() => { medBtn.click(); });
        expect(onPreConfidenceChange).toHaveBeenLastCalledWith(null);
    });

    it('disables Again & Hard when valid preConfidence is selected, keeping Good & Easy enabled', () => {
        act(() => {
            render(
                <TrackerCardReviewView
                    card={makeCard()}
                    index={1}
                    total={1}
                    isAnswerShown={true}
                    preConfidence={3}
                />,
                container
            );
        });

        expect((container.querySelector('button[data-rating="1"]') as HTMLButtonElement).disabled).toBe(true);
        expect((container.querySelector('button[data-rating="2"]') as HTMLButtonElement).disabled).toBe(true);
        expect((container.querySelector('button[data-rating="3"]') as HTMLButtonElement).disabled).toBe(false);
        expect((container.querySelector('button[data-rating="4"]') as HTMLButtonElement).disabled).toBe(false);
    });

    it('disables Good & Easy when valid selectedLapseReason is selected, keeping Again & Hard enabled', () => {
        act(() => {
            render(
                <TrackerCardReviewView
                    card={makeCard()}
                    index={1}
                    total={1}
                    isAnswerShown={true}
                    selectedLapseReason="edge_case"
                />,
                container
            );
        });

        expect((container.querySelector('button[data-rating="1"]') as HTMLButtonElement).disabled).toBe(false);
        expect((container.querySelector('button[data-rating="2"]') as HTMLButtonElement).disabled).toBe(false);
        expect((container.querySelector('button[data-rating="3"]') as HTMLButtonElement).disabled).toBe(true);
        expect((container.querySelector('button[data-rating="4"]') as HTMLButtonElement).disabled).toBe(true);
    });

    it('ignores invalid preConfidence and invalid selectedLapseReason without disabling rating buttons', () => {
        act(() => {
            render(
                <TrackerCardReviewView
                    card={makeCard()}
                    index={1}
                    total={1}
                    isAnswerShown={true}
                    preConfidence={99 as any}
                    selectedLapseReason="invented_reason"
                />,
                container
            );
        });

        for (const r of ['1', '2', '3', '4']) {
            expect((container.querySelector(`button[data-rating="${r}"]`) as HTMLButtonElement).disabled).toBe(false);
        }
    });

    it('renders all LAPSE_REASONS chips and enforces MAX_LAPSE_NOTE_LENGTH on lapseNote input', () => {
        const onLapseNoteChange = jest.fn();
        act(() => {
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
        });

        for (const reason of LAPSE_REASONS) {
            expect(container.querySelector(`button[data-lapse-reason="${reason.id}"]`)).not.toBeNull();
        }

        const noteInput = container.querySelector('.fsrs-lapse-note-input') as HTMLInputElement;
        expect(noteInput).not.toBeNull();
        expect(noteInput.maxLength).toBe(MAX_LAPSE_NOTE_LENGTH);

        act(() => {
            noteInput.value = 'Missed null root check';
            noteInput.dispatchEvent(new Event('input', { bubbles: true }));
        });
        expect(onLapseNoteChange).toHaveBeenCalledWith('Missed null root check');
    });

    it('Tracker.handleRating sanitizes out-of-range ratings and enforces metadata rules per rating', () => {
        const tracker = new Tracker();
        const card = makeCard({ id: 'c-rec', historyLog: [] });
        tracker.state.cards = [card];
        tracker.state.topicWeights = {};
        tracker.state.scheduler = new FsrsScheduler();

        // Rating 0 clamps to 1 (Again) -> preserves preConfidence (needed for Illusion of Knowing) and keeps valid lapseReason & capped lapseNote
        tracker.handleRating(card, 0, 1000, {
            preConfidence: 3,
            lapseReason: 'edge_case',
            lapseNote: `  ${'z'.repeat(320)}  `
        });
        let updatedCard = tracker.state.cards[0];
        let lastLog = updatedCard.historyLog!.slice(-1)[0] as any;
        expect(lastLog.rating).toBe(1);
        expect(lastLog.preConfidence).toBe(3);
        expect(lastLog.lapseReason).toBe('edge_case');
        expect(lastLog.lapseNote.length).toBe(MAX_LAPSE_NOTE_LENGTH);

        // Rating 99 clamps to 4 (Easy) -> strips lapseReason/lapseNote, keeps valid preConfidence (after 1m debounce window)
        updatedCard = { ...updatedCard, historyLog: [] };
        tracker.state.cards[0] = updatedCard;
        tracker.handleRating(updatedCard, 99, 1000, {
            preConfidence: 2,
            lapseReason: 'edge_case',
            lapseNote: 'Should be stripped'
        });
        updatedCard = tracker.state.cards[0];
        lastLog = updatedCard.historyLog!.slice(-1)[0] as any;
        expect(lastLog.rating).toBe(4);
        expect(lastLog.preConfidence).toBe(2);
        expect(lastLog.lapseReason).toBeUndefined();
        expect(lastLog.lapseNote).toBeUndefined();

        // Rating NaN defaults to 3 (Good)
        updatedCard = { ...updatedCard, historyLog: [] };
        tracker.state.cards[0] = updatedCard;
        tracker.handleRating(updatedCard, NaN, 1000, { preConfidence: 1 });
        lastLog = tracker.state.cards[0].historyLog!.slice(-1)[0] as any;
        expect(lastLog.rating).toBe(3);
        expect(lastLog.preConfidence).toBe(1);
    });

    it('Tracker.handleRating drops lapseNote when lapseReason is invalid for rating <= 2', () => {
        const tracker = new Tracker();
        const card = makeCard({ id: 'c-drop', historyLog: [] });
        tracker.state.cards = [card];
        tracker.state.topicWeights = {};
        tracker.state.scheduler = new FsrsScheduler();

        tracker.handleRating(card, 2, 1000, {
            lapseReason: 'not_in_allowlist',
            lapseNote: 'Orphan note'
        });

        const log = tracker.state.cards[0].historyLog![0] as any;
        expect(log.lapseReason).toBeUndefined();
        expect(log.lapseNote).toBeUndefined();
    });

    it('Tracker.showReviewFeedback displays Illusion of Knowing warning for preConfidence=3 and rating=1', () => {
        const tracker = new Tracker();
        const setFeedbackMsg = jest.fn();
        const setFeedbackVisible = jest.fn();
        tracker._appControls = { setFeedbackMsg, setFeedbackVisible } as any;

        (chrome.storage.local.get as jest.Mock).mockImplementation((_k: any, cb: any) => {
            cb({ fsrsActivity: {}, dailyGoalTarget: 10 });
        });

        tracker.showReviewFeedback(1, 3);
        expect(setFeedbackMsg).toHaveBeenCalledWith(expect.stringContaining('Illusion of Knowing: High confidence vs Again'));
        expect(setFeedbackVisible).toHaveBeenCalledWith(true);
    });

    it('Tracker.recordLapseReasonForCard updates object log entry and safely ignores legacy numeric logs', () => {
        const tracker = new Tracker();
        const objCard = makeCard({
            id: 'c-obj',
            historyLog: [{ rating: 1, date: Date.now() }]
        });
        const numCard = makeCard({
            id: 'c-num',
            historyLog: [1] as any
        });
        tracker.state.cards = [objCard, numCard];
        tracker.state.topicWeights = {};
        tracker.state.scheduler = new FsrsScheduler();

        tracker.recordLapseReasonForCard('c-obj', 'time_pressure');
        expect((objCard.historyLog![0] as any).lapseReason).toBe('time_pressure');

        expect(() => tracker.recordLapseReasonForCard('c-num', 'time_pressure')).not.toThrow();
        expect(numCard.historyLog![0]).toBe(1);
    });
});

describe('CalibrationChart & computeCalibrationStats', () => {
    let container: HTMLDivElement;

    beforeEach(() => {
        container = document.createElement('div');
        document.body.appendChild(container);
    });

    afterEach(() => {
        render(null, container);
        container.remove();
    });

    it('handles empty, null, non-array cards and legacy numeric historyLog safely', () => {
        const emptyStats = computeCalibrationStats(null as any);
        expect(emptyStats.totalConfidenceReviews).toBe(0);
        expect(emptyStats.overconfidenceIndex).toBe(0);
        expect(emptyStats.topOverconfidentTopics).toEqual([]);

        const legacyStats = computeCalibrationStats([
            makeCard({ historyLog: [3, 4, null as any, { rating: 0, date: 1000, preConfidence: 3 }] as any })
        ]);
        expect(legacyStats.totalConfidenceReviews).toBe(0);
    });

    it('computes calibration buckets, overconfidenceIndex, and top 3 overconfident topics sorted by gap', () => {
        const cards: Card[] = [
            makeCard({
                id: 'c1',
                tags: ['Graphs'],
                historyLog: [
                    { rating: 1, date: 1000, preConfidence: 3 },
                    { rating: 1, date: 2000, preConfidence: 3 }
                ]
            }),
            makeCard({
                id: 'c2',
                tags: ['DP'],
                historyLog: [
                    { rating: 1, date: 1000, preConfidence: 3 },
                    { rating: 3, date: 2000, preConfidence: 3 }
                ]
            }),
            makeCard({
                id: 'c3',
                tags: ['Trees'],
                historyLog: [
                    { rating: 1, date: 1000, preConfidence: 2 }
                ]
            }),
            makeCard({
                id: 'c4',
                tags: ['Arrays'], // Well calibrated: Low confidence (0.33 expected) -> 100% recalled
                historyLog: [
                    { rating: 3, date: 1000, preConfidence: 1 }
                ]
            }),
            makeCard({
                id: 'c5',
                tags: [], // Untagged fallback
                historyLog: [
                    { rating: 1, date: 1000, preConfidence: 3 }
                ]
            })
        ];

        const stats = computeCalibrationStats(cards);
        expect(stats.totalConfidenceReviews).toBe(7);
        expect(stats.highConfidenceTotal).toBe(5);
        expect(stats.highConfidenceLapses).toBe(4);
        expect(stats.overconfidenceIndex).toBe(80);

        expect(stats.buckets[0]).toMatchObject({ level: 1, total: 1, recalled: 1, actualRecall: 1 });
        expect(stats.buckets[1]).toMatchObject({ level: 2, total: 1, recalled: 0, actualRecall: 0 });
        expect(stats.buckets[2]).toMatchObject({ level: 3, total: 5, recalled: 1, actualRecall: 0.2 });

        // Top 3 overconfident topics: Arrays has negative gap so excluded; remaining 4 capped at 3
        expect(stats.topOverconfidentTopics.length).toBe(3);
        expect(stats.topOverconfidentTopics.map(t => t.tag)).toEqual(['Graphs', 'Untagged', 'Trees']);
    });

    it('renders empty state below CALIBRATION_MIN_REVIEWS and renders chart with danger class when overconfidence > 20%', () => {
        const fewCards = [
            makeCard({
                historyLog: Array.from({ length: CALIBRATION_MIN_REVIEWS - 1 }, (_, i) => ({
                    rating: 3,
                    date: 1000 + i,
                    preConfidence: 3 as const
                }))
            })
        ];
        const fewUtils = new DataUtils(fewCards, {}, new FsrsScheduler());
        act(() => { render(<CalibrationChart dataUtils={fewUtils} />, container); });
        expect(container.querySelector('.calibration-empty')).not.toBeNull();
        expect(container.querySelector('.calibration-svg')).toBeNull();

        const manyCards = [
            makeCard({
                tags: ['DP'],
                historyLog: [
                    ...Array.from({ length: 7 }, (_, i) => ({ rating: 3, date: 1000 + i, preConfidence: 3 as const })),
                    ...Array.from({ length: 3 }, (_, i) => ({ rating: 1, date: 2000 + i, preConfidence: 3 as const }))
                ]
            })
        ];
        const manyUtils = new DataUtils(manyCards, {}, new FsrsScheduler());
        act(() => { render(<CalibrationChart dataUtils={manyUtils} />, container); });
        expect(container.querySelector('.calibration-svg')).not.toBeNull();
        const kpiVal = container.querySelector('.overconfidence-index-value') as HTMLElement;
        expect(kpiVal.textContent).toBe('30%');
        expect(kpiVal.classList.contains('calibration-kpi-val--danger')).toBe(true);
    });

    it('omits danger class on overconfidence-index-value when overconfidenceIndex <= 20%', () => {
        const cards = [
            makeCard({
                historyLog: [
                    ...Array.from({ length: 8 }, (_, i) => ({ rating: 3, date: 1000 + i, preConfidence: 3 as const })),
                    ...Array.from({ length: 2 }, (_, i) => ({ rating: 1, date: 2000 + i, preConfidence: 3 as const }))
                ]
            })
        ];
        const utils = new DataUtils(cards, {}, new FsrsScheduler());
        act(() => { render(<CalibrationChart dataUtils={utils} />, container); });
        const kpiVal = container.querySelector('.overconfidence-index-value') as HTMLElement;
        expect(kpiVal.textContent).toBe('20%');
        expect(kpiVal.classList.contains('calibration-kpi-val--danger')).toBe(false);
    });
});

describe('ConfidenceBand & ConfidenceBandPolygon', () => {
    let container: HTMLDivElement;
    const samplePoints: PointR[] = [
        { t: 0, R: 0.98, x: 40, y: 20 },
        { t: 10, R: 0.85, x: 140, y: 50 },
        { t: 30, R: 0.7, x: 340, y: 90 }
    ];

    beforeEach(() => {
        container = document.createElement('div');
        document.body.appendChild(container);
    });

    afterEach(() => {
        render(null, container);
        container.remove();
    });

    it('ConfidenceBand.renderBand returns empty string for invalid inputs (<2 points, n<1, null)', () => {
        expect(ConfidenceBand.renderBand([], '#fff', 10)).toBe('');
        expect(ConfidenceBand.renderBand([samplePoints[0]], '#fff', 10)).toBe('');
        expect(ConfidenceBand.renderBand(samplePoints, '#fff', 0)).toBe('');
        expect(ConfidenceBand.renderBand(null as any, '#fff', 10)).toBe('');
    });

    it('ConfidenceBand.renderBand narrows margin as sample size n increases and clamps R to [0, 1]', () => {
        const wide = ConfidenceBand.renderBand(samplePoints, '#38bdf8', 1);
        const narrow = ConfidenceBand.renderBand(samplePoints, '#38bdf8', 10000);
        expect(wide).toContain('<polygon');
        expect(wide).toContain('fill="#38bdf8"');
        expect(wide).not.toBe(narrow);

        // Extract top y of first point (t=0, R=0.98, y=20): with n=1, margin=0.1, rTop clamped to 1.0 -> dyTop = 0.02 * -190 = -3.8
        const firstCoordMatch = wide.match(/points="([^ ]+)/);
        const yTop = parseFloat(firstCoordMatch![1].split(',')[1]);
        expect(yTop).toBeCloseTo(20 - 0.02 * 190, 5);
    });

    it('ConfidenceBandPolygon renders null on invalid inputs and polygon on valid inputs', () => {
        act(() => {
            render(<svg><ConfidenceBandPolygon points={[samplePoints[0]]} color="#f00" n={5} /></svg>, container);
        });
        expect(container.querySelector('polygon')).toBeNull();

        act(() => {
            render(<svg><ConfidenceBandPolygon points={samplePoints} color="#22c55e" n={25} /></svg>, container);
        });
        const poly = container.querySelector('polygon.confidence-band');
        expect(poly).not.toBeNull();
        expect(poly?.getAttribute('fill')).toBe('#22c55e');
        expect(poly?.getAttribute('opacity')).toBe('0.15');
    });
});

describe('LapseReasonBreakdown & SummaryGenerator leech extraction', () => {
    let container: HTMLDivElement;

    beforeEach(() => {
        container = document.createElement('div');
        document.body.appendChild(container);
    });

    afterEach(() => {
        render(null, container);
        container.remove();
    });

    it('computeLapseReasonBreakdown caps recentNotes at 3, falls back unknown IDs, and sorts by count desc then label asc', () => {
        const cards: Card[] = [
            makeCard({
                id: 'c1',
                historyLog: [
                    { rating: 1, date: 1, lapseReason: 'edge_case', lapseNote: 'n1' },
                    { rating: 1, date: 2, lapseReason: 'edge_case', lapseNote: 'n2' },
                    { rating: 1, date: 3, lapseReason: 'edge_case', lapseNote: 'n3' },
                    { rating: 1, date: 4, lapseReason: 'edge_case', lapseNote: 'n4-should-be-capped' },
                    { rating: 1, date: 5, lapseReason: 'custom_reason' },
                    { rating: 1, date: 6, lapseReason: '   ' }
                ]
            })
        ];

        const summary = computeLapseReasonBreakdown(cards);
        expect(summary.totalAttributedLapses).toBe(5);
        expect(summary.categories[0]).toMatchObject({
            id: 'edge_case',
            label: 'Edge Case',
            count: 4,
            percent: 80,
            recentNotes: ['n1', 'n2', 'n3']
        });
        expect(summary.categories[1]).toMatchObject({
            id: 'custom_reason',
            label: 'custom_reason',
            count: 1,
            percent: 20
        });
    });

    it('LapseReasonBreakdownComponent renders bar widths and recentNotes list', () => {
        const cards = [
            makeCard({
                historyLog: [
                    { rating: 1, date: 1, lapseReason: 'time_pressure', lapseNote: 'Ran out of time' }
                ]
            })
        ];

        act(() => {
            render(<LapseReasonBreakdownComponent cards={cards} />, container);
        });

        const fill = container.querySelector('.lapse-breakdown-bar-fill') as HTMLElement;
        expect(fill.style.width).toBe('100%');
        expect(container.querySelector('.lapse-breakdown-notes')?.textContent).toContain('Ran out of time');
    });

    it('SummaryGenerator extracts latest non-blank lapseReason for leech cards (lapses >= 3)', () => {
        const now = Date.now();
        const cards: Card[] = [
            makeCard({
                id: 'leech-1',
                lapses: 3,
                historyLog: [
                    { rating: 1, date: now - 5000, lapseReason: 'wrong_pattern' },
                    { rating: 1, date: now - 2000, lapseReason: 'forgot_invariant' },
                    { rating: 1, date: now - 1000, lapseReason: '   ' }
                ]
            }),
            makeCard({
                id: 'leech-2',
                lapses: 4,
                historyLog: [1, 1, 1] as any
            }),
            makeCard({
                id: 'non-leech',
                lapses: 2,
                historyLog: [{ rating: 1, date: now - 1000, lapseReason: 'edge_case' }]
            })
        ];

        const digest = generateSummaryReport(cards, {}, 'weekly', now);
        expect(digest.leechCount).toBe(2);
        const l1 = digest.leechCards.find(c => c.id === 'leech-1');
        const l2 = digest.leechCards.find(c => c.id === 'leech-2');
        expect(l1?.latestLapseReason).toBe('forgot_invariant');
        expect(l2?.latestLapseReason).toBeUndefined();
    });

    it('computeCalibrationStats uses hydrateTags and tie-breaks identical gaps by highConfLapses then total', () => {
        const cards: Card[] = [
            makeCard({
                id: 't1',
                tags: ['uuid-1'],
                historyLog: [
                    { rating: 1, date: 1, preConfidence: 3 },
                    { rating: 1, date: 2, preConfidence: 3 }
                ]
            }),
            makeCard({
                id: 't2',
                tags: ['uuid-2'],
                historyLog: [
                    { rating: 1, date: 1, preConfidence: 3 }
                ]
            })
        ];

        const stats = computeCalibrationStats(cards, (tags) => (tags || []).map(t => (t === 'uuid-1' ? 'DP' : 'Graphs')));
        expect(stats.topOverconfidentTopics.map(t => t.tag)).toEqual(['DP', 'Graphs']);
        expect(stats.topOverconfidentTopics[0].highConfLapses).toBe(2);
    });

    it('TrackerCardReviewView handleSafeRate clears conflicting metadata on rating click', () => {
        const onSelectLapseReason = jest.fn();
        const onRate = jest.fn();
        act(() => {
            render(
                <TrackerCardReviewView
                    card={makeCard()}
                    index={1}
                    total={1}
                    isAnswerShown={true}
                    selectedLapseReason="edge_case"
                    onSelectLapseReason={onSelectLapseReason}
                    onRate={onRate}
                />,
                container
            );
        });

        // Clicking Again (1) keeps lapseReason and invokes onRate(1)
        const againBtn = container.querySelector('button[data-rating="1"]') as HTMLButtonElement;
        act(() => { againBtn.click(); });
        expect(onRate).toHaveBeenLastCalledWith(1);
        expect(onSelectLapseReason).not.toHaveBeenCalled();
    });

    it('FsrsScheduler.reviewCard omits metadata keys when metadata is undefined or empty', () => {
        const scheduler = new FsrsScheduler();
        const reviewed = scheduler.reviewCard(makeCard({ historyLog: [] }), 3, null, Date.now(), 500);
        const log = reviewed.historyLog?.[0] as any;
        expect('preConfidence' in log).toBe(false);
        expect('lapseReason' in log).toBe(false);
        expect('lapseNote' in log).toBe(false);
    });

    it('LapseReasonBreakdownComponent renders empty state when filterTags match no attributed lapses', () => {
        const cards = [
            makeCard({
                tags: ['Arrays'],
                historyLog: [{ rating: 1, date: 1, lapseReason: 'edge_case' }]
            })
        ];
        act(() => {
            render(<LapseReasonBreakdownComponent cards={cards} filterTags={['Graphs']} />, container);
        });
        expect(container.querySelector('[data-testid="lapse-breakdown-empty"]')).not.toBeNull();
    });
});
