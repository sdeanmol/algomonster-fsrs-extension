# Dashboard & Extension Views

This document provides a technical overview of the primary extension dashboard pages and popup interfaces in **AlgoRecall**.

---

## 🖼️ Dashboard Architecture

AlgoRecall provides dedicated HTML/TS popup and dashboard views:

```text
features/dashboard/
├── popup/           # Extension toolbar popup (search, stats, due list, quick rating)
├── forecast/        # 30-day review workload forecast chart
├── pomodoro/        # Persistent Pomodoro focus timer linked to background SW
├── studyplan/       # AI & algorithmic study plan generator based on due cards & tags
├── summary/         # Weekly digest generator view
├── history/         # Chronological review log audit view
└── heatmap/         # GitHub-style 365-day review activity heatmap
```

```mermaid
graph LR
    subgraph Toolbar Popup
        P[popup.html / popup.ts]
        P1[Quick Due Search]
        P2[Stats Mini-Widget]
        P3[Heatmap Preview]
    end

    subgraph Dedicated Dashboard Views
        FC[forecast.html - Workload Forecast]
        PM[pomodoro.html - Focus Timer]
        SP[studyplan.html - Study Plan]
        SM[summary.html - Weekly Digest]
        HS[history.html - Review Logs]
    end

    P --> FC
    P --> PM
    P --> SP
    P --> SM
    P --> HS
```

---

## ⏱️ Persistent Pomodoro Timer Sync (`pomodoro.ts`)

The Pomodoro module provides a focus timer synchronized between the frontend UI and the background service worker:
1. **Running Timer**: When started, target completion timestamp (`targetEndTime`) is written to `pomodoroState` in `chrome.storage.local`.
2. **Background Ticker**: `AlgoRecallBackground.startPomodoroTick()` updates the extension badge text (`15m`, `45s`) and icon title every second.
3. **Service Worker Alarm**: A `pomodoroEnd` Chrome alarm is scheduled so that if the background worker goes idle, Chrome wakes it up at exact timer expiration.
4. **Phase Transitions**: Focus (25 min) $\rightarrow$ Short Break (5 min) $\rightarrow$ Long Break (15 min after 4 sessions).

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant UI as Pomodoro UI (pomodoro.html)
    participant ST as chrome.storage.local
    participant BG as Background Service Worker
    participant AL as Chrome Alarms (pomodoroEnd)

    User->>UI: Click "Start Focus" (25 min)
    UI->>ST: Save pomodoroState (state: 'running', targetEndTime, phase: 'focus')
    ST-->>BG: chrome.storage.onChanged event
    BG->>BG: startPomodoroTick() (Updates badge text every second)
    BG->>AL: chrome.alarms.create("pomodoroEnd", { when: targetEndTime })
    
    alt User reloads or closes UI tab
        BG-->>BG: Ticker continues updating action icon badge ("24m", "23m"...)
    end

    AL-->>BG: Alarm triggers when timer reaches 0
    BG->>ST: Update pomodoroState to 'break' (5 min)
    BG->>BG: Clear tick timer & dispatch completion notification
    ST-->>UI: Storage sync event updates active UI tab view
```

```mermaid
stateDiagram-v2
    [*] --> Idle
    Idle --> Focus: User clicks Start
    Focus --> ShortBreak: 25 min elapsed (Sessions 1-3)
    Focus --> LongBreak: 25 min elapsed (Session 4 complete)
    ShortBreak --> Focus: 5 min break elapsed / User Start
    LongBreak --> Focus: 15 min long break elapsed / User Start
    Focus --> Paused: User clicks Pause
    Paused --> Focus: User clicks Resume
    Focus --> Idle: User clicks Reset
    ShortBreak --> Idle: User clicks Reset
    LongBreak --> Idle: User clicks Reset
```

---

## 📊 Forecast & Review Workload (`forecast.ts`)

The Forecast module projects future review workload across a 30-day window:
* Iterates over `fsrsCards` in storage.
* Groups due timestamps (`card.due`) into calendar dates ($YYYY-MM-DD$).
* Calculates projected review counts per day to help users plan study sessions.

---

## 📜 Review History Audit (`history.ts`)

The History view provides an audit trail of all past review interactions:
* Extracts `historyLog` entries across all stored cards.
* Displays rating choice (`Again`, `Hard`, `Good`, `Easy`), review date, duration, and stability progression.
* Filters history by problem title, tag, or rating.

---

## ⌨️ Keyboard Shortcuts & Centralized Action Service (`actionService.ts`)

AlgoRecall implements a decoupled, headless action architecture coordinating popup click events and native browser keyboard shortcuts. All user-facing commands route through `ActionService` ([`features/common/services/actionService.ts`](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/common/services/actionService.ts)), executing reliably whether the popup DOM is open or closed.

### 1. Browser Commands API Support (`chrome.commands`)
The extension registers 24 commands conforming to Chromium's hard limit of at most 4 pre-bound `suggested_key` shortcuts:

* **Pre-Bound Default Shortcuts**:
  * `_execute_action`: `Ctrl+Shift+A` (macOS: `Cmd+Shift+A`) — Opens AlgoRecall Extension Popup.
  * `check-due-reviews`: `Alt+Shift+R` (macOS: `Alt+Shift+R`) — Manually triggers due reviews check and updates action icon badge.
  * `view-due-cards`: `Alt+Shift+D` (macOS: `Alt+Shift+D`) — Opens Data Dashboard filtered to due review queue (`data.html?view=due`).
  * `open-study-plan`: `Alt+Shift+S` (macOS: `Alt+Shift+S`) — Opens Study Plan Generator (`studyplan.html`).

* **Configurable Commands (Native Browser Shortcut Managers)**:
  20 additional commands are declared with descriptions in manifests across Chrome, Firefox, and Safari for customized key binding in `chrome://extensions/shortcuts` or `about:addons`:
  * Toggles: `toggle-theme`, `toggle-floating-marker`, `toggle-algo-launcher`, `toggle-notifications`.
  * Navigation: `open-analytics`, `open-pomodoro`, `open-forecast`, `open-history`, `open-heatmap`, `open-summary`, `open-highlights`, `open-highlight-options`, `open-data`, `open-fsrs-settings`, `open-websites`, `open-help`, `open-welcome`, `view-all-cards`, `view-retention-cards`.
  * Data & Reviews: `export-anki`, `export-backup`, `open-rate-extension`.

