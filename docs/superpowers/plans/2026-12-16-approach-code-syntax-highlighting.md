# Approach Markdown Code Syntax Highlighting Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add offline syntax highlighting for fenced code blocks in approach markdown that automatically adapts to the extension's dark and light themes.

**Architecture:** A dedicated `codeHighlighter.ts` module wraps `highlight.js/lib/core` with a curated set of coding-interview languages and transforms `<pre><code>` blocks in HTML produced by `marked.js`. `Markdown.render()` invokes this highlighter before `DOMPurify.sanitize()`, while `base.css` and `style.css` define dark/light CSS custom properties for `.hljs-*` token classes.

**Tech Stack:** TypeScript 6 (strict), `highlight.js` (`highlight.js/lib/core`), `marked.js`, `DOMPurify`, CSS Custom Properties, Jest 30, Webpack 5.

**Spec:** `docs/superpowers/specs/2026-12-16-approach-code-syntax-highlighting-design.md`

## Global Constraints

- MV3 offline-first: no external CDN stylesheets or runtime network requests.
- `highlight.js/lib/core` only: register curated languages (`python`, `javascript`, `typescript`, `java`, `cpp`, `c`, `go`, `rust`, `sql`, `bash`, `json`); do not bundle all 190+ languages.
- Highlighting must run before `DOMPurify.sanitize()` in `Markdown.render()` so all rendered HTML remains XSS-sanitized.
- Inline `<code>` (not inside `<pre>`) must remain unhighlighted.
- Token colors must adapt to both dark and light themes via CSS custom properties in `features/common/base.css` and `features/highlighter/style.css`.

## Review Focus

- Fenced code block with an unknown/unsupported language tag (e.g., ```` ```brainfuck ````) must fall back gracefully without throwing and still render escaped code.
- Fenced code block containing HTML/XSS characters (e.g., `<script>alert(1)</script>` or `<T extends Comparable<T>>` in Java/C++) must decode entities for highlighting and never execute or lose angle-bracketed generics.
- Fenced code block with no language tag (```` ``` ````) must auto-highlight using the registered language subset.
- Inline code (e.g., `` `const x = 1` ``) must not be wrapped in `.hljs` token spans.
- Empty or whitespace-only fenced code block (```` ```\n``` ````) must not throw and must render cleanly.

---

### Task 1: Code Highlighter Module (`highlight.js/lib/core`)

**Files:**
- Modify: `package.json` (add `highlight.js` dependency)
- Create: `features/common/codeHighlighter.ts`
- Test: `tests/unit/features/common/codeHighlighter.test.ts`

**Interfaces:**
- Consumes: `highlight.js/lib/core` + 11 language modules (`python`, `javascript`, `typescript`, `java`, `cpp`, `c`, `go`, `rust`, `sql`, `bash`, `json`).
- Produces: `export function highlightCodeBlocks(html: string): string` and `export const SUPPORTED_CODE_LANGUAGES: readonly string[]`.

- [ ] **Step 1: Install `highlight.js`**

Run: `npm install highlight.js`
Expected: `highlight.js` added to `package.json` `dependencies` and `package-lock.json` updated.

- [ ] **Step 2: Write the failing unit tests**

Create `tests/unit/features/common/codeHighlighter.test.ts`:

