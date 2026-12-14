# Data Architecture & State Management Diagrams

This document contains formal Mermaid diagrams illustrating the storage schema, entity relationships, and distributed reactive state management across extension contexts.

---

## 1. Data Architecture & Entity Relationships (Diagram 4)

This diagram details the core data entities stored in `chrome.storage.local`, their structural fields, data types, and relationships.

```mermaid
erDiagram
    STORAGE_LOCAL ||--o{ CARD : contains
    STORAGE_LOCAL ||--o{ HIGHLIGHT_MARK : contains
    STORAGE_LOCAL ||--o{ BOOKMARK : contains
    STORAGE_LOCAL ||--|| USER_SETTINGS : persists
    STORAGE_LOCAL ||--|| OCCLUSION_SETTINGS : persists
    STORAGE_LOCAL ||--|| POMODORO_STATE : persists
    STORAGE_LOCAL ||--o{ ACTIVITY_RECORD : logs
    STORAGE_LOCAL ||--o{ TAG_ENTRY : registers

    CARD ||--|{ REVIEW_LOG : has
    REVIEW_LOG ||--o| PRE_STATE_SNAPSHOT : embeds

    CARD {
        string id PK "Unique Problem ID"
        string problemTitle "Human-Readable Problem Title"
        string problemUrl "Canonical Problem URL"
        string approach "User Solution Notes"
        string timeComplexity "Big-O Time Complexity"
        string spaceComplexity "Big-O Space Complexity"
        string tags "Topic Classification Tags"
        int due "Next Review Epoch Timestamp"
        float stability "FSRS Memory Stability in Days"
        float difficulty "FSRS Difficulty Rating"
        int elapsed_days "Days Since Previous Review"
        int scheduled_days "Days Scheduled for Current Interval"
        int reps "Total Repetitions Completed"
        int lapses "Total Recall Failures"
        int state "FSRS Memory State"
        int last_review "Epoch Timestamp of Last Study"
        int previousDue "Backup of Pre-Exam Due Date"
    }

    REVIEW_LOG {
        int rating "Recall Rating (1-4)"
        int date "Review Epoch Timestamp"
        int duration "Elapsed Active Solving Time"
        int state "FSRS State at Review"
        int preConfidence "Pre-Reveal Confidence (1-3)"
        string lapseReason "Diagnostic Lapse Category"
        string lapseNote "Optional Lapse Reflection Note"
    }

    PRE_STATE_SNAPSHOT {
        float stability "Prior Stability Snapshot"
        float difficulty "Prior Difficulty Snapshot"
        int reps "Prior Repetitions Count"
        int lapses "Prior Lapses Count"
        int state "Prior FSRS State"
        int due "Prior Due Timestamp"
    }

    HIGHLIGHT_MARK {
        string id PK "Highlight UUID"
        string url "Target Page URL"
        string text "Extracted Text Content"
        string color "Hex Background Color Code"
        int createdAt "Creation Epoch Timestamp"
        string note "Attached User Annotation Note"
        string category "Classification Tag"
        json highlightSource "DOM Meta Coordinates for Restoration"
    }

    POMODORO_STATE {
        string state "Running Status"
        string phase "Current Phase"
        int currentSession "Session Index in Cycle"
        int timeRemaining "Seconds Remaining in Active Phase"
        int totalTime "Total Seconds in Active Phase"
        int targetEndTime "Target Epoch Timestamp"
    }

    USER_SETTINGS {
        string theme "Active Theme"
        json notificationSettings "Desktop Alerts and Quiet Hours"
        json extensionSettings "Highlighter Palettes and Toggles"
        json fsrsGlobalParams "Custom FSRS Weights"
        json whitelistedWebsites "Array of Domain Patterns"
        int dailyGoalTarget "Daily Review Goal Target Count"
        int longestStreak "All-Time Best Study Streak"
    }

    OCCLUSION_SETTINGS {
        boolean enabled "Overlay Visibility Flag"
        string color "Fill Color Hex"
        float opacity "Opacity (0.15-1.0)"
        int x "Horizontal Position"
        int y "Vertical Position"
        int width "Box Width in px"
        int height "Box Height in px"
    }

    TAG_ENTRY {
        string id PK "Tag UUID"
        string name "Canonical Tag Name"
    }

    ACTIVITY_RECORD {
        string dateKey PK "ISO Date String"
        int reviewCount "Number of Reviews Completed on Date"
    }
```

