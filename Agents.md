# AGENTS.md — Architecture, Engineering Handbook & Agent Rules

> **Scope & Authority**: This document is the canonical reference for **AlgoRecall** (`algomonster-fsrs-extension`), combining strict architectural rules with the AI agent engineering handbook (architecture, build pipeline, runtime messaging, storage schemas, styling conventions, permissions, verification commands, and guardrails).

---

## 1. Project Overview, Target Browsers & Stack

- **Product**: **AlgoRecall** — Coding Interview Spaced Repetition Tracker & Highlighter (100% local-first, zero signup).
- **Manifest Version**: **Manifest V3 (MV3)** across all browser targets (`manifest_version: 3`, extension version `3.1` in `browser/*/manifest.json`; `package.json` version `1.0.0`).
- **Core Stack**:
  - **UI Framework**: Preact 11 (`preact: ^11.3.0`, `jsx: "react-jsx"`, `jsxImportSource: "preact"`). Migration from Vanilla JS → TypeScript → Preact is **complete**.
  - **Language**: TypeScript 6 (`typescript: ^6.0.3`, `strict: true`, `noImplicitAny: true`, `strictNullChecks: true`, `noImplicitThis: true`, `target: ES2022`). Custom ambient types in `types/chrome.d.ts` plus `@types/chrome` (`^0.3.10`).
  - **Spaced Repetition & Optimizer**: `ts-fsrs` (`^6.0.1`, using `FSRS6Model` and `migrateFSRS6Parameters` in `features/tracker/scheduler/fsrsScheduler.ts` with 17-weight `DEFAULT_FSRS_W`), `@open-spaced-repetition/binding` + `@open-spaced-repetition/binding-wasm32-wasip1` (`^0.6.3`) WASM optimizer, and `FsrsOptimizerFast` pure-TS SGD fallback (`features/tracker/scheduler/fsrsOptimizerFast.ts`).
  - **Content & Sanitization**: `marked.min.js` (vendored static asset) + `dompurify` (`^3.5.1`) + `katex` (`^0.19.1` offline MathML/LaTeX via `features/common/mathRenderer.ts`) via `features/common/markdown.ts`.
  - **Bundler**: Webpack 5 (`^5.113.0`) with `ts-loader`, `CopyPlugin` (`copy-webpack-plugin: ^14.0.0`), and `DefinePlugin`.
  - **Testing**:
    - **Unit / Integration**: Jest 30 (`jest: ^30.5.2`, `ts-jest: ^29.4.15`, `jsdom` via `tests/mocks/jsdomEnv.js`), roots in `tests/unit/` and `tests/integration/`. Coverage thresholds enforced (`jest.config.js`: global ≥ 65% statements/functions/lines, 55% branches; critical schedulers ≥ 90–95%).
    - **E2E**: Playwright (`@playwright/test: ^1.65.2`, `tests/e2e/`), per-browser test scripts (`test:chrome`, `test:firefox`, `test:safari`).
  - **CI**: GitHub Actions (`.github/workflows/test.yml`) — runs unit tests with coverage, builds all three browser targets, runs artifact isolation audit (`check:isolation`), and runs Playwright E2E.
- **Target Browsers**:
  - **Chrome** (`--env target=chrome`, output `dist/chrome/`, archive `release/chrome/extension-chrome.zip`)
  - **Firefox** (`--env target=firefox`, output `dist/firefox/`, archive `release/firefox/extension-firefox.zip`, Gecko ID `algorecall@algomonster.com`, `strict_min_version: "109.0"`)
  - **Safari** (`--env target=safari`, output `dist/safari/`, Xcode packaging via `xcrun safari-web-extension-packager` to `release/safari/AlgoRecallSafari`)
- **Build-Time Target Isolation (`DefinePlugin` + `BROWSER_CONFIG`)**:
  - `webpack.config.js` injects `__BROWSER_TARGET__`, `__STORE_NAME__`, and `__STORE_REVIEW_URL__` at compile time (`CHROME_EXTENSION_ID` and `SAFARI_APP_ID` optional env vars).
  - `features/common/browserConfig.ts` exposes `BROWSER_CONFIG`:
    - `supportsNotifications`: `__BROWSER_TARGET__ !== 'safari'` (`false` on Safari)
    - `supportsAlarms`: `true` (Chrome, Firefox, Safari 14+)
    - `supportsDownloads`: `__BROWSER_TARGET__ !== 'safari'` (`false` on Safari)
- **Path Aliases** (synchronized across `tsconfig.json`, `webpack.config.js`, and `jest.config.js`):
  - `@common/*` → `features/common/*`
  - `@tracker/*` → `features/tracker/*`
  - `@dashboard/*` → `features/dashboard/*`

---

## 2. Annotated Repository Map & Entry Points

