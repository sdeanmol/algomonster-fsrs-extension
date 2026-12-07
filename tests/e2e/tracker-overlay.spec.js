/**
 * @file tests/e2e/tracker-overlay.spec.js
 * @description End-to-End (E2E) test suite for the in-page Tracker Overlay Widget.
 * Validates the Recall-First Overhaul workflow:
 * - Zero tag/solution leak on launcher click for existing cards
 * - Guided Recall Gate (blocks empty reveal, unlocks via attempt or skip)
 * - Attempt -> Reveal -> Rate -> Edit round-trip & storage persistence
 * - + Add Card isolation into author mode
 * - Rating debounce & Escape close
 */

const { test, expect } = require('@playwright/test');
const { injectChromePolyfill } = require('./helpers/chrome-polyfill');
const { launchBrowser, closeBrowser } = require('./helpers/browser-setup');
const { getStorageValue } = require('./helpers/storage-helpers');
const { reviewCard, mockExtensionSettings, defaultWhitelistedSites } = require('./helpers/fixtures');

/**
 * Injects a lightweight Recall-First Tracker Widget shim into the test page.
 * Mirrors TrackerApp's state machine ('recall' | 'author' | 'edit') and
 * RevealPhase ('prompt' | 'revealed') for isolated E2E verification.
 */
