# Feature Architecture Diagrams

This document contains Mermaid architecture and flow diagrams for the core and upcoming AlgoRecall features, aligned with the TypeScript 6 + Preact 11 + FSRS-6 implementation.

---

## 1. Active-Recall Occlusion Box

```mermaid
flowchart TD
    POP["PopupApp (features/dashboard/popup/popup.tsx)"] -->|"TOGGLE_OCCLUSION_BOX"| CS["AlgoRecallOrchestrator (content/content.ts)"]
    CS -->|"toggle()"| CTRL["OcclusionController (features/occlusion/occlusionController.ts)"]
    CTRL -->|"attachShadow open"| HOST["#algo-occlusion-host (ShadowRoot)"]
    HOST -->|"Isolates Errors"| ERR["ErrorBoundary compact (ErrorBoundary.tsx)"]
    ERR -->|"Renders"| BOX["OcclusionBox (features/occlusion/OcclusionBox.tsx)"]
    BOX -->|"Drag / 8-Way Resize / Peek"| UTILS["occlusionUtils (clampOcclusionRect, computeResizedRect)"]
    UTILS -->|"Persist State"| STORE[("chrome.storage.local (occlusionSettings)")]
    STORE -.->|"chrome.storage.onChanged"| CTRL
```

---

## 2. Confidence Score & Lapse Reason

```mermaid
flowchart LR
    subgraph Capture["Review Capture UI"]
        TR["TrackerApp (features/tracker/tracker.tsx)"]
        INT["InterleavedQueueApp (features/dashboard/interleaved/interleaved.tsx)"]
        CONF["Pre-Reveal Confidence (1 Low, 2 Medium, 3 High)"]
        LAPSE["Lapse Reason & Note (Again / Hard)"]
    end

    subgraph Engine["Scheduling & Persistence"]
        SCHED["FsrsScheduler.reviewCard (fsrsScheduler.ts)"]
        LOG["ReviewLog (preConfidence, lapseReason, lapseNote)"]
        STORE[("chrome.storage.local (fsrsCards)")]
        BACKUP["BackupManager.sanitizeCardHistoryLogs (backupManager.ts)"]
    end

    subgraph Analytics["Metacognitive Analytics"]
        CAL["CalibrationChart (calibrationChart.tsx)"]
        BAND["ConfidenceBand (confidenceBand.tsx)"]
        LBREAK["LapseReasonBreakdown (lapseReasonBreakdown.tsx)"]
        ILLUSION["Overconfidence Index (High Confidence vs Again)"]
    end

    TR --> CONF
    TR --> LAPSE
    INT --> CONF
    INT --> LAPSE
    CONF --> SCHED
    LAPSE --> SCHED
    SCHED --> LOG
    LOG --> STORE
    STORE --> BACKUP
    STORE --> CAL
    STORE --> BAND
    STORE --> LBREAK
    CAL --> ILLUSION
```

---

## 3. Backup & Restore Pipeline (Current NDJSON v3 + Planned Separate Image Sidecar)

> **Implementation Status:** Core Gzip NDJSON v3 streaming backup (`BackupManager`) is implemented and active. Separate image/media sidecar backup (`{ type: 'image' }`) is **planned** (currently rejected by `isValidBackupRecord` in `backupManager.ts`).

```mermaid
flowchart TD
    subgraph CurrentBackup["Implemented: Core Backup & Restore (backupManager.ts)"]
        DATA_UI["DataApp / SettingsApp (data.tsx, settings.tsx)"]
        EXP["BackupManager.exportBackup()"]
        URL_POOL["URL Deduplication Pool (type: page)"]
        SAN["sanitizeCardHistoryLogs (preserves preConfidence, lapseReason)"]
        HASH["32-bit Fnv1aHasher Checksum (type: footer)"]
        GZIP["CompressionStream gzip -> algo_backup.json.gz"]
        IMP["BackupManager.importBackup()"]
        VAL["validateStream() & Legacy JSON Fallback"]
    end

    subgraph PlannedImageBackup["Planned Pro Sidecar: Separate Image Backup & Restore"]
        IMG_EXP["Image Sidecar Exporter (Pro)"]
        IMG_STREAM["NDJSON Media Stream (type: image, cardId, blobHash)"]
        IMG_GZ["algo_images_backup.json.gz"]
        IMG_IMP["Image Sidecar Importer & Deduplication"]
    end

    DATA_UI --> EXP
    EXP --> URL_POOL
    URL_POOL --> SAN
    SAN --> HASH
    HASH --> GZIP

    GZIP --> IMP
    IMP --> VAL
    VAL -->|"Restore fsrsCards, marks, settings"| STORE[("chrome.storage.local")]

    DATA_UI -.->|"Planned"| IMG_EXP
    IMG_EXP -.-> IMG_STREAM
    IMG_STREAM -.-> IMG_GZ
    IMG_GZ -.-> IMG_IMP
    IMG_IMP -.->|"Hydrate Image Occlusions"| STORE
```

---

## 4. FSRS WASM Parameter Optimization

```mermaid
flowchart TD
    CFG["FSRSConfigApp (features/tracker/config/fsrsConfig.tsx)"] -->|"Check History"| ELIG["computeOptimizerEligibility (fsrsEligibility.ts)"]
    ELIG -->|"extractValidReviewLogs (filters Rating.Manual)"| CHECK{"Valid Follow-up Reviews >= Threshold?"}
    CHECK -- "No" --> BLOCKED["Show Progress Toward Minimum Reviews"]
    CHECK -- "Yes" --> RUN["Run Parameter Optimization"]

    RUN --> WASM_TRY["FsrsOptimizer.trainWeights (fsrsOptimizer.ts)"]
    WASM_TRY --> WASM_MOD["@open-spaced-repetition/binding-wasm32-wasip1"]
    WASM_MOD -- "Success" --> WEIGHTS["17 Optimized FSRS-6 Weights (w0..w16)"]
    WASM_MOD -- "WASM Error / Unsupported" --> FAST["FsrsOptimizerFast (fsrsOptimizerFast.ts Pure TS SGD Fallback)"]
    FAST --> WEIGHTS

    WEIGHTS -->|"Save Global or Per-Topic"| STORE[("chrome.storage.local (fsrsGlobalParams / fsrsTopicWeights)")]
    STORE -->|"Used by"| SCHED["FsrsScheduler (FSRS6Model)"]
```