```text
algomonster-fsrs-extension/
├── AGENTS.md                       # Canonical architecture, handbook & strict rules for agents
├── agent.md                        # Legacy engineering handbook (merged into AGENTS.md)
├── MISSING_FEATURES.md             # Competitive gap analysis vs. StudyFox
├── README.md                       # Project overview & user-facing docs
├── CHROMEWEBSTORE.md               # Chrome Web Store listing copy & metadata
├── package.json                    # Scripts, dependencies, overrides (@emnapi/*)
├── tsconfig.json                   # Strict TS config + @common/@tracker/@dashboard paths
├── webpack.config.js               # Multi-browser MV3 bundle + CopyPlugin + DefinePlugin
├── jest.config.js                  # Jest/ts-jest config, coverage thresholds, moduleNameMapper
├── playwright.config.js            # E2E config (workers: 1, tests/e2e)
├── babel.config.json               # @babel/preset-env for Jest JS/MJS transforms
│
├── browser/                        # Per-browser MV3 manifests (copied to dist/<target>/manifest.json)
│   ├── chrome/manifest.json        # service_worker, COEP/COOP, optional_host_permissions
│   ├── firefox/manifest.json       # background.scripts, gecko settings, optional_permissions
│   └── safari/manifest.json        # service_worker, no notifications/downloads, optional_permissions
│
├── background/
│   └── background.ts               # AlgoRecallBackground singleton (alarms, badges, commands, messages, migrations)
│
├── content/
│   ├── content.ts                  # AlgoRecallOrchestrator (whitelist check, MutationObserver, SPA hooks, messaging)
│   ├── notifications.ts            # In-page toast/review banner (Notifier)
│   ├── state.ts                    # Shared window.AlgoRecall.state singleton
│   └── utils.ts                    # DOMMeta serialization, CSS Custom Highlights registration, host container helpers
│
├── decorators/
│   ├── index.ts                    # Barrel exports
│   └── errorDecorators.ts          # @CatchAndLog, @CatchAndReturn, @MeasureTime (Stage 2 & 3)
│
├── types/
│   ├── domain.ts                   # Card, ReviewLog, HighlightMark, StorageData, ExtensionMessage, MessageType, etc.
│   ├── backup.ts                   # NDJSON streaming backup record types (header, page, card, mark, footer, etc.)
│   ├── chrome.d.ts                 # Ambient MV3 chrome.* API declarations
│   ├── fsrs.d.ts                   # FSRS ambient declarations
│   └── wasm-runtime.d.ts           # WASI/WASM runtime declarations
│
├── features/
│   ├── common/                     # Shared infrastructure & standalone management pages
│   │   ├── base.css                # MD3 design tokens (:root dark default, :root.light-theme)
│   │   ├── browserConfig.ts        # Build-time BROWSER_CONFIG feature flags & store URLs
│   │   ├── constants.ts            # FSRS defaults, 10 default platforms, ACTION_URL_MAP, thresholds
│   │   ├── firebase.ts             # Firebase app/auth/firestore init with non-fatal stubs (offline resilient)
│   │   ├── logger.ts               # Structured Logger with ring buffer
│   │   ├── markdown.ts             # marked.js + DOMPurify XSS-sanitized renderer + KaTeX math
│   │   ├── mathRenderer.ts         # Offline KaTeX LaTeX math tokenizer & MathML renderer (MF-12)
│   │   ├── marked.min.js           # Vendored static Markdown parser (copied to dist/)
│   │   ├── theme-sync.ts           # Pre-paint head script toggling .light-theme & .safari-build
│   │   ├── services/actionService.ts # Unified command/navigation/export dispatcher (popup + background)
│   │   ├── ui/components/          # Shared Preact components: ErrorBoundary, MultiSelect, Toast, Toggle
│   │   ├── ui/hooks/useStorage.ts  # Reactive serialized chrome.storage.local hook
│   │   ├── utils/                  # cardUtils, extensionContext, multiSelect, tagInput, tagInputAdapter, uiUtils
│   │   ├── data/                   # BackupManager (Gzip NDJSON + FNV-1a checksum) & data.{html,css,tsx}
│   │   ├── help/                   # Help Center SPA (help.{html,css,tsx}, helpContent.tsx)
│   │   ├── settings/               # Settings Hub SPA (settings.{html,css,tsx})
│   │   ├── tags/                   # TagRegistry (UUID <-> name) & tags.{html,css,tsx}
│   │   ├── websites/               # WhitelistedWebsitesManager & dynamic scripting (websites.{html,css,tsx})
│   │   └── welcome/                # Install onboarding walkthrough (welcome.{html,css,tsx})
│   │
│   ├── dashboard/                  # Popup & analytics/study-management extension pages
│   │   ├── popup/                  # Action popup (popup.{html,css,tsx}, DashboardComponent, achievements, heatmap, notifications, rating, search, stats)
│   │   ├── analytics/              # 7-section Analytics SPA (analytics.{html,css,tsx}, overview/, memory/, performance/, readiness/, tags/, insights/, utils/)
│   │   ├── forecast/               # 30-day review forecast (forecast.{html,css,tsx})
│   │   ├── heatmap/                # Full-screen contribution heatmap (heatmap.{html,css,tsx}, heatmap-stats.tsx)
│   │   ├── history/                # Review history log (history.{html,css,tsx})
│   │   ├── pomodoro/               # Background-synced Pomodoro timer + reflection journal (pomodoro.{html,css,tsx})
│   │   ├── studyplan/              # Exam Countdown / Study Plan mode (studyplan.{html,css,tsx})
│   │   └── summary/                # Weekly & monthly digest (summary.{html,css,tsx}, summaryGenerator.ts)
│   │
│   ├── tracker/                    # Problem tracker widget, FSRS engine, editor & drafts
│   │   ├── tracker.tsx             # Floating launcher + card review/creation overlay (#algo-tracker-host)
│   │   ├── components/             # ClozeRenderer, TypeAnswerInput, ImageOcclusionEditor, ImageOcclusionViewer
│   │   ├── config/                 # FSRS parameter & WASM optimizer UI (fsrsConfig.{html,css,tsx})
│   │   ├── drafts/                 # Approach drafts manager (drafts.{html,css,tsx})
│   │   ├── editor/                 # Fullscreen Markdown editor & SOLVE_IT_TEMPLATE (editor.{html,css,tsx})
│   │   ├── scheduler/              # scheduler.ts (abstract), fsrsScheduler.ts, fsrsOptimizer.ts, fsrsOptimizerFast.ts, fsrsEligibility.ts, queueInterleaver.ts
│   │   └── utils/                  # clozeParser.ts, imageOcclusion.ts, reviewUndo.ts
│   │
│   ├── highlighter/                # CSS Custom Highlights API highlighter & manager
│   │   ├── highlighter.tsx         # Selection tooltip, color swatches, cloze cue generator (#algo-highlighter-host)
│   │   ├── style.css               # Scoped overlay CSS for content script widgets
│   │   ├── manager/                # Highlights library & Markdown export (highlights.{html,css,tsx}, highlights-helpers.ts)
│   │   └── options/                # Palette & default color config (highlightOptions.{html,css,tsx})
│   │
│   └── occlusion/                  # Active-recall 2D occlusion overlay (Shadow DOM)
│       ├── OcclusionBox.tsx        # Draggable, 8-way resizable, opacity/peek Preact overlay
│       ├── occlusionController.ts  # Open Shadow DOM host (#algo-occlusion-host) & storage sync
│       └── occlusionUtils.ts       # Bounds & opacity clamping/normalization
│
├── scripts/                        # Build & CI verification scripts
│   ├── audit-declarative-dom.js    # AST audit for imperative DOM calls in Preact UIs
│   ├── check-artifact-isolation.js # Cross-browser string & manifest isolation audit
│   ├── generate-audit-docs.js      # Audit doc generator
│   ├── migrate-backup.mjs          # Backup migration utility
│   └── visual-comparison-audit.js  # Visual comparison audit helper
│
├── tests/
│   ├── unit/                       # Jest unit tests (background/, content/, decorators/, features/)
│   ├── integration/                # Jest integration & acceptance/ specs
│   ├── e2e/                        # Playwright E2E specs + helpers/ + LIMITATIONS.md
│   ├── fixtures/                   # Mock data & backup fixtures (algo_pro_backup_2026-11-20.json.gz, mockCards.js)
│   └── mocks/                      # chromeMock.js, jsdomEnv.js, styleMock.js, importMetaPlugin.js
│
└── docs/                           # Architecture, feature, scheduler-wasm, and testing docs
```

