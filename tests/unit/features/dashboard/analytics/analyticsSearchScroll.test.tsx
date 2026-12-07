/**
 * @file tests/unit/features/dashboard/analytics/analyticsSearchScroll.test.tsx
 * @description Unit tests for search boxes and scrollable containers in Analytics tabs:
 * - Still Struggling (`RecoveryTrackingComponent`)
 * - Tag Coverage Analysis (`CoverageTableComponent`)
 * - Retention by Tag (`RetentionBarChartComponent`)
 * - Expected Recall by Subject / Tag (`ReadinessTabComponent`)
 */

import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import { RecoveryTrackingComponent } from '../../../../../features/dashboard/analytics/performance/recoveryTracking';
import { CoverageTableComponent } from '../../../../../features/dashboard/analytics/tags/coverageTable';
import { RetentionBarChartComponent } from '../../../../../features/dashboard/analytics/tags/retentionBarChart';
import { ReadinessTabComponent } from '../../../../../features/dashboard/analytics/readiness/readiness';
import { TagStats } from '../../../../../features/dashboard/analytics/utils/dataUtils';
import { Card, State } from '../../../../../types/domain';

function makeCard(overrides: Partial<Card> = {}): Card {
    return {
        id: 'c1',
        problemTitle: 'Two Sum',
        problemUrl: 'https://leetcode.com/problems/two-sum/',
        due: Date.now() - 1000,
        stability: 1.5,
        difficulty: 6,
        elapsed_days: 1,
        scheduled_days: 1,
        learning_steps: 0,
        reps: 2,
        lapses: 2,
        state: State.Relearning,
        tags: ['Arrays'],
        historyLog: [{ rating: 1, date: Date.now() - 86_400_000 }],
        ...overrides
    };
}

function makeTagStats(count: number): TagStats[] {
    return Array.from({ length: count }, (_, i) => ({
        tag: `Topic-${String(i + 1).padStart(2, '0')}`,
        count: count - i,
        due: i % 3,
        retention: 95 - i * 2,
        trueRetention: 95 - i * 2,
        avgStability: 10 + i,
        lapses: i
    }));
}

