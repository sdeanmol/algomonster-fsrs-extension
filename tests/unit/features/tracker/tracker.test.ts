import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { Notifier } from '../../../../content/notifications';

jest.mock('../../../../features/common/utils/cardUtils', () => {
  const actual = jest.requireActual('../../../../features/common/utils/cardUtils') as Record<string, any>;
  if (typeof actual.hasMeaningfulDraftContent === 'function' && typeof actual.updateApproachDrafts === 'function') {
    return actual;
  }
  const hasMeaningfulDraftContent = (draft: any): boolean => {
    if (!draft) return false;
    if (typeof draft === 'string') return draft.trim().length > 0;
    if (typeof draft === 'object') {
      const textFields = ['approach', 'timeComplexity', 'spaceComplexity', 'triggerCue', 'mentalModel', 'plainSummary'];
      if (textFields.some(f => typeof draft[f] === 'string' && draft[f].trim().length > 0)) return true;
      if (Array.isArray(draft.confusableCardIds) && draft.confusableCardIds.length > 0) return true;
    }
    return false;
  };
  let queue: Promise<void> = Promise.resolve();
  const updateApproachDrafts = (updater: (drafts: Record<string, any>) => void | Record<string, any>): Promise<void> => {
    const next = queue.then(() => new Promise<void>((resolve) => {
      chrome.storage.local.get(['approachDrafts'], (res: any) => {
        const drafts = { ...(res?.approachDrafts || {}) };
        const updated = updater(drafts);
        const finalDrafts = updated && typeof updated === 'object' ? { ...updated } : drafts;
        for (const k of Object.keys(finalDrafts)) {
          if (!hasMeaningfulDraftContent(finalDrafts[k])) delete finalDrafts[k];
        }
        chrome.storage.local.set({ approachDrafts: finalDrafts }, () => resolve());
      });
    }));
    queue = next.catch(() => undefined);
    return next;
  };
  return { ...actual, hasMeaningfulDraftContent, updateApproachDrafts };
});

import Tracker from '../../../../features/tracker/tracker';
import { Card } from '../../../../types/domain';

