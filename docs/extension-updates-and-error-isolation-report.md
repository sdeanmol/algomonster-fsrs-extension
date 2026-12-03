# Extension Updates, Edge-Case Testing & Error Isolation Report

## Executive Summary

- **Updates (`Load unpacked` vs. Browser Store):** `Load unpacked` relies on manual `npm run build` (`webpack.config.js`) + manual reload in `chrome://extensions`, with no update polling. Browser store releases (Chrome Web Store, Edge Add-ons, Firefox AMO, Safari App Store) deliver background updates automatically, but `AlgoRecallBackground.handleInstalled()` (`background/background.ts:204-207`) currently opens `welcome.html` on **`'update'`** as well as `'install'`, lacks `chrome.runtime.onUpdateAvailable` handling, and has **no versioned storage migration pipeline** (`StorageData` in `types/domain.ts:486-533` has no `schemaVersion`).
- **Edge Cases & Testing:** Running `npm test` yielded `104 passed, 2 failed` suites (`1588 passed, 2 failed` tests, two pre-existing UI test failures). Targeted edge-case testing uncovered **repeated stale-tab toast spam** (`Tracker.refreshWidgetState`), **uncompressed V2 NDJSON backup misrouting** in `BackupManager.importBackup()`, **malformed `whitelistedWebsites` aborting content-script boot**, and **`useStorage` concurrency/deletion bugs**.
- **Host-Page Crash Safety & Error Isolation:** An extension update or runtime failure **will not crash the host website's JS runtime** because MV3 content scripts run in an isolated world and orchestrator entry points wrap execution in `try/catch`. However, **only 1 Preact `ErrorBoundary` exists** (`AnalyticsTabErrorBoundary` in `features/dashboard/analytics/analytics.tsx:45-88`), leaving all host-page injected widgets (`TrackerApp`, `HighlighterTooltipView`, `NotificationToast`) and 20+ extension pages uncovered. Additionally, uncleaned `window`/`document` listeners, unthrottled `mousemove` `getClientRects()` calls, and light-DOM CSS class collisions pose performance and UI-interference risks.

---

## 1. Seamless Future Upgrades & Updates (`Load unpacked` vs. Browser Store)

### 1.1 Current Manual `Load unpacked` Workflow in This Repo

- **Build Pipeline (`package.json`, `webpack.config.js`):**
  - `npm run build` (`package.json:7`) runs `build:chrome` (`package.json:16`): `npx tsc && rm -rf dist/chrome && webpack --env target=chrome --mode production`, then zips `dist/chrome/` into `release/chrome/extension-chrome.zip`. Analogous scripts exist for Firefox (`build:firefox`, `package.json:17`) and Safari (`build:safari`, `package.json:18`; `release:safari` wraps `xcrun safari-web-extension-packager`, `package.json:21`). Watch scripts (`dev:chrome`, `dev:firefox`, `dev:safari`, `package.json:22-24`) output unminified development builds to `dist/<browser>/`.
  - `webpack.config.js:25-148` compiles TS/TSX entry points, injects compile-time constants (`__BROWSER_TARGET__`, `__STORE_NAME__`, `__STORE_REVIEW_URL__` via `webpack.DefinePlugin`, `webpack.config.js:133-137`), and copies `browser/${targetBrowser}/manifest.json` + static assets via `CopyPlugin` (`webpack.config.js:138-146`, excluding `**/*.ts` and `**/*.tsx` per `ignorePatterns` at `webpack.config.js:6`).
- **Manual Reload & State Handling:**
  - Developers load `dist/chrome/` (or `dist/firefox/`) via `chrome://extensions` (`Load unpacked`) or `about:debugging`. After rebuilding, the developer must manually click **Reload** on the extension card; there is **no automatic update polling** (`update_url` is absent from all three manifests, and `chrome.runtime.requestUpdateCheck` / `chrome.runtime.onUpdateAvailable` are not used).
  - Reloading an unpacked extension in place preserves `chrome.storage.local`, whereas loading into a fresh browser profile or removing/re-adding the extension wipes local state, requiring manual restoration via `BackupManager.importBackup` / `BackupManager.importLegacy` (`features/common/data/backupManager.ts:511-727, 831-926`).
- **Already-Open Tabs:**
  - Reloading an unpacked extension does **not** automatically re-inject or tear down `content_scripts` (`features/common/marked.min.js`, `dist/fsrsScheduler.bundle.js`, `content/content.js`, `features/highlighter/style.css` per `browser/chrome/manifest.json:45-68`) in already-open tabs (`algo.monster`, `leetcode.com`, etc.). Those tabs retain the prior JS context whose `chrome.runtime.id` becomes `undefined` (context invalidated), causing subsequent `chrome.*` API calls to fail until the user manually refreshes the tab.

