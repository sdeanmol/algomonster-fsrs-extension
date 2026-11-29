# AlgoRecall — Enhancements Added Today (2026-11-29)

All changes below were implemented and verified on branch `preact` (commits `45729f9` through `33f847f`), built with `npm run build` (`build:chrome`), and verified with `npm test` (105/105 suites, 1524/1524 tests passing).

---

## 1. Interleaved Review Queue, Blind Mode & Blocked-Session Guard

### Overview
- **Files:**
  - [queueInterleaver.ts](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/tracker/scheduler/queueInterleaver.ts) (`interleaveDueCards`)
  - [tracker.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/tracker/tracker.tsx) (`Tracker.getDueCards`, `TrackerTagPicker`, `TrackerCardReviewView`, `Tracker.setBlindMode`)
  - [constants.ts](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/common/constants.ts) (`MASSED_PRACTICE_CONSECUTIVE_TAG_THRESHOLD = 5`, `MASSED_PRACTICE_WINDOW_MS`)
  - [domain.ts](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/types/domain.ts) (`ExtensionSettings.interleaveReviewQueue`, `ExtensionSettings.hideTagsDuringReview`)

### How to Use It
1. Open the in-page **AlgoRecall Tracker** on any supported coding site (e.g., LeetCode, AlgoMonster, Codeforces) and start a review session.
2. In **Select Topics to Review** (`TrackerTagPicker`):
   - Keep **All Topics** selected (default) to automatically interleave due cards across tags via `interleaveDueCards`.
   - Toggle **Blind Mode (Hide tags until reveal)** if you want to identify the problem pattern without tag hints.
   - If you select a single topic with `>= 3` due cards while multiple topics are due, a blocked-practice tip nudges you toward interleaved review.
3. During review, if you complete more than `5` consecutive reviews on the same primary tag, a dismissible **Massed Practice Alert** banner suggests switching topics or taking a spacing break.

### Visual Guidance & States
```text
[State 1: Topic Picker]
┌───────────────────────────────────────────────────────────┐
│ Select Topics to Review                          ← Back   │
│ [All Topics 12] [Arrays 5] [Graph DP 4] [Trees 3]         │
│ [ ] Blind Mode (Hide tags until reveal)                   │
│ ℹ Selecting 1 topic (4+ cards) is blocked practice.       │
│   "All Topics" interleaves patterns for stronger recall.  │
│ [ ▶ Start Review ]                                        │
└───────────────────────────────────────────────────────────┘

[State 2: Active Interleaved + Blind Review]
┌───────────────────────────────────────────────────────────┐
│ Two Sum                        [Interleaved Session]      │
│ 🙈 Blind Mode: Topic tags hidden until reveal             │
│ ...                                                       │
└───────────────────────────────────────────────────────────┘
```

> *Manual screenshot placeholder:* `docs/images/tracker-interleaving-blind-mode.png`

### Why It Matters
Pure due-date sorting (`a.due - b.due`) clusters same-day problems by topic, creating blocked practice where short-term fluency masks weak pattern recognition. Interleaving and Blind Mode force you to classify *"What kind of problem is this?"* before recalling the solution.

---

## 2. Active Recall Generation Gate, Pre-Reveal Confidence & Progressive Hints

### Overview
- **Files:**
  - [tracker.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/tracker/tracker.tsx) (`TrackerCardReviewView`)
  - [fsrsScheduler.ts](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/tracker/scheduler/fsrsScheduler.ts) (`reviewCard`, `_createReviewLogEntry`)
  - [domain.ts](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/types/domain.ts) (`ExtensionSettings.requireGenerationBeforeReveal`, `ReviewLog.preConfidence`, `Card.triggerCue`, `Card.mentalModel`)

### How to Use It
1. When a review card opens (and `requireGenerationBeforeReveal` is enabled in Settings):
   - Type your recalled invariant, approach outline, and Big-O complexity in **Your Recall Attempt** before clicking **Show Approach** (keyboard shortcuts `Space`/`1`–`4` are automatically suppressed while typing in the textarea).
   - Optionally select your pre-reveal confidence (**Low / Guessing**, **Medium**, **High / Certain**).
   - Optionally click **Show Signal Hint** to reveal only the card's `triggerCue` before the full approach.
2. Click **Show Approach** (`Space`) to compare your recall attempt side-by-side against your saved approach, `mentalModel`, `plainSummary`, and `timeComplexity` / `spaceComplexity` badges.

