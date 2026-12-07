/**
 * @file tests/unit/features/tracker/editorCardTypes.test.tsx
 * @description Integration tests for cardType selector, ClozeRenderer preview,
 * and ImageOcclusionEditor persistence in editor.tsx.
 */

jest.mock('../../../../features/common/utils/cardUtils', () => {
    const actual = jest.requireActual('../../../../features/common/utils/cardUtils') as Record<string, any>;
    if (typeof actual.hasMeaningfulDraftContent === 'function' && typeof actual.updateApproachDrafts === 'function') return actual;
    const hasMeaningfulDraftContent = (d: any) => Boolean(d && (typeof d === 'string' ? d.trim() : ['approach', 'timeComplexity', 'spaceComplexity', 'triggerCue', 'mentalModel', 'plainSummary'].some(f => typeof d[f] === 'string' && d[f].trim()) || (Array.isArray(d.confusableCardIds) && d.confusableCardIds.length > 0)));
    const updateApproachDrafts = (updater: any) => new Promise<void>(r => chrome.storage.local.get(['approachDrafts'], (res: any) => { const drafts = { ...(res?.approachDrafts || {}) }; updater(drafts); chrome.storage.local.set({ approachDrafts: drafts }, () => r()); }));
    return { ...actual, hasMeaningfulDraftContent, updateApproachDrafts };
});

import { h, render } from 'preact';
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { EditorApp, EditorManager, EditorWorkspace } from '../../../../features/tracker/editor/editor';

const SAMPLE_PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('Editor MF-09 & MF-11 Integration', () => {
    let container: HTMLDivElement;

    beforeEach(() => {
        container = document.createElement('div');
        document.body.appendChild(container);
        jest.clearAllMocks();
    });

    afterEach(() => {
        render(null, container);
        container.remove();
        jest.restoreAllMocks();
    });

    it('renders cardType selector and ClozeRenderer preview in EditorWorkspace', () => {
        const onCardTypeChange = jest.fn();
        render(
            <EditorWorkspace
                title="Two Sum"
                url="https://leetcode.com/problems/two-sum"
                saveStatus="Loaded"
                timeComplexity="O(n)"
                spaceComplexity="O(n)"
                approach="Use {{c1::hash map::structure}} for complement lookup."
                cardType="cloze"
                isPreviewMode={true}
                toastMessage=""
                isToastVisible={false}
                onTimeChange={jest.fn()}
                onSpaceChange={jest.fn()}
                onApproachChange={jest.fn()}
                onCardTypeChange={onCardTypeChange}
                onTogglePreview={jest.fn()}
                onSave={jest.fn()}
                onSaveAndClose={jest.fn()}
                onClose={jest.fn()}
            />,
            container
        );

        const select = container.querySelector('#card-type-select') as HTMLSelectElement;
        expect(select).not.toBeNull();
        expect(select.value).toBe('cloze');

        // Cloze preview renders masked token
        expect(container.querySelector('.cloze-preview-section')).not.toBeNull();
        expect(container.querySelector('[data-cloze-state="masked"]')?.textContent).toBe('[structure]');

        select.value = 'basic';
        select.dispatchEvent(new Event('change', { bubbles: true }));
        expect(onCardTypeChange).toHaveBeenCalledWith('basic');
    });

    it('loads and saves cardType and imageOcclusions for an existing card via EditorApp', () => {
        const card = {
            id: 'card-1',
            problemTitle: 'LRU Cache',
            problemUrl: 'https://leetcode.com/problems/lru-cache/',
            approach: 'Use {{c1::doubly linked list}} + hash map',
            cardType: 'cloze',
            imageOcclusions: {
                imageDataUrl: SAMPLE_PNG_DATA_URL,
                masks: [{ id: 'm1', x: 10, y: 15, w: 30, h: 20 }]
            },
            due: Date.now(),
            stability: 1,
            difficulty: 5,
            elapsed_days: 0,
            scheduled_days: 1,
            learning_steps: 0,
            reps: 1,
            lapses: 0,
            state: 2
        };

        (chrome.storage.local.get as jest.Mock).mockImplementation((_keys: any, cb: any) => {
            cb({ fsrsCards: [card], bookmarks: [], approachDrafts: {} });
        });
        (chrome.storage.local.set as jest.Mock).mockImplementation((_data: any, cb: any) => {
            if (cb) cb();
        });

        window.history.replaceState({}, '', '?url=https://leetcode.com/problems/lru-cache/&cardId=card-1');

        const manager = new EditorManager();
        render(<EditorApp manager={manager} />, container);

        const select = container.querySelector('#card-type-select') as HTMLSelectElement;
        expect(select.value).toBe('cloze');
        expect(select.disabled).toBe(true);
        expect(container.querySelectorAll('.occlusion-editor-mask')).toHaveLength(1);

        // Attempting to change cardType on an existing card is blocked
        select.value = 'basic';
        select.dispatchEvent(new Event('change', { bubbles: true }));

        const saveBtn = container.querySelector('#save-btn') as HTMLButtonElement;
        saveBtn.click();

        expect(chrome.storage.local.set).toHaveBeenCalled();
        const setCalls = (chrome.storage.local.set as jest.Mock).mock.calls;
        const lastSaved = setCalls[setCalls.length - 1][0] as { fsrsCards: any[] };
        expect(lastSaved.fsrsCards[0].cardType).toBe('cloze');
        expect(lastSaved.fsrsCards[0].imageOcclusions.masks).toHaveLength(1);
    });

    it('allows selecting cardType for a new draft via EditorApp', () => {
        (chrome.storage.local.get as jest.Mock).mockImplementation((_keys: any, cb: any) => {
            cb({ fsrsCards: [], bookmarks: [], approachDrafts: {} });
        });
        (chrome.storage.local.set as jest.Mock).mockImplementation((_data: any, cb: any) => {
            if (cb) cb();
        });

        window.history.replaceState({}, '', '?url=https://leetcode.com/problems/lru-cache/&mode=draft');

        const manager = new EditorManager();
        render(<EditorApp manager={manager} />, container);

        const select = container.querySelector('#card-type-select') as HTMLSelectElement;
        expect(select.disabled).toBe(false);
        select.value = 'cloze';
        select.dispatchEvent(new Event('change', { bubbles: true }));
        expect(manager.cardType).toBe('cloze');
    });
});