### 1.2 How Browser Store Updates Work for New Releases

- **Periodic Background Update Checks & Distribution:**
  - **Chrome Web Store / Edge Add-ons:** The browser periodically checks the store update manifest (typically every few hours) using the store-injected `update_url`. When a newer manifest `version` is published, the browser downloads the `.crx` in the background.
  - **Firefox AMO:** Firefox Add-on Manager periodically checks AMO for signed `.xpi` updates matching `browser_specific_settings.gecko.id` (`"algorecall@algomonster.com"`, `browser/firefox/manifest.json:6-11`).
  - **Safari:** Safari Web Extensions are distributed inside a macOS/iOS app container (`release:safari`, `package.json:21`) and update through the Mac/iOS App Store rather than browser-managed `.crx`/`.xpi` polling.
- **Staged Rollouts & Review Timing:**
  - Store review queues (automated + human review) introduce variable release latency across Chrome, Edge, AMO, and App Store. Staged rollouts (e.g., 5% → 25% → 100% on CWS/Edge) mean users can simultaneously run `3.1` and `3.2` for days, and users on `3.2` may export backups that `3.1` cannot import (`BackupManager.validateStream` rejects `version > 3` at `features/common/data/backupManager.ts:801-804`).
- **Service Worker Lifecycle & Deferred Activation:**
  - MV3 update sequence: background download → `install` (new SW script evaluated) → `chrome.runtime.onInstalled` fires with `{ reason: 'update', previousVersion }` → `activate` (new SW replaces old SW).
  - **Why updates can be deferred:** If the current service worker is actively busy (e.g., running the 1-second `setInterval` in `AlgoRecallBackground.startPomodoroTick`, `background/background.ts:1240-1282`) or if extension pages (`popup.html`, `data.html`, `settings.html`, `welcome.html`, `analytics.html`, etc.) are open, the browser may defer activating the pending update until the SW becomes idle and extension pages close—unless `chrome.runtime.onUpdateAvailable` is registered to call `chrome.runtime.reload()`.
- **Impact on Already-Open Tabs:**
  - **Context Invalidation & Disconnected Channels:** Open tabs running older content scripts (`content/content.js`) are not hot-swapped on Chromium store updates. Their `chrome.runtime.id` becomes `undefined`, `chrome.storage.onChanged` stops delivering events, and `chrome.runtime.sendMessage` / `chrome.storage.local.*` calls throw `"Extension context invalidated."` or fail.
  - **Permissions & Host Changes:** Adding new required `permissions` or `host_permissions` in a store update can disable the extension until the user approves the new permissions. AlgoRecall uses `optional_host_permissions` (`browser/chrome/manifest.json:28-31`) / `optional_permissions` (`browser/firefox/manifest.json:34-37`, `browser/safari/manifest.json:26-29`) with `chrome.permissions.request` + `chrome.scripting.registerContentScripts` (`features/common/websites/websites.tsx:173-198`) to add domains without triggering update-time permission prompts. Because dynamic scripts registered via `chrome.scripting.registerContentScripts` persist across sessions (`persistAcrossSessions` defaults to `true`), any future bundle path changes require re-registration on update.
  - **Storage & Schema Persistence:** `chrome.storage.local` is preserved across store updates, so schema changes require explicit migration on `onInstalled` (`reason === 'update'`) or idempotent lazy normalization on read.

### 1.3 Audit of Existing Version, Migration, Storage, Backup, and Lifecycle Code