```ts
import { describe, it, expect } from '@jest/globals';
import { highlightCodeBlocks, SUPPORTED_CODE_LANGUAGES } from '../../../../features/common/codeHighlighter';

describe('highlightCodeBlocks', () => {
  it('registers the expected coding-interview languages', () => {
    expect(SUPPORTED_CODE_LANGUAGES).toEqual(
      expect.arrayContaining(['python', 'javascript', 'typescript', 'java', 'cpp', 'c', 'go', 'rust', 'sql', 'bash', 'json'])
    );
  });

  it('highlights language-tagged fenced code blocks with hljs spans', () => {
    const html = '<pre><code class="language-python">def solve(nums):\n    # two sum\n    return "ok"</code></pre>';
    const result = highlightCodeBlocks(html);

    expect(result).toContain('class="hljs language-python"');
    expect(result).toContain('hljs-keyword');
    expect(result).toContain('hljs-comment');
    expect(result).toContain('hljs-string');
  });

  it('decodes HTML entities before highlighting and preserves generics safely', () => {
    const html = '<pre><code class="language-java">List&lt;String&gt; res = new ArrayList&lt;&gt;();\n// &amp; check</code></pre>';
    const result = highlightCodeBlocks(html);

    expect(result).toContain('hljs-comment');
    expect(result).not.toContain('&amp;lt;');
    expect(result).toContain('&lt;');
  });

  it('auto-highlights untagged code blocks using registered languages', () => {
    const html = '<pre><code>function add(a, b) {\n  return a + b;\n}</code></pre>';
    const result = highlightCodeBlocks(html);

    expect(result).toContain('class="hljs"');
    expect(result).toContain('hljs-keyword');
  });

  it('falls back gracefully for unsupported language tags and empty blocks', () => {
    const unknown = '<pre><code class="language-unknownlang">foo &lt;bar&gt;</code></pre>';
    const empty = '<pre><code>   \n</code></pre>';

    const unknownRes = highlightCodeBlocks(unknown);
    expect(unknownRes).toContain('foo &lt;bar&gt;');
    expect(() => highlightCodeBlocks(empty)).not.toThrow();
  });

  it('does not modify inline code elements outside pre tags', () => {
    const html = '<p>Use <code>const x = 1</code> here.</p>';
    expect(highlightCodeBlocks(html)).toBe(html);
  });
});
```

- [ ] **Step 3: Run tests to verify they fail**

Run: `npx jest tests/unit/features/common/codeHighlighter.test.ts`
Expected: FAIL with "Cannot find module '../../../../features/common/codeHighlighter'".

- [ ] **Step 4: Implement `features/common/codeHighlighter.ts`**

Register the 11 languages (`python`, `javascript`, `typescript`, `java`, `cpp`, `c`, `go`, `rust`, `sql`, `bash`, `json`) on `hljs` from `highlight.js/lib/core` (plus common aliases `py`, `js`, `ts`, `c++`, `sh` if needed by `hljs.getLanguage`). Implement `highlightCodeBlocks(html: string): string`:
- Early return `html` if `!html || !html.includes('<pre>')`.
- Match `<pre><code(?:\s+class="([^"]*)")?>([\s\S]*?)<\/code><\/pre>` globally.
- Decode `&lt;`, `&gt;`, `&amp;`, `&quot;`, `&#39;` in the matched code body.
- Extract `language-<lang>` from the `class` attribute; if `hljs.getLanguage(lang)` exists, call `hljs.highlight(decoded, { language: lang, ignoreIllegals: true })` and emit `<pre><code class="hljs language-${lang}">${value}</code></pre>`.
- Otherwise, if no language tag is present, call `hljs.highlightAuto(decoded)` and emit `<pre><code class="hljs">${value}</code></pre>`; if an unknown language tag was explicitly provided, fall back to `hljs.highlightAuto(decoded)` or preserve the original `<pre><code>` safely on error.

- [ ] **Step 5: Run unit tests to verify they pass**

