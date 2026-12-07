/**
 * @file features/tracker/components/ClozeRenderer.tsx
 * @description Pure Preact component that renders `{{cN::text::hint}}` cloze deletions.
 * Masks target cloze tokens as `[...]` or `[hint]` before reveal and highlights them
 * after reveal, while preserving fenced and inline Markdown code blocks verbatim.
 */

import { h, VNode } from 'preact';
import { useMemo, useState, useEffect } from 'preact/hooks';
import {
    parseClozeText,
    computeClozeTokenDisplay,
    ClozeSegment
} from '../utils/clozeParser';

export interface ClozeRendererProps {
    /** Source text potentially containing `{{cN::text::hint}}` cloze deletions. */
    text: string;
    /** 1-based cloze group index to test (`0` targets all cloze groups). Defaults to `1`. */
    activeIndex?: number;
    /** Whether the answer has been revealed. */
    revealed: boolean;
    /** Optional CSS class name for the outer container. */
    className?: string;
    /** Optional callback when a masked cloze token is clicked or activated via keyboard. */
    onRevealClick?: () => void;
}

/**
 * Renders a code segment without parsing cloze syntax inside it.
 */
function renderCodeSegment(seg: ClozeSegment, key: number): VNode {
    const isFenced = seg.raw.startsWith('```') || seg.raw.startsWith('~~~');
    if (isFenced) {
        return (
            <pre key={key} className="cloze-code-block">
                <code>{seg.raw}</code>
            </pre>
        );
    }
    return (
        <code key={key} className="cloze-code-inline">
            {seg.raw}
        </code>
    );
}

/**
 * Pure Preact component for rendering interactive cloze deletions.
 */
export function ClozeRenderer({
    text,
    activeIndex = 1,
    revealed,
    className = '',
    onRevealClick
}: ClozeRendererProps): VNode {
    const parsed = useMemo(() => parseClozeText(text), [text]);
    const [locallyRevealed, setLocallyRevealed] = useState<Set<number>>(() => new Set());

    useEffect(() => {
        setLocallyRevealed(new Set());
    }, [text, revealed]);

    const toggleLocalToken = (idx: number) => {
        setLocallyRevealed(prev => {
            const next = new Set(prev);
            if (next.has(idx)) next.delete(idx);
            else next.add(idx);
            return next;
        });
    };

    if (!text || parsed.segments.length === 0) {
        return (
            <div
                className={`cloze-renderer cloze-empty ${className}`.trim()}
                data-has-cloze="false"
                data-empty="true"
            />
        );
    }

    return (
        <div
            className={`cloze-renderer ${className}`.trim()}
            data-has-cloze={String(parsed.hasCloze)}
            data-active-index={String(activeIndex)}
            data-revealed={String(revealed)}
        >
            {parsed.segments.map((seg, idx) => {
                if (seg.type === 'text') {
                    return <span key={idx} className="cloze-text">{seg.content}</span>;
                }

                if (seg.type === 'code') {
                    return renderCodeSegment(seg, idx);
                }

                const tokenRevealed = revealed || locallyRevealed.has(idx);
                const display = computeClozeTokenDisplay(seg, activeIndex, tokenRevealed);

                if (display.isMasked) {
                    const handleActivate = onRevealClick ? onRevealClick : () => toggleLocalToken(idx);
                    return (
                        <span
                            key={idx}
                            className="cloze-token cloze-masked cloze-token--interactive"
                            data-cloze-index={seg.clozeIndex}
                            data-cloze-state="masked"
                            role="button"
                            tabIndex={0}
                            title={onRevealClick ? 'Click to reveal' : 'Click to preview'}
                            aria-label={display.hint ? `Cloze hint: ${display.hint}` : 'Hidden cloze deletion'}
                            onClick={handleActivate}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    handleActivate();
                                }
                            }}
                        >
                            {display.displayText}
                        </span>
                    );
                }

                if (display.isHighlighted) {
                    const canToggleBack = !revealed && !onRevealClick;
                    return (
                        <mark
                            key={idx}
                            className={`cloze-token cloze-revealed${canToggleBack ? ' cloze-token--interactive' : ''}`}
                            data-cloze-index={seg.clozeIndex}
                            data-cloze-state="revealed"
                            role={canToggleBack ? 'button' : undefined}
                            tabIndex={canToggleBack ? 0 : undefined}
                            title={canToggleBack ? 'Click to hide' : undefined}
                            aria-label={canToggleBack ? `Cloze revealed: ${display.displayText}. Click to hide` : undefined}
                            onClick={canToggleBack ? () => toggleLocalToken(idx) : undefined}
                            onKeyDown={canToggleBack ? (e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    toggleLocalToken(idx);
                                }
                            } : undefined}
                        >
                            {display.displayText}
                        </mark>
                    );
                }

                return (
                    <span
                        key={idx}
                        className="cloze-token cloze-inactive"
                        data-cloze-index={seg.clozeIndex}
                        data-cloze-state="inactive"
                    >
                        {display.displayText}
                    </span>
                );
            })}
        </div>
    );
}
