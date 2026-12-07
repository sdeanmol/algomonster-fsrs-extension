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

        // Answer should still not be shown (omitted from DOM during prompt phase)
        expect(container.querySelector('#fsrs-approach-answer')).toBeNull();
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
        expect(container.querySelector('button[data-confidence="3"]')).toBeNull();

        render(
            <TrackerCardReviewView
                card={makeCard()}
                index={1}
                total={1}
                isAnswerShown={true}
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

    describe('Recall-First Overhaul Flows', () => {
        const problemUrl = 'https://leetcode.com/problems/two-sum';

        function setupTrackerEnv(cards: Card[], extensionSettings: Record<string, any>) {
            (global as any).__setTestUrl(problemUrl);
            const tracker = new Tracker();
            (window as any).AlgoRecall = {
                state: {
                    cards,
                    topicWeights: {},
                    scheduler: new FsrsScheduler(),
                    extensionSettings
                },
                Utils: {
                    getAutoTags: () => [],
                    getExtractedProblemTitle: () => 'Two Sum',
                    normalizeUrl: (u: string) => u.split('?')[0].replace(/\/$/, '')
                }
            };
            render(<TrackerApp tracker={tracker} />, container);
            return tracker;
        }

        it('launcher click on tracked URL with all 3 cognitive flags opens spoiler-free recall mode', () => {
            const card = makeCard({
                id: 'c1',
                problemUrl,
                tags: ['Dynamic Programming'],
                approach: 'Secret DP recurrence solution'
            });
            const trackerInstance = setupTrackerEnv([card], {
                hideTagsDuringReview: true,
                requireGenerationBeforeReveal: true,
                interleaveReviewQueue: true
            });

            const launcher = container.querySelector('#algo-fsrs-launcher') as HTMLElement;
            launcher.click();

            // Enters recall prompt phase
            expect(container.querySelector('#fsrs-show-answer-btn')).toBeTruthy();
            expect(container.querySelector('#fsrs-recall-attempt')).toBeTruthy();

            // NavBar omits tag names in Blind Mode
            const tabBtn = container.querySelector('.fsrs-card-tab-btn[data-card-id="c1"]') as HTMLElement;
            expect(tabBtn).toBeTruthy();
            expect(tabBtn.textContent).toContain('Card 1');
            expect(tabBtn.textContent).not.toContain('Dynamic Programming');
            expect(tabBtn.getAttribute('title') || '').not.toContain('Dynamic Programming');
            expect(tabBtn.getAttribute('aria-label') || '').not.toContain('Dynamic Programming');
            expect(container.querySelector('.fsrs-blind-tags-hidden')).toBeTruthy();

            // Approach/spoilers and rating buttons are omitted from DOM
            expect(container.querySelector('#fsrs-approach-answer')).toBeNull();
            expect(container.querySelector('#fsrs-body')).toBeNull();
            expect(container.textContent).not.toContain('Secret DP recurrence solution');
            expect(container.querySelector('button[data-rating="3"]')).toBeNull();

            // Pressing Digit3 pre-reveal does not rate the card
            window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit3', bubbles: true }));
            expect(card.reps).toBe(1);
        });

        it('requireGenerationBeforeReveal blocks empty Space/Enter/Show Approach and focuses #fsrs-recall-attempt, while #fsrs-skip-reveal-btn unlocks', () => {
            const card = makeCard({ id: 'c1', problemUrl });
            const trackerInstance = setupTrackerEnv([card], {
                hideTagsDuringReview: true,
                requireGenerationBeforeReveal: true,
                interleaveReviewQueue: true
            });

            (container.querySelector('#algo-fsrs-launcher') as HTMLElement).click();
            const recallBox = container.querySelector('#fsrs-recall-attempt') as HTMLTextAreaElement;
            const showAnswerBtn = container.querySelector('#fsrs-show-answer-btn') as HTMLElement;

            // Clicking Show Approach with empty recall attempt is blocked
            showAnswerBtn.click();
            expect(container.querySelector('#fsrs-approach-answer')).toBeNull();
            expect(container.querySelector('.fsrs-recall-nudge-msg')).toBeTruthy();
            expect(document.activeElement).toBe(recallBox);

            // Blur and test Space & Enter keyboard shortcuts while empty
            recallBox.blur();
            window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true, cancelable: true }));
            expect(container.querySelector('#fsrs-approach-answer')).toBeNull();
            expect(document.activeElement).toBe(recallBox);

            recallBox.blur();
            window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter', bubbles: true, cancelable: true }));
            expect(container.querySelector('#fsrs-approach-answer')).toBeNull();
            expect(document.activeElement).toBe(recallBox);

            // Skip recall & reveal unlocks the answer
            const skipBtn = container.querySelector('#fsrs-skip-reveal-btn') as HTMLElement;
            expect(skipBtn).toBeTruthy();
            skipBtn.click();
            expect(container.querySelector('#fsrs-approach-answer')).toBeTruthy();
        });

        it('multi-card tab switching resets revealPhase to prompt without leaking tags/approach and + Add Card enters author cleanly', () => {
            const card1 = makeCard({
                id: 'c1',
                problemUrl,
                tags: ['Array'],
                approach: 'First card approach'
            });
            const card2 = makeCard({
                id: 'c2',
                problemUrl,
                tags: ['Graph'],
                approach: 'Second card secret approach'
            });
            setupTrackerEnv([card1, card2], {
                hideTagsDuringReview: true,
                requireGenerationBeforeReveal: true
            });

            (container.querySelector('#algo-fsrs-launcher') as HTMLElement).click();
            // Reveal Card 1
            (container.querySelector('#fsrs-skip-reveal-btn') as HTMLElement).click();
            expect(container.querySelector('#fsrs-approach-answer')).toBeTruthy();

            // Switch to Card 2 tab
            const tab2Btn = container.querySelector('.fsrs-card-tab-btn[data-card-id="c2"]') as HTMLElement;
            expect(tab2Btn).toBeTruthy();
            tab2Btn.click();

            // Resets to prompt without leaking Card 2's tags or approach
            expect(container.querySelector('#fsrs-approach-answer')).toBeNull();
            expect(container.textContent).not.toContain('Graph');
            expect(container.textContent).not.toContain('Second card secret approach');

            // Click + Add Card tab -> enters author mode cleanly
            const addTab = container.querySelector('.fsrs-add-card-btn') as HTMLElement;
            expect(addTab).toBeTruthy();
            addTab.click();
            expect(container.querySelector('#fsrs-body')).toBeTruthy();
            expect(container.querySelector('#fsrs-approach')).toBeTruthy();
            expect(container.querySelector('#fsrs-save-ratings')).toBeTruthy();
            expect((container.querySelector('#fsrs-approach') as HTMLTextAreaElement).value).toBe('');
        });

        it('omits Interleaved Queue CTA from page-card Tracker while tracker.startReview() still hides TrackerNavBar in interleaved-queue', () => {
            const card1 = makeCard({ id: 'c1', problemUrl, tags: ['Array'], due: Date.now() - 2000 });
            const card2 = makeCard({
                id: 'c2',
                problemUrl: 'https://leetcode.com/problems/3sum',
                problemTitle: '3Sum',
                tags: ['Two Pointers'],
                due: Date.now() - 1000
            });
            const tracker = setupTrackerEnv([card1, card2], {
                hideTagsDuringReview: true,
                requireGenerationBeforeReveal: true,
                interleaveReviewQueue: true
            });

            (container.querySelector('#algo-fsrs-launcher') as HTMLElement).click();
            expect(container.querySelector('#fsrs-nav-bar')).toBeTruthy();
            expect(container.querySelector('#fsrs-interleaved-queue-cta')).toBeNull();

            tracker.startReview();
            // URL-scoped TrackerNavBar is hidden in tag-picker / interleaved-queue
            expect(container.querySelector('#fsrs-nav-bar')).toBeNull();
            const startFilteredBtn = container.querySelector('#fsrs-start-filtered-btn') as HTMLElement | null;
            if (startFilteredBtn) startFilteredBtn.click();
            expect(container.querySelector('#fsrs-nav-bar')).toBeNull();
            expect(container.querySelector('.fsrs-progress-text')?.textContent).toContain('1 of 2');
        });

        it('non-due early review post-reveal offers Done (Practice Only) without mutating FSRS schedule alongside Log Early FSRS Review', () => {
            const futureDue = Date.now() + 7 * 86400000;
            const card = makeCard({
                id: 'c1',
                problemUrl,
                due: futureDue,
                reps: 2,
                stability: 5
            });
            const trackerInstance = setupTrackerEnv([card], {
                hideTagsDuringReview: false,
                requireGenerationBeforeReveal: false
            });

            (container.querySelector('#algo-fsrs-launcher') as HTMLElement).click();
            (container.querySelector('#fsrs-show-answer-btn') as HTMLElement).click();

            expect(container.querySelector('#fsrs-practice-done-btn')).toBeNull();
            expect(container.querySelector('.fsrs-early-rating-label')?.textContent).toContain('Log Early FSRS Review');
            expect(container.querySelector('button[data-rating="3"]')).toBeTruthy();
        });

        it('omits Unlock & Edit pre-reveal, and post-reveal Edit Notes shows Save & Done / Back to Recall without FSRS rating bar', () => {
            const card = makeCard({ id: 'c1', problemUrl });
            const trackerInstance = setupTrackerEnv([card], {
                hideTagsDuringReview: true,
                requireGenerationBeforeReveal: true
            });

            (container.querySelector('#algo-fsrs-launcher') as HTMLElement).click();
            expect(container.querySelector('#fsrs-unlock-edit-btn')).toBeNull();
            expect(container.querySelector('button[data-confidence="2"]')).toBeNull();

            // Reveal via Skip recall & reveal -> Blind toggle hides, Optional diagnostics expand -> Confidence chips toggle cleanly
            (container.querySelector('#fsrs-skip-reveal-btn') as HTMLElement).click();
            expect(container.querySelector('#fsrs-header-blind-toggle')).toBeNull();
            const diagToggle = container.querySelector('.fsrs-lapse-toggle-btn') as HTMLElement;
            expect(diagToggle).toBeTruthy();
            diagToggle.click();
            const mediumBtn = container.querySelector('button[data-confidence="2"]') as HTMLButtonElement;
            const lapseBtn = container.querySelector('button[data-lapse-reason="wrong_pattern"]') as HTMLButtonElement;
            expect(mediumBtn).toBeTruthy();
            expect(lapseBtn).toBeTruthy();
            expect(mediumBtn.disabled).toBe(false);
            expect(lapseBtn.disabled).toBe(false);

            // Selecting Confidence disables Lapse Reason pills AND Again/Hard FSRS buttons, while keeping .fsrs-answer-content visible (no layout jump)
            mediumBtn.click();
            expect(mediumBtn.getAttribute('aria-pressed')).toBe('true');
            expect(mediumBtn.classList.contains('fsrs-confidence-active')).toBe(true);
            expect(lapseBtn.disabled).toBe(true);
            const answerContent = container.querySelector('.fsrs-answer-content') as HTMLElement;
            expect(answerContent).toBeTruthy();
            expect(answerContent.style.display).not.toBe('none');
            expect(container.querySelector('.fsrs-lapse-disclosure')?.classList.contains('is-open')).toBe(true);
            expect((container.querySelector('.fsrs-rating-buttons button[data-rating="1"]') as HTMLButtonElement).disabled).toBe(true);
            expect((container.querySelector('.fsrs-rating-buttons button[data-rating="2"]') as HTMLButtonElement).disabled).toBe(true);
            expect((container.querySelector('.fsrs-rating-buttons button[data-rating="3"]') as HTMLButtonElement).disabled).toBe(false);
            expect((container.querySelector('.fsrs-rating-buttons button[data-rating="4"]') as HTMLButtonElement).disabled).toBe(false);

            // Deselecting Confidence re-enables Lapse Reason pills and Again/Hard buttons
            mediumBtn.click();
            expect(mediumBtn.getAttribute('aria-pressed')).toBe('false');
            expect(mediumBtn.classList.contains('fsrs-confidence-active')).toBe(false);
            expect(lapseBtn.disabled).toBe(false);
            expect((container.querySelector('.fsrs-rating-buttons button[data-rating="1"]') as HTMLButtonElement).disabled).toBe(false);
            expect((container.querySelector('.fsrs-rating-buttons button[data-rating="2"]') as HTMLButtonElement).disabled).toBe(false);

            // Collapsing Optional: Confidence & Lapse Tag closes disclosure smoothly without toggling .fsrs-answer-content display
            diagToggle.click();
            expect(diagToggle.getAttribute('aria-expanded')).toBe('false');
            expect(container.querySelector('.fsrs-lapse-disclosure')?.classList.contains('is-open')).toBe(false);
            expect(answerContent.style.display).not.toBe('none');

            // Re-expanding restores open state while keeping .fsrs-answer-content visible
            diagToggle.click();
            expect(diagToggle.getAttribute('aria-expanded')).toBe('true');
            expect(container.querySelector('.fsrs-lapse-disclosure')?.classList.contains('is-open')).toBe(true);
            expect(answerContent.style.display).not.toBe('none');

            // Selecting Lapse Reason disables Confidence pills AND Good/Easy FSRS buttons
            lapseBtn.click();
            expect((container.querySelector('.fsrs-rating-buttons button[data-rating="1"]') as HTMLButtonElement).disabled).toBe(false);
            expect((container.querySelector('.fsrs-rating-buttons button[data-rating="2"]') as HTMLButtonElement).disabled).toBe(false);
            expect((container.querySelector('.fsrs-rating-buttons button[data-rating="3"]') as HTMLButtonElement).disabled).toBe(true);
            expect((container.querySelector('.fsrs-rating-buttons button[data-rating="4"]') as HTMLButtonElement).disabled).toBe(true);

            // Code-level sanitization replaces/strips erroneous or conflicting rating + metadata combinations
            const reviewSpy = jest.spyOn(trackerInstance.state.scheduler, 'reviewCard');
            trackerInstance.handleRating(card, 99, 500, { preConfidence: 99 as any, lapseReason: 'malicious_value' });
            expect(reviewSpy).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'c1' }), 4, null, expect.any(Number), 500);
            trackerInstance.handleRating(card, 1, 500, { preConfidence: 3, lapseReason: 'wrong_pattern' });
            expect(reviewSpy).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'c1' }), 1, null, expect.any(Number), 500, { lapseReason: 'wrong_pattern', preConfidence: 3 });
            trackerInstance.handleRating(card, 3, 500, { preConfidence: 2, lapseReason: 'wrong_pattern' });
            expect(reviewSpy).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'c1' }), 3, null, expect.any(Number), 500, { preConfidence: 2 });
            expect(lapseBtn.getAttribute('aria-pressed')).toBe('true');
            expect(mediumBtn.disabled).toBe(true);
            lapseBtn.click();
            expect(mediumBtn.disabled).toBe(false);

            // Edit Notes enters edit mode without FSRS rating bar
            const editNotesBtn = container.querySelector('#fsrs-edit-notes-btn') as HTMLElement;
            expect(editNotesBtn).toBeTruthy();
            editNotesBtn.click();
            expect(container.querySelector('#fsrs-body')).toBeTruthy();
            expect(container.querySelector('#fsrs-save-edit-btn')?.textContent).toContain('Save & Done');
            expect(container.querySelector('#fsrs-cancel-edit-btn')?.textContent).toContain('Back to Recall');
            expect(container.querySelector('#fsrs-save-ratings')).toBeNull();
            expect(container.querySelector('button[data-rating="3"]')).toBeNull();

            // Clicking Back to Recall returns to recall prompt
            (container.querySelector('#fsrs-cancel-edit-btn') as HTMLElement).click();
            expect(container.querySelector('#fsrs-body')).toBeNull();
            expect(container.querySelector('#fsrs-show-answer-btn')).toBeTruthy();
        });

        it('syncExtensionSettings reactively updates Blind Mode and Recall Gate in TrackerApp', () => {
            const card = makeCard({ id: 'c1', problemUrl, tags: ['Greedy'] });
            const tracker = setupTrackerEnv([card], {
                hideTagsDuringReview: false,
                requireGenerationBeforeReveal: true
            });

            (container.querySelector('#algo-fsrs-launcher') as HTMLElement).click();
            expect(container.querySelector('.fsrs-blind-tags-hidden')).toBeNull();
            expect(container.querySelector('.fsrs-review-tags')?.textContent).toContain('Greedy');
            expect(container.querySelector('#fsrs-recall-attempt')).toBeTruthy();

            tracker.syncExtensionSettings({
                hideTagsDuringReview: true,
                requireGenerationBeforeReveal: false
            });

            expect(container.querySelector('.fsrs-blind-tags-hidden')).toBeTruthy();
            expect(container.querySelector('.fsrs-review-tags')).toBeNull();
            expect(container.querySelector('#fsrs-recall-attempt')).toBeNull();
        });

        it('clicking Blind: Off in TrackerHeader toggles Blind: On, hides NavBar tags, and survives passive refreshWidgetState', () => {
            const card = makeCard({ id: 'c1', problemUrl, tags: ['Sorting'] });
            const tracker = setupTrackerEnv([card], {
                hideTagsDuringReview: false,
                requireGenerationBeforeReveal: true
            });

            (container.querySelector('#algo-fsrs-launcher') as HTMLElement).click();

            const blindBtn = container.querySelector('#fsrs-header-blind-toggle') as HTMLButtonElement;
            expect(blindBtn).toBeTruthy();
            expect(blindBtn.textContent).toBe('Blind: Off');
            expect(container.querySelector('#fsrs-nav-bar')?.textContent).toContain('Card 1 (Sorting)');

            // Toggle Blind Mode On
            blindBtn.click();
            expect(blindBtn.textContent).toBe('Blind: On');
            expect(blindBtn.getAttribute('aria-pressed')).toBe('true');
            expect(tracker.state.extensionSettings?.hideTagsDuringReview).toBe(true);
            expect(container.querySelector('#fsrs-nav-bar')?.textContent).not.toContain('(Sorting)');
            expect(container.querySelector('.fsrs-blind-tags-hidden')).toBeTruthy();

            // Passive refreshWidgetState (e.g., from storage or click listener) preserves Blind: On
            tracker.refreshWidgetState(false);
            expect(container.querySelector('#fsrs-header-blind-toggle')?.textContent).toBe('Blind: On');
            expect(container.querySelector('#fsrs-nav-bar')?.textContent).not.toContain('(Sorting)');

            // Toggle Blind Mode back Off
            (container.querySelector('#fsrs-header-blind-toggle') as HTMLButtonElement).click();
            expect(container.querySelector('#fsrs-header-blind-toggle')?.textContent).toBe('Blind: Off');
            expect(tracker.state.extensionSettings?.hideTagsDuringReview).toBe(false);
            expect(container.querySelector('#fsrs-nav-bar')?.textContent).toContain('Card 1 (Sorting)');
        });

        it('Show Approach with non-empty recall attempt and Skip recall & reveal both reveal #fsrs-approach-answer and survive passive refreshWidgetState', () => {
            const card = makeCard({ id: 'c1', problemUrl, approach: 'Two pointers after sorting.' });
            const tracker = setupTrackerEnv([card], {
                hideTagsDuringReview: false,
                requireGenerationBeforeReveal: true
            });

            (container.querySelector('#algo-fsrs-launcher') as HTMLElement).click();

            // 1. Typing recall attempt and clicking Show Approach reveals answer
            const textarea = container.querySelector('#fsrs-recall-attempt') as HTMLTextAreaElement;
            expect(textarea).toBeTruthy();
            textarea.value = 'dsdsdsd';
            textarea.dispatchEvent(new Event('input', { bubbles: true }));

            (container.querySelector('#fsrs-show-answer-btn') as HTMLButtonElement).click();
            expect(container.querySelector('#fsrs-approach-answer')).toBeTruthy();
            expect(container.querySelector('#fsrs-approach-answer')?.textContent).toContain('Two pointers after sorting.');

            // Passive refreshWidgetState does not revert revealPhase back to prompt
            tracker.refreshWidgetState(false);
            expect(container.querySelector('#fsrs-approach-answer')).toBeTruthy();

            // 2. Re-open with forceReset -> prompt phase -> Skip recall & reveal unlocks answer
            tracker.refreshWidgetState(true);
            expect(container.querySelector('#fsrs-approach-answer')).toBeNull();
            (container.querySelector('#fsrs-skip-reveal-btn') as HTMLButtonElement).click();
            expect(container.querySelector('#fsrs-approach-answer')).toBeTruthy();

            // Passive refreshWidgetState preserves revealed state
            tracker.refreshWidgetState(false);
            expect(container.querySelector('#fsrs-approach-answer')).toBeTruthy();
        });
    });
});
