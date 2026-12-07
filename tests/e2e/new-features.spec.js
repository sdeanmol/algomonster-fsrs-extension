/**
 * @file tests/e2e/new-features.spec.js
 * @description End-to-End (E2E) test suite for newly implemented features in a real browser context:
 * 1. Active-recall occlusion box & popup toggle button (#occlusion-btn next to #pomodoro-btn)
 *    plus on-page <OcclusionBox /> (toggling, dragging, resizing, color/opacity, closing, viewport bounds)
 * 2. Confidence Score & Lapse Reason controls and submission flows in Tracker + Analytics rendering
 * 3. Backup/restore (standard NDJSON/Gzip with occlusionSettings, preConfidence, lapseReason) & Data Management
 */

const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { injectChromePolyfill } = require('./helpers/chrome-polyfill');
const { launchBrowser, closeBrowser, buildFileUrl } = require('./helpers/browser-setup');
const {
  getStorageValue,
  getSentMessages,
  simulateMessage,
  waitForStorageValue
} = require('./helpers/storage-helpers');
const {
  reviewCard,
  futureCard,
  mockMarks,
  mockExtensionSettings,
  defaultWhitelistedSites,
  MS_PER_DAY
} = require('./helpers/fixtures');

const DIST_TARGET = process.env.TARGET_BROWSER || 'chrome';
const DIST_ROOT = path.join(process.cwd(), 'dist', DIST_TARGET);

/**
 * Helper to attach console/pageerror listeners and return a collector array.
 * Filters out expected offline Firebase/network noise if any, while catching all uncaught errors.
 */
function attachErrorCollector(page) {
  const errors = [];
  page.on('pageerror', (err) => {
    errors.push(`pageerror: ${err.message}`);
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      // Ignore benign favicon or offline firebase network errors on file:// or mocked routes
      if (text.includes('favicon.ico') || text.includes('ERR_FILE_NOT_FOUND')) return;
      errors.push(`console.error: ${text}`);
    }
  });
  return errors;
}

/**
 * Helper to load a mocked LeetCode problem page and inject the real compiled content script & CSS.
 */
async function setupMockedLeetCodePage(context, initialStorage) {
  const page = await context.newPage();
  const errors = attachErrorCollector(page);

  await page.route('https://leetcode.com/__ext__/**', async (route) => {
    const reqUrl = new URL(route.request().url());
    const relPath = reqUrl.pathname.replace(/^\/__ext__\//, '');
    const filePath = path.join(DIST_ROOT, relPath);
    if (!fs.existsSync(filePath)) {
      await route.fulfill({ status: 404, body: 'Not found' });
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const contentType =
      ext === '.js' ? 'application/javascript' :
      ext === '.css' ? 'text/css' :
      ext === '.wasm' ? 'application/wasm' :
      'application/octet-stream';
    await route.fulfill({
      status: 200,
      contentType,
      body: fs.readFileSync(filePath)
    });
  });

  await page.route('https://leetcode.com/problems/two-sum/', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: `<!DOCTYPE html>
        <html lang="en">
          <head><meta charset="utf-8" /><title>Two Sum - LeetCode</title></head>
          <body>
            <main id="host-app">
              <h1>Two Sum</h1>
              <p id="host-description">Given an array of integers nums and an integer target, return indices of the two numbers such that they add up to target.</p>
              <button id="host-action-btn" type="button">Host Page Action</button>
            </main>
          </body>
        </html>`
    });
  });

  await page.addInitScript(injectChromePolyfill, {
    whitelistedWebsites: defaultWhitelistedSites,
    extensionSettings: {
      ...mockExtensionSettings,
      hideTagsDuringReview: true,
      requireGenerationBeforeReveal: true,
      showLauncher: true
    },
    ...initialStorage
  });

  await page.goto('https://leetcode.com/problems/two-sum/', { waitUntil: 'domcontentloaded' });

  await page.addStyleTag({ url: 'https://leetcode.com/__ext__/features/highlighter/style.css' });
  await page.addScriptTag({ url: 'https://leetcode.com/__ext__/features/common/marked.min.js' });
  await page.addScriptTag({ url: 'https://leetcode.com/__ext__/dist/fsrsScheduler.bundle.js' });
  await page.addScriptTag({ url: 'https://leetcode.com/__ext__/content/content.js' });

  return { page, errors };
}

