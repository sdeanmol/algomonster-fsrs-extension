import { h, render } from 'preact';
import { describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import { DataUtils } from '../../../../../../features/dashboard/analytics/utils/dataUtils';
import { InsightsTabComponent, formatSpacingGap } from '../../../../../../features/dashboard/analytics/insights/insights';
import { MS_PER_HOUR } from '../../../../../../features/common/constants';
import { Card } from '../../../../../../types/domain';

function makeCard(id: string, tags: string[], dates: number[]): Card {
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
        reps: dates.length,
        lapses: 0,
        state: 2,
        historyLog: dates.map(date => ({ rating: 3, date }))
    };
}

describe('Practice Pattern Insights (TASK-018)', () => {
    let container: HTMLDivElement;

    beforeEach(() => {
        container = document.createElement('div');
        document.body.appendChild(container);
    });

    afterEach(() => {
        render(null, container);
        container.remove();
    });

    it('computes high Interleaving Index and healthy spacing on mixed, well-spaced logs', () => {
        const base = Date.now() - 200 * MS_PER_HOUR;
        // Interleaved sequence: DP -> Graphs -> Trees -> DP -> Graphs -> Trees (100% switches)
        // Each card repeated 48h apart
        const cards: Card[] = [
            makeCard('c1', ['DP'], [base, base + 48 * MS_PER_HOUR]),
            makeCard('c2', ['Graphs'], [base + 12 * MS_PER_HOUR, base + 60 * MS_PER_HOUR]),
            makeCard('c3', ['Trees'], [base + 24 * MS_PER_HOUR, base + 72 * MS_PER_HOUR])
        ];

        const dataUtils = new DataUtils(cards, {}, null);
        const insights = dataUtils.getPracticePatternInsights();

        expect(insights.totalReviews).toBe(6);
        expect(insights.transitionCount).toBe(5);
        expect(insights.interleavingIndex).toBe(100);
        expect(insights.interleavingStatus).toBe('high');
        expect(insights.medianSpacingHours).toBe(48);
        expect(insights.avgSpacingHours).toBe(48);
        expect(insights.spacingStatus).toBe('healthy');
    });

    it('computes low Interleaving Index and massed spacing on blocked/crammed logs', () => {
        const base = Date.now() - 20 * MS_PER_HOUR;
        // Blocked sequence: 6 consecutive DP reviews 1 hour apart
        const cards: Card[] = [
            makeCard('c1', ['DP'], [base, base + 1 * MS_PER_HOUR, base + 2 * MS_PER_HOUR]),
            makeCard('c2', ['DP'], [base + 3 * MS_PER_HOUR, base + 4 * MS_PER_HOUR, base + 5 * MS_PER_HOUR])
        ];

        const dataUtils = new DataUtils(cards, {}, null);
        const insights = dataUtils.getPracticePatternInsights();

        expect(insights.transitionCount).toBe(5);
        expect(insights.interleavingIndex).toBe(0);
        expect(insights.interleavingStatus).toBe('low');
        expect(insights.medianSpacingHours).toBe(1);
        expect(insights.spacingStatus).toBe('massed');
    });

    it('renders Interleaving Index, Spacing Gap, and actionable banner in InsightsTabComponent', () => {
        const base = Date.now() - 20 * MS_PER_HOUR;
        const cards: Card[] = [
            makeCard('c1', ['DP'], [base, base + 1 * MS_PER_HOUR, base + 2 * MS_PER_HOUR]),
            makeCard('c2', ['DP'], [base + 3 * MS_PER_HOUR, base + 4 * MS_PER_HOUR, base + 5 * MS_PER_HOUR])
        ];
        const dataUtils = new DataUtils(cards, {}, null);

        render(<InsightsTabComponent dataUtils={dataUtils} />, container);

        expect(container.textContent).toContain('Interleaving & Spacing Health');
        expect(container.querySelector('.interleaving-index-value')?.textContent).toBe('0%');
        expect(container.textContent).toContain('Blocked Practice');
        expect(container.textContent).toContain('Practice Pattern Tip: Mix Up Your Topics');
    });

    it('formats spacing hours cleanly', () => {
        expect(formatSpacingGap(0)).toBe('0h');
        expect(formatSpacingGap(3.5)).toBe('3.5h');
        expect(formatSpacingGap(48)).toBe('2.0d');
    });
});