Run: `npx jest tests/unit/features/common/codeHighlighter.test.ts`
Expected: All 6 tests PASS.

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json features/common/codeHighlighter.ts tests/unit/features/common/codeHighlighter.test.ts
git commit -m "feat: add highlight.js core codeHighlighter module"
```

---

### Task 2: Integrate Code Highlighting into `Markdown.render()`

**Files:**
- Modify: `features/common/markdown.ts:12-13,182-190`
- Test: `tests/unit/features/common/markdown.test.ts`

**Interfaces:**
- Consumes: `highlightCodeBlocks(html: string): string` from `features/common/codeHighlighter.ts`
- Produces: `Markdown.render(text: string): string` returning sanitized HTML with `.hljs*` spans on fenced code blocks.

- [ ] **Step 1: Write failing integration tests in `tests/unit/features/common/markdown.test.ts`**

Add a `describe('Code block syntax highlighting', ...)` block to `tests/unit/features/common/markdown.test.ts` using `markedLib` on `global.marked`:
1. `renders fenced code blocks with hljs syntax highlighting classes` — input ```` ```python\ndef fib(n):\n    return n\n``` ````, assert output contains `<pre><code class="hljs language-python">` and `hljs-keyword`.
2. `preserves XSS sanitization while keeping hljs classes` — input with ```` ```javascript\nconst s = "<script>alert(1)</script>";\n``` ```` plus `<img src=x onerror=alert(1)>` outside the code block; assert `onerror` and raw `<script>` tags are stripped/escaped while `hljs-keyword` and `hljs-string` are preserved.
3. `does not add hljs spans to inline code` — input ``Use `const x = 1` in JS``, assert output contains `<code>const x = 1</code>` and does not contain `hljs-keyword`.

- [ ] **Step 2: Run the new tests to verify they fail**

Run: `npx jest tests/unit/features/common/markdown.test.ts -t "Code block syntax highlighting"`
Expected: FAIL because `Markdown.render` does not yet call `highlightCodeBlocks`.

- [ ] **Step 3: Wire `highlightCodeBlocks` into `features/common/markdown.ts`**

Import `highlightCodeBlocks` from `./codeHighlighter` in `features/common/markdown.ts` and call `const highlighted = highlightCodeBlocks(withMath);` right before `return sanitizeHtml(highlighted);` in `Markdown.render()`.

- [ ] **Step 4: Run `markdown.test.ts` to verify all tests pass**

Run: `npx jest tests/unit/features/common/markdown.test.ts`
Expected: All existing and new tests PASS.

- [ ] **Step 5: Commit**

```bash
git add features/common/markdown.ts tests/unit/features/common/markdown.test.ts
git commit -m "feat: highlight fenced code blocks in Markdown.render"
```

---

### Task 3: Adaptive Dark/Light Code Theme CSS & Full Verification

**Files:**
- Modify: `features/common/base.css` (add `--code-*` tokens to `:root` and `:root.light-theme`, plus `.fsrs-markdown .hljs*` rules)
- Modify: `features/highlighter/style.css` (add `--w-code-*` tokens to `#algo-tracker-host` dark default and light-mode rules, plus `.fsrs-markdown .hljs*` rules)

**Interfaces:**
- Consumes: `.hljs` and `.hljs-*` classes emitted by `highlightCodeBlocks` inside `.fsrs-markdown pre code`.
- Produces: Adaptive dark/light syntax-highlighted code blocks in both extension pages and content-script overlays.

- [ ] **Step 1: Add `--code-*` theme tokens and `.fsrs-markdown .hljs*` rules to `features/common/base.css`**

Define dark-mode token variables in `:root` (e.g., `--code-bg`, `--code-text`, `--code-keyword`, `--code-string`, `--code-comment`, `--code-number`, `--code-title`, `--code-type`, `--code-built-in`, `--code-literal`, `--code-meta`, `--code-operator`) and high-contrast light-mode overrides in `:root.light-theme`, followed by `.fsrs-markdown .hljs` and `.fsrs-markdown .hljs-*` rules.

- [ ] **Step 2: Add `--w-code-*` theme tokens and `.fsrs-markdown .hljs*` rules to `features/highlighter/style.css`**

Define matching `--w-code-*` variables in `#algo-tracker-host, #algo-fsrs-launcher, #algo-fsrs-container, ...` (dark default) and in the `@media (prefers-color-scheme: light) { #algo-tracker-host:not(.dark-theme) ... }` and `#algo-tracker-host.light-theme` blocks (let's verify the exact light-theme selector in `style.css` before editing), followed by `.fsrs-markdown .hljs` and `.fsrs-markdown .hljs-*` rules.

- [ ] **Step 3: Run full verification suite**

Run:
1. `npx tsc --noEmit`
2. `npm test`
3. `npm run audit:dom`
4. `npm run build:chrome`
Expected: TypeScript compiles cleanly with 0 errors, all Jest unit & integration tests pass, `audit:dom` passes, and Chrome production bundle builds cleanly.

- [ ] **Step 4: Commit**

```bash
git add features/common/base.css features/highlighter/style.css
git commit -m "style: add adaptive dark/light code syntax theme tokens"
```