---

## 5. algo-highlight-tooltip & UI Redesigns

```mermaid
flowchart TD
    SEL["Text Selection / Click on activeMarkRanges"] --> HL["Highlighter (features/highlighter/highlighter.tsx)"]
    HL -->|"Position & Viewport Clamp"| PILL["HighlighterTooltipView (#algo-highlight-tooltip, role=toolbar)"]

    subgraph PillUI["Single-Row Pill & Collapsible Drawer"]
        SWATCH["Color Swatches (Highlight / Underline)"]
        TYPE["Type Toggle & Cloze Cue Generator"]
        DRAWER_BTN["Note / Category Drawer Toggle"]
        DRAWER[".algo-note-drawer (Note Input + Category Select)"]
    end

    PILL --> SWATCH
    PILL --> TYPE
    PILL --> DRAWER_BTN
    DRAWER_BTN --> DRAWER

    PILL -->|"Escape / Outside Click / Scroll"| DISMISS["Dismiss & Clear Active Range"]
    SWATCH -->|"Save HighlightMark"| STORE[("chrome.storage.local (marks)")]
    DRAWER -->|"Save Note / Category"| STORE
    STORE -->|"Paint Ranges"| CSS_HL["CSS.highlights Registry (highlight-*)"]

    subgraph UIRedesigns["M3 / HIG UI Redesigns"]
        TOKENS["base.css (Dark Default & .light-theme Tokens)"]
        INT_UI["InterleavedQueueApp (interleaved.tsx Blind Mode & Recall Gate)"]
        TR_UI["TrackerApp (tracker.tsx M3 Card & Confidence Chips)"]
    end
```

---

## 6. Extension Update & Error Isolation

```mermaid
flowchart TD
    subgraph Lifecycle["Extension Update Lifecycle (background/background.ts)"]
        INST["chrome.runtime.onInstalled"] -->|"reason === install"| WEL["Open welcome.html & Init schemaVersion"]
        INST -->|"reason === update"| MIG["runStorageMigrations(previousVersion -> schemaVersion: 1)"]
        MIG --> SYNC["syncDynamicContentScripts()"]
        UPD_AVAIL["chrome.runtime.onUpdateAvailable"] --> POMO_CHK{"pomodoroState.state === running?"}
        POMO_CHK -- "Yes" --> DEFER["Set pendingExtensionUpdate = true (Reload after Pomodoro)"]
        POMO_CHK -- "No" --> RELOAD["chrome.runtime.reload()"]
    end

    subgraph Isolation["Runtime & UI Error Isolation"]
        CS_WORLD["MV3 Isolated World (content/content.ts try/catch + window listeners)"]
        SHADOW["Open Shadow DOM (#algo-occlusion-host)"]
        EB_HOST["ErrorBoundary compact (TrackerApp, OcclusionBox)"]
        EB_SPA["ErrorBoundary full-page (PopupApp, AnalyticsApp, EditorApp, etc.)"]
        CTX_GUARD["isExtensionContextValid() / chrome.runtime?.id Guards"]
    end

    SYNC --> CS_WORLD
    CS_WORLD --> EB_HOST
    CS_WORLD --> SHADOW
    CS_WORLD --> CTX_GUARD
```

---

## 7. Free vs. Pro Entitlement & Monetization Architecture

```mermaid
flowchart TD
    subgraph Clients["Extension UI & Content Surfaces"]
        SPAS["Preact SPAs (PopupApp, AnalyticsApp, StudyPlanApp, FSRSConfigApp, InterleavedQueueApp)"]
        TRK["TrackerApp (tracker.tsx)"]
    end

    subgraph Entitlement["Local-First Entitlement Gate"]
        SVC["EntitlementService (canAccess, checkQuota)"]
        CACHE[("chrome.storage.local (entitlementState, 14-day grace_period)")]
        GATE["ProSoftGate (Real-Data Preview, Dismissible)"]
    end

    subgraph BackgroundSync["Background Verification (background.ts)"]
        ALARM["chrome.alarms (Periodic License Refresh)"]
        CFG["BROWSER_CONFIG (__BROWSER_TARGET__)"]
        CWS["Chrome / Firefox: ExtensionPay / Stripe + Firebase Auth"]
        SAF["Safari: sendNativeMessage (StoreKit 2 Native Host)"]
    end

    subgraph Tiers["Tier Boundaries"]
        FREE["Free Tier: Core FSRS-6, Occlusion Box, Confidence/Lapse, Tooltip, Backup, 75 Active Cards"]
        PRO["Pro Tier: Unlimited Cards, Cloud Sync, 7-Tab Analytics, WASM Optimizer, Exam Plan, Interleaved"]
    end

    SPAS --> SVC
    TRK --> SVC
    SVC <--> CACHE
    SVC -- "Allowed" --> PRO
    SVC -- "Free Cap / Locked" --> GATE
    SVC -- "Core Habit" --> FREE

    ALARM --> CFG
    CFG -- "chrome / firefox" --> CWS
    CFG -- "safari" --> SAF
    CWS -->|"Update Signed State"| CACHE
    SAF -->|"Update Signed State"| CACHE
```
