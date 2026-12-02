/**
 * @file tests/e2e/drafts.spec.js
 * @description End-to-End (E2E) Playwright test suite for:
 *   1. Settings Data, Backup & Anki tab: removal of red-boxed unsaved-drafts warning/Clear Drafts
 *      banner and presence/navigation of `#settings-view-drafts-btn`.
 *   2. Standalone Saved Approach Drafts page (`features/tracker/drafts/drafts.html`):
 *      rendering saved drafts, search filtering, multi-select filtering (`FILTER BY TAG`,
 *      `STATUS`, `PLATFORM`) and combinations, strict exclusion of `FSRS STATE` and `SORT BY`,
 *      delete draft persistence, empty/no-match states, safe rendering of long text & special chars,
 *      live `chrome.storage.onChanged` updates, and `Edit in Fullscreen` routing.
 */

const { test, expect } = require('@playwright/test');
const { injectChromePolyfill } = require('./helpers/chrome-polyfill');
const { launchBrowser, closeBrowser, buildFileUrl } = require('./helpers/browser-setup');
const { getStorageValue } = require('./helpers/storage-helpers');

const NOW = Date.now();

const sampleBookmarks = [
  {
    url: 'https://leetcode.com/problems/two-sum/',
    title: 'Two Sum',
    addedAt: NOW - 100000
  },
  {
    url: 'https://algo.monster/problems/sliding_window_intro',
    title: 'Sliding Window Intro',
    addedAt: NOW - 90000
  }
];

const sampleCards = [
  {
    id: 'card-1',
    problemTitle: 'Merge Intervals',
    problemUrl: 'https://leetcode.com/problems/merge-intervals/',
    tags: ['Intervals', 'Sorting'],
    state: 2,
    stability: 10,
    difficulty: 5,
    reps: 2,
    lapses: 0,
    lastReview: NOW - 50000,
    historyLog: []
  }
];

const sampleTagRegistry = [
  { id: 'tag-hash', name: 'Hash Map' },
  { id: 'tag-sw', name: 'Sliding Window' },
  { id: 'tag-intervals', name: 'Intervals' }
];

const sampleDrafts = {
  'https://leetcode.com/problems/two-sum/': {
    approach: 'Use a hash map to store complements for O(n) lookup.',
    timeComplexity: 'O(n)',
    spaceComplexity: 'O(n)',
    triggerCue: 'Find pair summing to target',
    tags: ['tag-hash'],
    updatedAt: NOW - 1000
  },
  'https://algo.monster/problems/sliding_window_intro': {
    approach: 'Expand right pointer and shrink left pointer when constraint is violated.',
    timeComplexity: 'O(n)',
    spaceComplexity: 'O(1)',
    mentalModel: 'Two pointers bounding a valid window',
    tags: ['tag-sw'],
    updatedAt: NOW - 2000
  },
  'https://leetcode.com/problems/merge-intervals/::__new__': {
    approach: '',
    timeComplexity: 'O(n log n)',
    spaceComplexity: 'O(n)',
    plainSummary: 'Sort intervals by start time then merge overlaps.',
    tags: ['tag-intervals'],
    updatedAt: NOW - 3000
  }
};

/**
 * Helper to select an option inside a MultiSelect component by its wrapper ID and option label.
 */
async function selectMultiSelectOption(page, wrapperId, optionLabel) {
  const wrapper = page.locator(`#${wrapperId}`);
  await wrapper.locator('.multi-select-trigger').click();
  const dropdown = wrapper.locator('.multi-select-dropdown');
  await expect(dropdown).toBeVisible();
  await dropdown.locator('.multi-select-option', { hasText: optionLabel }).locator('input[type="checkbox"]').check();
  // Close dropdown by pressing Escape on wrapper or clicking outside
  await page.locator('#page-title').click();
}

