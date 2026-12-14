# AlgoRecall Monetization & Paywall Strategy (FSRS-6 / Preact 11 Edition)

> **Status:** Active Strategy & Entitlement Architecture Spec
> **Supersedes / Updates:** [monetization_strategy.md](./monetization_strategy.md) (August 2026 baseline) and complements [revenue_projections.md](./revenue_projections.md)
> **Codebase Baseline:** Manifest V3 · TypeScript 6 · Preact 11 · `ts-fsrs` v6 (`FSRS6Model`) · Chrome / Firefox / Safari

---

## 1. Executive Summary & Strategic Thesis

AlgoRecall has evolved from a single-browser FSRS-4.5 prototype into a cross-browser (Chrome, Firefox, Safari) Manifest V3 learning system featuring **FSRS-6 scheduling**, **WebAssembly/WASI parameter optimization**, an **Active-Recall Occlusion Box**, **metacognitive Confidence Score & Lapse Reason diagnostics**, **Interleaved Queue & Blind Mode**, **offline KaTeX math**, **Cloze deletions**, and a **7-tab Analytics SPA**.

Because AlgoRecall's core value compounds over weeks of daily habit formation, monetization must **protect the daily study loop** while charging for **scale, persistence, deep diagnostics, and time-critical exam optimization**:

1. **Free Tier ("Habit & Core Recall — Uncrippled"):** Every core spaced-repetition, active-recall, highlighting, gamification, and local backup capability remains free so users experience the "Aha!" moment of predicting memory decay.
2. **Pro Tier ("Scale, Sync & Memory Science"):** Unlocks unlimited cards beyond the **75-card Free cap**, **Cloud Sync** (activating the scaffolded Firebase Auth + Firestore layer), **full 7-tab Analytics**, **WASM FSRS-6 Parameter Optimizer**, **Exam Countdown redistribution**, **30-day Forecast**, and **Weekly/Monthly Digests**.
3. **Apple HIG / Material Design 3 Restraint:** Zero nagware, zero fake scarcity timers, zero paywalls during active problem-solving or after a failed (`Again`) review, and **zero data hostage tactics** (local Gzip NDJSON export stays 100% free).

---

## 2. Current Extension Feature Audit (Codebase Grounded)