### Webpack Entry Points (`webpack.config.js`)
- **Bundles (`dist/[name].bundle.js`)**: `config` (`features/tracker/config/fsrsConfig.tsx`), `fsrsScheduler` (`features/tracker/scheduler/fsrsScheduler.ts`).
- **Core Scripts**: `background/background.ts`, `content/content.ts`, `features/common/theme-sync.ts`.
- **18 Standalone HTML/TSX Page Entries**: `websites`, `tags`, `data`, `help`, `welcome`, `settings`, `highlights`, `highlightOptions`, `editor`, `drafts`, `popup`, `analytics`, `heatmap`, `pomodoro`, `history`, `forecast`, `studyplan`, `summary` *(19 HTML entry points total including `fsrsConfig.html` via the `config` bundle)*.

---

## 3. Preact Architecture & Data Flow

### Runtime Contexts
1. **Browser Action Popup** (`features/dashboard/popup/popup.html` + `popup.tsx` → `<PopupApp />`):
   - Registered via `action.default_popup` in all three manifests.
   - Displays due counts, quick search, streaks/gamification, mini heatmap, occlusion box toggle, and navigation grid launching standalone tabs via `ActionService.openExtensionPage` (`ACTION_URL_MAP`).
2. **Side Panel Status**:
   - **Not implemented.** Neither `sidePanel` permission, `side_panel` (Chrome), nor `sidebar_action` (Firefox) exists in any manifest or source file. Multi-panel workflows open in dedicated extension tabs (`chrome.tabs.create`).
3. **Standalone Extension Pages**:
   - Full-page Preact SPAs mounting into `<div id="root"></div>` wrapped in `<ErrorBoundary>`. All pages load `theme-sync.js` in `<head>` and `base.css` + page CSS before their compiled bundle.
