# System Overview & Module Architecture Diagrams

This document contains authoritative Mermaid architectural diagrams representing the high-level system topology and repository module decomposition of AlgoRecall.

---

## 1. High-Level System Architecture (Diagram 1)

The following diagram illustrates the interaction between the host browser, user UI contexts, the Manifest V3 background service worker, injected content scripts, local storage, browser APIs, and external integration exports.

```mermaid
flowchart TB
    subgraph HostDOM["Host Webpage DOM Context (LeetCode, AlgoMonster)"]
        DOM["Target Problem Webpage"]
        CS["content.js (AlgoRecallOrchestrator)"]
        TR["Tracker Widget UI (TrackerApp / #algo-tracker-host)"]
        HL["Highlighter Manager (HighlighterTooltipView / #algo-highlighter-host)"]
        OCC["Occlusion Box (#algo-occlusion-host Shadow DOM)"]
        NOTIF_IN["In-Page Toast Alert (#algo-custom-notification-el)"]
        
        DOM --- CS
        CS --> TR
        CS --> HL
        CS --> OCC
        CS --> NOTIF_IN
    end

    subgraph BackgroundWorker["Background Service Worker Context (Manifest V3)"]
        SW["background.js (AlgoRecallBackground)"]
        ALM["Alarm Manager (chrome.alarms)"]
        NOTIF_SYS["System Desktop Notifications (chrome.notifications)"]
        BADGE["Action Badge and Icon Manager (chrome.action)"]
        CMD["Command Dispatcher (chrome.commands)"]
        NAV["Navigation Listener (chrome.webNavigation)"]
        
        SW --> ALM
        ALM --> SW
        SW --> NOTIF_SYS
        SW --> BADGE
        SW --> CMD
        CMD --> SW
        SW --> NAV
        NAV --> SW
    end

    subgraph ExtensionPages["Dedicated Extension UI Contexts (chrome-extension://)"]
        POP["Popup Dashboard (popup.html)"]
        ANA["Analytics SPA (analytics.html)"]
        INT["Interleaved Queue (interleaved.html)"]
        EDT["Fullscreen Editor (editor.html)"]
        EXAM["Exam Countdown Mode (studyplan.html)"]
        POMO["Pomodoro Timer (pomodoro.html)"]
        DATA["Data and Bulk Management (data.html)"]
        SETT["Settings and Help Center (settings.html / help.html)"]
    end

    subgraph StorageLayer["Browser Storage & Runtime Engine"]
        LOCAL_STORE[("chrome.storage.local (schemaVersion: 1)")]
        FSRS_ENGINE["ts-fsrs Scheduler Engine (FSRS6Model)"]
        WASM_OPT["WASI Optimizer Worker (@open-spaced-repetition)"]
    end

    subgraph ExternalIntegrations["External Exports & Exchanges"]
        ANKI_FILE["Anki TSV / TXT Flashcard Deck"]
        BACKUP_FILE["Gzip NDJSON Backup Archive (.json.gz)"]
    end

    %% Communication Channels
    CS -->|runtime.sendMessage| SW
    SW -->|tabs.sendMessage| CS
    CS -.->|chrome.storage.onChanged| LOCAL_STORE
    SW <-->|Read and Write Storage| LOCAL_STORE
    
    POP <-->|Read and Write Storage| LOCAL_STORE
    ANA <-->|Read and Write Storage| LOCAL_STORE
    DATA <-->|Read and Write Storage| LOCAL_STORE
    EDT <-->|Read and Write Storage| LOCAL_STORE

    POP -->|runtime.sendMessage| SW
    DATA -->|runtime.sendMessage| SW
    
    TR -->|Calculate Next Intervals| FSRS_ENGINE
    ANA -->|Evaluate Mathematical Metrics| FSRS_ENGINE
    SETT -->|Train Personalized Weights| WASM_OPT
    WASM_OPT -->|Save 17 Weights| LOCAL_STORE
    
    DATA -->|Export and Import| ANKI_FILE
    DATA -->|Streaming Backup and Restore| BACKUP_FILE
    SETT -->|Export and Import| ANKI_FILE
```

---

## 2. Repository & Module Architecture (Diagram 2)

This diagram visualizes the modular layout of the codebase, module responsibilities, and structural hierarchy.

