# Research Report: `"type":"page"` Records, Orphaned References, and Backup Hygiene

## Executive Summary

In AlgoRecall's Version 3 NDJSON backup format, `"type":"page"` records serve as a **transient, export-time URL deduplication and metadata lookup table** (`{ id, url, title, icon }`). They are **not** a persistent entity stored in `chrome.storage.local`; instead, `BackupManager.exportBackup()` synthesizes them on the fly by scanning `bookmarks`, `fsrsCards`, `marks`, and meaningful `approachDrafts`, assigning each unique URL a sequential surrogate integer `id` (`0..N-1`), and replacing inline URL/title/icon fields on exported `card`, `mark`, `bookmark`, and `draft` records with a compact numeric pointer `u`.

Empirical inspection of the sample backup (`algo_pro_backup_2026-12-02 (2).json`) and a full trace of the export/import/storage pipeline reveal **two distinct phenomena** behind the appearance of "orphaned" or seemingly unreferenced `"type":"page"` records:

1. **Apparent Orphans Due to Multi-Entity Ownership & Ordering (Observed in Sample Backup):**
   In `algo_pro_backup_2026-12-02 (2).json`, all **70** `"type":"page"` records (`id: 0..69`) actually *are* referenced by at least one record across `{card, mark, bookmark, draft}` (**0** dangling `page` records). However, 14 of the first 24 pages (`id: 0..23`) have no `card` pointing to them—they are referenced only by `bookmark` + `mark` (9 pages), `bookmark` only (2 pages: `id: 10, 12`), or `bookmark` + `draft` (1 page: `id: 8`)—while `id: 68, 69` are referenced only by `draft` records and carry blank `title: ""` and `icon: ""`. Because `page` records are emitted at the top of the NDJSON stream (ordered by `bookmarks` first, then `fsrsCards`, `marks`, `approachDrafts`), pages without cards appear unassociated when inspecting `page` and `card` lines alone.
2. **True Stale / Ghost Metadata & Export Pipeline Orphan Vectors:**
   - **Unpruned `bookmarks` in `chrome.storage.local`:** Creating a highlight in `features/highlighter/highlighter.tsx` (`saveHighlight()`, lines 1450–1466) automatically appends a `BookmarkItem` to `chrome.storage.local.bookmarks`. Deleting a highlight (`deleteHighlight()` in `features/highlighter/highlighter.tsx` or `deleteMark()` in `features/highlighter/manager/highlights.tsx`) **never** removes the corresponding `BookmarkItem`, and no UI exists to delete bookmarks. These stale bookmarks persist indefinitely, get exported as `{"type":"bookmark","data":{"u":<id>}}`, and force `"type":"page"` records to be emitted for pages with zero cards, marks, or drafts (e.g., `id: 10` and `id: 12` in the sample backup).
   - **Pre-allocation Before Draft Normalization Filtering:** In `BackupManager.exportBackup()`, `getOrCreatePageId(baseUrl)` is called in a first pass over `meaningfulDrafts` (lines 228–234) *before* `normalizeDraftEntry()` is evaluated in the second pass (lines 268–276). Any draft skipped by `if (!normalizedDraft) continue;` leaves behind an allocated `"type":"page"` record with zero referencing records.
   - **URL Normalization Mismatches:** `bookmarks`, `fsrsCards`, and `marks` are indexed by **raw** `url` / `problemUrl`, whereas `approachDrafts` keys are normalized via `extractDraftBaseUrl()` → `normalizeDraftUrl()` (stripping `?query`, `#hash`, whitespace, and trailing `/`). Trailing-slash or query/hash differences for the same logical page produce duplicate `"type":"page"` entries.

To eliminate true orphaned `"type":"page"` records and prevent stale bookmark accumulation, we recommend a **two-layer strategy**:
1. **Export-Time Reachability Pruning & Dense Re-indexing** in `BackupManager.exportBackup()`: collect `page` records lazily *only* for actually emitted `card`, `mark`, `bookmark`, and `draft` records (or run a reachability pass over emitted `u` values, compacting `pages` to dense `0..M-1` and remapping `u` before streaming and hashing), guaranteeing `counts.pages === M` and zero unreferenced `"type":"page"` lines.
2. **Runtime & Export Hygiene for Stale `bookmarks`**: prune `BookmarkItem` entries when the last highlight mark for a URL is deleted (and/or omit orphaned bookmarks that have no matching `card`, `mark`, or `draft` during export, if `bookmarks` is strictly a metadata cache).