4. **Content Script** (`content/content.ts` → `AlgoRecallOrchestrator`):
   - Manifest-injected on 10 default coding domains (`algo.monster`, `systemdesignschool.io`, `codeforces.com`, `leetcode.com`, `codechef.com`, `atcoder.jp`, `hackerrank.com`, `hackerearth.com`, `codewars.com`, `codingame.com`) with `marked.min.js` + `dist/fsrsScheduler.bundle.js` + `content/content.js` + `features/highlighter/style.css`.
   - User-added domains are registered dynamically via `chrome.scripting.registerContentScripts` (`id: "site-..."`, `runAt: "document_idle"`, `allFrames: true`) in `features/common/websites/websites.tsx`.
   - On init, checks `whitelistedWebsites` against `window.location.hostname`, then boots:
     - `Tracker` (`#algo-tracker-host` → `<TrackerApp />`)
     - `Highlighter` (`#algo-highlighter-host` → `<HighlighterTooltipView />`, plus `CSS.highlights` API painting)
     - `OcclusionController` (`#algo-occlusion-host` → **open Shadow DOM** → `<OcclusionBox />`)
     - `MutationObserver` (`document.body`, ignoring AlgoRecall containers, `.monaco-editor`, `.ace_editor`, `textarea` via `isIgnoredMutationNode`) + click/popstate listeners for SPA navigation.
5. **Background Service Worker** (`background/background.ts` → `AlgoRecallBackground`):
   - Chrome & Safari: `background.service_worker: "background/background.js"` (`type: "module"`).
   - Firefox: `background.scripts: ["background/background.js"]` (`type: "module"`).
   - Manages `chrome.runtime.onInstalled` (welcome tab, `runStorageMigrations`, `syncDynamicContentScripts`), `chrome.runtime.onUpdateAvailable` (defers `chrome.runtime.reload()` while `pomodoroState.state === 'running'`), `chrome.alarms` (`checkFsrsReviews`, `snoozeFsrsReviews`, `smartReviewSchedule` at 17:00, `weeklySummary` Mon 09:00, `dailyNudge` at 20:00, `pomodoroEnd`), `chrome.webNavigation.onHistoryStateUpdated` (`spa_url_changed`), `chrome.storage.onChanged` (reschedules alarms & updates action badge), `chrome.notifications.onClicked`, and `chrome.commands.onCommand` (dispatched via `ActionService.executeAction`).

### Cross-Context Messaging (`ExtensionMessage` / `MessageResponse` in `types/domain.ts`)
| Direction | Action / `MessageType` | Handler | Payload & Behavior |
| :--- | :--- | :--- | :--- |
| UI → Background | `check_due_cards_now` | `background.ts` | Runs `checkDueCards('manual')`, updates badge, returns `{ success, dueCount }` |
| UI → Background | `test_notification` | `background.ts` | Triggers in-page test notification on matching tab or system notification fallback |
| Content/UI → Background | `open_fullscreen_editor` | `background.ts` | Opens `features/tracker/editor/editor.html` with `url`, `cardId`, `mode=draft`, `draftKey` |
| Content/UI → Background | `snooze_notification` | `background.ts` | Creates `snoozeFsrsReviews` alarm (if `BROWSER_CONFIG.supportsAlarms`) |
| UI → Background | `toggle_weekly_summary` | `background.ts` | Reconfigures `weeklySummary` alarm |
| UI → Background | `test_summary_notification` | `background.ts` | Fires `handleWeeklySummary(true)` immediately |
| Pomodoro UI → Background | `pomodoro_action` | `background.ts` | Processes `{ command, state }` (`PomodoroState`), manages badge countdown & `pomodoroEnd` alarm |
| Background → Content | `spa_url_changed` | `content.ts` | Debounces 50ms and calls `triggerAggressiveUIUpdate()` |
| Popup/UI → Content | `TOGGLE_OCCLUSION_BOX` (`MessageType`) | `content.ts` | Matches `request.action` or `request.type`; toggles `<OcclusionBox />`, returns `{ success, data: { enabled } }` |
| Background → Content | `show_custom_notification` | `content.ts` | Calls `Notifier.showPageNotification(title, message, type, count)` |

*Note: `MessageType` in `types/domain.ts` also defines `SYNC_CARD`, `GET_CARD`, `DELETE_CARD`, `SAVE_APPROACH`, and `REFRESH_STATE`, though live state synchronization across contexts primarily uses direct `chrome.storage.local` writes paired with `chrome.storage.onChanged` listeners.*

### `chrome.storage.local` Schema (`StorageData` in `types/domain.ts`)
AlgoRecall uses **`chrome.storage.local` exclusively** (no `chrome.storage.sync`). `CURRENT_STORAGE_SCHEMA_VERSION = 1`.

