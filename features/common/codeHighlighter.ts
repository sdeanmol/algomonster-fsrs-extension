/**
 * @file Offline Code Block Syntax Highlighter
 * @module features/common/codeHighlighter
 * @context Shared across Content Scripts and Dashboard Pages via Markdown.render()
 * @description Highlights fenced <pre><code> blocks using highlight.js/lib/core with a curated
 * subset of coding-interview languages so code blocks adapt to dark/light CSS themes offline.
 */

import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import go from 'highlight.js/lib/languages/go';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import python from 'highlight.js/lib/languages/python';
import rust from 'highlight.js/lib/languages/rust';
import sql from 'highlight.js/lib/languages/sql';
import typescript from 'highlight.js/lib/languages/typescript';
import { Logger } from '@common/logger';

/**
 * Curated coding-interview languages registered on highlight.js/lib/core.
 */
export const SUPPORTED_CODE_LANGUAGES: readonly string[] = [
    'python',
    'javascript',
    'typescript',
    'java',
    'cpp',
    'c',
    'go',
    'rust',
    'sql',
    'bash',
    'json'
];

hljs.registerLanguage('python', python);
hljs.registerLanguage('javascript', javascript);
hljs.registerLanguage('typescript', typescript);
hljs.registerLanguage('java', java);
hljs.registerLanguage('cpp', cpp);
hljs.registerLanguage('c', c);
hljs.registerLanguage('go', go);
hljs.registerLanguage('rust', rust);
hljs.registerLanguage('sql', sql);
hljs.registerLanguage('bash', bash);
hljs.registerLanguage('json', json);

const PRE_CODE_REGEX = /<pre><code(?:\s+class="([^"]*)")?>([\s\S]*?)<\/code><\/pre>/g;

/**
 * Decodes common HTML entities emitted by marked.js inside <pre><code> blocks
 * so highlight.js tokenizes the raw source text accurately.
 */
function decodeHtmlEntities(encoded: string): string {
    return encoded
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&#x27;/g, "'")
        .replace(/&amp;/g, '&');
}

/**
 * Extracts a `language-<name>` token from a `<code>` element's class attribute.
 */
function extractLanguage(className: string | undefined): string | null {
    if (!className) return null;
    const match = className.match(/(?:^|\s)language-([a-zA-Z0-9_+-]+)/);
    return match ? match[1].toLowerCase() : null;
}

/**
 * Applies highlight.js syntax highlighting to fenced `<pre><code>` blocks in rendered HTML.
 * Inline `<code>` elements outside `<pre>` are left untouched.
 *
 * @param html - HTML string produced by marked.js.
 * @returns HTML string with `.hljs` classes and token `<span>`s inside `<pre><code>`.
 */
export function highlightCodeBlocks(html: string): string {
    if (!html || !html.includes('<pre>')) {
        return html;
    }

    return html.replace(PRE_CODE_REGEX, (fullMatch, className: string | undefined, rawCode: string) => {
        try {
            const decoded = decodeHtmlEntities(rawCode);
            if (!decoded.trim()) {
                return fullMatch;
            }

            const lang = extractLanguage(className);
            if (lang && hljs.getLanguage(lang)) {
                const result = hljs.highlight(decoded, { language: lang, ignoreIllegals: true });
                return `<pre><code class="hljs language-${lang}">${result.value}</code></pre>`;
            }

            const autoResult = hljs.highlightAuto(decoded);
            const detectedClass = lang ? `hljs language-${lang}` : 'hljs';
            return `<pre><code class="${detectedClass}">${autoResult.value}</code></pre>`;
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('CodeHighlighter', `Failed to highlight code block: ${errorMessage}`, { err });
            return fullMatch;
        }
    });
}
