/**
 * @file tests/unit/features/tracker/editor/cognitiveEditor.test.tsx
 * @description Unit tests for cognitive enhancement features in EditorApp and EditorWorkspace.
 */

jest.mock('../../../../../features/common/utils/cardUtils', () => {
  const actual = jest.requireActual('../../../../../features/common/utils/cardUtils') as Record<string, any>;
  if (typeof actual.hasMeaningfulDraftContent === 'function' && typeof actual.updateApproachDrafts === 'function') return actual;
  const hasMeaningfulDraftContent = (d: any) => Boolean(d && (typeof d === 'string' ? d.trim() : ['approach', 'timeComplexity', 'spaceComplexity', 'triggerCue', 'mentalModel', 'plainSummary'].some(f => typeof d[f] === 'string' && d[f].trim()) || (Array.isArray(d.confusableCardIds) && d.confusableCardIds.length > 0)));
  const updateApproachDrafts = (updater: any) => new Promise<void>(r => chrome.storage.local.get(['approachDrafts'], (res: any) => { const drafts = { ...(res?.approachDrafts || {}) }; updater(drafts); chrome.storage.local.set({ approachDrafts: drafts }, () => r()); }));
  return { ...actual, hasMeaningfulDraftContent, updateApproachDrafts };
});

import { h, render } from 'preact';
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import {
    EditorWorkspace,
    EditorApp,
    EditorManager,
    SOLVE_IT_TEMPLATE,
    THINKING_PROMPTS
} from '../../../../../features/tracker/editor/editor';
import { Card, State } from '../../../../../types/domain';

function makeCard(overrides: Partial<Card> = {}): Card {
    return {
        id: 'c1',
        problemTitle: 'Two Sum',
        problemUrl: 'https://leetcode.com/problems/two-sum',
        approach: '',
        due: Date.now(),
        stability: 1,
        difficulty: 5,
        elapsed_days: 0,
        scheduled_days: 1,
        learning_steps: 0,
        reps: 1,
        lapses: 0,
        state: State.Review,
        ...overrides
    };
}