| Key | Type | Owner / Purpose |
| :--- | :--- | :--- |
| `schemaVersion` | `number` | Idempotent storage migration watermark (`background.ts`) |
| `fsrsCards` | `Card[]` | Tracked problems with FSRS state (`due`, `stability`, `difficulty`, `elapsed_days`, `scheduled_days`, `learning_steps`, `reps`, `lapses`, `state`, `last_review`, `historyLog`, `previousDue`, `triggerCue`, `mentalModel`, `confusableCardIds`, `plainSummary`, `cardType`, `clozeIndex`, `imageOcclusions`) |
| `approachDrafts` | `Record<string, DraftEntry \| string>` | Uncommitted drafts keyed by normalized URL or `url::__new__` |
| `tagRegistry` | `TagEntry[]` | Canonical `{ id, name }` UUID-to-tag-name registry (`TagRegistry`) |
| `fsrsActivity` | `{ [date: string]: number }` | Daily review counts keyed by `"YYYY-MM-DD"` |
| `fsrsTopicWeights` | `{ [topic: string]: number[] }` | Per-topic custom 17-element FSRS weight overrides |
| `fsrsGlobalParams` | `FSRSParameters \| Partial<FSRSParameters>` | Global FSRS parameters (`w`, `decay`, `factor`, `requestRetention`, `version`, `timestamp`) |
| `notificationSettings` | `NotificationSettings` | `enabled`, `frequency`, `priority`, `requireInteraction`, `quietHoursEnabled`, `quietHoursStart`, `quietHoursEnd`, `badgeEnabled`, `showDueBadge` |
| `whitelistedWebsites` | `WhitelistedWebsite[]` | Active domains (`domain`, `isDefault`, `name`) |
| `extensionSettings` | `ExtensionSettings` | Palettes, `defaultHighlightColor`, `recentColors`, `showCharts`, `showDailyFocus`, `showMarkerPopup`, `showLauncher`, `requireGenerationBeforeReveal`, `interleaveReviewQueue`, `hideTagsDuringReview`, `dayRolloverHour`, `dailyNewLimit`, `dailyReviewLimit`, `burySiblings`, `developerMode` |
| `theme` | `string` | `'dark'` (default) or `'light'` |
| `marks` | `HighlightMark[]` | Persistent text highlights (`id`, `url`, `text`, `color`, `type`, `createdAt`, `note`, `category`, `highlightSource: { startMeta, endMeta }`) |
| `bookmarks` | `BookmarkItem[]` | Saved page URLs & titles |
| `pomodoroState` | `PomodoroState` | `{ state, phase, targetEndTime, currentSession }` |
| `pomodoroSettings` | `PomodoroSettings` | `{ focusDuration, shortBreakDuration, longBreakDuration, sessionsBeforeLongBreak }` |
| `pomodoroStats` | `PomodoroStats` | `{ sessionsToday, focusMinutesToday, lastDate }` |
| `weeklySummaryEnabled` | `boolean` | Enables Monday 9:00 AM weekly digest |
| `dailyGoalTarget` | `number \| null` | Daily card review target |
| `longestStreak` | `number` | All-time consecutive study day streak |
| `unlockedAchievements` | `string[]` | Unlocked milestone IDs |
| `userSettings` | `UserSettings` | Consolidated settings wrapper (including `ratingPromptState`) |
| `reflectionLogs` | `ReflectionEntry[]` | Post-Pomodoro reflection journal entries |
| `topicGoals` | `TopicGoal[]` | Curriculum mastery goals (`tagId`, `targetRetention`, `order`, `prerequisiteTagIds`) |
| `occlusionSettings` | `OcclusionBoxSettings` | `{ enabled, color, opacity, x, y, width, height }` |
| *Runtime-only keys* | `number` / `unknown[]` | `lastNotificationTime` (background alarm throttle), `debugLogs` (`Logger` persistent buffer) |

---

## 4. State Management & Styling Conventions

### State Management Patterns
- **No external store library or Preact Signals**: `@preact/signals`, Redux, and Zustand are **not** used.
- **Preact Hooks**: Standard `useState`, `useEffect`, `useCallback`, `useRef`, `useMemo`, `useLayoutEffect`.
- **Reactive Storage Hook (`features/common/ui/hooks/useStorage.ts`)**:
  - `useStorage<T>(key, defaultValue)` returns `[value, setValue, loading]`.
  - Serializes concurrent writes per key via a module-level `writeQueues` `Map<string, Promise<void>>` and fetches fresh storage state for functional updaters (`setValue(prev => ...)`) to avoid stale-closure lost updates.
  - Subscribes to `chrome.storage.onChanged` (`areaName === 'local'`) and guards with `isExtensionContextValid()`.
- **Controller + Preact Bridge**: Complex modules (`Tracker`, `Highlighter`, `HighlightsManager`, `FSRSDataDashboard`, `HighlightOptionsManager`, `PomodoroTimer`) encapsulate storage/controller logic in TypeScript classes and push state into mounted Preact root components (using `flushSync` from `preact/compat` wrapped in `safeFlushSync` where synchronous DOM updates are needed in tests).
- **Shared Components & Decorators**:
  - Reuse `features/common/ui/components/`: `ErrorBoundary`, `Toggle`, `Toast` (listens for `'algorecall-toast'` `CustomEvent`), and `MultiSelect`.
  - Use `decorators/errorDecorators.ts` (`@CatchAndLog`, `@CatchAndReturn`, `@MeasureTime`) for service/controller methods.

