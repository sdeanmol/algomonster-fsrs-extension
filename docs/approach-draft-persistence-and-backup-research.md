# Approach Draft Persistence, Pruning, and Backup Integration — Research & Architecture

> **Scope**: Cross-browser MV3 extension (Chrome, Firefox, Safari) — `approachDrafts` lifecycle, standalone draft persistence, backup/restore integration, pruning rules, URL normalization, concurrency, and UI/UX indicators.  
> **Status**: Research & design specification (no application code modified).

---

## 1. Executive Summary & Current-State Baseline

AlgoRecall already persists unsaved `approachDrafts` in `chrome.storage.local` across the inline Tracker widget, the fullscreen Markdown editor (`editor.html`), and the Page Highlighter. Recent hardening introduced `hasMeaningfulDraftContent()`, `getMeaningfulDraftEntries()`, `updateApproachDrafts()`, `normalizeDraftUrl()`, `BackupManager.pruneApproachDrafts()`, and race guards (`_draftRefreshGeneration`, `_pendingDeletedDraftUrl`, `isActivelyEditingDraft()`, and `mode=draft`).

However, cross-examining the codebase reveals **four structural gaps** that cause silent data loss, backup blind spots, and subtle state collisions:
1. **Backups exclude `approachDrafts` entirely**: `BackupManager.exportBackup()` does not read or serialize `approachDrafts`, forcing `SettingsPage` to display `#settings-unsaved-drafts-warning` (`"{N} unsaved approach draft(s) is/are not included in backups until saved as a card/cards."`).
2. **Single-slot-per-URL key model**: `approachDrafts` is keyed only by `cleanUrl` (without `__new__` or per-draft IDs), causing `+ Add Card` drafts to collide with first-card drafts and making `handleDeleteCard()` destroy an unrelated `__new__` draft when the last card for a URL is deleted.
3. **Cross-surface field & normalization drift**: `Tracker` overwrites/drops `plainSummary` and `confusableCardIds` authored in `editor.tsx`; `editor.tsx` and `highlighter.tsx` use inline `.split('?')[0].split('#')[0]` instead of `cleanUrl()`/`normalizeDraftUrl()`; and `EditorApp` lacks a `chrome.storage.onChanged` listener, allowing it to resurrect a draft after `Tracker` promotes it to a card.
4. **Per-context-only serialization**: `updateApproachDrafts()` (`draftUpdateQueue`) serializes writes within a single JS context, not across open tabs (`tracker.tsx` + `editor.tsx`), and `isActivelyEditingDraft()` drops incoming `chrome.storage.onChanged` updates without replaying them.

### Verified Current-State Baseline

