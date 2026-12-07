# MISSING_FEATURES.md — Competitive Gap Analysis: AlgoRecall vs. StudyFox Ecosystem

> **Baseline Sources**:
> - AlgoRecall codebase & technical inventory (`types/domain.ts`, `browser/*/manifest.json`, `features/`, `background/background.ts`, `content/content.ts`)
> - StudyFox competitive benchmark ([`./StudyFox_AI_Ecosystem_Product_Teardown.md`](./StudyFox_AI_Ecosystem_Product_Teardown.md)) covering the flagship *StudyFox AI – Smart Quiz Assistant* (v2.1.3) and its 5 standalone local-only Chrome utilities (*Recall*, *Marker*, *Citepad*, *Deep Focus*, *Pacer*).

---

## 1. Executive Comparison Table

| Feature Area | Current Status (AlgoRecall) | StudyFox Benchmark | Severity |
| :--- | :--- | :--- | :--- |
| **Extension Display Layouts** | `action.default_popup` (`popup.html`), standalone full-page tabs (`ACTION_URL_MAP`), and floating in-page overlay (`#algo-fsrs-container`). No native Side Panel. | Switchable **Side Panel / Sidebar** (recommended for sequential study, card entry, highlight library) and **Popup** overlay (`sidePanel` API). | **High** |
| **Webpage Capture & Input Modes** | Text selection highlighter on 10 whitelisted coding domains + user-added domains (`websites.tsx`); no screenshot capture, no context menu, no file attachments. | **Crop & Solve** (`Ctrl/Cmd+Q` drag-box screenshot OCR), **Select text to ask** across all sites, **Right-click "Make card"** (`contextMenus`), photo & PDF attachments. | **High** |
| **Flashcard Formats & Review UX** | Markdown front/back problem cards (`Card`), viewport-level 2D `OcclusionBox`, `createRetrievalCue` generating `{{c1::...}}` text (no interactive blanking), `Space`/`1–4` hotkeys, `previousDue` field (no undo hotkey). | *Recall*: **Basic, Reversed, Cloze** (interactive blanking), **Type-the-answer** cards; `Space`, `1–4`, **`Z` (exact undo)**, **`E` (quick edit)**; **sibling burying**, **4 AM day rollover**, daily new/review caps, rapid `Cmd/Ctrl+Enter` entry, LaTeX math. | **Critical** |
| **Import / Export Interoperability** | Gzip NDJSON full backup export/import (`BackupManager`), Anki TSV **export** (`ActionService.exportAnki`), Highlights Markdown **export**. No CSV/Quizlet/Anki/MD card import; no lossless Highlights JSON backup. | *Recall* + Web: Inbound **Quizlet** paste (separator picker + preview), **CSV/TSV** (column mapping), **Anki** (`.apkg`/text) & **Markdown Q/A** import; outbound CSV, Anki text, Markdown, JSON. *Marker*: Markdown + **lossless JSON backup/re-import**. | **Critical** |
| **Highlighter & Margin Notes** | CSS Custom Highlights API (`CSS.highlights`), 5-color palettes, notes & categories, Highlights Manager search/filter & Markdown export. | *Marker*: **5 customizable semantic color labels** (Important, Question, Definition, Example, Review), **in-page margin-dot notes** (hover/click to edit), `#tag` filter tokens, **click-to-jump** from library to page highlight. | **Medium** |
| **Focus Timer & Distraction Blocking** | Background-synced Pomodoro timer (`pomodoro.tsx` + `background.ts` end-timestamp anchor, badge countdown, cycle stats, post-session reflection journal). No site blocking. | *Deep Focus*: `declarativeNetRequest` **Blocklist & Deep-work Allowlist** modes, preset site packs, quiet redirect page (task + timer), **Strict Mode** lock, 12-week heatmap, blocked-site analytics, JSON/CSV export. | **High** |
| **AI Solving, Quizzes & Study Generation** | Zero AI/LLM integration (`100%` manual/template notes via `SOLVE_IT_TEMPLATE` & `THINKING_PROMPTS`); pure local FSRS-6/WASM scheduler. | Flagship + Web: Multi-provider AI via OpenRouter (GPT-6 Sol, Claude Sonnet, Gemini, DeepSeek), **Multi-model consensus**, **Webpage-to-Study-Set** (notes, flashcards, quizzes, mind maps), **AI Quiz Generator** with weak-spot weighting. | **Medium** |
| **Cloud Sync & Cross-Device History** | Local-only `chrome.storage.local` + manual `.json.gz` transfer. (`features/common/firebase.ts` initializes dummy config stubs but has no sync implementation). | Synced cloud chat/study history across web + extension (Flagship), while standalone utilities remain zero-telemetry local JSON transfer. | **Medium** |
| **Adjacent Academic Utilities & LMS Scope** | 10 coding interview platforms (`algo.monster`, `leetcode.com`, etc.) + manual whitelist (`websites.tsx`); English-only UI. | **Citepad** (1-click webpage citations & bibliographies), **Pacer** (HTML5 video speed, silence skip, audio boost), 11 LMS integrations (Canvas, Moodle, etc.), 15 UI languages. | **Low** |