```mermaid
flowchart TD
    subgraph TypesConstants["Foundations and Types"]
        TYPES["types/ (domain.ts, backup.ts, wasm-runtime.d.ts)"]
        CONSTANTS["features/common/constants.ts (Defaults, Intervals, Limits)"]
        LOGGER["features/common/logger.ts (Logger and Perf Timers)"]
        CONFIG["features/common/browserConfig.ts (Compile-Time Feature Flags)"]
    end

    subgraph CoreRuntime["Core Execution Contexts"]
        BG_MOD["background/background.ts (Alarms, Notifications, Badge Ticking)"]
        CS_MOD["content/content.ts (Orchestrator and DOM MutationObserver)"]
        STATE_MOD["content/state.ts (Shared In-Memory State Slices)"]
        NOTIF_MOD["content/notifications.ts (In-Page DOM Toast Alerts)"]
    end

    subgraph TrackerModule["features/tracker/ (Spaced Repetition & Reviews)"]
        TR_UI["tracker.tsx (Floating Review Widget & Hotkeys)"]
        SCHED["scheduler/fsrsScheduler.ts (FSRS-6 Math & Debouncing)"]
        ELIG["scheduler/fsrsEligibility.ts (Review Log Eligibility)"]
        INTERLEAVE["scheduler/queueInterleaver.ts (Topic Interleaving)"]
        OPT_WASM["scheduler/fsrsOptimizer.ts (WASI WebAssembly Weight Training)"]
        OPT_FAST["scheduler/fsrsOptimizerFast.ts (Pure TS SGD Fallback)"]
        EDITOR["editor/editor.tsx (Fullscreen Markdown + KaTeX Editor)"]
        DRAFTS["drafts/drafts.tsx (Approach Drafts Manager)"]
        FSRS_CFG["config/fsrsConfig.tsx (17-Weight Parameter Tuner)"]
    end

    subgraph OcclusionModule["features/occlusion/ (Active-Recall Overlay)"]
        OCC_CTRL["occlusionController.ts (Open Shadow DOM Host)"]
        OCC_BOX["OcclusionBox.tsx (Draggable 8-Way Resizable Overlay)"]
    end

    subgraph DashboardModule["features/dashboard/ (Views & Standalone Pages)"]
        POP_UI["popup/popup.tsx (Action Popup Coordinator)"]
        ANA_SPA["analytics/analytics.tsx (7-Tab Statistical Analytics SPA)"]
        INT_SPA["interleaved/interleaved.tsx (Interleaved & Blind Mode Queue)"]
        STUDY_PLAN["studyplan/studyplan.tsx (Exam Mode Redistribution Controller)"]
        POMO_UI["pomodoro/pomodoro.tsx (SVG Timer & Reflection Journal)"]
        HEATMAP_UI["heatmap/heatmap.tsx (Contribution Grid & Streaks)"]
        FORECAST_UI["forecast/forecast.tsx (30-Day Upcoming Workload Chart)"]
        HIST_UI["history/history.tsx (Historical Review Logs Viewer)"]
        SUMM_UI["summary/summary.tsx (Weekly & Monthly Digest Generator)"]
    end

    subgraph HighlighterModule["features/highlighter/ (Text Annotations)"]
        HL_CORE["highlighter.tsx (HighlighterTooltipView & CSS Highlights)"]
        HL_MGR["manager/highlights.tsx (Saved Annotations Table & Search)"]
        HL_OPT["options/highlightOptions.tsx (Palettes & Symbol Config)"]
    end

    subgraph CommonServices["features/common/ (Shared Services & Hubs)"]
        ACTION_SVC["services/actionService.ts (Universal Command Dispatcher)"]
        BACKUP_MGR["data/backupManager.ts (Streaming Gzip NDJSON v3 Engine)"]
        DATA_DASH["data/data.tsx (Filterable Problem Database Table)"]
        SETTINGS_PAGE["settings/settings.tsx (Data, Anki & Extension Settings)"]
        HELP_PAGE["help/help.tsx (Help Center SPA & Privacy Policy)"]
        TAGS_PAGE["tags/tags.tsx (TagRegistry UUID Manager)"]
        WEBSITES_PAGE["websites/websites.tsx (Platform Domain Whitelist Manager)"]
        WELCOME_PAGE["welcome/welcome.tsx (Onboarding Walkthrough Flow)"]
        ERR_BOUND["ui/components/ErrorBoundary.tsx (Preact Crash Isolation)"]
        USE_STORE["ui/hooks/useStorage.ts (Serialized Reactive Storage Hook)"]
    end

    %% Dependencies
    CoreRuntime --> TYPES
    TrackerModule --> TYPES
    DashboardModule --> TYPES
    CommonServices --> TYPES

    TrackerModule --> CONSTANTS
    DashboardModule --> CONSTANTS
    CommonServices --> CONSTANTS

    TR_UI --> SCHED
    SCHED --> CONSTANTS
    FSRS_CFG --> OPT_WASM
    FSRS_CFG --> OPT_FAST
    FSRS_CFG --> ELIG
    INT_SPA --> INTERLEAVE
    
    CS_MOD --> TR_UI
    CS_MOD --> HL_CORE
    CS_MOD --> OCC_CTRL
    CS_MOD --> NOTIF_MOD
    OCC_CTRL --> OCC_BOX
    OCC_CTRL --> ERR_BOUND
    TR_UI --> ERR_BOUND
    
    BG_MOD --> ACTION_SVC
    POP_UI --> ACTION_SVC
    SETTINGS_PAGE --> ACTION_SVC
    
    ACTION_SVC --> BACKUP_MGR
    DATA_DASH --> BACKUP_MGR
```