| Component / File | Symbol & Line Numbers | Current Behavior |
|---|---|---|
| `features/common/utils/cardUtils.ts` | `cleanUrl` (`L107-115`), `normalizeDraftUrl` (`L123-132`) | `cleanUrl` strips `?` and `#` only; `normalizeDraftUrl` also trims and strips trailing `/`. |
| `features/common/utils/cardUtils.ts` | `MEANINGFUL_DRAFT_TEXT_FIELDS` (`L134-141`), `hasMeaningfulDraftContent` (`L149-173`), `getMeaningfulDraftEntries` (`L180-190`) | Treats legacy non-empty strings, objects with any non-empty trimmed `approach` / `timeComplexity` / `spaceComplexity` / `triggerCue` / `mentalModel` / `plainSummary`, or non-empty `confusableCardIds` as meaningful. Ignores `tags` alone. |
| `features/common/utils/cardUtils.ts` | `draftUpdateQueue` (`L192`), `updateApproachDrafts` (`L270-305`) | Module-level promise chain: `storageGetDrafts` -> `updater` -> deletes keys failing `hasMeaningfulDraftContent` -> `storageSetDrafts`. |
| `features/tracker/tracker.tsx` | `isActivelyEditingDraft` (`L1988-1998`), `refreshWidgetState` (`L2235-2309`) | Guards async `approachDrafts` hydration with `_draftRefreshGeneration`, `isActivelyEditingDraft()`, `modeKey`, and `_pendingDeletedDraftUrl`. |
| `features/tracker/tracker.tsx` | `saveDraft` (`L2442-2480`), `flushPendingDraftSave` (`L2485-2491`), `_persistDraftNow` (`L2497-2528`) | Debounces 150ms (or immediate) for `!existingId`; writes `approach`, `tags`, `timeComplexity`, `spaceComplexity`, `triggerCue`, `mentalModel` via `updateApproachDrafts`. |
| `features/tracker/tracker.tsx` | `handleDeleteCard` (`L2929-2944`), `handleFullscreen` (`L3006-3057`), `handleRatingBarClick` (`L3065-3161`) | `handleFullscreen` flushes draft and passes `isDraft: true`; `handleRatingBarClick` requires non-empty `approach` (`L3068`), creates `Card`, deletes `drafts[targetCleanUrl]` with `_pendingDeletedDraftUrl`. |
| `features/tracker/editor/editor.tsx` | `EditorApp.saveContentToStorage` (`L729-820`), `EditorApp.loadContentFromStorage` (`L822-982`), `handleUnloadSave` (`L991-1005`) | Uses `updateApproachDrafts` when `!existingCard`, preserving `existingDraft` fields (`plainSummary`, `confusableCardIds`, `tags`). No `chrome.storage.onChanged` listener. |
| `features/tracker/editor/editor.tsx` | `EditorManager.loadContent` (`L1407-1506`), `EditorManager.saveContent` (`L1513-1583`) | Fallback class: checks `this.isDraftMode` (`L1448`) but never parses `mode=draft` from URL params; `saveContent` omits `triggerCue`, `mentalModel`, `plainSummary`, `confusableCardIds`. |
| `features/highlighter/highlighter.tsx` | `linkHighlightToApproach` (`L1218-1315`) | Cleans URL inline (`L1218`), compares `c.problemUrl === cleanUrl` (`L1245`), appends snippet to `targetCard` or `currentDrafts[cleanUrl].approach` via `updateApproachDrafts` (`L1289-1303`). |
| `content/content.ts` | `handleStorageChange` (`L435-438`, `L473-477`) | Refreshes widget on `fsrsCards` changes and on `approachDrafts` changes when `!this.tracker.isActivelyEditingDraft?.()`. |
| `background/background.ts` | `onStorageChanged` (`L420-422`), `open_fullscreen_editor` (`L483-500`) | Appends `&mode=draft` when `message.isDraft` is truthy. Never reads `approachDrafts` for FSRS scheduling/notifications. |
| `features/common/data/backupManager.ts` | `exportBackup` (`L172-448`), `importBackup` (`L459-649`), `validateStream` (`L660-739`), `importLegacy` (`L748-833`), `pruneApproachDrafts` (`L841-918`) | Exports 11 V2 NDJSON record types (`VALID_BACKUP_RECORD_TYPES`, `features/common/constants.ts:266-268`), FNV-1a checksummed + gzipped. Excludes `approachDrafts` on export; prunes empty/identical-approach drafts on import. |
| `features/common/settings/settings.tsx` | `DataPanel` (`L641-769`, `#settings-unsaved-drafts-warning` `L696-716`), `SettingsApp.reloadSettings` (`L1214-1259`) | Computes `unsavedDraftCount` via `getMeaningfulDraftEntries` and updates live on `approachDrafts` / `fsrsCards` storage changes. |
| `features/common/services/actionService.ts` | `executeAction('export-backup')` (`L142-145`), `exportBackup` (`L318-327`) | Invokes `BackupManager.exportBackup()` with no arguments (falls back to `data.html?action=export`). |

---

## 2. Standalone `approachDraft` Saving Design Options & Trade-offs

Currently, drafts save automatically in `Tracker` and `EditorApp`, **but** a user cannot save an unrated problem note as a durable, backup-eligible entity without either (a) rating it via `handleRatingBarClick()` (which immediately enters FSRS scheduling) or (b) leaving it in `approachDrafts` (which is excluded from backups and limited to one draft per URL).