| Area | File & Lines | Symbol / Mechanism | Current State & Gaps |
| :--- | :--- | :--- | :--- |
| **Manifests** | `browser/chrome/manifest.json:2,4,6-15,28-35,45-68`<br>`browser/firefox/manifest.json:2,4,6-11,34-43`<br>`browser/safari/manifest.json:2,4,6-13,26-33` | `version: "3.1"`, MV3 config | Consistent `3.1` across all 3 browsers; Safari omits `notifications`/`downloads`; Firefox uses `background.scripts` + `gecko.id`. |
| **Build & Version Display** | `webpack.config.js:9-23,133-137`<br>`features/dashboard/popup/popup.tsx:1400-1406`<br>`features/common/settings/settings.tsx:1088-1112`<br>`features/common/browserConfig.ts:54-78` | `BROWSER_STORE_CONFIG`, `resolvedReviewUrl`, `AboutPanel`, `BROWSER_CONFIG` | `webpack.config.js` has `YOUR_EXTENSION_ID` (`L12`) and `YOUR_APP_ID` (`L21`) placeholders. `AboutPanel` hardcodes `"Version 3.1"` (`L1112`) instead of `chrome.runtime.getManifest().version`. |
| **Background Lifecycle** | `background/background.ts:90-105,119-141,183-223` | `AlgoRecallBackground.init`, `bindEvents`, `handleInstalled` | Registers `onInstalled`, `alarms`, `webNavigation`, `storage.onChanged`, `runtime.onMessage`, `notifications.onClicked`, `commands.onCommand`. **Missing:** `onUpdateAvailable`, `onStartup`, `requestUpdateCheck`. **Bug (`L204-207`):** opens `welcome.html` on `details.reason === 'update'`; never reads `details.previousVersion`. |
| **Content Script Lifecycle** | `content/content.ts:141-218,230-287,679-692`<br>`features/highlighter/highlighter.tsx:1182,1262,1380,1463,1494,1517,1585`<br>`features/common/websites/websites.tsx:173-255` | `AlgoRecallOrchestrator.init`, `bindEvents`, `Highlighter` storage writes | `init()` checks `chrome.runtime` (`L144`) but not `chrome.runtime.id`. `bindEvents()` attaches listeners without teardown on invalidation. Only `deleteHighlight()` (`L1517`) and `L1585` in `highlighter.tsx` guard `chrome.runtime.id`. |
| **Storage & Migrations** | `types/domain.ts:486-533`<br>`features/common/ui/hooks/useStorage.ts:26-101`<br>`features/common/utils/cardUtils.ts:56-80,551-577`<br>`features/common/tags/tagRegistry.ts:28-199` | `StorageData`, `useStorage<T>`, `getLastReviewDate`, `ensureCardIds`, `TagRegistry` | `StorageData` has **no `schemaVersion`**. `useStorage` lacks `chrome.runtime.id` guards (`L78-98`). `cardUtils` performs lazy normalization (`lastReview` vs `last_review`, missing `card.id` backfill). |
| **Backup & Restore** | `features/common/data/backupManager.ts:181-500,511-727,738-822,831-926` | `exportBackup`, `importBackup`, `validateStream`, `importLegacy` | Exports NDJSON `version: 3` (`L318`) with FNV-1a checksum + Gzip; `validateStream` rejects `version > 3` (`L801-804`). |

---

## 2. Edge Cases & Rigorous Testing

### 2.1 Observed Baseline & Targeted Test Results

- **Full Jest Suite (`npm test`):** `104 passed, 2 failed` out of `106` suites (`1588 passed, 2 failed` out of `1590` tests, `5.826 s`).
  - **Pre-existing failure 1:** `tests/unit/features/tracker/TrackerComponents.test.tsx:74-79` (`TrackerHeader › renders title, minimize button, and close button`) — `#fsrs-min-btn` is `null` because the minimize button is commented out in `features/tracker/tracker.tsx:247-259`.
  - **Pre-existing failure 2:** `tests/unit/features/dashboard/heatmap/HeatmapComponents.test.tsx:211` (`HeatmapGrid and HeatmapApp › GAP-006: cascades selectedMonth and selectedDay when year or month changes`) — `daySelect.value` is `""` instead of `"15"`.
- **Targeted Edge-Case Verification (`npx jest` on a temporary 11-scenario suite, cleaned up afterward):** `10 passed, 1 failed` (the 1 failure was a jsdom `ReadableStream`/`TextDecoder` realm quirk on direct `BackupManager.validateStream` invocation; `BackupManager.importBackup` behaviors were directly verified).

### 2.2 Uncovered Edge Cases & Bugs by Area

1. **Extension Updates & Reloads (Context Invalidation):**
   - **Repeated stale-tab toast spam:** `Tracker.refreshWidgetState` (`features/tracker/tracker.tsx:2167-2179`) checks `if (!chrome.runtime?.id)` and calls `Notifier.showPageNotification('AlgoRecall Notice', 'Extension updated. Please refresh the page.', 'test')`. Because `AlgoRecallOrchestrator` invokes `triggerAggressiveUIUpdate()` → `refreshWidgetState()` on every click (`content/content.ts:233-259`, 50ms/400ms), `popstate` (`:273`), and `MutationObserver` (`:344-368`), a stale tab fires the notification repeatedly on every user interaction with no deduplication/throttling *(verified: 3 calls → 3 notifications)*.
   - **Inconsistent `chrome.runtime.id` guards:** `Highlighter.deleteMark` (`features/highlighter/highlighter.tsx:1517`) and `Highlighter.saveMarkNote` (`:1585`) check `chrome.runtime?.id`, whereas `Highlighter.saveMarkCategory` (`:1177-1188`) and `content/notifications.ts:200-205` (snooze handler) do not; synchronous `Extension context invalidated.` throws are caught by `try/catch` *(verified)*.