### Styling Conventions
- **Extension Pages (`features/common/base.css` + feature `.css`)**:
  - Built on Material Design 3 CSS custom properties (`--md-bg`, `--md-surface`, `--md-surface-1/2/3`, `--md-surface-variant`, `--md-border`, `--md-primary`, `--md-success`, `--md-warning`, `--md-danger`, `--md-text-high/med/low`, `--shadow-1/2/3`, `--radius-*`, `--space-*`).
  - `:root` defines the **Dark** theme (default); `:root.light-theme` defines the **Light** theme.
  - Every HTML entry includes `<script src="...theme-sync.js"></script>` in `<head>` before stylesheets so `.light-theme` (and `.safari-build` on Safari) is applied prior to first paint (preventing FOUC).
- **Content Script Overlays (`features/highlighter/style.css`)**:
  - Uses scoped CSS variables (`--w-bg`, `--w-surface`, `--w-bg-dark`, `--w-text`, `--w-border`, `--w-primary`, `--w-danger`, etc.) anchored to `#algo-fsrs-launcher`, `#algo-fsrs-container`, `#algo-highlight-tooltip`, and `.algo-custom-notification` (with `.light-theme` overrides).
- **Shadow DOM (`features/occlusion/occlusionController.ts`)**:
  - `#algo-occlusion-host` attaches an `open` Shadow DOM (`delegatesFocus: true`) containing `:host { all: initial; ... }` and self-contained `OCCLUSION_SHADOW_STYLES`.

---

## 5. Manifest Permissions Inventory & Rules for Adding Permissions

### Permissions Matrix Across Targets
| Manifest Field | Chrome (`browser/chrome/manifest.json`) | Firefox (`browser/firefox/manifest.json`) | Safari (`browser/safari/manifest.json`) |
| :--- | :--- | :--- | :--- |
| `permissions` | `storage`, `activeTab`, `tabs`, `notifications`, `alarms`, `downloads`, `webNavigation`, `scripting` | `storage`, `activeTab`, `tabs`, `notifications`, `alarms`, `downloads`, `webNavigation`, `scripting` | `storage`, `activeTab`, `tabs`, `webNavigation`, `scripting`, `alarms` *(omits `notifications`, `downloads`)* |
| `host_permissions` | 10 coding sites (`algo.monster`, `systemdesignschool.io`, `codeforces.com`, `leetcode.com`, `codechef.com`, `atcoder.jp`, `hackerrank.com`, `hackerearth.com`, `codewars.com`, `codingame.com`) | Same 10 sites | Same 10 sites |
| Optional hosts | `optional_host_permissions`: `["http://*/*", "https://*/*"]` | `optional_permissions`: `["http://*/*", "https://*/*"]` | `optional_permissions`: `["http://*/*", "https://*/*"]` |
| `background` | `service_worker: "background/background.js"`, `type: "module"` | `scripts: ["background/background.js"]`, `type: "module"` | `service_worker: "background/background.js"`, `type: "module"` |
| Browser-specific | `cross_origin_embedder_policy: require-corp`, `cross_origin_opener_policy: same-origin` | `browser_specific_settings.gecko` (`algorecall@algomonster.com`, `>=109.0`) | None |
| `content_security_policy` | `extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';"` | Same | Same |
| `commands` | 22 commands (`_execute_action`, `check-due-reviews`, `view-due-cards`, `open-study-plan`, + 18 unbound) | Same 22 commands | Same 22 commands |

### Rules for Adding or Changing Permissions
1. **Sync All Three Manifests**: Update `browser/chrome/manifest.json`, `browser/firefox/manifest.json`, and `browser/safari/manifest.json` together unless a field is strictly browser-specific (Strict Rule 6).
2. **Respect Safari Exclusions**: Never add `notifications` or `downloads` to `browser/safari/manifest.json` (`scripts/check-artifact-isolation.js` explicitly fails if Safari requests them). Gate any new browser-restricted API behind `BROWSER_CONFIG` in `features/common/browserConfig.ts` (Strict Rule 4).
3. **Optional Host Syntax**: Use `optional_host_permissions` in Chrome MV3 and `optional_permissions` in Firefox/Safari when adding optional URL patterns; request them at runtime via `chrome.permissions.request(...)` + `chrome.scripting.registerContentScripts(...)`.
4. **Uniform `chrome.*` Namespace**: Always call `chrome.*` (never `browser.*`) and add missing ambient types to `types/chrome.d.ts` (Strict Rules 4 & 10).
5. **Verify Isolation**: Run `npm run check:isolation:all` after any manifest or `browserConfig.ts` change.

---

## 6. Dev, Build, Audit, Typecheck & Test Commands