### Option A: Keep `approachDrafts` as Ephemeral Scratchpad + Add "Save Without Rating" Card Promotion
- **Mechanism**: Add a `"Save as Unrated Card"` (or `"Save Note"`) button in `Tracker` and `EditorApp` that creates a `Card` in `fsrsCards` with an unscheduled/suspended or `State.New` status (`due` unset or deferred), deletes the draft, and lets backups/UI treat it as a normal card.
- **Pros**: Zero backup schema changes; drafts remain strictly transient; metadata (`plainSummary`, `confusableCardIds`) immediately lives on `Card`.
- **Cons**: Pollutes `fsrsCards` and FSRS due-card queries (`background.ts:738, 856`, `tracker.tsx:2531`) unless every scheduler/analytics/heatmap consumer is updated to filter out unrated/suspended cards. Users who intentionally leave notes as drafts ("not ready for FSRS yet") still lose unsaved drafts on device migration if they don't click "Save Note".

### Option B: First-Class Standalone `approachDrafts` Storage + Backup Integration (Recommended)
- **Mechanism**: Keep `approachDrafts` in `chrome.storage.local` as a first-class, durable store for unscheduled work-in-progress notes, enriched with `updatedAt?: number`, normalized URL keys, full field parity (`plainSummary`, `confusableCardIds`), and native inclusion in V2/V3 backups. Optionally pair with an explicit `"Save as Card"` / rating promotion flow.
- **Pros**: Clean separation between **active FSRS cards** (`fsrsCards`) and **unscheduled drafts** (`approachDrafts`); zero risk of polluting FSRS due counts, heatmaps, or review streaks; protects all user-authored notes in backups by default.
- **Cons**: Requires backup schema extension (`'draft'` record type), cross-surface field parity fixes in `Tracker`, and clear UI distinction between "Draft Saved" and "Saved to FSRS".

### Option C: Unified `fsrsCards` with `isDraft: boolean` Flag
- **Mechanism**: Eliminate `approachDrafts` and store drafts inside `fsrsCards` with `isDraft: true`.
- **Pros**: Single source of truth for storage, backup, and `editor.tsx`.
- **Cons**: High blast radius—every `fsrsCards` consumer (`background.ts`, `dashboard/`, `analytics`, `heatmap`, `ts-fsrs` scheduler, `backupManager.ts`, `tests/`) would need defensive filtering, and every keystroke auto-save would rewrite the entire `fsrsCards` array.

**Recommendation**: **Option B**, optionally complemented by a `"Promote to Card"` action in `editor.html` if users want to promote a draft directly from the fullscreen editor without returning to the problem page.

---

## 3. Backup & Restore Integration Analysis

### 3.1 Schema & Versioning (`types/backup.ts`, `features/common/constants.ts`, `backupManager.ts`)
- **Current V2 constraint**: `isValidBackupRecord()` (`backupManager.ts:53-67`) checks `VALID_RECORD_TYPES.has(rec.type)` (`constants.ts:266-268`). **Important adversarial finding**: Keeping `header.data.version: 2` while emitting `{ type: 'draft', ... }` lines is **not** backward-compatible with older extension builds—an older `validateStream()` will throw `Corrupted file: Misformed line record` on the first `'draft'` line.
- **Recommended Schema Evolution**:
  - Add `'draft'` to `BackupRecordType` (`types/backup.ts:16-27`) and `VALID_BACKUP_RECORD_TYPES` (`constants.ts:266-268`).
  - Add optional `drafts?: number` to `header.data.counts` (`backupManager.ts:268-275`).
  - Bump `header.data.version` to `3` when `'draft'` records are present (or unconditionally in new exports), and update `validateStream()` (`backupManager.ts:660-739`) to check `header.data.version`: accept `version <= 3`, and if `version > 3`, throw a clear user-facing error (`"This backup was created by a newer version of AlgoRecall. Please update the extension to restore it."`).
  - **Payload shape (`DraftRecordData`)**:
    ```ts
    export interface DraftRecordData {
        /** Normalized or raw draft key (supports URL keys and future url::__new__ keys) */
        key: string;
        /** Optional page surrogate ID from `pages` table when key maps to a URL */
        u?: number;
        /** Structured DraftEntry or legacy string */
        draft: DraftEntry | string;
        /** Optional last-modified epoch ms for conflict resolution */
        updatedAt?: number;
    }
    ```
  - Declare `approachDrafts?: Record<string, DraftEntry | string>` explicitly on `StorageData` (`types/domain.ts:460-505`).