### Visual Guidance & States
```text
[Initial State (Before Reveal)]
┌───────────────────────────────────────────────────────────┐
│ Your Recall Attempt (before revealing):                   │
│ ┌───────────────────────────────────────────────────────┐ │
│ │ Use hash map storing val -> idx; O(n) time, O(n) space│ │
│ └───────────────────────────────────────────────────────┘ │
│ Confidence: [Low] [Medium] [High ✓]   [💡 Show Signal Hint]│
│ [ Show Approach  Space ]                                  │
└───────────────────────────────────────────────────────────┘

[Final State (After Reveal)]
┌───────────────────────────────────────────────────────────┐
│ Core Idea: Store seen complements in a hash map.          │
│ Signal: Need pair indices summing to target in O(n).      │
│ Your Attempt: Use hash map storing val -> idx...          │
│ Saved Approach: ...              [O(n) time] [O(n) space] │
└───────────────────────────────────────────────────────────┘
```

> *Manual screenshot placeholder:* `docs/images/tracker-generation-gate.png`

### Why It Matters
Instant answer reveal invites the familiarity trap (*"yep, I knew that"*). Writing a brief attempt and recording pre-reveal confidence turns passive recognition into active retrieval and surfaces overconfidence when `High` confidence is followed by an `Again` rating.

---

## 3. Desirable-Difficulty Feedback & Diagnostic Lapse Chips

### Overview
- **Files:**
  - [tracker.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/tracker/tracker.tsx) (`TrackerRatingBar`, `Tracker.showReviewFeedback`, `Tracker.handleRating`)
  - [fsrsScheduler.ts](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/tracker/scheduler/fsrsScheduler.ts)
  - [domain.ts](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/types/domain.ts) (`ReviewLog.lapseReason`)

### How to Use It
1. After revealing the approach, click **Again (`1`)**, **Hard (`2`)**, **Good (`3`)**, or **Easy (`4`)**.
2. If you rate **Again** or **Hard**, a non-blocking 1-click chip bar appears asking **Why did this trip you up?** (`Wrong Pattern`, `Edge Case`, `Implementation Bug`, `Complexity/TLE`, `Forgot Invariant`).
3. Clicking a chip attaches `lapseReason` to that `ReviewLog` entry; if you rated `Again` after selecting `High` confidence, the feedback banner flags an **Illusion of Knowing** calibration event.

### Visual Guidance & States
```text
Rating submitted: [Again (1)]
Banner: "Struggle strengthens reconsolidation — scheduled for a closer follow-up."
Why did this trip you up?
  [Wrong Pattern] [Edge Case] [Implementation Bug] [Complexity/TLE] [Forgot Invariant]
```

> *Manual screenshot placeholder:* `docs/images/tracker-lapse-chips.png`

### Why It Matters
Reframes `Again`/`Hard` as productive reconsolidation rather than failure, and records *why* a lapse occurred so you can distinguish pattern-recognition errors from implementation bugs.

---

## 4. Structured Problem Editor, Thinking Prompts & Confusable Counterparts

### Overview
- **Files:**
  - [editor.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/tracker/editor/editor.tsx) (`EditorApp`)
  - [tracker.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/tracker/tracker.tsx) (`TrackerOverlay` inline complexity, `triggerCue`/`mentalModel`, and **Insert Structured Template**)
  - [domain.ts](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/types/domain.ts) (`Card.triggerCue`, `Card.mentalModel`, `Card.plainSummary`, `Card.confusableCardIds`)

### How to Use It
1. Open the fullscreen editor (`editor.html`) or inline `TrackerOverlay`.
2. Fill in:
   - **1-Sentence Core Idea (Plain English)** (`plainSummary`, 280-char counter).
   - **Recognition Trigger** (`triggerCue`) and **Mental Model / Invariant** (`mentalModel`).
   - **Time / Space Complexity** (now also available directly in the inline `TrackerOverlay`).
3. Click **Insert Structured Template** to scaffold `## Problem Signal`, `## Constraints & Edge Cases`, `## Decomposition / Invariant`, and `## Complexity & Tradeoffs` (prompts for confirmation before overwriting existing notes).
4. Open the **Thinking Prompts** drawer to insert 1-click prompts for *Inversion*, *First Principles*, *Boundary / Base Case*, or *Time-Space Tradeoff*.
5. Under **Confusable Counterparts**, search and link lookalike problems (e.g., `0/1 Knapsack` vs `Unbounded Knapsack`) so they appear during review for active discrimination.

