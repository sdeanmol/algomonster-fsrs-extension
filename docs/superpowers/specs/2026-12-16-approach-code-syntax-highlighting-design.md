# Approach Markdown Code Syntax Highlighting — Design

## Intent & Why
Saved approach markdown in AlgoRecall currently renders fenced code blocks as monochrome text inside `<pre><code>`. Adding syntax highlighting (colored keywords, strings, comments, numbers, functions, types) that adapts to the extension's dark and light themes makes saved solutions and code snippets much easier to scan during review and editing.

## Goals & Non-Goals
- **Goals:**
  - Syntax-highlight fenced code blocks (`<pre><code>`) rendered through `Markdown.render()` across the Tracker widget (recall view & author/edit preview), fullscreen Editor preview, and Interleaved Queue.
  - Support common coding-interview languages (`python`, `javascript`, `typescript`, `java`, `cpp`, `c`, `go`, `rust`, `sql`, `bash`, `json`) plus auto-detection over that subset when a language tag is omitted.
  - Adapt token colors automatically to the extension's dark and light themes using CSS custom properties.
  - Preserve XSS safety by running `DOMPurify.sanitize()` after highlighting.
- **Non-Goals:**
  - No external CDN stylesheets or runtime network requests (MV3 offline-first).
  - No line numbers, copy buttons, or inline-code (`\`foo\``) token highlighting.
  - No bundling of all 190+ `highlight.js` languages.

## Approach Chosen
**Option 1: `highlight.js` (`highlight.js/lib/core`) with curated languages + CSS variables.**
- **Rejected alternative:** A zero-dependency custom regex tokenizer (Option 2) was rejected because it is fragile on multi-line strings, template literals, and language-specific comment/escape rules, and lacks `highlightAuto` for untagged code blocks.

## Design
1. **Highlighter Module (`features/common/codeHighlighter.ts`):**
   - Imports `hljs` from `highlight.js/lib/core` and registers curated interview languages (`python`, `javascript`, `typescript`, `java`, `cpp`, `c`, `go`, `rust`, `sql`, `bash`, `json`).
   - Exposes `highlightCodeBlocks(html: string): string` which locates `<pre><code ...>...</code></pre>` blocks, decodes HTML entities, runs `hljs.highlight(code, { language })` when a supported `language-*` class is present (or `hljs.highlightAuto(code)` otherwise), and preserves the `hljs` class on `<code>`.
2. **Markdown Pipeline (`features/common/markdown.ts`):**
   - Calls `highlightCodeBlocks(withMath)` in `Markdown.render()` before `sanitizeHtml(...)` so `DOMPurify` continues to sanitize all output while preserving `.hljs*` classes.
3. **Adaptive Dark/Light Theme Tokens:**
   - **Extension pages** (`features/common/base.css` `:root` dark default & `:root.light-theme`): define `--code-bg`, `--code-keyword`, `--code-string`, `--code-comment`, `--code-number`, `--code-title`, `--code-type`, `--code-built-in`, `--code-literal`, `--code-meta`, `--code-operator` and `.fsrs-markdown .hljs-*` rules.
   - **Content script widget** (`features/highlighter/style.css` `#algo-tracker-host` dark default & light-mode media/class selectors): define matching `--w-code-*` variables and `.fsrs-markdown .hljs-*` rules so the in-page Tracker matches its active dark/light theme.
4. **Verification:**
   - Unit tests for `codeHighlighter` and `Markdown.render()` verifying language-tagged blocks, untagged auto-highlighted blocks, XSS sanitization preservation, and fallback safety.
   - Full `npm test`, `npm run build:chrome`, and `npm run audit:dom`.
