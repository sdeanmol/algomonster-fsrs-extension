/**
 * @file tests/unit/features/tracker/cognitiveTracker.test.tsx
 * @description Unit tests for cognitive enhancement features in Tracker UI & controller.
 */

jest.mock('../../../../features/common/utils/cardUtils', () => {
  const actual = jest.requireActual('../../../../features/common/utils/cardUtils') as Record<string, any>;
  if (typeof actual.hasMeaningfulDraftContent === 'function' && typeof actual.updateApproachDrafts === 'function') return actual;
  const hasMeaningfulDraftContent = (d: any) => Boolean(d && (typeof d === 'string' ? d.trim() : ['approach', 'timeComplexity', 'spaceComplexity', 'triggerCue', 'mentalModel', 'plainSummary'].some(f => typeof d[f] === 'string' && d[f].trim()) || (Array.isArray(d.confusableCardIds) && d.confusableCardIds.length > 0)));
  const updateApproachDrafts = (updater: any) => new Promise<void>(r => chrome.storage.local.get(['approachDrafts'], (res: any) => { const drafts = { ...(res?.approachDrafts || {}) }; updater(drafts); chrome.storage.local.set({ approachDrafts: drafts }, () => r()); }));
  return { ...actual, hasMeaningfulDraftContent, updateApproachDrafts };
});

import { h, render } from 'preact';
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import {
    TrackerRatingBar,
    TrackerCardReviewView,
    TrackerTagPicker,
    TrackerOverlay,
    TrackerApp,
    Tracker,
    SOLVE_IT_TEMPLATE
} from '../../../../features/tracker/tracker';
import { Card, State } from '../../../../types/domain';
import FsrsScheduler from '../../../../features/tracker/scheduler/fsrsScheduler';

function makeCard(overrides: Partial<Card> = {}): Card {
    return {
        id: 'c1',
        problemTitle: 'Two Sum',
        problemUrl: 'https://leetcode.com/problems/two-sum',
        approach: 'Use a hash map for complement lookup.',
        tags: ['Arrays'],
        due: Date.now() - 1000,
        stability: 2,
        difficulty: 5,
        elapsed_days: 1,
        scheduled_days: 1,
        learning_steps: 0,
        reps: 1,
        lapses: 0,
        state: State.Review,
        ...overrides
    };
}