### 3.2 Export Inclusion: Default vs. Opt-In
- **Default inclusion** (exporting all entries passing `hasMeaningfulDraftContent()`) is strongly recommended:
  - `ActionService.exportBackup()` (`features/common/services/actionService.ts:318-327`) and keyboard shortcut `'export-backup'` (`L142-145`) call `BackupManager.exportBackup()` with no arguments. Default inclusion guarantees zero silent data loss across all export entry points.
  - Empty or auto-tag-only entries are filtered out via `getMeaningfulDraftEntries()`, keeping backup files clean.
  - If an opt-out is desired later, `exportBackup(options?: { includeDrafts?: boolean })` can default `includeDrafts = true`.

### 3.3 Import & Restore Semantics (Replace vs. Merge & Obsolete Draft Resurrection)
- **`importBackup` (`backupManager.ts:459-649`)** currently replaces `fsrsCards`, `marks`, `bookmarks`, `pagecontents`, and `settings` atomically (`L606-638`).
- **Draft import matrix**:
  1. **Backup contains no `draft` records (legacy V2 or JSON)**: Preserve existing behavior—run `pruneApproachDrafts(reconstructedCards)` against local `approachDrafts` so local unsaved drafts are not wiped.
  2. **Backup contains `draft` records**:
     - *Naive Replace*: Overwrites local `approachDrafts` with imported drafts. Risk: destroys unsaved local drafts created after the backup was taken.
     - *Safe Merge + Prune (Recommended)*: Merge `importedDrafts` with existing local meaningful drafts (preserving local draft on key collision, or newer `updatedAt` if both have timestamps), then run `pruneApproachDrafts(reconstructedCards)` over the merged map. This prevents both **local draft loss** and **obsolete draft resurrection** (e.g., if a draft from an older backup was already saved as a card).
  3. **Legacy JSON (`importLegacy`, `backupManager.ts:748-833`)**: If `imported.approachDrafts` is a non-null plain object, sanitize with `hasMeaningfulDraftContent()` and apply the same merge + `pruneApproachDrafts(rawImportedCards)` pipeline.

---

## 4. Pruning Strategy & Edge-Case Matrix

### 4.1 Current Gaps in Pruning & Identity
1. **Manual `tags` edits lost**: `hasMeaningfulDraftContent()` (`cardUtils.ts:149-173`) ignores `tags` so auto-populated `getAutoTags()` don't create empty drafts. However, if a user manually edits `#fsrs-tags` in `Tracker` before typing an approach, `_persistDraftNow()` (`tracker.tsx:2517-2518`) deletes the draft.
2. **`pruneApproachDrafts` metadata-only false positive**: `backupManager.ts:896-907` prunes a draft whenever its trimmed `approach` matches an imported card's trimmed `approach` for that URL. If a user started from a template `approach` and customized `timeComplexity`, `triggerCue`, `mentalModel`, `plainSummary`, or `confusableCardIds`, the draft is silently deleted.
3. **`handleDeleteCard` destroys unrelated `__new__` drafts**: `tracker.tsx:2931-2944` deletes `drafts[targetCleanUrl]` whenever `remainingForUrl.length === 0`, even if the user had an active `+ Add Card` (`__new__`) draft for that URL.
4. **URL normalization drift**: `tracker.tsx` uses `cleanUrl()`, `editor.tsx` and `highlighter.tsx` use inline `.split('?')[0].split('#')[0]` (and `highlighter.tsx:1245` compares `c.problemUrl === cleanUrl` without cleaning `c.problemUrl`), while `backupManager.ts` uses `normalizeDraftUrl()`. Trailing-slash differences (`.../two-sum` vs `.../two-sum/`) create duplicate keys in `approachDrafts` that `Tracker`/`Editor` miss but `BackupManager` conflates.
5. **No TTL / manual bulk-clear**: Drafts have no `updatedAt` timestamp and no `"Clear all drafts"` action in `SettingsPage`, so abandoned drafts persist indefinitely.