test.describe('Settings Data Tab & Saved Approach Drafts Page E2E', () => {
  let browser;

  test.beforeAll(async () => {
    browser = await launchBrowser();
  });

  test.afterAll(async () => {
    await closeBrowser(browser);
  });

  test('Settings Data, Backup & Anki tab removes Clear Drafts banner and provides View Drafts button', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.addInitScript(injectChromePolyfill, {
      approachDrafts: sampleDrafts,
      bookmarks: sampleBookmarks,
      fsrsCards: sampleCards
    });

    // Spy on chrome.tabs.create calls
    await page.addInitScript(() => {
      window.__createdTabs = [];
      const origCreate = window.chrome.tabs.create;
      window.chrome.tabs.create = (opts, cb) => {
        window.__createdTabs.push(opts);
        return origCreate(opts, cb);
      };
    });

    await page.goto(buildFileUrl('features/common/settings/settings.html'));

    // Navigate to Data, Backup & Anki tab
    await page.locator('[data-tab="data"]').click();

    // Red-boxed warning banner and Clear Drafts button must be removed
    await expect(page.locator('#settings-unsaved-drafts-warning')).toHaveCount(0);
    await expect(page.locator('#settings-clear-drafts-btn')).toHaveCount(0);

    // View Drafts button and summary must be present
    const summary = page.locator('#settings-drafts-summary');
    await expect(summary).toBeVisible();
    await expect(summary).toContainText('3 saved approach drafts');

    const viewDraftsBtn = page.locator('#settings-view-drafts-btn');
    await expect(viewDraftsBtn).toBeVisible();
    await viewDraftsBtn.click();

    const createdTabs = await page.evaluate(() => window.__createdTabs);
    expect(createdTabs.length).toBe(1);
    expect(createdTabs[0].url).toContain('features/tracker/drafts/drafts.html');

    await context.close();
  });

  test('Drafts page renders saved drafts and strictly excludes FSRS STATE and SORT BY', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.addInitScript(injectChromePolyfill, {
      approachDrafts: sampleDrafts,
      bookmarks: sampleBookmarks,
      fsrsCards: sampleCards,
      tagRegistry: sampleTagRegistry
    });

    await page.goto(buildFileUrl('features/tracker/drafts/drafts.html'));

    await expect(page.locator('#page-title')).toHaveText('Saved Approach Drafts');
    await expect(page.locator('#page-subtitle')).toContainText('3 saved approach drafts');

    const cards = page.locator('.draft-card');
    await expect(cards).toHaveCount(3);

    // Verify titles, platform badges, and New Card Slot badge
    await expect(page.locator('.draft-card', { hasText: 'Two Sum' })).toContainText('LeetCode');
    await expect(page.locator('.draft-card', { hasText: 'Sliding Window Intro' })).toContainText('AlgoMonster');
    await expect(page.locator('.draft-card', { hasText: 'Merge Intervals' })).toContainText('New Card Slot');

    // Verify filter controls present
    await expect(page.locator('#search-input')).toBeVisible();
    await expect(page.locator('#title-select')).toBeVisible();
    await expect(page.locator('#status-select')).toBeVisible();
    await expect(page.locator('#platform-select')).toBeVisible();

    // Verify FSRS STATE and SORT BY are strictly NOT present
    await expect(page.locator('#state-select')).toHaveCount(0);
    await expect(page.locator('#sort-select')).toHaveCount(0);
    const bodyText = await page.locator('body').innerText();
    expect(bodyText.toUpperCase()).not.toContain('FSRS STATE');
    expect(bodyText.toUpperCase()).not.toContain('SORT BY');

    await context.close();
  });

  test('Search bar filters by title, URL, tags, and approach text', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.addInitScript(injectChromePolyfill, {
      approachDrafts: sampleDrafts,
      bookmarks: sampleBookmarks,
      fsrsCards: sampleCards,
      tagRegistry: sampleTagRegistry
    });

    await page.goto(buildFileUrl('features/tracker/drafts/drafts.html'));
    const searchInput = page.locator('#search-input');

    // Filter by title
    await searchInput.fill('Two Sum');
    await expect(page.locator('.draft-card')).toHaveCount(1);
    await expect(page.locator('.draft-card').first()).toContainText('Two Sum');

    // Filter by URL
    await searchInput.fill('sliding_window_intro');
    await expect(page.locator('.draft-card')).toHaveCount(1);
    await expect(page.locator('.draft-card').first()).toContainText('Sliding Window Intro');

    // Filter by hydrated tag name
    await searchInput.fill('Intervals');
    await expect(page.locator('.draft-card')).toHaveCount(1);
    await expect(page.locator('.draft-card').first()).toContainText('Merge Intervals');

    // Filter by approach text
    await searchInput.fill('shrink left pointer');
    await expect(page.locator('.draft-card')).toHaveCount(1);
    await expect(page.locator('.draft-card').first()).toContainText('Sliding Window Intro');

    // Clear filters
    await page.locator('#clear-filters-btn').click();
    await expect(page.locator('.draft-card')).toHaveCount(3);

    await context.close();
  });

  test('Multi-select filters (Drafts/Title, STATUS, PLATFORM) filter accurately and combine with search', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.addInitScript(injectChromePolyfill, {
      approachDrafts: sampleDrafts,
      bookmarks: sampleBookmarks,
      fsrsCards: sampleCards,
      tagRegistry: sampleTagRegistry
    });

    await page.goto(buildFileUrl('features/tracker/drafts/drafts.html'));

    // 1. Platform filter: LeetCode (matches Two Sum + Merge Intervals)
    await selectMultiSelectOption(page, 'platform-select', 'LeetCode');
    await expect(page.locator('.draft-card')).toHaveCount(2);

    // 2. Combine with Status filter: New Card Slot (narrows to Merge Intervals)
    await selectMultiSelectOption(page, 'status-select', 'New Card Slot');
    await expect(page.locator('.draft-card')).toHaveCount(1);
    await expect(page.locator('.draft-card').first()).toContainText('Merge Intervals');

    // 3. Combine with Drafts (Title) filter: Merge Intervals (still Merge Intervals)
    await selectMultiSelectOption(page, 'title-select', 'Merge Intervals');
    await expect(page.locator('.draft-card')).toHaveCount(1);

    // 4. Combine with Search query that does not match Merge Intervals -> No Matching Drafts
    await page.locator('#search-input').fill('Two Sum');
    await expect(page.locator('.draft-card')).toHaveCount(0);
    await expect(page.locator('#drafts-empty-state')).toBeVisible();
    await expect(page.locator('#drafts-empty-state')).toContainText('No Matching Drafts');

    // 5. Empty state Clear Filters button resets everything
    await page.locator('#empty-clear-filters-btn').click();
    await expect(page.locator('.draft-card')).toHaveCount(3);

    // 6. Metadata Only status filter
    await selectMultiSelectOption(page, 'status-select', 'Metadata Only');
    await expect(page.locator('.draft-card')).toHaveCount(1);
    await expect(page.locator('.draft-card').first()).toContainText('Merge Intervals');

    await context.close();
  });

  test('Delete draft updates UI list and chrome.storage.local', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.addInitScript(injectChromePolyfill, {
      approachDrafts: sampleDrafts,
      bookmarks: sampleBookmarks,
      fsrsCards: sampleCards,
      tagRegistry: sampleTagRegistry
    });

    await page.goto(buildFileUrl('features/tracker/drafts/drafts.html'));
    await expect(page.locator('.draft-card')).toHaveCount(3);

    const twoSumCard = page.locator('.draft-card', { hasText: 'Two Sum' });
    await twoSumCard.locator('.draft-delete-btn').click();

    await expect(page.locator('.draft-card')).toHaveCount(2);
    await expect(page.locator('.draft-card', { hasText: 'Two Sum' })).toHaveCount(0);
    await expect(page.locator('#status-toast')).toContainText('Draft deleted');

    const storedDrafts = await getStorageValue(page, 'approachDrafts');
    expect(storedDrafts['https://leetcode.com/problems/two-sum/']).toBeUndefined();
    expect(Object.keys(storedDrafts)).toHaveLength(2);

    await context.close();
  });

  test('Empty state renders cleanly when no drafts exist', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.addInitScript(injectChromePolyfill, {
      approachDrafts: {},
      bookmarks: [],
      fsrsCards: []
    });

    await page.goto(buildFileUrl('features/tracker/drafts/drafts.html'));

    await expect(page.locator('.draft-card')).toHaveCount(0);
    const emptyState = page.locator('#drafts-empty-state');
    await expect(emptyState).toBeVisible();
    await expect(emptyState).toContainText('No Saved Approach Drafts');
    await expect(page.locator('#empty-clear-filters-btn')).toHaveCount(0);

    await context.close();
  });

  test('Long text is truncated cleanly and special characters / HTML render safely', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();

    const longPrefix = 'A'.repeat(650);
    const xssPayload = '<script>window.__xssExecuted = true;</script><img src=x onerror="window.__xssExecuted=true"> & "quotes"';

    await page.addInitScript(injectChromePolyfill, {
      approachDrafts: {
        'https://leetcode.com/problems/xss-test/': {
          approach: `${xssPayload} ${longPrefix}`,
          timeComplexity: 'O(n) & <1>',
          tags: ['<script>alert(1)</script>'],
          updatedAt: NOW
        }
      },
      bookmarks: [{ url: 'https://leetcode.com/problems/xss-test/', title: '<b>Safe Title</b>' }],
      fsrsCards: []
    });

    await page.goto(buildFileUrl('features/tracker/drafts/drafts.html'));

    const xssExecuted = await page.evaluate(() => Boolean(window.__xssExecuted));
    expect(xssExecuted).toBe(false);

    const card = page.locator('.draft-card').first();
    await expect(card).toBeVisible();
    await expect(card.locator('.draft-title')).toHaveText('<b>Safe Title</b>');

    const previewText = await card.locator('.draft-approach-preview').innerText();
    expect(previewText).toContain('<script>window.__xssExecuted = true;</script>');
    expect(previewText.endsWith('...')).toBe(true);
    expect(previewText.length).toBeLessThan(620);

    // Ensure no injected script/img tags inside draft card
    await expect(card.locator('script')).toHaveCount(0);
    await expect(card.locator('img')).toHaveCount(0);

    await context.close();
  });

  test('Edit in Fullscreen routes standard and ::__new__ drafts correctly and live storage updates work', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.addInitScript(injectChromePolyfill, {
      approachDrafts: sampleDrafts,
      bookmarks: sampleBookmarks,
      fsrsCards: sampleCards,
      tagRegistry: sampleTagRegistry
    });

    await page.addInitScript(() => {
      window.__createdTabs = [];
      const origCreate = window.chrome.tabs.create;
      window.chrome.tabs.create = (opts, cb) => {
        window.__createdTabs.push(opts);
        return origCreate(opts, cb);
      };
    });

    await page.goto(buildFileUrl('features/tracker/drafts/drafts.html'));

    // Click Edit in Fullscreen on ::__new__ draft
    const newSlotCard = page.locator('.draft-card', { hasText: 'Merge Intervals' });
    await newSlotCard.locator('.draft-edit-btn').click();

    const createdTabs = await page.evaluate(() => window.__createdTabs);
    expect(createdTabs.length).toBe(1);
    expect(createdTabs[0].url).toContain('features/tracker/editor/editor.html');
    expect(createdTabs[0].url).toContain('mode=draft');
    expect(createdTabs[0].url).toContain('cardId=__new__');

    // Trigger live storage update via chrome.storage.local.set
    await page.evaluate(async () => {
      const current = await window.chrome.storage.local.get(['approachDrafts']);
      const next = {
        ...(current.approachDrafts || {}),
        'https://leetcode.com/problems/valid-parentheses/': {
          approach: 'Use a stack to match opening and closing brackets.',
          updatedAt: Date.now()
        }
      };
      await window.chrome.storage.local.set({ approachDrafts: next });
    });

    await expect(page.locator('.draft-card')).toHaveCount(4);
    await expect(page.locator('.draft-card', { hasText: 'Valid Parentheses' })).toBeVisible();

    await context.close();
  });
});