---

## 2. Prioritized Missing Features Roadmap

### Group A: Spaced Repetition, Card Formats & Review Ergonomics (Parity with *Recall* & *Marker*)

#### `MF-09` — Interactive Cloze, Reversed & Type-the-Answer Card Types
- **Priority**: `P0` | **Effort**: `M`
- **Gap Description**: `Highlighter.createRetrievalCue` (`features/highlighter/highlighter.tsx`) already appends `{{c1::...}}` syntax into card approaches, and `Card` (`types/domain.ts`) tracks a single problem-approach pair. However, `Tracker` (`features/tracker/tracker.tsx`) and `editor.tsx` do not parse/hide `{{c1::...}}` cloze deletions during review, do not support **Reversed** (bidirectional prompt/answer) cards, and do not provide **Type-the-Answer** diff-checked recall input.
- **Technical Implementation Plan**:
  - **Preact UI Changes**:
    - Extend `Card` in `types/domain.ts` with optional `cardType?: 'basic' | 'reversed' | 'cloze' | 'type_answer'` and `clozeIndex?: number`.
    - Add a `ClozeRenderer` Preact component inside `TrackerCardReviewView` (`features/tracker/tracker.tsx`) and `editor.tsx` that masks `{{cN::text::hint}}` spans as `[...]` before reveal and highlights them after `Space`/Reveal.
    - Add a `TypeAnswerInput` component in `TrackerCardReviewView` performing normalized diff comparison against the target invariant/answer on `Enter`.
    - Add a `cardType` selector in `editor.tsx` and the Tracker creation form.
  - **Browser APIs / Permissions**: None (pure `chrome.storage.local` schema extension, backward-compatible with existing `Card` records).
  - **Edge Cases**: Nested/malformed `{{c1::...}}` braces inside Markdown code blocks (skip cloze parsing inside fenced ```` ``` ```` blocks); XSS safety by escaping/sanitizing via `Markdown.render()` before/after cloze token replacement; Safari/Firefox storage parity.
  - **Planned Test Cases**:
    - Jest unit tests for cloze parser (multiple `c1`/`c2` groups, hints, code-block exclusion, malformed tokens) and type-answer diff scorer.
    - Component tests in `tests/unit/features/tracker/` verifying masked pre-reveal state and revealed state.
    - Playwright E2E test creating a cloze card and completing a review cycle.

#### `MF-10` — Review Session Undo (`Z`), Quick-Edit (`E`), Sibling Burying & 4 AM Rollover
- **Priority**: `P0` | **Effort**: `S`
- **Gap Description**: `Tracker` (`features/tracker/tracker.tsx`) supports `Space` and `1–4` hotkeys and stores `card.previousDue` (`fsrsScheduler.ts`), yet lacks a keyboard-accessible **Undo (`Z`)** action that restores the exact pre-review `Card` snapshot and `fsrsActivity` count, a **Quick-Edit (`E`)** shortcut, **sibling burying** (deferring same-problem/same-URL cloze siblings until next day), **daily new/review queue limits**, and a configurable **4 AM day rollover** instead of midnight UTC/local boundaries.
- **Technical Implementation Plan**:
  - **Preact UI Changes**:
    - Maintain a bounded in-memory undo stack (`{ previousCard: Card; activityDateKey: string }[]`) inside `Tracker` (`features/tracker/tracker.tsx`) and bind `KeyZ` (undo) and `KeyE` (open inline edit / `open_fullscreen_editor`) in `_reviewKeyHandler` when focus is not in an `<input>`/`<textarea>`.
    - Add `dayRolloverHour` (default `4`), `dailyNewLimit`, `dailyReviewLimit`, and `burySiblings` controls to `ExtensionSettings` (`types/domain.ts`) and `features/common/settings/settings.tsx`.
    - Update `queueInterleaver.ts` and `stats.tsx` (`getStudyDayKey(timestamp, rolloverHour)`) to respect rollover hour, daily caps, and sibling burying.
  - **Browser APIs / Permissions**: None.
  - **Edge Cases**: Undoing across a day-rollover boundary; undoing when `historyLog` was mutated; ensuring `isRatingDebounced` does not block immediate undo; ignoring `Z`/`E` when typing in Monaco/Ace/input fields on host pages.
  - **Planned Test Cases**:
    - Jest unit tests verifying exact FSRS state + `historyLog` + `fsrsActivity` restoration on undo, 4 AM rollover boundary math, and sibling burying filter in `queueInterleaver.ts`.
    - Playwright E2E test pressing `1` then `Z` and verifying due count and stability revert.

#### `MF-12` — Offline Inline LaTeX / KaTeX Math Rendering
- **Priority**: `P1` | **Effort**: `S`
- **Gap Description**: StudyFox renders LaTeX math and chemistry equations in notes and flashcards. AlgoRecall's `Markdown.render()` (`features/common/markdown.ts`) only runs `marked.js` + `DOMPurify` with no math equation rendering, limiting complexity proofs and math-heavy DP recurrences.
- **Technical Implementation Plan**:
  - **Preact UI Changes**:
    - Vendor `katex` CSS/JS/fonts locally (or bundle via Webpack) and integrate a `marked` math tokenizer extension inside `features/common/markdown.ts` for `$...$` and `$$...$$`.
    - Configure `MARKDOWN_PURIFY_OPTIONS` in `features/common/constants.ts` to allow safe MathML/KaTeX span classes while still forbidding `<script>`, `<style>`, and event attributes.
  - **Browser APIs / Permissions**: None; must bundle KaTeX fonts/assets locally in `dist/<browser>/` (add `web_accessible_resources` if injected into content script pages, or inline SVG/MathML output to avoid font URL issues in content scripts).
  - **Edge Cases**: Escaped dollar signs (`\$5`), Big-O/code snippets containing `$` variables (must ignore inside `` ` `` and ```` ``` ````), MV3 CSP `style-src`/`font-src` compliance.
  - **Planned Test Cases**:
    - Jest unit tests in `tests/unit/features/common/markdown.test.ts` verifying `$O(n \log n)$` rendering, code-block preservation, and XSS injection payloads inside math delimiters.

#### `MF-11` — Card-Embedded Diagram / Image Occlusion Masks
- **Priority**: `P2` | **Effort**: `M`
- **Gap Description**: AlgoRecall has a viewport-level draggable 2D `OcclusionBox` (`features/occlusion/`), which is useful over live webpages, but StudyFox supports persistent **image occlusion masks** stored directly on flashcards (e.g., hiding labels on system design architecture diagrams or tree/graph figures).
- **Technical Implementation Plan**:
  - **Preact UI Changes**:
    - Add an `ImageOcclusionEditor` modal/component in `features/tracker/editor/editor.tsx` allowing users to paste/upload an image (stored as compressed WebP data URL or IndexedDB blob) and draw normalized `[x%, y%, w%, h%]` mask rectangles.
    - Render interactive click-to-reveal masks inside `TrackerCardReviewView` and `editor.tsx`.
  - **Browser APIs / Permissions**: Optional `unlimitedStorage` permission or IndexedDB storage for image blobs to avoid hitting the ~10 MB `chrome.storage.local` quota on large screenshots (`chrome.storage.local` limit without `unlimitedStorage`).
  - **Edge Cases**: Responsive image scaling preserving percentage mask coordinates; backup serialization size in `BackupManager`; CSP `img-src data:` compatibility.
  - **Planned Test Cases**:
    - Unit tests for normalized mask coordinate clamping and toggle reveal state; `BackupManager` round-trip test with occluded image metadata.

---

### Group B: Import / Export Interoperability & Highlights Library

#### `MF-14` — Multi-Format Flashcard Importers (Quizlet, CSV/TSV, Anki, Markdown) & CSV/MD Exports
- **Priority**: `P0` | **Effort**: `M`
- **Gap Description**: AlgoRecall currently supports only `.json`/`.json.gz` full backups (`BackupManager`) and one-way **Anki TSV export** (`ActionService.exportAnki`). StudyFox (*Recall* + Web) supports inbound **Quizlet paste** (separator picker + live preview), **CSV/TSV** (column mapping), **Anki text / `.apkg`**, and **Markdown Q/A**, plus outbound CSV, Anki text, and Markdown exports.
- **Technical Implementation Plan**:
  - **Preact UI Changes**:
    - Add an `ImportWizardModal` Preact component inside `features/common/data/data.tsx` and `features/common/settings/settings.tsx` with tabs: `Quizlet Paste`, `CSV / TSV`, `Anki Text / .apkg`, and `Markdown Q/A`, including delimiter selection, column-to-`Card`-field mapping (`problemTitle`, `approach`, `problemUrl`, `tags`, `triggerCue`), and live row preview + duplicate URL/title detection.
    - Add outbound `Export CSV` and `Export Markdown` actions alongside `Export Anki (TSV)` in `ActionService` and `data.tsx`.
  - **Browser APIs / Permissions**: Uses `ActionService.downloadBlobOrFallback` (gated by `BROWSER_CONFIG.supportsDownloads` for Safari safety). Pure client-side parsing (no network).
  - **Edge Cases**: RFC 4180 quoted CSV newlines/commas, BOM stripping, formula-injection escaping (`=`, `+`, `-`, `@`) in CSV export, merging imported tags into `TagRegistry` (`tagRegistry.ts`), `.apkg` SQLite/ZIP parsing via a lightweight WASM/JS unzipper compatible with MV3 CSP.
  - **Planned Test Cases**:
    - Unit tests for Quizlet delimiter parser, CSV column mapper, Markdown Q/A parser, and CSV/Markdown exporters.
    - Integration test importing a sample CSV/Quizlet batch into mocked `chrome.storage.local` and verifying `TagRegistry` hydration and `Card` FSRS initialization.

#### `MF-13` — Lossless Highlights JSON Backup/Import, Click-to-Jump & `#tag` Search Filters
- **Priority**: `P0` | **Effort**: `S`
- **Gap Description**: `HighlightsManager` (`features/highlighter/manager/highlights.tsx`) exports filtered highlights to Markdown, but lacks a dedicated **lossless JSON export/re-import** for highlights-only portability (preserving `highlightSource` `DOMMeta` anchors), lacks **click-to-jump** (`chrome.tabs.create` + scroll-to-highlight range), and lacks `#tag` inline token filtering as offered in StudyFox *Marker*.
- **Technical Implementation Plan**:
  - **Preact UI Changes**:
    - Add `Export JSON` and `Import JSON` buttons to `HighlightsManagerApp` (`features/highlighter/manager/highlights.tsx`) validating `HighlightMark[]` records and deduplicating by `id` or `(url, text, createdAt)`.
    - Add click-to-jump action on `HighlightCardView` that opens/focuses the source URL with `?algoJumpMark=<id>` (or sends a runtime message to the tab) so `Highlighter.applyHighlightsForCurrentPage()` calls `range.startContainer.parentElement?.scrollIntoView({ behavior: 'smooth', block: 'center' })` and briefly pulses the highlight.
    - Parse `#tag` tokens in the search bar to filter `mark.category` and `#tags` inside `mark.note`.
  - **Browser APIs / Permissions**: Uses existing `tabs`, `storage`, and `BROWSER_CONFIG.supportsDownloads`-gated `ActionService.downloadBlobOrFallback`.
  - **Edge Cases**: Cross-SPA jump timing (wait for `MutationObserver` / range restoration before scrolling); malformed JSON import validation; Safari download fallback via `ActionService.triggerDomDownload`.
  - **Planned Test Cases**:
    - Unit tests for JSON highlight schema validator, duplicate merge, and `#tag` filter parser in `tests/unit/features/highlighter/`.
    - E2E test verifying export/re-import round-trip in `highlights.html`.

#### `MF-15` — Semantic Highlight Color Labels & In-Page Margin-Dot Notes
- **Priority**: `P1` | **Effort**: `M`
- **Gap Description**: `highlightOptions.tsx` configures 5-color palettes (`Palette.colors`), but colors have no customizable semantic labels (e.g., *Important*, *Question*, *Definition*, *Example*, *Review*). Additionally, highlights with notes in `highlighter.tsx` only show notes on hover over the range, rather than rendering unobtrusive **margin-dot indicators** (hover to preview, click to edit) like StudyFox *Marker*.
- **Technical Implementation Plan**:
  - **Preact UI Changes**:
    - Extend `Palette` in `types/domain.ts` with optional `labels?: string[]` (5 labels matching `colors`, defaulting to `['Important', 'Question', 'Definition', 'Example', 'Review']`) and add editable label inputs in `features/highlighter/options/highlightOptions.tsx`.
    - Display label tooltips/pills in `HighlighterSwatches` (`features/highlighter/highlighter.tsx`) and `ColorFilterBubbles` (`highlights.tsx`).
    - Render an isolated `#algo-margin-dots-host` (open Shadow DOM) overlay positioning small colored dots aligned to `range.getBoundingClientRect().top` along the viewport/content margin for marks with `note`, opening an inline edit popover on click.
  - **Browser APIs / Permissions**: None; pure DOM `Range.getBoundingClientRect()` + scroll/resize listeners (`requestAnimationFrame`-throttled).
  - **Edge Cases**: Overlapping highlights on the same line (stack/cluster dots); host page horizontal scroll or sticky headers; add `#algo-margin-dots-host` to `isIgnoredMutationNode` (`content/content.ts`).
  - **Planned Test Cases**:
    - Unit tests for palette label persistence and dot vertical clustering math; Playwright test verifying margin dot appears when a note is added and opens popover on click.

---

### Group C: Extension Layouts, Capture & Context Menus

#### `MF-01` — Native Side Panel Support & Popup / Side Panel Layout Toggle
- **Priority**: `P1` | **Effort**: `M`
- **Gap Description**: AlgoRecall currently uses only `action.default_popup` (`popup.html`) and standalone tabs. StudyFox flagship, *Recall*, and *Marker* all leverage Chrome's **Side Panel** so users can keep flashcards, page highlights, or problem notes open beside the active webpage, with a settings toggle between **Popup** and **Side Panel**.
- **Technical Implementation Plan**:
  - **Preact UI Changes**:
    - Add a new `features/dashboard/sidepanel/sidepanel.html` + `sidepanel.tsx` entry in `webpack.config.js` mounting a responsive Side Panel view (`<PopupApp mode="sidepanel" />` + tabbed Quick Review / Current-Page Highlights / Notes views).
    - Add a Layout Preference toggle (`Popup` vs `Side Panel`) in `features/common/settings/settings.tsx` (`ExtensionSettings.displayLayout?: 'popup' | 'sidepanel'`).
  - **Browser APIs / Permissions**:
    - **Chrome**: Add `"sidePanel"` permission and `"side_panel": { "default_path": "features/dashboard/sidepanel/sidepanel.html" }` to `browser/chrome/manifest.json`; call `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick })` gated by `BROWSER_CONFIG`.
    - **Firefox**: Add `"sidebar_action": { "default_panel": "features/dashboard/sidepanel/sidepanel.html" }` to `browser/firefox/manifest.json` (must be excluded from Chrome/Safari manifests in `scripts/check-artifact-isolation.js`).
    - **Safari**: No MV3 `sidePanel` API — guard via `BROWSER_CONFIG.supportsSidePanel` (`false` for Safari) and fall back to opening a popout window or `default_popup`.
  - **Edge Cases**: Manifest isolation check updates in `scripts/check-artifact-isolation.js`; handling `chrome.sidePanel` absence in Jest `chromeMock.js` and Safari builds.
  - **Planned Test Cases**:
    - `npm run check:isolation:all` verifying Firefox `sidebar_action` and Chrome `side_panel` stay isolated.
    - Unit tests for `BROWSER_CONFIG.supportsSidePanel` and layout switcher in `settings.tsx`.

#### `MF-03` — Universal Right-Click "Make Card" Context Menu & Cross-Site Capture
- **Priority**: `P0` | **Effort**: `M`
- **Gap Description**: AlgoRecall's `Highlighter` and `Tracker` only run on the 10 pre-whitelisted coding sites (plus manually added domains in `websites.tsx`). StudyFox *Recall* registers a global `contextMenus` action ("Make card") using `activeTab` so users can highlight text on *any* webpage (blogs, MDN, docs, papers) and instantly create a card pre-filled with the selected text, page title, and source URL.
- **Technical Implementation Plan**:
  - **Preact UI Changes**:
    - Support query params (`?title=...&url=...&selection=...&mode=new`) in `features/tracker/editor/editor.tsx` (and/or Side Panel) to pre-fill `problemTitle`, `problemUrl`, and `textRead`/`approach`.
  - **Browser APIs / Permissions**:
    - Add `"contextMenus"` to `permissions` in **all three** manifests (`chrome`, `firefox`, `safari` — `chrome.contextMenus` is supported in MV3 across all three).
    - Register `chrome.contextMenus.create({ id: 'algorecall-make-card', title: 'Make AlgoRecall Card', contexts: ['selection', 'page'] })` inside `AlgoRecallBackground.handleInstalled()` (`background/background.ts`) and handle `chrome.contextMenus.onClicked` using `info.selectionText`, `tab.url`, and `tab.title` (granted ephemerally via `activeTab` without requiring `<all_urls>` host permissions).
  - **Edge Cases**: Duplicate context menu ID error on service worker restart (call `removeAll` or handle `chrome.runtime.lastError`); privileged URLs (`chrome://`, `about:`); long `selectionText` exceeding URL query limits (pass via temporary `chrome.storage.session` or `chrome.storage.local` handoff key instead of long query strings).
  - **Planned Test Cases**:
    - Unit tests in `tests/unit/background/` for `contextMenus.onClicked` payload handoff and duplicate-create guard.
    - Unit tests in `tests/unit/features/tracker/editor.test.tsx` verifying pre-filled card creation from handoff payload.

#### `MF-02` — Region Screenshot Capture ("Crop & Solve / Occlude")
- **Priority**: `P2` | **Effort**: `L`
- **Gap Description**: StudyFox flagship features **Crop & Solve** (`Ctrl/Cmd+Q`), letting users drag a selection box over any diagram, math problem, or quiz question to capture a cropped screenshot for solving/OCR. AlgoRecall has no screenshot capture or drag-to-crop overlay.
- **Technical Implementation Plan**:
  - **Preact UI Changes**:
    - Add a Shadow DOM `<ScreenCropOverlay />` component injected on command (`chrome.commands`) that lets the user drag a translucent bounding box and sends `{ x, y, width, height, dpr }` to the background/editor.
    - Crop the captured PNG offscreen (via `<canvas>` in an extension page/editor or `OffscreenCanvas` in Chrome) and attach it to a new card or AI prompt.
  - **Browser APIs / Permissions**: Uses existing `activeTab` + `scripting` (`chrome.tabs.captureVisibleTab`) — no `<all_urls>` required if invoked via command/action. Note Safari `captureVisibleTab` behavior and `OffscreenCanvas` availability differences.
  - **Edge Cases**: High-DPI (`window.devicePixelRatio`) scaling math; `Esc` cancellation; pages with `chrome://` restrictions; memory cleanup of base64 image payloads.
  - **Planned Test Cases**:
    - Unit tests for DPR-scaled crop coordinates; E2E test mocking `captureVisibleTab` and verifying cropped attachment opens in `editor.html`.

---

### Group D: Deep Focus & Distraction Blocking (Parity with *Deep Focus*)

#### `MF-16` — Pomodoro Site Blocker, Allowlist Mode, Strict Mode & Blocked-Attempt Analytics
- **Priority**: `P1` | **Effort**: `M`
- **Gap Description**: AlgoRecall's Pomodoro (`features/dashboard/pomodoro/pomodoro.tsx` + `background.ts`) provides focus/break phases, background alarm persistence, action badge countdown, and reflection logs, but **does not block distracting websites** during active focus sessions, lacks an **Allowlist (Deep-Work) mode**, lacks **Strict Mode** (disabling pause/stop/list edits while running), and has no quiet redirect page or per-task blocking analytics.
- **Technical Implementation Plan**:
  - **Preact UI Changes**:
    - Add a **Site Blocker & Focus Rules** panel inside `features/dashboard/pomodoro/pomodoro.tsx` with: Blocklist vs. Allowlist mode toggle, preset category packs (Social, Video, News, Shopping, AI Chat), custom domain input, active task name input, and a **Strict Mode** toggle (`Toggle` component).
    - Create `features/dashboard/pomodoro/blocked.html` + `blocked.tsx` (new Webpack entry) displaying the active focus task, live remaining time (reading `pomodoroState.targetEndTime`), and motivational stats.
    - Add 12-week focus heatmap & blocked-site counters to `pomodoro.tsx` with JSON/CSV export.
  - **Browser APIs / Permissions**:
    - Add `"declarativeNetRequest"` (or `"declarativeNetRequestWithHostAccess"`) and `"declarativeNetRequestFeedback"` (optional) to all three manifests (`chrome`, `firefox` >= 113, `safari` 15.4+). Alternatively, for broader Safari/Firefox MV3 compatibility without broad host permissions, evaluate `declarativeNetRequest` `updateDynamicRules` redirecting `main_frame` requests to `chrome.runtime.getURL('features/dashboard/pomodoro/blocked.html')` vs `webNavigation.onBeforeNavigate` + `chrome.tabs.update` fallback gated by `BROWSER_CONFIG`.
  - **Edge Cases**: Cleaning up dynamic DNR rules automatically when `pomodoroEnd` alarm fires or browser restarts (`resumePomodoroBackground` in `background.ts`); preventing Allowlist mode from blocking `chrome-extension://`, `moz-extension://`, `safari-web-extension://`, or coding platforms (`DEFAULT_WHITELISTED_WEBSITES`); Strict Mode UI lock verification.
  - **Planned Test Cases**:
    - Unit tests in `tests/unit/background/` for DNR rule generation (blocklist vs allowlist) and rule teardown on pause/skip/end.
    - Unit tests in `PomodoroComponents.test.tsx` verifying Strict Mode disables pause/reset/skip controls and rule editing.

---

### Group E: AI Capabilities & Cloud Sync (Parity with StudyFox Flagship & Web)

> **Architectural Note**: AlgoRecall is explicitly marketed as *"100% free, local-first, no signup"* (`manifest.json`, `helpContent.tsx`). Any AI or cloud feature (`MF-04`–`MF-08`) MUST be strictly **opt-in** (disabled by default, zero network calls unless user connects an API key / signs in) so AlgoRecall preserves its zero-telemetry privacy guarantee.

#### `MF-04` — Opt-In AI Assistant (BYOK / Multi-Provider) with Chat, Attachments & Consensus Mode
- **Priority**: `P2` | **Effort**: `L`
- **Gap Description**: StudyFox provides inline AI Solve/Summarize/Chat with photo & PDF attachments and a paid multi-model consensus mode querying 3 frontier models simultaneously via OpenRouter. AlgoRecall has no AI assistant or LLM provider layer.
- **Technical Implementation Plan**:
  - **Preact UI Changes**:
    - Add an opt-in **AI Provider Settings** tab in `settings.tsx` supporting user-supplied API keys (OpenAI, Anthropic, Gemini, OpenRouter, or local Ollama) stored locally (never hardcoded), plus a **Consensus Mode** toggle querying 2–3 configured endpoints concurrently.
    - Add an `AssistantDrawer` Preact component in Side Panel / `editor.tsx` supporting follow-up chat, problem hint generation, and image/PDF attachment upload.
  - **Browser APIs / Permissions**: Optional `host_permissions` or explicit API endpoint permissions (`https://openrouter.ai/*`, etc. requested on demand via `chrome.permissions.request`), `DOMPurify` sanitization on all streamed AI Markdown responses.
  - **Edge Cases**: Rate limiting / partial failure in consensus mode; strict prompt-injection sanitization; zero outbound requests when opt-in is OFF; `connect-src` CSP rules if needed.
  - **Planned Test Cases**:
    - Unit tests with mocked `fetch` verifying concurrent multi-model consensus aggregation, partial provider failure fallback, and zero network calls when disabled.

#### `MF-05` — Webpage-to-Study-Set Generator (Notes, Flashcards, Quiz)
- **Priority**: `P2` | **Effort**: `L`
- **Gap Description**: StudyFox converts a single uploaded PDF/slide deck or active webpage ("Make study material") into structured notes, atomic flashcards, quizzes, and mind maps. AlgoRecall requires manual note entry per problem.
- **Technical Implementation Plan**:
  - **Preact UI Changes**:
    - Add a "Generate Study Set from Page" modal in Popup / Side Panel / `editor.tsx` that extracts clean readable article text from the active tab (via `chrome.scripting.executeScript` on user click using `activeTab`), lets the user pick target outputs (Atomic Flashcards, Structured Notes, Practice Quiz), and previews generated `Card[]` before committing to `fsrsCards`.
  - **Browser APIs / Permissions**: Uses `activeTab` + `scripting` + opt-in AI provider from `MF-04`.
  - **Edge Cases**: Stripping nav/boilerplate/ads before sending context; token-budget chunking for long articles; deduplicating against existing `fsrsCards` by URL/title.
  - **Planned Test Cases**:
    - Unit tests for DOM readability text extractor and JSON-schema validation of generated cards before storage insertion.

#### `MF-06` — Interactive Practice Quiz Mode & Weak-Spot Drill Generator
- **Priority**: `P1` | **Effort**: `L`
- **Gap Description**: StudyFox offers generated practice quizzes with instant step-by-step rationales and persistent **weak-spot tracking** weighting repeated misses. AlgoRecall tracks `lapseReason`, `preConfidence`, and weak tags in `analytics.tsx` and `studyplan.tsx`, but lacks a dedicated multi-question quiz runner UI (MCQ / pattern-recognition drill).
- **Technical Implementation Plan**:
  - **Preact UI Changes**:
    - Create `features/dashboard/quiz/quiz.html` + `quiz.tsx` (or a dedicated mode in `studyplan.tsx`) generating local **Pattern-Identification Quizzes** directly from existing `fsrsCards` (`triggerCue` / `problemTitle` → identify `mentalModel` / `tags` / `timeComplexity` among distractors) — works **100% offline** with zero AI needed, with optional AI-generated rationales (`MF-04`).
    - Weight question selection toward cards with high `lapses`, low `stability`, or weak tags in `TopicGoal`.
  - **Browser APIs / Permissions**: None.
  - **Edge Cases**: Decks with `< 4` distinct tags/mental models (gracefully reduce distractor count or fall back to open-ended self-grade); ensuring quiz practice does not corrupt FSRS `Scheduled` intervals unless the user opts to log it as a review.
  - **Planned Test Cases**:
    - Unit tests for weak-spot weighted sampler and distractor generator; component tests for MCQ grading and rationale reveal.

#### `MF-07` — Interactive Concept / Prerequisite Mind Map Canvas
- **Priority**: `P2` | **Effort**: `L`
- **Gap Description**: AlgoRecall already models `TopicGoal.prerequisiteTagIds` in `types/domain.ts`, but renders only tables/charts in `analytics.tsx`. StudyFox provides an interactive **Mind Map Maker** for structural visualization, drag/rearrange editing, collapsing mastered branches, and "blurting" recall practice.
- **Technical Implementation Plan**:
  - **Preact UI Changes**:
    - Add a `MindMapCanvas` SVG/Preact view in `features/dashboard/analytics/tags/` or `studyplan.tsx` plotting `tagRegistry` + `topicGoals` prerequisite edges with node color coding by FSRS retrievability/mastery, pan/zoom, branch collapse, and a "Blurt Mode" (hide child node labels until clicked).
  - **Browser APIs / Permissions**: None; pure SVG + Preact pointer events (zero external CDN scripts for MV3 CSP).
  - **Edge Cases**: Cyclic `prerequisiteTagIds` graph handling (cycle detection before DAG layout); large tag counts (`50+` nodes) viewport fitting; SVG/JSON export.
  - **Planned Test Cases**:
    - Unit tests for DAG topological layout and cycle detection; component tests for node collapse and blurt-mode toggle.

#### `MF-08` — Opt-In Cloud Sync & Cross-Device Backup
- **Priority**: `P1` | **Effort**: `L`
- **Gap Description**: `features/common/firebase.ts` initializes Firebase App/Auth/Firestore with dummy dev config stubs (`DEFAULT_FIREBASE_CONFIG`), and `package.json` includes `firebase: ^13.4.0`, yet **no authentication or Firestore sync is wired up**. Cross-device transfer relies solely on manual `.json.gz` export/import.
- **Technical Implementation Plan**:
  - **Preact UI Changes**:
    - Add an opt-in **Cloud Sync** section in `settings.tsx` (Sign In / Sync Now / Conflict Resolution status) gated behind an explicit user toggle (off by default).
    - Implement incremental delta sync over `fsrsCards`, `marks`, `tagRegistry`, `topicGoals`, and `reflectionLogs` using deterministic `updatedAt` timestamps and card IDs.
  - **Browser APIs / Permissions**: Requires `identity` (if OAuth) or Firebase email/password + valid `host_permissions` / CSP `connect-src` for Firestore endpoints; note Safari ITP/cookie constraints in extension pages.
  - **Edge Cases**: Offline conflict resolution (last-write-wins per card vs review log union merge so reviews from two devices are never lost); quota/size limits in Firestore documents; ensuring zero Firebase network calls when user is signed out.
  - **Planned Test Cases**:
    - Unit tests for `historyLog` union merge & conflict resolver; integration tests with mocked Firestore client verifying offline queue replay.

---

### Group F: Adjacent Utilities, LMS Reach & Localization (Parity with *Citepad*, *Pacer* & Flagship)

#### `MF-17` — One-Click Webpage Citation & Bibliography Manager (Parity with *Citepad*)
- **Priority**: `P2` | **Effort**: `M`
- **Gap Description**: StudyFox *Citepad* generates APA/MLA/Chicago citations from webpage metadata into per-paper bibliography projects with duplicate detection and reference manager export. AlgoRecall stores only `{ url, title, createdAt }` in `bookmarks` (`types/domain.ts`).
- **Technical Implementation Plan**:
  - **Preact UI Changes**:
    - Add a `CitationEntry` schema to `types/domain.ts` and a Bibliography tab/page (`features/common/citations/`) extracting `<meta name="citation_*">`, OpenGraph, JSON-LD, author, and publish date via `activeTab` + `scripting`, formatting APA/MLA/Chicago/BibTeX, detecting duplicate URLs/DOIs, and exporting `.bib` / `.ris` / Markdown.
  - **Browser APIs / Permissions**: Existing `activeTab` + `scripting` + `storage`; optional DOI/ISBN lookup switch **OFF by default** so zero network requests occur unless explicitly enabled.
  - **Edge Cases**: Missing author/date metadata fallback ("n.d."); escaping special BibTeX characters; Safari download fallback.
  - **Planned Test Cases**:
    - Unit tests for APA/MLA/Chicago/BibTeX formatters and duplicate URL/DOI detector.

#### `MF-18` — HTML5 Lecture / Editorial Video Speed & Audio Controller (Parity with *Pacer*)
- **Priority**: `P2` | **Effort**: `M`
- **Gap Description**: StudyFox *Pacer* adds variable playback speed, silence skipping, and audio boost for HTML5 `<video>` elements. AlgoRecall has no media/video playback controls for coding tutorial or lecture videos (e.g., AlgoMonster/YouTube embedded walkthroughs).
- **Technical Implementation Plan**:
  - **Preact UI Changes**:
    - Add a compact `VideoPacerControl` toggleable in Popup / content script (or optional module) adjusting `HTMLMediaElement.playbackRate`, Web Audio API `GainNode` boost (`1x–3x`), and optional `AnalyserNode` silence fast-forward.
  - **Browser APIs / Permissions**: Existing content script / `activeTab` + `scripting`; Web Audio `AudioContext` (note CORS restrictions on cross-origin `<video>` streams when using `createMediaElementSource`).
  - **Edge Cases**: Cross-origin media elements throwing `MediaElementAudioSource` CORS silence (fall back to `playbackRate`-only mode without `AudioContext`); restoring normal speed on toggle off.
  - **Planned Test Cases**:
    - Unit tests for playback rate clamping (`0.25x–4.0x`) and CORS fallback guard.

#### `MF-19` — Academic LMS & Study Portal Domain Presets
- **Priority**: `P2` | **Effort**: `S`
- **Gap Description**: AlgoRecall's `DEFAULT_WHITELISTED_WEBSITES` (`features/common/constants.ts`) and manifests cover 10 coding platforms (`algo.monster`, `leetcode.com`, `codeforces.com`, etc.). StudyFox targets 11 academic LMS/quiz platforms (Canvas, Blackboard, Moodle, Google Forms, Kahoot!, Wayground (Quizizz), D2L Brightspace, Schoology, Cengage WebAssign, Pearson MyLab, Sakai).
- **Technical Implementation Plan**:
  - **Preact UI Changes**:
    - Add curated one-click **Platform Preset Packs** ("Competitive Programming", "System Design & Docs", "University LMS & Quizzes") in `features/common/websites/websites.tsx` so users can opt into LMS domains using existing `optional_host_permissions` / `optional_permissions` (`chrome.permissions.request` + `chrome.scripting.registerContentScripts`) without bloating default `host_permissions` across all 3 manifests.
    - Add LMS title/heading extraction heuristics in `content/utils.ts` (`getExtractedProblemTitle`).
  - **Browser APIs / Permissions**: Uses existing `optional_host_permissions` (Chrome) / `optional_permissions` (Firefox, Safari) and `scripting`.
  - **Edge Cases**: Multi-tenant LMS subdomains (e.g., `*.instructure.com`, `*.blackboard.com`) permission matching; Safari per-site permission prompt UX.
  - **Planned Test Cases**:
    - Unit tests for preset pack batch permission request & `WhitelistedWebsitesManager` registration.

#### `MF-20` — Internationalization (`i18n`) & Multi-Language UI Support
- **Priority**: `P2` | **Effort**: `M`
- **Gap Description**: StudyFox supports 15 interface languages. AlgoRecall hardcodes English strings across all `.tsx` components and HTML pages with no `_locales/` directory or `chrome.i18n` / translation provider.
- **Technical Implementation Plan**:
  - **Preact UI Changes**:
    - Introduce a lightweight `useTranslation()` hook / `i18n` dictionary (`features/common/i18n/`) backed by `chrome.i18n` + user-selectable `language` override in `UserSettings`, migrating strings incrementally starting with Popup, Tracker overlay, and Settings.
  - **Browser APIs / Permissions**: Standard MV3 `_locales/en/messages.json` + `default_locale: "en"` in all three manifests (`chrome`, `firefox`, `safari`).
  - **Edge Cases**: RTL layout mirroring (`dir="rtl"`); keeping date/number formatting (`Intl.DateTimeFormat`) consistent with `YYYY-MM-DD` storage keys (`fsrsActivity` must remain ISO-formatted regardless of display locale).
  - **Planned Test Cases**:
    - Unit tests verifying fallback to `en` for missing keys and verifying `fsrsActivity` keys remain locale-independent `YYYY-MM-DD`.
