/**
 * @file features/tracker/utils/clozeParser.ts
 * @description Pure utility functions for parsing `{{cN::text::hint}}` cloze deletions
 * (skipping fenced and inline Markdown code blocks), computing masked/revealed tokens,
 * and performing normalized diff scoring for Type-the-Answer cards.
 */

/**
 * Supported spaced repetition card types (MF-09).
 */
export type CardType = 'basic' | 'cloze';

/**
 * A parsed segment of a cloze-formatted text string.
 */
export interface ClozeSegment {
    /** Segment kind: plain text, code (fenced or inline), or a cloze deletion token. */
    type: 'text' | 'code' | 'cloze';
    /** Display/raw content (for `cloze`, this equals `answer`). */
    content: string;
    /** Exact original substring from the input. */
    raw: string;
    /** 1-based cloze group index (e.g., `1` for `{{c1::...}}`). */
    clozeIndex?: number;
    /** Expected answer text inside the cloze token. */
    answer?: string;
    /** Optional hint text inside the cloze token. */
    hint?: string;
}

/**
 * Result of parsing a text string for cloze deletions.
 */
export interface ParsedClozeResult {
    /** Ordered list of text, code, and cloze segments. */
    segments: ClozeSegment[];
    /** Sorted unique 1-based cloze indices found in the text. */
    indices: number[];
    /** True if at least one valid cloze deletion token was found. */
    hasCloze: boolean;
}

/**
 * Computed display state for a single cloze segment.
 */
export interface ClozeTokenDisplay {
    /** Whether this token belongs to the active cloze index being tested. */
    isTarget: boolean;
    /** Whether the token should currently be masked (pre-reveal target). */
    isMasked: boolean;
    /** Whether the token should be visually highlighted (post-reveal target). */
    isHighlighted: boolean;
    /** Text to render for this token (`[...]` / `[hint]` when masked, `answer` otherwise). */
    displayText: string;
    /** Optional hint associated with the token. */
    hint?: string;
}

/**
 * Pushes a segment into the list, coalescing adjacent `'text'` segments.
 */
function pushSegment(segments: ClozeSegment[], seg: ClozeSegment): void {
    if (seg.raw.length === 0) return;
    const prev = segments[segments.length - 1];
    if (seg.type === 'text' && prev && prev.type === 'text') {
        prev.content += seg.content;
        prev.raw += seg.raw;
        return;
    }
    segments.push(seg);
}

/**
 * Attempts to match a fenced code block (``` or ~~~) starting at `pos`.
 * Returns the end index (exclusive) if matched, or -1 otherwise.
 */
function matchFencedCodeBlock(input: string, pos: number): number {
    // Fenced blocks start at beginning of string or after a newline (allowing up to 3 spaces).
    const lineStart = input.lastIndexOf('\n', pos - 1) + 1;
    const prefix = input.slice(lineStart, pos);
    if (!/^[ ]{0,3}$/.test(prefix)) return -1;

    const ch = input[pos];
    if (ch !== '`' && ch !== '~') return -1;

    let fenceLen = 0;
    while (pos + fenceLen < input.length && input[pos + fenceLen] === ch) {
        fenceLen++;
    }
    if (fenceLen < 3) return -1;

    // Backtick info strings cannot contain backticks.
    const firstNewline = input.indexOf('\n', pos + fenceLen);
    if (firstNewline === -1) {
        return input.length;
    }
    if (ch === '`' && input.slice(pos + fenceLen, firstNewline).includes('`')) {
        return -1;
    }

    let searchFrom = firstNewline + 1;
    while (searchFrom < input.length) {
        const nextNl = input.indexOf('\n', searchFrom);
        const lineEnd = nextNl === -1 ? input.length : nextNl;
        const line = input.slice(searchFrom, lineEnd);
        const trimmed = line.replace(/^[ ]{0,3}/, '');
        let closeLen = 0;
        while (closeLen < trimmed.length && trimmed[closeLen] === ch) {
            closeLen++;
        }
        if (closeLen >= fenceLen && /^[ \t\r]*$/.test(trimmed.slice(closeLen))) {
            return nextNl === -1 ? input.length : nextNl + 1;
        }
        if (nextNl === -1) break;
        searchFrom = nextNl + 1;
    }

    return input.length;
}

/**
 * Attempts to match an inline code span (e.g., `code` or ``code``) starting at `pos`.
 * Returns the end index (exclusive) if matched, or -1 otherwise.
 */
function matchInlineCodeSpan(input: string, pos: number): number {
    if (input[pos] !== '`') return -1;
    let tickCount = 0;
    while (pos + tickCount < input.length && input[pos + tickCount] === '`') {
        tickCount++;
    }
    let i = pos + tickCount;
    while (i < input.length) {
        if (input[i] === '`') {
            let closeCount = 0;
            while (i + closeCount < input.length && input[i + closeCount] === '`') {
                closeCount++;
            }
            if (closeCount === tickCount) {
                return i + closeCount;
            }
            i += closeCount;
        } else {
            i++;
        }
    }
    return -1;
}

