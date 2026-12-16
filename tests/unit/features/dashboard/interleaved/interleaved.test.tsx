import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { h, render } from 'preact';
import { flushSync } from 'preact/compat';
import { InterleavedQueueApp } from '../../../../../features/dashboard/interleaved/interleaved';
import { Card } from '../../../../../types/domain';

function makeCard(overrides: Partial<Card> = {}): Card {
    return {
        id: overrides.id || 'c1',
        problemTitle: overrides.problemTitle || 'Two Sum',
        problemUrl: overrides.problemUrl || 'https://algo.monster/problems/two-sum',
        approach: overrides.approach || 'Use a hash map for O(n) lookup.',
        tags: overrides.tags || ['Hash Map'],
        due: overrides.due ?? Date.now() - 1000,
        stability: 1,
        difficulty: 5,
        elapsed_days: 0,
        scheduled_days: 1,
        learning_steps: 0,
        reps: 1,
        lapses: 0,
        state: 2,
        last_review: Date.now() - 86400000,
        ...overrides
    };
}

describe('InterleavedQueueApp', () => {
    let container: HTMLElement;

    beforeEach(() => {
        container = document.createElement('div');
        document.body.appendChild(container);
    });

    afterEach(() => {
        render(null, container);
        container.remove();
        jest.restoreAllMocks();
    });

    function setupStorage(cards: Card[], settings: Record<string, unknown> = {}) {
        const store: Record<string, unknown> = {
            fsrsCards: cards,
            tagRegistry: [
                { id: 't1', name: 'Arrays' },
                { id: 't2', name: 'Graphs' }
            ],
            extensionSettings: {
                hideTagsDuringReview: true,
                requireGenerationBeforeReveal: true,
                interleaveReviewQueue: true,
                ...settings
            }
        };

        (global as any).chrome = {
            runtime: { id: 'test-ext-id', lastError: null },
            storage: {
                local: {
                    get: jest.fn((_keys: unknown, cb: (res: Record<string, unknown>) => void) => {
                        cb(store);
                    }),
                    set: jest.fn((patch: Record<string, unknown>) => {
                        Object.assign(store, patch);
                    })
                },
                onChanged: {
                    addListener: jest.fn(),
                    removeListener: jest.fn()
                }
            }
        };
    }

    const flushEffects = async () => {
        await new Promise(resolve => setTimeout(resolve, 30));
    };

    it('renders interleaved queue cards, hides tags in Blind Mode, and enforces recall gate before reveal', async () => {
        const cards = [
            makeCard({ id: 'c1', problemTitle: 'Two Sum', tags: ['t1'], due: Date.now() - 3000 }),
            makeCard({ id: 'c2', problemTitle: 'Course Schedule', tags: ['t2'], due: Date.now() - 2000 })
        ];
        setupStorage(cards);

        flushSync(() => {
            render(<InterleavedQueueApp />, container);
        });
        await flushEffects();

        expect(container.querySelector('#iq-scope-due')?.textContent).toContain('Due Now (2)');
        expect(container.querySelector('#iq-pattern-chips')?.textContent).toContain('Arrays');
        expect(container.querySelector('#iq-pattern-chips')?.textContent).toContain('Graphs');
        expect(container.querySelectorAll('.iq-queue-item')).toHaveLength(2);
        expect(container.querySelector('.iq-blind-notice')?.textContent).toContain('Pattern tags hidden until reveal');
        expect(container.querySelector('#iq-answer-section')).toBeNull();

        // Empty reveal triggers nudge
        flushSync(() => {
            (container.querySelector('#iq-show-answer-btn') as HTMLElement).click();
        });
        expect(container.querySelector('.iq-nudge-msg')).toBeTruthy();
        expect(container.querySelector('#iq-answer-section')).toBeNull();

        // Skip recall & reveal unlocks approach and rating buttons
        flushSync(() => {
            (container.querySelector('#iq-skip-reveal-btn') as HTMLElement).click();
        });
        expect(container.querySelector('#iq-answer-section')).toBeTruthy();
        expect(container.querySelectorAll('.iq-rate-btn')).toHaveLength(4);

        // Mutual exclusion between Confidence and Lapse Reason pills
        const confBtn = container.querySelector('button[data-confidence="2"]') as HTMLButtonElement;
        const lapseBtn = container.querySelector('button[data-lapse-reason="wrong_pattern"]') as HTMLButtonElement;
        expect(confBtn.disabled).toBe(false);
        expect(lapseBtn.disabled).toBe(false);

        flushSync(() => confBtn.click());
        expect(lapseBtn.disabled).toBe(true);
        flushSync(() => confBtn.click());
        expect(lapseBtn.disabled).toBe(false);

        flushSync(() => lapseBtn.click());
        expect(confBtn.disabled).toBe(true);
        flushSync(() => lapseBtn.click());
        expect(confBtn.disabled).toBe(false);
    });

    it('switches between Due Now and All Cards scopes and filters by pattern', async () => {
        const cards = [
            makeCard({ id: 'c1', problemTitle: 'Due Problem', tags: ['t1'], due: Date.now() - 1000 }),
            makeCard({ id: 'c2', problemTitle: 'Future Problem', tags: ['t2'], due: Date.now() + 86400000 })
        ];
        setupStorage(cards);

        flushSync(() => {
            render(<InterleavedQueueApp />, container);
        });
        await flushEffects();

        expect(container.querySelector('#iq-scope-due')?.textContent).toContain('Due Now (1)');
        expect(container.querySelector('#iq-scope-all')?.textContent).toContain('All Cards (2)');

        flushSync(() => {
            (container.querySelector('#iq-scope-all') as HTMLElement).click();
        });
        expect(container.querySelectorAll('.iq-queue-item')).toHaveLength(2);

        flushSync(() => {
            (container.querySelector('button[data-pattern="t2"]') as HTMLElement).click();
        });
        expect(container.querySelectorAll('.iq-queue-item')).toHaveLength(1);
        expect(container.querySelector('.iq-problem-title')?.textContent).toContain('Future Problem');
    });

    it('renders collapsed .iq-options-disclosure with active mode badges and updates settings on toggle', async () => {
        const cards = [
            makeCard({ id: 'c1', problemTitle: 'Two Sum', tags: ['t1'], due: Date.now() - 1000 })
        ];
        setupStorage(cards);

        flushSync(() => {
            render(<InterleavedQueueApp />, container);
        });
        await flushEffects();

        const disclosure = container.querySelector('.iq-options-disclosure') as HTMLDetailsElement;
        expect(disclosure).not.toBeNull();
        expect(disclosure.open).toBe(false);

        const badges = Array.from(container.querySelectorAll('.iq-options-badge')).map(b => b.textContent);
        expect(badges).toEqual(['Blind Mode', 'Recall Gate', 'Interleaved']);

        const blindToggle = container.querySelector('#iq-toggle-blind') as HTMLInputElement;
        expect(blindToggle.checked).toBe(true);
        flushSync(() => {
            blindToggle.checked = false;
            blindToggle.dispatchEvent(new Event('change', { bubbles: true }));
        });
        await flushEffects();

        expect(container.querySelector('.iq-blind-notice')).toBeNull();
        const updatedBadges = Array.from(container.querySelectorAll('.iq-options-badge')).map(b => b.textContent);
        expect(updatedBadges).toEqual(['Recall Gate', 'Interleaved']);
    });

    it('filters subjects/tags via #iq-options-search without hiding session option checkboxes', async () => {
        const cards = [
            makeCard({ id: 'c1', problemTitle: 'Two Sum', tags: ['t1'], due: Date.now() - 1000 }),
            makeCard({ id: 'c2', problemTitle: 'Course Schedule', tags: ['t2'], due: Date.now() - 2000 })
        ];
        setupStorage(cards);

        flushSync(() => {
            render(<InterleavedQueueApp />, container);
        });
        await flushEffects();

        const optionsSearch = container.querySelector('#iq-options-search') as HTMLInputElement;
        expect(optionsSearch).toBeTruthy();

        // Filter matching a subject/tag keeps all 3 checkboxes visible
        flushSync(() => {
            optionsSearch.value = 'Graphs';
            optionsSearch.dispatchEvent(new Event('input', { bubbles: true }));
        });
        expect(container.querySelector('#iq-toggle-blind')).toBeTruthy();
        expect(container.querySelector('#iq-toggle-recall-gate')).toBeTruthy();
        expect(container.querySelector('#iq-toggle-interleave')).toBeTruthy();
        expect(container.querySelector('#iq-options-empty')).toBeNull();
        expect(container.querySelector('button[data-pattern="t2"]')).toBeTruthy();
        expect(container.querySelector('button[data-pattern="t1"]')).toBeNull();

        // Filter matching nothing shows #iq-pattern-empty while keeping all 3 checkboxes visible
        flushSync(() => {
            optionsSearch.value = 'zzzz-nomatch';
            optionsSearch.dispatchEvent(new Event('input', { bubbles: true }));
        });
        expect(container.querySelector('#iq-toggle-blind')).toBeTruthy();
        expect(container.querySelector('#iq-toggle-recall-gate')).toBeTruthy();
        expect(container.querySelector('#iq-toggle-interleave')).toBeTruthy();
        expect(container.querySelector('#iq-options-empty')).toBeNull();
        expect(container.querySelector('#iq-pattern-empty')).toBeTruthy();
    });

    it('filters queue cards by title and tag via #iq-queue-search with empty state', async () => {
        const cards = [
            makeCard({ id: 'c1', problemTitle: 'Two Sum', tags: ['t1'], due: Date.now() - 3000 }),
            makeCard({ id: 'c2', problemTitle: 'Course Schedule', tags: ['t2'], due: Date.now() - 2000 })
        ];
        setupStorage(cards);

        flushSync(() => {
            render(<InterleavedQueueApp />, container);
        });
        await flushEffects();

        const queueSearch = container.querySelector('#iq-queue-search') as HTMLInputElement;
        expect(queueSearch).toBeTruthy();

        // Filter by title
        flushSync(() => {
            queueSearch.value = 'Course';
            queueSearch.dispatchEvent(new Event('input', { bubbles: true }));
        });
        expect(container.querySelectorAll('.iq-queue-item')).toHaveLength(1);
        expect(container.querySelector('.iq-queue-item-title')?.textContent).toContain('Course Schedule');

        // Filter by tag name (hydrated from tagRegistry)
        flushSync(() => {
            queueSearch.value = 'Arrays';
            queueSearch.dispatchEvent(new Event('input', { bubbles: true }));
        });
        expect(container.querySelectorAll('.iq-queue-item')).toHaveLength(1);
        expect(container.querySelector('.iq-queue-item-title')?.textContent).toContain('Two Sum');

        // Empty state when no cards match
        flushSync(() => {
            queueSearch.value = 'nonexistent-problem';
            queueSearch.dispatchEvent(new Event('input', { bubbles: true }));
        });
        expect(container.querySelectorAll('.iq-queue-item')).toHaveLength(0);
        expect(container.querySelector('#iq-queue-search-empty')?.textContent).toContain('No matching cards in queue.');
    });

    it('renders revealed saved approach inside .fsrs-markdown container', async () => {
        const cards = [
            makeCard({
                id: 'c1',
                problemTitle: 'Two Sum',
                tags: ['t1'],
                due: Date.now() - 1000,
                approach: '```python\ndef solve():\n    return 1\n```'
            })
        ];
        setupStorage(cards);

        flushSync(() => {
            render(<InterleavedQueueApp />, container);
        });
        await flushEffects();

        const revealBtn = container.querySelector('#iq-skip-reveal-btn') as HTMLElement;
        expect(revealBtn).not.toBeNull();
        flushSync(() => {
            revealBtn.click();
        });
        await flushEffects();

        const markdownContainer = container.querySelector('#iq-answer-section .fsrs-markdown');
        expect(markdownContainer).not.toBeNull();
    });
});