2. **Storage Migrations & `chrome.storage` Edge Cases:**
   - **No versioned migration pipeline:** `AlgoRecallBackground.handleInstalled` (`background/background.ts:183-223`) never inspects `details.previousVersion`. It only seeds `notificationSettings` if falsy (`:191-197`) without merging new default keys into partial legacy objects, and opens `welcome.html` on both `'install'` and `'update'` (`:205-206`, *verified*).
   - **Malformed `whitelistedWebsites` aborts content script boot:** In `AlgoRecallOrchestrator.init` (`content/content.ts:161-168`), if `whitelistedWebsites` is a non-array (e.g., `{ bad: true }`), `whitelistedWebsites.some(...)` throws `TypeError` (caught at `:203`), silently skipping `tracker.createUI()`, `highlighter.createHighlighterUI()`, `bindEvents()`, and `setupMutationObserver()` *(verified)*.
   - **Removed key stale state:** `AlgoRecallOrchestrator.handleStorageChanged` (`content/content.ts:402-403`) spreads `changes.extensionSettings.newValue`, which is a no-op when `newValue` is `undefined`, retaining stale settings.

3. **Preact UI Components & `useStorage` Hook (`features/common/ui/hooks/useStorage.ts`):**
   - Currently unused by feature UIs (only covered by `tests/unit/features/common/ui/useStorage.test.ts`), but contains three defects if adopted as-is:
     - Key deletion (`onChanged` with `newValue: undefined`, `:60-62`) sets state to `undefined` instead of `defaultValue` *(verified)*.
     - Rapid concurrent functional updates (`updateValue(prev => ...)`, `:82-86`) suffer a lost-update race because both calls read the pre-write value before either `chrome.storage.local.set` completes *(verified: two `+1` updates yield `1` instead of `2`)*.
     - `chrome.storage.onChanged.addListener` (`:65`) lacks a `try/catch` guard (unlike `removeListener` at `:70`).

4. **Content Scripts (DOM Mounts & SPA Navigation):**
   - `Tracker.createUI` (`features/tracker/tracker.tsx:2393-2437`) is idempotent on duplicate calls (`:2406-2408`) and recovers when `#algo-tracker-host` is wiped from the DOM by resetting `isMounted` and clearing `(host as any).__k` *(verified)*.
   - `Utils.getOrCreateTrackerHost` (`content/utils.ts:421-438`) returns an unattached `div#algo-tracker-host` if `document.body` is `null`.

5. **Background Service Worker & Backup/Import:**
   - `AlgoRecallBackground.handleMessage` (`background/background.ts:438-441`) safely returns `false` on `null`/non-object payloads and unknown actions without hanging `sendResponse` *(verified)*.
   - **Uncompressed V2 NDJSON misrouting bug:** `BackupManager.importBackup` (`features/common/data/backupManager.ts:518-525`) sets `isLegacy = !isGzip && (bytes[0] === 0x7b || bytes[0] === 0x5b)`. Because uncompressed V2 NDJSON starts with `{"type":"header"...}` (`0x7b`), it is misrouted to `importLegacy` and fails `JSON.parse` on line 2 (`"Restoration failed: Unexpected non-whitespace character after JSON..."`, *verified*). Empty 0-byte files are cleanly rejected with `"Corrupted file format"` *(verified)*.
   - **Version check bypass:** `BackupManager.validateStream` (`:801-804`) only rejects `version > 3` when `typeof version === 'number'`; non-numeric or missing `version` bypasses the check.

---

## 3. Host-Page / Website Crash Risk Analysis

### Summary Verdict

An extension update or runtime failure in AlgoRecall **will not crash the host website's JavaScript runtime**, because MV3 content scripts execute in an **isolated world** (`content/content.ts:8`) and all top-level orchestrator hooks wrap execution in `try/catch`. However, because the isolated world shares the **same renderer process, main thread, and DOM** with the host page, several patterns create **jank/main-thread freeze risks, leaked listener overhead, and light-DOM/CSS interference risks**.

### Risk Breakdown

1. **Uncaught Exceptions & Extension Context Invalidation (Low Crash Risk, Medium Silent-Failure Risk)**
   - `AlgoRecallOrchestrator` (`content/content.ts`) wraps `init()` (`L143-217`), `bindEvents()` (`L231-286`), `setupMutationObserver()` (`L296-383`), `handleStorageChanged()` (`L396-489`), `handleMessage()` (`L538-564`), `triggerAggressiveUIUpdate()` (`L574-596`), `applyThemeClass()` (`L606-624`), and boot hooks (`L645-676`) in `try/catch`.
   - Global handlers in `content/content.ts:679-705` (`window.addEventListener('error', ...)` and `window.addEventListener('unhandledrejection', ...)`) do **not** call `event.preventDefault()`, so host-page error handling is unaffected. However, `L681` checks `event.filename.includes(chrome.runtime.id)` — after context invalidation (`chrome.runtime.id === undefined`), this evaluates to `false` and silently skips logging post-invalidation errors.
   - `chrome.runtime.id` is checked in `features/tracker/tracker.tsx:2169` and `features/highlighter/highlighter.tsx:1517, 1585`, but omitted in other `chrome.storage.local` calls (`features/tracker/tracker.tsx:2100, 2126, 2137, 2804, 2851`; `features/highlighter/highlighter.tsx:1182, 1215, 1380, 1463, 1494`).