---

## 2. State Management & Reactivity Architecture (Diagram 5)

This diagram visualizes state ownership, propagation mechanisms, and how distributed extension contexts stay synchronized without polling.

```mermaid
flowchart TB
    subgraph PersistentStore["Central State Store (chrome.storage.local, schemaVersion: 1)"]
        FSRS_CARDS["fsrsCards (Card Array)"]
        FSRS_ACT["fsrsActivity (Date Map)"]
        SETTINGS["userSettings, extensionSettings, notificationSettings"]
        OCC_ST["occlusionSettings (Overlay Geometry & Opacity)"]
        POMO_ST["pomodoroState (Timer State)"]
        MARKS_ST["marks (Highlight Marks)"]
    end

    subgraph ContentScriptState["Content Script Isolated World (content.ts)"]
        CS_LOCAL_STATE["AlgoRecallState (In-Memory Global)"]
        TRACKER_UI_STATE["TrackerApp State (Pre-Confidence, Lapse Reason, Debounce)"]
        HL_ACTIVE_RANGES["activeMarkRanges (Live DOM Ranges)"]
        OCC_SHADOW_STATE["OcclusionBox Shadow DOM State"]
    end

    subgraph BackgroundState["Background Service Worker (background.ts)"]
        SW_GUARD["isCheckingDueCards (Re-entrancy Lock)"]
        POMO_TICKER["pomodoroIntervalId & pendingExtensionUpdate"]
        CACHE_BADGE["Cached Badge and Title State"]
    end

    subgraph UIState["Extension View Tabs (Preact 11 SPAs + useStorage)"]
        POP_UI_STATE["PopupApp Preact State"]
        DATA_FILTERS["searchQuery, selectedTag, sortBy"]
        ANA_CACHE["DataUtils Aggregations (Calibration, Lapse Breakdown)"]
        EXAM_PREVIEW["StudyPlan Projected Workload Array"]
        POMO_CTRL_ACT["Pomodoro UI Controls"]
    end

    %% State Modification Flows (Writers)
    TRACKER_UI_STATE -->|reviewCard to storage.set| FSRS_CARDS
    TRACKER_UI_STATE -->|increment daily count| FSRS_ACT
    HL_ACTIVE_RANGES -->|saveHighlight to set| MARKS_ST
    OCC_SHADOW_STATE -->|commitRect / toggle to set| OCC_ST
    POMO_CTRL_ACT -->|handlePomodoroAction to set| POMO_ST
    POP_UI_STATE -->|toggleTheme to set| SETTINGS

    %% Storage Reactivity (Readers / Observers)
    FSRS_CARDS -.->|chrome.storage.onChanged| CS_LOCAL_STATE
    SETTINGS -.->|chrome.storage.onChanged| SW_GUARD
    OCC_ST -.->|chrome.storage.onChanged| OCC_SHADOW_STATE
    POMO_ST -.->|chrome.storage.onChanged| POP_UI_STATE
    FSRS_CARDS -.->|chrome.storage.onChanged| ANA_CACHE

    %% Reactive Actions
    SW_GUARD -->|recalculate badge| CHROME_ACTION["chrome.action.setBadgeText()"]
    SW_GUARD -->|reschedule alarms| ALARMS["chrome.alarms.create('checkFsrsReviews')"]
    CS_LOCAL_STATE -->|reapply CSS highlights| DOM_MUT["Apply Highlights to DOM"]
```
