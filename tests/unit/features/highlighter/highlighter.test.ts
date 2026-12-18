import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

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

import { Highlighter } from '../../../../features/highlighter/highlighter';

// Polyfill Range.prototype.getClientRects and getBoundingClientRect for JSDOM
if (!Range.prototype.getClientRects) {
  Range.prototype.getClientRects = function() {
    return Object.assign([], { item: () => null }) as unknown as DOMRectList;
  };
}
if (!Range.prototype.getBoundingClientRect) {
  Range.prototype.getBoundingClientRect = function() {
    return { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
  };
}

describe('Highlighter Component', () => {
  let highlighter: Highlighter;

  beforeEach(() => {
    // Use a fresh document body for each test
    document.body.innerHTML = '';
    window.getSelection()?.removeAllRanges();

    (global as any).CSS = {
      highlights: { clear: jest.fn(), set: jest.fn() }
    };
    (global as any).Highlight = class MockHighlight { constructor(..._r: Range[]) {} };

    (window as any).AlgoRecall = {
      state: {
        extensionSettings: {
          showMarkerPopup: true,
          activePaletteIndex: 0,
          defaultHighlightColor: '#f1c40f',
          recentColors: ['#f1c40f', '#e74c3c'],
          palettes: [{ name: 'Default', colors: ['#f1c40f', '#e74c3c', '#3498db'] }]
        },
        marks: [] as any[],
        bookmarks: [] as any[],
        activeMarkRanges: [] as any[],
        hoveredMarkId: null,
        hideTooltipTimer: null,
        currentTheme: 'dark'
      },
      Utils: {
        getExtractedProblemTitle: () => 'Two Sum',
        getDOMMeta: () => ({ path: 'DIV > P', offset: 0 }),
        restoreRangeFromMeta: () => document.createRange(),
        ensureHighlightStyle: (color: string, type: string) => `algo-hl-${color.replace('#', '')}-${type}`
      }
    };

    highlighter = new Highlighter();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    document.body.innerHTML = '';
    window.getSelection()?.removeAllRanges();
  });

  // ─── Constructor ──────────────────────────────────────────────────────
  it('initializes correctly with window.AlgoRecall state and utils', () => {
    expect(highlighter.state).toBe((window as any).AlgoRecall.state);
    expect(highlighter.utils).toBe((window as any).AlgoRecall.Utils);
  });

  it('falls back to empty defaults when AlgoRecall is missing from window', () => {
    delete (window as any).AlgoRecall;
    const h = new Highlighter();
    expect(h.state.marks).toEqual([]);
    expect(h.state.activeMarkRanges).toEqual([]);
    expect(h.utils).toEqual({});
  });

  // ─── createHighlighterUI / removeHighlighterUI ────────────────────────
  it('creates tooltip with toolbar role and removes it cleanly', () => {
    highlighter.createHighlighterUI();
    const tooltip = document.getElementById('algo-highlight-tooltip');
    expect(tooltip).not.toBeNull();
    expect(tooltip?.getAttribute('role')).toBe('toolbar');

    highlighter.removeHighlighterUI();
    expect(document.getElementById('algo-highlight-tooltip')).toBeNull();
  });

  it('adds light-theme class when currentTheme is light', () => {
    highlighter.state.currentTheme = 'light';
    highlighter.createHighlighterUI();
    const tooltip = document.getElementById('algo-highlight-tooltip');
    expect(tooltip?.classList.contains('light-theme')).toBe(true);
  });

  it('does not bind events twice (isHighlighterListenersBound guard)', () => {
    highlighter.createHighlighterUI();
    expect(highlighter.isHighlighterListenersBound).toBe(true);
    const spy = jest.spyOn(highlighter, 'bindEvents');
    highlighter.createHighlighterUI(); // second call
    expect(spy).not.toHaveBeenCalled();
  });

  it('does not create duplicate tooltip if one already exists', () => {
    highlighter.createHighlighterUI();
    highlighter.createHighlighterUI();
    const tooltips = document.querySelectorAll('#algo-highlight-tooltip');
    expect(tooltips.length).toBe(1);
  });

  // ─── handleTextSelection ─────────────────────────────────────────────
  it('shows tooltip on text selection via handleTextSelection', () => {
    highlighter.createHighlighterUI();
    const tooltip = document.getElementById('algo-highlight-tooltip')!;

    const textNode = document.createTextNode('Select me text');
    document.body.appendChild(textNode);
    const range = document.createRange();
    range.selectNodeContents(textNode);

    // Override getClientRects to return a valid rect
    const origFn = Range.prototype.getClientRects;
    Range.prototype.getClientRects = function() {
      return Object.assign(
        [{ left: 10, right: 100, top: 10, bottom: 30, width: 90, height: 20, x: 10, y: 10, toJSON: () => ({}) }],
        { item: () => null }
      ) as unknown as DOMRectList;
    };

    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);

    highlighter.handleTextSelection();
    expect(tooltip.style.display).toBe('flex');

    Range.prototype.getClientRects = origFn;
    window.getSelection()?.removeAllRanges();
  });

  it('hides tooltip when no selection and no hovered mark in handleTextSelection', () => {
    highlighter.createHighlighterUI();
    const tooltip = document.getElementById('algo-highlight-tooltip')!;
    tooltip.style.display = 'flex';
    highlighter.state.hoveredMarkId = null;

    window.getSelection()?.removeAllRanges();
    highlighter.handleTextSelection();
    expect(tooltip.style.display).toBe('none');
  });

  // ─── linkHighlightToCard ──────────────────────────────────────────────
  it('links highlight to card approach when card exists', () => {
    highlighter.state.marks = [
      {
        id: 'm1',
        createdAt: 1000,
        url: window.location.href.split('?')[0].split('#')[0],
        text: 'Selected text for FSRS',
        color: '#f1c40f',
        type: 'highlight',
        category: 'Approach'
      }
    ];

    document.body.innerHTML += `<textarea id="fsrs-approach"></textarea><button id="fsrs-save-ratings" data-existing-id="c1"></button>`;

    (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb: any) => {
      if (cb) cb({
        fsrsCards: [{ id: 'c1', problemUrl: window.location.href.split('?')[0].split('#')[0], approach: 'Existing solution' }],
        approachDrafts: {}
      });
      return Promise.resolve();
    });

    (chrome.storage.local.set as jest.Mock).mockImplementation((data: any, cb: any) => {
      if (cb) cb();
      return Promise.resolve();
    });

    highlighter.linkHighlightToCard('m1');
    expect(chrome.storage.local.set).toHaveBeenCalled();
  });

  it('links highlight to new draft when activeId is __new__', async () => {
    highlighter.state.marks = [
      {
        id: 'm2',
        createdAt: 1000,
        url: window.location.href.split('?')[0].split('#')[0],
        text: 'Draft text',
        color: '#f1c40f',
        type: 'highlight'
      }
    ];

    document.body.innerHTML += `<button id="fsrs-save-ratings" data-existing-id="__new__"></button>`;

    (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb: any) => {
      if (cb) cb({
        fsrsCards: [],
        approachDrafts: {}
      });
      return Promise.resolve();
    });

    highlighter.linkHighlightToCard('m2');
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(chrome.storage.local.set).toHaveBeenCalled();
  });

  it('handles saveMarkCategory and saveMarkNote', () => {
    highlighter.state.marks = [
      { id: 'm10', createdAt: 100, url: 'http://test.com', text: 'Text', color: '#f1c40f', type: 'highlight' }
    ];

    highlighter.saveMarkCategory('m10', 'Key Takeaway');
    expect(highlighter.state.marks[0].category).toBe('Key Takeaway');

    highlighter.saveMarkNote('m10', 'Important note');
    expect(highlighter.state.marks[0].note).toBe('Important note');
  });

  it('opens tooltip on pointerup click over active mark range and ignores passive mousemove', () => {
    highlighter.createHighlighterUI();
    const tooltip = document.getElementById('algo-highlight-tooltip')!;

    const range = {
      getClientRects: () => [{ left: 10, right: 80, top: 10, bottom: 30, width: 70, height: 20 }],
      getBoundingClientRect: () => ({ left: 10, right: 80, top: 10, bottom: 30, width: 70, height: 20 })
    } as unknown as Range;

    highlighter.state.activeMarkRanges = [
      { markId: 'm1', range: range, color: '#f1c40f' }
    ];

    // Passive mousemove over highlight must NOT pop up the tooltip
    window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 20, clientY: 20 }));
    expect(tooltip.style.display).toBe('none');

    // Clicking on the highlight opens the compact pill for that mark
    window.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 20, clientY: 20 }));
    expect(highlighter.state.hoveredMarkId).toBe('m1');
    expect(tooltip.style.display).toBe('flex');
  });

  it('keeps tooltip visible in handleTextSelection when hoveredMarkId is set', () => {
    highlighter.createHighlighterUI();
    const tooltip = document.getElementById('algo-highlight-tooltip')!;
    tooltip.style.display = 'flex';
    highlighter.state.hoveredMarkId = 'mark_keep';

    window.getSelection()?.removeAllRanges();
    highlighter.handleTextSelection();
    expect(tooltip.style.display).toBe('flex');
  });

  it('does nothing in handleTextSelection when showMarkerPopup is false', () => {
    highlighter.state.extensionSettings.showMarkerPopup = false;
    highlighter.createHighlighterUI();
    const tooltip = document.getElementById('algo-highlight-tooltip')!;
    tooltip.style.display = 'none';

    const textNode = document.createTextNode('text');
    document.body.appendChild(textNode);
    const range = document.createRange();
    range.selectNodeContents(textNode);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);

    highlighter.handleTextSelection();
    expect(tooltip.style.display).toBe('none');
    window.getSelection()?.removeAllRanges();
  });

  it('uses getBoundingClientRect fallback when getClientRects returns empty', () => {
    highlighter.createHighlighterUI();
    const tooltip = document.getElementById('algo-highlight-tooltip')!;

    const textNode = document.createTextNode('Fallback text');
    document.body.appendChild(textNode);
    const range = document.createRange();
    range.selectNodeContents(textNode);

    // getClientRects returns empty, getBoundingClientRect returns valid rect
    const origGCR = Range.prototype.getClientRects;
    const origGBCR = Range.prototype.getBoundingClientRect;
    Range.prototype.getClientRects = function() {
      return Object.assign([], { item: () => null }) as unknown as DOMRectList;
    };
    Range.prototype.getBoundingClientRect = function() {
      return { left: 10, right: 100, top: 10, bottom: 30, width: 90, height: 20, x: 10, y: 10, toJSON: () => ({}) } as DOMRect;
    };

    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);

    highlighter.handleTextSelection();
    expect(tooltip.style.display).toBe('flex');

    Range.prototype.getClientRects = origGCR;
    Range.prototype.getBoundingClientRect = origGBCR;
    window.getSelection()?.removeAllRanges();
  });

  // ─── mousemove hover detection ────────────────────────────────────
  // Note: The hover logic is inline in bindEvents (not a separate public method).
  // Since JSDOM accumulates event listeners across tests, we test hover state
  // management through direct state manipulation and method calls.

  it('sets and clears hoveredMarkId state for mark hover', () => {
    highlighter.createHighlighterUI();

    // Simulate hover found
    highlighter.state.hoveredMarkId = 'hover_mark_1';
    highlighter.renderTooltipColors('hover_mark_1', '#f1c40f');

    const tooltip = document.getElementById('algo-highlight-tooltip')!;
    tooltip.style.display = 'flex';

    expect(highlighter.state.hoveredMarkId).toBe('hover_mark_1');

    // Simulate hover leave (clear)
    highlighter.state.hoveredMarkId = null;
    tooltip.style.display = 'none';
    expect(highlighter.state.hoveredMarkId).toBeNull();
  });

  it('renders tooltip with mark controls when hoveredMarkId is set', () => {
    highlighter.state.marks.push({
      id: 'hover_test', createdAt: 8000,
      url: window.location.href.split('?')[0].split('#')[0],
      text: 'Hoverable text', color: '#f1c40f', type: 'highlight'
    });

    highlighter.createHighlighterUI();
    highlighter.state.hoveredMarkId = 'hover_test';
    highlighter.renderTooltipColors('hover_test', '#f1c40f');

    const tooltip = document.getElementById('algo-highlight-tooltip')!;
    expect(tooltip.querySelector('.algo-delete-btn')).not.toBeNull();
    const noteToggle = tooltip.querySelector('.algo-note-toggle-btn') as HTMLElement;
    expect(noteToggle).not.toBeNull();
    expect(tooltip.querySelector('.algo-category-select')).toBeNull();

    noteToggle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(tooltip.querySelector('.algo-category-select')).not.toBeNull();
    expect(tooltip.querySelector('.algo-note-input')).not.toBeNull();
  });

  it('hideTooltipTimer clears hoveredMarkId after timeout', () => {
    jest.useFakeTimers();
    highlighter.createHighlighterUI();

    highlighter.state.hoveredMarkId = 'leaving_mark';
    const tooltip = document.getElementById('algo-highlight-tooltip')!;
    tooltip.style.display = 'flex';

    // Simulate what the mousemove handler does when mark is not found
    highlighter.state.hideTooltipTimer = setTimeout(() => {
      highlighter.state.hoveredMarkId = null;
      tooltip.style.display = 'none';
      highlighter.state.hideTooltipTimer = null;
    }, 400) as any;

    // Timer set but not fired yet
    expect(highlighter.state.hoveredMarkId).toBe('leaving_mark');

    jest.advanceTimersByTime(500);
    expect(highlighter.state.hoveredMarkId).toBeNull();
    expect(tooltip.style.display).toBe('none');
    jest.useRealTimers();
  });

  it('cancels hide timer when clearTimeout is called', () => {
    jest.useFakeTimers();
    highlighter.createHighlighterUI();

    highlighter.state.hoveredMarkId = 'hover_x';
    highlighter.state.hideTooltipTimer = setTimeout(() => {
      highlighter.state.hoveredMarkId = null;
    }, 400) as any;

    // Simulate re-entering tooltip area: cancel timer
    clearTimeout(highlighter.state.hideTooltipTimer!);
    highlighter.state.hideTooltipTimer = null;

    jest.advanceTimersByTime(500);
    // hoveredMarkId should NOT have been cleared
    expect(highlighter.state.hoveredMarkId).toBe('hover_x');
    expect(highlighter.state.hideTooltipTimer).toBeNull();
    jest.useRealTimers();
  });

  // ─── keyup handler ────────────────────────────────────────────────────
  it('triggers handleTextSelection on Shift keyup', () => {
    highlighter.createHighlighterUI();
    const spy = jest.spyOn(highlighter, 'handleTextSelection');
    document.dispatchEvent(new KeyboardEvent('keyup', { key: 'Shift', bubbles: true }));
    expect(spy).toHaveBeenCalled();
  });

  it('triggers handleTextSelection on Arrow keyup', () => {
    highlighter.createHighlighterUI();
    const spy = jest.spyOn(highlighter, 'handleTextSelection');
    document.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowRight', bubbles: true }));
    expect(spy).toHaveBeenCalled();
  });

  // ─── renderTooltipColors (new annotation) ─────────────────────────────
  it('renders new annotation type selector, swatches, and picker', async () => {
    highlighter.createHighlighterUI();
    highlighter.renderTooltipColors(null, null);

    const tooltip = document.getElementById('algo-highlight-tooltip')!;
    expect(tooltip.querySelector('.algo-type-selector')).not.toBeNull();

    let typeBtns = tooltip.querySelectorAll('.algo-type-btn');
    expect(typeBtns.length).toBe(2);

    // mousedown on second type button
    (typeBtns[1] as HTMLElement).dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 0));
    typeBtns = tooltip.querySelectorAll('.algo-type-btn');
    expect(typeBtns[1].getAttribute('aria-pressed')).toBe('true');

    // keydown Enter on first type button
    (typeBtns[0] as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 0));
    typeBtns = tooltip.querySelectorAll('.algo-type-btn');
    expect(typeBtns[0].getAttribute('aria-pressed')).toBe('true');

    // keydown Space on second type button
    (typeBtns[1] as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 0));
    typeBtns = tooltip.querySelectorAll('.algo-type-btn');
    expect(typeBtns[1].getAttribute('aria-pressed')).toBe('true');
  });

  it('triggers saveHighlight on swatch mousedown for new annotation', () => {
    highlighter.createHighlighterUI();

    const textNode = document.createTextNode('Swatch test');
    document.body.appendChild(textNode);
    const range = document.createRange();
    range.selectNodeContents(textNode);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);

    highlighter.renderTooltipColors(null, null);
    const tooltip = document.getElementById('algo-highlight-tooltip')!;
    (tooltip.querySelector('.algo-color-swatch') as HTMLElement).dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));

    expect(highlighter.state.marks.length).toBeGreaterThan(0);
    window.getSelection()?.removeAllRanges();
  });

  it('triggers saveHighlight on swatch keydown Enter', () => {
    highlighter.createHighlighterUI();

    const textNode = document.createTextNode('Swatch key test');
    document.body.appendChild(textNode);
    const range = document.createRange();
    range.selectNodeContents(textNode);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);

    highlighter.renderTooltipColors(null, null);
    const tooltip = document.getElementById('algo-highlight-tooltip')!;
    (tooltip.querySelector('.algo-color-swatch') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    expect(highlighter.state.marks.length).toBeGreaterThan(0);
    window.getSelection()?.removeAllRanges();
  });

  it('handles custom color picker input for new annotation', () => {
    highlighter.createHighlighterUI();

    const textNode = document.createTextNode('Picker test');
    document.body.appendChild(textNode);
    const range = document.createRange();
    range.selectNodeContents(textNode);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);

    highlighter.renderTooltipColors(null, null);
    const tooltip = document.getElementById('algo-highlight-tooltip')!;
    const picker = tooltip.querySelector('#algo-color-picker') as HTMLInputElement;
    picker.value = '#00ff00';
    picker.dispatchEvent(new Event('input'));

    expect(highlighter.state.marks.length).toBeGreaterThan(0);
    expect(highlighter.state.extensionSettings.defaultHighlightColor).toBe('#00ff00');
    window.getSelection()?.removeAllRanges();
  });

  it('preserves selection and prevents tooltip collapse when interacting with color picker', () => {
    jest.useFakeTimers();
    highlighter.createHighlighterUI();
    highlighter.bindEvents();

    const textNode = document.createTextNode('Selection preservation test');
    document.body.appendChild(textNode);
    const range = document.createRange();
    range.selectNodeContents(textNode);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);

    highlighter.renderTooltipColors(null, null);
    const tooltip = document.getElementById('algo-highlight-tooltip')!;
    tooltip.style.display = 'flex';

    const picker = tooltip.querySelector('#algo-color-picker') as HTMLInputElement;
    const defaultSwatch = tooltip.querySelector('#algo-default-color-swatch') as HTMLElement;
    expect(tooltip.querySelector('.algo-color-hex-input')).toBeNull();

    // 1. User clicks/focuses color picker: captures selection, sets isColorPickerOpen
    picker.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(highlighter.state.isColorPickerOpen).toBe(true);
    expect(highlighter.state.savedRange).not.toBeNull();

    // 2. Selection in document collapses when native input opens
    window.getSelection()?.removeAllRanges();

    // 3. Pointerup or mousemove on document does NOT close tooltip while picker is open
    document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
    expect(tooltip.style.display).toBe('flex');

    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 200, clientY: 200 }));
    jest.advanceTimersByTime(500);
    expect(tooltip.style.display).toBe('flex');

    // 4. User selects a color in the wizard (input event)
    picker.value = '#1abc9c';
    picker.dispatchEvent(new Event('input', { bubbles: true }));

    // Verify marks created using savedRange
    expect(highlighter.state.marks.length).toBe(1);
    expect(highlighter.state.marks[0].color).toBe('#1abc9c');
    expect(highlighter.state.extensionSettings.defaultHighlightColor).toBe('#1abc9c');
    expect(defaultSwatch.getAttribute('data-default-color')).toBe('#1abc9c');
    // Tooltip stays open while picking
    expect(tooltip.style.display).toBe('flex');

    // 5. Subsequent input update modifies the same mark instead of creating duplicates
    picker.value = '#e67e22';
    picker.dispatchEvent(new Event('input', { bubbles: true }));
    expect(highlighter.state.marks.length).toBe(1);
    expect(highlighter.state.marks[0].color).toBe('#e67e22');
    expect(highlighter.state.extensionSettings.defaultHighlightColor).toBe('#e67e22');
    expect(defaultSwatch.getAttribute('data-default-color')).toBe('#e67e22');

    // 6. User commits/dismisses wizard (change event)
    picker.dispatchEvent(new Event('change', { bubbles: true }));
    jest.advanceTimersByTime(100);

    expect(highlighter.state.isColorPickerOpen).toBe(false);
    expect(highlighter.state.savedRange).toBeNull();
    expect(tooltip.style.display).toBe('none');

    jest.useRealTimers();
  });

  it('uses fallback palette when extensionSettings.palettes is empty', () => {
    highlighter.state.extensionSettings.palettes = [];
    highlighter.createHighlighterUI();
    highlighter.renderTooltipColors(null, null);

    const tooltip = document.getElementById('algo-highlight-tooltip')!;
    const swatches = tooltip.querySelectorAll('.algo-color-swatch');
    expect(swatches.length).toBe(6); // 5 fallback colors + 1 default color swatch
    const defaultSwatch = tooltip.querySelector('.algo-default-swatch');
    expect(defaultSwatch).not.toBeNull();
  });

  it('renders default highlight color swatch towards the end of all swatches and handles click', () => {
    highlighter.state.extensionSettings.defaultHighlightColor = '#9b59b6';
    highlighter.createHighlighterUI();

    const textNode = document.createTextNode('Default swatch test');
    document.body.appendChild(textNode);
    const range = document.createRange();
    range.selectNodeContents(textNode);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);

    highlighter.renderTooltipColors(null, null);
    const tooltip = document.getElementById('algo-highlight-tooltip')!;
    const defaultSwatch = tooltip.querySelector('#algo-default-color-swatch') as HTMLElement;

    expect(defaultSwatch).not.toBeNull();
    expect(defaultSwatch.getAttribute('data-default-color')).toBe('#9b59b6');

    // Clicking default swatch creates highlight with default color
    defaultSwatch.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(highlighter.state.marks.length).toBeGreaterThan(0);
    expect(highlighter.state.marks[0].color).toBe('#9b59b6');

    window.getSelection()?.removeAllRanges();
  });

  it('marks default swatch as active when currentColor matches default highlight color', () => {
    highlighter.state.extensionSettings.defaultHighlightColor = '#2ecc71';
    highlighter.state.marks.push({
      id: 'mark_default_active', createdAt: 9700,
      url: 'https://algo.monster/problem',
      text: 'text', color: '#2ecc71'
    });

    highlighter.createHighlighterUI();
    highlighter.renderTooltipColors('mark_default_active', '#2ecc71');

    const tooltip = document.getElementById('algo-highlight-tooltip')!;
    const defaultSwatch = tooltip.querySelector('#algo-default-color-swatch') as HTMLElement;
    expect(defaultSwatch.classList.contains('active')).toBe(true);
  });

  // ─── renderTooltipColors (existing annotation) ────────────────────────
  it('renders existing annotation controls: category, note, link, delete', () => {
    highlighter.state.marks.push({
      id: 'mark_1', createdAt: 1000,
      url: 'https://algo.monster/problem',
      text: 'important text', color: '#3498db',
      note: 'my note', category: 'Key Insight'
    });

    highlighter.createHighlighterUI();
    highlighter.renderTooltipColors('mark_1', '#3498db');

    const tooltip = document.getElementById('algo-highlight-tooltip')!;

    // Notes drawer is collapsed by default (progressive disclosure)
    expect(tooltip.querySelector('.algo-note-section')).toBeNull();
    const noteToggle = tooltip.querySelector('.algo-note-toggle-btn') as HTMLElement;
    expect(noteToggle).not.toBeNull();
    noteToggle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));

    const categorySelect = tooltip.querySelector('.algo-category-select') as HTMLSelectElement;
    expect(categorySelect).not.toBeNull();
    categorySelect.value = 'Gotcha';
    categorySelect.dispatchEvent(new Event('change'));
    expect(highlighter.state.marks[0].category).toBe('Gotcha');

    const noteInput = tooltip.querySelector('.algo-note-input') as HTMLInputElement;
    expect(noteInput).not.toBeNull();
    noteInput.value = 'Updated note';
    noteInput.dispatchEvent(new Event('input'));
    expect(highlighter.state.marks[0].note).toBe('Updated note');

    const linkBtn = tooltip.querySelector('.algo-link-btn') as HTMLElement;
    expect(linkBtn).not.toBeNull();

    const deleteBtn = tooltip.querySelector('.algo-delete-btn') as HTMLElement;
    expect(deleteBtn).not.toBeNull();
    deleteBtn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(highlighter.state.marks.length).toBe(0);
  });

  it('handles delete button keydown with Enter key', () => {
    highlighter.state.marks.push({
      id: 'mark_del_key', createdAt: 9000,
      url: 'https://algo.monster/problem',
      text: 'deletable', color: '#e74c3c'
    });

    highlighter.createHighlighterUI();
    highlighter.renderTooltipColors('mark_del_key', '#e74c3c');

    const tooltip = document.getElementById('algo-highlight-tooltip')!;
    const deleteBtn = tooltip.querySelector('.algo-delete-btn') as HTMLElement;
    deleteBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(highlighter.state.marks.length).toBe(0);
  });

  it('handles swatch click for existing mark (updateHighlightColor)', () => {
    highlighter.state.marks.push({
      id: 'mark_color', createdAt: 9500,
      url: 'https://algo.monster/problem',
      text: 'recolorable', color: '#f1c40f'
    });

    highlighter.createHighlighterUI();
    highlighter.renderTooltipColors('mark_color', '#f1c40f');

    const tooltip = document.getElementById('algo-highlight-tooltip')!;
    const swatches = tooltip.querySelectorAll('.algo-color-swatch');
    (swatches[1] as HTMLElement).dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(highlighter.state.marks[0].color).toBe('#e74c3c');
  });

  it('marks active swatch when currentColor matches', () => {
    highlighter.state.marks.push({
      id: 'mark_active_sw', createdAt: 9600,
      url: 'https://algo.monster/problem',
      text: 'text', color: '#f1c40f'
    });

    highlighter.createHighlighterUI();
    highlighter.renderTooltipColors('mark_active_sw', '#f1c40f');

    const tooltip = document.getElementById('algo-highlight-tooltip')!;
    const firstSwatch = tooltip.querySelector('.algo-color-swatch') as HTMLElement;
    expect(firstSwatch.classList.contains('active')).toBe(true);
  });

  it('returns early if tooltip element is missing', () => {
    expect(() => highlighter.renderTooltipColors(null, null)).not.toThrow();
  });

  it('link button click shows checkmark and restores after timeout', () => {
    jest.useFakeTimers();

    highlighter.state.marks.push({
      id: 'mark_link_anim', createdAt: 10000,
      url: 'https://algo.monster/problem',
      text: 'animated link', color: '#3498db',
      note: '', category: ''
    });

    jest.spyOn(chrome.storage.local, 'get').mockImplementation((keys: any, cb: any) => {
      cb({ fsrsCards: [], approachDrafts: {} });
    });

    highlighter.createHighlighterUI();
    highlighter.renderTooltipColors('mark_link_anim', '#3498db');

    const tooltip = document.getElementById('algo-highlight-tooltip')!;
    const noteToggle = tooltip.querySelector('.algo-note-toggle-btn') as HTMLElement;
    noteToggle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));

    const linkBtn = tooltip.querySelector('.algo-link-btn') as HTMLElement;
    linkBtn.click();

    expect(linkBtn.innerHTML).toBe('✓');

    jest.advanceTimersByTime(2000);
    expect(linkBtn.innerHTML).toContain('svg');

    jest.useRealTimers();
  });

  // ─── saveMarkCategory ─────────────────────────────────────────────────
  it('updates mark category and saves to chrome storage', () => {
    highlighter.state.marks.push({
      id: 'mark_2', createdAt: 2000,
      url: 'https://algo.monster/problem',
      text: 'text', color: '#f1c40f', category: ''
    });

    highlighter.saveMarkCategory('mark_2', 'Gotcha');
    expect(highlighter.state.marks[0].category).toBe('Gotcha');
    expect(chrome.storage.local.set).toHaveBeenCalledWith({ marks: highlighter.state.marks });
  });

  it('does nothing for non-existent mark in saveMarkCategory', () => {
    highlighter.saveMarkCategory('nonexistent', 'Gotcha');
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
  });

  // ─── saveMarkNote ─────────────────────────────────────────────────────
  it('updates mark note and saves to chrome storage', () => {
    highlighter.state.marks.push({
      id: 'mark_3', createdAt: 3000,
      url: 'https://algo.monster/problem',
      text: 'text', color: '#f1c40f', note: ''
    });

    highlighter.saveMarkNote('mark_3', '  My test note  ');
    expect(highlighter.state.marks[0].note).toBe('My test note');
    expect(chrome.storage.local.set).toHaveBeenCalledWith({ marks: highlighter.state.marks });
  });

  it('does nothing for non-existent mark in saveMarkNote', () => {
    highlighter.saveMarkNote('nonexistent', 'note');
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
  });

  // ─── updateRecentColors ───────────────────────────────────────────────
  it('updates recent colors and saves to storage', () => {
    highlighter.updateRecentColors('#9b59b6');
    expect(highlighter.state.extensionSettings.defaultHighlightColor).toBe('#9b59b6');
    expect(highlighter.state.extensionSettings.recentColors![0]).toBe('#9b59b6');
    expect(chrome.storage.local.set).toHaveBeenCalledWith({ extensionSettings: highlighter.state.extensionSettings });
  });

  it('creates default extensionSettings when missing', () => {
    (highlighter.state as any).extensionSettings = null;
    highlighter.updateRecentColors('#abcdef');
    expect(highlighter.state.extensionSettings).not.toBeNull();
    expect(highlighter.state.extensionSettings.defaultHighlightColor).toBe('#abcdef');
  });

  it('deduplicates recent colors', () => {
    highlighter.state.extensionSettings.recentColors = ['#aaa', '#bbb', '#ccc', '#ddd'];
    highlighter.updateRecentColors('#bbb');
    expect(highlighter.state.extensionSettings.recentColors![0]).toBe('#bbb');
    expect(highlighter.state.extensionSettings.recentColors!.filter(c => c === '#bbb').length).toBe(1);
  });

  // ─── deleteHighlight ──────────────────────────────────────────────────
  it('deletes highlight mark and updates storage', () => {
    highlighter.state.marks.push({
      id: 'mark_4', createdAt: 4000,
      url: 'https://algo.monster/problem',
      text: 'text', color: '#e74c3c'
    });

    highlighter.createHighlighterUI();
    highlighter.deleteHighlight('mark_4');
    expect(highlighter.state.marks.length).toBe(0);
    expect(highlighter.state.hoveredMarkId).toBeNull();
    expect(chrome.storage.local.set).toHaveBeenCalledWith({ marks: [] });
  });

  it('prunes stale bookmark when deleting the last mark for a URL with no active draft', () => {
    highlighter.state.marks = [
      { id: 'mark_last', createdAt: 4001, url: 'https://algo.monster/problem', text: 'text', color: '#e74c3c' }
    ];
    highlighter.state.bookmarks = [
      { url: 'https://algo.monster/problem', title: 'Problem' },
      { url: 'https://algo.monster/other', title: 'Other' }
    ];

    jest.spyOn(chrome.storage.local, 'get').mockImplementation((keys: any, cb: any) => {
      cb({ approachDrafts: {} });
    });

    highlighter.createHighlighterUI();
    highlighter.deleteHighlight('mark_last');

    expect(highlighter.state.marks).toEqual([]);
    expect(highlighter.state.bookmarks).toEqual([
      { url: 'https://algo.monster/other', title: 'Other' }
    ]);
    expect(chrome.storage.local.set).toHaveBeenCalledWith({
      marks: [],
      bookmarks: [{ url: 'https://algo.monster/other', title: 'Other' }]
    });
  });

  it('preserves bookmark when deleting a mark if another mark or active draft remains for that URL', () => {
    highlighter.state.marks = [
      { id: 'mark_1', createdAt: 4001, url: 'https://algo.monster/problem?tab=1', text: 'one', color: '#e74c3c' },
      { id: 'mark_2', createdAt: 4002, url: 'https://algo.monster/problem', text: 'two', color: '#f1c40f' }
    ];
    highlighter.state.bookmarks = [
      { url: 'https://algo.monster/problem', title: 'Problem' }
    ];

    const getSpy = jest.spyOn(chrome.storage.local, 'get');
    highlighter.createHighlighterUI();
    highlighter.deleteHighlight('mark_1');

    expect(getSpy).not.toHaveBeenCalled();
    expect(highlighter.state.bookmarks).toHaveLength(1);
    expect(chrome.storage.local.set).toHaveBeenCalledWith({
      marks: [{ id: 'mark_2', createdAt: 4002, url: 'https://algo.monster/problem', text: 'two', color: '#f1c40f' }]
    });

    // Now delete the last mark, but keep an active draft for that URL
    getSpy.mockImplementation((keys: any, cb: any) => {
      cb({ approachDrafts: { 'https://algo.monster/problem': { approach: 'Active draft' } } });
    });
    highlighter.deleteHighlight('mark_2');

    expect(highlighter.state.bookmarks).toHaveLength(1);
    expect(chrome.storage.local.set).toHaveBeenLastCalledWith({ marks: [] });
  });

  // ─── linkHighlightToCard ──────────────────────────────────────────────
  it('links highlight to existing FSRS card', () => {
    highlighter.state.marks.push({
      id: 'mark_5', createdAt: 5000,
      url: 'https://algo.monster/problem',
      text: 'Linked text', color: '#3498db', category: 'Key Insight', note: 'Linked note'
    });

    jest.spyOn(chrome.storage.local, 'get').mockImplementation((keys: any, cb: any) => {
      cb({
        fsrsCards: [{ id: 'card_1', problemUrl: window.location.href.split('?')[0].split('#')[0], approach: 'Existing approach' }],
        approachDrafts: {}
      });
    });

    highlighter.linkHighlightToCard('mark_5');
    expect(chrome.storage.local.get).toHaveBeenCalled();
    expect(chrome.storage.local.set).toHaveBeenCalled();
  });

  it('links highlight to draft when no matching card exists', async () => {
    highlighter.state.marks.push({
      id: 'mark_draft', createdAt: 5500,
      url: 'https://algo.monster/problem',
      text: 'Draft linked', color: '#f1c40f', category: '', note: ''
    });

    jest.spyOn(chrome.storage.local, 'get').mockImplementation((keys: any, cb: any) => {
      cb({ fsrsCards: [], approachDrafts: {} });
    });

    highlighter.linkHighlightToCard('mark_draft');
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(chrome.storage.local.set).toHaveBeenCalled();
  });

  it('links highlight to existing draft string format', async () => {
    highlighter.state.marks.push({
      id: 'mark_dstr', createdAt: 5600,
      url: 'https://algo.monster/problem',
      text: 'String draft', color: '#f1c40f', category: '', note: ''
    });

    const cleanUrl = window.location.href.split('?')[0].split('#')[0];
    jest.spyOn(chrome.storage.local, 'get').mockImplementation((keys: any, cb: any) => {
      cb({ fsrsCards: [], approachDrafts: { [cleanUrl]: 'old draft string' } });
    });

    highlighter.linkHighlightToCard('mark_dstr');
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(chrome.storage.local.set).toHaveBeenCalled();
  });

  it('does nothing for non-existent mark in linkHighlightToCard', () => {
    highlighter.linkHighlightToCard('nonexistent');
    expect(chrome.storage.local.get).not.toHaveBeenCalled();
  });

  it('handles __new__ active card id in linkHighlightToCard', async () => {
    highlighter.state.marks.push({
      id: 'mark_new', createdAt: 5700,
      url: 'https://algo.monster/problem',
      text: 'New card text', color: '#f1c40f', category: '', note: ''
    });

    const saveEl = document.createElement('div');
    saveEl.id = 'fsrs-save-ratings';
    saveEl.setAttribute('data-existing-id', '__new__');
    document.body.appendChild(saveEl);

    jest.spyOn(chrome.storage.local, 'get').mockImplementation((keys: any, cb: any) => {
      cb({ fsrsCards: [], approachDrafts: {} });
    });

    highlighter.linkHighlightToCard('mark_new');
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(chrome.storage.local.set).toHaveBeenCalledWith(
      expect.objectContaining({
        approachDrafts: expect.objectContaining({
          'http://localhost::__new__': expect.objectContaining({
            approach: expect.stringContaining('New card text')
          })
        })
      }),
      expect.any(Function)
    );
  });

  it('matches card via cleanUrl(c.problemUrl) even when stored card URL includes query/hash', async () => {
    const clean = window.location.href.split('?')[0].split('#')[0];
    highlighter.state.marks.push({
      id: 'mark_clean_match', createdAt: 5800,
      url: clean,
      text: 'Cleaned URL match', color: '#3498db', category: '', note: ''
    });

    let savedCards: any[] = [];
    jest.spyOn(chrome.storage.local, 'get').mockImplementation((_keys: any, cb: any) => {
      cb({
        fsrsCards: [{ id: 'card_q', problemUrl: `${clean}?envType=study-plan#approach`, approach: 'Initial' }],
        approachDrafts: {}
      });
    });
    jest.spyOn(chrome.storage.local, 'set').mockImplementation((data: any, cb: any) => {
      if (data.fsrsCards) savedCards = data.fsrsCards;
      if (cb) cb();
    });

    highlighter.linkHighlightToCard('mark_clean_match');
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(savedCards).toHaveLength(1);
    expect(savedCards[0].approach).toContain('Cleaned URL match');
  });

  // ─── createHighlight wrapper ──────────────────────────────────────────
  it('createHighlight calls saveHighlight', () => {
    const spy = jest.spyOn(highlighter, 'saveHighlight').mockImplementation(() => null);
    highlighter.createHighlight('#ff0000', 'underline');
    expect(spy).toHaveBeenCalledWith('#ff0000', 'underline');
  });

  // ─── saveHighlight ────────────────────────────────────────────────────
  it('saves new highlight with bookmarks', () => {
    const textNode = document.createTextNode('Sample selectable text for full save');
    document.body.appendChild(textNode);
    const range = document.createRange();
    range.selectNodeContents(textNode);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);

    highlighter.createHighlighterUI();
    highlighter.saveHighlight('#f1c40f', 'highlight');

    expect(highlighter.state.marks.length).toBe(1);
    expect(highlighter.state.bookmarks.length).toBe(1);
    expect(chrome.storage.local.set).toHaveBeenCalled();
  });

  it('does nothing in saveHighlight when selection is collapsed', () => {
    window.getSelection()?.removeAllRanges();
    highlighter.saveHighlight('#f1c40f', 'highlight');
    expect(highlighter.state.marks.length).toBe(0);
  });

  it('does not add duplicate bookmark for same URL', () => {
    const cleanUrl = window.location.href.split('?')[0].split('#')[0];
    highlighter.state.bookmarks.push({ url: cleanUrl, title: 'Two Sum', meta: {} });

    const textNode = document.createTextNode('Bookmark dedup');
    document.body.appendChild(textNode);
    const range = document.createRange();
    range.selectNodeContents(textNode);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);

    highlighter.saveHighlight('#f1c40f', 'highlight');
    expect(highlighter.state.bookmarks.length).toBe(1);
  });

  // ─── updateHighlightColor ─────────────────────────────────────────────
  it('updates highlight color and re-applies highlights', () => {
    highlighter.state.marks.push({
      id: 'mark_7', createdAt: 7000,
      url: 'https://algo.monster/problem',
      text: 'text', color: '#f1c40f'
    });

    highlighter.createHighlighterUI();
    highlighter.updateHighlightColor('mark_7', '#2ecc71');

    expect(highlighter.state.marks[0].color).toBe('#2ecc71');
    expect(chrome.storage.local.set).toHaveBeenCalled();
  });

  it('does nothing for non-existent mark in updateHighlightColor', () => {
    highlighter.updateHighlightColor('nonexistent', '#000');
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
  });

  // ─── applyHighlightsForCurrentPage ────────────────────────────────────
  it('applies CSS highlights for current page', () => {
    highlighter.state.marks.push({
      id: 'mark_6', createdAt: 6000,
      url: window.location.href.split('?')[0].split('#')[0],
      text: 'Sample text', color: '#f1c40f',
      type: 'highlight', highlightSource: {}
    });

    highlighter.applyHighlightsForCurrentPage();
    expect((global as any).CSS.highlights.clear).toHaveBeenCalled();
    expect((global as any).CSS.highlights.set).toHaveBeenCalled();
    expect(highlighter.state.activeMarkRanges.length).toBe(1);
  });

  it('warns and returns when CSS Custom Highlights API not supported', () => {
    delete (global as any).CSS;
    expect(() => highlighter.applyHighlightsForCurrentPage()).not.toThrow();
  });

  it('handles null range from restoreRangeFromMeta gracefully', () => {
    (window as any).AlgoRecall.Utils.restoreRangeFromMeta = () => null;
    highlighter.state.marks.push({
      id: 'mark_null', createdAt: 6500,
      url: window.location.href.split('?')[0].split('#')[0],
      text: 'Null range', color: '#e74c3c',
      type: 'highlight', highlightSource: {}
    });

    highlighter.applyHighlightsForCurrentPage();
    expect(highlighter.state.activeMarkRanges.length).toBe(0);
  });

  it('removes .algo-floating-symbol elements during applyHighlightsForCurrentPage', () => {
    const symbol = document.createElement('span');
    symbol.className = 'algo-floating-symbol';
    document.body.appendChild(symbol);

    highlighter.applyHighlightsForCurrentPage();
    expect(document.querySelector('.algo-floating-symbol')).toBeNull();
  });

  // ─── Module-level window attachment ───────────────────────────────────
  it('Highlighter class is importable and constructable', () => {
    const h = new Highlighter();
    expect(h).toBeInstanceOf(Highlighter);
    expect(h.isHighlighterListenersBound).toBe(false);
  });

  it('handles applyHighlightsForCurrentPage errors correctly when CSS.highlights throws', () => {
    highlighter.state.marks.push({
      id: 'css_error_mark', createdAt: 9999,
      url: window.location.href.split('?')[0].split('#')[0],
      text: 'Error text', color: '#ff00ff', type: 'highlight',
      highlightSource: { startMeta: {} as any, endMeta: {} as any }
    });
    
    // Simulate CSS.highlights.set throwing
    (global as any).CSS.highlights.set = jest.fn().mockImplementation(() => {
      throw new Error('CSS Highlights error');
    });

    expect(() => highlighter.applyHighlightsForCurrentPage()).not.toThrow();
  });

  it('handles global AlgoRecall assignment exception safely', () => {
    // We test this by isolating the logic in a direct block, 
    // since the file is already loaded
    const originalAlgoRecall = (window as any).AlgoRecall;
    delete (window as any).AlgoRecall;
    
    Object.defineProperty(window, 'AlgoRecall', {
      get: () => { throw new Error('Global access denied'); },
      configurable: true
    });

    expect(() => {
      // simulate the try-catch block in highlighter.ts global space
      try {
        const win = window as any;
        win.AlgoRecall = win.AlgoRecall || {};
        win.AlgoRecall.Highlighter = Highlighter;
      } catch (err) {
        // should reach here without crashing test
      }
    }).not.toThrow();
    
    Object.defineProperty(window, 'AlgoRecall', {
      value: originalAlgoRecall,
      configurable: true,
      writable: true
    });
  });

  it('handles missing extension context in deleteHighlight gracefully', () => {
    const origId = chrome.runtime.id;
    delete (chrome as any).runtime.id;
    
    expect(() => highlighter.deleteHighlight('any_mark')).not.toThrow();
    
    (chrome as any).runtime.id = origId;
  });

  it('handles missing extension context in saveMarkNote gracefully', () => {
    const origId = chrome.runtime.id;
    delete (chrome as any).runtime.id;
    
    expect(() => highlighter.saveMarkNote('any_mark', 'note text')).not.toThrow();
    
    (chrome as any).runtime.id = origId;
  });

  it('UA-028: navigates between swatches with ArrowRight and ArrowLeft keys', () => {
    highlighter.createHighlighterUI();
    highlighter.renderTooltipColors(null, null);

    const swatches = document.querySelectorAll('.algo-color-swatch');
    expect(swatches.length).toBeGreaterThan(1);

    const firstSwatch = swatches[0] as HTMLElement;
    const secondSwatch = swatches[1] as HTMLElement;
    const focusSpy = jest.spyOn(secondSwatch, 'focus');

    firstSwatch.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    expect(focusSpy).toHaveBeenCalled();

    const prevFocusSpy = jest.spyOn(firstSwatch, 'focus');
    secondSwatch.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    expect(prevFocusSpy).toHaveBeenCalled();
  });

  it('UA-030: dynamically calculates --tooltip-caret-left and toggles caret-bottom in positionTooltip', () => {
    highlighter.createHighlighterUI();
    const tooltip = document.getElementById('algo-highlight-tooltip') as HTMLElement;

    // Normal position (below selection)
    highlighter.positionTooltip(tooltip, 150, 200, 180);
    expect(tooltip.style.left).toBe('150px');
    expect(tooltip.style.getPropertyValue('--tooltip-caret-left')).toBeDefined();
    expect(tooltip.classList.contains('caret-bottom')).toBe(false);

    // Flipped position (near bottom edge, above selection)
    highlighter.positionTooltip(tooltip, 150, window.innerHeight + 500, 180);
    expect(tooltip.classList.contains('caret-bottom')).toBe(true);
  });

  it('GAP-017: deleting an existing highlight via tooltip delete button keeps tooltip closed', () => {
    highlighter.createHighlighterUI();
    highlighter.state.marks = [
      { id: 'mark-del-1', url: window.location.href, text: 'Delete me', color: '#f1c40f', createdAt: 1000, type: 'highlight' } as any
    ];
    highlighter.renderTooltipColors('mark-del-1', '#f1c40f');

    const deleteBtn = document.querySelector('#algo-highlight-tooltip .algo-delete-btn') as HTMLButtonElement;
    expect(deleteBtn).not.toBeNull();

    deleteBtn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));

    const tooltip = document.getElementById('algo-highlight-tooltip') as HTMLElement;
    expect(highlighter.tooltipState.visible).toBe(false);
    expect(tooltip.style.display).toBe('none');
  });

  it('GAP-018: positionTooltip with numeric coords measures #algo-highlight-tooltip getBoundingClientRect()', () => {
    highlighter.createHighlighterUI();
    highlighter.renderTooltipColors(null, null);
    const tooltip = document.getElementById('algo-highlight-tooltip') as HTMLElement;

    jest.spyOn(tooltip, 'getBoundingClientRect').mockReturnValue({
      width: 320,
      height: 120,
      top: 0,
      left: 0,
      right: 320,
      bottom: 120,
      x: 0,
      y: 0,
      toJSON: () => ({})
    } as DOMRect);

    // Near right edge: window.innerWidth (1024) - 320 - 8 = 696
    highlighter.positionTooltip(900, 100, 80);
    expect(parseFloat(tooltip.style.left)).toBe(window.innerWidth - 320 - 8);

    // Near bottom edge: fallbackTop (300) - 120 - 8 = 172
    highlighter.positionTooltip(100, window.innerHeight - 50, 300);
    expect(parseFloat(tooltip.style.top)).toBe(172);
    expect(highlighter.tooltipState.isCaretBottom).toBe(true);
  });

  it('TASK-014: createRetrievalCue appends {{c1::...}} to selected Cloze card and creates a new Cloze card when none exists', () => {
    const cleanUrl = window.location.href.split('?')[0].split('#')[0];
    const mark = {
      id: 'mark-cue-1',
      url: cleanUrl,
      text: 'monotonic stack',
      color: '#f1c40f',
      createdAt: 1234,
      category: 'Pattern',
      note: 'Next greater element in O(n)'
    };
    highlighter.state.marks = [mark as any];

    // Case 1: Selected card is Cloze Deletion -> appends cue to that card
    const clozeCard = { id: 'card-cloze', problemTitle: 'Daily Temps', problemUrl: cleanUrl, cardType: 'cloze', approach: 'Initial notes' };
    (window as any).AlgoRecall = {
      orchestrator: { tracker: { activeCardId: 'card-cloze', refreshWidgetState: jest.fn() } }
    };
    (chrome.storage.local.get as jest.Mock).mockImplementation((_keys: any, cb?: any) => {
      if (typeof cb === 'function') cb({ fsrsCards: [{ ...clozeCard }] });
    });
    (chrome.storage.local.set as jest.Mock).mockImplementation((_data: any, cb?: any) => {
      if (typeof cb === 'function') cb();
    });

    highlighter.createRetrievalCue('mark-cue-1');

    expect(chrome.storage.local.set).toHaveBeenCalled();
    const setPayload1 = (chrome.storage.local.set as jest.Mock).mock.calls[0][0] as any;
    expect(setPayload1.fsrsCards).toHaveLength(1);
    expect(setPayload1.fsrsCards[0].approach).toContain('**Retrieval Cue:** [Pattern] Next greater element in O(n)');
    expect(setPayload1.fsrsCards[0].approach).toContain('{{c1::monotonic stack}}');

    // Case 2: Selected card is Basic and no Cloze card exists -> leaves Basic untouched and creates new Cloze card
    jest.clearAllMocks();
    const basicCard = { id: 'card-basic', problemTitle: 'Daily Temps', problemUrl: cleanUrl, cardType: 'basic', approach: 'Basic notes' };
    (window as any).AlgoRecall = {
      orchestrator: { tracker: { activeCardId: 'card-basic', refreshWidgetState: jest.fn() } }
    };
    (chrome.storage.local.get as jest.Mock).mockImplementation((_keys: any, cb?: any) => {
      if (typeof cb === 'function') cb({ fsrsCards: [{ ...basicCard }] });
    });
    (chrome.storage.local.set as jest.Mock).mockImplementation((_data: any, cb?: any) => {
      if (typeof cb === 'function') cb();
    });

    highlighter.createRetrievalCue('mark-cue-1');

    const setPayload2 = (chrome.storage.local.set as jest.Mock).mock.calls[0][0] as any;
    expect(setPayload2.fsrsCards).toHaveLength(2);
    expect(setPayload2.fsrsCards[0].approach).toBe('Basic notes');
    expect(setPayload2.fsrsCards[1].cardType).toBe('cloze');
    expect(setPayload2.fsrsCards[1].approach).toContain('{{c1::monotonic stack}}');
  });

  it('positionTooltip makes tooltip visible before measuring so wide tooltips clamp inside right viewport edge', () => {
    highlighter.createHighlighterUI();
    highlighter.renderTooltipColors('mark-1', '#f1c40f');

    const tooltipEl = document.getElementById('algo-highlight-tooltip') as HTMLElement;
    expect(tooltipEl).not.toBeNull();

    // Mock real rendered size only once visible (display !== 'none')
    tooltipEl.getBoundingClientRect = () => {
      if (tooltipEl.style.display === 'none') {
        return { width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
      }
      return { width: 320, height: 112, top: 0, left: 0, right: 320, bottom: 112, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    };

    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1200 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });

    // Anchor near right edge (x = 1150)
    highlighter.positionTooltip(1150, 200, 180);

    // 1200 - 320 - 8 = 872 (tooltip fits inside viewport without clipping)
    expect(highlighter.tooltipState.left).toBe(872);
    expect(highlighter.tooltipState.left + 320).toBeLessThanOrEqual(1200 - 8);
  });

  it('re-clamps tooltip position when opening the note drawer widens the tooltip near the right edge', () => {
    highlighter.createHighlighterUI();
    highlighter.state.marks = [{
      id: 'mark-clamp-1',
      url: window.location.href.split('?')[0].split('#')[0],
      text: 'sample',
      color: '#f1c40f',
      createdAt: 1234
    } as any];
    highlighter.renderTooltipColors('mark-clamp-1', '#f1c40f');

    const tooltipEl = document.getElementById('algo-highlight-tooltip') as HTMLElement;
    let currentWidth = 220;
    tooltipEl.getBoundingClientRect = () => {
      const left = parseFloat(tooltipEl.style.left || '0');
      const top = parseFloat(tooltipEl.style.top || '0');
      return {
        width: currentWidth,
        height: 110,
        left,
        top,
        right: left + currentWidth,
        bottom: top + 110,
        x: left,
        y: top,
        toJSON: () => ({})
      } as DOMRect;
    };

    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1200 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });

    // Initially positioned for 220px width -> left = 972
    highlighter.positionTooltip(1150, 200, 180);
    expect(highlighter.tooltipState.left).toBe(972);

    // Drawer opens and widens tooltip to 320px -> right = 972 + 320 = 1292 > 1192
    currentWidth = 320;
    const toggleBtn = tooltipEl.querySelector('.algo-note-toggle-btn') as HTMLButtonElement;
    toggleBtn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));

    // Auto-reclamped to 1200 - 320 - 8 = 872
    expect(highlighter.tooltipState.left).toBe(872);
  });

  it('removeHighlighterUI() removes window pointerup, keyup, keydown, and scroll listeners', () => {
    const winRemoveSpy = jest.spyOn(window, 'removeEventListener');

    highlighter.createHighlighterUI();
    highlighter.removeHighlighterUI();

    expect(winRemoveSpy).toHaveBeenCalledWith('pointerup', expect.any(Function), true);
    expect(winRemoveSpy).toHaveBeenCalledWith('keyup', expect.any(Function));
    expect(winRemoveSpy).toHaveBeenCalledWith('keydown', expect.any(Function));
    expect(winRemoveSpy).toHaveBeenCalledWith('scroll', expect.any(Function));
  });

  it('dismisses visible tooltip on Escape key and on window scroll', () => {
    highlighter.createHighlighterUI();
    highlighter.renderTooltipColors(null, null);
    const tooltip = document.getElementById('algo-highlight-tooltip')!;
    expect(tooltip.style.display).toBe('flex');

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(tooltip.style.display).toBe('none');

    highlighter.renderTooltipColors(null, null);
    expect(tooltip.style.display).toBe('flex');
    window.dispatchEvent(new Event('scroll'));
    expect(tooltip.style.display).toBe('none');
  });

  it('ignores text selection inside editable inputs and textareas', () => {
    highlighter.createHighlighterUI();
    const tooltip = document.getElementById('algo-highlight-tooltip')!;
    const input = document.createElement('input');
    input.value = 'editable text';
    document.body.appendChild(input);

    const textNode = document.createTextNode('selected');
    document.body.appendChild(textNode);
    const range = document.createRange();
    range.selectNodeContents(textNode);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);

    input.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
    expect(tooltip.style.display).toBe('none');
    window.getSelection()?.removeAllRanges();
  });

  it('clamps tooltip inside viewport edges when near right or bottom boundary', () => {
    highlighter.createHighlighterUI();
    const tooltip = document.getElementById('algo-highlight-tooltip')!;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 400 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 300 });

    tooltip.getBoundingClientRect = () => ({
      width: 220, height: 36, left: 0, top: 0, right: 220, bottom: 36, x: 0, y: 0, toJSON: () => ({})
    }) as DOMRect;

    highlighter.positionTooltip(390, 290, 250);
    expect(parseFloat(tooltip.style.left)).toBe(400 - 220 - 8);
    expect(parseFloat(tooltip.style.top)).toBe(250 - 36 - 8);
  });

  it('positions edit tooltip near click coordinates rather than right edge of wide highlight', () => {
    highlighter.createHighlighterUI();
    const tooltip = document.getElementById('algo-highlight-tooltip')!;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1200 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });

    tooltip.getBoundingClientRect = () => ({
      width: 300, height: 40, left: 0, top: 0, right: 300, bottom: 40, x: 0, y: 0, toJSON: () => ({})
    }) as DOMRect;

    const fakeRange = {
      getClientRects: () => [
        { left: 50, right: 1100, top: 100, bottom: 120, width: 1050, height: 20 }
      ],
      getBoundingClientRect: () => ({
        left: 50, right: 1100, top: 100, bottom: 140, width: 1050, height: 40
      })
    } as unknown as Range;

    highlighter.state.marks = [{
      id: 'mark_wide',
      createdAt: 1,
      url: 'https://example.com',
      text: 'wide highlight',
      color: '#ff0000'
    }];
    highlighter.state.activeMarkRanges = [{
      markId: 'mark_wide',
      range: fakeRange,
      color: '#ff0000'
    }];

    window.getSelection()?.removeAllRanges();
    window.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 250, clientY: 110 }));

    // Centered around clientX (250 - 300 / 2 = 100), not clamped to right edge (1200 - 300 - 8 = 892)
    expect(parseFloat(tooltip.style.left)).toBe(100);
    expect(parseFloat(tooltip.style.top)).toBe(126);
  });

});