### Exact Commands (`package.json` & Tooling)
| Category | Command | Purpose / Notes |
| :--- | :--- | :--- |
| **Typecheck** | `npx tsc --noEmit` | Full strict TypeScript check (`tsconfig.json`) |
| **Dev Watch** | `npm run dev:chrome` / `dev:firefox` / `dev:safari` | Webpack development watch into `dist/<browser>/` |
| **Prod Build** | `npm run build` (alias for `build:chrome`), `build:firefox`, `build:safari` | Runs `npx tsc && webpack --mode production` (+ zips Chrome & Firefox to `release/<browser>/`) |
| **Release** | `npm run release:chrome` / `release:firefox` / `release:safari` | Builds store package (`release:safari` runs `xcrun safari-web-extension-packager` on macOS) |
| **Unit / Int Tests** | `npm test` (`jest`), `npm run test:unit`, `npm run test:integration`, `npm run test:coverage` | Runs Jest (`jsdom`) across `tests/unit` and `tests/integration` |
| **E2E Tests** | `npm run test:chrome`, `test:firefox`, `test:safari`, `test:e2e` | Builds target & runs Playwright (`tests/e2e/`). Note: `test:e2e` runs all 3 browsers sequentially (`test:chrome && test:firefox && test:safari`). |
| **Audits** | `npm run audit:dom` (add `-- --strict` to fail on violations) | AST check for imperative DOM calls in 17 target UI files |
| **Isolation Audit** | `npm run check:isolation` / `npm run check:isolation:all` | Verifies target strings & manifests across `dist/{chrome,firefox,safari}` (`check:isolation:all` rebuilds all 3 first) |
| **Linting** | *(None configured)* | No ESLint/Prettier config or `lint` script exists in `package.json`. |

### Known Baseline Verification Caveats
1. **`npm test` / `npm run test:coverage` (104 passed, 5 failed of 109 suites; 1,464/1,464 tests pass)**:
   - All 5 failing suites (`tests/integration/acceptance/tier1_feature_coverage.spec.ts`, `tier2_boundary_corner.spec.ts`, `tier3_cross_feature.spec.ts`, `tier4_real_world_scenarios.spec.ts`, `tests/integration/backupHydrationParity.test.ts`) fail to load the fixture `tests/fixtures/algo_pro_backup_2026-12-06.json.gz` (only `algo_pro_backup_2026-11-20.json.gz` exists in `tests/fixtures/`).
   - `jest.config.js` `coverageThreshold` still lists `.ts` paths for `confidenceBand.ts`, `predictionComparison.ts`, and `futureMemorySimulation.ts` under `features/dashboard/analytics/memory/`, which are now `.tsx` files excluded by `collectCoverageFrom: ['features/**/*.{ts,js}', ...]`, causing Jest coverage threshold lookup failure despite high actual coverage (`89.31%` overall, `fsrsScheduler.ts` `96.39%`, `fsrsOptimizerFast.ts` `98.06%`).
2. **`npm run test:unit` flakiness**:
   - Observed an intermittent failure in `tests/unit/features/dashboard/pomodoro/PomodoroComponents.test.tsx` (`GAP-033`, line 221: expected `""`, received `"25"`) when running `test:unit`, though it passed standalone (15/15) and in `npm test`/`test:coverage`.
3. **`npm run audit:dom`**:
   - Exits `0` without `--strict`, but reports **10 imperative DOM calls** (`features/tracker/tracker.tsx`: 8, `features/highlighter/highlighter.tsx`: 1, `features/dashboard/popup/heatmap.tsx`: 1).
4. **Playwright E2E (`TARGET_BROWSER=chrome npx playwright test`)**:
   - Baseline Chrome run: **84 passed, 9 failed (93 total across 16 files)** — failures in `backup-data.spec.js` (2), `content-injection.spec.js` (1), `fsrs-config.spec.js` (4), `highlighter.spec.js` (2). `test:firefox` and `test:safari` were not run in baseline.
5. **Typecheck & Builds**:
   - `npx tsc --noEmit` passes (`0` errors).
   - `build:chrome`, `build:firefox`, `build:safari`, and `npm run check:isolation` (**37/37 checks**) all pass.

---

## 7. Strict Rules

1. **Build & Test Gate**: Run `npm run build` AND `npm test` after modifying any source code. Both must pass before a change is considered complete.

2. **CopyPlugin Safety**: Never allow raw `.ts` or `.tsx` files to be copied into `dist/` output folders by `CopyPlugin`. The `ignorePatterns` array in `webpack.config.js` (`['**/*.test.js', '**/__tests__/**', '**/*.md', '**/*.ts', '**/*.tsx']`) must always exclude these. If adding new CopyPlugin patterns, include the same ignore list.

3. **Preact Component Standards**: All UI must be authored as Preact functional components with explicit TypeScript prop interfaces. Do NOT use imperative `document.createElement` / `innerHTML` DOM manipulation for any feature UI. Use `h()` / JSX. Use Preact hooks (`useState`, `useEffect`, `useCallback`, `useRef`) for state and side effects. Content script DOM injection in `content/` (and justified host-mount boundaries tracked by `scripts/audit-declarative-dom.js`) is the sole exception where imperative DOM APIs are acceptable.