* **Command & Shortcut Registry**:
  All extension commands and keyboard shortcuts are declared in [`browser/chrome/manifest.json`](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/browser/chrome/manifest.json) (and mirrored in Firefox/Safari manifests) and dispatched by [`ActionService`](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/common/services/actionService.ts).

* **Cross-Browser Store Review Routing (`rateExtension()`)**:
  Build-time injection via `BROWSER_CONFIG.reviewUrl` automatically directs users to their platform's specific store:
  * **Chrome**: Dynamic slug formatting using `chrome.runtime.id` to open Chrome Web Store reviews.
  * **Firefox**: Static slug opening Firefox Add-ons (`addons.mozilla.org`) reviews.
  * **Safari**: Direct Mac App Store (`apps.apple.com`) product review page routing.

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant Browser as Browser Window
    participant Key as Chrome Commands API
    participant Popup as Popup UI (popup.html)
    participant BG as Background Service Worker
    participant AS as ActionService
    participant ST as chrome.storage.local
    participant Tabs as Chrome Tabs API

    alt Triggered via Native Keyboard Shortcut
        User->>Browser: Press hotkey (e.g. Alt+Shift+D)
        Browser->>Key: chrome.commands.onCommand
        Key->>BG: handleCommand("view-due-cards")
        BG->>AS: executeAction("view-due-cards", { background: hooks })
    else Triggered via Popup UI Click
        User->>Popup: Click "View Due Queue" button
        Popup->>AS: executeAction("view-due-cards")
    end

    activate AS
    AS->>AS: Resolve ACTION_URL_MAP ("features/common/data/data.html?view=due")
    AS->>Tabs: chrome.tabs.create({ url })
    AS-->>User: Desired view opened in browser tab
    deactivate AS
```

---

## 🏷️ Due Cards Badge Counter & Preferences

* **Dynamic Action Badge**: The extension action icon dynamically reflects the real-time count of due review cards (`updateDueCardsBadge()`).
* **User Toggle Control (`badgeEnabled`)**: Users can toggle badge counter visibility on or off in the Popup Notification Settings panel, persisting to `notificationSettings.badgeEnabled` in `chrome.storage.local`.
* **Instant Sync**: Toggling the preference immediately updates or clears the toolbar badge without requiring a browser reload.

```mermaid
flowchart TD
    A["Trigger: Card Reviewed / Storage Changed / Alarm Tick"] --> B["Compute count: cards where due <= Date.now()"]
    B --> C{"Check notificationSettings.badgeEnabled"}
    C -- "badgeEnabled: true" --> D{"Is count > 0?"}
    D -- "Yes" --> E["chrome.action.setBadgeText({ text: String(count) })"]
    D -- "No (0 cards due)" --> F["chrome.action.setBadgeText({ text: '' })"]
    C -- "badgeEnabled: false" --> F
    E --> G["Set badge background color: #e74c3c"]
```

---

## 🚀 Problem Tracker Launcher Toggle (`showLauncher`)

* **Visibility Preference**: A dedicated switch in popup settings allows users to hide the in-page floating quick launcher button (`algo-fsrs-launcher`) on whitelisted problem pages.
* **Storage Persistence**: Stored under `extensionSettings.showLauncher` in `chrome.storage.local`.
* **Zero Disruption**: Keyboard shortcuts and context menus remain fully operational even when the visual launcher button is disabled.

---

## 🎨 Reusable Brand Identity Component (`algo-brand-pill`)

All standalone dashboard views (`data.html`, `help.html`, `websites.html`, `analytics.html`, `forecast.html`, `heatmap.html`, `history.html`, `pomodoro.html`, `studyplan.html`, `summary.html`, `highlights.html`, `highlightOptions.html`, `fsrsConfig.html`, `editor.html`) embed a unified brand header:
* Displays the official AlgoRecall icon and title.
* Dynamic version badge synchronized with the extension manifest.
* Consistent styling via [`features/common/base.css`](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/common/base.css).

---

## 🔗 Related Documentation
* 📈 [Analytics Engine](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/docs/features/analytics.md)
* ⚙️ [Background Service Worker](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/docs/runtime-core/background-service.md)
* 🎯 [Tracker & Editor](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/docs/features/tracker.md)
* 🧩 [Feature Architecture Diagrams](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/docs/architecture/diagrams/feature-architectures.md)