---

## Purpose & Codebase Trace of `"type":"page"` Records

### 1. Schema & Role
In [`types/backup.ts`](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/types/backup.ts#L60-L77), `PageRecord` is defined as:
```ts
export interface PageRecord {
    type: 'page';
    data: {
        id: number;    // Numeric surrogate key referenced by `u` in card/mark/bookmark/draft
        url: string;   // Canonical page URL
        title: string; // Problem or page title
        icon: string;  // Favicon URL or base64 representation
    };
}
```
`"type":"page"` records **do not exist in `chrome.storage.local`**. They exist solely in the V2/V3 NDJSON backup format to deduplicate repeated `(url, title, icon)` strings across `card`, `mark`, `bookmark`, and `draft` records:
- **Cards** ([`CardRecordData`](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/types/backup.ts#L83-L130)): strip `problemUrl` and `problemTitle`, storing `u?: number`.
- **Marks** ([`MarkRecordData`](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/types/backup.ts#L145-L168)): strip `url`, storing `u?: number`.
- **Bookmarks** ([`BookmarkRecordData`](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/types/backup.ts#L183-L197)): strip `url`, `title`, and `meta.favIconUrl`, storing `u?: number` (plus any remaining `meta` keys).
- **Drafts** ([`BackupDraftData`](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/types/backup.ts#L200-L230)): keep `key`, `draft`, optional `updatedAt`, and attach `u?: number`.

### 2. Runtime Capture & UI Consumers of Page Metadata
At runtime, URLs, titles, and favicons are captured and consumed across three storage keys:

| Storage Key | Where Captured | Title / Icon Source | UI / Feature Consumers |
| :--- | :--- | :--- | :--- |
| `fsrsCards` (`Card[]`) | [`features/tracker/tracker.tsx`](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/tracker/tracker.tsx#L3200) | `Utils.getExtractedProblemTitle()` (`content/utils.ts:240`) or `document.title`; no icon stored | Popup, Forecast, Study Plan, Search, Stats, Editor |
| `bookmarks` (`BookmarkItem[]`) | [`features/highlighter/highlighter.tsx`](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/highlighter/highlighter.tsx#L1450-L1466) | `getExtractedProblemTitle()` + `getFaviconUrl()` (`content/utils.ts:313`) | Highlights Manager ([`highlights.tsx`](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/highlighter/manager/highlights.tsx#L256)), Drafts View ([`drafts.tsx`](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/tracker/drafts/drafts.tsx#L120)), Editor ([`editor.tsx`](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/tracker/editor/editor.tsx#L945)) |
| `marks` (`HighlightMark[]`) | [`features/highlighter/highlighter.tsx`](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/highlighter/highlighter.tsx#L1433-L1442) | `url` only (relies on `bookmarks` for title) | Content script highlighter, Highlights Manager |
| `approachDrafts` (`Record<string, DraftEntry \| string>`) | [`features/tracker/tracker.tsx`](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/tracker/tracker.tsx#L2575), [`editor.tsx`](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/tracker/editor/editor.tsx#L1330) | Keyed by `normalizeDraftUrl(url)` or `url::__new__`; no title/icon stored | Tracker, Editor, Drafts View |

### 3. Export & Import Pipeline Trace
- **Export (`BackupManager.exportBackup()`, [`backupManager.ts:181-478`](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/common/data/backupManager.ts#L181-L478)):**
  - Lines 195–210: Defines `pages: BackupPageData[] = []`, `urlToPageId = new Map<string, number>()`, and `getOrCreatePageId(url, title = '', icon = '')`. When a URL is seen again with a non-empty `title` or `icon` and the existing `pages[id]` field is empty, it backfills `pages[id].title` / `pages[id].icon`.
  - Lines 212–234: Populates `pages` in strict order:
    1. `raw.bookmarks` (`b.url, b.title, b.meta?.favIconUrl`)
    2. `raw.fsrsCards` (`c.problemUrl, c.problemTitle`)
    3. `raw.marks` (`m.url`)
    4. `getMeaningfulDraftEntries(raw.approachDrafts)` (`extractDraftBaseUrl(key)`)
  - Lines 237–289: Maps `bookmarks`, `fsrsCards`, `marks`, and `meaningfulDrafts` to `dupBookmarks`, `dupCards`, `dupMarks`, `dupDrafts` with `u` pointing into `urlToPageId`.
  - Lines 292–355: `generateLines()` emits `header` (with `counts.pages = pages.length`), then all `page` lines, then `card`, `mark`, `bookmark`, `draft`, `activity`, `weights`, `settings`, `tagregistry`.
  - Lines 357–386: Streams lines through `Fnv1aHasher` (computing 32-bit FNV-1a over each line + `"\n"`), counts `totalCount`, and appends `footer` (`{ checksum, count: totalCount }`).
- **Stream Validation (`BackupManager.validateStream()`, [`backupManager.ts:697-781`](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/common/data/backupManager.ts#L697-L781)):**
  - Validates line 0 is `header` (`version <= 3`), every line is valid JSON passing `isValidBackupRecord()`, `footer` is present, and `Fnv1aHasher` digest matches `footer.data.checksum`.
  - **Does not** validate `header.data.counts` against actual record counts or `footer.data.count`.
- **Import (`BackupManager.importBackup()`, [`backupManager.ts:489-686`](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/common/data/backupManager.ts#L489-L686)):**
  - Line 558: Stores each `"type":"page"` record in a sparse array `pages[parsed.data.id] = parsed.data`.
  - Lines 591–641: Hydrates `reconstructedCards`, `reconstructedBookmarks`, `reconstructedMarks`, and `importedDrafts` by indexing `pages[record.u]`.
  - Lines 670–675: Prunes redundant `approachDrafts` via `pruneApproachDrafts()` and writes `storageUpdate` to `chrome.storage.local`. `pages` is discarded after import.
- **Legacy Import (`BackupManager.importLegacy()`, [`backupManager.ts:790-885`](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/common/data/backupManager.ts#L790-L885)):**
  - Imports V1/uncompressed JSON (`Card[]` or `{ cards, marks, bookmarks, approachDrafts, ... }`). Does not use `"type":"page"` or `u` references; expects inline `problemUrl`/`url` fields.

---

## Root Causes: Why Orphaned `"type":"page"` Records Appear in Backups

### 1. Breakdown of `algo_pro_backup_2026-12-02 (2).json`
Analyzing all 183 non-footer records in the sample backup (`counts`: `70` pages, `56` cards, `25` marks, `24` bookmarks, `3` drafts, `1` tagregistry):

| Referencing Entity Combination | Page Count | Notes |
| :--- | :---: | :--- |
| `card` only | 44 | Pages `24..67` |
| `bookmark` + `mark` | 9 | Highlighted pages without cards |
| `bookmark` + `card` + `mark` | 8 | Pages with all three |
| `bookmark` + `card` | 4 | Card exists, highlights deleted or none |
| `bookmark` only | 2 | **Pages `10` and `12`** — stale bookmarks with no card, mark, or draft |
| `draft` only | 2 | **Pages `68` and `69`** — `title: ""`, `icon: ""` |
| `bookmark` + `draft` | 1 | **Page `8`** — stale bookmark + draft |
| **Unreferenced by all 4** | **0** | All 70 pages are referenced by at least one record |

### 2. Why True Orphans & Ghost Pages Occur
1. **Unpruned `bookmarks` Outlive Deleted Highlights (`highlighter.tsx:1512-1529`, `highlights.tsx:845-854`):**
   - `saveHighlight()` adds a `BookmarkItem` to `chrome.storage.local.bookmarks` if the URL is not already present.
   - `deleteHighlight()` and `HighlightsManager` delete from `marks` only—they never check if any `marks` remain for that URL and never remove the `BookmarkItem`.
   - Because `bookmarks` has no user-facing management UI, deleting all highlights on a page leaves behind an invisible `BookmarkItem`. On export, `exportBackup()` emits both a `bookmark` record and a `page` record for that URL (e.g., `id: 10` and `id: 12` in the sample backup).
2. **Two-Pass Draft Registration vs. Normalization Filtering (`backupManager.ts:228-234` vs. `268-276`):**
   - Pass 1 calls `getOrCreatePageId(baseUrl)` for every entry in `getMeaningfulDraftEntries(raw.approachDrafts)`.
   - Pass 2 calls `normalizeDraftEntry(draft, baseUrl || key, exportTimestamp)` and executes `if (!normalizedDraft) continue;`.
   - If a draft passes `hasMeaningfulDraftContent()` but is rejected by `normalizeDraftEntry()`, Pass 1 has already created a `page` record that Pass 2 never references.
3. **URL Normalization Divergence Across Entities (`backupManager.ts:213-234` vs. `cardUtils.ts:107-150`):**
   - `bookmarks`, `fsrsCards`, and `marks` use raw URLs (`b.url`, `c.problemUrl`, `m.url`) as keys in `urlToPageId`, whereas `approachDrafts` uses `extractDraftBaseUrl(key)` → `normalizeDraftUrl()` (which strips trailing slashes, `?query`, and `#hash`).
   - A card or mark with `https://algo.monster/problems/two_sum/` and a draft with `https://algo.monster/problems/two_sum` create **two** separate `page` records.
4. **Blank `title` / `icon` on Draft-Only or Mark-Only Pages (`backupManager.ts:223-234`):**
   - `getOrCreatePageId(m.url)` and `getOrCreatePageId(baseUrl)` pass no `title` or `icon`. Unless a `bookmark` or `card` with the exact same URL also exists, the resulting `page` record has `title: ""` and `icon: ""` (e.g., `id: 68, 69`).

---

## Edge-Case & Failure-Mode Analysis

| Edge Case | Current Behavior & Failure Mode |
| :--- | :--- |
| **Deleting a card, mark, bookmark, or draft** | Deleting a `card` or `draft` removes it from `fsrsCards`/`approachDrafts`, so `exportBackup()` won't emit a `page` for it—*unless* a `bookmark` or `mark` remains. Deleting all `marks` for a URL leaves its `BookmarkItem` behind, keeping the `page` alive indefinitely. |
| **Shared URLs across entities** | `urlToPageId` deduplicates exact-string matches and backfills empty `title`/`icon` when a later source has them. However, if a `card` is deleted while a `mark` remains, the `page` retains `title`/`icon` only if a `bookmark` also exists. |
| **URL normalization mismatches** | `cleanUrl()` (`cardUtils.ts:107`) preserves trailing slashes; `normalizeDraftUrl()` (`cardUtils.ts:123`) strips them. `exportBackup()` does not normalize `b.url`, `c.problemUrl`, or `m.url`, causing duplicate `page` records when variants coexist. |
| **Empty/missing URLs on records** | If `b.url`, `c.problemUrl`, or `m.url` is `""` or `undefined`, `getOrCreatePageId()` returns `null` and the exported record has `u: undefined` (omitted in JSON). |
| **Dangling `u` or sparse `page.id` on import** | `importBackup()` stores `pages[parsed.data.id] = parsed.data`. If `u` is out-of-bounds or missing, `reconstructedCards`/`Bookmarks`/`Marks` retain the raw `u` property with `problemUrl`/`url` undefined! Re-exporting preserves the broken `u` without a `page` record. |
| **`counts.pages` & FNV-1a checksum** | `validateStream()` verifies the FNV-1a checksum over all lines from `header` through the last non-`footer` line, but does **not** check `header.data.counts.pages`. Any post-hoc filtering of `page` lines without updating `header.data.counts.pages`, `footer.data.count`, and `footer.data.checksum` will fail checksum validation on import. |
| **Round-trip export → import → re-export** | True unreferenced `page` records in an imported file are ignored by `importBackup()` and dropped on re-export. However, stale `bookmark` records (like `id: 10, 12`) are restored into `chrome.storage.local.bookmarks` and re-emitted on every subsequent export. |
| **Legacy V1/JSON imports (`importLegacy`)** | Legacy JSON has no `page` table; `importLegacy()` writes `cards`, `marks`, `bookmarks` directly to storage. If a V2/V3-shaped object is fed to `importLegacy()`, `u` references are not resolved. |

---

## Strategy to Prevent Orphaned `"type":"page"` Records in Backups

### 1. Export-Time Lazy Allocation + Reachability Compaction (Zero-Orphan Invariant)
Ensure `exportBackup()` **only** emits `"type":"page"` records that are actively referenced by at least one emitted `card`, `mark`, `bookmark`, or `draft`:

1. **Unify URL-to-Page Registration with Record Emission (Single-Pass):**
   - Build `dupBookmarks`, `dupCards`, `dupMarks`, and `dupDrafts` **first**, calling `getOrCreatePageId(...)` **only** when a record is actually going to be pushed to its output array (e.g., for drafts, call `getOrCreatePageId(baseUrl)` *after* `normalizeDraftEntry()` succeeds and is non-null).
   - For metadata enrichment (e.g., if `bookmarks` is processed before `cards`), `getOrCreatePageId` still backfills `title` and `icon` on the shared `BackupPageData` entry.
2. **Defensive Reachability & Dense Re-indexing Pass (Safety Net):**
   - Before `generateLines()` runs, collect `referencedIds = new Set<number>()` from `u` across `dupCards`, `dupMarks`, `dupBookmarks`, and `dupDrafts`.
   - Filter `pages` to `activePages = pages.filter(p => referencedIds.has(p.id))`.
   - Build `oldIdToNewId = new Map<number, number>()` assigning dense indices `0 .. activePages.length - 1`, update each `p.id = newId`, and remap `record.u = oldIdToNewId.get(record.u)` on all `dupCards`, `dupMarks`, `dupBookmarks`, and `dupDrafts`.
   - Set `header.data.counts.pages = activePages.length`.
   - Stream `header` → `activePages` → entities → `footer` so `Fnv1aHasher` and `totalCount` reflect the compacted output.

### 2. Runtime & Export Hygiene for Stale `bookmarks`
Because `bookmarks` is an internal title/icon cache populated solely by the highlighter (`highlighter.tsx:1456`):
- **Option A (Runtime Pruning — Recommended):** When deleting a highlight in `highlighter.tsx:deleteHighlight()` and `highlights.tsx`, check if any remaining `marks` share that `url`. If none remain, remove the `BookmarkItem` from `chrome.storage.local.bookmarks` in the same `chrome.storage.local.set()` call.
- **Option B (Export-Time Orphaned Bookmark Filtering):** In `exportBackup()`, skip exporting a `BookmarkItem` if its URL has no matching `card`, `mark`, or `draft`—*only* safe if `bookmarks` is confirmed never to be used as standalone user-saved bookmarks. (Note: Option A is cleaner because it also keeps `chrome.storage.local.bookmarks` tidy.)

### 3. Trade-Offs & Compatibility
- **Backwards/Forwards Compatibility:** Dense `0..M-1` `page.id` values and `u` remapping remain 100% compatible with V3 `importBackup()`, `validateStream()`, and sparse-array `pages[parsed.data.id]` indexing.
- **Checksum Integrity:** Because compaction happens *before* `generateLines()` feeds `Fnv1aHasher`, the checksum and `footer.data.count` are always consistent.
- **Trade-off on Stale Bookmarks:** Pruning `bookmarks` when the last mark is deleted means if a user highlights a page, deletes the highlight, and still has a `draft` on that page, `drafts.tsx` will fall back to deriving the title from the URL slug unless a card/bookmark exists. (Guarding bookmark pruning on `!hasMarks && !hasDraft` or `!hasMarks` avoids even that minor title fallback.)

---

## Recommended Next Steps & Verification Plan

1. **Implement Export-Time Single-Pass + Reachability Compaction** in [`features/common/data/backupManager.ts`](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/common/data/backupManager.ts):
   - Move draft `getOrCreatePageId(baseUrl)` after `normalizeDraftEntry()` validation.
   - Add a reachability filter + dense `0..M-1` `id`/`u` remapping pass before `generateLines()`.
2. **Implement Runtime Bookmark Pruning** in [`features/highlighter/highlighter.tsx`](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/highlighter/highlighter.tsx) and [`features/highlighter/manager/highlights.tsx`](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/highlighter/manager/highlights.tsx) when the last mark for a URL is deleted.
3. **Add Unit & Integration Tests** in [`tests/unit/features/common/data/backupManager.test.ts`](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/tests/unit/features/common/data/backupManager.test.ts):
   - Assert every exported `page.data.id` is referenced by at least one `card`, `mark`, `bookmark`, or `draft`, and `pages` are densely indexed `0..N-1` matching `header.data.counts.pages`.
   - Test draft filtering (`normalizeDraftEntry` returning `null`) does not leave an orphaned `page`.
   - Test round-trip `exportBackup()` → `importBackup()` → `exportBackup()` preserves checksum integrity and produces zero orphaned `page` records.
4. **Run Verification Gates:**
   - `npm run build` and `npm test` (per `AGENTS.md` Rule 1).
   - `npm run check:isolation` (per `AGENTS.md` Rule 5).