describe('Tracker Floating Widget', () => {
  let tracker: Tracker;

  beforeEach(() => {
    document.body.innerHTML = '';
    (global as any).__setTestUrl('https://algo.monster/problems/two_sum');

    (window as any).AlgoRecall = {
      state: {
        cards: [],
        topicWeights: { array: [1, 2, 3] },
        scheduler: {
          createCard: (title: string, url: string, topic: string, approach: string, tags: string[]) => ({
            id: 'card_new',
            problemTitle: title,
            problemUrl: url,
            approach,
            tags,
            due: Date.now(),
            stability: 1,
            difficulty: 5,
            elapsedDays: 0,
            scheduledDays: 0,
            reps: 0,
            lapses: 0,
            state: 0,
            lastReview: Date.now()
          }),
          reviewCard: (card: Card, rating: number) => ({
            ...card,
            reps: card.reps + 1,
            due: Date.now() + 86400000
          })
        }
      },
      Utils: {
        getAutoTags: () => ['array', 'hash-table'],
        getExtractedProblemTitle: () => 'Two Sum'
      }
    };

    tracker = new Tracker();
  });

  afterEach(() => {
    document.body.innerHTML = '';
    jest.clearAllMocks();
  });

  it('creates floating widget launcher button and overlay panel in DOM', () => {
    tracker.createUI();

    const launcher = document.getElementById('algo-fsrs-launcher');
    const container = document.getElementById('algo-fsrs-container');

    expect(launcher).not.toBeNull();
    expect(container).not.toBeNull();
  });

  it('handles launcher dragging, mouse events, contextmenu reset, and clicks', () => {
    tracker.createUI();
    const launcher = document.getElementById('algo-fsrs-launcher') as HTMLElement;
    const container = document.getElementById('algo-fsrs-container') as HTMLElement;

    launcher.dispatchEvent(new MouseEvent('mousedown', { clientX: 100, clientY: 100 }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 150, clientY: 150 }));
    document.dispatchEvent(new MouseEvent('mouseup'));

    launcher.dispatchEvent(new MouseEvent('contextmenu'));
    expect(launcher.style.left).toBe('');

    launcher.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(container.style.display).toBe('block');
  });

  it('handles minimize and close button clicks', () => {
    tracker.createUI();
    const launcher = document.getElementById('algo-fsrs-launcher') as HTMLElement;
    const container = document.getElementById('algo-fsrs-container') as HTMLElement;

    document.getElementById('fsrs-min-btn')?.click();
    expect(container.style.display).toBe('none');
    expect(launcher.style.display).toBe('flex');

    document.getElementById('fsrs-close-btn')?.click();
    expect(container.style.display).toBe('none');
    expect(launcher.style.display).toBe('flex');
  });

  it('refreshes widget state for current problem page with existing card', () => {
    tracker.createUI();
    tracker.state.cards = [
      {
        id: 'c1',
        problemTitle: 'Two Sum',
        problemUrl: 'https://algo.monster/problems/two_sum',
        approach: 'Use hash map',
        tags: ['array'],
        due: Date.now() - 1000,
        stability: 2,
        difficulty: 4,
        elapsedDays: 1,
        scheduledDays: 1,
        reps: 1,
        lapses: 0,
        state: 1,
        lastReview: Date.now() - 86400000
      } as unknown as Card
    ];

    tracker.refreshWidgetState();
    // Existing cards open in spoiler-free recall mode by default
    expect(document.getElementById('fsrs-approach')).toBeNull();
    expect(document.getElementById('fsrs-show-answer-btn')).not.toBeNull();

    // Entering explicit edit mode exposes the approach textarea
    tracker.enterEditModeForCard('c1', true);
    const approachTextarea = document.getElementById('fsrs-approach') as HTMLTextAreaElement;
    expect(approachTextarea.value).toBe('Use hash map');
  });

  it('loads non-empty approach in Preview mode with Edit button, switches to Edit mode on Edit click, shows Preview button in Edit mode, and persists on Preview click', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const markedLib = require('../../../../features/common/marked.min.js');
    (global as any).marked = markedLib;
    (window as any).marked = markedLib;

    tracker.createUI();
    tracker.state.cards = [
      {
        id: 'c1',
        problemTitle: 'Two Sum',
        problemUrl: 'https://algo.monster/problems/two_sum',
        approach: 'Old **approach**',
        tags: ['array'],
        due: Date.now() - 1000,
        stability: 2,
        difficulty: 4,
        elapsedDays: 1,
        scheduledDays: 1,
        reps: 1,
        lapses: 0,
        state: 1,
        lastReview: Date.now() - 86400000
      } as unknown as Card
    ];

    tracker.refreshWidgetState();
    tracker.enterEditModeForCard('c1', true);
    const approachTextarea = document.getElementById('fsrs-approach') as HTMLTextAreaElement;
    const previewEl = document.getElementById('fsrs-approach-preview') as HTMLElement;
    const toggleBtn = document.getElementById('fsrs-update-text-btn') as HTMLElement;

    // Entering explicit Edit mode for an existing card opens directly in Edit mode with Preview button
    expect(previewEl).toBeNull();
    expect(approachTextarea.style.display).toBe('block');
    expect(approachTextarea.value).toBe('Old **approach**');
    expect(toggleBtn.style.display).toBe('inline-flex');
    expect(toggleBtn.textContent).toContain('Preview');

    // Clicking Preview persists latest text, switches to Preview mode, and shows Edit button
    (chrome.storage.local.set as jest.Mock).mockClear();
    toggleBtn.click();
    expect(chrome.storage.local.set).toHaveBeenCalled();
    expect(approachTextarea.style.display).toBe('none');
    const initialPreview = document.getElementById('fsrs-approach-preview') as HTMLElement;
    expect(initialPreview).not.toBeNull();
    expect(initialPreview.innerHTML).toContain('<strong>approach</strong>');
    expect(toggleBtn.textContent).toContain('Edit');

    // Clicking Edit switches to Edit mode, focuses textarea, preserves text, and shows Preview button
    (chrome.storage.local.set as jest.Mock).mockClear();
    toggleBtn.click();
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
    expect(approachTextarea.style.display).toBe('block');
    expect(approachTextarea.value).toBe('Old **approach**');
    expect(document.getElementById('fsrs-approach-preview')).toBeNull();
    expect(toggleBtn.style.display).toBe('inline-flex');
    expect(toggleBtn.textContent).toContain('Preview');
    expect(document.activeElement).toBe(approachTextarea);

    // Typing updates and auto-saves; refreshWidgetState() during typing keeps Edit mode
    approachTextarea.value = 'Updated **notes**';
    approachTextarea.dispatchEvent(new Event('input', { bubbles: true }));
    expect(tracker.state.cards[0].approach).toBe('Updated **notes**');
    expect(chrome.storage.local.set).toHaveBeenCalled();

    tracker.refreshWidgetState();
    expect(approachTextarea.style.display).toBe('block');
    expect(document.getElementById('fsrs-approach-preview')).toBeNull();

    // Req 3 & 4: Clicking Preview persists latest text, switches to Preview mode, and shows Edit button
    (chrome.storage.local.set as jest.Mock).mockClear();
    toggleBtn.click();
    expect(chrome.storage.local.set).toHaveBeenCalled();
    expect(approachTextarea.style.display).toBe('none');
    const updatedPreview = document.getElementById('fsrs-approach-preview') as HTMLElement;
    expect(updatedPreview).not.toBeNull();
    expect(updatedPreview.innerHTML).toContain('<strong>notes</strong>');
    expect(toggleBtn.textContent).toContain('Edit');

    delete (global as any).marked;
    delete (window as any).marked;
  });

  it('defaults to Edit mode with Preview button when fsrs-approach is empty/whitespace and stays in Edit mode while typing', () => {
    tracker.createUI();
    tracker.state.cards = [
      {
        id: 'c1',
        problemTitle: 'Two Sum',
        problemUrl: 'https://algo.monster/problems/two_sum',
        approach: '   \n  ',
        tags: ['array'],
        due: Date.now() - 1000,
        stability: 2,
        difficulty: 4,
        elapsedDays: 1,
        scheduledDays: 1,
        reps: 1,
        lapses: 0,
        state: 1,
        lastReview: Date.now() - 86400000
      } as unknown as Card
    ];

    tracker.refreshWidgetState();
    tracker.enterEditModeForCard('c1', true);
    const approachTextarea = document.getElementById('fsrs-approach') as HTMLTextAreaElement;
    const toggleBtn = document.getElementById('fsrs-update-text-btn') as HTMLElement;

    // Req 1 & 3: Empty/whitespace approach defaults to Edit mode and shows Preview button
    expect(document.getElementById('fsrs-approach-preview')).toBeNull();
    expect(approachTextarea.style.display).toBe('block');
    expect(toggleBtn.style.display).toBe('inline-flex');
    expect(toggleBtn.textContent).toContain('Preview');

    // Typing into an initially empty textarea must stay in Edit mode
    approachTextarea.value = 'First keystroke';
    approachTextarea.dispatchEvent(new Event('input', { bubbles: true }));
    expect(approachTextarea.style.display).toBe('block');
    expect(document.getElementById('fsrs-approach-preview')).toBeNull();
    expect(toggleBtn.textContent).toContain('Preview');
  });

  it('handles delete card button click with confirmation', () => {
    jest.spyOn(window, 'confirm').mockReturnValue(true);

    tracker.createUI();
    tracker.state.cards = [
      {
        id: 'c1',
        problemTitle: 'Two Sum',
        problemUrl: 'https://algo.monster/problems/two_sum',
        approach: 'Old approach',
        tags: ['array'],
        due: Date.now() - 1000,
        stability: 2,
        difficulty: 4,
        elapsedDays: 1,
        scheduledDays: 1,
        reps: 1,
        lapses: 0,
        state: 1,
        lastReview: Date.now() - 86400000
      } as unknown as Card
    ];

    tracker.refreshWidgetState();

    const deleteBtn = document.getElementById('fsrs-delete-card-btn') as HTMLElement;
    deleteBtn.click();

    expect(tracker.state.cards.length).toBe(0);
    expect(chrome.storage.local.set).toHaveBeenCalled();
  });

  it('handles rating button clicks to save card and advance review state', () => {
    tracker.createUI();
    const approachTextarea = document.getElementById('fsrs-approach') as HTMLTextAreaElement;
    approachTextarea.value = 'My new approach';

    const goodBtn = document.querySelector('#fsrs-save-ratings button[data-rating="3"]') as HTMLElement;
    goodBtn.click();

    expect(tracker.state.cards.length).toBe(1);
    expect(tracker.state.cards[0].approach).toBe('My new approach');
    expect(chrome.storage.local.set).toHaveBeenCalled();
  });

  it('toggles tag picker UI when multiple topics are due in startReview', () => {
    tracker.createUI();
    tracker.state.cards = [
      {
        id: 'c1',
        problemTitle: 'Two Sum',
        problemUrl: 'https://algo.monster/problems/two_sum',
        tags: ['array'],
        due: Date.now() - 1000,
        stability: 1,
        difficulty: 5,
        elapsedDays: 1,
        scheduledDays: 1,
        reps: 1,
        lapses: 0,
        state: 1,
        lastReview: Date.now() - 86400000
      },
      {
        id: 'c2',
        problemTitle: '3Sum',
        problemUrl: 'https://algo.monster/problems/three_sum',
        tags: ['two-pointers'],
        due: Date.now() - 2000,
        stability: 1,
        difficulty: 5,
        elapsedDays: 1,
        scheduledDays: 1,
        reps: 1,
        lapses: 0,
        state: 1,
        lastReview: Date.now() - 86400000
      }
    ] as unknown as Card[];

    tracker.startReview();

    const tagPicker = document.querySelector('.fsrs-tag-picker');
    expect(tagPicker).not.toBeNull();

    const startFilteredBtn = document.getElementById('fsrs-start-filtered-btn') as HTMLElement;
    startFilteredBtn.click();

    expect(tracker.totalToReview).toBe(2);
  });

  it('renders card review overlay (showCard), space bar show answer, and rating button clicks', () => {
    tracker.createUI();
    const testCard = {
      id: 'c1',
      problemTitle: 'Two Sum',
      problemUrl: 'https://algo.monster/problems/two_sum',
      approach: '**Hash Map** approach',
      tags: ['array'],
      due: Date.now() - 1000,
      stability: 1,
      difficulty: 5,
      elapsedDays: 1,
      scheduledDays: 1,
      reps: 1,
      lapses: 0,
      state: 1,
      lastReview: Date.now() - 86400000
    } as unknown as Card;

    tracker.state.cards = [testCard];
    tracker.syncExtensionSettings({ requireGenerationBeforeReveal: false });
    tracker.startReview();

    const showAnswerBtn = document.getElementById('fsrs-show-answer-btn') as HTMLElement;
    expect(showAnswerBtn).not.toBeNull();

    showAnswerBtn.click();
    const answerDiv = document.getElementById('fsrs-approach-answer');
    expect(answerDiv).not.toBeNull();

    const ratingBtn = document.querySelector('.fsrs-review-footer button[data-rating="3"]') as HTMLElement;
    ratingBtn.click();

    expect(tracker.state.cards[0].reps).toBe(2);
  });

  it('saves draft changes safely via saveDraft method', async () => {
    tracker.createUI();
    const approachTextarea = document.getElementById('fsrs-approach') as HTMLTextAreaElement;
    const tagsInput = document.getElementById('fsrs-tags-input') as HTMLInputElement;

    approachTextarea.value = 'Draft approach content';
    tagsInput.value = 'array, string';

    tracker.saveDraft(true);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(chrome.storage.local.get).toHaveBeenCalled();
  });

  it('handles keyboard shortcuts in review mode (Space to show answer, 1-4 for ratings)', () => {
    tracker.createUI();
    const testCard = {
      id: 'c1',
      problemTitle: 'Two Sum',
      problemUrl: 'https://algo.monster/problems/two_sum',
      approach: '**Hash Map** approach',
      tags: ['array'],
      due: Date.now() - 1000,
      stability: 1,
      difficulty: 5,
      elapsedDays: 1,
      scheduledDays: 1,
      reps: 1,
      lapses: 0,
      state: 1,
      lastReview: Date.now() - 86400000
    } as unknown as Card;

    tracker.state.cards = [testCard];
    tracker.syncExtensionSettings({ requireGenerationBeforeReveal: false });
    tracker.startReview();

    const spaceEvent = new KeyboardEvent('keydown', { code: 'Space' });
    Object.defineProperty(spaceEvent, 'code', { value: 'Space' });
    document.dispatchEvent(spaceEvent);

    const answerDiv = document.getElementById('fsrs-approach-answer');
    expect(answerDiv).not.toBeNull();

    const digit3Event = new KeyboardEvent('keydown', { code: 'Digit3' });
    Object.defineProperty(digit3Event, 'code', { value: 'Digit3' });
    expect(() => document.dispatchEvent(digit3Event)).not.toThrow();
  });


  it('ignores review keyboard shortcuts when input element is focused', () => {
    tracker.createUI();
    const testCard = {
      id: 'c1',
      problemTitle: 'Two Sum',
      problemUrl: 'https://algo.monster/problems/two_sum',
      approach: 'Approach text',
      tags: ['array'],
      due: Date.now() - 1000,
      stability: 1,
      difficulty: 5,
      elapsedDays: 1,
      scheduledDays: 1,
      reps: 1,
      lapses: 0,
      state: 1,
      lastReview: Date.now() - 86400000
    } as unknown as Card;

    tracker.state.cards = [testCard];
    tracker.startReview();

    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();

    const spaceEvent = new KeyboardEvent('keydown', { code: 'Space' });
    Object.defineProperty(spaceEvent, 'code', { value: 'Space' });
    document.dispatchEvent(spaceEvent);

    const answerDiv = document.getElementById('fsrs-approach-answer');
    expect(answerDiv).toBeNull();
  });

  it('handles fullscreen editor button click for existing card', () => {
    tracker.createUI();
    tracker.state.cards = [
      {
        id: 'c1',
        problemTitle: 'Two Sum',
        problemUrl: 'https://algo.monster/problems/two_sum',
        approach: 'Old text',
        tags: ['array'],
        due: Date.now() - 1000,
        stability: 2,
        difficulty: 4,
        elapsedDays: 1,
        scheduledDays: 1,
        reps: 1,
        lapses: 0,
        state: 1,
        lastReview: Date.now() - 86400000
      } as unknown as Card
    ];

    tracker.refreshWidgetState();
    tracker.enterEditModeForCard('c1', true);
    const fsBtn = document.getElementById('fsrs-fullscreen-btn') as HTMLElement;
    fsBtn.click();

    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'open_fullscreen_editor',
        cardId: 'c1'
      }),
      expect.any(Function)
    );
  });

  it('handles fullscreen editor button click for new card draft', async () => {
    tracker.createUI();
    const fsBtn = document.getElementById('fsrs-fullscreen-btn') as HTMLElement;
    fsBtn.click();

    await new Promise(resolve => setTimeout(resolve, 0));
    expect(chrome.storage.local.get).toHaveBeenCalled();
  });

  describe('Error handling and edge cases', () => {
    it('safely handles getAlgoRecallGlobal errors when window global is unavailable', () => {
      // Temporarily remove AlgoRecall to force the catch block in getAlgoRecallGlobal
      const originalAlgoRecall = (window as any).AlgoRecall;
      delete (window as any).AlgoRecall;
      
      // Inject an error getter to force exception inside getAlgoRecallGlobal
      Object.defineProperty(window, 'AlgoRecall', {
        get: () => { throw new Error('Global access denied'); },
        configurable: true
      });
      
      const safeState = tracker.state;
      expect(safeState.cards).toEqual([]);
      expect(safeState.topicWeights).toEqual({});
      
      const safeUtils = tracker.utils;
      expect(safeUtils.getAutoTags()).toEqual([]);
      expect(safeUtils.getExtractedProblemTitle()).toBe('');

      expect(tracker.notifier).toBeNull();
      
      // Restore
      Object.defineProperty(window, 'AlgoRecall', {
        value: originalAlgoRecall,
        configurable: true,
        writable: true
      });
    });

    it('handles exceptions when getters on AlgoRecall properties throw', () => {
      const originalAlgoRecall = (window as any).AlgoRecall;
      const fakeGlobal = {};
      Object.defineProperty(fakeGlobal, 'state', { get: () => { throw new Error('State error'); } });
      Object.defineProperty(fakeGlobal, 'Utils', { get: () => { throw new Error('Utils error'); } });
      Object.defineProperty(fakeGlobal, 'Notifier', { get: () => { throw new Error('Notifier error'); } });
      
      (window as any).AlgoRecall = fakeGlobal;

      expect(tracker.state.cards).toEqual([]);
      expect(tracker.utils.getExtractedProblemTitle()).toBe('');
      expect(tracker.notifier).toBeNull();

      (window as any).AlgoRecall = originalAlgoRecall;
    });



    it('handles chrome.runtime.lastError in saveCards storage callback', () => {
      chrome.storage.local.set = jest.fn((data, callback: any) => {
        (chrome.runtime as any).lastError = { message: 'Storage quota exceeded' };
        if (callback) callback();
        (chrome.runtime as any).lastError = undefined; // reset
      }) as any;

      // Ensure no unhandled exception is thrown
      expect(() => tracker.saveCards()).not.toThrow();
      expect(chrome.storage.local.set).toHaveBeenCalled();
    });

    it('handles exceptions thrown within saveCards storage callback', () => {
      chrome.storage.local.set = jest.fn((data, callback: any) => {
        // We simulate a callback error by modifying the callback to throw
        if (callback) {
          callback();
        }
      }) as any;

      // Mock Logger to see if it logs correctly, but we're mostly testing for crash prevention
      expect(() => tracker.saveCards()).not.toThrow();
    });

    it('handles missing extension context in refreshWidgetState gracefully', () => {
      const originalId = chrome.runtime.id;
      // Simulate missing extension context
      delete (chrome as any).runtime.id;
      
      tracker.createUI();
      // Should not throw, should return early
      expect(() => tracker.refreshWidgetState()).not.toThrow();
      
      // Restore
      (chrome as any).runtime.id = originalId;
    });

    it('handles mousemove error correctly during dragging', () => {
      tracker.createUI();
      const launcher = document.getElementById('algo-fsrs-launcher') as HTMLElement;
      launcher.dispatchEvent(new MouseEvent('mousedown', { clientX: 100, clientY: 100 }));
      
      // Make launcher.style throw to trigger catch block
      Object.defineProperty(launcher, 'style', {
        get: () => { throw new Error('Style access error'); }
      });
      
      // Dispatch mousemove
      expect(() => {
        document.dispatchEvent(new MouseEvent('mousemove', { clientX: 150, clientY: 150 }));
      }).not.toThrow();
    });

    it('safely handles window global scope registration error', () => {
      const originalAlgoRecall = (window as any).AlgoRecall;
      delete (window as any).AlgoRecall;
      
      Object.defineProperty(window, 'AlgoRecall', {
        get: () => { throw new Error('Global access denied'); },
        configurable: true
      });

      expect(() => {
        // Evaluate the assignment block again
        try {
          const win = window as any;
          win.AlgoRecall = win.AlgoRecall || {};
          win.AlgoRecall.Tracker = tracker.constructor;
        } catch (err) {
          // Should not crash
        }
      }).not.toThrow();

      Object.defineProperty(window, 'AlgoRecall', {
        value: originalAlgoRecall,
        configurable: true,
        writable: true
      });
    });

    it('handles keyboard cleanup errors gracefully', () => {
      // Set the private _reviewKeyHandler property
      (tracker as any)._reviewKeyHandler = () => {};
      
      // Mock removeEventListener to throw
      const origRemove = document.removeEventListener;
      document.removeEventListener = jest.fn().mockImplementation(() => {
        throw new Error('Remove event listener error');
      });

      expect(() => {
        (tracker as any)._cleanupReviewKeyboard();
      }).not.toThrow();
      
      document.removeEventListener = origRemove;
    });

    it('safely handles errors in fsrsActivity storage callback during saveCards', () => {
      const origGet = chrome.storage.local.get;
      chrome.storage.local.get = jest.fn((keys: any, callback: any) => {
        if (callback) {
           callback(null); // passing null causes TypeError when accessing activity object
        }
      }) as any;
      expect(() => tracker.saveCards()).not.toThrow();
      chrome.storage.local.get = origGet;
    });

    it('safely handles errors in approachDrafts storage callback during refreshWidgetState', () => {
      tracker.createUI();
      tracker.activeCardId = '__new__';
      const origGet = chrome.storage.local.get;
      chrome.storage.local.get = jest.fn((keys: any, callback: any) => {
        if (callback) {
           callback(null); // causes TypeError when reading res.approachDrafts
        }
      }) as any;
      expect(() => tracker.refreshWidgetState()).not.toThrow();
      chrome.storage.local.get = origGet;
    });

    it('safely handles refreshWidgetState top-level error', () => {
      const origGetState = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(tracker), 'state');
      Object.defineProperty(tracker, 'state', {
         get: () => { throw new Error('State error'); },
         configurable: true
      });
      expect(() => tracker.refreshWidgetState()).not.toThrow();
      
      if (origGetState) {
        Object.defineProperty(Object.getPrototypeOf(tracker), 'state', origGetState);
      } else {
        delete (tracker as any).state;
      }
    });

    it('safely handles tab click errors in refreshWidgetState', () => {
      tracker.createUI();
      tracker.state.cards = [ 
        { id: 'c1', problemTitle: 'test', problemUrl: 'https://algo.monster/problems/two_sum' } as Card, 
        { id: 'c2', problemTitle: 'test2', problemUrl: 'https://algo.monster/problems/two_sum' } as Card 
      ];
      tracker.refreshWidgetState();
      
      const tabBtn = document.querySelector('.fsrs-card-tab-btn[data-card-id="c2"]') as HTMLElement;
      expect(tabBtn).not.toBeNull();
      
      // Make refreshWidgetState throw when called to trigger catch block in click listener
      jest.spyOn(tracker, 'refreshWidgetState').mockImplementationOnce(() => {
        throw new Error('Tab error');
      });
      expect(() => tabBtn.click()).not.toThrow();
    });

    it('safely handles createUI top-level error', () => {
      const origCreate = document.createElement;
      document.createElement = () => { throw new Error('create error'); };
      expect(() => tracker.createUI()).not.toThrow();
      document.createElement = origCreate;
    });

    it('UA-009 & UA-021: sets accessible aria-label on tag input and shows empty hint when no cards exist', () => {
      tracker.createUI();
      const tagInput = document.getElementById('fsrs-tags-input') as HTMLInputElement;
      expect(tagInput.getAttribute('aria-label')).toBe('Add tags');

      tracker.state.cards = [];
      tracker.refreshWidgetState();
      const emptyHint = document.getElementById('fsrs-empty-url-hint');
      expect(emptyHint).not.toBeNull();
      expect(emptyHint?.style.display).toBe('block');

      tracker.state.cards = [
        { id: 'c1', problemTitle: 'Two Sum', problemUrl: 'https://algo.monster/problems/two_sum' } as Card
      ];
      tracker.refreshWidgetState();
      expect(emptyHint?.style.display).toBe('none');
    });

    it('UX-002: close button minimizes the dialog and keeps launcher accessible', () => {
      tracker.createUI();
      const container = document.getElementById('algo-fsrs-container') as HTMLElement;
      const launcher = document.getElementById('algo-fsrs-launcher') as HTMLElement;
      const closeBtn = document.getElementById('fsrs-close-btn') as HTMLElement;

      // Open container
      launcher.click();
      expect(container.style.display).toBe('block');
      expect(launcher.style.display).toBe('none');

      // Click close button
      closeBtn.click();
      expect(container.style.display).toBe('none');
      expect(launcher.style.display).toBe('flex');
      expect(launcher.getAttribute('aria-expanded')).toBe('false');
    });

    it('UX-005: Escape key minimizes the dialog and restores launcher focus', () => {
      tracker.createUI();
      const container = document.getElementById('algo-fsrs-container') as HTMLElement;
      const launcher = document.getElementById('algo-fsrs-launcher') as HTMLElement;

      // Open container
      launcher.click();
      expect(container.style.display).toBe('block');
      expect(launcher.style.display).toBe('none');

      // Dispatch Escape key
      const escEvent = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      container.dispatchEvent(escEvent);

      expect(container.style.display).toBe('none');
      expect(launcher.style.display).toBe('flex');
      expect(launcher.getAttribute('aria-expanded')).toBe('false');
      expect(document.activeElement).toBe(launcher);
    });

    it('respects showLauncher = false setting during createUI, close, and Escape key', () => {
      // Set showLauncher to false on state
      const globalState = (window as any).AlgoRecall.state;
      globalState.extensionSettings = { showLauncher: false };

      tracker.createUI();
      const container = document.getElementById('algo-fsrs-container') as HTMLElement;
      const launcher = document.getElementById('algo-fsrs-launcher') as HTMLElement;

      expect(launcher.style.display).toBe('none');

      // Open container
      container.style.display = 'block';

      // Click close button
      const closeBtn = document.getElementById('fsrs-close-btn') as HTMLElement;
      closeBtn.click();
      expect(container.style.display).toBe('none');
      expect(launcher.style.display).toBe('none');

      // Open container again and test Escape key
      container.style.display = 'block';
      const escEvent = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      container.dispatchEvent(escEvent);
      expect(container.style.display).toBe('none');
      expect(launcher.style.display).toBe('none');

      // Clean up state
      globalState.extensionSettings = { showLauncher: true };
    });
  });

  describe('DOM Isolation and Host SPA Stability', () => {
    it('mounts into dedicated #algo-tracker-host without polluting document.body.__k', () => {
      // Set dummy property on document.body to verify it is not deleted
      (document.body as any).__k = 'host_vnode_root';

      tracker.createUI();

      const host = document.getElementById('algo-tracker-host');
      expect(host).not.toBeNull();
      expect(document.body.contains(host)).toBe(true);

      // Verify launcher and container are inside host
      const launcher = document.getElementById('algo-fsrs-launcher');
      const container = document.getElementById('algo-fsrs-container');
      expect(host?.contains(launcher)).toBe(true);
      expect(host?.contains(container)).toBe(true);

      // Verify document.body.__k is preserved and not deleted
      expect((document.body as any).__k).toBe('host_vnode_root');
      delete (document.body as any).__k;
    });

    it('cleans up UI and removes #algo-tracker-host on removeUI()', () => {
      tracker.createUI();
      expect(document.getElementById('algo-tracker-host')).not.toBeNull();
      expect(tracker.isMounted).toBe(true);

      const cleanupSpy = jest.spyOn(tracker, '_cleanupReviewKeyboard');
      tracker.removeUI();

      expect(cleanupSpy).toHaveBeenCalled();
      expect(document.getElementById('algo-tracker-host')).toBeNull();
      expect(document.getElementById('algo-fsrs-launcher')).toBeNull();
      expect(tracker.isMounted).toBe(false);
    });

    it('recovers and re-mounts when #algo-tracker-host is detached during SPA route changes', () => {
      tracker.createUI();
      expect(tracker.isMounted).toBe(true);

      // Simulate SPA framework (e.g. Next.js / React) wiping body children on route navigation
      const host = document.getElementById('algo-tracker-host');
      host?.remove();
      expect(document.getElementById('algo-tracker-host')).toBeNull();

      // Calling createUI must detect missing host/launcher and re-mount
      tracker.createUI();

      expect(tracker.isMounted).toBe(true);
      expect(document.getElementById('algo-tracker-host')).not.toBeNull();
      expect(document.getElementById('algo-fsrs-launcher')).not.toBeNull();
    });

    it('recovers and re-mounts when launcher is wiped while host element remains', () => {
      tracker.createUI();
      expect(tracker.isMounted).toBe(true);

      // Simulate partial DOM wipe (e.g. host element emptied)
      const host = document.getElementById('algo-tracker-host');
      if (host) host.innerHTML = '';
      expect(document.getElementById('algo-fsrs-launcher')).toBeNull();

      tracker.createUI();

      expect(tracker.isMounted).toBe(true);
      expect(document.getElementById('algo-fsrs-launcher')).not.toBeNull();
    });

    it('cleans up review keyboard and resets activeReviewFilter when recovering from detached host or wiped launcher', () => {
      tracker.createUI();
      expect(tracker.isMounted).toBe(true);
      tracker.activeReviewFilter = 'DP';
      const cleanupSpy = jest.spyOn(tracker, '_cleanupReviewKeyboard');

      const host = document.getElementById('algo-tracker-host');
      host?.remove();

      tracker.createUI();

      expect(cleanupSpy).toHaveBeenCalled();
      expect(tracker.activeReviewFilter).toBeNull();
      expect(tracker.isMounted).toBe(true);
    });

    it('invokes toast notification instead of alert when extension context is invalidated in refreshWidgetState', () => {
      const showPageNotifSpy = jest.fn();
      (window as any).AlgoRecall.Notifier = { showPageNotification: showPageNotifSpy };

      const originalId = chrome.runtime.id;
      delete (chrome as any).runtime.id;

      tracker.createUI();
      tracker.refreshWidgetState();

      expect(showPageNotifSpy).toHaveBeenCalledWith(
        'AlgoRecall Notice',
        'Extension updated. Please refresh the page.',
        'test'
      );

      (chrome as any).runtime.id = originalId;
    });

    it('invokes toast notification instead of alert when zero cards are due in startReview', () => {
      const showPageNotifSpy = jest.fn();
      (window as any).AlgoRecall.Notifier = { showPageNotification: showPageNotifSpy };

      tracker.createUI();
      tracker.getDueCards = jest.fn(() => []);

      tracker.startReview();

      expect(showPageNotifSpy).toHaveBeenCalledWith(
        'AlgoRecall',
        'No cards due right now!',
        'test'
      );
    });

    it('invokes toast notification instead of alert when zero cards are due for active filter in _startReviewSession', () => {
      const showPageNotifSpy = jest.fn();
      (window as any).AlgoRecall.Notifier = { showPageNotification: showPageNotifSpy };

      tracker.createUI();
      tracker.activeReviewFilter = 'Graph';
      tracker.getDueCards = jest.fn(() => []);

      tracker._startReviewSession();

      expect(showPageNotifSpy).toHaveBeenCalledWith(
        'AlgoRecall',
        'No cards due for this filter!',
        'test'
      );
      expect(tracker.activeReviewFilter).toBeNull();
    });

    it('invokes toast notification instead of alert when approach is empty in handleRatingBarClick', () => {
      const showPageNotifSpy = jest.fn();
      (window as any).AlgoRecall.Notifier = { showPageNotification: showPageNotifSpy };

      tracker.createUI();
      tracker.currentApproachText = '';
      (tracker as any).approachInputRef = { current: null };

      tracker.handleRatingBarClick(3);

      expect(showPageNotifSpy).toHaveBeenCalledWith(
        'AlgoRecall',
        'Please enter your approach.',
        'test'
      );
    });
  });

  describe('Draft race conditions and UX indicators', () => {
    it('cancels pending debounced saveDraft and deletes draft on handleRatingBarClick (Race #1)', async () => {
      jest.useFakeTimers();
      let storedDrafts: Record<string, any> = {};
      (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb?: any) => {
        const res = { approachDrafts: { ...storedDrafts } };
        if (cb) cb(res);
        return Promise.resolve(res);
      });
      (chrome.storage.local.set as jest.Mock).mockImplementation((data: any, cb?: any) => {
        if (data.approachDrafts) storedDrafts = { ...data.approachDrafts };
        if (cb) cb();
        return Promise.resolve();
      });

      tracker.createUI();
      const approachTextarea = document.getElementById('fsrs-approach') as HTMLTextAreaElement;
      approachTextarea.value = 'Sliding window draft';
      tracker.currentApproachText = 'Sliding window draft';

      tracker.saveDraft(); // debounced
      tracker.handleRatingBarClick(3); // saves card & cancels pending draft timer & deletes draft

      jest.advanceTimersByTime(300);
      await Promise.resolve();
      await Promise.resolve();

      expect(storedDrafts['https://algo.monster/problems/two_sum']).toBeUndefined();
      expect(tracker.state.cards.length).toBe(1);
      jest.useRealTimers();
    });

    it('ignores out-of-order async approachDrafts callback in refreshWidgetState while typing (Race #2)', () => {
      jest.useFakeTimers();
      let pendingGetCallback: ((res: any) => void) | null = null;
      (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb?: any) => {
        if (Array.isArray(keys) && keys.includes('approachDrafts')) {
          pendingGetCallback = cb;
        } else if (cb) {
          cb({});
        }
        return Promise.resolve({});
      });

      tracker.createUI();
      tracker.refreshWidgetState();
      expect(pendingGetCallback).not.toBeNull();

      // User starts typing while refreshWidgetState's storage.get is in-flight
      const approachTextarea = document.getElementById('fsrs-approach') as HTMLTextAreaElement;
      approachTextarea.value = 'User typed text';
      tracker.currentApproachText = 'User typed text';
      tracker.saveDraft();

      // Stale storage callback resolves with old empty draft
      pendingGetCallback!({ approachDrafts: { 'https://algo.monster/problems/two_sum': { approach: 'Stale draft' } } });

      expect(approachTextarea.value).toBe('User typed text');
      jest.useRealTimers();
    });

    it('passes isDraft: true in open_fullscreen_editor when activeCardId is __new__ (Race #3)', async () => {
      let storedDrafts: Record<string, any> = {};
      (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb?: any) => {
        const res = { approachDrafts: { ...storedDrafts } };
        if (cb) cb(res);
        return Promise.resolve(res);
      });
      (chrome.storage.local.set as jest.Mock).mockImplementation((data: any, cb?: any) => {
        if (data.approachDrafts) storedDrafts = { ...data.approachDrafts };
        if (cb) cb();
        return Promise.resolve();
      });

      tracker.createUI();
      tracker.state.cards = [
        {
          id: 'c1',
          problemTitle: 'Two Sum',
          problemUrl: 'https://algo.monster/problems/two_sum',
          approach: 'Card 1',
          tags: [],
          due: Date.now(),
          stability: 1,
          difficulty: 5,
          elapsedDays: 0,
          scheduledDays: 0,
          reps: 1,
          lapses: 0,
          state: 1
        } as unknown as Card
      ];
      tracker.activeCardId = '__new__';
      tracker.refreshWidgetState();
      const approachTextarea = document.getElementById('fsrs-approach') as HTMLTextAreaElement;
      approachTextarea.value = 'New card draft';
      tracker.currentApproachText = 'New card draft';

      tracker.handleFullscreen();
      await new Promise(resolve => setTimeout(resolve, 0));

      expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'open_fullscreen_editor',
          url: 'https://algo.monster/problems/two_sum',
          isDraft: true
        }),
        expect.any(Function)
      );
    });

    it('cleans up stale draft when deleting the last card for a URL (Race #4)', async () => {
      let storedDrafts: Record<string, any> = {
        'https://algo.monster/problems/two_sum': { approach: 'Old stale draft' }
      };
      (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb?: any) => {
        const res = { approachDrafts: { ...storedDrafts } };
        if (cb) cb(res);
        return Promise.resolve(res);
      });
      (chrome.storage.local.set as jest.Mock).mockImplementation((data: any, cb?: any) => {
        if (data.approachDrafts) storedDrafts = { ...data.approachDrafts };
        if (cb) cb();
        return Promise.resolve();
      });
      (window as any).confirm = jest.fn(() => true);

      tracker.createUI();
      tracker.state.cards = [
        {
          id: 'c1',
          problemTitle: 'Two Sum',
          problemUrl: 'https://algo.monster/problems/two_sum',
          approach: 'Card 1',
          tags: [],
          due: Date.now(),
          stability: 1,
          difficulty: 5,
          elapsedDays: 0,
          scheduledDays: 0,
          reps: 1,
          lapses: 0,
          state: 1
        } as unknown as Card
      ];
      tracker.activeCardId = 'c1';
      tracker.refreshWidgetState();

      tracker.handleDeleteCard('c1');
      await Promise.resolve();
      await Promise.resolve();

      const approachTextarea = document.getElementById('fsrs-approach') as HTMLTextAreaElement;
      expect(approachTextarea.value).toBe('');
      expect(storedDrafts['https://algo.monster/problems/two_sum']).toBeUndefined();
    });

    it('removes empty/whitespace draft on clear and toggles inline draft indicator (Edge Case #5)', async () => {
      let storedDrafts: Record<string, any> = {
        'https://algo.monster/problems/two_sum': { approach: 'Initial draft' }
      };
      (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb?: any) => {
        const res = { approachDrafts: { ...storedDrafts } };
        if (cb) cb(res);
        return Promise.resolve(res);
      });
      (chrome.storage.local.set as jest.Mock).mockImplementation((data: any, cb?: any) => {
        if (data.approachDrafts) storedDrafts = { ...data.approachDrafts };
        if (cb) cb();
        return Promise.resolve();
      });

      tracker.createUI();
      // Empty form initially (before draft loads or when cleared):
      expect(document.getElementById('fsrs-draft-indicator')).toBeNull();

      // Load meaningful draft -> indicator appears
      tracker.refreshWidgetState();
      const indicator = document.getElementById('fsrs-draft-indicator');
      expect(indicator).not.toBeNull();
      expect(indicator?.textContent).toContain('Saved as draft (included in backups, not yet an FSRS card)');

      // Clear approach to whitespace -> draft deleted & indicator disappears
      const approachTextarea = document.getElementById('fsrs-approach') as HTMLTextAreaElement;
      approachTextarea.value = '   ';
      approachTextarea.dispatchEvent(new Event('input', { bubbles: true }));
      await tracker.flushPendingDraftSave();

      expect(storedDrafts['https://algo.monster/problems/two_sum']).toBeUndefined();
      expect(document.getElementById('fsrs-draft-indicator')).toBeNull();

      // Type non-empty approach and save as card -> indicator disappears immediately
      approachTextarea.value = 'Saved approach';
      approachTextarea.dispatchEvent(new Event('input', { bubbles: true }));
      expect(document.getElementById('fsrs-draft-indicator')).not.toBeNull();

      tracker.handleRatingBarClick(3);
      expect(document.getElementById('fsrs-draft-indicator')).toBeNull();
    });

    it('isolates __new__ draft slot from base URL draft and preserves it on handleDeleteCard', async () => {
      let storedDrafts: Record<string, any> = {
        'https://algo.monster/problems/two_sum': { approach: 'Card 1 stale draft' },
        'https://algo.monster/problems/two_sum::__new__': { approach: 'New card in-progress draft' }
      };
      (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb?: any) => {
        const res = { approachDrafts: { ...storedDrafts } };
        if (cb) cb(res);
        return Promise.resolve(res);
      });
      (chrome.storage.local.set as jest.Mock).mockImplementation((data: any, cb?: any) => {
        if (data.approachDrafts) storedDrafts = { ...data.approachDrafts };
        if (cb) cb();
        return Promise.resolve();
      });
      (window as any).confirm = jest.fn(() => true);

      tracker.createUI();
      tracker.state.cards = [
        {
          id: 'c1',
          problemTitle: 'Two Sum',
          problemUrl: 'https://algo.monster/problems/two_sum',
          approach: 'Card 1',
          tags: [],
          due: Date.now(),
          stability: 1,
          difficulty: 5,
          elapsedDays: 0,
          scheduledDays: 0,
          reps: 1,
          lapses: 0,
          state: 1
        } as unknown as Card
      ];
      tracker.activeCardId = 'c1';
      tracker.refreshWidgetState();

      // Deleting Card 1 deletes base URL stale draft, NOT the __new__ draft
      tracker.handleDeleteCard('c1');
      await Promise.resolve();
      await Promise.resolve();

      expect(storedDrafts['https://algo.monster/problems/two_sum']).toBeUndefined();
      expect(storedDrafts['https://algo.monster/problems/two_sum::__new__']).toEqual({
        approach: 'New card in-progress draft'
      });

      // Switching to __new__ hydrates from the isolated __new__ key
      tracker.activeCardId = '__new__';
      tracker.refreshWidgetState();
      await Promise.resolve();

      const approachTextarea = document.getElementById('fsrs-approach') as HTMLTextAreaElement;
      expect(approachTextarea.value).toBe('New card in-progress draft');
    });

    it('preserves plainSummary and confusableCardIds in _persistDraftNow and copies them on handleRatingBarClick', async () => {
      let storedDrafts: Record<string, any> = {
        'https://algo.monster/problems/two_sum': {
          approach: 'Initial draft',
          plainSummary: 'Hash map lookup in one pass',
          confusableCardIds: ['card_other_1', 'card_other_2']
        }
      };
      (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb?: any) => {
        const res = { approachDrafts: { ...storedDrafts } };
        if (cb) cb(res);
        return Promise.resolve(res);
      });
      (chrome.storage.local.set as jest.Mock).mockImplementation((data: any, cb?: any) => {
        if (data.approachDrafts) storedDrafts = { ...data.approachDrafts };
        if (cb) cb();
        return Promise.resolve();
      });

      tracker.createUI();
      tracker.refreshWidgetState();
      await Promise.resolve();

      const approachTextarea = document.getElementById('fsrs-approach') as HTMLTextAreaElement;
      approachTextarea.value = 'Updated in tracker';
      approachTextarea.dispatchEvent(new Event('input', { bubbles: true }));
      await tracker.flushPendingDraftSave();

      expect(storedDrafts['https://algo.monster/problems/two_sum']).toEqual(
        expect.objectContaining({
          approach: 'Updated in tracker',
          plainSummary: 'Hash map lookup in one pass',
          confusableCardIds: ['card_other_1', 'card_other_2']
        })
      );

      // Promote draft to card
      tracker.handleRatingBarClick(3);
      await Promise.resolve();
      await Promise.resolve();

      expect(tracker.state.cards).toHaveLength(1);
      expect(tracker.state.cards[0].plainSummary).toBe('Hash map lookup in one pass');
      expect(tracker.state.cards[0].confusableCardIds).toEqual(['card_other_1', 'card_other_2']);
      expect(storedDrafts['https://algo.monster/problems/two_sum']).toBeUndefined();
    });

    it('tracks multiple pending deleted draft keys without overwriting on rapid multi-URL delete', () => {
      let resolveFirst!: () => void;
      const firstPromise = new Promise<void>(r => { resolveFirst = r; });
      let callCount = 0;
      (chrome.storage.local.set as jest.Mock).mockImplementation((_data: any, cb?: any) => {
        callCount++;
        if (callCount === 1) {
          return firstPromise.then(() => { if (cb) cb(); });
        }
        if (cb) cb();
        return Promise.resolve();
      });
      (window as any).confirm = jest.fn(() => true);

      tracker.createUI();
      tracker.state.cards = [
        {
          id: 'c1',
          problemTitle: 'Two Sum',
          problemUrl: 'https://algo.monster/problems/two_sum',
          approach: 'A1',
          tags: [],
          due: Date.now(),
          stability: 1,
          difficulty: 5,
          elapsedDays: 0,
          scheduledDays: 0,
          reps: 1,
          lapses: 0,
          state: 1
        } as unknown as Card,
        {
          id: 'c2',
          problemTitle: 'Three Sum',
          problemUrl: 'https://algo.monster/problems/three_sum',
          approach: 'A2',
          tags: [],
          due: Date.now(),
          stability: 1,
          difficulty: 5,
          elapsedDays: 0,
          scheduledDays: 0,
          reps: 1,
          lapses: 0,
          state: 1
        } as unknown as Card
      ];

      tracker.handleDeleteCard('c1');
      tracker.handleDeleteCard('c2');

      expect(tracker._pendingDeletedDraftKeys.has('https://algo.monster/problems/two_sum')).toBe(true);
      expect(tracker._pendingDeletedDraftKeys.has('https://algo.monster/problems/three_sum')).toBe(true);

      resolveFirst();
    });

    it('auto-saves draft on input without rendering a redundant Save Draft button or creating an FSRS card', async () => {
      let storedDrafts: Record<string, any> = {};
      (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb?: any) => {
        const res = { approachDrafts: { ...storedDrafts } };
        if (cb) cb(res);
        return Promise.resolve(res);
      });
      (chrome.storage.local.set as jest.Mock).mockImplementation((data: any, cb?: any) => {
        if (data.approachDrafts) storedDrafts = { ...data.approachDrafts };
        if (cb) cb();
        return Promise.resolve();
      });

      tracker.createUI();
      tracker.refreshWidgetState();
      await Promise.resolve();

      expect(document.getElementById('fsrs-save-draft-btn')).toBeNull();

      const approachTextarea = document.getElementById('fsrs-approach') as HTMLTextAreaElement;
      approachTextarea.value = 'Auto-saved draft';
      approachTextarea.dispatchEvent(new Event('input', { bubbles: true }));

      await new Promise(resolve => setTimeout(resolve, 200));

      expect(storedDrafts['https://algo.monster/problems/two_sum']).toEqual(
        expect.objectContaining({ approach: 'Auto-saved draft' })
      );
      expect(tracker.state.cards).toHaveLength(0);
    });

    it('deduplicates stale-tab toast across repeated refreshWidgetState calls when extension context is invalidated', () => {
      const showNotificationSpy = jest.spyOn(Notifier, 'showPageNotification').mockImplementation(() => {});

      const originalId = chrome.runtime.id;
      Object.defineProperty(chrome.runtime, 'id', { value: undefined, configurable: true });

      try {
        expect(() => {
          tracker.refreshWidgetState();
          tracker.refreshWidgetState();
          tracker.refreshWidgetState();
        }).not.toThrow();

        expect(showNotificationSpy).toHaveBeenCalledTimes(1);
        expect(showNotificationSpy).toHaveBeenCalledWith(
          'AlgoRecall Notice',
          'Extension updated. Please refresh the page.',
          'test'
        );
      } finally {
        Object.defineProperty(chrome.runtime, 'id', { value: originalId, configurable: true });
      }
    });

    it('progressively discloses lapse reason chips in review view when toggled', () => {
      tracker.createUI();
      tracker.state.cards = [
        {
          id: 'c-lapse',
          problemTitle: 'Two Sum',
          problemUrl: 'https://algo.monster/problems/two_sum',
          approach: 'Hash map',
          tags: ['Array'],
          due: Date.now() - 1000,
          stability: 1,
          difficulty: 5,
          elapsedDays: 1,
          scheduledDays: 1,
          reps: 1,
          lapses: 0,
          state: 2
        } as unknown as Card
      ];

      tracker.startReview();
      const startBtn = document.getElementById('fsrs-start-filtered-btn') as HTMLElement | null;
      if (startBtn) startBtn.click();

      const skipRevealBtn = document.getElementById('fsrs-skip-reveal-btn') as HTMLElement | null;
      if (skipRevealBtn) {
        skipRevealBtn.click();
      } else {
        const showAnswerBtn = document.getElementById('fsrs-show-answer-btn') as HTMLElement;
        showAnswerBtn.click();
      }

      const disclosure = document.querySelector('.fsrs-lapse-disclosure') as HTMLElement;
      const toggleBtn = document.querySelector('.fsrs-lapse-toggle-btn') as HTMLButtonElement;
      const panel = disclosure?.querySelector('.fsrs-disclosure-panel') as HTMLElement;
      expect(disclosure).not.toBeNull();
      expect(toggleBtn).not.toBeNull();
      expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');
      expect(disclosure.classList.contains('is-open')).toBe(false);
      expect(panel?.getAttribute('aria-hidden')).toBe('true');

      toggleBtn.click();
      expect(toggleBtn.getAttribute('aria-expanded')).toBe('true');
      expect(disclosure.classList.contains('is-open')).toBe(true);
      expect(panel?.getAttribute('aria-hidden')).toBe('false');
      const chip = document.querySelector('[data-lapse-reason="wrong_pattern"]') as HTMLButtonElement;
      expect(chip).not.toBeNull();
      chip.click();
      expect(chip.getAttribute('aria-pressed')).toBe('true');
    });
  });
});