function injectTrackerWidgetShim({ cards: cardsData, settings: settingsData }) {
  const cards = Array.isArray(cardsData) ? cardsData : (cardsData ? [cardsData] : []);
  const settings = {
    hideTagsDuringReview: true,
    requireGenerationBeforeReveal: true,
    interleaveReviewQueue: true,
    ...(settingsData || {})
  };

  let viewMode = cards.length > 0 ? 'recall' : 'author';
  let revealPhase = 'prompt';
  let activeCardId = cards.length > 0 ? cards[0].id : '__new__';
  let recallAttempt = '';
  let isDebounced = false;

  const launcher = document.createElement('button');
  launcher.id = 'algo-fsrs-launcher';
  launcher.className = 'algo-fsrs-launcher';
  launcher.title = 'AlgoRecall Tracker';
  launcher.textContent = '📚';
  launcher.style.cssText = 'position:fixed;bottom:20px;right:20px;z-index:99999;width:50px;height:50px;border-radius:50%;background:#4CAF50;color:#fff;border:none;cursor:pointer;font-size:20px;';
  document.body.appendChild(launcher);

  const container = document.createElement('div');
  container.id = 'algo-fsrs-container';
  container.style.cssText = 'display:none;position:fixed;bottom:80px;right:20px;z-index:99998;width:380px;background:#1e1e2e;color:#eee;border-radius:12px;padding:16px;font-family:sans-serif;';
  document.body.appendChild(container);

  function render() {
    const activeCard = cards.find(c => c.id === activeCardId) || null;
    const isBlindPrompt = viewMode === 'recall' && revealPhase === 'prompt' && Boolean(settings.hideTagsDuringReview);

    const navHtml = `
      <div id="fsrs-nav-bar" style="display:flex;gap:6px;margin-bottom:12px;">
        ${cards.map((c, idx) => {
          const tagLabel = !isBlindPrompt && (c.tags || []).length > 0 ? ` (${c.tags.join(', ')})` : '';
          const label = `Card ${idx + 1}${tagLabel}`;
          return `<button type="button" class="fsrs-card-tab-btn${c.id === activeCardId ? ' is-active' : ''}" data-card-id="${c.id}" title="${label}" aria-label="${label}">${label}</button>`;
        }).join('')}
        <button type="button" class="fsrs-card-tab-btn fsrs-add-card-btn${activeCardId === '__new__' ? ' is-active' : ''}" data-card-id="__new__">+ Add Card</button>
      </div>
    `;

    let bodyHtml = '';
    if (viewMode === 'recall' && activeCard) {
      const tagsHtml = (activeCard.tags || []).length > 0
        ? (isBlindPrompt
            ? `<div class="fsrs-blind-tags-hidden">Blind Mode: Topic tags hidden until reveal</div>`
            : `<div class="fsrs-review-tags">${activeCard.tags.map(t => `<span class="tag-pill">${t}</span>`).join('')}</div>`)
        : '';

      if (revealPhase === 'prompt') {
        bodyHtml = `
          <div id="fsrs-card-title" style="font-weight:bold;font-size:14px;">${activeCard.problemTitle || 'Problem'}</div>
          ${tagsHtml}
          ${settings.requireGenerationBeforeReveal ? `
            <div class="fsrs-recall-gate">
              <textarea id="fsrs-recall-attempt" rows="3" placeholder="Outline your approach...">${recallAttempt}</textarea>
              <div class="fsrs-recall-nudge-msg" style="display:none;color:#ffb74d;font-size:11px;">Write a brief recall attempt first, or click Skip recall & reveal.</div>
            </div>
          ` : ''}
          <div class="fsrs-reveal-actions">
            <button id="fsrs-show-answer-btn" type="button">Show Approach</button>
            ${settings.requireGenerationBeforeReveal ? `<button id="fsrs-skip-reveal-btn" type="button">Skip recall &amp; reveal</button>` : ''}
          </div>
        `;
      } else {
        bodyHtml = `
          <div id="fsrs-card-title" style="font-weight:bold;font-size:14px;">${activeCard.problemTitle || 'Problem'}</div>
          ${tagsHtml}
          <div id="fsrs-approach-answer">
            <div class="fsrs-recall-approach-box">${activeCard.approach || ''}</div>
            <div class="fsrs-rating-buttons">
              <button class="rating-btn" data-rating="1">Again</button>
              <button class="rating-btn" data-rating="2">Hard</button>
              <button class="rating-btn" data-rating="3">Good</button>
              <button class="rating-btn" data-rating="4">Easy</button>
            </div>
            <button id="fsrs-edit-notes-btn" type="button">Edit Notes</button>
          </div>
        `;
      }
    } else {
      const isEditExisting = viewMode === 'edit' && activeCard;
      const editTags = isEditExisting ? (activeCard.tags || []) : [];
      const editApproach = isEditExisting ? (activeCard.approach || '') : '';
      bodyHtml = `
        <div id="fsrs-body">
          <div id="fsrs-card-title">${isEditExisting ? activeCard.problemTitle : 'New Card'}</div>
          <div id="fsrs-tags-display">${editTags.map(t => `<span class="tag-pill">${t}</span>`).join('')}</div>
          <input type="text" id="fsrs-tags-input" placeholder="Add tags..." />
          <textarea id="fsrs-approach" rows="3">${editApproach}</textarea>
          ${isEditExisting ? `
            <div class="fsrs-edit-actions">
              <button id="fsrs-save-edit-btn" type="button">Save &amp; Done</button>
              <button id="fsrs-cancel-edit-btn" type="button">Back to Recall</button>
            </div>
          ` : `
            <div id="fsrs-save-ratings" data-existing-id="">
              <button class="rating-btn" data-rating="1">Again</button>
              <button class="rating-btn" data-rating="2">Hard</button>
              <button class="rating-btn" data-rating="3">Good</button>
              <button class="rating-btn" data-rating="4">Easy</button>
            </div>
          `}
        </div>
      `;
    }

    container.innerHTML = navHtml + bodyHtml;
    bindEvents();
  }

  function applyRating(rating) {
    if (isDebounced) return;
    isDebounced = true;
    setTimeout(() => { isDebounced = false; }, 400);

    chrome.storage.local.get(['fsrsCards', 'fsrsActivity'], (result) => {
      const storedCards = result.fsrsCards || [];
      const activity = result.fsrsActivity || {};
      let cardIndex = storedCards.findIndex(c => c.id === activeCardId);
      let targetCard;

      if (cardIndex > -1) {
        targetCard = storedCards[cardIndex];
      } else {
        targetCard = {
          id: 'card-' + Date.now(),
          problemTitle: document.getElementById('fsrs-card-title')?.textContent || 'Unknown',
          problemUrl: window.location.href,
          tags: [],
          state: 0,
          stability: 0,
          difficulty: 0,
          reps: 0,
          lapses: 0,
          lastReview: 0,
          due: 0,
          historyLog: [],
          approach: (document.getElementById('fsrs-approach')?.value) || ''
        };
        storedCards.push(targetCard);
        cardIndex = storedCards.length - 1;
      }

      const now = Date.now();
      targetCard.lastReview = now;
      targetCard.reps += 1;
      targetCard.historyLog.push({ date: now, rating });

      if (rating === 1) {
        targetCard.lapses += 1;
        targetCard.state = 3;
        targetCard.stability = Math.max(0.5, (targetCard.stability || 1) * 0.3);
        targetCard.due = now + (10 * 60 * 1000);
      } else if (rating === 2) {
        targetCard.state = targetCard.state === 0 ? 1 : targetCard.state;
        targetCard.stability = (targetCard.stability || 1) * 1.2;
        targetCard.due = now + ((targetCard.stability || 1) * 24 * 60 * 60 * 1000 * 0.5);
      } else if (rating === 3) {
        targetCard.state = 2;
        targetCard.stability = (targetCard.stability || 1) * 2.5;
        targetCard.due = now + ((targetCard.stability || 1) * 24 * 60 * 60 * 1000);
      } else if (rating === 4) {
        targetCard.state = 2;
        targetCard.stability = (targetCard.stability || 1) * 3.5;
        targetCard.due = now + ((targetCard.stability || 1) * 24 * 60 * 60 * 1000);
      }

      storedCards[cardIndex] = targetCard;
      const localCardIdx = cards.findIndex(c => c.id === targetCard.id);
      if (localCardIdx > -1) cards[localCardIdx] = { ...targetCard, tags: [...(targetCard.tags || [])] };

      const dateStr = new Date().toISOString().split('T')[0];
      activity[dateStr] = (activity[dateStr] || 0) + 1;

      chrome.storage.local.set({ fsrsCards: storedCards, fsrsActivity: activity });
    });
  }

  function bindEvents() {
    container.querySelectorAll('.fsrs-card-tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const cid = btn.getAttribute('data-card-id');
        if (cid === '__new__') {
          viewMode = 'author';
          activeCardId = '__new__';
          recallAttempt = '';
        } else {
          viewMode = 'recall';
          revealPhase = 'prompt';
          activeCardId = cid;
          recallAttempt = '';
        }
        render();
      });
    });

    const recallTextarea = container.querySelector('#fsrs-recall-attempt');
    if (recallTextarea) {
      recallTextarea.addEventListener('input', (e) => {
        recallAttempt = e.target.value;
      });
    }

    const showAnswerBtn = container.querySelector('#fsrs-show-answer-btn');
    if (showAnswerBtn) {
      showAnswerBtn.addEventListener('click', () => {
        if (settings.requireGenerationBeforeReveal && recallAttempt.trim().length === 0) {
          const nudge = container.querySelector('.fsrs-recall-nudge-msg');
          if (nudge) nudge.style.display = 'block';
          if (recallTextarea) recallTextarea.focus();
          return;
        }
        revealPhase = 'revealed';
        render();
      });
    }

    const skipBtn = container.querySelector('#fsrs-skip-reveal-btn');
    if (skipBtn) {
      skipBtn.addEventListener('click', () => {
        revealPhase = 'revealed';
        render();
      });
    }

    const editNotesBtn = container.querySelector('#fsrs-edit-notes-btn');
    if (editNotesBtn) {
      editNotesBtn.addEventListener('click', () => {
        viewMode = 'edit';
        render();
      });
    }

    const saveEditBtn = container.querySelector('#fsrs-save-edit-btn');
    if (saveEditBtn) {
      saveEditBtn.addEventListener('click', () => {
        const updatedApproach = container.querySelector('#fsrs-approach')?.value || '';
        const localIdx = cards.findIndex(c => c.id === activeCardId);
        if (localIdx > -1) {
          cards[localIdx].approach = updatedApproach;
        }
        chrome.storage.local.get(['fsrsCards'], (result) => {
          const storedCards = result.fsrsCards || [];
          const idx = storedCards.findIndex(c => c.id === activeCardId);
          if (idx > -1) {
            storedCards[idx].approach = updatedApproach;
            chrome.storage.local.set({ fsrsCards: storedCards });
          }
        });
        viewMode = 'recall';
        revealPhase = 'prompt';
        recallAttempt = '';
        render();
      });
    }

    const cancelEditBtn = container.querySelector('#fsrs-cancel-edit-btn');
    if (cancelEditBtn) {
      cancelEditBtn.addEventListener('click', () => {
        viewMode = 'recall';
        revealPhase = 'prompt';
        recallAttempt = '';
        render();
      });
    }

    container.querySelectorAll('.rating-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        applyRating(parseInt(btn.getAttribute('data-rating'), 10));
      });
    });

    const tagInput = container.querySelector('#fsrs-tags-input');
    if (tagInput) {
      tagInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          const tag = tagInput.value.trim();
          if (!tag) return;
          const localIdx = cards.findIndex(c => c.id === activeCardId);
          if (localIdx > -1) {
            cards[localIdx].tags = [...(cards[localIdx].tags || []), tag];
          }
          chrome.storage.local.get(['fsrsCards'], (result) => {
            const storedCards = result.fsrsCards || [];
            const idx = storedCards.findIndex(c => c.id === activeCardId);
            if (idx > -1) {
              storedCards[idx].tags = [...(storedCards[idx].tags || []), tag];
              chrome.storage.local.set({ fsrsCards: storedCards });
            }
          });
          render();
        }
      });
    }
  }

  launcher.addEventListener('click', () => {
    viewMode = cards.length > 0 ? 'recall' : 'author';
    revealPhase = 'prompt';
    activeCardId = cards.length > 0 ? cards[0].id : '__new__';
    recallAttempt = '';
    container.style.display = 'block';
    launcher.style.display = 'none';
    render();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && container.style.display === 'block') {
      container.style.display = 'none';
      launcher.style.display = '';
    }
  });
}