| Domain | Implemented Capabilities | Key Repo Touchpoints |
| :--- | :--- | :--- |
| **FSRS-6 Scheduling & WASM Optimizer** | `FSRS6Model` (`ts-fsrs` v6.0.1), 17-weight `DEFAULT_FSRS_W`, algorithmic debouncing (`60s`), rating correction rollbacks, WASM/WASI optimizer (`@open-spaced-repetition/binding-wasm32-wasip1`, `OPTIMIZER_DEFAULT_THRESHOLD = 1000`), pure-TS SGD fallback (`FsrsOptimizerFast`), per-topic `fsrsTopicWeights` | [fsrsScheduler.ts](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/tracker/scheduler/fsrsScheduler.ts), [fsrsOptimizer.ts](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/tracker/scheduler/fsrsOptimizer.ts), [fsrsOptimizerFast.ts](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/tracker/scheduler/fsrsOptimizerFast.ts), [fsrsConfig.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/tracker/config/fsrsConfig.tsx) |
| **In-Page Tracker, Cloze & Editor** | Floating launcher & review overlay (`#algo-tracker-host`), `triggerCue`, `mentalModel`, `plainSummary`, `confusableCardIds`, Big-O complexity, Cloze deletions (`ClozeRenderer`), offline KaTeX MathML (`mathRenderer.ts`), Fullscreen Markdown Editor, Approach Drafts manager | [tracker.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/tracker/tracker.tsx), [ClozeRenderer.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/tracker/components/ClozeRenderer.tsx), [mathRenderer.ts](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/common/mathRenderer.ts), [editor.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/tracker/editor/editor.tsx), [drafts.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/tracker/drafts/drafts.tsx) |
| **Active-Recall Occlusion Box** | Draggable, 8-way resizable, opacity/peek-enabled 2D overlay rendered inside an open Shadow DOM (`#algo-occlusion-host`), persisted in `occlusionSettings` | [OcclusionBox.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/occlusion/OcclusionBox.tsx), [occlusionController.ts](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/occlusion/occlusionController.ts), [occlusionUtils.ts](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/occlusion/occlusionUtils.ts) |
| **Confidence Score & Lapse Reason** | Pre-reveal metacognitive `preConfidence` (`1\|2\|3`), "Illusion of Knowing" detection (High confidence + `Again`), 6 structured `LapseReasonCategory` options + `lapseNote`, aggregated in Analytics | [domain.ts](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/types/domain.ts), [constants.ts](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/common/constants.ts), [calibrationChart.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/dashboard/analytics/memory/calibrationChart.tsx), [lapseReasonBreakdown.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/dashboard/analytics/performance/lapseReasonBreakdown.tsx), [confidenceBand.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/dashboard/analytics/memory/confidenceBand.tsx) |
| **Highlighter (`#algo-highlight-tooltip`) & MD3 UI** | CSS Custom Highlights API (`CSS.highlights`), floating `#algo-highlight-tooltip`, 5 palettes, cloze cue generation, Highlights Manager, MD3 dark/light tokens (`base.css`), Bento Command Center popup | [highlighter.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/highlighter/highlighter.tsx), [style.css](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/highlighter/style.css), [highlights.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/highlighter/manager/highlights.tsx), [base.css](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/common/base.css), [popup.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/dashboard/popup/popup.tsx) |
| **Analytics & Study Management SPAs** | 7-tab Analytics (`overview`, `readiness`, `memory`, `simulation`, `tags`, `performance`, `insights`), Interleaved Queue (`interleaveDueCards`), Exam Countdown (`studyplan`), 30-day Forecast, Heatmap, History, Pomodoro + `reflectionLogs`, Weekly/Monthly Summary | [analytics.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/dashboard/analytics/analytics.tsx), [interleaved.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/dashboard/interleaved/interleaved.tsx), [studyplan.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/dashboard/studyplan/studyplan.tsx), [forecast.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/dashboard/forecast/forecast.tsx), [heatmap.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/dashboard/heatmap/heatmap.tsx), [pomodoro.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/dashboard/pomodoro/pomodoro.tsx), [summary.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/dashboard/summary/summary.tsx) |
| **Data Portability, Multi-Browser & Cloud** | Gzip-compressed URL-deduplicated NDJSON streaming backup/restore + FNV-1a checksums, Anki TSV export, 10 default platforms + dynamic scripting, Chrome/Firefox/Safari build isolation (`BROWSER_CONFIG`), scaffolded Firebase Auth + Firestore | [backupManager.ts](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/common/data/backupManager.ts), [backup.ts](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/types/backup.ts), [websites.tsx](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/common/websites/websites.tsx), [browserConfig.ts](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/common/browserConfig.ts), [firebase.ts](file:///Users/anmolrastogi/Documents/GitHub/algomonster-fsrs-extension/features/common/firebase.ts) |

> [!NOTE]
> **Current Monetization State:** `firebase.ts` is scaffolded with placeholder config (`DEFAULT_FIREBASE_CONFIG` in `constants.ts`) and non-fatal offline stubs. There is currently **no payment SDK, no entitlement gate, and no separate image/media backup store** in `backupManager.ts` (NDJSON currently serializes `header`, `page`, `card`, `mark`, `bookmark`, `draft`, `activity`, `weights`, `settings`, `tagregistry`, and `footer`).

---

## 3. Balanced Freemium / Tiered Monetization Strategy

### 3.1 Tier Overview & Pricing Matrix

| Tier | Price | Target Persona | Strategic Role |
| :--- | :--- | :--- | :--- |
| **Free** | **$0 / forever** | All new installs, casual learners | **Adoption Engine** — uncrippled daily recall habit, proves FSRS-6 accuracy |
| **Pro Monthly** | **$5.99 / month** | Active interview sprinters | Low-friction monthly option during 2–3 month job searches |
| **Pro Annual** | **$49.99 / year** ($4.17/mo) | Committed candidates & working SWEs | **Primary Anchor** (30% savings vs. monthly, 3–5× higher LTV) |
| **Student Pro** | **$29.99 / year** | CS undergrads / MS students (`.edu`) | 40% discount; captures multi-year academic → new-grad pipeline |
| **Interview Sprint Pass** | **$14.99 / 30 days** (one-time) | Deadline-driven candidates | Zero-subscription-fatigue sprint unlock before onsite loops |
| **Lifetime Pro** | **$149** (launch) → **$199** | Subscription-averse senior engineers | Upfront cash flow; covers all current Pro features (excludes metered AI) |

---

### 3.2 Pillar 1: Free Tier (Adoption Engine — Core Daily Habits Uncrippled)

The Free tier must let a user complete the **full Blind 75** and build a 30+ day study habit without feeling nickel-and-dimed:

- **Core FSRS-6 Engine:** Unlimited reviews (`Again`, `Hard`, `Good`, `Easy`), keyboard shortcuts, algorithmic debouncing, and review undo.
- **Active-Recall Toolkit:** Full access to the **Active-Recall Occlusion Box** (`#algo-occlusion-host`), **Confidence Score** (`preConfidence` 1–3) + **Lapse Reason** capture during reviews, Cloze deletions, and offline KaTeX math rendering.
- **Highlighter & Notes:** Full `#algo-highlight-tooltip` selection highlighting, all 5 default color palettes, Highlights Manager, Approach Drafts, and Fullscreen Markdown Editor.
- **Habit & Focus Loop:** Popup dashboard (`PopupApp`), streaks, XP/levels, daily goals, contribution heatmap (`heatmap.tsx`), Pomodoro timer (`pomodoro.tsx`), and OS/in-page notifications with quiet hours.
- **Platforms & Portability:** All **10 default coding platforms** + up to **3 custom domains**; **100% free local Gzip NDJSON backup & restore** (`BackupManager`) so user data is never held hostage.
- **Thoughtful Free Caps:**
  - **75 active tracked cards** (upgraded from 50 in the 2026 draft so users can finish Blind 75 before hitting the ceiling; A/B testable against 50 cards). *Crucial rule:* Reaching 75 cards **never** blocks reviewing existing cards — users can always review, edit, or archive cards, and only *creating card #76+* prompts Pro.
  - **Analytics Overview Only:** Free users see Popup KPIs + the Analytics `overview` tab; deep diagnostic tabs are soft-gated.
  - **Local-Only Storage:** `chrome.storage.local` only (no Cloud Sync).

---

### 3.3 Pillar 2: Paid / Pro Tier (Existing Features & Thoughtful Enhancements)

Pro monetizes **scale, cross-device persistence, personalized optimization, and exam-readiness intelligence**:

| Feature | Free | Pro / Student / Sprint / Lifetime |
| :--- | :--- | :--- |
| **Active Tracked Cards** | Up to **75** active cards (unlimited reviews) | **Unlimited** active cards |
| **Custom Domains** (`websites.tsx`) | Up to **3** custom domains | **Unlimited** custom domains |
| **Cloud Sync & Auth** (`firebase.ts`) | Local-only (`chrome.storage.local`) | **Automatic encrypted Cloud Sync** across Chrome/Firefox/Safari |
| **Analytics SPA** (`analytics.tsx`) | `overview` tab only | **All 7 tabs**: `readiness`, `memory` (+ `ConfidenceBand`), `simulation` (180-day projection), `tags`, `performance` (+ `LapseReasonBreakdownComponent`), `insights` |
| **FSRS-6 Parameter Optimizer** (`fsrsOptimizer.ts`) | Default `FSRS6Model` weights | **WASM + Fast SGD Optimizer** + per-topic `fsrsTopicWeights` |
| **Exam Countdown Mode** (`studyplan.tsx`) | View-only / 1-week preview | **Full workload redistribution** & exam readiness targeting |
| **Interleaved Queue** (`interleaved.tsx`) | Standard due queue | **Pattern-interleaved queue**, Blind Mode & confusable discrimination |
| **30-Day Forecast & Digests** | 7-day popup preview | **30-day Forecast Calendar** (`forecast.tsx`) + **Weekly/Monthly Summary Reports** (`summary.tsx`) |
| **Export Formats** (`data.tsx`) | Gzip NDJSON backup + basic Anki TSV | **Formatted Markdown, Notion-ready & Highlight Compilation exports** |

---

### 3.4 Pillar 3: Net-New Monetizable Features (Complexity, WTP & Repo Touchpoints)

| Net-New Feature | Tier / Pricing | Complexity | Willingness to Pay (WTP) | Primary Repo Touchpoints |
| :--- | :--- | :--- | :--- | :--- |
| **1. Cloud Sync & Account Backup** (Activate Firebase Auth + Firestore delta sync + conflict resolution) | Pro | Medium-High | **Very High** (#1 conversion driver) | `features/common/firebase.ts`, `background/background.ts`, `features/common/data/backupManager.ts`, `types/domain.ts` |
| **2. Separate Image & Media Backup / Image Occlusion Cards** (Out-of-band IndexedDB asset store + `.algomedia.zip` local export + Cloud Storage sync for diagrams/trees) | Free (local) / Pro (cloud media sync) | Medium | **High** (System Design & visual learners) | `types/backup.ts`, `features/common/data/backupManager.ts`, `features/common/data/data.tsx`, `features/tracker/editor/editor.tsx` |
| **3. Curated Pattern & Company Decks** (One-click importable Blind 75, NeetCode 150, System Design, Company Top 50 with `triggerCue` & `mentalModel`) | One-time add-on ($4.99–$9.99) or included in Pro Annual | Low-Medium | **High** (eliminates card-authoring friction) | `features/common/data/backupManager.ts`, `features/common/data/data.tsx`, `features/common/tags/tagRegistry.ts` |
| **4. Mobile / PWA Review Companion** (Review due cards, cloze, and occlusion notes on iOS/Android synced via Firestore) | Pro | High | **High** (commute / on-the-go reviews) | `features/common/firebase.ts`, `features/dashboard/interleaved/interleaved.tsx`, `types/domain.ts` |
| **5. AI Pattern Coach & Lapse Hint Engine** (Auto-draft `triggerCue`, `mentalModel`, & lapse-specific hints using `lapseReason` + `preConfidence`) | Pro+ Credits or BYOK (Bring Your Own Key) | Medium | **Medium-High** | `features/tracker/tracker.tsx`, `features/tracker/editor/editor.tsx`, `types/domain.ts` |
| **6. Bootcamp & University Cohort Plans** (Bulk seats, anonymized cohort readiness dashboard, shared instructor decks) | B2B ($3–5/seat/mo or $20/cohort) | High | **Very High** (B2B LTV) | `features/common/firebase.ts`, `features/dashboard/analytics/readiness/` |

---

### 3.5 Pillar 4: Paywall UX & Non-Annoying Upgrade Triggers (Apple HIG / MD3 Restraint)

#### Design Principles
1. **Never Interrupt Flow State:** Never show an upgrade prompt during an active problem review, while `#algo-occlusion-host` or `#algo-highlight-tooltip` is active, or immediately after an `Again` (1) / `Hard` (2) rating.
2. **Soft-Gate with Real Data Previews:** When a Free user opens a Pro Analytics tab (`memory`, `readiness`, `simulation`, `tags`, `performance`, `insights`) or `studyplan.tsx`, compute or preview the user's real summary KPIs behind a calm MD3 tonal overlay (`--md-surface-2`) with a clear feature explanation, a single primary CTA, and a dismissible secondary action ("Continue with Free").
3. **Positive-Moment & Intent-Driven Triggers (Max 1 prompt per 7 days):**
   - **Approaching Card Cap (65/75):** Subtle, non-blocking progress pill in `popup.tsx` and `tracker.tsx`.
   - **At Card Cap (76th card):** Calm bottom sheet / modal offering two equal-respect paths: *"Archive older mastered cards (Free)"* or *"Unlock Unlimited + Cloud Sync (Pro)"*.
   - **Optimizer Eligibility (`1,000+` review logs):** Notification in `fsrsConfig.tsx` when `computeOptimizerEligibility()` crosses `OPTIMIZER_DEFAULT_THRESHOLD` — *"You have 1,000+ reviews. Train your personal FSRS-6 WASM model with Pro."*
   - **Habit Milestone (7-day or 30-day streak):** Celebratory toast/card in `popup.tsx` offering a **7-day no-card Pro trial**.
   - **Manual Backup Intent (`data.tsx`):** Quiet one-line banner after a successful local NDJSON export: *"Back up automatically across devices with Cloud Sync."*
4. **Cross-Browser Billing Compliance:**
   - **Chrome & Firefox:** ExtensionPay or Stripe Checkout opened in an extension-launched tab (`chrome.tabs.create`); signed entitlement JWT cached in `chrome.storage.local` (`entitlementState`) with a **14-day offline grace window** so local-first reviews never break offline.
   - **Safari (macOS & iOS/iPadOS):** **StoreKit 2** in-app purchase handled by the native Swift container app (`release/safari/AlgoRecallSafari`) and queried via `browser.runtime.sendNativeMessage` to comply with App Store Review Guidelines (3.1.1).

---

## 4. Entitlement & Tier Architecture (Handoff Spec for Diagrams)

To enforce tiers cleanly without scattering `if (isPro)` checks across 19 Preact SPAs, introduce a single offline-first `EntitlementService` backed by `chrome.storage.local`:

- **Storage Key (`entitlementState` in `StorageData`):**
  ```ts
  export type PlanTier = 'free' | 'pro_monthly' | 'pro_annual' | 'student' | 'sprint_30d' | 'lifetime';

  export interface EntitlementState {
      tier: PlanTier;
      status: 'active' | 'trialing' | 'grace_period' | 'expired';
      expiresAt: number | null;       // Unix ms (null for free/lifetime)
      lastVerifiedAt: number;         // Enables 14-day offline grace window
      provider: 'none' | 'stripe_extpay' | 'apple_storekit';
      signedToken?: string;           // Cached verification token
  }
  ```
- **Gate Resolution Flow:**
  1. **UI / Feature Entry** (`popup.tsx`, `tracker.tsx`, `analytics.tsx`, `studyplan.tsx`, `fsrsConfig.tsx`, `websites.tsx`) queries `EntitlementService.canAccess(featureKey)` or `EntitlementService.checkQuota('cards' | 'customDomains', currentCount)`.
  2. **Local-First Fast Path:** Reads `entitlementState` from `chrome.storage.local` (zero network latency). If `status === 'active' || 'trialing'` or within 14-day `grace_period`, grants access immediately.
  3. **Background Refresh (`background/background.ts`):** Periodic `chrome.alarms` check + on-demand refresh routes by `BROWSER_CONFIG` (`chrome`/`firefox` → Stripe/ExtensionPay + Firebase Auth; `safari` → `sendNativeMessage` to StoreKit 2 host).
  4. **Soft-Gate Fallback:** If Free and over cap/gated, UI renders `<ProSoftGate />` (MD3 tonal sheet with real-data preview + dismissible "Continue with Free"), never destroying or locking existing local data.

---

## 5. Phased Rollout Roadmap

1. **Phase 1 — Entitlement Foundation & Cloud Sync (Months 1–2):** Add `entitlementState` to `types/domain.ts`, build `EntitlementService` + `<ProSoftGate />`, activate `features/common/firebase.ts` (Auth + Firestore sync), enforce 75-card Free cap (reviews remain unlimited), and integrate ExtensionPay (Chrome/Firefox) + StoreKit 2 bridge (Safari).
2. **Phase 2 — Analytics & Optimizer Packaging (Months 3–4):** Soft-gate Analytics tabs 2–7, `studyplan.tsx`, `forecast.tsx`, `summary.tsx`, and WASM Optimizer (`fsrsConfig.tsx`) with real-data previews; launch 7-day Pro trial on 7-day streak milestones and `.edu` Student Annual plan.
3. **Phase 3 — Separate Image Backup & Curated Decks (Months 5–6):** Ship IndexedDB media store + `.algomedia.zip` local backup + Pro Cloud Media Sync, plus 1-click Blind 75 / NeetCode 150 / System Design deck add-ons.
4. **Phase 4 — Mobile Companion, AI Coach & B2B (Months 7–12):** Launch PWA/mobile companion synced via Firestore, optional AI Pattern Coach (`triggerCue` / `mentalModel` / lapse hints), and Bootcamp/University cohort plans.
