/**
 * @file tests/unit/features/tracker/drafts/drafts.test.tsx
 * @description Unit tests for the Saved Approach Drafts page (DraftsApp & initDrafts).
 */

import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { DraftsApp, initDrafts } from '../../../../../features/tracker/drafts/drafts';

describe('DraftsApp & initDrafts (Saved Approach Drafts Page)', () => {
    let container: HTMLDivElement;
    let mockStorage: Record<string, any>;
    let storageChangeListeners: Array<(changes: Record<string, any>, area: string) => void>;

    beforeEach(() => {
        container = document.createElement('div');
        document.body.appendChild(container);
        storageChangeListeners = [];

        mockStorage = {
            approachDrafts: {
                'https://leetcode.com/problems/two-sum': {
                    approach: 'Use a hash map for O(1) complement lookup. <script>alert(1)</script>',
                    timeComplexity: 'O(n)',
                    spaceComplexity: 'O(n)',
                    triggerCue: 'Find two numbers summing to target',
                    tags: ['tag-array'],
                    updatedAt: 1700000002000
                },
                'https://algo.monster/problems/sliding-window-intro::__new__': {
                    triggerCue: 'Contiguous subarray',
                    mentalModel: 'Expand right, shrink left when invalid',
                    tags: ['tag-sliding'],
                    updatedAt: 1700000001000
                },
                'https://www.hackerrank.com/challenges/ctci-array-left-rotation': 'Rotate array in-place using reversal',
                'https://leetcode.com/problems/ignored-blank': {
                    approach: '   ',
                    tags: ['tag-array']
                }
            },
            bookmarks: [
                {
                    id: 'b1',
                    url: 'https://leetcode.com/problems/two-sum/',
                    title: '1. Two Sum'
                }
            ],
            fsrsCards: [
                {
                    id: 'c1',
                    problemTitle: 'Sliding Window Intro',
                    problemUrl: 'https://algo.monster/problems/sliding-window-intro'
                }
            ],
            tagRegistry: [
                { id: 'tag-array', name: 'Array' },
                { id: 'tag-sliding', name: 'Sliding Window' }
            ]
        };

        (global as any).chrome = {
            storage: {
                local: {
                    get: jest.fn().mockImplementation((keys: any, cb?: any) => {
                        const result: Record<string, any> = {};
                        if (Array.isArray(keys)) {
                            keys.forEach((k) => {
                                if (k in mockStorage) result[k] = mockStorage[k];
                            });
                        } else if (typeof keys === 'string') {
                            if (keys in mockStorage) result[keys] = mockStorage[keys];
                        } else if (!keys) {
                            Object.assign(result, mockStorage);
                        }
                        if (typeof cb === 'function') cb(result);
                        return Promise.resolve(result);
                    }),
                    set: jest.fn().mockImplementation((items: any, cb?: any) => {
                        Object.assign(mockStorage, items);
                        if (typeof cb === 'function') cb();
                        return Promise.resolve();
                    })
                },
                onChanged: {
                    addListener: jest.fn((fn: any) => {
                        storageChangeListeners.push(fn);
                    }),
                    removeListener: jest.fn((fn: any) => {
                        storageChangeListeners = storageChangeListeners.filter((l) => l !== fn);
                    })
                }
            },
            runtime: {
                getURL: jest.fn((path: string) => `chrome-extension://mock-id/${path}`),
                lastError: null
            },
            tabs: {
                create: jest.fn()
            }
        };
    });

    afterEach(() => {
        jest.clearAllMocks();
        render(null, container);
        container.remove();
        document.body.innerHTML = '';
    });

    const flush = async () => {
        await new Promise((r) => setTimeout(r, 20));
    };

    const renderDrafts = async () => {
        await act(async () => {
            render(<DraftsApp />, container);
        });
        await act(async () => {
            await flush();
        });
    };

    it('renders meaningful drafts with metadata, safe special chars, and excludes FSRS STATE & SORT BY', async () => {
        await renderDrafts();

        const cards = container.querySelectorAll('.draft-card');
        expect(cards.length).toBe(3);

        expect(container.textContent).toContain('1. Two Sum');
        expect(container.textContent).toContain('Sliding Window Intro');
        expect(container.textContent).toContain('Ctci Array Left Rotation');
        expect(container.textContent).not.toContain('ignored-blank');

        // Safe rendering of special characters (escaped, no script tag injected)
        expect(container.querySelector('script')).toBeNull();
        expect(container.textContent).toContain('<script>alert(1)</script>');

        // Structured metadata & hydrated tags
        expect(container.textContent).toContain('O(n)');
        expect(container.textContent).toContain('Find two numbers summing to target');
        expect(container.textContent).toContain('New Card Slot');
        expect(container.textContent).toContain('Array');
        expect(container.textContent).toContain('Sliding Window');

        // Strictly exclude FSRS STATE and SORT BY dropdowns
        expect(container.querySelector('#state-select')).toBeNull();
        expect(container.querySelector('#sort-select')).toBeNull();
        expect(container.textContent).not.toContain('FSRS State');
        expect(container.textContent).not.toContain('Sort By');
    });

    it('filters drafts via search bar and multi-select Tag, Status, and Platform filters', async () => {
        await act(async () => {
            render(<DraftsApp />, container);
            await flush();
        });

        // 1. Search filter
        const searchInput = container.querySelector('#search-input') as HTMLInputElement;
        await act(async () => {
            searchInput.value = 'Two Sum';
            searchInput.dispatchEvent(new Event('input', { bubbles: true }));
            await flush();
        });
        expect(container.querySelectorAll('.draft-card').length).toBe(1);
        expect(container.textContent).toContain('1. Two Sum');

        // Clear search
        await act(async () => {
            searchInput.value = '';
            searchInput.dispatchEvent(new Event('input', { bubbles: true }));
            await flush();
        });
        expect(container.querySelectorAll('.draft-card').length).toBe(3);

        // 2. MultiSelect Status filter: "Metadata Only"
        const statusWrapper = container.querySelector('#status-select')!;
        const metadataCheckbox = Array.from(statusWrapper.querySelectorAll('input[type="checkbox"]')).find(
            (cb) => (cb as HTMLInputElement).value === 'metadata-only'
        ) as HTMLInputElement;
        await act(async () => {
            metadataCheckbox.click();
            await flush();
        });
        expect(container.querySelectorAll('.draft-card').length).toBe(1);
        expect(container.textContent).toContain('Sliding Window Intro');

        // Clear filters via #clear-filters-btn
        const clearBtn = container.querySelector('#clear-filters-btn') as HTMLButtonElement;
        await act(async () => {
            clearBtn.click();
            await flush();
        });
        expect(container.querySelectorAll('.draft-card').length).toBe(3);

        // 3. MultiSelect Drafts (Title) + Platform combination
        const titleWrapper = container.querySelector('#title-select')!;
        const twoSumCheckbox = Array.from(titleWrapper.querySelectorAll('input[type="checkbox"]')).find(
            (cb) => (cb as HTMLInputElement).value === '1. Two Sum'
        ) as HTMLInputElement;
        await act(async () => {
            twoSumCheckbox.click();
            await flush();
        });

        const platformWrapper = container.querySelector('#platform-select')!;
        const leetcodeCheckbox = Array.from(platformWrapper.querySelectorAll('input[type="checkbox"]')).find(
            (cb) => (cb as HTMLInputElement).value === 'leetcode.com'
        ) as HTMLInputElement;
        await act(async () => {
            leetcodeCheckbox.click();
            await flush();
        });

        expect(container.querySelectorAll('.draft-card').length).toBe(1);
        expect(container.textContent).toContain('1. Two Sum');
    });

    it('shows empty state when no drafts exist and no-match state when filters match nothing', async () => {
        await act(async () => {
            render(<DraftsApp />, container);
            await flush();
        });

        const searchInput = container.querySelector('#search-input') as HTMLInputElement;
        await act(async () => {
            searchInput.value = 'nonexistent-query-xyz';
            searchInput.dispatchEvent(new Event('input', { bubbles: true }));
            await flush();
        });

        expect(container.querySelector('#drafts-empty-state')).not.toBeNull();
        expect(container.textContent).toContain('No Matching Drafts');
        const emptyClearBtn = container.querySelector('#empty-clear-filters-btn') as HTMLButtonElement;
        expect(emptyClearBtn).not.toBeNull();

        await act(async () => {
            emptyClearBtn.click();
            await flush();
        });
        expect(container.querySelectorAll('.draft-card').length).toBe(3);

        // Now clear all drafts from storage and trigger onChanged
        mockStorage.approachDrafts = {};
        await act(async () => {
            storageChangeListeners.forEach((fn) => fn({ approachDrafts: { newValue: {} } }, 'local'));
            await flush();
        });

        expect(container.querySelector('#drafts-empty-state')).not.toBeNull();
        expect(container.textContent).toContain('No Saved Approach Drafts');
        expect(container.querySelector('#empty-clear-filters-btn')).toBeNull();
    });

    it('opens fullscreen editor with mode=draft and cardId=__new__ when appropriate', async () => {
        await act(async () => {
            render(<DraftsApp />, container);
            await flush();
        });

        const twoSumCard = container.querySelector(
            '[data-draft-key="https://leetcode.com/problems/two-sum"]'
        )!;
        const editBtn1 = twoSumCard.querySelector('.draft-edit-btn') as HTMLButtonElement;
        await act(async () => {
            editBtn1.click();
            await flush();
        });

        expect((global as any).chrome.tabs.create).toHaveBeenCalledWith({
            url: `chrome-extension://mock-id/features/tracker/editor/editor.html?url=${encodeURIComponent(
                'https://leetcode.com/problems/two-sum'
            )}&mode=draft`
        });

        const newSlotCard = container.querySelector(
            '[data-draft-key="https://algo.monster/problems/sliding-window-intro::__new__"]'
        )!;
        const editBtn2 = newSlotCard.querySelector('.draft-edit-btn') as HTMLButtonElement;
        await act(async () => {
            editBtn2.click();
            await flush();
        });

        expect((global as any).chrome.tabs.create).toHaveBeenCalledWith({
            url: `chrome-extension://mock-id/features/tracker/editor/editor.html?url=${encodeURIComponent(
                'https://algo.monster/problems/sliding-window-intro'
            )}&mode=draft&cardId=__new__`
        });
    });

    it('deletes a draft via updateApproachDrafts and navigates Back to Settings', async () => {
        await act(async () => {
            render(<DraftsApp />, container);
            await flush();
        });

        const twoSumCard = container.querySelector(
            '[data-draft-key="https://leetcode.com/problems/two-sum"]'
        )!;
        const deleteBtn = twoSumCard.querySelector('.draft-delete-btn') as HTMLButtonElement;
        await act(async () => {
            deleteBtn.click();
            await flush();
        });

        expect(mockStorage.approachDrafts['https://leetcode.com/problems/two-sum']).toBeUndefined();
        expect(container.querySelectorAll('.draft-card').length).toBe(2);
        expect(container.querySelector('#status-toast')?.textContent).toContain('Draft deleted');

        const backBtn = container.querySelector('#back-to-settings-btn') as HTMLButtonElement;
        await act(async () => {
            backBtn.click();
            await flush();
        });

        expect((global as any).chrome.tabs.create).toHaveBeenCalledWith({
            url: 'chrome-extension://mock-id/features/common/settings/settings.html#data'
        });
    });

    it('initDrafts boots DraftsApp into #root', async () => {
        const root = document.createElement('div');
        root.id = 'root';
        document.body.appendChild(root);

        await act(async () => {
            initDrafts();
            await flush();
        });

        expect(root.querySelector('#page-title')?.textContent).toBe('Saved Approach Drafts');
    });
});