### Visual Guidance & States
```text
┌─ Editor Workspace ────────────────────────────────────────┐
│ 1-Sentence Core Idea (Plain English): [          ] 42/280 │
│ Recognition Trigger: [Sorted array + pair sum           ] │
│ Mental Model / Invariant: [Two pointers converging      ] │
│ [Insert Structured Template]  [▾ Thinking Prompts]        │
│ Confusable Counterparts: [Search cards...] [Two Sum x]    │
└───────────────────────────────────────────────────────────┘
```

> *Manual screenshot placeholder:* `docs/images/editor-structured-prompts.png`

### Why It Matters
Replaces unstructured code dumps with reusable recognition cues, plain-English compression, and explicit comparisons between confusable patterns.

---

## 5. Analytics: Empirical Recall, Calibration Chart, Spacing Insights & Retrievability Bars

### Overview
- **Files:**
  - [predictionComparison.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/dashboard/analytics/memory/predictionComparison.tsx)
  - [calibrationChart.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/dashboard/analytics/memory/calibrationChart.tsx) (`CalibrationChart`, `CALIBRATION_MIN_REVIEWS = 10`)
  - [memory.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/dashboard/analytics/memory/memory.tsx)
  - [insights.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/dashboard/analytics/insights/insights.tsx)
  - [dataUtils.ts](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/dashboard/analytics/utils/dataUtils.ts) (`getPracticePatternInsights`)
  - [recoveryTracking.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/dashboard/analytics/performance/recoveryTracking.tsx)
  - [coverageTable.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/dashboard/analytics/tags/coverageTable.tsx) & [analytics.css](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/dashboard/analytics/analytics.css)

### How to Use It
1. Open **Analytics** (`features/dashboard/analytics/analytics.html`).
2. **Memory tab:**
   - **Prediction Comparison** now plots real empirical recall from `card.historyLog` binned by elapsed days around `RETENTION_TIME_POINTS` (replacing the old hardcoded `avgStability * 0.85` placeholder).
   - **Metacognitive Calibration** plots `preConfidence` (Low/Medium/High) vs actual recall rate, shows an **Overconfidence Index**, and lists your top 3 overconfident topics (displays an empty-state guide until 10+ `preConfidence` reviews are logged).
3. **Behavioral Insights tab:** View your **Interleaving Index** (% of consecutive reviews switching primary tag) and **Average/Median Spacing Gap**.
4. **Performance tab:** Lapsed/leech cards (`lapses >= 3`) include a **Rewrite & Elaborate** link opening `editor.html` for targeted repair.
5. **Tags tab (`CoverageTable`):** The **Retrievability** column now renders a `.lapse-bar-track` progress bar alongside the percentage, matching the Coverage column.

### Visual Guidance & States
```text
[Tags Tab — Coverage & Retrievability Table]
Tag        Cards   Coverage              Retrievability        Avg Stability   Due
[Arrays]   12      24% [████░░░░░░]      92% [█████████░]      14.2d           0
[Graph DP]  8      16% [███░░░░░░░]      68% [███████░░░]       3.8d           4
```

> *Manual screenshot placeholder:* `docs/images/analytics-calibration-retrievability.png`

### Why It Matters
Eliminates the synthetic 0.85 recall curve, exposes where felt confidence diverges from actual recall, and makes tag retrievability scannable at a glance.

---

## 6. Study Plan Topic Mastery Roadmap, Pomodoro Reflection, Summary & Popup

### Overview
- **Files:**
  - [studyplan.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/dashboard/studyplan/studyplan.tsx) (`TopicMasteryRoadmap`, `StudyPlanController` CRUD/reordering) & [studyplan.css](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/dashboard/studyplan/studyplan.css)
  - [pomodoro.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/dashboard/pomodoro/pomodoro.tsx) (`PomodoroReflectionCard`)
  - [summaryGenerator.ts](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/dashboard/summary/summaryGenerator.ts) & [summary.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/dashboard/summary/summary.tsx)
  - [popup.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/dashboard/popup/popup.tsx) (`DailyFocusCard`)