2. **`MutationObserver` Feedback Loops & Main-Thread / Layout Thrashing (Medium Performance/Freeze Risk)**
   - `setupMutationObserver()` (`content/content.ts:295-384`) observes `document.body` with `{ childList: true, subtree: true, characterData: true }` (`L372`), debounced at `150ms` (`L343-368`).
   - **Loop prevention:** `isIgnoredMutationNode()` (`content/content.ts:48-87`) skips mutations inside AlgoRecall containers (`#algo-tracker-host`, `#algo-highlighter-host`, `#algo-custom-notification-el`, `.algo-custom-notification`, `#algo-fsrs-launcher`, `#algo-fsrs-container`) and code editors (`.monaco-editor`, `.ace_editor`, `textarea`). Highlights use the **CSS Custom Highlights API** (`CSS.highlights.set(...)`, `features/highlighter/highlighter.tsx:1647`) rather than wrapping DOM text nodes, avoiding DOM-mutation feedback loops.
   - **Main-thread / Layout Thrashing Risks:**
     - On every non-ignored DOM mutation (`150ms` debounce) and every click on `a, button, [role="button"]` (`50ms` and `400ms` timers in `content/content.ts:233-259`), `applyHighlightsForCurrentPage()` (`features/highlighter/highlighter.tsx:1606-1663`) calls `Utils.restoreRangeFromMeta()` (`content/utils.ts:101-172`) for every saved mark on the URL. When `resolvePath()` (`content/utils.ts:111-124`) fails (e.g., SPA DOM changed), it falls back to `document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null)` (`content/utils.ts:131-145`), scanning all text nodes in `document.body` per un-restorable mark.
     - `Highlighter.bindEvents()` (`features/highlighter/highlighter.tsx:757-829`) registers an unthrottled `window.addEventListener('mousemove', ...)` that iterates `this.state.activeMarkRanges` and calls `item.range.getClientRects()` (`L787`) on every mouse move, forcing synchronous layout/reflow if the host DOM was dirtied.

3. **Global / Prototype Pollution (Negligible Host-Page Risk)**
   - No `Object.prototype` or built-in DOM prototype modifications exist.
   - `getAlgoRecallGlobal()` (`content/state.ts:108-118`) sets `window.AlgoRecall`, `LoggerClass._patchConsole()` (`features/common/logger.ts:81-97`) patches `console.debug` and sets `globalThis.__algorecall_dev_mode` (`L73`), and `features/tracker/tracker.tsx:37-52` sets Preact `options.requestAnimationFrame`. All execute in the isolated world and do not leak to the host page's main world.

4. **Leaked Event Listeners & Timers (Medium Risk on Dynamic Un-whitelist / Extension Update)**
   - `AlgoRecallOrchestrator` (`content/content.ts`) has no `destroy()`/`cleanup()` method. When a domain is removed from `whitelistedWebsites` (`content/content.ts:455-468`), it removes the UI (`L460-461`) but leaves `this.domObserver`, `document` `click` (`L233`), `window` `popstate` (`L273`), `chrome.storage.onChanged` (`L263`), and `chrome.runtime.onMessage` (`L268`) attached.
   - `Highlighter.removeHighlighterUI()` (`features/highlighter/highlighter.tsx:675-689`) sets `currentActiveHighlighter = null` (`L678`) without removing the `window` `pointerup` (`L700`), `mousemove` (`L757`), or `keyup` (`L832`) listeners. Because the guard `if (currentActiveHighlighter && currentActiveHighlighter !== this) return;` (`L702, 759, 834`) is falsy when `currentActiveHighlighter === null`, those handlers continue running on every mouse/keyboard event even after UI removal.
   - Upon extension update/reload, these listeners remain active in the orphaned isolated world until the host tab is reloaded.