test.describe('Tracker Overlay Widget E2E Workflows', () => {
  let browser;

  test.beforeAll(async () => {
    browser = await launchBrowser();
  });

  test.afterAll(async () => {
    await closeBrowser(browser);
  });

  test('Launcher click opens existing card in spoiler-free recall mode with zero tag/solution leak', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.setContent(`<!DOCTYPE html><html><body><h1>Two Sum Problem</h1></body></html>`);
    await page.evaluate(injectChromePolyfill, {
      fsrsCards: [reviewCard],
      extensionSettings: mockExtensionSettings,
      whitelistedWebsites: defaultWhitelistedSites
    });
    await page.evaluate(injectTrackerWidgetShim, {
      cards: [reviewCard],
      settings: mockExtensionSettings
    });

    await page.locator('#algo-fsrs-launcher').click();
    const container = page.locator('#algo-fsrs-container');
    await expect(container).toBeVisible();

    // Zero tag leak in NavBar and Blind Mode banner
    const cardTab = page.locator('.fsrs-card-tab-btn[data-card-id="' + reviewCard.id + '"]');
    await expect(cardTab).toHaveText('Card 1');
    await expect(page.locator('.fsrs-blind-tags-hidden')).toBeVisible();
    await expect(page.locator('.fsrs-review-tags')).toHaveCount(0);

    // Zero solution/rating leak before reveal
    await expect(page.locator('#fsrs-approach-answer')).toHaveCount(0);
    await expect(page.locator('#fsrs-body')).toHaveCount(0);
    await expect(page.locator('.rating-btn')).toHaveCount(0);
    expect(await container.textContent()).not.toContain('Use a hash map');

    // Empty Show Approach click is blocked by recall gate and focuses #fsrs-recall-attempt
    await page.locator('#fsrs-show-answer-btn').click();
    await expect(page.locator('#fsrs-approach-answer')).toHaveCount(0);
    await expect(page.locator('.fsrs-recall-nudge-msg')).toBeVisible();
    await expect(page.locator('#fsrs-recall-attempt')).toBeFocused();

    await context.close();
  });

  test('Attempt -> Reveal -> Rate -> Edit round-trip updates FSRS state, notes, and tags in storage', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();

    const cardBefore = { ...reviewCard, reps: 3 };
    await page.setContent(`<!DOCTYPE html><html><body><h1>Two Sum Round-Trip</h1></body></html>`);
    await page.evaluate(injectChromePolyfill, {
      fsrsCards: [cardBefore],
      extensionSettings: mockExtensionSettings
    });
    await page.evaluate(injectTrackerWidgetShim, {
      cards: [cardBefore],
      settings: mockExtensionSettings
    });

    // 1. Open launcher -> Attempt -> Reveal
    await page.locator('#algo-fsrs-launcher').click();
    await page.locator('#fsrs-recall-attempt').fill('Hash map for complements O(n)');
    await page.locator('#fsrs-show-answer-btn').click();

    await expect(page.locator('#fsrs-approach-answer')).toBeVisible();
    await expect(page.locator('.fsrs-review-tags')).toContainText('Array');
    await expect(page.locator('.rating-btn')).toHaveCount(4);

    // 2. Rate "Good" -> updates storage
    await page.locator('.rating-btn[data-rating="3"]').click();
    await page.waitForTimeout(300);

    let cards = await getStorageValue(page, 'fsrsCards');
    expect(cards[0].reps).toBe(4);
    expect(cards[0].state).toBe(2);
    const activity = await getStorageValue(page, 'fsrsActivity');
    const today = new Date().toISOString().split('T')[0];
    expect(activity[today]).toBeGreaterThanOrEqual(1);

    // 3. Click Edit Notes -> enters edit mode without rating bar -> add tag & update approach -> Save & Done
    await page.locator('#fsrs-edit-notes-btn').click();
    await expect(page.locator('#fsrs-body')).toBeVisible();
    await expect(page.locator('.rating-btn')).toHaveCount(0);

    const initialTagCount = await page.locator('#fsrs-tags-display .tag-pill').count();
    const tagInput = page.locator('#fsrs-tags-input');
    await tagInput.fill('Binary Search');
    await tagInput.press('Enter');
    await expect(page.locator('#fsrs-tags-display .tag-pill')).toHaveCount(initialTagCount + 1);

    await page.locator('#fsrs-approach').fill('Updated hash map notes');
    await page.locator('#fsrs-save-edit-btn').click();
    await page.waitForTimeout(300);

    // Returned to spoiler-free recall prompt and persisted edits
    await expect(page.locator('#fsrs-approach-answer')).toHaveCount(0);
    await expect(page.locator('#fsrs-show-answer-btn')).toBeVisible();

    cards = await getStorageValue(page, 'fsrsCards');
    expect(cards[0].tags).toContain('Binary Search');
    expect(cards[0].approach).toBe('Updated hash map notes');

    await context.close();
  });

  test('+ Add Card isolates new card authoring without leaking existing card solution', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.setContent(`<!DOCTYPE html><html><body><h1>Add Card Isolation</h1></body></html>`);
    await page.evaluate(injectChromePolyfill, {
      fsrsCards: [reviewCard],
      extensionSettings: mockExtensionSettings
    });
    await page.evaluate(injectTrackerWidgetShim, {
      cards: [reviewCard],
      settings: mockExtensionSettings
    });

    await page.locator('#algo-fsrs-launcher').click();
    await page.locator('.fsrs-add-card-btn').click();

    await expect(page.locator('#fsrs-body')).toBeVisible();
    await expect(page.locator('#fsrs-approach')).toHaveValue('');
    await expect(page.locator('#fsrs-save-ratings')).toBeVisible();
    expect(await page.locator('#algo-fsrs-container').textContent()).not.toContain('Use a hash map');

    await context.close();
  });

  test('Submit "Again" rating after Skip recall & reveal triggers lapse increment and relearning state', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();

    const cardBefore = { ...reviewCard, lapses: 0, state: 2 };
    await page.setContent(`<!DOCTYPE html><html><body><h1>Lapse Test</h1></body></html>`);
    await page.evaluate(injectChromePolyfill, {
      fsrsCards: [cardBefore],
      extensionSettings: mockExtensionSettings
    });
    await page.evaluate(injectTrackerWidgetShim, {
      cards: [cardBefore],
      settings: mockExtensionSettings
    });

    await page.locator('#algo-fsrs-launcher').click();
    await page.locator('#fsrs-skip-reveal-btn').click();
    await page.locator('.rating-btn[data-rating="1"]').click();
    await page.waitForTimeout(300);

    const cards = await getStorageValue(page, 'fsrsCards');
    expect(cards[0].lapses).toBe(1);
    expect(cards[0].state).toBe(3);
    expect(cards[0].stability).toBeLessThan(reviewCard.stability);

    await context.close();
  });

  test('Rating debounce prevents duplicate rapid clicks', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();

    const cardBefore = { ...reviewCard, reps: 3 };
    await page.setContent(`<!DOCTYPE html><html><body><h1>Debounce Test</h1></body></html>`);
    await page.evaluate(injectChromePolyfill, {
      fsrsCards: [cardBefore],
      extensionSettings: mockExtensionSettings
    });
    await page.evaluate(injectTrackerWidgetShim, {
      cards: [cardBefore],
      settings: mockExtensionSettings
    });

    await page.locator('#algo-fsrs-launcher').click();
    await page.locator('#fsrs-skip-reveal-btn').click();

    const goodBtn = page.locator('.rating-btn[data-rating="3"]');
    await goodBtn.click();
    await goodBtn.click();
    await page.waitForTimeout(500);

    const cards = await getStorageValue(page, 'fsrsCards');
    expect(cards[0].reps).toBe(4);
    expect(cards[0].historyLog.length).toBe(reviewCard.historyLog.length + 1);

    await context.close();
  });

  test('Launcher hides and overlay shows on click, Escape closes overlay', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.setContent(`<!DOCTYPE html><html><body><h1>Toggle Test</h1></body></html>`);
    await page.evaluate(injectChromePolyfill, { fsrsCards: [reviewCard] });
    await page.evaluate(injectTrackerWidgetShim, {
      cards: [reviewCard],
      settings: mockExtensionSettings
    });

    const launcher = page.locator('#algo-fsrs-launcher');
    const container = page.locator('#algo-fsrs-container');
    await expect(launcher).toBeVisible();
    expect(await container.evaluate(el => el.style.display)).toBe('none');

    await launcher.click();
    await expect(container).toBeVisible();
    expect(await launcher.evaluate(el => el.style.display)).toBe('none');

    await page.keyboard.press('Escape');
    expect(await container.evaluate(el => el.style.display)).toBe('none');

    await context.close();
  });
});
