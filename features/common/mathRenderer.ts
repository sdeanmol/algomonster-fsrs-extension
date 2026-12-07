/**
 * @file Offline KaTeX Math Rendering Utility
 * @module features/common/mathRenderer
 * @context Shared across Content Scripts and Dashboard Pages via Markdown.render()
 * @description Extracts inline ($...$) and display ($$...$$) LaTeX math expressions
 * from Markdown while preserving code blocks, inline code spans, and escaped dollar signs (\$).
 * Renders math offline via KaTeX in MathML mode (MV3 CSP compliant: zero external fonts,
 * zero inline style attributes, zero network requests).
 */

import katex from 'katex';
import { Logger } from '@common/logger';

/**
 * Represents a single extracted LaTeX math expression and its placeholder token.
 */
export interface MathToken {
    placeholder: string;
    expr: string;
    displayMode: boolean;
}

/**
 * Result of scanning a Markdown string for LaTeX math expressions.
 */
export interface MathExtractionResult {
    text: string;
    tokens: MathToken[];
}

/**
 * Escapes HTML special characters for safe plain-text fallback rendering.
 */
function escapeHtml(raw: string): string {
    return raw
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

/**
 * Renders a single LaTeX expression to MathML HTML via KaTeX.
 * Falls back to an escaped error span if KaTeX throws unexpectedly.
 * @param expr - Raw LaTeX expression without surrounding delimiters.
 * @param displayMode - True for block display math (`$$...$$`), false for inline (`$...$`).
 */
export function renderMathExpression(expr: string, displayMode: boolean): string {
    try {
        const rendered = katex.renderToString(expr, {
            displayMode,
            output: 'mathml',
            throwOnError: false,
            strict: false,
            trust: false
        });
        return displayMode ? `<span class="katex-display">${rendered}</span>` : rendered;
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : String(err);
        Logger.error('MathRenderer', `KaTeX rendering failed: ${errorMessage}`, { err });
        return `<span class="katex-error">${escapeHtml(expr)}</span>`;
    }
}

/**
 * Finds the end index (exclusive) of a fenced code block starting at `startIdx`.
 */
function findFencedCodeBlockEnd(text: string, startIdx: number, fenceChar: string, fenceLen: number): number {
    const len = text.length;
    const firstNewline = text.indexOf('\n', startIdx);
    if (firstNewline === -1) {
        return len;
    }

    let lineStart = firstNewline + 1;
    const closeRegex = new RegExp(`^ {0,3}${fenceChar}{${fenceLen},}[ \\t]*\\r?$`);

    while (lineStart < len) {
        const nextNewline = text.indexOf('\n', lineStart);
        const lineEnd = nextNewline === -1 ? len : nextNewline;
        const line = text.slice(lineStart, lineEnd);

        if (closeRegex.test(line)) {
            return nextNewline === -1 ? len : nextNewline + 1;
        }

        if (nextNewline === -1) {
            return len;
        }
        lineStart = nextNewline + 1;
    }

    return len;
}

/**
 * Scans Markdown text in a single linear pass, replacing `$...$` and `$$...$$`
 * expressions with alphanumeric placeholders while leaving fenced code blocks,
 * inline code spans, and escaped `\$` untouched.
 * @param text - Raw Markdown input.
 * @returns Text with placeholders and the extracted math tokens.
 */
export function extractMathPlaceholders(text: string): MathExtractionResult {
    if (!text || text.indexOf('$') === -1) {
        return { text, tokens: [] };
    }

    const tokens: MathToken[] = [];
    const parts: string[] = [];
    const len = text.length;
    let i = 0;

    while (i < len) {
        // 1. Fenced code block at start of line (``` or ~~~)
        if (i === 0 || text[i - 1] === '\n') {
            const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(text.slice(i));
            if (fenceMatch) {
                const fence = fenceMatch[1];
                const blockEnd = findFencedCodeBlockEnd(text, i, fence[0], fence.length);
                parts.push(text.slice(i, blockEnd));
                i = blockEnd;
                continue;
            }
        }

        const ch = text[i];

        // 2. Inline code span (`...`, ``...``, etc.)
        if (ch === '`') {
            let tickLen = 1;
            while (i + tickLen < len && text[i + tickLen] === '`') {
                tickLen++;
            }

            let searchIdx = i + tickLen;
            let closeIdx = -1;
            while (searchIdx < len) {
                const candidate = text.indexOf('`'.repeat(tickLen), searchIdx);
                if (candidate === -1) break;

                // Ensure exact backtick count (not part of a longer run)
                const beforeOk = candidate === 0 || text[candidate - 1] !== '`';
                const afterIdx = candidate + tickLen;
                const afterOk = afterIdx >= len || text[afterIdx] !== '`';
                if (beforeOk && afterOk) {
                    closeIdx = candidate;
                    break;
                }
                searchIdx = candidate + 1;
            }

            if (closeIdx !== -1) {
                parts.push(text.slice(i, closeIdx + tickLen));
                i = closeIdx + tickLen;
            } else {
                parts.push(text.slice(i, i + tickLen));
                i += tickLen;
            }
            continue;
        }

        // 3. Backslash escape (e.g. \$5 or \\$x$)
        if (ch === '\\') {
            if (i + 1 < len) {
                parts.push(text[i] + text[i + 1]);
                i += 2;
            } else {
                parts.push(ch);
                i += 1;
            }
            continue;
        }

        // 4. Display math ($$...$$)
        if (ch === '$' && i + 1 < len && text[i + 1] === '$') {
            let j = i + 2;
            let foundClose = -1;
            while (j < len - 1) {
                if (text[j] === '\\') {
                    j += 2;
                    continue;
                }
                if (text[j] === '$' && text[j + 1] === '$') {
                    foundClose = j;
                    break;
                }
                j++;
            }

            if (foundClose !== -1) {
                const rawExpr = text.slice(i + 2, foundClose);
                if (rawExpr.trim().length > 0) {
                    const placeholder = `ALGORECALLMATHBLOCK${tokens.length}END`;
                    tokens.push({ placeholder, expr: rawExpr.trim(), displayMode: true });
                    parts.push(placeholder);
                    i = foundClose + 2;
                    continue;
                }
                parts.push('$$$$');
                i = foundClose + 2;
                continue;
            }

            parts.push('$$');
            i += 2;
            continue;
        }

        // 5. Inline math ($...$)
        if (ch === '$') {
            const nextCh = i + 1 < len ? text[i + 1] : '';
            if (nextCh && nextCh !== ' ' && nextCh !== '\t' && nextCh !== '\n' && nextCh !== '\r') {
                let j = i + 1;
                let foundClose = -1;
                while (j < len && text[j] !== '\n' && text[j] !== '\r') {
                    if (text[j] === '\\') {
                        j += 2;
                        continue;
                    }
                    if (text[j] === '$') {
                        const prevCh = text[j - 1];
                        const afterCh = j + 1 < len ? text[j + 1] : '';
                        const validClosing = prevCh !== ' ' && prevCh !== '\t' && !/[0-9]/.test(afterCh);
                        if (validClosing) {
                            foundClose = j;
                        }
                        break;
                    }
                    j++;
                }

                if (foundClose !== -1) {
                    const expr = text.slice(i + 1, foundClose);
                    if (expr.length > 0) {
                        const placeholder = `ALGORECALLMATHINLINE${tokens.length}END`;
                        tokens.push({ placeholder, expr, displayMode: false });
                        parts.push(placeholder);
                        i = foundClose + 1;
                        continue;
                    }
                }
            }

            parts.push('$');
            i += 1;
            continue;
        }

        parts.push(ch);
        i += 1;
    }

    return {
        text: parts.join(''),
        tokens
    };
}

/**
 * Replaces math placeholders in rendered HTML with KaTeX MathML output.
 * @param html - HTML string produced by marked.js or fallback escaping.
 * @param tokens - Extracted math tokens to render and substitute.
 */
export function restoreMathPlaceholders(html: string, tokens: MathToken[]): string {
    if (!tokens.length) {
        return html;
    }

    let result = html;
    for (const token of tokens) {
        const renderedMath = renderMathExpression(token.expr, token.displayMode);
        result = result.split(token.placeholder).join(renderedMath);
    }
    return result;
}