### 4.2 Edge-Case Matrix

| Edge Case | Current Behavior | Risk / Failure Mode | Recommended Handling |
|---|---|---|---|
| **Empty / whitespace-only draft** | Deleted in `updateApproachDrafts` (`cardUtils.ts:291-295`). | None (working as intended). | Keep `hasMeaningfulDraftContent()` pruning on write and import. |
| **Auto-populated `tags` only** | Ignored by `hasMeaningfulDraftContent()`; not persisted. | None (prevents ghost drafts on every visited problem). | Keep ignoring auto-tags; optionally track `tagsEditedByUser?: boolean` if manual tag-only drafts should persist. |
| **Metadata-only draft** (`triggerCue`, `mentalModel`, `plainSummary`, `confusableCardIds`, `timeComplexity`, `spaceComplexity`) | Persisted in `approachDrafts`, **but** `handleRatingBarClick()` (`tracker.tsx:3068`) blocks promotion if `approach` is empty. | User cannot promote a metadata-only draft to a card without typing dummy approach text. | Allow promotion if `hasMeaningfulDraftContent(draft)` is true, or show explicit validation explaining `approach` is required for FSRS cards. |
| **Editing in `Tracker` after authoring `plainSummary` / `confusableCardIds` in `editor.html`** | `_persistDraftNow()` (`tracker.tsx:2507-2514`) creates a new `DraftEntry` without spreading `existingDraft`. | Silently wipes `plainSummary` and `confusableCardIds`. | Spread `existingDraft` inside `updateApproachDrafts` (matching `editor.tsx:758-760`), and copy `plainSummary` / `confusableCardIds` onto `newCard` in `handleRatingBarClick()`. |
| **Promoting draft to card while `editor.html` is open** | `editor.tsx` has no `chrome.storage.onChanged` listener. | `editor.tsx` stays `isCardExisting = false` and resurrects `approachDrafts[cleanUrl]` on auto-save or `beforeunload`. | Add `chrome.storage.onChanged` listener in `EditorApp` to detect draft deletion / matching card creation and transition to existing-card mode (or warn user). |
| **Deleting last card on a URL (`handleDeleteCard`)** | Unconditionally deletes `drafts[targetCleanUrl]` (`tracker.tsx:2931-2944`). | Destroys an unrelated in-progress `__new__` draft. | Separate first-card vs `__new__` draft keys (or only delete draft if `activeCardId === '__new__'` was not in progress / prompt user). |
| **Backup import with identical `approach` but different metadata** | `pruneApproachDrafts()` (`backupManager.ts:896-907`) prunes on `approach` match alone. | Loses customized metadata fields on the draft. | Compare normalized `approach` **and** ensure draft has no differing non-empty metadata fields (`timeComplexity`, `spaceComplexity`, `triggerCue`, `mentalModel`, `plainSummary`, `confusableCardIds`) before pruning. |
| **Trailing-slash URL mismatch** | `tracker.tsx`/`editor.tsx` keep `/`; `backupManager.ts` strips `/`. | Draft saved on `.../two-sum/` invisible on `.../two-sum`. | Standardize **all** draft key reads/writes (`tracker.tsx`, `editor.tsx`, `highlighter.tsx`) on `normalizeDraftUrl()` (with one-time/lazy fallback lookup on `cleanUrl()`). |
| **Multi-tab concurrent draft edits** | `draftUpdateQueue` (`cardUtils.ts:192`) is per-context only; `updateApproachDrafts` always calls `storageSetDrafts` (`L297`). | Tab A and Tab B can clobber each other's keys in `approachDrafts`; no-op writes still trigger `onChanged`. | Skip `storageSetDrafts` when `finalDrafts` is deeply equal to `rawDrafts`; consider `navigator.locks` (with fallback) or per-key storage/timestamp merge across contexts. |
| **`isActivelyEditingDraft()` blocks `onChanged`** | `content.ts:473-477` drops `refreshWidgetState()` while typing; never replays after 1000ms. | Edits made in `editor.html` or `highlighter.tsx` are silently missed by `Tracker`. | Queue a deferred `refreshWidgetState()` once the 1000ms edit window expires and `approachInputRef` blurs. |
| **Rapid multi-URL deletion** | `_pendingDeletedDraftUrl` (`tracker.tsx:1946`) is a single `string \| null`. | Rapid SPA navigation + deletion overwrites the first pending URL guard. | Replace `_pendingDeletedDraftUrl: string \| null` with `Set<string>`. |