5. **CSS / Shadow DOM / Host-Page DOM Interference (Medium UI/Shortcut Risk)**
   - **No Shadow DOM:** `attachShadow` is not used anywhere. `#algo-tracker-host` (`content/utils.ts:421-438`), `#algo-highlighter-host` (`content/utils.ts:385-398`), `#algo-custom-notification-el` (`content/notifications.ts:132-136`), `features/highlighter/style.css` (injected via `browser/*/manifest.json` `"css"`), and `<style>::highlight(...)</style>` (`content/utils.ts:197-201`) all live in the host page's **light DOM**.
   - **CSS collisions:** Most rules in `features/highlighter/style.css` are scoped under `#algo-*`, `#fsrs-*`, `.algo-*`, or `.fsrs-*` (with `z-index: 999999` at `L80, L112`), but unprefixed classes such as `.launcher-svg` (`L96`), `.tag-input-wrapper` (`L263`), `.tag-chip` (`L280`), and `.tag-match` (`L396`) can collide with host-page styles, and host-page global element styles (`button`, `input`, `textarea`) can bleed into AlgoRecall's injected widgets.
   - **Capture-phase keyboard interception:** `TrackerFloatingLauncher` (`features/tracker/tracker.tsx:1296-1352`) registers `window.addEventListener('keydown', handleKeyDown, true)` when `viewMode === 'review' && reviewCard`, calling `e.preventDefault()` on `Space`, `Enter`, `Digit1-4`, and `Numpad1-4` whenever focus is not in `INPUT`/`TEXTAREA`/`isContentEditable`.

---

## 4. Current Error Boundaries & Isolation Audit

### 4.1 Preact Error Boundaries

- **Only one ErrorBoundary exists in the entire codebase:** `AnalyticsTabErrorBoundary` (`features/dashboard/analytics/analytics.tsx:45-88`).
  - Implements `static getDerivedStateFromError` (`L51-54`) and `componentDidCatch` (`L56-62`, logging via `Logger.error('AnalyticsDashboardSPA', ...)`), resets on `tabId` change in `componentDidUpdate` (`L64-68`), and renders a fallback `.error-card` with `window.location.reload()` (`L70-85`).
  - Wraps **only** the 7 analytics tab panes (`overview`, `readiness`, `memory`, `simulation`, `tags`, `performance`, `insights`) at `features/dashboard/analytics/analytics.tsx:440-484`.
- **Uncovered Preact Roots:**
  - **Host-page injected UIs (0% ErrorBoundary coverage):** `TrackerApp` (`features/tracker/tracker.tsx:2421`), `HighlighterTooltipView` (`features/highlighter/highlighter.tsx:1133`), and `NotificationToast` (`content/notifications.ts:243`). A render/hook exception inside `TrackerApp` or `HighlighterTooltipView` will unmount/break the widget and surface as an uncaught isolated-world error.
  - **Extension pages & Popup (0% ErrorBoundary coverage):** `AnalyticsApp` shell (`features/dashboard/analytics/analytics.tsx:501`), `PopupApp` (`features/dashboard/popup/popup.tsx:2270`), `QuickSearchApp` (`features/dashboard/popup/search.tsx:497`), `RatingApp` (`features/dashboard/popup/rating.tsx:297`), `FSRSConfigApp` (`features/tracker/config/fsrsConfig.tsx:1164, 1416`), `DraftsApp` (`features/tracker/drafts/drafts.tsx:671`), `EditorApp` (`features/tracker/editor/editor.tsx:1450, 1713`), `ForecastApp` (`features/dashboard/forecast/forecast.tsx:603`), `StudyPlanApp` (`features/dashboard/studyplan/studyplan.tsx:1124`), `HistoryApp` (`features/dashboard/history/history.tsx:993`), `PomodoroApp` (`features/dashboard/pomodoro/pomodoro.tsx:1292`), `HeatmapApp` (`features/dashboard/heatmap/heatmap.tsx:560`), `SummaryApp` (`features/dashboard/summary/summary.tsx:638`), `SettingsApp` (`features/common/settings/settings.tsx:1518`), `WelcomeApp` (`features/common/welcome/welcome.tsx:472`), `TagManagerApp` (`features/common/tags/tags.tsx:337`), `DataApp` (`features/common/data/data.tsx:1909`), `WebsitesApp` (`features/common/websites/websites.tsx:415`), `HelpApp` (`features/common/help/help.tsx:405`), `HighlightOptionsApp` (`features/highlighter/options/highlightOptions.tsx:632, 660, 680, 729`), and `HighlightsManagerApp` (`features/highlighter/manager/highlights.tsx:690, 731, 761, 782, 830`).

### 4.2 Global `error` / `unhandledrejection` Handlers

- **Content Script** (`content/content.ts:679-705`): `window.addEventListener('error', ...)` (`L679`) and `window.addEventListener('unhandledrejection', ...)` (`L694`), both wrapping `Logger.error` in nested `try/catch` to avoid recursive failures.
- **Background Service Worker** (`background/background.ts:42-59`): `self.onerror` (`L42-50`, returning `false`) and `self.onunhandledrejection` (`L52-59`), both wrapping `Logger.error` in `try/catch` with `console.warn` fallback.
- **Extension Pages / Popup:** No global `window.onerror` or `unhandledrejection` handlers registered.

### 4.3 `try/catch` & `chrome.*` API Containment