describe('Tracker Cognitive Enhancements', () => {
    let container: HTMLElement;

    beforeEach(() => {
        container = document.createElement('div');
        document.body.appendChild(container);
    });

    afterEach(() => {
        render(null, container);
        container.remove();
        jest.clearAllMocks();
    });

    it('TASK-001: renders active recall generation gate before reveal and side-by-side comparison after reveal', () => {
        const card = makeCard();
        const onRecallChange = jest.fn();

        render(
            <TrackerCardReviewView
                card={card}
                index={1}
                total={3}
                isAnswerShown={false}
                requireGeneration={true}
                recallAttempt="Hash map O(n)"
                onRecallAttemptChange={onRecallChange}
            />,
            container
        );

        const recallBox = container.querySelector('#fsrs-recall-attempt') as HTMLTextAreaElement;
        expect(recallBox).toBeTruthy();
        expect(recallBox.value).toBe('Hash map O(n)');

        render(
            <TrackerCardReviewView
                card={card}
                index={1}
                total={3}
                isAnswerShown={true}
                requireGeneration={true}
                recallAttempt="Hash map O(n)"
            />,
            container
        );

        expect(container.querySelector('#fsrs-recall-attempt')).toBeFalsy();
        const comparison = container.querySelector('.fsrs-recall-comparison');
        expect(comparison).toBeTruthy();
        expect(comparison?.textContent).toContain('Hash map O(n)');
        expect(comparison?.textContent).toContain('Use a hash map for complement lookup.');
    });

    it('TASK-001: hides recall gate when requireGeneration is false', () => {
        render(
            <TrackerCardReviewView
                card={makeCard()}
                index={1}
                total={1}
                isAnswerShown={false}
                requireGeneration={false}
            />,
            container
        );

        expect(container.querySelector('#fsrs-recall-attempt')).toBeFalsy();
    });

    it('TASK-001: keyboard shortcuts (Space/1-4) do not fire while typing inside #fsrs-recall-attempt', () => {
        const tracker = new Tracker();
        const card = makeCard();
        (window as any).AlgoRecall = {
            state: {
                cards: [card],
                topicWeights: {},
                scheduler: new FsrsScheduler(),
                extensionSettings: { requireGenerationBeforeReveal: true }
            },
            Utils: {
                getAutoTags: () => [],
                getExtractedProblemTitle: () => 'Two Sum'
            }
        };

        render(<TrackerApp tracker={tracker} />, container);
        tracker._startReviewSession();

        const recallBox = container.querySelector('#fsrs-recall-attempt') as HTMLTextAreaElement;
        expect(recallBox).toBeTruthy();
        recallBox.focus();

        const spaceEvent = new KeyboardEvent('keydown', { code: 'Space', bubbles: true, cancelable: true });
        recallBox.dispatchEvent(spaceEvent);

        // Answer should still not be shown
        const answerEl = container.querySelector('#fsrs-approach-answer') as HTMLElement;
        expect(answerEl.style.display).toBe('none');
    });

    it('TASK-003: getDueCards interleaves across primary tags by default and respects interleaveReviewQueue=false', () => {
        const tracker = new Tracker();
        const now = Date.now();
        const cards = [
            makeCard({ id: 'a1', tags: ['DP'], due: now - 5000 }),
            makeCard({ id: 'a2', tags: ['DP'], due: now - 4000 }),
            makeCard({ id: 'b1', tags: ['Graph'], due: now - 3000 }),
            makeCard({ id: 'c1', tags: ['Tree'], due: now - 2000 })
        ];
        (window as any).AlgoRecall = {
            state: {
                cards,
                topicWeights: {},
                scheduler: new FsrsScheduler(),
                extensionSettings: { interleaveReviewQueue: true }
            }
        };

        const interleaved = tracker.getDueCards();
        expect(interleaved.map(c => c.id)).toEqual(['a1', 'b1', 'a2', 'c1']);

        (window as any).AlgoRecall.state.extensionSettings.interleaveReviewQueue = false;
        const chronological = tracker.getDueCards();
        expect(chronological.map(c => c.id)).toEqual(['a1', 'a2', 'b1', 'c1']);
    });

    it('TASK-003: TrackerCardReviewView displays Interleaved Session vs Focused Topic Session badge', () => {
        render(
            <TrackerCardReviewView
                card={makeCard()}
                index={1}
                total={2}
                activeFilter={null}
                isInterleaved={true}
            />,
            container
        );
        expect(container.querySelector('.fsrs-session-badge')?.textContent).toBe('Interleaved Session');

        render(
            <TrackerCardReviewView
                card={makeCard()}
                index={1}
                total={2}
                activeFilter="Arrays"
                isInterleaved={true}
            />,
            container
        );
        expect(container.querySelector('.fsrs-session-badge')?.textContent).toBe('Focused Topic Session');
    });

    it('TASK-004: TrackerTagPicker shows blocked-session warning when single topic has >=3 due cards and multiple topics exist', () => {
        render(
            <TrackerTagPicker
                uniqueTags={['DP', 'Graph']}
                allDueCount={5}
                tagCounts={{ DP: 3, Graph: 2 }}
                activeTagChip="DP"
                onSelectTagChip={jest.fn()}
                onBack={jest.fn()}
                onStartReview={jest.fn()}
            />,
            container
        );

        expect(container.querySelector('.fsrs-blocked-warning')).toBeTruthy();

        render(
            <TrackerTagPicker
                uniqueTags={['DP', 'Graph']}
                allDueCount={5}
                tagCounts={{ DP: 3, Graph: 2 }}
                activeTagChip="__all__"
                onSelectTagChip={jest.fn()}
                onBack={jest.fn()}
                onStartReview={jest.fn()}
            />,
            container
        );

        expect(container.querySelector('.fsrs-blocked-warning')).toBeFalsy();
    });

    it('TASK-005: TrackerRatingBar and showReviewFeedback reframe Again and Hard ratings', () => {
        render(<TrackerRatingBar />, container);
        const againBtn = container.querySelector('button[data-rating="1"]');
        const hardBtn = container.querySelector('button[data-rating="2"]');
        expect(againBtn?.getAttribute('title')).toContain('reconsolidation');
        expect(hardBtn?.getAttribute('title')).toContain('desirable difficulty');

        const tracker = new Tracker();
        const setFeedbackMsg = jest.fn();
        const setFeedbackVisible = jest.fn();
        tracker._appControls = { setFeedbackMsg, setFeedbackVisible } as any;

        (chrome.storage.local.get as jest.Mock).mockImplementation((_keys: any, cb: any) => {
            cb({ fsrsActivity: {}, dailyGoalTarget: 10 });
        });

        tracker.showReviewFeedback(1);
        expect(setFeedbackMsg).toHaveBeenCalledWith(expect.stringContaining('Struggle strengthens reconsolidation'));

        tracker.showReviewFeedback(2);
        expect(setFeedbackMsg).toHaveBeenCalledWith(expect.stringContaining('Effortful recall builds durable memory'));

        tracker.showReviewFeedback(1, 3);
        expect(setFeedbackMsg).toHaveBeenCalledWith(expect.stringContaining('Illusion of Knowing'));
    });

    it('TASK-006 & TASK-007: renders pre-confidence selector, lapse reason chips, and records lapse reason on card', () => {
        const onPreConf = jest.fn();
        const onLapseReason = jest.fn();

        render(
            <TrackerCardReviewView
                card={makeCard()}
                index={1}
                total={1}
                isAnswerShown={false}
                preConfidence={3}
                onPreConfidenceChange={onPreConf}
            />,
            container
        );

        const highBtn = container.querySelector('button[data-confidence="3"]');
        expect(highBtn?.getAttribute('aria-pressed')).toBe('true');

        render(
            <TrackerCardReviewView
                card={makeCard()}
                index={1}
                total={1}
                isAnswerShown={true}
                selectedLapseReason="wrong_pattern"
                onSelectLapseReason={onLapseReason}
            />,
            container
        );

        const chip = container.querySelector('button[data-lapse-reason="wrong_pattern"]');
        expect(chip?.getAttribute('aria-pressed')).toBe('true');

        const tracker = new Tracker();
        const card = makeCard({
            id: 'c-lapse',
            historyLog: [{ rating: 1, date: Date.now() }]
        });
        (window as any).AlgoRecall = {
            state: { cards: [card], topicWeights: {}, scheduler: new FsrsScheduler() }
        };
        tracker.recordLapseReasonForCard('c-lapse', 'edge_case');
        expect(card.historyLog![0].lapseReason).toBe('edge_case');
    });

    it('TASK-008, TASK-010, TASK-011, TASK-022: displays trigger hint, plainSummary, complexity badges, and confusable counterparts', () => {
        const counterpart = makeCard({ id: 'c2', problemTitle: '3Sum', mentalModel: 'Sort + Two Pointers' });
        const card = makeCard({
            triggerCue: 'Unsorted array with target sum',
            mentalModel: 'Complement Hash Map',
            plainSummary: 'Store seen numbers in a hash map to find pairs in one pass.',
            timeComplexity: 'O(n)',
            spaceComplexity: 'O(n)',
            confusableCardIds: ['c2', 'deleted-id']
        });

        render(
            <TrackerCardReviewView
                card={card}
                index={1}
                total={1}
                isAnswerShown={false}
            />,
            container
        );

        const hintBtn = container.querySelector('#fsrs-hint-toggle-btn') as HTMLButtonElement;
        expect(hintBtn).toBeTruthy();
        hintBtn.click();
        expect(container.querySelector('.fsrs-hint-box')?.textContent).toContain('Unsorted array with target sum');

        render(
            <TrackerCardReviewView
                card={card}
                index={1}
                total={1}
                isAnswerShown={true}
                allCards={[card, counterpart]}
            />,
            container
        );

        expect(container.querySelector('.fsrs-plain-summary-box')?.textContent).toContain('Store seen numbers in a hash map');
        expect(container.querySelector('.fsrs-complexity-badges')?.textContent).toContain('Time: O(n)');
        expect(container.querySelector('.fsrs-complexity-badges')?.textContent).toContain('Space: O(n)');
        const confusable = container.querySelector('.fsrs-confusable-comparison');
        expect(confusable?.textContent).toContain('3Sum');
        expect(confusable?.textContent).not.toContain('deleted-id');
    });

    it('TASK-009: TrackerOverlay renders Insert Structured Template button without inline complexity/trigger/mentalModel inputs', () => {
        const onInsertTemplate = jest.fn();
        render(
            <TrackerOverlay
                problem={{ title: 'Two Sum' }}
                onInsertTemplate={onInsertTemplate}
            />,
            container
        );

        expect(container.querySelector('#fsrs-time-complexity')).toBeNull();
        expect(container.querySelector('#fsrs-space-complexity')).toBeNull();
        expect(container.querySelector('#fsrs-trigger-cue')).toBeNull();
        expect(container.querySelector('#fsrs-mental-model')).toBeNull();

        (container.querySelector('#fsrs-insert-template-btn') as HTMLButtonElement).click();
        expect(onInsertTemplate).toHaveBeenCalledTimes(1);
        expect(SOLVE_IT_TEMPLATE).toContain('## Problem Signal');
    });

    it('TASK-012: detects >5 consecutive reviews with same primary tag and shows massed practice banner', () => {
        const tracker = new Tracker();
        const card = makeCard({ id: 'c1', tags: ['DP'] });
        (window as any).AlgoRecall = {
            state: {
                cards: [card],
                topicWeights: {},
                scheduler: new FsrsScheduler()
            },
            Utils: { getAutoTags: () => [], getExtractedProblemTitle: () => 'Two Sum' }
        };

        render(<TrackerApp tracker={tracker} />, container);
        tracker._startReviewSession();

        for (let i = 0; i < 6; i++) {
            tracker.handleRating(card, 3, 100);
        }

        expect(container.querySelector('.fsrs-massed-practice-banner')).toBeTruthy();
    });

    it('TASK-023: Blind Mode hides tags before reveal and shows them after reveal', () => {
        const onToggleBlind = jest.fn();
        render(
            <TrackerTagPicker
                uniqueTags={['DP']}
                allDueCount={1}
                tagCounts={{ DP: 1 }}
                activeTagChip="__all__"
                hideTagsDuringReview={true}
                onToggleBlindMode={onToggleBlind}
                onSelectTagChip={jest.fn()}
                onBack={jest.fn()}
                onStartReview={jest.fn()}
            />,
            container
        );

        const checkbox = container.querySelector('#fsrs-blind-mode-checkbox') as HTMLInputElement;
        expect(checkbox.checked).toBe(true);

        const card = makeCard({ tags: ['Dynamic Programming'] });
        render(
            <TrackerCardReviewView
                card={card}
                index={1}
                total={1}
                isAnswerShown={false}
                hideTagsUntilReveal={true}
            />,
            container
        );
        expect(container.querySelector('.fsrs-blind-tags-hidden')).toBeTruthy();
        expect(container.querySelector('.fsrs-review-tags')).toBeFalsy();

        render(
            <TrackerCardReviewView
                card={card}
                index={1}
                total={1}
                isAnswerShown={true}
                hideTagsUntilReveal={true}
            />,
            container
        );
        expect(container.querySelector('.fsrs-blind-tags-hidden')).toBeFalsy();
        expect(container.querySelector('.fsrs-review-tags')?.textContent).toContain('Dynamic Programming');
    });
});