describe('Analytics Search Boxes & Scrollable Containers', () => {
    let container: HTMLDivElement;

    beforeEach(() => {
        container = document.createElement('div');
        document.body.appendChild(container);
    });

    afterEach(() => {
        render(null, container);
        container.remove();
    });

    describe('Still Struggling (RecoveryTrackingComponent)', () => {
        it('renders #struggling-search-input and .ana-scroll-container and displays all struggling cards', () => {
            const lapsed = Array.from({ length: 7 }, (_, i) =>
                makeCard({ id: `l-${i}`, problemTitle: `Struggling Problem ${i + 1}`, tags: [i % 2 === 0 ? 'DP' : 'Graphs'] })
            );
            const recovered = [makeCard({ id: 'r-1', problemTitle: 'Recovered Problem', stability: 20 })];

            act(() => {
                render(<RecoveryTrackingComponent lapsed={lapsed} recovered={recovered} />, container);
            });

            const searchInput = container.querySelector('#struggling-search-input') as HTMLInputElement;
            const scrollWrap = container.querySelector('[data-testid="struggling-scroll-container"]') as HTMLElement;
            expect(searchInput).not.toBeNull();
            expect(searchInput.type).toBe('search');
            expect(searchInput.getAttribute('aria-label')).toBe('Search struggling cards');
            expect(scrollWrap).not.toBeNull();
            expect(scrollWrap.classList.contains('ana-scroll-container')).toBe(true);
            expect(scrollWrap.querySelectorAll('tbody tr').length).toBe(7);
        });

        it('filters struggling cards by title or tag without affecting Recovered, and handles empty matches', () => {
            const lapsed = [
                makeCard({ id: 'l1', problemTitle: 'Coin Change', tags: ['DP'] }),
                makeCard({ id: 'l2', problemTitle: 'Course Schedule', tags: ['Graphs'] })
            ];
            const recovered = [makeCard({ id: 'r1', problemTitle: 'Valid Parentheses', tags: ['Stack'] })];

            act(() => {
                render(<RecoveryTrackingComponent lapsed={lapsed} recovered={recovered} />, container);
            });

            const searchInput = container.querySelector('#struggling-search-input') as HTMLInputElement;
            const scrollWrap = container.querySelector('[data-testid="struggling-scroll-container"]') as HTMLElement;

            act(() => {
                searchInput.value = 'coin';
                searchInput.dispatchEvent(new Event('input', { bubbles: true }));
            });
            expect(scrollWrap.textContent).toContain('Coin Change');
            expect(scrollWrap.textContent).not.toContain('Course Schedule');
            expect(container.textContent).toContain('Valid Parentheses');

            act(() => {
                searchInput.value = 'graphs';
                searchInput.dispatchEvent(new Event('input', { bubbles: true }));
            });
            expect(scrollWrap.textContent).toContain('Course Schedule');
            expect(scrollWrap.textContent).not.toContain('Coin Change');

            act(() => {
                searchInput.value = 'nonexistent-xyz';
                searchInput.dispatchEvent(new Event('input', { bubbles: true }));
            });
            expect(scrollWrap.textContent).toContain('No cards found in this category.');

            act(() => {
                searchInput.value = '';
                searchInput.dispatchEvent(new Event('input', { bubbles: true }));
            });
            expect(scrollWrap.querySelectorAll('tbody tr').length).toBe(2);
        });
    });

    describe('Tag Coverage Analysis (CoverageTableComponent)', () => {
        it('renders #coverage-search-input, .ana-scroll-container, filters across >12 tags, and shows empty state', () => {
            const stats = makeTagStats(15);

            act(() => {
                render(<CoverageTableComponent stats={stats} totalCards={120} />, container);
            });

            const searchInput = container.querySelector('#coverage-search-input') as HTMLInputElement;
            const scrollWrap = container.querySelector('[data-testid="coverage-scroll-container"]') as HTMLElement;
            expect(searchInput).not.toBeNull();
            expect(searchInput.type).toBe('search');
            expect(searchInput.getAttribute('aria-label')).toBe('Search tag coverage');
            expect(scrollWrap.classList.contains('ana-scroll-container')).toBe(true);
            expect(container.querySelector('.ana-show-more-wrap')).not.toBeNull();

            // Search for Topic-15 (which is beyond the initial 12 limit)
            act(() => {
                searchInput.value = 'topic-15';
                searchInput.dispatchEvent(new Event('input', { bubbles: true }));
            });
            expect(container.querySelectorAll('tbody tr').length).toBe(1);
            expect(container.textContent).toContain('Topic-15');
            expect(container.querySelector('.ana-show-more-wrap')).toBeNull();

            act(() => {
                searchInput.value = 'no-match';
                searchInput.dispatchEvent(new Event('input', { bubbles: true }));
            });
            expect(container.querySelector('[data-testid="coverage-search-empty"]')?.textContent).toContain('no-match');

            act(() => {
                searchInput.value = '';
                searchInput.dispatchEvent(new Event('input', { bubbles: true }));
            });
            expect(container.querySelector('.ana-show-more-wrap')).not.toBeNull();
        });
    });

    describe('Retention by Tag (RetentionBarChartComponent)', () => {
        it('renders #retention-tag-search-input, .ana-scroll-container, filters across all tags, and shows empty state', () => {
            const stats = makeTagStats(14);

            act(() => {
                render(<RetentionBarChartComponent stats={stats} sortBy="retention" />, container);
            });

            const searchInput = container.querySelector('#retention-tag-search-input') as HTMLInputElement;
            const scrollWrap = container.querySelector('[data-testid="retention-scroll-container"]') as HTMLElement;
            expect(searchInput).not.toBeNull();
            expect(searchInput.type).toBe('search');
            expect(searchInput.getAttribute('aria-label')).toBe('Search retention by tag');
            expect(scrollWrap.classList.contains('ana-scroll-container')).toBe(true);
            expect(scrollWrap.querySelectorAll('.h-bar-row').length).toBe(10);

            act(() => {
                searchInput.value = 'topic-14';
                searchInput.dispatchEvent(new Event('input', { bubbles: true }));
            });
            expect(scrollWrap.querySelectorAll('.h-bar-row').length).toBe(1);
            expect(scrollWrap.textContent).toContain('Topic-14');

            act(() => {
                searchInput.value = 'missing-tag';
                searchInput.dispatchEvent(new Event('input', { bubbles: true }));
            });
            expect(container.querySelector('[data-testid="retention-search-empty"]')?.textContent).toContain('missing-tag');
        });
    });

    describe('Expected Recall by Subject / Tag (ReadinessTabComponent)', () => {
        it('renders #readiness-search-input and scrollable .topics-grid, filters subjects, and handles empty matches', () => {
            const cards = [
                makeCard({ id: 'c1', tags: ['Dynamic Programming'] }),
                makeCard({ id: 'c2', tags: ['Binary Search'] }),
                makeCard({ id: 'c3', tags: ['Graphs'] })
            ];

            act(() => {
                render(<ReadinessTabComponent cards={cards} daysAhead={14} />, container);
            });

            const searchInput = container.querySelector('#readiness-search-input') as HTMLInputElement;
            const scrollGrid = container.querySelector('[data-testid="readiness-scroll-container"]') as HTMLElement;
            expect(searchInput).not.toBeNull();
            expect(searchInput.type).toBe('search');
            expect(searchInput.getAttribute('aria-label')).toBe('Search expected recall by subject or tag');
            expect(scrollGrid.classList.contains('ana-scroll-container')).toBe(true);
            expect(scrollGrid.classList.contains('ana-scroll-container--readiness')).toBe(true);
            expect(scrollGrid.querySelectorAll('.readiness-topic-card').length).toBe(3);

            act(() => {
                searchInput.value = 'dynamic';
                searchInput.dispatchEvent(new Event('input', { bubbles: true }));
            });
            expect(scrollGrid.querySelectorAll('.readiness-topic-card').length).toBe(1);
            expect(scrollGrid.textContent).toContain('Dynamic Programming');

            act(() => {
                searchInput.value = 'nonexistent-subject';
                searchInput.dispatchEvent(new Event('input', { bubbles: true }));
            });
            expect(scrollGrid.querySelectorAll('.readiness-topic-card').length).toBe(0);
            expect(container.querySelector('[data-testid="readiness-search-empty"]')?.textContent).toContain('nonexistent-subject');

            act(() => {
                searchInput.value = '';
                searchInput.dispatchEvent(new Event('input', { bubbles: true }));
            });
            expect(scrollGrid.querySelectorAll('.readiness-topic-card').length).toBe(3);
        });
    });
});