- **`useStorage<T>`** (`features/common/ui/hooks/useStorage.ts:26-101`): Wraps `chrome.storage.local.get` in `try/catch` and checks `chrome.runtime?.lastError` (`L36-53`); wraps `removeListener` in `try/catch` (`L69-73`); wraps `updateValue` (`get`/`set`) in `try/catch` (`L80-95`). `chrome.storage.onChanged.addListener` (`L65`) is not guarded by `typeof chrome !== 'undefined'`.
- **`LoggerClass`** (`features/common/logger.ts:50-160`): `_flushLogs()` (`L130-160`) wraps `chrome.storage.local.get`/`set` in `try/catch` to prevent recursive logging loops; `_initDevMode()` (`L103-113`) checks `chrome.runtime?.lastError`.
- **`ActionService`** (`features/common/services/actionService.ts:101+`): `executeAction()` wraps command execution in `try/catch` and returns a structured `ActionResult`.
- **`background/background.ts`:** Wraps `init()` (`L93-104`), `bindEvents()` (`L120-138`), and event handlers in `try/catch`, with `chrome.runtime.lastError` checks across `storage`, `tabs`, and `notifications` callbacks.

---

## 5. Prioritized Remediation Plan

### P0 — Critical Upgrade & Data/UI Safety

| # | Action | Target Files & Symbols | Trade-offs | Verification |
| :--- | :--- | :--- | :--- | :--- |
| **P0.1** | **Stop opening `welcome.html` on `'update'` & add versioned storage migrations.** Restrict `welcome.html` tab creation to `details?.reason === 'install'`. Add `schemaVersion?: number` to `StorageData`, run an idempotent ordered migration registry `runMigrations(details.previousVersion)` on `'update'` before `checkDueCards()`, and deep-merge defaults into partial `notificationSettings`. | `background/background.ts:183-223` (`AlgoRecallBackground.handleInstalled`)<br>`types/domain.ts:486-533` (`StorageData`) | Small migration registry to maintain per schema bump, vs. opening onboarding tabs on every store release and risking brittle ad-hoc normalization. | Jest unit test calling `handleInstalled({ reason: 'update', previousVersion: '3.0' })`: assert `chrome.tabs.create` is not called, `schemaVersion` is stamped, and partial `notificationSettings` are backfilled. |
| **P0.2** | **Fix uncompressed V2 NDJSON misrouting & harden `validateStream()`.** Peek at the first NDJSON line (`"type":"header"`) in `importBackup()` before routing `0x7b` (`{`) files to `importLegacy()`. Reject missing/non-numeric `version` in `validateStream()`. | `features/common/data/backupManager.ts:518-525` (`importBackup`), `801-804` (`validateStream`) | Negligible first-line inspection cost; prevents silent import failure for uncompressed V2/V3 NDJSON backups and malformed headers. | Jest unit test importing an uncompressed V2 NDJSON fixture and headers with `version: "bad"` / `version: 99`. |
| **P0.3** | **Add shared Preact `ErrorBoundary` to host-page widgets & extension pages.** Extract a reusable `ErrorBoundary` component under `features/common/ui/components/` (modeled on `AnalyticsTabErrorBoundary`) and wrap `TrackerApp`, `HighlighterTooltipView`, `NotificationToast`, and all extension page roots (`PopupApp`, `SettingsApp`, `DataApp`, `AnalyticsApp`, etc.). | `features/common/ui/components/ErrorBoundary.tsx` (new)<br>`features/dashboard/analytics/analytics.tsx:45-88`<br>`features/tracker/tracker.tsx:2421`<br>`features/highlighter/highlighter.tsx:1133`<br>`content/notifications.ts:243` | ~1 KB bundle addition; contains render/hook exceptions inside a compact fallback UI rather than breaking the widget or surfacing uncaught errors. | Unit test throwing inside a child of `TrackerApp` / `ErrorBoundary`: assert fallback renders and `Logger.error` is called. |

### P1 — High-Impact Stability, Context Invalidation & Listener Hygiene

