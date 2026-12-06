# Highlight Tooltip Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Redesign `#algo-highlight-tooltip` into a compact, unobtrusive, single-row floating toolbar grounded in Google Material Design 3 Expressive and Apple HIG principles, with calm click/selection triggers and progressive disclosure for notes and retrieval cues.

**Architecture:** Refactor `HighlighterTooltipView` and its subcomponents in `features/highlighter/highlighter.tsx` into a `role="toolbar"` pill with compact icon-based Highlight/Underline toggles, tighter color swatches + custom picker trigger, and an expandable Notes/Cue drawer for existing marks. Replace aggressive `mousemove` hover popups with click-on-highlight activation, add `Escape`, outside-click, and `scroll` dismissal, and fix viewport clamping in `positionTooltip()`. Update `features/highlighter/style.css` with restrained pill/surface tokens, concentric radii, and reduced-motion/hover guards.

**Tech Stack:** Preact 11, TypeScript 5, CSS custom properties, Jest 29 (`jsdom`), Webpack 5.

## Global Constraints

- Run `npm run build` and `npm test` after modifying source code; both must pass.
- Run `npm run check:isolation:all` to verify browser target isolation.
- All UI must use Preact functional components with explicit TypeScript prop interfaces (no `document.createElement` / `innerHTML`).
- Keep styles cleanly scoped/prefixed (`#algo-highlight-tooltip`, `.algo-*`) so host page CSS does not leak or clash.
- Follow `modern-web-guidance` `toolbar` semantics (`role="toolbar"`, `<button type="button">` controls, `aria-label` on icon-only buttons, `aria-pressed` on toggles, `@media (hover: hover)` and `@media (prefers-reduced-motion: no-preference)`).

## Review Focus

- Editable element protection: selecting text inside `<input>`, `<textarea>`, or `[contenteditable]` must NOT trigger the highlight tooltip.
- Post-highlight calm: immediately after creating a highlight or clearing selection, the tooltip must stay dismissed and not re-appear on passive mouse movement or clicks.
- Viewport edge clamping: near top, bottom, left, or right edges (and when the Notes drawer expands), `#algo-highlight-tooltip` must measure its rendered rect and stay inside the viewport with `8px` margin.
- Keyboard dismissal & navigation: `Escape` must dismiss the tooltip cleanly; `ArrowLeft`/`ArrowRight` must navigate swatches; `Enter`/`Space` must activate buttons.
- Scroll dismissal: scrolling the page while the tooltip is open (unless the color picker or note input is actively focused) must dismiss it cleanly without leaving a floating artifact.

---

### Task 1: Redesign Tooltip Preact Components (`HighlighterTooltipView` & Subcomponents)

**Files:**
- Modify: `features/highlighter/highlighter.tsx:115-560`
- Test: `tests/unit/features/highlighter/highlighter.test.ts`

**Interfaces:**
- `HighlighterTypeSelector`: icon-based segmented toggle (`role="group"`, `<button type="button" aria-pressed={...}>`) for `highlight` and `underline`.
- `HighlighterSwatches`: `<button type="button">` swatches (`18px` compact circles) + default swatch, preserving `.algo-color-swatch`, `.algo-default-swatch`, `#algo-default-color-swatch`, and `ArrowLeft`/`ArrowRight` keyboard navigation.
- `HighlighterColorPicker`: compact `+` / spectrum trigger wrapping `#algo-color-picker` (`<input type="color">`).
- `HighlighterNotesSection`: rendered inside a collapsible `.algo-note-drawer` toggled by a `"Note & Cue"` icon button (`aria-expanded`), keeping `.algo-note-section`, `.algo-category-select`, `.algo-note-input`, `.algo-link-btn`, and `.algo-cue-btn`.
- `HighlighterTooltipView`: `role="toolbar"`, `aria-label="Highlight actions"`, single-row `.algo-tooltip-bar` + optional `.algo-note-drawer`, no inline layout bloat.

- [ ] **Step 1: Update `HighlighterTypeSelector`, `HighlighterSwatches`, `HighlighterColorPicker`, `HighlighterDeleteButton`, `HighlighterNotesSection`, and `HighlighterTooltipView` in `features/highlighter/highlighter.tsx`**
- [ ] **Step 2: Run unit tests to check component rendering**

---

### Task 2: Update Scoped Pill Styling in `features/highlighter/style.css`

**Files:**
- Modify: `features/highlighter/style.css:649-834`

**Interfaces:**
- `#algo-highlight-tooltip`: `border-radius: 9999px` (or `16px` when `.has-drawer` is open for concentric harmony), compact `padding: 4px 6px`, `gap: 4px`, restrained `var(--w-surface)` + `1px solid var(--w-border)`, no heavy `::after` triangle caret, `transform: none` (no `translateY(8px)` offset mismatch).
- `.algo-type-selector` / `.algo-type-btn`: compact `26px` icon segment buttons.
- `.algo-color-swatch` / `#algo-color-picker` / `.algo-tooltip-icon-btn` / `.algo-delete-btn`: `18px`–`24px` tactile targets with crisp active rings, `@media (hover: hover)`, and `@media (prefers-reduced-motion: no-preference)`.
- `.algo-note-drawer`: compact `260px`–`280px` width below the bar when expanded.

- [ ] **Step 1: Replace bulky `#algo-highlight-tooltip` and swatch/button styles in `features/highlighter/style.css`**

---

### Task 3: Refine Trigger, Dismissal, and Viewport Clamping in `Highlighter`

**Files:**
- Modify: `features/highlighter/highlighter.tsx:570-1230`
- Test: `tests/unit/features/highlighter/highlighter.test.ts`

**Interfaces:**
- `bindEvents()`:
  - `pointerup`: ignore editable targets (`INPUT`, `TEXTAREA`, `SELECT`, `[contenteditable]`); if selection is collapsed, check if click landed on an existing `activeMarkRanges` item (`click`-to-edit) instead of passive `mousemove` hover; otherwise hide tooltip.
  - `keydown`: dismiss on `Escape` when tooltip is visible.
  - `scroll`: dismiss on page scroll (passive listener) unless `isColorPickerOpen` or focus is inside `#algo-highlight-tooltip`.
  - Remove passive `mousemove` hover popup so reading over highlights never triggers intrusive popups; clean up `keydown` and `scroll` listeners in `removeHighlighterUI()`.
- `positionTooltip()`:
  - Measure `#algo-highlight-tooltip` via `getBoundingClientRect()` (with compact defaults `width = 220, height = 36`), clamp horizontally with `8px` viewport padding, flip cleanly above selection (`fallback - height - 8`) when bottom space is insufficient, and clamp vertically within `[scrollY + 8, scrollY + innerHeight - height - 8]`.

- [ ] **Step 1: Update `bindEvents()`, `removeHighlighterUI()`, `handleTextSelection()`, and `positionTooltip()` in `features/highlighter/highlighter.tsx`**

---

### Task 4: Update & Expand Unit Tests, Then Verify Build & Isolation

**Files:**
- Modify: `tests/unit/features/highlighter/highlighter.test.ts`

- [ ] **Step 1: Update existing assertions (`role="toolbar"`, click-to-edit existing highlight, progressive disclosure of `.algo-note-section` via Note toggle, listener cleanup)**
- [ ] **Step 2: Add new tests for `Escape` dismissal, `scroll` dismissal, editable-element selection ignore, and viewport edge clamping**
- [ ] **Step 3: Run `npx jest tests/unit/features/highlighter/highlighter.test.ts`, `npm test`, `npm run build`, and `npm run check:isolation:all`**
