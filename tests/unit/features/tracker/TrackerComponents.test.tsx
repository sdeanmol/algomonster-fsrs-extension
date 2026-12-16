import { h, render } from 'preact';
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';

jest.mock('../../../../features/common/utils/cardUtils', () => {
  const actual = jest.requireActual('../../../../features/common/utils/cardUtils') as Record<string, any>;
  if (typeof actual.hasMeaningfulDraftContent === 'function' && typeof actual.updateApproachDrafts === 'function') return actual;
  const hasMeaningfulDraftContent = (d: any) => Boolean(d && (typeof d === 'string' ? d.trim() : ['approach', 'timeComplexity', 'spaceComplexity', 'triggerCue', 'mentalModel', 'plainSummary'].some(f => typeof d[f] === 'string' && d[f].trim()) || (Array.isArray(d.confusableCardIds) && d.confusableCardIds.length > 0)));
  const updateApproachDrafts = (updater: any) => new Promise<void>(r => chrome.storage.local.get(['approachDrafts'], (res: any) => { const drafts = { ...(res?.approachDrafts || {}) }; updater(drafts); chrome.storage.local.set({ approachDrafts: drafts }, () => r()); }));
  return { ...actual, hasMeaningfulDraftContent, updateApproachDrafts };
});
import {
    TrackerFloatingLauncher,
    TrackerHeader,
    TrackerNavBar,
    TrackerRatingBar,
    TrackerCardReviewView,
    TrackerApp,
    Tracker
} from '../../../../features/tracker/tracker';
import { Card } from '../../../../types/domain';