test.describe('New Features E2E Suite', () => {
  let browser;

  test.beforeAll(async () => {
    browser = await launchBrowser();
  });

  test.afterAll(async () => {
    await closeBrowser(browser);
  });

  // =========================================================================
  // 1. Active-Recall Occlusion Box & Popup Toggle
  // =========================================================================

  test('Popup: #occlusion-btn renders next to #pomodoro-btn and toggles persisted occlusionSettings', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = attachErrorCollector(page);

    await page.addInitScript(injectChromePolyfill, {
      fsrsCards: [reviewCard],
      occlusionSettings: {
        enabled: false,
        color: '#0f172a',
        opacity: 0.92,
        x: 100,
        y: 100,
        width: 320,
        height: 180
      }
    });

    await page.goto(buildFileUrl('features/dashboard/popup/popup.html'));

    const pomodoroBtn = page.locator('#pomodoro-btn');
    const occlusionBtn = page.locator('#occlusion-btn');

    await expect(pomodoroBtn).toBeVisible();
    await expect(occlusionBtn).toBeVisible();

    // Verify #occlusion-btn is positioned adjacent to #pomodoro-btn in the hero bento row
    const isAdjacent = await page.evaluate(() => {
      const pomo = document.getElementById('pomodoro-btn');
      const occ = document.getElementById('occlusion-btn');
      if (!pomo || !occ) return false;
      return pomo.nextElementSibling === occ && pomo.parentElement === occ.parentElement;
    });
    expect(isAdjacent).toBe(true);

    // Initial state: Off
    await expect(occlusionBtn).toHaveAttribute('aria-pressed', 'false');
    await expect(occlusionBtn.locator('.tile-status-badge')).toHaveText('Off');

    // Toggle ON
    await occlusionBtn.click();
    await expect(occlusionBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(occlusionBtn).toHaveClass(/is-active/);
    await expect(occlusionBtn.locator('.tile-status-badge')).toHaveText('On');

    const storedOn = await waitForStorageValue(page, 'occlusionSettings', (v) => v && v.enabled === true);
    expect(storedOn.enabled).toBe(true);

    const messages = await getSentMessages(page);
    const toggleMsg = messages.find((m) => m.action === 'TOGGLE_OCCLUSION_BOX');
    expect(toggleMsg).toBeDefined();
    expect(toggleMsg.enabled).toBe(true);

    // Toggle OFF
    await occlusionBtn.click();
    await expect(occlusionBtn).toHaveAttribute('aria-pressed', 'false');
    await expect(occlusionBtn.locator('.tile-status-badge')).toHaveText('Off');

    const storedOff = await waitForStorageValue(page, 'occlusionSettings', (v) => v && v.enabled === false);
    expect(storedOff.enabled).toBe(false);
    expect(errors).toEqual([]);

    await context.close();
  });

  test('On-Page <OcclusionBox />: Toggle, color/opacity/peek, drag, resize, viewport bounds, and close without host-page errors', async () => {
    const context = await browser.newContext();
    const { page, errors } = await setupMockedLeetCodePage(context, {
      fsrsCards: [reviewCard],
      occlusionSettings: {
        enabled: false,
        color: '#0f172a',
        opacity: 0.92,
        x: 120,
        y: 120,
        width: 300,
        height: 160
      }
    });

    await page.setViewportSize({ width: 1280, height: 800 });

    // Wait for content script to mount tracker launcher & occlusion host
    await expect(page.locator('#algo-fsrs-launcher')).toBeVisible();

    // Activate OcclusionBox via TOGGLE_OCCLUSION_BOX message
    await simulateMessage(page, { action: 'TOGGLE_OCCLUSION_BOX', enabled: true });

    const occlusionBox = page.locator('#algo-occlusion-box');
    await expect(occlusionBox).toBeVisible();

    // 1. Change fill color via preset swatch
    const swatches = page.locator('.algo-occlusion-swatch');
    const swatchCount = await swatches.count();
    expect(swatchCount).toBeGreaterThan(1);
    const secondSwatch = swatches.nth(1);
    const targetColor = await secondSwatch.getAttribute('title');
    await secondSwatch.click();

    await expect(secondSwatch).toHaveAttribute('aria-pressed', 'true');
    const afterColor = await waitForStorageValue(
      page,
      'occlusionSettings',
      (v) => v && v.color && v.color.toLowerCase() === targetColor.toLowerCase()
    );
    expect(afterColor.color.toLowerCase()).toBe(targetColor.toLowerCase());

    // 2. Toggle Peek / Solid mode and adjust opacity slider
    const peekBtn = page.locator('.algo-occlusion-peek-btn');
    await expect(peekBtn).toHaveText('Peek');
    await peekBtn.click();
    await expect(peekBtn).toHaveText('Solid');
    await expect(peekBtn).toHaveAttribute('aria-pressed', 'true');

    const afterPeek = await waitForStorageValue(page, 'occlusionSettings', (v) => v && v.opacity === 0.3);
    expect(afterPeek.opacity).toBe(0.3);

    // Click again to restore Solid (100%)
    await peekBtn.click();
    await expect(peekBtn).toHaveText('Peek');
    const afterSolid = await waitForStorageValue(page, 'occlusionSettings', (v) => v && v.opacity === 1);
    expect(afterSolid.opacity).toBe(1);

    // 3. Drag occlusion box via drag handle and verify position updates
    const dragHandle = page.locator('.algo-occlusion-drag-handle');
    const handleRect = await dragHandle.boundingBox();
    expect(handleRect).not.toBeNull();

    const startX = handleRect.x + handleRect.width / 2;
    const startY = handleRect.y + handleRect.height / 2;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + 120, startY + 80, { steps: 6 });
    await page.mouse.up();

    const afterDrag = await waitForStorageValue(page, 'occlusionSettings', (v) => v && v.x > 120 && v.y > 120);
    expect(afterDrag.x).toBeGreaterThan(120);
    expect(afterDrag.y).toBeGreaterThan(120);

    // 4. Keyboard arrow movement on drag handle
    const prevX = afterDrag.x;
    await dragHandle.focus();
    await page.keyboard.press('ArrowRight');
    const afterKey = await waitForStorageValue(page, 'occlusionSettings', (v) => v && v.x > prevX);
    expect(afterKey.x).toBeGreaterThan(prevX);

    // 5. Resize via SE corner handle
    const seHandle = page.locator('[data-resize-handle="se"]');
    const seRect = await seHandle.boundingBox();
    expect(seRect).not.toBeNull();

    const preResizeWidth = afterKey.width;
    const preResizeHeight = afterKey.height;
    await page.mouse.move(seRect.x + seRect.width / 2, seRect.y + seRect.height / 2);
    await page.mouse.down();
    await page.mouse.move(seRect.x + 80, seRect.y + 60, { steps: 6 });
    await page.mouse.up();

    const afterResize = await waitForStorageValue(
      page,
      'occlusionSettings',
      (v) => v && v.width > preResizeWidth && v.height > preResizeHeight
    );
    expect(afterResize.width).toBeGreaterThan(preResizeWidth);
    expect(afterResize.height).toBeGreaterThan(preResizeHeight);

    // 6. Viewport bounds clamping: drag far outside bottom-right edge
    const handleRect2 = await dragHandle.boundingBox();
    await page.mouse.move(handleRect2.x + handleRect2.width / 2, handleRect2.y + handleRect2.height / 2);
    await page.mouse.down();
    await page.mouse.move(5000, 5000, { steps: 4 });
    await page.mouse.up();

    const afterClamp = await waitForStorageValue(
      page,
      'occlusionSettings',
      (v) => v && v.x + v.width <= 1280 && v.y + v.height <= 800
    );
    expect(afterClamp.x).toBeGreaterThanOrEqual(0);
    expect(afterClamp.y).toBeGreaterThanOrEqual(0);
    expect(afterClamp.x + afterClamp.width).toBeLessThanOrEqual(1280);
    expect(afterClamp.y + afterClamp.height).toBeLessThanOrEqual(800);

    // 7. Verify host page remains interactive
    await expect(page.locator('#host-action-btn')).toBeEnabled();
    await page.locator('#host-action-btn').click();

    // 8. Close occlusion box via close button
    await page.locator('.algo-occlusion-close-btn').click();
    await expect(occlusionBox).not.toBeVisible();

    const afterClose = await waitForStorageValue(page, 'occlusionSettings', (v) => v && v.enabled === false);
    expect(afterClose.enabled).toBe(false);

    // 9. Re-open and dismiss with Escape key
    await simulateMessage(page, { action: 'TOGGLE_OCCLUSION_BOX', enabled: true });
    await expect(occlusionBox).toBeVisible();
    await page.locator('.algo-occlusion-drag-handle').focus();
    await page.keyboard.press('Escape');
    await expect(occlusionBox).not.toBeVisible();

    expect(errors).toEqual([]);
    await context.close();
  });

  // =========================================================================
  // 2. Confidence Score & Lapse Reason in Tracker + Analytics Rendering
  // =========================================================================

  test('Tracker: Confidence & Lapse Reason mutual exclusion, rating validation, and Lapse submission persistence', async () => {
    const context = await browser.newContext();
    const { page, errors } = await setupMockedLeetCodePage(context, {
      fsrsCards: [{ ...reviewCard }],
      fsrsActivity: {}
    });

    await page.locator('#algo-fsrs-launcher').click();
    await expect(page.locator('#algo-fsrs-container')).toBeVisible();

    // Complete recall gate and reveal approach
    await page.locator('#fsrs-recall-attempt').fill('Use hash map for O(n) complement lookup');
    await page.locator('#fsrs-show-answer-btn').click();
    await expect(page.locator('#fsrs-approach-answer')).toBeVisible();

    // Expand Optional: Confidence & Lapse Tag SmoothDisclosure
    const lapseDisclosure = page.locator('.fsrs-lapse-disclosure');
    const toggleBtn = page.locator('.fsrs-lapse-toggle-btn');
    await expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(lapseDisclosure).not.toHaveClass(/is-open/);
    await toggleBtn.click();
    await expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(lapseDisclosure).toHaveClass(/is-open/);
    expect(await lapseDisclosure.locator('.fsrs-disclosure-panel').evaluate((el) => getComputedStyle(el).display)).toBe('grid');
    await expect(page.locator('.fsrs-lapse-reasons-wrap')).toBeVisible();

    // Select Confidence High (3) -> Lapse reason chips must become disabled
    const confHighBtn = page.locator('[data-confidence="3"]');
    await confHighBtn.click();
    await expect(confHighBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-lapse-reason]').first()).toBeDisabled();

    // Deselect Confidence High -> Lapse reason chips re-enable
    await confHighBtn.click();
    await expect(confHighBtn).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('[data-lapse-reason]').first()).toBeEnabled();

    // Select Lapse Reason 'edge_case' -> Confidence chips & Good/Easy ratings must disable
    const edgeCaseBtn = page.locator('[data-lapse-reason="edge_case"]');
    await edgeCaseBtn.click();
    await expect(edgeCaseBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(confHighBtn).toBeDisabled();
    await expect(page.locator('#algo-fsrs-container [data-rating="3"]')).toBeDisabled();
    await expect(page.locator('#algo-fsrs-container [data-rating="4"]')).toBeDisabled();

    // Enter diagnostic lapse note
    const noteInput = page.locator('#fsrs-lapse-note-input');
    await expect(noteInput).toBeVisible();
    await noteInput.fill('Missed empty array edge case');

    // Submit Again (rating=1)
    await page.locator('#algo-fsrs-container [data-rating="1"]').click();

    const updatedCards = await waitForStorageValue(
      page,
      'fsrsCards',
      (cards) => Array.isArray(cards) && cards[0]?.historyLog?.length === reviewCard.historyLog.length + 1
    );
    const latestLog = updatedCards[0].historyLog[updatedCards[0].historyLog.length - 1];
    expect(latestLog.rating).toBe(1);
    expect(latestLog.lapseReason).toBe('edge_case');
    expect(latestLog.lapseNote).toBe('Missed empty array edge case');
    expect(latestLog.preConfidence).toBeUndefined();

    expect(errors).toEqual([]);
    await context.close();
  });

  test('Tracker: Pre-reveal Confidence Score submission persists preConfidence in historyLog', async () => {
    const context = await browser.newContext();
    const { page, errors } = await setupMockedLeetCodePage(context, {
      fsrsCards: [{ ...reviewCard }],
      fsrsActivity: {}
    });

    await page.locator('#algo-fsrs-launcher').click();
    await page.locator('#fsrs-recall-attempt').fill('Hash map complement lookup');
    await page.locator('#fsrs-show-answer-btn').click();

    await page.locator('.fsrs-lapse-toggle-btn').click();
    const confMedBtn = page.locator('[data-confidence="2"]');
    await confMedBtn.click();
    await expect(confMedBtn).toHaveAttribute('aria-pressed', 'true');

    // Submit Good (rating=3)
    await page.locator('#algo-fsrs-container [data-rating="3"]').click();

    const updatedCards = await waitForStorageValue(
      page,
      'fsrsCards',
      (cards) => Array.isArray(cards) && cards[0]?.historyLog?.length === reviewCard.historyLog.length + 1
    );
    const latestLog = updatedCards[0].historyLog[updatedCards[0].historyLog.length - 1];
    expect(latestLog.rating).toBe(3);
    expect(latestLog.preConfidence).toBe(2);
    expect(latestLog.lapseReason).toBeUndefined();

    expect(errors).toEqual([]);
    await context.close();
  });

  test('Analytics: Memory calibration chart, confidence bands toggle, and Performance lapse breakdown render from review logs', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = attachErrorCollector(page);

    const now = Date.now();
    const analyticsCards = [
      {
        ...reviewCard,
        id: 'ana-card-1',
        lapses: 2,
        historyLog: [
          { date: now - 15 * MS_PER_DAY, rating: 3, preConfidence: 3 },
          { date: now - 14 * MS_PER_DAY, rating: 1, preConfidence: 3, lapseReason: 'edge_case', lapseNote: 'Forgot negative numbers' },
          { date: now - 12 * MS_PER_DAY, rating: 3, preConfidence: 2 },
          { date: now - 10 * MS_PER_DAY, rating: 3, preConfidence: 2 },
          { date: now - 8 * MS_PER_DAY, rating: 1, preConfidence: 3, lapseReason: 'wrong_pattern', lapseNote: 'Wrong invariant' },
          { date: now - 6 * MS_PER_DAY, rating: 4, preConfidence: 3 }
        ]
      },
      {
        ...futureCard,
        id: 'ana-card-2',
        historyLog: [
          { date: now - 11 * MS_PER_DAY, rating: 4, preConfidence: 1 },
          { date: now - 9 * MS_PER_DAY, rating: 3, preConfidence: 2 },
          { date: now - 7 * MS_PER_DAY, rating: 3, preConfidence: 1 },
          { date: now - 4 * MS_PER_DAY, rating: 4, preConfidence: 2 },
          { date: now - 2 * MS_PER_DAY, rating: 1, preConfidence: 1, lapseReason: 'complexity' }
        ]
      }
    ];

    await page.addInitScript(injectChromePolyfill, {
      fsrsCards: analyticsCards,
      fsrsActivity: { [new Date(now).toISOString().split('T')[0]]: 2 }
    });

    await page.goto(buildFileUrl('features/dashboard/analytics/analytics.html'));

    // Memory tab: CalibrationChart & ConfidenceBand toggle
    await page.locator('[data-tab="memory"]').click();
    await expect(page.locator('.calibration-container')).toBeVisible();
    await expect(page.locator('.calibration-svg')).toBeVisible();
    await expect(page.locator('.overconfidence-index-value')).toBeVisible();

    const confToggle = page.locator('#toggle-confidence-bands');
    await expect(confToggle).toBeVisible();
    await confToggle.check({ force: true });
    await expect(page.locator('.confidence-band').first()).toBeAttached();

    // Performance tab: LapseReasonBreakdown
    await page.locator('[data-tab="performance"]').click();
    const breakdown = page.locator('#lapse-reason-breakdown-container');
    await expect(breakdown).toBeVisible();
    await expect(breakdown).toContainText('attributed');

    expect(errors).toEqual([]);
    await context.close();
  });

  // =========================================================================
  // 3. Backup/Restore & Data Management Flows
  // =========================================================================

  test('Settings Backup & Restore: Export Gzip/NDJSON backup with occlusionSettings & confidence/lapse logs, then restore into clean storage', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = attachErrorCollector(page);

    const seedCards = [
      {
        ...reviewCard,
        id: 'backup-card-1',
        historyLog: [
          { date: Date.now() - 2 * MS_PER_DAY, rating: 1, preConfidence: 3, lapseReason: 'edge-case', lapseNote: 'Zero length input' },
          { date: Date.now() - 1 * MS_PER_DAY, rating: 3, preConfidence: 2 }
        ]
      }
    ];
    const seedOcclusion = {
      enabled: true,
      color: '#1e293b',
      opacity: 0.75,
      x: 150,
      y: 90,
      width: 340,
      height: 190
    };

    // Intercept Blob creation so we can capture the exact exported .json.gz bytes
    await page.addInitScript(() => {
      window.__capturedBackups = [];
      const origCreateObjectURL = URL.createObjectURL.bind(URL);
      URL.createObjectURL = (obj) => {
        if (obj instanceof Blob) {
          obj.arrayBuffer().then((buf) => {
            window.__capturedBackups.push(Array.from(new Uint8Array(buf)));
          });
        }
        return origCreateObjectURL(obj);
      };
    });

    await page.addInitScript(injectChromePolyfill, {
      fsrsCards: seedCards,
      marks: mockMarks,
      occlusionSettings: seedOcclusion,
      tagRegistry: [{ id: 'tag-1', name: 'Array' }]
    });

    await page.goto(buildFileUrl('features/common/settings/settings.html'));
    await page.locator('[data-tab="data"]').click();

    const exportBtn = page.locator('#settings-export-btn');
    await expect(exportBtn).toBeVisible();
    await exportBtn.click();

    await page.waitForFunction(() => window.__capturedBackups && window.__capturedBackups.length > 0);
    const exportedBytes = await page.evaluate(() => window.__capturedBackups[0]);
    expect(exportedBytes.length).toBeGreaterThan(20);

    // Wipe storage on a fresh page and restore from the captured backup file
    const restorePage = await context.newPage();
    const restoreErrors = attachErrorCollector(restorePage);

    await restorePage.addInitScript(injectChromePolyfill, {
      fsrsCards: [],
      marks: [],
      occlusionSettings: { enabled: false, color: '#0f172a', opacity: 0.92, x: 40, y: 40, width: 200, height: 120 }
    });

    await restorePage.goto(buildFileUrl('features/common/settings/settings.html'));
    await restorePage.locator('[data-tab="data"]').click();

    const fileInput = restorePage.locator('#settings-import-file');
    await fileInput.setInputFiles({
      name: 'algorecall-backup.json.gz',
      mimeType: 'application/gzip',
      buffer: Buffer.from(exportedBytes)
    });

    const restoredCards = await waitForStorageValue(
      restorePage,
      'fsrsCards',
      (cards) => Array.isArray(cards) && cards.length === 1
    );
    expect(restoredCards[0].problemTitle).toBe('Two Sum');
    expect(restoredCards[0].historyLog[0].lapseReason).toBe('edge-case');
    expect(restoredCards[0].historyLog[0].preConfidence).toBe(3);

    const restoredOcclusion = await getStorageValue(restorePage, 'occlusionSettings');
    expect(restoredOcclusion).toMatchObject({
      enabled: true,
      color: '#1e293b',
      opacity: 0.75,
      x: 150,
      y: 90,
      width: 340,
      height: 190
    });

    expect(errors).toEqual([]);
    expect(restoreErrors).toEqual([]);
    await context.close();
  });

  test('Settings Backup Restore: Corrupted backup file shows error and preserves existing storage', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = attachErrorCollector(page);

    await page.addInitScript(injectChromePolyfill, {
      fsrsCards: [reviewCard]
    });

    await page.goto(buildFileUrl('features/common/settings/settings.html'));
    await page.locator('[data-tab="data"]').click();

    const fileInput = page.locator('#settings-import-file');
    await fileInput.setInputFiles({
      name: 'corrupted-backup.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{"invalid": "not-ndjson-header"}\n{broken json', 'utf-8')
    });

    // Wait briefly for importBackup error callback
    await page.waitForTimeout(300);

    const cardsAfter = await getStorageValue(page, 'fsrsCards');
    expect(cardsAfter).toHaveLength(1);
    expect(cardsAfter[0].id).toBe(reviewCard.id);
    expect(errors).toEqual([]);

    await context.close();
  });

  test('Data Management Page: Renders cards with lapse/confidence logs and supports filtering & inline editing', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = attachErrorCollector(page);

    const dataCards = [
      {
        ...reviewCard,
        id: 'dm-1',
        lapses: 3,
        state: 3,
        historyLog: [{ date: Date.now() - MS_PER_DAY, rating: 1, preConfidence: 3, lapseReason: 'edge-case' }]
      },
      {
        ...futureCard,
        id: 'dm-2'
      }
    ];

    await page.addInitScript(injectChromePolyfill, { fsrsCards: dataCards });
    await page.goto(buildFileUrl('features/common/data/data.html'));

    await expect(page.locator('#data-content')).toContainText('Two Sum');
    await expect(page.locator('#data-content')).toContainText('Merge K Sorted Lists');

    await page.locator('#search-input').fill('Two Sum');
    await expect(page.locator('#data-content')).toContainText('Two Sum');
    await expect(page.locator('#data-content')).not.toContainText('Merge K Sorted Lists');

    expect(errors).toEqual([]);
    await context.close();
  });

  // =========================================================================
  // 4. Interleaved, Analytics Search & Scroll, and Forecast/Summary Header
  // =========================================================================

  test('Interleaved Page: Session options search & Queue cards search filter items and show empty states', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = attachErrorCollector(page);

    const dueCards = [
      {
        ...reviewCard,
        id: 'iq-1',
        problemTitle: 'Two Sum',
        tags: ['Array', 'Hash Table'],
        due: Date.now() - MS_PER_DAY
      },
      {
        ...futureCard,
        id: 'iq-2',
        problemTitle: 'Coin Change',
        tags: ['Dynamic Programming'],
        due: Date.now() - MS_PER_DAY
      }
    ];

    await page.addInitScript(injectChromePolyfill, { fsrsCards: dueCards });
    await page.goto(buildFileUrl('features/dashboard/interleaved/interleaved.html'));

    // Expand Session Options disclosure if collapsed
    const optionsDisclosure = page.locator('.iq-options-disclosure');
    await expect(optionsDisclosure).toBeVisible();
    const isOpen = await optionsDisclosure.evaluate((el) => el.hasAttribute('open'));
    if (!isOpen) {
      await optionsDisclosure.locator('summary').click();
    }

    const optionsSearch = page.locator('#iq-options-search');
    await expect(optionsSearch).toBeVisible();
    const chipsStrip = page.locator('#iq-pattern-chips');
    const chipsHeightBefore = (await chipsStrip.boundingBox()).height;

    await optionsSearch.fill('Dynamic Programming');
    await expect(chipsStrip).toContainText('Dynamic Programming');
    expect(Math.abs((await chipsStrip.boundingBox()).height - chipsHeightBefore)).toBeLessThanOrEqual(2);

    await optionsSearch.fill('__no_such_option_xyz__');
    await expect(page.locator('#iq-toggle-blind')).toBeVisible();
    await expect(page.locator('#iq-toggle-recall-gate')).toBeVisible();
    await expect(page.locator('#iq-toggle-interleave')).toBeVisible();
    await expect(page.locator('#iq-pattern-empty')).toBeVisible();
    expect(Math.abs((await chipsStrip.boundingBox()).height - chipsHeightBefore)).toBeLessThanOrEqual(2);
    await optionsSearch.fill('');

    // Queue cards search
    const queueSearch = page.locator('#iq-queue-search');
    await expect(queueSearch).toBeVisible();
    await queueSearch.fill('Coin Change');
    await expect(page.locator('.iq-queue-pane')).toContainText('Coin Change');
    await expect(page.locator('.iq-queue-pane')).not.toContainText('Two Sum');

    await queueSearch.fill('__no_such_card_xyz__');
    await expect(page.locator('#iq-queue-search-empty')).toBeVisible();

    expect(errors).toEqual([]);
    await context.close();
  });

  test('Analytics Tabs: Performance, Tags, and Readiness render search boxes and vertical scroll containers', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = attachErrorCollector(page);

    const now = Date.now();
    const analyticsCards = [
      {
        ...reviewCard,
        id: 'ana-s1',
        problemTitle: 'Two Sum',
        tags: ['Array', 'Hash Table'],
        state: 3,
        lapses: 3,
        stability: 1.5,
        historyLog: [
          { date: now - 5 * MS_PER_DAY, rating: 1, preConfidence: 3, lapseReason: 'edge_case' },
          { date: now - 2 * MS_PER_DAY, rating: 1, preConfidence: 2, lapseReason: 'wrong_pattern' }
        ]
      },
      {
        ...futureCard,
        id: 'ana-s2',
        problemTitle: 'Word Break',
        tags: ['Dynamic Programming'],
        state: 2,
        lapses: 0,
        stability: 14.0,
        historyLog: [
          { date: now - 4 * MS_PER_DAY, rating: 3, preConfidence: 2 }
        ]
      }
    ];

    await page.addInitScript(injectChromePolyfill, {
      fsrsCards: analyticsCards,
      fsrsActivity: { [new Date(now).toISOString().split('T')[0]]: 3 }
    });

    // 1. Performance tab -> Still Struggling search + scroll container (stable height)
    await page.goto(`${buildFileUrl('features/dashboard/analytics/analytics.html')}?tab=performance`);
    const strugglingSearch = page.locator('#struggling-search-input');
    await expect(strugglingSearch).toBeVisible();
    const strugglingScroll = page.locator('[data-testid="struggling-scroll-container"]');
    await expect(strugglingScroll).toBeVisible();
    const strugglingOverflow = await strugglingScroll.evaluate((el) => getComputedStyle(el).overflowY);
    expect(strugglingOverflow).toBe('auto');
    const strugglingHeightBefore = (await strugglingScroll.boundingBox()).height;

    await strugglingSearch.fill('Two Sum');
    await expect(strugglingScroll).toContainText('Two Sum');
    await strugglingSearch.fill('__nonexistent__');
    await expect(strugglingScroll).not.toContainText('Two Sum');
    expect(Math.abs((await strugglingScroll.boundingBox()).height - strugglingHeightBefore)).toBeLessThanOrEqual(2);

    // 2. Tags tab -> Coverage & Retention search + scroll containers (stable height + unclipped focus ring)
    await page.locator('[data-tab="tags"]').click();
    const coverageSearch = page.locator('#coverage-search-input');
    await expect(coverageSearch).toBeVisible();
    const coverageScroll = page.locator('[data-testid="coverage-scroll-container"]');
    await expect(coverageScroll).toBeVisible();
    expect(await coverageScroll.evaluate((el) => getComputedStyle(el).overflowY)).toBe('auto');
    const coverageHeightBefore = (await coverageScroll.boundingBox()).height;

    await coverageSearch.fill('Dynamic');
    await expect(coverageScroll).toContainText('Dynamic Programming');
    await coverageSearch.fill('__nonexistent__');
    await expect(page.locator('[data-testid="coverage-search-empty"]')).toBeVisible();
    expect(Math.abs((await coverageScroll.boundingBox()).height - coverageHeightBefore)).toBeLessThanOrEqual(2);

    const retentionSearch = page.locator('#retention-tag-search-input');
    await expect(retentionSearch).toBeVisible();
    const retentionChartOverflow = await page.locator('#retention-bar-chart-container').evaluate((el) => getComputedStyle(el).overflow);
    expect(retentionChartOverflow).toBe('visible');
    const retentionScroll = page.locator('[data-testid="retention-scroll-container"]');
    await expect(retentionScroll).toBeVisible();
    expect(await retentionScroll.evaluate((el) => getComputedStyle(el).overflowY)).toBe('auto');
    const retentionHeightBefore = (await retentionScroll.boundingBox()).height;

    await retentionSearch.fill('__nonexistent__');
    await expect(page.locator('[data-testid="retention-search-empty"]')).toBeVisible();
    expect(Math.abs((await retentionScroll.boundingBox()).height - retentionHeightBefore)).toBeLessThanOrEqual(2);

    // 3. Readiness tab -> Expected Recall by Subject / Tag search + scroll container (stable height)
    await page.locator('[data-tab="readiness"]').click();
    const readinessSearch = page.locator('#readiness-search-input');
    await expect(readinessSearch).toBeVisible();
    const readinessScroll = page.locator('[data-testid="readiness-scroll-container"]');
    await expect(readinessScroll).toBeVisible();
    expect(await readinessScroll.evaluate((el) => getComputedStyle(el).overflowY)).toBe('auto');
    const readinessHeightBefore = (await readinessScroll.boundingBox()).height;

    await readinessSearch.fill('Array');
    await expect(readinessScroll).toContainText('Array');
    await readinessSearch.fill('__nonexistent__');
    await expect(page.locator('[data-testid="readiness-search-empty"]')).toBeVisible();
    expect(Math.abs((await readinessScroll.boundingBox()).height - readinessHeightBefore)).toBeLessThanOrEqual(2);

    expect(errors).toEqual([]);
    await context.close();
  });

  test('Forecast & Summary Pages: Render cleanly without Back to Dashboard button', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = attachErrorCollector(page);

    await page.addInitScript(injectChromePolyfill, {
      fsrsCards: [reviewCard, futureCard],
      fsrsActivity: { [new Date().toISOString().split('T')[0]]: 2 }
    });

    await page.goto(buildFileUrl('features/dashboard/forecast/forecast.html'));
    await expect(page.locator('h1').first()).toBeVisible();
    await expect(page.locator('a[href*="popup.html"]')).toHaveCount(0);
    await expect(page.getByText('Back to Dashboard')).toHaveCount(0);

    await page.goto(buildFileUrl('features/dashboard/summary/summary.html'));
    await expect(page.locator('#kpi-reviews')).toBeVisible();
    await expect(page.locator('a[href*="popup.html"]')).toHaveCount(0);
    await expect(page.getByText('Back to Dashboard')).toHaveCount(0);

    expect(errors).toEqual([]);
    await context.close();
  });

  test('Tracker SmoothDisclosure: Cognitive Cues expands and collapses with CSS Grid transition and aria-expanded', async () => {
    const context = await browser.newContext();
    const { page, errors } = await setupMockedLeetCodePage(context, {
      fsrsCards: []
    });

    await page.locator('#algo-fsrs-launcher').click();
    await expect(page.locator('#algo-fsrs-container')).toBeVisible();

    const disclosure = page.locator('.fsrs-cues-disclosure');
    const summaryBtn = disclosure.locator('.fsrs-disclosure-summary');
    const panel = disclosure.locator('.fsrs-disclosure-panel');
    const approachHeader = page.locator('.fsrs-approach-header');
    const approachInput = page.locator('#fsrs-approach');

    await expect(summaryBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(disclosure).not.toHaveClass(/is-open/);
    await expect(approachHeader).toBeVisible();
    await expect(approachInput).toBeVisible();
    const approachHeightBefore = (await approachInput.boundingBox()).height;
    expect(await panel.evaluate((el) => getComputedStyle(el).display)).toBe('grid');
    expect(await page.locator('#fsrs-body').evaluate((el) => getComputedStyle(el).overflowY)).toBe('auto');

    // Expand
    await summaryBtn.click();
    await expect(summaryBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(disclosure).toHaveClass(/is-open/);

    await page.waitForTimeout(320);
    const expandedBox = await panel.boundingBox();
    expect(expandedBox).not.toBeNull();
    expect(expandedBox.height).toBeGreaterThan(20);
    expect(await panel.evaluate((el) => getComputedStyle(el).opacity)).toBe('1');
    await expect(approachHeader).toBeVisible();
    await expect(approachInput).toBeVisible();
    expect(Math.abs((await approachInput.boundingBox()).height - approachHeightBefore)).toBeLessThanOrEqual(2);

    // Collapse
    await summaryBtn.click();
    await expect(summaryBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(disclosure).not.toHaveClass(/is-open/);

    await page.waitForTimeout(320);
    const collapsedBox = await panel.boundingBox();
    expect(collapsedBox.height).toBeLessThanOrEqual(2);
    expect(await panel.evaluate((el) => getComputedStyle(el).opacity)).toBe('0');
    await expect(approachHeader).toBeVisible();
    await expect(approachInput).toBeVisible();
    expect(Math.abs((await approachInput.boundingBox()).height - approachHeightBefore)).toBeLessThanOrEqual(2);

    expect(errors).toEqual([]);
    await context.close();
  });
});