/**
 * Attempts to parse a `{{cN::text::hint}}` cloze token starting at `pos`.
 * Returns the end index and parsed segment if valid, or null if malformed/unclosed.
 */
function matchClozeToken(input: string, pos: number): { end: number; segment: ClozeSegment } | null {
    if (!input.startsWith('{{c', pos)) return null;

    let i = pos + 3;
    let digits = '';
    while (i < input.length && input[i] >= '0' && input[i] <= '9') {
        digits += input[i];
        i++;
    }
    if (digits.length === 0 || !input.startsWith('::', i)) {
        return null;
    }

    const clozeIndex = parseInt(digits, 10);
    if (!Number.isFinite(clozeIndex) || clozeIndex < 1) {
        return null;
    }

    const bodyStart = i + 2;
    const closeIdx = input.indexOf('}}', bodyStart);
    if (closeIdx === -1) {
        return null;
    }

    const body = input.slice(bodyStart, closeIdx);
    // Reject nested unclosed `{{c` inside the body to avoid swallowing malformed tokens.
    if (body.includes('{{c')) {
        return null;
    }

    const sepIdx = body.indexOf('::');
    const answer = sepIdx === -1 ? body : body.slice(0, sepIdx);
    const rawHint = sepIdx === -1 ? undefined : body.slice(sepIdx + 2);

    if (answer.length === 0) {
        return null;
    }

    const raw = input.slice(pos, closeIdx + 2);
    return {
        end: closeIdx + 2,
        segment: {
            type: 'cloze',
            content: answer,
            raw,
            clozeIndex,
            answer,
            hint: rawHint && rawHint.length > 0 ? rawHint : undefined
        }
    };
}

/**
 * Parses text containing `{{cN::text::hint}}` cloze deletions while skipping
 * fenced code blocks and inline code spans.
 */
export function parseClozeText(input: string): ParsedClozeResult {
    if (typeof input !== 'string' || input.length === 0) {
        return { segments: [], indices: [], hasCloze: false };
    }

    const segments: ClozeSegment[] = [];
    const indexSet = new Set<number>();
    let i = 0;

    while (i < input.length) {
        const ch = input[i];

        // 1. Fenced code block
        if (ch === '`' || ch === '~') {
            const fenceEnd = matchFencedCodeBlock(input, i);
            if (fenceEnd !== -1) {
                const raw = input.slice(i, fenceEnd);
                pushSegment(segments, { type: 'code', content: raw, raw });
                i = fenceEnd;
                continue;
            }
        }

        // 2. Inline code span
        if (ch === '`') {
            const inlineEnd = matchInlineCodeSpan(input, i);
            if (inlineEnd !== -1) {
                const raw = input.slice(i, inlineEnd);
                pushSegment(segments, { type: 'code', content: raw, raw });
                i = inlineEnd;
                continue;
            }
        }

        // 3. Cloze deletion token
        if (ch === '{' && input.startsWith('{{c', i)) {
            const matched = matchClozeToken(input, i);
            if (matched) {
                pushSegment(segments, matched.segment);
                if (typeof matched.segment.clozeIndex === 'number') {
                    indexSet.add(matched.segment.clozeIndex);
                }
                i = matched.end;
                continue;
            }
        }

        // 4. Advance plain text until next potential code/cloze marker
        let next = i + 1;
        while (next < input.length) {
            const nc = input[next];
            if (nc === '`' || nc === '~' || (nc === '{' && input.startsWith('{{c', next))) {
                break;
            }
            next++;
        }
        const raw = input.slice(i, next);
        pushSegment(segments, { type: 'text', content: raw, raw });
        i = next;
    }

    const indices = Array.from(indexSet).sort((a, b) => a - b);
    return {
        segments,
        indices,
        hasCloze: indices.length > 0
    };
}

/**
 * Extracts sorted unique 1-based cloze indices present in `input`.
 */
export function getClozeIndices(input: string): number[] {
    return parseClozeText(input).indices;
}

/**
 * Computes how a cloze segment should be displayed given the active cloze index
 * and whether the card answer has been revealed.
 *
 * @param segment - Parsed cloze segment.
 * @param activeIndex - 1-based active cloze index (pass `0` to target all cloze groups).
 * @param isRevealed - Whether the answer has been revealed.
 */
export function computeClozeTokenDisplay(
    segment: ClozeSegment,
    activeIndex: number = 1,
    isRevealed: boolean = false
): ClozeTokenDisplay {
    const answer = segment.answer ?? segment.content;
    const isTarget = activeIndex === 0 || segment.clozeIndex === activeIndex;

    if (!isTarget) {
        return {
            isTarget: false,
            isMasked: false,
            isHighlighted: false,
            displayText: answer,
            hint: segment.hint
        };
    }

    if (!isRevealed) {
        return {
            isTarget: true,
            isMasked: true,
            isHighlighted: false,
            displayText: segment.hint ? `[${segment.hint}]` : '[...]',
            hint: segment.hint
        };
    }

    return {
        isTarget: true,
        isMasked: false,
        isHighlighted: true,
        displayText: answer,
        hint: segment.hint
    };
}