describe('Tracker Preact Components', () => {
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

    describe('TrackerFloatingLauncher', () => {
        it('renders launcher button and handles click', () => {
            const onClick = jest.fn();
            render(
                <TrackerFloatingLauncher
                    isOpen={false}
                    onClick={onClick as any}
                />,
                container
            );

            const launcher = container.querySelector('#algo-fsrs-launcher');
            expect(launcher).toBeTruthy();
            expect(launcher?.getAttribute('role')).toBe('button');
            expect(launcher?.getAttribute('aria-label')).toBe('Open AlgoRecall Tracker');
            expect(launcher?.getAttribute('aria-expanded')).toBe('false');

            const svg = container.querySelector('svg.algo-launcher-svg');
            expect(svg).toBeTruthy();

            (launcher as HTMLElement).click();
            expect(onClick).toHaveBeenCalledTimes(1);
        });
    });

    describe('TrackerHeader', () => {
        it('renders title and close button', () => {
            const onMinimize = jest.fn();
            const onClose = jest.fn();
            render(
                <TrackerHeader
                    onMinimize={onMinimize as any}
                    onClose={onClose as any}
                />,
                container
            );

            expect(container.textContent).toContain('AlgoRecall Tracker');
            expect(container.querySelector('#fsrs-min-btn')).toBeNull();

            const closeBtn = container.querySelector('#fsrs-close-btn') as HTMLElement;
            expect(closeBtn).toBeTruthy();
            expect(closeBtn?.getAttribute('aria-label')).toBe('Close');
            closeBtn.click();
            expect(onClose).toHaveBeenCalledTimes(1);
        });

        it('renders Blind Mode toggle when showBlindToggle is true and calls onToggleBlindMode', () => {
            const onToggleBlindMode = jest.fn();
            render(
                <TrackerHeader
                    onMinimize={jest.fn() as any}
                    onClose={jest.fn() as any}
                    hideTagsDuringReview={true}
                    onToggleBlindMode={onToggleBlindMode as any}
                />,
                container
            );

            const blindBtn = container.querySelector('#fsrs-header-blind-toggle') as HTMLElement;
            expect(blindBtn).toBeTruthy();
            expect(blindBtn.textContent).toContain('Blind: On');
            expect(blindBtn.getAttribute('aria-pressed')).toBe('true');

            blindBtn.click();
            expect(onToggleBlindMode).toHaveBeenCalledTimes(1);
        });
    });

    describe('TrackerNavBar', () => {
        const mockCards: Card[] = [
            {
                id: 'card-1',
                problemTitle: 'Two Sum',
                problemUrl: 'https://leetcode.com/problems/two-sum',
                tags: ['Array', 'Hash Table'],
                difficulty: 'Easy',
                state: 1
            } as any,
            {
                id: 'card-2',
                problemTitle: '3Sum',
                problemUrl: 'https://leetcode.com/problems/3sum',
                tags: ['Two Pointers'],
                difficulty: 'Medium',
                state: 2
            } as any
        ];

        it('renders card tabs and handles selection and add card', () => {
            const onSelectCard = jest.fn();
            const onAddCard = jest.fn();
            render(
                <TrackerNavBar
                    cards={mockCards}
                    activeCardId="card-1"
                    onSelectCard={onSelectCard as any}
                    onAddCard={onAddCard as any}
                />,
                container
            );

            expect(container.textContent).toContain('Card 1 (Array, Hash Table)');
            expect(container.textContent).toContain('Card 2 (Two Pointers)');
            expect(container.textContent).toContain('+ Add Card');

            const buttons = container.querySelectorAll('.fsrs-card-tab-btn');
            expect(buttons.length).toBe(3); // 2 cards + 1 add card
            expect(buttons[0].querySelector('.fsrs-card-tab-label')?.textContent).toBe('Card 1 (Array, Hash Table)');
            expect(buttons[1].querySelector('.fsrs-card-tab-label')?.textContent).toBe('Card 2 (Two Pointers)');

            (buttons[1] as HTMLElement).click();
            expect(onSelectCard).toHaveBeenCalledWith('card-2');

            (buttons[2] as HTMLElement).click();
            expect(onAddCard).toHaveBeenCalledTimes(1);
        });

        it('omits tag names from text, title, and aria-label when isBlindPrompt is true and shows due dot', () => {
            const dueCards: Card[] = [
                { ...mockCards[0], due: Date.now() - 1000 },
                { ...mockCards[1], due: Date.now() + 86400000 }
            ];
            render(
                <TrackerNavBar
                    cards={dueCards}
                    activeCardId="card-1"
                    isBlindPrompt={true}
                    onSelectCard={jest.fn() as any}
                    onAddCard={jest.fn() as any}
                />,
                container
            );

            const tab1 = container.querySelector('.fsrs-card-tab-btn[data-card-id="card-1"]') as HTMLElement;
            const tab2 = container.querySelector('.fsrs-card-tab-btn[data-card-id="card-2"]') as HTMLElement;
            expect(tab1.textContent).toContain('Card 1');
            expect(tab1.textContent).not.toContain('Array');
            expect(tab1.getAttribute('title')).toBe('Card 1');
            expect(tab1.getAttribute('aria-label')).toBe('Card 1');
            expect(tab1.querySelector('.fsrs-due-dot')).toBeTruthy();

            expect(tab2.textContent).toContain('Card 2');
            expect(tab2.textContent).not.toContain('Two Pointers');
            expect(tab2.getAttribute('title')).toBe('Card 2');
            expect(tab2.getAttribute('aria-label')).toBe('Card 2');
            expect(tab2.querySelector('.fsrs-due-dot')).toBeNull();
        });
    });

    describe('TrackerRatingBar', () => {
        it('renders 4 rating buttons and invokes onRate with rating number', () => {
            const onRate = jest.fn();
            render(<TrackerRatingBar onRate={onRate as any} lastRating={3} existingId="card-123" />, container);

            const wrapper = container.querySelector('#fsrs-save-ratings');
            expect(wrapper?.getAttribute('data-existing-id')).toBe('card-123');

            const againBtn = container.querySelector('.fsrs-btn-again') as HTMLButtonElement;
            const hardBtn = container.querySelector('.fsrs-btn-hard') as HTMLButtonElement;
            const goodBtn = container.querySelector('.fsrs-btn-good') as HTMLButtonElement;
            const easyBtn = container.querySelector('.fsrs-btn-easy') as HTMLButtonElement;

            expect(againBtn).toBeTruthy();
            expect(hardBtn).toBeTruthy();
            expect(goodBtn).toBeTruthy();
            expect(easyBtn).toBeTruthy();

            againBtn.click();
            expect(onRate).toHaveBeenCalledWith(1);

            hardBtn.click();
            expect(onRate).toHaveBeenCalledWith(2);

            goodBtn.click();
            expect(onRate).toHaveBeenCalledWith(3);

            easyBtn.click();
            expect(onRate).toHaveBeenCalledWith(4);
        });
    });

    describe('TrackerCardReviewView', () => {
        const mockCard: Card = {
            id: 'card-1',
            problemTitle: 'Reverse Linked List',
            problemUrl: 'https://leetcode.com/problems/reverse-linked-list',
            approach: 'Use 3 pointers: prev, curr, next',
            tags: ['LinkedList', 'Recursion'],
            difficulty: 'Easy',
            state: 2
        } as any;

        it('renders full card details, tags, ratings, and triggers callbacks', () => {
            const onRate = jest.fn();
            const onBack = jest.fn();
            const onShowAnswer = jest.fn();

            render(
                <TrackerCardReviewView
                    card={mockCard}
                    index={1}
                    total={5}
                    activeFilter="LinkedList"
                    isAnswerShown={true}
                    onShowAnswer={onShowAnswer as any}
                    onBack={onBack as any}
                    onRate={onRate as any}
                />,
                container
            );

            expect(container.textContent).toContain('Reverse Linked List');
            expect(container.textContent).toContain('LinkedList');
            expect(container.textContent).toContain('Recursion');
            expect(container.textContent).toContain('1 of 5');
            expect(container.textContent).toContain('Use 3 pointers: prev, curr, next');

            // Rating button inside review
            const againBtn = container.querySelector('[data-rating="1"]') as HTMLButtonElement;
            againBtn.click();
            expect(onRate).toHaveBeenCalledWith(1);

            // Back button
            const backBtn = container.querySelector('#fsrs-back-btn') as HTMLElement;
            backBtn.click();
            expect(onBack).toHaveBeenCalledTimes(1);
        });
    });

    describe('TrackerApp Feedback Banner, Focus Trap & Case-Insensitive Weights', () => {
        it('GAP-014: showReviewFeedback displays #fsrs-feedback-banner with daily goal progress and hides after 15s', () => {
            jest.useFakeTimers();
            const tracker = new Tracker();
            render(<TrackerApp tracker={tracker} />, container);

            const today = new Date();
            const dateString = new Date(today.getTime() - (today.getTimezoneOffset() * 60000)).toISOString().split('T')[0];

            (chrome.storage.local.get as any).mockImplementation((_keys: any, cb: (res: any) => void) => {
                cb({ fsrsActivity: { [dateString]: 10 }, dailyGoalTarget: 10 });
            });

            tracker.showReviewFeedback();

            const banner = container.querySelector('#fsrs-feedback-banner') as HTMLElement;
            expect(banner).not.toBeNull();
            expect(banner.style.display).toBe('block');
            expect(banner.classList.contains('fsrs-feedback-visible')).toBe(true);
            expect(banner.classList.contains('fsrs-feedback-leaving')).toBe(false);
            expect(banner.textContent).toContain('Daily goal reached! (10/10)');

            jest.advanceTimersByTime(14740);
            expect(banner.style.display).toBe('block');
            expect(banner.classList.contains('fsrs-feedback-leaving')).toBe(true);

            jest.advanceTimersByTime(260);
            expect(banner.style.display).toBe('none');
            expect(banner.classList.contains('fsrs-feedback-visible')).toBe(false);
            expect(banner.classList.contains('fsrs-feedback-leaving')).toBe(false);
            jest.useRealTimers();
        });

        it('clears feedback banner timers when tracker is closed or pagehide fires', () => {
            jest.useFakeTimers();
            const tracker = new Tracker();
            render(<TrackerApp tracker={tracker} />, container);

            (chrome.storage.local.get as any).mockImplementation((_keys: any, cb: (res: any) => void) => {
                cb({ fsrsActivity: {}, dailyGoalTarget: 10 });
            });

            // Open tracker, trigger feedback, then close tracker
            const launcher = container.querySelector('#algo-fsrs-launcher') as HTMLElement;
            launcher.click();
            tracker.showReviewFeedback(2);
            expect(tracker._feedbackTimeout).not.toBeNull();
            expect(tracker._feedbackLeaveTimeout).not.toBeNull();

            const closeBtn = container.querySelector('#fsrs-close-btn') as HTMLElement;
            closeBtn.click();
            expect(tracker._feedbackTimeout).toBeNull();
            expect(tracker._feedbackLeaveTimeout).toBeNull();
            const banner = container.querySelector('#fsrs-feedback-banner') as HTMLElement;
            expect(banner.style.display).toBe('none');

            // Trigger feedback again and simulate navigating away via pagehide
            tracker.showReviewFeedback(2);
            expect(tracker._feedbackTimeout).not.toBeNull();
            expect(tracker._feedbackLeaveTimeout).not.toBeNull();

            window.dispatchEvent(new Event('pagehide'));
            expect(tracker._feedbackTimeout).toBeNull();
            expect(tracker._feedbackLeaveTimeout).toBeNull();
            jest.useRealTimers();
        });

        it('GAP-015: Tab and Shift+Tab trap focus inside #algo-fsrs-container', () => {
            const tracker = new Tracker();
            render(<TrackerApp tracker={tracker} />, container);

            const modal = container.querySelector('#algo-fsrs-container') as HTMLElement;
            const focusable = Array.from(
                modal.querySelectorAll<HTMLElement>('button, input, textarea, [tabindex]:not([tabindex="-1"])')
            ).filter(el => !el.hasAttribute('disabled') && el.style.display !== 'none');

            expect(focusable.length).toBeGreaterThan(1);
            const first = focusable[0];
            const last = focusable[focusable.length - 1];

            // Tab on last element wraps to first
            last.focus();
            const firstFocusSpy = jest.spyOn(first, 'focus');
            modal.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
            expect(firstFocusSpy).toHaveBeenCalled();

            // Shift+Tab on first element wraps to last
            first.focus();
            const lastFocusSpy = jest.spyOn(last, 'focus');
            modal.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
            expect(lastFocusSpy).toHaveBeenCalled();
        });

        it('GAP-016: handleRating matches topicWeights case-insensitively', () => {
            const tracker = new Tracker();
            const customW = Array(17).fill(0.5);
            const reviewCardSpy = jest.fn((card: Card) => card);
            (window as any).AlgoRecall = {
                state: {
                    cards: [{ id: 'c1', url: 'https://example.com', tags: ['tag-1'], approach: 'test' } as unknown as Card],
                    tagRegistry: [{ id: 'tag-1', name: 'Dynamic Programming' }],
                    topicWeights: { 'dynamic programming': customW },
                    scheduler: { reviewCard: reviewCardSpy }
                },
                Utils: { getAutoTags: () => [], getExtractedProblemTitle: () => 'Test' }
            };

            tracker.handleRating((window as any).AlgoRecall.state.cards[0], 3, 1000);
            expect(reviewCardSpy as jest.Mock).toHaveBeenCalledWith(
                expect.objectContaining({ id: 'c1' }),
                3,
                customW,
                expect.any(Number),
                1000
            );
        });
    });

    describe('M3 + Apple HIG Redesign: Disclosures, ARIA & Layout', () => {
        it('TrackerHeader omits .fsrs-status-badge even when globalDueCount > 0', () => {
            render(
                <TrackerHeader
                    globalDueCount={4}
                    onMinimize={jest.fn() as any}
                    onClose={jest.fn() as any}
                />,
                container
            );
            expect(container.querySelector('.fsrs-status-badge')).toBeNull();
            expect(container.textContent).not.toContain('4 due');
        });

        it('TrackerNavBar exposes tablist/tab ARIA semantics and focusgroup', () => {
            const cards: Card[] = [
                { id: 'c1', problemTitle: 'Two Sum', problemUrl: 'https://leetcode.com/problems/two-sum', tags: ['Array'], state: 1 } as any,
                { id: 'c2', problemTitle: '3Sum', problemUrl: 'https://leetcode.com/problems/3sum', tags: ['Two Pointers'], state: 2 } as any
            ];
            render(
                <TrackerNavBar
                    cards={cards}
                    activeCardId="c2"
                    onSelectCard={jest.fn() as any}
                    onAddCard={jest.fn() as any}
                />,
                container
            );

            const navBar = container.querySelector('#fsrs-nav-bar') as HTMLElement;
            expect(navBar.getAttribute('role')).toBe('tablist');
            expect(navBar.getAttribute('focusgroup')).toBe('tablist inline');

            const tab1 = container.querySelector('.fsrs-card-tab-btn[data-card-id="c1"]') as HTMLElement;
            const tab2 = container.querySelector('.fsrs-card-tab-btn[data-card-id="c2"]') as HTMLElement;
            expect(tab1.getAttribute('role')).toBe('tab');
            expect(tab1.getAttribute('aria-selected')).toBe('false');
            expect(tab2.getAttribute('role')).toBe('tab');
            expect(tab2.getAttribute('aria-selected')).toBe('true');
        });

        it('TrackerRatingBar applies .is-selected, .is-dimmed, .is-saved, and aria-pressed classes', () => {
            render(
                <TrackerRatingBar
                    onRate={jest.fn() as any}
                    lastRating={3}
                    savedRatingSuccess={3}
                    existingId="card-1"
                />,
                container
            );

            const goodBtn = container.querySelector('.fsrs-btn-good') as HTMLElement;
            const againBtn = container.querySelector('.fsrs-btn-again') as HTMLElement;
            expect(goodBtn.classList.contains('is-selected')).toBe(true);
            expect(goodBtn.classList.contains('is-saved')).toBe(true);
            expect(goodBtn.getAttribute('aria-pressed')).toBe('true');
            expect(goodBtn.textContent).toBe('Saved ✓');

            expect(againBtn.classList.contains('is-dimmed')).toBe(true);
            expect(againBtn.getAttribute('aria-pressed')).toBeNull();
        });

        it('TrackerCardReviewView renders progressbar ARIA and collapsed confusable/history disclosures', () => {
            const card: Card = {
                id: 'c1',
                problemTitle: 'Merge Intervals',
                problemUrl: 'https://leetcode.com/problems/merge-intervals',
                approach: 'Sort by start time',
                tags: ['Intervals'],
                reps: 3,
                lapses: 1,
                confusableCardIds: ['c2'],
                historyLog: [
                    { rating: 1, review: new Date('2026-01-01T10:00:00Z').getTime() },
                    { rating: 4, review: new Date('2026-03-15T10:00:00Z').getTime() },
                    { rating: 3, review: new Date('2026-02-10T10:00:00Z').getTime() }
                ],
                state: 2
            } as any;
            const counterpart: Card = {
                id: 'c2',
                problemTitle: 'Insert Interval',
                mentalModel: 'Three-phase sweep'
            } as any;

            render(
                <TrackerCardReviewView
                    card={card}
                    allCards={[card, counterpart]}
                    index={2}
                    total={5}
                    isAnswerShown={true}
                    onShowAnswer={jest.fn() as any}
                    onBack={jest.fn() as any}
                    onRate={jest.fn() as any}
                />,
                container
            );

            const progressBar = container.querySelector('.fsrs-progress-bar') as HTMLElement;
            expect(progressBar.getAttribute('role')).toBe('progressbar');
            expect(progressBar.getAttribute('aria-valuenow')).toBe('2');
            expect(progressBar.getAttribute('aria-valuemin')).toBe('0');
            expect(progressBar.getAttribute('aria-valuemax')).toBe('5');

            const historyItems = Array.from(container.querySelectorAll('.fsrs-history-item')).map(el => el.textContent || '');
            expect(historyItems).toHaveLength(3);
            expect(historyItems[0]).toContain(`${new Date('2026-03-15T10:00:00Z').toLocaleDateString()} · Rating 4`);
            expect(historyItems[1]).toContain(`${new Date('2026-02-10T10:00:00Z').toLocaleDateString()} · Rating 3`);
            expect(historyItems[2]).toContain(`${new Date('2026-01-01T10:00:00Z').toLocaleDateString()} · Rating 1`);

            const confusableDetails = container.querySelector('.fsrs-confusable-disclosure') as HTMLElement;
            const historyDetails = container.querySelector('.fsrs-history-disclosure') as HTMLElement;
            expect(confusableDetails).toBeTruthy();
            expect(confusableDetails.classList.contains('is-open')).toBe(false);
            expect(confusableDetails.querySelector('.fsrs-disclosure-summary')?.getAttribute('aria-expanded')).toBe('false');
            expect(confusableDetails.textContent).toContain('Insert Interval');

            expect(historyDetails).toBeTruthy();
            expect(historyDetails.classList.contains('is-open')).toBe(false);
            expect(historyDetails.querySelector('.fsrs-disclosure-summary')?.getAttribute('aria-expanded')).toBe('false');
            expect(historyDetails.textContent).toContain('3 reps · 1 lapses');
        });

        it('TrackerCardReviewView formats ReviewLog.date in local time and falls back to Unknown date for missing timestamps', () => {
            const tsOld = new Date(2025, 10, 5, 22, 30, 0).getTime();
            const tsNew = new Date(2026, 0, 12, 8, 15, 0).getTime();
            const card: Card = {
                id: 'c-dates',
                problemTitle: 'Two Sum',
                problemUrl: 'https://leetcode.com/problems/two-sum',
                approach: 'Hash map',
                tags: ['Array'],
                reps: 2,
                lapses: 1,
                historyLog: [
                    { rating: 0, date: tsOld },
                    { rating: 1, date: tsNew, lapseReason: 'Off-by-one' },
                    { rating: 3 } as any
                ],
                state: 2
            } as any;

            render(
                <TrackerCardReviewView
                    card={card}
                    allCards={[card]}
                    index={0}
                    total={1}
                    isAnswerShown={true}
                    onShowAnswer={jest.fn() as any}
                    onBack={jest.fn() as any}
                    onRate={jest.fn() as any}
                />,
                container
            );

            const historyItems = Array.from(container.querySelectorAll('.fsrs-history-item')).map(el => el.textContent || '');
            expect(historyItems).toHaveLength(3);
            expect(historyItems[0]).toBe(`${new Date(tsNew).toLocaleDateString()} · Rating 1 · Off-by-one`);
            expect(historyItems[1]).toBe(`${new Date(tsOld).toLocaleDateString()} · Rating 0`);
            expect(historyItems[2]).toBe('Unknown date · Rating 3');
        });

        it('TrackerApp omits #fsrs-card-type-select, provides 1-click Basic/Cloze segmented control, and marks Cognitive Cues & Complexity (Optional)', () => {
            const tracker = new Tracker();
            render(<TrackerApp tracker={tracker} />, container);

            expect(container.querySelector('#fsrs-card-type-select')).toBeNull();
            expect(container.querySelector('details.fsrs-card-type-disclosure')).toBeNull();

            const cuesDetails = container.querySelector('.fsrs-cues-disclosure') as HTMLElement;
            expect(cuesDetails).toBeTruthy();
            expect(cuesDetails.classList.contains('is-open')).toBe(false);
            const cuesSummary = cuesDetails.querySelector('.fsrs-disclosure-summary') as HTMLButtonElement;
            expect(cuesSummary?.getAttribute('aria-expanded')).toBe('false');
            expect(cuesSummary?.textContent).toContain('(Optional)');
            expect(cuesDetails.querySelector('#fsrs-trigger-cue-input')).toBeTruthy();
            expect(cuesDetails.querySelector('#fsrs-mental-model-input')).toBeTruthy();
            expect(cuesDetails.querySelector('#fsrs-plain-summary-input')).toBeTruthy();
            expect(cuesDetails.querySelector('#fsrs-time-complexity-input')).toBeTruthy();
            expect(cuesDetails.querySelector('#fsrs-space-complexity-input')).toBeTruthy();

            // Select Cloze directly in 1 click via compact segmented control on the right of Your Approach
            const allSegmented = container.querySelectorAll('.fsrs-type-segmented');
            expect(allSegmented.length).toBe(1);
            const segmented = allSegmented[0] as HTMLElement;
            const approachHeaderTop = container.querySelector('.fsrs-approach-header-top') as HTMLElement;
            expect(approachHeaderTop.contains(segmented)).toBe(true);
            const approachLabel = approachHeaderTop.querySelector('label[for="fsrs-approach"]') as HTMLElement;
            expect(Boolean(approachLabel.compareDocumentPosition(segmented) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
            const clozeBtn = segmented.querySelector('.fsrs-type-segment[data-card-type="cloze"]') as HTMLButtonElement;
            expect(clozeBtn).toBeTruthy();
            clozeBtn.click();
            expect(tracker.currentCardType).toBe('cloze');
            expect(clozeBtn.getAttribute('aria-checked')).toBe('true');
            expect(container.querySelector('.fsrs-approach-wrapper .fsrs-card-type-hint')).toBeNull();
            const approachTextarea = container.querySelector('#fsrs-approach') as HTMLTextAreaElement;
            expect(approachTextarea.placeholder).toBe('Cloze: Wrap key phrases in {{c1::text}} to mask them during review.');

            // Opening Cognitive Cues & Complexity keeps Your Approach visible (no pop/crush) and keeps FSRS rating buttons visible while typing
            cuesSummary.click();
            expect(cuesDetails.classList.contains('is-open')).toBe(true);
            expect(cuesSummary.getAttribute('aria-expanded')).toBe('true');
            expect((container.querySelector('.fsrs-approach-header') as HTMLElement).style.display).not.toBe('none');
            expect((container.querySelector('.fsrs-approach-wrapper') as HTMLElement).style.display).not.toBe('none');

            const triggerInput = container.querySelector('#fsrs-trigger-cue-input') as HTMLInputElement;
            triggerInput.value = 'Sorted array';
            triggerInput.dispatchEvent(new Event('input', { bubbles: true }));
            expect(cuesDetails.classList.contains('is-open')).toBe(true);
            const ratingSection = container.querySelector('.fsrs-rating-section') as HTMLElement;
            expect(ratingSection).toBeTruthy();
            expect(ratingSection.style.display).not.toBe('none');
            expect(container.querySelector('#fsrs-save-ratings')).toBeTruthy();

            // Deleting text in cognitive cue inputs keeps them empty and isActivelyEditingDraft() guards focused cue inputs
            const plainSummaryInput = container.querySelector('#fsrs-plain-summary-input') as HTMLInputElement;
            plainSummaryInput.value = 'Two pointers';
            plainSummaryInput.dispatchEvent(new Event('input', { bubbles: true }));
            expect(tracker.currentPlainSummary).toBe('Two pointers');
            plainSummaryInput.focus();
            plainSummaryInput.value = '';
            plainSummaryInput.dispatchEvent(new Event('input', { bubbles: true }));
            expect(tracker.currentPlainSummary).toBe('');
            expect(tracker.isActivelyEditingDraft()).toBe(true);
        });

        it('pins review, reveal, and author/edit footers outside scrollable #fsrs-review-ui and #fsrs-body', () => {
            const card = {
                id: 'pinned-1',
                problemTitle: 'Pinned Footer Problem',
                approach: 'Long approach',
                tags: [],
                due: Date.now(),
                reps: 0,
                lapses: 0,
                state: 0,
                stability: 1,
                difficulty: 5,
                historyLog: []
            } as any;

            // 1. Recall view (pre-reveal): .fsrs-reveal-actions is inside .fsrs-pinned-footer, outside #fsrs-review-ui
            render(
                <TrackerCardReviewView
                    card={card}
                    index={0}
                    total={1}
                    isAnswerShown={false}
                />,
                container
            );
            const reviewUiPre = container.querySelector('#fsrs-review-ui');
            const pinnedPre = container.querySelector('.fsrs-pinned-footer');
            expect(reviewUiPre).not.toBeNull();
            expect(pinnedPre).not.toBeNull();
            expect(reviewUiPre?.querySelector('.fsrs-reveal-actions')).toBeNull();
            expect(pinnedPre?.querySelector('.fsrs-reveal-actions')).not.toBeNull();

            // 2. Recall view (revealed): .fsrs-review-footer is inside .fsrs-pinned-footer, outside #fsrs-review-ui
            render(
                <TrackerCardReviewView
                    card={card}
                    index={0}
                    total={1}
                    isAnswerShown={true}
                />,
                container
            );
            const reviewUiPost = container.querySelector('#fsrs-review-ui');
            const pinnedPost = container.querySelector('.fsrs-pinned-footer');
            expect(reviewUiPost?.querySelector('.fsrs-review-footer')).toBeNull();
            expect(pinnedPost?.querySelector('.fsrs-review-footer')).not.toBeNull();

            // 3. Author view (TrackerApp): .fsrs-rating-section is inside .fsrs-pinned-footer, outside #fsrs-body
            const tracker = new Tracker();
            render(<TrackerApp tracker={tracker} />, container);
            const bodyEl = container.querySelector('#fsrs-body');
            const pinnedAuthor = container.querySelector('.fsrs-pinned-footer');
            expect(bodyEl).not.toBeNull();
            expect(pinnedAuthor).not.toBeNull();
            expect(bodyEl?.querySelector('.fsrs-rating-section')).toBeNull();
            expect(pinnedAuthor?.querySelector('.fsrs-rating-section')).not.toBeNull();
        });
    });
});