describe('Editor Cognitive Enhancements', () => {
    let container: HTMLDivElement;

    beforeEach(() => {
        container = document.createElement('div');
        document.body.appendChild(container);
    });

    afterEach(() => {
        render(null, container);
        container.remove();
        jest.restoreAllMocks();
    });

    it('TASK-008 & TASK-022: renders triggerCue, mentalModel, and plainSummary with 280-char counter', () => {
        const onTriggerChange = jest.fn();
        const onModelChange = jest.fn();
        const onSummaryChange = jest.fn();

        render(
            <EditorWorkspace
                title="Two Sum"
                url="https://leetcode.com/problems/two-sum"
                saveStatus="Saved"
                timeComplexity="O(n)"
                spaceComplexity="O(n)"
                approach="Hash map"
                triggerCue="Target sum in unsorted array"
                mentalModel="Complement Lookup"
                plainSummary="Track seen values in a hash map."
                isPreviewMode={false}
                toastMessage=""
                isToastVisible={false}
                onTimeChange={jest.fn()}
                onSpaceChange={jest.fn()}
                onApproachChange={jest.fn()}
                onTriggerCueChange={onTriggerChange}
                onMentalModelChange={onModelChange}
                onPlainSummaryChange={onSummaryChange}
                onTogglePreview={jest.fn()}
                onSave={jest.fn()}
                onSaveAndClose={jest.fn()}
                onClose={jest.fn()}
            />,
            container
        );

        expect((container.querySelector('#trigger-cue-input') as HTMLInputElement).value).toBe('Target sum in unsorted array');
        expect((container.querySelector('#mental-model-input') as HTMLInputElement).value).toBe('Complement Lookup');
        expect((container.querySelector('#plain-summary-input') as HTMLInputElement).value).toBe('Track seen values in a hash map.');
        expect(container.querySelector('#plain-summary-counter')?.textContent).toBe('32/280');

        const disclosure = container.querySelector('.cognitive-disclosure') as HTMLDetailsElement;
        expect(disclosure).not.toBeNull();
        expect(disclosure.open).toBe(false);
    });

    it('TASK-009: Insert Structured Template populates empty notes and confirms before overwriting existing notes', () => {
        const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(false);
        const manager = new EditorManager();
        manager.isCardExisting = true;
        manager.title = 'Two Sum';
        manager.url = 'https://leetcode.com/problems/two-sum';
        manager.approach = 'Existing approach notes';

        render(<EditorApp manager={manager} />, container);

        const templateBtn = container.querySelector('#insert-template-btn') as HTMLButtonElement;
        templateBtn.click();
        expect(confirmSpy).toHaveBeenCalledTimes(1);
        expect((container.querySelector('#editor-textarea') as HTMLTextAreaElement).value).toBe('Existing approach notes');

        confirmSpy.mockReturnValue(true);
        templateBtn.click();
        expect((container.querySelector('#editor-textarea') as HTMLTextAreaElement).value).toBe(SOLVE_IT_TEMPLATE);
    });

    it('TASK-010: searches, links, unlinks confusable counterparts and handles deleted card IDs safely', () => {
        const onAdd = jest.fn();
        const onRemove = jest.fn();
        const availableCards = [
            makeCard({ id: 'c2', problemTitle: '3Sum' }),
            makeCard({ id: 'c3', problemTitle: '4Sum' })
        ];

        render(
            <EditorWorkspace
                title="Two Sum"
                url="https://leetcode.com/problems/two-sum"
                saveStatus="Saved"
                timeComplexity=""
                spaceComplexity=""
                approach=""
                confusableCardIds={['c2', 'missing-id']}
                availableCards={availableCards}
                onAddConfusableCard={onAdd}
                onRemoveConfusableCard={onRemove}
                isPreviewMode={false}
                toastMessage=""
                isToastVisible={false}
                onTimeChange={jest.fn()}
                onSpaceChange={jest.fn()}
                onApproachChange={jest.fn()}
                onTogglePreview={jest.fn()}
                onSave={jest.fn()}
                onSaveAndClose={jest.fn()}
                onClose={jest.fn()}
            />,
            container
        );

        const chips = container.querySelectorAll('.confusable-chip');
        expect(chips.length).toBe(2);
        expect(chips[0].textContent).toContain('3Sum');
        expect(chips[1].textContent).toContain('Deleted Card (missing-id)');

        const removeMissingBtn = chips[1].querySelector('button') as HTMLButtonElement;
        removeMissingBtn.click();
        expect(onRemove).toHaveBeenCalledWith('missing-id');

        const searchInput = container.querySelector('#confusable-search-input') as HTMLInputElement;
        searchInput.value = '4Sum';
        searchInput.dispatchEvent(new Event('input', { bubbles: true }));

        const linkBtn = container.querySelector('button[data-link-card-id="c3"]') as HTMLButtonElement;
        expect(linkBtn).toBeTruthy();
        linkBtn.click();
        expect(onAdd).toHaveBeenCalledWith('c3');
    });

    it('TASK-017: shows leech remediation banner when card has >= 3 lapses and recorded lapse reasons', () => {
        const leechCard = makeCard({
            id: 'c-leech',
            lapses: 4,
            historyLog: [
                { rating: 1, date: Date.now() - 2000, lapseReason: 'wrong_pattern' },
                { rating: 1, date: Date.now() - 1000, lapseReason: 'edge_case' }
            ]
        });

        (chrome.storage.local.get as jest.Mock).mockImplementation((_keys: any, cb: any) => {
            cb({ fsrsCards: [leechCard], bookmarks: [], approachDrafts: {} });
        });

        window.history.replaceState({}, '', '?cardId=c-leech');
        render(<EditorApp />, container);

        const banner = container.querySelector('#leech-remediation-banner');
        expect(banner).toBeTruthy();
        expect(banner?.textContent).toContain('4 lapses');
        expect(banner?.textContent).toContain('wrong_pattern');
        expect(banner?.textContent).toContain('edge_case');
    });

    it('TASK-021: Thinking Prompts drawer toggles and appends selected prompt to editor textarea', () => {
        const manager = new EditorManager();
        manager.isCardExisting = true;
        manager.title = 'Two Sum';
        manager.url = 'https://leetcode.com/problems/two-sum';
        manager.approach = 'Initial notes';

        render(<EditorApp manager={manager} />, container);

        expect(container.querySelector('#thinking-prompts-drawer')).toBeFalsy();
        (container.querySelector('#thinking-prompts-toggle-btn') as HTMLButtonElement).click();

        const drawer = container.querySelector('#thinking-prompts-drawer');
        expect(drawer).toBeTruthy();
        expect(THINKING_PROMPTS.length).toBeGreaterThanOrEqual(4);

        const inversionBtn = container.querySelector('button[data-thinking-prompt="inversion"]') as HTMLButtonElement;
        inversionBtn.click();

        const textarea = container.querySelector('#editor-textarea') as HTMLTextAreaElement;
        expect(textarea.value).toContain('Initial notes');
        expect(textarea.value).toContain('### Inversion');
    });
});