### How to Use It
1. **Study Plan (`studyplan.html`):**
   - Below Exam Countdown Mode, use **Topic Mastery Roadmap** to pick or type a **Topic Tag** from the inline searchable combobox (`#goal-tag-input` + `#topic-tag-dropdown`), set a **Target Retention (%)** (50–99), optionally choose a **Prerequisite Topic**, and click **Add Topic Goal**.
   - Use **↑** (`.goal-move-up-btn`) and **↓** (`.goal-move-down-btn`) to reorder topics, or **Remove** to delete. Unmet prerequisites below their target retention are flagged automatically.
2. **Pomodoro (`pomodoro.html`):** When a `focus` timer finishes, fill in the optional 2-question **60s Reflection** card (*"What pattern/concept clicked?"* & *"What tripped you up / next step?"*) and click **Save** (persists to `reflectionLogs`) or **Skip**.
3. **Summary (`summary.html`):** View massed-practice alerts (`>25%` of Review-state reviews `<4h` apart) and **Rewrite & Elaborate** links for leech cards (`lapses >= 3`).
4. **Popup (`popup.html`):** `DailyFocusCard` now displays **Topics Practiced Today** and **Hard/Lapsed Tackled** alongside the daily review ring.

### Visual Guidance & States
```text
[Topic Mastery Roadmap]
┌───────────────────────────────────────────────────────────┐
│ Topic Tag: [Arrays                                   ▾]   │
│   ┌─────────────────────────────────────────────────────┐ │
│   │ Arrays                                              │ │
│   │ Binary Search                                       │ │
│   │ Graph DP                                            │ │
│   └─────────────────────────────────────────────────────┘ │
│ Target Retention (%): [85]                                │
│ Prerequisite Topic (optional): [None                 ▾]   │
│                                                           │
│ [ Add Topic Goal ]                                        │
│                                                           │
│ ┌─ Arrays ────────────────────────────────── [Mastered] ─┐│
│ │ Current: 92% / Target: 85%    [↑] [↓] [Remove]         ││
│ └────────────────────────────────────────────────────────┘│
└───────────────────────────────────────────────────────────┘
```

> *Manual screenshot placeholder:* `docs/images/studyplan-topic-roadmap.png`

### Why It Matters
Connects daily review volume to structured prerequisite mastery, post-session reflection, and leech remediation.

---

## 7. Highlighter Retrieval Cues, Settings Toggles, Background Nudges & Help

### Overview
- **Files:**
  - [highlighter.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/highlighter/highlighter.tsx) (`HighlighterNotesSection`)
  - [settings.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/common/settings/settings.tsx) & [Toggle.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/common/ui/components/Toggle.tsx)
  - [background.ts](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/background/background.ts) (`checkDueCards`)
  - [helpContent.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/common/help/helpContent.tsx)

### How to Use It
1. **Highlighter:** Select text on a page, enter an elaboration note (*"Rephrase in your own words / connect to a pattern"*), and click **Create Retrieval Cue** to append a `{{c1::...}}` cloze snippet to the active card's approach or draft.
2. **Settings (`settings.html`):** Under **Cognitive & Review Practice**, toggle:
   - **Require Recall Attempt Before Reveal**
   - **Interleave Review Queue Across Topics**
   - **Blind Mode (Hide Tags Until Reveal)**
   *(All three use the shared `Toggle` component aligned to `44px × 24px` and theme CSS variables in `settings.css`.)*
3. **Background Reminders:** On Chrome and Firefox (`BROWSER_CONFIG.supportsNotifications`), due-card notifications highlight how many cards sit in the 80%–92% optimal recall window. Safari falls back cleanly to badge-only updates.
4. **Help (`help.html`):** Includes **The Science Behind Smarter, Longer-Lasting Recall** explaining desirable difficulties, interleaving, and avoiding the familiarity trap.

> *Manual screenshot placeholder:* `docs/images/settings-cognitive-toggles.png`

---

## Verification & Edge Cases
- **Build & Test Gate:** `npm run build` (`build:chrome`) and `npm test` (105/105 suites, 1524/1524 tests) passed after the final edit.
- **Prerequisites for Full Value:**
  - **Calibration Chart** requires at least `10` reviews with `preConfidence` recorded before plotting buckets.
  - **Topic Mastery Roadmap** uses `TagRegistry` hydration when available; legacy raw tag strings are also supported.
  - **Safari:** Desktop notifications remain disabled via `BROWSER_CONFIG.supportsNotifications`; optimal-window reminders appear via toolbar badge counts.
