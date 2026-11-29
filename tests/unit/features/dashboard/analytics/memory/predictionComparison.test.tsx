import { h, render } from 'preact';
import { describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import {
    PredictionComparisonChart,
    computeEmpiricalRecallBuckets
} from '../../../../../../features/dashboard/analytics/memory/predictionComparison';
import { DataUtils } from '../../../../../../features/dashboard/analytics/utils/dataUtils';
import { MS_PER_DAY } from '../../../../../../features/common/constants';
import { Card } from '../../../../../../types/domain';

describe('PredictionComparison Empirical Recall (TASK-002)', () => {
    let container: HTMLDivElement;

    beforeEach(() => {
        container = document.createElement('div');
        document.body.appendChild(container);
    });

    afterEach(() => {
        render(null, container);
        container.remove();
    });

    it('bins card.historyLog by elapsed days around RETENTION_TIME_POINTS and omits empty buckets', () => {
        const base = Date.now() - 40 * MS_PER_DAY;
        const card1: Card = {
            id: 'c1',
            problemTitle: 'Two Sum',
            problemUrl: 'https://leetcode.com/problems/two-sum',
            due: base,
            stability: 10,
            difficulty: 5,
            elapsed_days: 0,
            scheduled_days: 1,
            learning_steps: 0,
            reps: 3,
            lapses: 1,
            state: 2,
            historyLog: [
                { rating: 3, date: base },
                { rating: 3, date: base + 1 * MS_PER_DAY }, // +1d -> bucket 1, pass
                { rating: 1, date: base + 8 * MS_PER_DAY }  // +7d -> bucket 7, fail (Again)
            ]
        };

        const card2: Card = {
            id: 'c2',
            problemTitle: '3Sum',
            problemUrl: 'https://leetcode.com/problems/3sum',
            due: base,
            stability: 10,
            difficulty: 5,
            elapsed_days: 0,
            scheduled_days: 1,
            learning_steps: 0,
            reps: 2,
            lapses: 0,
            state: 2,
            historyLog: [
                { rating: 3, date: base },
                { rating: 4, date: base + 7 * MS_PER_DAY } // +7d -> bucket 7, pass
            ]
        };

        const buckets = computeEmpiricalRecallBuckets([card1, card2]);
        const b1 = buckets.find(b => b.t === 1);
        const b7 = buckets.find(b => b.t === 7);
        const b30 = buckets.find(b => b.t === 30);

        expect(b1).toEqual({ t: 1, passed: 1, total: 1, R: 1 });
        expect(b7).toEqual({ t: 7, passed: 1, total: 2, R: 0.5 });
        expect(b30).toEqual({ t: 30, passed: 0, total: 0, R: null });
    });

    it('renders actual empirical points with sample-size tooltips reflecting Again vs Good logs', () => {
        const base = Date.now() - 20 * MS_PER_DAY;
        const failingCard: Card = {
            id: 'fail-1',
            problemTitle: 'Hard DP',
            problemUrl: 'https://leetcode.com/problems/hard-dp',
            due: base,
            stability: 20, // High predicted stability
            difficulty: 6,
            elapsed_days: 0,
            scheduled_days: 1,
            learning_steps: 0,
            reps: 3,
            lapses: 2,
            state: 2,
            historyLog: [
                { rating: 3, date: base },
                { rating: 1, date: base + 1 * MS_PER_DAY }, // 1d fail
                { rating: 1, date: base + 8 * MS_PER_DAY }  // 7d fail
            ]
        };

        const dataUtils = new DataUtils([failingCard], {}, null);
        render(<PredictionComparisonChart dataUtils={dataUtils} />, container);

        const points = container.querySelectorAll('.prediction-empirical-point');
        expect(points.length).toBe(2); // only 1d and 7d buckets have samples
        expect(container.querySelector('.prediction-sample-info')?.textContent).toContain('2 reviews, 2/7 buckets');
        expect(container.textContent).toContain('below expected');
    });
});