---

## 5. Recommended End-to-End Architecture & UI/UX Indicators

### 5.1 Canonical Data & Concurrency Architecture
1. **Unified Key Normalization**: Use `normalizeDraftUrl(url)` from `@common/utils/cardUtils` as the single canonical key function across `Tracker`, `EditorApp`, `EditorManager`, `Highlighter`, and `BackupManager`. For backward compatibility with existing stored keys, `readDraftForUrl(drafts, url)` should check `drafts[normalizeDraftUrl(url)] ?? drafts[cleanUrl(url)]` and migrate on next write.
2. **Full-Fidelity `DraftEntry` Preservation**:
   - Move `DraftEntry` into `types/domain.ts` (instead of local definitions in `tracker.tsx:76-84`, `editor.tsx:59-76`, `highlighter.tsx:103-109`) with optional `updatedAt?: number`.
   - `Tracker._persistDraftNow()` must merge into `existingDraft` inside `updateApproachDrafts` so `plainSummary`, `confusableCardIds`, and `updatedAt` are never clobbered.
   - `Tracker.handleRatingBarClick()` must read `plainSummary` and `confusableCardIds` from the draft (or `Tracker` state) onto `newCard` before deleting the draft.
3. **No-Op Write Suppression & Cross-Tab Safety**:
   - In `updateApproachDrafts()` (`cardUtils.ts:297`), skip `storageSetDrafts()` if the serialized `finalDrafts` equals `rawDrafts` to eliminate spurious `chrome.storage.onChanged` storms.
   - Replace `_pendingDeletedDraftUrl: string | null` with `_pendingDeletedDraftUrls: Set<string>`.
   - Await `flushPendingDraftSave()` in `handleSelectCardTab()` and `handleAddCardTab()` before mutating `activeCardId` and calling `refreshWidgetState()`.
4. **Backup V3 Stream with Safe Draft Merge**:
   - Export meaningful drafts (`getMeaningfulDraftEntries()`) as `{ type: 'draft', data: { key, u?, draft, updatedAt? } }` lines, deduplicating URLs via `getOrCreatePageId()`.
   - On import, merge imported drafts with local meaningful drafts (preferring newer `updatedAt` or local on tie), then run metadata-aware `pruneApproachDrafts(reconstructedCards)`.

### 5.2 UI/UX Indicators
1. **Editor (`editor.html` / `editor.tsx`)**:
   - Replace the ambiguous `"Save Progress"` button (`#save-btn`) and `"Progress saved!"` toast when `isCardExisting === false` with `"Save Draft"` / `"Draft saved!"`.
   - Update `#editor-draft-indicator` (`editor.tsx:217-227`) from `"Draft (not in backups until saved as card)"` to `"Unsaved Draft (included in backups • not in FSRS review queue)"` once backup integration ships.
2. **Tracker Widget (`tracker.tsx`)**:
   - Show a subtle `"Draft"` badge next to the active tab/header when `!existingId` and `hasMeaningfulDraftContent()` is true, clarifying that the note is saved locally as a draft and not yet scheduled for FSRS review.
3. **Settings (`features/common/settings/settings.tsx`)**:
   - Update `#settings-unsaved-drafts-warning` (`L698-715`) from a warning banner to an informational notice (`role="status"`): `"{N} unsaved approach draft(s) will be included in your backup."`
   - Add a secondary `"Clear Unsaved Drafts"` action (with confirmation) in `DataPanel` so users can manually prune stale/orphaned drafts without editing each problem page individually.

