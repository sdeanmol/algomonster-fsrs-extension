import { h, render } from 'preact';
import { describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import {
    CalibrationChart,
    CALIBRATION_MIN_REVIEWS,
    computeCalibrationStats
} from '../../../../../../features/dashboard/analytics/memory/calibrationChart';
import { MemoryTab } from '../../../../../../features/dashboard/analytics/memory/memory';
import { DataUtils } from '../../../../../../features/dashboard/analytics/utils/dataUtils';
import { Card } from '../../../../../../types/domain';

function makeCard(id: string, tags: string[], logs: Array<{ rating: number; preConfidence?: 1 | 2 | 3; date: number }>): Card {
    return {
        id,
        problemTitle: `Problem ${id}`,
        problemUrl: `https://leetcode.com/problems/${id}`,
        tags,
        due: Date.now(),
        stability: 5,
        difficulty: 5,
        elapsed_days: 1,
        scheduled_days: 1,
        learning_steps: 0,
        reps: logs.length,
        lapses: logs.filter(l => l.rating === 1).length,
        state: 2,
        historyLog: logs
    };
}

describe('CalibrationChart & computeCalibrationStats (TASK-015)', () => {
    let container: HTMLDivElement;

    beforeEach(() => {
        container = document.createElement('div');
        document.body.appendChild(container);
    });

    afterEach(() => {
        render(null, container);
        container.remove();
    });

    it('renders empty-state callout when fewer than 10 preConfidence reviews exist', () => {
        const now = Date.now();
        const card = makeCard('c1', ['DP'], [
            { rating: 3, preConfidence: 2, date: now - 5000 },
            { rating: 1, preConfidence: 3, date: now - 4000 },
            { rating: 3, date: now - 3000 } // no preConfidence
        ]);
        const dataUtils = new DataUtils([card], {}, null);

        render(<CalibrationChart dataUtils={dataUtils} />, container);

        expect(container.querySelector('.calibration-empty')).not.toBeNull();
        expect(container.textContent).toContain(`2/${CALIBRATION_MIN_REVIEWS} reviews`);
        expect(container.querySelector('.calibration-svg')).toBeNull();
    });

    it('renders SVG calibration plot, Overconfidence Index, and top 3 overconfident topics when >= 10 reviews exist', () => {
        const now = Date.now();
        const cards: Card[] = [
            // DP: 4 High-confidence reviews, all failed (rating 1) -> huge overconfidence gap
            makeCard('dp1', ['DP'], [
                { rating: 1, preConfidence: 3, date: now - 10000 },
                { rating: 1, preConfidence: 3, date: now - 9000 },
                { rating: 1, preConfidence: 3, date: now - 8000 },
                { rating: 1, preConfidence: 3, date: now - 7000 }
            ]),
            // Graphs: 2 Medium-confidence reviews, both failed
            makeCard('g1', ['Graphs'], [
                { rating: 1, preConfidence: 2, date: now - 6000 },
                { rating: 1, preConfidence: 2, date: now - 5000 }
            ]),
            // Trees: 2 High-confidence reviews, 1 failed, 1 passed
            makeCard('t1', ['Trees'], [
                { rating: 1, preConfidence: 3, date: now - 4000 },
                { rating: 3, preConfidence: 3, date: now - 3000 }
            ]),
            // Arrays: 3 Low-confidence reviews, all passed -> well calibrated / underconfident
            makeCard('a1', ['Arrays'], [
                { rating: 3, preConfidence: 1, date: now - 2000 },
                { rating: 3, preConfidence: 1, date: now - 1000 },
                { rating: 3, preConfidence: 1, date: now - 500 }
            ])
        ];

        const dataUtils = new DataUtils(cards, {}, null);
        render(<CalibrationChart dataUtils={dataUtils} />, container);

        expect(container.querySelector('.calibration-empty')).toBeNull();
        expect(container.querySelector('.calibration-svg')).not.toBeNull();
        expect(container.querySelectorAll('.calibration-bar').length).toBe(3);

        // High-confidence total = 6 (4 DP + 2 Trees), lapses = 5 (4 DP + 1 Trees) -> 83%
        expect(container.querySelector('.overconfidence-index-value')?.textContent).toBe('83%');
        expect(container.textContent).toContain('5/6 High-confidence lapses');

        // Top 3 overconfident topics should list DP, Graphs, Trees (and not Arrays)
        const topicsText = container.querySelector('.calibration-topics-list')?.textContent || '';
        expect(topicsText).toContain('DP');
        expect(topicsText).toContain('Graphs');
        expect(topicsText).toContain('Trees');
        expect(topicsText).not.toContain('Arrays');
    });

    it('computes calibration buckets accurately via computeCalibrationStats', () => {
        const now = Date.now();
        const card = makeCard('c1', ['Greedy'], [
            { rating: 3, preConfidence: 1, date: now - 3000 },
            { rating: 1, preConfidence: 1, date: now - 2000 },
            { rating: 4, preConfidence: 3, date: now - 1000 }
        ]);
        const stats = computeCalibrationStats([card]);

        expect(stats.totalConfidenceReviews).toBe(3);
        const low = stats.buckets.find(b => b.level === 1);
        const high = stats.buckets.find(b => b.level === 3);
        expect(low?.total).toBe(2);
        expect(low?.actualRecall).toBeCloseTo(0.5);
        expect(high?.total).toBe(1);
        expect(high?.actualRecall).toBe(1);
        expect(stats.overconfidenceIndex).toBe(0);
    });

    it('mounts CalibrationChart inside MemoryTab', () => {
        const memoryContainer = document.createElement('div');
        memoryContainer.id = 'memory-cal-test';
        document.body.appendChild(memoryContainer);

        const dataUtils = new DataUtils([], {}, null);
        const tab = new MemoryTab(dataUtils);
        tab.render('memory-cal-test');

        expect(memoryContainer.innerHTML).toContain('Metacognitive Calibration');
        expect(memoryContainer.innerHTML).toContain('calibration-empty');

        memoryContainer.remove();
    });
});