4. **Cross-Browser API Safety**:
   - Always gate browser-specific API calls behind `BROWSER_CONFIG` feature flags (e.g., `BROWSER_CONFIG.supportsNotifications`, `BROWSER_CONFIG.supportsDownloads`). Never call `chrome.notifications` or `chrome.downloads` without a guard.
   - Use the `chrome.*` namespace uniformly across all targets (Firefox MV3 supports `chrome.*`). Do NOT introduce `browser.*` namespace calls.
   - Keep `@types/chrome` and `types/chrome.d.ts` in sync when extending Chrome API surface usage.

5. **Browser Target Isolation**: Each browser build must contain ONLY its own store-specific strings and manifest fields. Rely on `DefinePlugin` constants (`__BROWSER_TARGET__`, `__STORE_NAME__`, `__STORE_REVIEW_URL__`) — never hardcode store names/URLs in source. Run `npm run check:isolation` (or `npm run check:isolation:all`) to verify after any change to browser-specific strings or manifest files.

6. **Manifest Consistency**: When modifying permissions, commands, or content script declarations, update ALL THREE manifests (`browser/chrome/manifest.json`, `browser/firefox/manifest.json`, `browser/safari/manifest.json`) unless the change is browser-specific. Remember: Safari cannot use `notifications` or `downloads` permissions; Firefox requires `browser_specific_settings.gecko` and `optional_permissions`; Chrome uses `service_worker`, `optional_host_permissions`, and COEP/COOP headers while Firefox uses `background.scripts`.

7. **Path Alias Discipline**: Always use `@common/`, `@tracker/`, `@dashboard/` path aliases for cross-feature imports in source code. Keep the alias maps synchronized across `tsconfig.json` `paths`, `webpack.config.js` `resolve.alias`, and `jest.config.js` `moduleNameMapper`.

8. **Shared Hooks & Components**: Before creating new UI patterns, check `features/common/ui/components/` (`ErrorBoundary`, `MultiSelect`, `Toast`, `Toggle`) and `features/common/ui/hooks/` (`useStorage`) for existing reusable components and hooks. Extend the shared library rather than duplicating logic in feature directories.

9. **HTML Entry Points**: Each Webpack-bundled page mounts into a corresponding `.html` file via `CopyPlugin`. HTML files must reference the compiled `.js` paths (not `.ts`/`.tsx`) and load `theme-sync.js` in `<head>` before stylesheets. When adding a new page: create the HTML entry, add the TSX entry to `webpack.config.js`, and verify the bundle loads correctly in all three browsers.

10. **Type Declarations**: Domain models go in `types/domain.ts` (and `types/backup.ts` for NDJSON backup records). Chrome API ambient types go in `types/chrome.d.ts`. FSRS ambient types go in `types/fsrs.d.ts`. WASM runtime types go in `types/wasm-runtime.d.ts`. Do not scatter ambient declarations across feature directories.

---

## 8. Engineering Guardrails

1. **MV3 CSP Compliance**:
   - Manifest CSP is `script-src 'self' 'wasm-unsafe-eval'; object-src 'self';`.
   - Never inject inline `<script>` tags, `eval()`, `new Function()`, or remote CDN scripts/styles.
   - Always render untrusted/user Markdown through `Markdown.render()` (`features/common/markdown.ts`), which sanitizes HTML with `DOMPurify` (`MARKDOWN_PURIFY_OPTIONS` strips `script`, `iframe`, `form`, `style`, inline `style` attrs, and `on*` handlers).
   - Keep WASM bindings bundled locally and preserve `cross_origin_embedder_policy` / `cross_origin_opener_policy` in Chrome only (`check-artifact-isolation.js` forbids COEP in Firefox/Safari).
2. **Shadow DOM & Host-Page Isolation**:
   - `OcclusionController` (`features/occlusion/occlusionController.ts`) uses an `open` Shadow DOM (`#algo-occlusion-host`, `:host { all: initial; }`). Prefer Shadow DOM for any new complex host-page widget.
   - `Tracker` (`#algo-tracker-host`) and `Highlighter` (`#algo-highlighter-host`) mount directly in `document.body` using scoped IDs/CSS vars (`features/highlighter/style.css`). Never add unscoped selectors to `features/highlighter/style.css` — host pages (LeetCode, Codeforces, etc.) will collide with them.
   - Keep `Highlighter` non-destructive via the **CSS Custom Highlights API** (`CSS.highlights.set(...)` + `::highlight(...)` rules) rather than wrapping host DOM text nodes in `<span>`/`<mark>`.
   - Register any new host-page container IDs/classes in `isIgnoredMutationNode` (`content/content.ts`) so `MutationObserver` does not self-trigger infinitely.
3. **Avoid React-Only APIs Unless Explicitly Aliased**:
   - `webpack.config.js` does **not** alias `react` or `react-dom` to `preact/compat`.
   - Import directly from `preact`, `preact/hooks`, or `preact/compat` (only `flushSync` is currently imported from `preact/compat`). Do not add third-party React libraries (or React-only APIs like `ReactDOM.createPortal` without verifying `preact/compat` + Webpack alias configuration).