---

## 6. Phased Implementation Plan & Verification Checklist

### Phase 1: Normalization, Field Parity & Concurrency Hardening (Low Risk)
- [ ] Consolidate `DraftEntry` in `types/domain.ts` (adding `updatedAt?: number`) and `approachDrafts?: Record<string, DraftEntry | string>` on `StorageData`.
- [ ] Standardize `tracker.tsx`, `editor.tsx` (`EditorApp` & `EditorManager`), and `highlighter.tsx` on `normalizeDraftUrl()` (with fallback read for `cleanUrl()`), and fix `highlighter.tsx:1245` to clean `c.problemUrl`.
- [ ] Fix `EditorManager.loadContent()` (`editor.tsx:1415-1455`) to parse `mode=draft` / `newCard=1` and `saveContent()` (`L1557-1570`) to persist all `DraftEntry` fields.
- [ ] Update `Tracker._persistDraftNow()` to merge into `existingDraft` (preserving `plainSummary`, `confusableCardIds`) and `Tracker.handleRatingBarClick()` to copy them onto `newCard`.
- [ ] Fix `Tracker.handleDeleteCard()` so deleting an existing card does not wipe an unrelated `__new__` draft; replace `_pendingDeletedDraftUrl` with `Set<string>`; await `flushPendingDraftSave()` on tab switches.
- [ ] Add `chrome.storage.onChanged` listener in `EditorApp` to prevent draft resurrection after promotion in `Tracker`.
- [ ] Suppress no-op `storageSetDrafts` calls in `updateApproachDrafts()` (`cardUtils.ts:297`).

### Phase 2: Backup & Restore Integration (`version: 3`)
- [ ] Add `'draft'` to `BackupRecordType` (`types/backup.ts`) and `VALID_BACKUP_RECORD_TYPES` (`features/common/constants.ts`).
- [ ] Update `BackupManager.exportBackup()` (`backupManager.ts`) to export meaningful drafts (`getMeaningfulDraftEntries()`) with `pages` deduplication and `counts.drafts`.
- [ ] Update `BackupManager.validateStream()` to validate `header.data.version` cleanly (accept `<= 3`, friendly error for `> 3`).
- [ ] Update `BackupManager.importBackup()` and `importLegacy()` to merge imported drafts with local meaningful drafts and run metadata-aware `pruneApproachDrafts()`.

### Phase 3: UI/UX Clarity & Manual Draft Management
- [ ] Update `editor.tsx` button/toast copy (`"Save Draft"` / `"Draft saved!"`) and `#editor-draft-indicator` text when `!isCardExisting`.
- [ ] Update `settings.tsx` `#settings-unsaved-drafts-warning` copy and add optional `"Clear Unsaved Drafts"` button with confirmation.

### Verification Checklist
- [ ] **Unit Tests**: `npm test` (Jest) — add/update tests in `tests/unit/features/common/cardUtils.test.ts`, `backupManager.test.ts`, `settings.test.tsx`, `tests/unit/features/tracker/`, and `tests/unit/features/highlighter/` covering:
  - Trailing-slash normalization across `Tracker`, `EditorApp`, `Highlighter`, and `BackupManager`.
  - `plainSummary` & `confusableCardIds` round-trip from `editor.html` -> `Tracker` -> `Card` promotion.
  - `EditorApp` reacting to draft promotion in `Tracker` without resurrecting the draft.
  - Backup V3 export/import round-trip with `draft` records, V2 backward-compatible import, and metadata-aware `pruneApproachDrafts()`.
- [ ] **Build & Isolation Gate**: Run `npm run build` (Chrome, Firefox, Safari) and `npm run check:isolation:all` per `AGENTS.md`.
- [ ] **E2E**: Run Playwright tests (`tests/e2e/`) verifying draft persistence across reload, fullscreen editor `mode=draft`, and backup export/restore in `settings.html`.
