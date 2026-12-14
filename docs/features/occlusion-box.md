# Active-Recall Occlusion Box

The **Active-Recall Occlusion Box** (`features/occlusion/`) provides a draggable, 8-way resizable, opacity-adjustable 2D overlay on host coding webpages so learners can cover solution code or hints during active recall.

## Key Files

- [`features/occlusion/occlusionController.ts`](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/occlusion/occlusionController.ts) — Creates and manages the `#algo-occlusion-host` open Shadow DOM container, injects encapsulated CSS, wraps `<OcclusionBox />` in `<ErrorBoundary compact>`, and synchronizes state with `chrome.storage.local`.
- [`features/occlusion/OcclusionBox.tsx`](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/occlusion/OcclusionBox.tsx) — Preact 11 component rendering the occlusion surface, toolbar (`role="toolbar"`), color swatches, peek/opacity slider, close button (`Esc`), and 8-direction resize handles.
- [`features/occlusion/occlusionUtils.ts`](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/occlusion/occlusionUtils.ts) — Pure geometry and bounds helpers (`normalizeOcclusionSettings`, `clampOcclusionRect`, `computeResizedRect`, `clampOpacity`).

## Architecture & Interaction Flow

```mermaid
flowchart TD
    POP["PopupApp (popup.tsx)"] -->|"TOGGLE_OCCLUSION_BOX"| CS["AlgoRecallOrchestrator (content.ts)"]
    CS -->|"toggle()"| CTRL["OcclusionController (occlusionController.ts)"]
    CTRL -->|"attachShadow mode open"| HOST["#algo-occlusion-host (ShadowRoot)"]
    HOST -->|"Wraps in compact"| ERR["ErrorBoundary (ErrorBoundary.tsx)"]
    ERR -->|"Renders"| BOX["OcclusionBox (OcclusionBox.tsx)"]
    BOX -->|"Drag / Resize / Opacity"| UTILS["occlusionUtils (clampOcclusionRect, computeResizedRect)"]
    UTILS -->|"Persist Geometry & Color"| STORE[("chrome.storage.local (occlusionSettings)")]
    STORE -.->|"chrome.storage.onChanged"| CTRL
```

## Toggle & Persistence Sequence

```mermaid
sequenceDiagram
    autonumber
    actor User as "Learner"
    participant Popup as "PopupApp (popup.tsx)"
    participant CS as "AlgoRecallOrchestrator (content.ts)"
    participant Ctrl as "OcclusionController"
    participant Box as "OcclusionBox (Shadow DOM)"
    participant Storage as "chrome.storage.local"

    User->>Popup: Clicks Occlusion Box Toggle
    Popup->>CS: chrome.tabs.sendMessage(TOGGLE_OCCLUSION_BOX)
    CS->>Ctrl: toggle()
    Ctrl->>Storage: chrome.storage.local.set({ occlusionSettings })
    Storage-->>Ctrl: onChanged({ occlusionSettings })
    Ctrl->>Box: Render OcclusionBox inside #algo-occlusion-host
    User->>Box: Drags, Resizes, or Toggles Peek (30% opacity)
    Box->>Storage: Persist updated { x, y, width, height, opacity, color }
```