| # | Action | Target Files & Symbols | Trade-offs | Verification |
| :--- | :--- | :--- | :--- | :--- |
| **P1.1** | **Centralize `isExtensionContextValid()` & deduplicate stale-tab toast.** Guard all `chrome.storage.*` / `chrome.runtime.*` calls and `window.addEventListener('error')` (`content.ts:681`) with `Boolean(chrome.runtime?.id)`. Gate the stale-tab `Notifier.showPageNotification` in `refreshWidgetState()` with a once-per-tab flag. | `content/content.ts:144,681`<br>`features/tracker/tracker.tsx:2100,2126,2137,2167-2179,2804,2851`<br>`features/highlighter/highlighter.tsx:1177-1188,1215,1380,1463,1494`<br>`content/notifications.ts:200-205` | Touches ~15 call sites; eliminates repeated toast spam on stale tabs and post-invalidation error noise. | Jest test setting `chrome.runtime.id = undefined` and invoking `refreshWidgetState()` 3 times: assert 1 notification and 0 uncaught throws. |
| **P1.2** | **Add `destroy()` / listener teardown on un-whitelist, UI removal & invalidation.** Implement `AlgoRecallOrchestrator.destroy()` to disconnect `domObserver`, clear debounce timers, and remove `click`/`popstate`/`storage.onChanged`/`runtime.onMessage` listeners. Remove `window` `pointerup`/`mousemove`/`keyup` listeners in `Highlighter.removeHighlighterUI()` (fixing the `currentActiveHighlighter === null` guard bug). | `content/content.ts:230-287,295-384,455-468`<br>`features/highlighter/highlighter.tsx:675-689,700-702,757-759,832-834` | Slightly more listener bookkeeping; prevents orphaned observers/listeners from running on un-whitelisted tabs or invalidated contexts. | Unit test un-whitelisting a domain via `storage.onChanged`: assert `domObserver.disconnect` and `removeEventListener` are called. |
| **P1.3** | **Harden `whitelistedWebsites` parsing & `useStorage<T>` edge cases.** Check `Array.isArray(whitelistedWebsites)` before `.some()`, reset `extensionSettings` when `newValue === undefined`, reset `useStorage` state to `defaultValue` on key deletion, guard `onChanged.addListener`, and serialize `updateValue` writes. | `content/content.ts:161-168,402-403`<br>`features/common/ui/hooks/useStorage.ts:60-65,82-86` | Per-key promise queue adds minimal async overhead; prevents boot aborts and lost concurrent updates. | Unit test `{ bad: true }` in `whitelistedWebsites` and two concurrent `updateValue(n => n + 1)` calls yielding `2`. |
| **P1.4** | **Register `chrome.runtime.onUpdateAvailable` & re-sync dynamic scripts.** Call `chrome.runtime.reload()` in `onUpdateAvailable` when `pomodoroState.state !== 'running'` (otherwise defer until Pomodoro ends/pauses). On `'update'`, re-sync `chrome.scripting.getRegisteredContentScripts()` if bundle paths change. | `background/background.ts:119-141,183-223,1240-1282`<br>`features/common/websites/websites.tsx:173-255` | Calling `reload()` closes open extension popups/tabs, so deferring during active Pomodoro is required. | Unit test `onUpdateAvailable` handler with idle vs. running Pomodoro state. |

### P2 — Performance, CSS Isolation & Release Hygiene

| # | Action | Target Files & Symbols | Trade-offs | Verification |
| :--- | :--- | :--- | :--- | :--- |
| **P2.1** | **Throttle `Highlighter` `mousemove` hit-testing & cache failed `TreeWalker` lookups.** Wrap `mousemove` in `requestAnimationFrame` (early-exiting when `activeMarkRanges` is empty) and cache un-restorable mark IDs per DOM epoch. | `features/highlighter/highlighter.tsx:757-829`<br>`content/utils.ts:101-172` | Up to 16ms hover latency in exchange for eliminating per-mousemove synchronous layout thrashing. | Unit test bursting 50 `mousemove` events in one frame: assert `getClientRects()` runs at most once. |
| **P2.2** | **Prefix unprefixed CSS classes, read manifest version dynamically & clean store URLs.** Prefix `.launcher-svg`, `.tag-input-wrapper`, `.tag-chip`, `.tag-match` with `.algo-` (or adopt Shadow DOM long-term), replace hardcoded `"Version 3.1"` with `chrome.runtime.getManifest?.().version`, and replace `YOUR_EXTENSION_ID` / `YOUR_APP_ID` before store submission. | `features/highlighter/style.css:96,263,280,396`<br>`features/common/settings/settings.tsx:1112`<br>`webpack.config.js:12,21` | Prefixing is a zero-risk immediate win compared to Shadow DOM CSS bundling; requires matching TSX class updates. | `npm run audit:dom` + `npm run check:isolation:all` + visual check on AlgoMonster/LeetCode. |
| **P2.3** | **Resolve 2 pre-existing Jest unit test failures.** Reconcile `#fsrs-min-btn` expectation in `TrackerComponents.test.tsx` with `tracker.tsx:247-259` and fix cascading `daySelect` state in `HeatmapComponents.test.tsx`. | `tests/unit/features/tracker/TrackerComponents.test.tsx:74-79`<br>`tests/unit/features/dashboard/heatmap/HeatmapComponents.test.tsx:211` | Keeps CI green (`106/106` suites) before landing new P0/P1 regression tests. | `npm test` exits `0` with all 106 suites passing. |
