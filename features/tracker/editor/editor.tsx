/**
 * @file features/tracker/editor/editor.tsx
 * @description Manages the markdown notes and problem approach editor panel.
 * Provides real-time Markdown rendering previews, automatic background debounced saving,
 * and synchronizes changes to existing card records or standalone URL draft notes.
 * Migrated to pure declarative Preact functional components with TypeScript.
 * 
 * Context: Standalone editor tab (`editor.html`) within the Chrome extension.
 * 
 * Key Exports:
 * - `DraftEntry`: Interface defining the shape of unassociated problem approach drafts.
 * - `BookmarkEntry`: Minimal interface representing a bookmarked problem entry.
 * - `EditorHeader`: Preact component for the editor header and status indicator.
 * - `ComplexityInputs`: Preact component for Big-O complexity input fields.
 * - `MarkdownViewer`: Preact component for rendered Markdown solution notes.
 * - `MarkdownPreview`: Backwards-compatible alias for MarkdownViewer.
 * - `EditorFooter`: Preact component for save and save-and-close action buttons.
 * - `EditorToast`: Preact component for transient status toast messages.
 * - `EditorWorkspace`: Preact container component uniting editor UI sections.
 * - `EditorApp`: Root Preact component governing the full Problem Note Editor interface.
 * - `EditorManager`: Controller class with zero DOM manipulation.
 */

import { h, Fragment, render, VNode, RefObject, options } from 'preact';
import { useState, useEffect, useCallback, useRef } from 'preact/hooks';
import { flushSync } from 'preact/compat';

declare const jest: any;

const origRaf = options.requestAnimationFrame;
options.requestAnimationFrame = (cb: () => void) => {
    if (typeof jest !== 'undefined') {
        cb();
    } else if (origRaf) {
        origRaf(cb);
    } else if (typeof requestAnimationFrame !== 'undefined') {
        requestAnimationFrame(cb);
    } else {
        setTimeout(cb, 0);
    }
};

function safeFlushSync(fn: () => void): void {
    try {
        flushSync(fn);
    } catch (err) {
        fn();
    }
}
import { Markdown } from '@common/markdown';
import { Logger } from '@common/logger';
import { UIUtils } from '@common/utils/uiUtils';
import { cleanUrl, getDraftKey, hasMeaningfulDraftContent, updateApproachDrafts } from '@common/utils/cardUtils';
import { Card, StorageData } from '../../../types/domain';
import { ErrorBoundary } from '@common/ui/components/ErrorBoundary';
import { CardType } from '../utils/clozeParser';
import { ClozeRenderer } from '../components/ClozeRenderer';
import { ImageOcclusionEditor } from '../components/ImageOcclusionEditor';
import { ImageOcclusionData, sanitizeImageOcclusionData } from '../utils/imageOcclusion';

type CardWithExtendedFields = Card & {
    cardType?: CardType;
    clozeIndex?: number;
    imageOcclusions?: ImageOcclusionData;
};

/**
 * Shape of an uncommitted approach draft stored for a problem URL without an existing card.
 */
export interface DraftEntry {
    /** Markdown text describing the algorithmic approach or solution notes. */
    approach?: string;
    /** Big-O time complexity notation (e.g., 'O(N log N)'). */
    timeComplexity?: string;
    /** Big-O space complexity notation (e.g., 'O(1)'). */
    spaceComplexity?: string;
    /** Problem signal or constraint that triggers pattern recognition. */
    triggerCue?: string;
    /** Core algorithmic pattern or invariant mental model. */
    mentalModel?: string;
    /** Concise plain-English summary of the core insight without code syntax. */
    plainSummary?: string;
    /** Linked confusable counterpart card IDs. */
    confusableCardIds?: string[];
    /** Spaced repetition card format (`basic | cloze`). */
    cardType?: CardType;
    /** Active cloze index for cloze cards. */
    clozeIndex?: number;
    /** Card-embedded diagram image occlusion masks. */
    imageOcclusions?: ImageOcclusionData;
    /** Catch-all for forward compatibility with future metadata. */
    [key: string]: unknown;
}

export const SOLVE_IT_TEMPLATE = [
    '## Problem Signal',
    '',
    '## Constraints & Edge Cases',
    '',
    '## Decomposition / Invariant',
    '',
    '## Complexity & Tradeoffs',
    ''
].join('\n');

export const THINKING_PROMPTS: ReadonlyArray<{ id: string; title: string; prompt: string }> = [
    {
        id: 'inversion',
        title: 'Inversion',
        prompt: 'What input or constraint would guarantee a naive brute-force solution fails or TLEs?'
    },
    {
        id: 'first-principles',
        title: 'First Principles',
        prompt: 'What is the irreducible core invariant or data relationship in this problem?'
    },
    {
        id: 'boundary-case',
        title: 'Boundary / Base Case',
        prompt: 'What happens on empty input, size 1, duplicates, negative values, or extreme bounds?'
    },
    {
        id: 'time-space-tradeoff',
        title: 'Time-Space Tradeoff',
        prompt: 'What extra state or data structure (hash map, heap, monotonic stack, DP) eliminates repeated work?'
    }
];

/**
 * Minimal representation of a bookmarked problem entry for title resolution.
 */
export interface BookmarkEntry {
    /** Target URL of the bookmarked problem. */
    url: string;
    /** Optional friendly title of the bookmarked page. */
    title?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// PREACT UI COMPONENTS
// ─────────────────────────────────────────────────────────────────────────────

export interface EditorHeaderProps {
    title: string;
    url: string;
    saveStatus: string;
    isPreviewMode: boolean;
    isCardExisting?: boolean;
    isDraftIndicatorVisible?: boolean;
    onTogglePreview: () => void;
    onClose: () => void;
}

/**
 * Preact component for the top navigation header, problem title, preview toggle, and save status indicator.
 */
export function EditorHeader({
    title,
    url,
    saveStatus,
    isPreviewMode,
    isDraftIndicatorVisible,
    onTogglePreview,
    onClose
}: EditorHeaderProps): VNode {
    return (
        <div className="editor-header">
            <div className="header-left">
                <button
                    type="button"
                    className="back-arrow"
                    id="header-back-btn"
                    title="Close and return"
                    onClick={onClose}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onClose();
                        }
                    }}
                >
                    <svg
                        className="svg-icon"
                        viewBox="0 0 24 24"
                        style={{ marginRight: '4px', width: '12px', height: '12px' }}
                        aria-hidden="true"
                    >
                        <line x1="19" y1="12" x2="5" y2="12" />
                        <polyline points="12 19 5 12 12 5" />
                    </svg>
                    Close
                </button>
                <div className="title-info">
                    <div className="algorecall-brand-badge brand-badge-sm">
                        <svg className="svg-icon logo-icon algorecall-brand-icon" viewBox="0 0 24 24" aria-hidden="true">
                            <path d="M9.5 2A2.5 2.5 0 0 1 12 4.5v15a2.5 2.5 0 0 1-2.5 2.5C6 22 4 19.5 4 17c0-1.5 1-2.5 1-3.5 0-1-1-2-1-3.5 0-2.5 2-5 5.5-6z" />
                            <path d="M14.5 2A2.5 2.5 0 0 0 12 4.5v15a2.5 2.5 0 0 0 2.5 2.5C18 22 20 19.5 20 17c0-1.5-1-2.5-1-3.5 0-1 1-2 1-3.5 0-2.5-2-5-5.5-6z" />
                            <path d="M12 8h2M12 12h3M12 16h2M10 8h2M9 12h3M10 16h2" />
                        </svg>
                        <span className="algorecall-brand-name">AlgoRecall</span>
                    </div>
                    <h2 id="problem-title">{title || 'Loading problem details...'}</h2>
                    <span id="problem-url" className="url-subtext">{url || 'Loading URL...'}</span>
                </div>
            </div>
            <div className="header-right">
                <button
                    id="preview-toggle-btn"
                    className="btn btn-secondary btn-sm"
                    title="Toggle Markdown Preview"
                    aria-label="Toggle Markdown Preview"
                    onClick={onTogglePreview}
                >
                    {isPreviewMode ? (
                        <Fragment>
                            <svg className="svg-icon" viewBox="0 0 24 24" style={{ width: '13px', height: '13px', stroke: 'currentColor' }} aria-hidden="true">
                                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                                <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                            </svg> Edit
                        </Fragment>
                    ) : (
                        <Fragment>
                            <svg className="svg-icon" viewBox="0 0 24 24" style={{ width: '13px', height: '13px', stroke: 'currentColor' }} aria-hidden="true">
                                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                                <circle cx="12" cy="12" r="3" />
                            </svg> Preview
                        </Fragment>
                    )}
                </button>
                <span id="save-status" className="status-indicator" aria-live="polite">
                    {saveStatus || 'Loading FSRS data...'}
                </span>
                {isDraftIndicatorVisible ? (
                    <span
                        id="editor-draft-indicator"
                        className="draft-indicator"
                    >
                        Unsaved Draft (included in backups • not yet an FSRS card)
                    </span>
                ) : null}
            </div>
        </div>
    );
}

export interface ComplexityInputsProps {
    timeComplexity: string;
    spaceComplexity: string;
    onTimeChange: (val: string) => void;
    onSpaceChange: (val: string) => void;
    tcInputRef?: RefObject<HTMLInputElement | null>;
    scInputRef?: RefObject<HTMLInputElement | null>;
}

/**
 * Preact component for Time and Space Complexity input controls.
 */
export function ComplexityInputs({
    timeComplexity,
    spaceComplexity,
    onTimeChange,
    onSpaceChange,
    tcInputRef,
    scInputRef
}: ComplexityInputsProps): VNode {
    return (
        <div className="complexity-bar">
            <div className="complexity-field">
                <label htmlFor="time-complexity-input">Time Complexity:</label>
                <input
                    ref={tcInputRef}
                    type="text"
                    id="time-complexity-input"
                    placeholder="Time complexity"
                    className="input-field"
                    value={timeComplexity}
                    onInput={(e) => onTimeChange((e.target as HTMLInputElement).value)}
                />
            </div>
            <div className="complexity-field">
                <label htmlFor="space-complexity-input">Space Complexity:</label>
                <input
                    ref={scInputRef}
                    type="text"
                    id="space-complexity-input"
                    placeholder="Space complexity"
                    className="input-field"
                    value={spaceComplexity}
                    onInput={(e) => onSpaceChange((e.target as HTMLInputElement).value)}
                />
            </div>
        </div>
    );
}

export interface MarkdownViewerProps {
    content: string;
}

/**
 * Preact component for rendering Markdown HTML previews safely and declaratively.
 */
export function MarkdownViewer({ content }: MarkdownViewerProps): VNode {
    if (!content || !content.trim()) {
        return (
            <p className="editor-preview-empty">
                <em>No content to preview. Switch to Edit mode to jot down notes.</em>
            </p>
        );
    }

    const win = typeof window !== 'undefined' ? (window as unknown as { AlgoRecall?: { Markdown?: typeof Markdown } }) : undefined;
    const renderFn = win?.AlgoRecall?.Markdown?.render || Markdown.render;
    const renderedHtml = renderFn(content);

    return <div dangerouslySetInnerHTML={{ __html: renderedHtml }} />;
}

// Backwards-compatible alias for MarkdownViewer
export const MarkdownPreview = MarkdownViewer;
export type MarkdownPreviewProps = MarkdownViewerProps;

export interface EditorFooterProps {
    isCardExisting?: boolean;
    onSave: () => void;
    onSaveAndClose: () => void;
}

/**
 * Preact component for Save and Save & Close action buttons in the editor footer.
 */
export function EditorFooter({ isCardExisting = true, onSave, onSaveAndClose }: EditorFooterProps): VNode {
    return (
        <div className="editor-footer">
            <div className="footer-actions">
                <button id="save-btn" className="btn btn-secondary" onClick={onSave}>
                    <svg className="svg-icon" viewBox="0 0 24 24" style={{ width: '14px', height: '14px', stroke: 'currentColor' }} aria-hidden="true">
                        <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
                        <polyline points="17 21 17 13 7 13 7 21" />
                        <polyline points="7 3 7 8 15 8" />
                    </svg>
                    {isCardExisting ? 'Save Progress' : 'Save Draft'}
                </button>
                <button id="save-close-btn" className="btn btn-primary" onClick={onSaveAndClose}>
                    <svg className="svg-icon" viewBox="0 0 24 24" style={{ width: '14px', height: '14px', stroke: 'currentColor' }} aria-hidden="true">
                        <polyline points="20 6 9 17 4 12" />
                    </svg>
                    Save & Close
                </button>
            </div>
        </div>
    );
}

export interface EditorToastProps {
    message: string;
    show: boolean;
}

/**
 * Preact component for transient status toast notices.
 */
export function EditorToast({ message, show }: EditorToastProps): VNode {
    return (
        <div id="status-toast" className={`toast ${show ? 'show' : ''}`}>
            {message}
        </div>
    );
}

export interface EditorWorkspaceProps {
    title: string;
    url: string;
    saveStatus: string;
    timeComplexity: string;
    spaceComplexity: string;
    approach: string;
    isPreviewMode: boolean;
    isCardExisting?: boolean;
    isDraftIndicatorVisible?: boolean;
    toastMessage: string;
    isToastVisible: boolean;
    onTimeChange: (val: string) => void;
    onSpaceChange: (val: string) => void;
    onApproachChange: (val: string) => void;
    onTogglePreview: () => void;
    onSave: () => void;
    onSaveAndClose: () => void;
    onClose: () => void;
    textareaRef?: RefObject<HTMLTextAreaElement | null>;
    tcInputRef?: RefObject<HTMLInputElement | null>;
    scInputRef?: RefObject<HTMLInputElement | null>;
    triggerCue?: string;
    mentalModel?: string;
    plainSummary?: string;
    confusableCardIds?: string[];
    availableCards?: Card[];
    leechInfo?: { lapses: number; reasons: string[] } | null;
    onTriggerCueChange?: (val: string) => void;
    onMentalModelChange?: (val: string) => void;
    onPlainSummaryChange?: (val: string) => void;
    onAddConfusableCard?: (cardId: string) => void;
    onRemoveConfusableCard?: (cardId: string) => void;
    onInsertTemplate?: () => void;
    onInsertThinkingPrompt?: (title: string, prompt: string) => void;
    cardType?: CardType;
    isCardTypeLocked?: boolean;
    onCardTypeChange?: (cardType: CardType) => void;
    imageOcclusions?: ImageOcclusionData | null;
    onImageOcclusionsChange?: (next: ImageOcclusionData | undefined) => void;
}

/**
 * Preact container component uniting the header, workspace, and footer sections.
 */
export function EditorWorkspace(props: EditorWorkspaceProps): VNode {
    const [isPromptsOpen, setIsPromptsOpen] = useState(false);
    const [confusableQuery, setConfusableQuery] = useState('');

    const plainSummary = props.plainSummary ?? '';
    const confusableIds = props.confusableCardIds ?? [];
    const availableCards = props.availableCards ?? [];
    const matchingCards = confusableQuery.trim()
        ? availableCards.filter(c =>
            !confusableIds.includes(c.id) &&
            (c.problemTitle || '').toLowerCase().includes(confusableQuery.trim().toLowerCase())
        ).slice(0, 6)
        : [];

    return (
        <div className="editor-container">
            <EditorHeader
                title={props.title}
                url={props.url}
                saveStatus={props.saveStatus}
                isPreviewMode={props.isPreviewMode}
                isDraftIndicatorVisible={props.isDraftIndicatorVisible}
                onTogglePreview={props.onTogglePreview}
                onClose={props.onClose}
            />

            <div className="workspace">
                {props.leechInfo ? (
                    <div
                        id="leech-remediation-banner"
                        className="leech-remediation-banner"
                        role="status"
                    >
                        <strong>Leech Remediation ({props.leechInfo.lapses} lapses):</strong>{' '}
                        Refine the Recognition Trigger, Mental Model, and Plain-English Core Idea below to break the lapse cycle.
                        {props.leechInfo.reasons.length > 0 ? (
                            <span> Recorded lapse reasons: {props.leechInfo.reasons.join(', ')}.</span>
                        ) : null}
                    </div>
                ) : null}

                <ComplexityInputs
                    timeComplexity={props.timeComplexity}
                    spaceComplexity={props.spaceComplexity}
                    onTimeChange={props.onTimeChange}
                    onSpaceChange={props.onSpaceChange}
                    tcInputRef={props.tcInputRef}
                    scInputRef={props.scInputRef}
                />

                <div className="card-type-row">
                    <label htmlFor="card-type-select" className="cognitive-field-label" style={{ marginBottom: 0 }}>
                        Card Type:
                    </label>
                    <select
                        id="card-type-select"
                        className="input-field card-type-select"
                        value={props.cardType ?? 'basic'}
                        disabled={Boolean(props.isCardTypeLocked)}
                        title={props.isCardTypeLocked ? 'Card type cannot be changed after creation' : 'Select card type'}
                        onChange={(e) => {
                            if (props.isCardTypeLocked) return;
                            const nextType = (e.target as HTMLSelectElement).value as CardType;
                            props.onCardTypeChange?.(nextType);
                        }}
                    >
                        <option value="basic">Basic (Prompt → Approach)</option>
                        <option value="cloze">Cloze Deletion ({'{{c1::...}}'})</option>
                    </select>
                </div>

                <details className="cognitive-disclosure" open>
                    <summary className="cognitive-disclosure-summary">
                        <span>Cognitive &amp; Recall Cues</span>
                        <span className="cognitive-disclosure-chevron" aria-hidden="true">▸</span>
                    </summary>
                    <div className="cognitive-fields">
                        <div className="cognitive-field-row">
                            <div>
                                <label htmlFor="trigger-cue-input" className="cognitive-field-label">
                                    Recognition Trigger:
                                </label>
                                <input
                                    type="text"
                                    id="trigger-cue-input"
                                    className="input-field"
                                    placeholder="When you see X constraint/signal..."
                                    value={props.triggerCue ?? ''}
                                    onInput={(e) => props.onTriggerCueChange && props.onTriggerCueChange((e.target as HTMLInputElement).value)}
                                />
                            </div>
                            <div>
                                <label htmlFor="mental-model-input" className="cognitive-field-label">
                                    Mental Model / Invariant:
                                </label>
                                <input
                                    type="text"
                                    id="mental-model-input"
                                    className="input-field"
                                    placeholder="Apply Y pattern / core invariant..."
                                    value={props.mentalModel ?? ''}
                                    onInput={(e) => props.onMentalModelChange && props.onMentalModelChange((e.target as HTMLInputElement).value)}
                                />
                            </div>
                        </div>

                        <div>
                            <div className="plain-summary-header">
                                <label htmlFor="plain-summary-input" className="cognitive-field-label" style={{ marginBottom: 0 }}>
                                    1-Sentence Core Idea (Feynman Check Plain English):
                                </label>
                                <span
                                    id="plain-summary-counter"
                                    className={`plain-summary-counter ${plainSummary.length > 280 ? 'over-limit' : ''}`}
                                >
                                    {plainSummary.length}/280
                                </span>
                            </div>
                            <input
                                type="text"
                                id="plain-summary-input"
                                className="input-field"
                                placeholder="Explain the core insight in 1 plain-English sentence without code syntax..."
                                value={plainSummary}
                                onInput={(e) => props.onPlainSummaryChange && props.onPlainSummaryChange((e.target as HTMLInputElement).value)}
                            />
                        </div>

                        <div className="confusable-cards-section">
                            <label htmlFor="confusable-search-input" className="cognitive-field-label" style={{ marginBottom: 0 }}>
                                Confusable Counterparts:
                            </label>
                            {confusableIds.length > 0 ? (
                                <div className="confusable-chips">
                                    {confusableIds.map(cid => {
                                        const match = availableCards.find(c => c.id === cid);
                                        const label = match ? match.problemTitle : `Deleted Card (${cid})`;
                                        return (
                                            <span
                                                key={cid}
                                                className="confusable-chip"
                                                data-confusable-id={cid}
                                            >
                                                <span>{label}</span>
                                                <button
                                                    type="button"
                                                    className="confusable-chip-remove"
                                                    aria-label={`Remove ${label}`}
                                                    onClick={() => props.onRemoveConfusableCard && props.onRemoveConfusableCard(cid)}
                                                >
                                                    ×
                                                </button>
                                            </span>
                                        );
                                    })}
                                </div>
                            ) : null}
                            <input
                                type="text"
                                id="confusable-search-input"
                                className="input-field"
                                placeholder="Search cards to link as confusable counterpart..."
                                value={confusableQuery}
                                onInput={(e) => {
                                    const val = (e.target as HTMLInputElement).value;
                                    safeFlushSync(() => setConfusableQuery(val));
                                }}
                            />
                            {matchingCards.length > 0 ? (
                                <div className="confusable-search-results">
                                    {matchingCards.map(c => (
                                        <button
                                            key={c.id}
                                            type="button"
                                            className="btn btn-secondary btn-sm"
                                            data-link-card-id={c.id}
                                            onClick={() => {
                                                props.onAddConfusableCard && props.onAddConfusableCard(c.id);
                                                setConfusableQuery('');
                                            }}
                                        >
                                            + Link {c.problemTitle}
                                        </button>
                                    ))}
                                </div>
                            ) : null}
                        </div>
                    </div>
                </details>

                <div className="editor-surface-card">
                    <div className="editor-toolbar">
                        <button
                            type="button"
                            id="insert-template-btn"
                            className="btn btn-secondary btn-sm"
                            onClick={() => props.onInsertTemplate && props.onInsertTemplate()}
                        >
                            Insert Structured Template
                        </button>
                        <button
                            type="button"
                            id="thinking-prompts-toggle-btn"
                            className="btn btn-secondary btn-sm"
                            aria-expanded={isPromptsOpen}
                            onClick={() => safeFlushSync(() => setIsPromptsOpen(prev => !prev))}
                        >
                            Thinking Prompts {isPromptsOpen ? '▾' : '▸'}
                        </button>
                    </div>

                    {isPromptsOpen ? (
                        <div
                            id="thinking-prompts-drawer"
                            className="thinking-prompts-drawer"
                        >
                            {THINKING_PROMPTS.map(item => (
                                <button
                                    key={item.id}
                                    type="button"
                                    className="btn btn-secondary btn-sm thinking-prompt-btn"
                                    data-thinking-prompt={item.id}
                                    onClick={() => props.onInsertThinkingPrompt && props.onInsertThinkingPrompt(item.title, item.prompt)}
                                >
                                    <strong>{item.title}:</strong> {item.prompt}
                                </button>
                            ))}
                        </div>
                    ) : null}

                    <textarea
                        ref={props.textareaRef}
                        id="editor-textarea"
                        className="fullscreen-textarea"
                        placeholder="How did you solve this pattern? Jot down your key insights, complexity analysis, approach steps...
Supports Markdown: **bold**, *italic*, `code`, ```code blocks```, ## headings, - lists"
                        style={{ display: props.isPreviewMode ? 'none' : '' }}
                        value={props.approach}
                        onInput={(e) => props.onApproachChange((e.target as HTMLTextAreaElement).value)}
                    />

                    <div
                        id="editor-preview"
                        className="editor-preview fsrs-markdown"
                        style={{ display: props.isPreviewMode ? 'block' : 'none' }}
                    >
                        {props.cardType === 'cloze' ? (
                            <div className="cloze-preview-section">
                                <ClozeRenderer
                                    text={props.approach}
                                    activeIndex={1}
                                    revealed={false}
                                />
                            </div>
                        ) : (
                            <MarkdownViewer content={props.approach} />
                        )}
                    </div>
                </div>

                <details className="occlusion-disclosure" open={Boolean(props.imageOcclusions?.imageDataUrl)}>
                    <summary className="cognitive-disclosure-summary">
                        <span>Diagram / Image Occlusion Masks</span>
                        <span className="cognitive-disclosure-chevron" aria-hidden="true">▸</span>
                    </summary>
                    <div className="occlusion-disclosure-body">
                        <ImageOcclusionEditor
                            value={props.imageOcclusions}
                            onChange={(next) => props.onImageOcclusionsChange?.(next)}
                        />
                    </div>
                </details>
            </div>

            <EditorFooter
                isCardExisting={props.isCardExisting}
                onSave={props.onSave}
                onSaveAndClose={props.onSaveAndClose}
            />

            <EditorToast
                message={props.toastMessage}
                show={props.isToastVisible}
            />
        </div>
    );
}

// ─────────────────────────────────────────────────────────────────────────────
// ROOT PREACT COMPONENT
// ─────────────────────────────────────────────────────────────────────────────

export interface EditorAppProps {
    manager?: EditorManager;
}

/**
 * Normalizes a raw URL into a concise hostname + pathname string for interface display.
 */
function normalizeDisplayUrl(url: string): string {
    try {
        const u = new URL(url);
        return u.hostname + u.pathname;
    } catch {
        return url;
    }
}

/**
 * Root Preact component governing the full Problem Note Editor interface.
 */
export function EditorApp({ manager: initialManager }: EditorAppProps): VNode {
    const [manager] = useState(() => initialManager || new EditorManager());
    const [title, setTitle] = useState<string>(() => manager.title || 'Loading problem details...');
    const [url, setUrl] = useState<string>(() => manager.url || manager.problemUrl || 'Loading URL...');
    const [saveStatus, setSaveStatus] = useState<string>(() => manager.saveStatus || 'Loading FSRS data...');
    const [timeComplexity, setTimeComplexity] = useState<string>(() => manager.timeComplexity || '');
    const [spaceComplexity, setSpaceComplexity] = useState<string>(() => manager.spaceComplexity || '');
    const [approach, setApproach] = useState<string>(() => manager.approach || '');
    const [triggerCue, setTriggerCue] = useState<string>(() => manager.triggerCue || '');
    const [mentalModel, setMentalModel] = useState<string>(() => manager.mentalModel || '');
    const [plainSummary, setPlainSummary] = useState<string>(() => manager.plainSummary || '');
    const [confusableCardIds, setConfusableCardIds] = useState<string[]>(() => manager.confusableCardIds || []);
    const [cardType, setCardType] = useState<CardType>(() => manager.cardType || 'basic');
    const [imageOcclusions, setImageOcclusions] = useState<ImageOcclusionData | undefined>(() => manager.imageOcclusions);
    const [availableCards, setAvailableCards] = useState<Card[]>([]);
    const [leechInfo, setLeechInfo] = useState<{ lapses: number; reasons: string[] } | null>(null);
    const [isPreviewMode, setIsPreviewMode] = useState<boolean>(() => manager.isPreviewMode ?? true);
    const [toastMessage, setToastMessage] = useState<string>('Progress saved!');
    const [isToastVisible, setIsToastVisible] = useState<boolean>(false);
    const [isCardExisting, setIsCardExisting] = useState<boolean>(() => manager.isCardExisting || false);

    const textareaRef = useRef<HTMLTextAreaElement | null>(null);
    const tcInputRef = useRef<HTMLInputElement | null>(null);
    const scInputRef = useRef<HTMLInputElement | null>(null);

    const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const hasLoadedRef = useRef<boolean>(
        Boolean(initialManager && (initialManager.isCardExisting || (initialManager.title && initialManager.title !== 'Loading problem details...')))
    );

    const showToast = useCallback((msg: string) => {
        safeFlushSync(() => {
            setToastMessage(msg);
            setIsToastVisible(true);
        });
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
        toastTimerRef.current = setTimeout(() => {
            safeFlushSync(() => {
                setIsToastVisible(false);
            });
        }, 2000);
    }, []);

    const saveContentToStorage = useCallback((
        currentApproach: string,
        currentTc: string,
        currentSc: string,
        existingCard: boolean,
        callback?: () => void,
        extraFields?: {
            triggerCue?: string;
            mentalModel?: string;
            plainSummary?: string;
            confusableCardIds?: string[];
            cardType?: CardType;
            imageOcclusions?: ImageOcclusionData | null;
        }
    ) => {
        if (typeof chrome === 'undefined' || !chrome.storage?.local) {
            if (callback) callback();
            return;
        }

        const clean = manager.cleanUrl;
        const draftKey = manager.draftKey || getDraftKey(clean);
        const cId = manager.cardId;
        const resolvedTriggerCue = (extraFields?.triggerCue ?? manager.triggerCue ?? '').trim();
        const resolvedMentalModel = (extraFields?.mentalModel ?? manager.mentalModel ?? '').trim();
        const resolvedPlainSummary = (extraFields?.plainSummary ?? manager.plainSummary ?? '').trim();
        const resolvedConfusables = extraFields?.confusableCardIds ?? manager.confusableCardIds ?? [];
        const resolvedCardType: CardType = extraFields?.cardType ?? manager.cardType ?? 'basic';
        const rawOcclusions = extraFields && 'imageOcclusions' in extraFields
            ? extraFields.imageOcclusions
            : manager.imageOcclusions;
        const resolvedOcclusions = sanitizeImageOcclusionData(rawOcclusions);

        try {
            if (!existingCard) {
                if (!draftKey) {
                    if (callback) callback();
                    return;
                }
                updateApproachDrafts((drafts) => {
                    const existingDraft = drafts[draftKey] ?? (!draftKey.endsWith('::__new__') ? drafts[clean] : undefined);
                    const nextDraft: DraftEntry = (existingDraft && typeof existingDraft === 'object')
                        ? { ...existingDraft }
                        : {};
                    nextDraft.approach = currentApproach;
                    nextDraft.timeComplexity = currentTc.trim();
                    nextDraft.spaceComplexity = currentSc.trim();
                    nextDraft.triggerCue = resolvedTriggerCue;
                    nextDraft.mentalModel = resolvedMentalModel;
                    nextDraft.plainSummary = resolvedPlainSummary;
                    nextDraft.confusableCardIds = [...resolvedConfusables];
                    if (resolvedCardType !== 'basic') {
                        nextDraft.cardType = resolvedCardType;
                    } else {
                        delete nextDraft.cardType;
                    }
                    if (resolvedOcclusions) {
                        nextDraft.imageOcclusions = resolvedOcclusions;
                    } else {
                        delete nextDraft.imageOcclusions;
                    }
                    if (!draftKey.endsWith('::__new__') && clean && clean !== draftKey && drafts[clean] !== undefined) {
                        delete drafts[clean];
                    }
                    if (!hasMeaningfulDraftContent(nextDraft)) {
                        delete drafts[draftKey];
                    } else {
                        drafts[draftKey] = nextDraft;
                    }
                }).then(() => {
                    if (callback) callback();
                });
                return;
            }

            chrome.storage.local.get(['fsrsCards'], (result: StorageData) => {
                try {
                    if (chrome.runtime?.lastError) {
                        Logger.error('EditorApp', `Storage get error: ${chrome.runtime.lastError.message}`);
                        if (callback) callback();
                        return;
                    }

                    const cards: Card[] = result?.fsrsCards || [];
                    let idx = -1;
                    if (cId) {
                        idx = cards.findIndex((c: Card) => c.id === cId);
                    }
                    if (idx === -1 && clean) {
                        idx = cards.findIndex((c: Card) => c.problemUrl && cleanUrl(c.problemUrl) === clean);
                    }
                    if (idx > -1) {
                        cards[idx].approach = currentApproach;
                        cards[idx].timeComplexity = currentTc.trim();
                        cards[idx].spaceComplexity = currentSc.trim();
                        cards[idx].triggerCue = resolvedTriggerCue;
                        cards[idx].mentalModel = resolvedMentalModel;
                        cards[idx].plainSummary = resolvedPlainSummary;
                        cards[idx].confusableCardIds = [...resolvedConfusables];
                        const extCard = cards[idx] as CardWithExtendedFields;
                        extCard.cardType = resolvedCardType;
                        if (resolvedOcclusions) {
                            extCard.imageOcclusions = resolvedOcclusions;
                        } else {
                            delete extCard.imageOcclusions;
                        }
                        chrome.storage.local.set({ fsrsCards: cards }, () => {
                            if (callback) callback();
                        });
                        return;
                    } else {
                        if (callback) callback();
                        return;
                    }
                } catch (innerErr) {
                    Logger.error('EditorApp', 'Error writing saveContent', { innerErr });
                    if (callback) callback();
                }
            });
        } catch (err) {
            Logger.error('EditorApp', 'Error writing saveContent', { err });
            if (callback) callback();
        }
    }, [manager]);

    const loadContentFromStorage = useCallback(() => {
        if (typeof window === 'undefined') return;

        const params = new URLSearchParams(window.location.search);
        const problemUrlParam = params.get('url') || manager.problemUrl || '';
        const cardIdParam = params.get('cardId') || manager.cardId || '';
        const draftKeyParam = params.get('draftKey') || '';
        const isNewCardSlot = params.get('newCard') === '1' || cardIdParam === '__new__' || draftKeyParam.endsWith('::__new__');
        const isDraftMode = params.get('mode') === 'draft' || isNewCardSlot || Boolean(draftKeyParam) || Boolean(manager.isDraftMode);
        const clean = cleanUrl(problemUrlParam);
        const resolvedDraftKey = draftKeyParam || getDraftKey(clean, isNewCardSlot) || manager.draftKey;

        manager.problemUrl = problemUrlParam;
        manager.cardId = isDraftMode ? '' : cardIdParam;
        manager.isDraftMode = isDraftMode;
        manager.cleanUrl = clean;
        manager.draftKey = resolvedDraftKey;

        if (!problemUrlParam && !cardIdParam) {
            setTitle("Error: No URL provided");
            setSaveStatus("Failed to load");
            manager.title = "Error: No URL provided";
            manager.saveStatus = "Failed to load";
            return;
        }

        if (problemUrlParam) {
            setUrl(problemUrlParam);
            manager.url = problemUrlParam;
        }

        if (typeof chrome === 'undefined' || !chrome.storage?.local) return;

        chrome.storage.local.get(['fsrsCards', 'bookmarks', 'approachDrafts'], (result: StorageData & { bookmarks?: BookmarkEntry[]; approachDrafts?: Record<string, DraftEntry | string> }) => {
            try {
                if (chrome.runtime?.lastError) {
                    Logger.error('EditorApp', `Storage get error: ${chrome.runtime.lastError.message}`);
                    return;
                }

                const cards: Card[] = result?.fsrsCards || [];
                const bookmarks: BookmarkEntry[] = result?.bookmarks || [];
                const drafts: Record<string, DraftEntry | string> = result?.approachDrafts || {};

                let card: Card | undefined;
                if (!isDraftMode) {
                    if (cardIdParam) {
                        card = cards.find((c: Card) => c.id === cardIdParam);
                    }
                    if (!card && clean) {
                        card = cards.find((c: Card) => c.problemUrl && cleanUrl(c.problemUrl) === clean);
                    }
                }

                setAvailableCards(cards.filter(c => c.id !== card?.id));

                if (card) {
                    setIsCardExisting(true);
                    manager.isCardExisting = true;
                    if (!manager.cardId && card.id) manager.cardId = card.id;
                    if (!manager.problemUrl && card.problemUrl) {
                        manager.problemUrl = card.problemUrl;
                        manager.cleanUrl = cleanUrl(card.problemUrl);
                        manager.url = card.problemUrl;
                        setUrl(card.problemUrl);
                    }

                    const loadedTitle = card.problemTitle || (card as Card & { title?: string }).title || "FSRS Insights";
                    const loadedApproach = card.approach || "";
                    const loadedTc = (card as Card & { timeComplexity?: string }).timeComplexity || "";
                    const loadedSc = (card as Card & { spaceComplexity?: string }).spaceComplexity || "";
                    const loadedTriggerCue = card.triggerCue || "";
                    const loadedMentalModel = card.mentalModel || "";
                    const loadedPlainSummary = card.plainSummary || "";
                    const loadedConfusables = Array.isArray(card.confusableCardIds) ? [...card.confusableCardIds] : [];
                    const extCard = card as CardWithExtendedFields;
                    const loadedCardType: CardType = extCard.cardType || 'basic';
                    const loadedOcclusions = sanitizeImageOcclusionData(extCard.imageOcclusions);
                    const loadedStatus = "Loaded FSRS card";

                    const lapsesCount = typeof card.lapses === 'number' ? card.lapses : 0;
                    const recordedReasons = Array.from(new Set(
                        (card.historyLog || [])
                            .map(log => (typeof log === 'object' && log !== null && typeof log.lapseReason === 'string' ? log.lapseReason : ''))
                            .filter(Boolean)
                    ));
                    const nextLeechInfo = lapsesCount >= 3 ? { lapses: lapsesCount, reasons: recordedReasons } : null;

                    safeFlushSync(() => {
                        setTitle(loadedTitle);
                        setApproach(loadedApproach);
                        setTimeComplexity(loadedTc);
                        setSpaceComplexity(loadedSc);
                        setTriggerCue(loadedTriggerCue);
                        setMentalModel(loadedMentalModel);
                        setPlainSummary(loadedPlainSummary);
                        setConfusableCardIds(loadedConfusables);
                        setCardType(loadedCardType);
                        setImageOcclusions(loadedOcclusions);
                        setLeechInfo(nextLeechInfo);
                        setSaveStatus(loadedStatus);
                    });

                    manager.title = loadedTitle;
                    manager.approach = loadedApproach;
                    manager.timeComplexity = loadedTc;
                    manager.spaceComplexity = loadedSc;
                    manager.triggerCue = loadedTriggerCue;
                    manager.mentalModel = loadedMentalModel;
                    manager.plainSummary = loadedPlainSummary;
                    manager.confusableCardIds = loadedConfusables;
                    manager.cardType = loadedCardType;
                    manager.imageOcclusions = loadedOcclusions;
                    manager.saveStatus = loadedStatus;
                } else {
                    setIsCardExisting(false);
                    manager.isCardExisting = false;

                    const bookmark = bookmarks.find((b: BookmarkEntry) => b.url && cleanUrl(b.url) === clean);
                    const loadedTitle = (bookmark && bookmark.title) || normalizeDisplayUrl(problemUrlParam);

                    const draftVal = drafts[resolvedDraftKey] ?? (!isNewCardSlot ? drafts[clean] : undefined);
                    let draftText = "";
                    let tc = "";
                    let sc = "";
                    let loadedTriggerCue = "";
                    let loadedMentalModel = "";
                    let loadedPlainSummary = "";
                    let loadedConfusables: string[] = [];
                    let loadedCardType: CardType = 'basic';
                    let loadedOcclusions: ImageOcclusionData | undefined;
                    if (draftVal) {
                        if (typeof draftVal === 'object' && draftVal !== null) {
                            draftText = draftVal.approach || "";
                            tc = draftVal.timeComplexity || "";
                            sc = draftVal.spaceComplexity || "";
                            loadedTriggerCue = draftVal.triggerCue || "";
                            loadedMentalModel = draftVal.mentalModel || "";
                            loadedPlainSummary = draftVal.plainSummary || "";
                            loadedConfusables = Array.isArray(draftVal.confusableCardIds) ? [...draftVal.confusableCardIds] : [];
                            loadedCardType = draftVal.cardType || 'basic';
                            loadedOcclusions = sanitizeImageOcclusionData(draftVal.imageOcclusions);
                        } else {
                            draftText = String(draftVal);
                        }
                    }
                    const loadedStatus = "Loaded draft notes";

                    safeFlushSync(() => {
                        setTitle(loadedTitle);
                        setApproach(draftText);
                        setTimeComplexity(tc);
                        setSpaceComplexity(sc);
                        setTriggerCue(loadedTriggerCue);
                        setMentalModel(loadedMentalModel);
                        setPlainSummary(loadedPlainSummary);
                        setConfusableCardIds(loadedConfusables);
                        setCardType(loadedCardType);
                        setImageOcclusions(loadedOcclusions);
                        setLeechInfo(null);
                        setSaveStatus(loadedStatus);
                    });

                    manager.title = loadedTitle;
                    manager.approach = draftText;
                    manager.timeComplexity = tc;
                    manager.spaceComplexity = sc;
                    manager.triggerCue = loadedTriggerCue;
                    manager.mentalModel = loadedMentalModel;
                    manager.plainSummary = loadedPlainSummary;
                    manager.confusableCardIds = loadedConfusables;
                    manager.cardType = loadedCardType;
                    manager.imageOcclusions = loadedOcclusions;
                    manager.saveStatus = loadedStatus;
                }
            } catch (err) {
                Logger.error('EditorApp', 'Error loading content from storage', { err });
            }
        });
    }, [manager]);

    // Initial load and window event listeners
    useEffect(() => {
        if (!hasLoadedRef.current) {
            hasLoadedRef.current = true;
            loadContentFromStorage();
        }

        const handleUnloadSave = () => {
            const currentApproach = textareaRef.current ? textareaRef.current.value : approach;
            const currentTc = tcInputRef.current ? tcInputRef.current.value.trim() : timeComplexity.trim();
            const currentSc = scInputRef.current ? scInputRef.current.value.trim() : spaceComplexity.trim();
            saveContentToStorage(currentApproach, currentTc, currentSc, isCardExisting);
        };

        window.addEventListener('pagehide', handleUnloadSave);
        window.addEventListener('beforeunload', handleUnloadSave);

        return () => {
            window.removeEventListener('pagehide', handleUnloadSave);
            window.removeEventListener('beforeunload', handleUnloadSave);
        };
    }, [loadContentFromStorage, saveContentToStorage, approach, timeComplexity, spaceComplexity, isCardExisting]);

    // Sync draft promotion from Tracker so EditorApp stops writing back to approachDrafts
    useEffect(() => {
        if (typeof chrome === 'undefined' || !chrome.storage?.onChanged?.addListener) {
            return;
        }
        const handleStorageChange = (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => {
            if (areaName !== 'local' || isCardExisting) return;
            const clean = manager.cleanUrl || cleanUrl(manager.problemUrl);
            if (!clean) return;

            if (changes.fsrsCards) {
                const oldCards: Card[] = Array.isArray(changes.fsrsCards.oldValue) ? changes.fsrsCards.oldValue : [];
                const newCards: Card[] = Array.isArray(changes.fsrsCards.newValue) ? changes.fsrsCards.newValue : [];
                const oldIds = new Set(oldCards.map(c => c.id));
                const promotedCard = newCards.find(c => !oldIds.has(c.id) && cleanUrl(c.problemUrl) === clean);
                if (promotedCard) {
                    setIsCardExisting(true);
                    manager.isCardExisting = true;
                    manager.isDraftMode = false;
                    manager.cardId = promotedCard.id;
                    setSaveStatus('Card saved in Tracker');
                    manager.saveStatus = 'Card saved in Tracker';
                }
            }
        };

        chrome.storage.onChanged.addListener(handleStorageChange);
        return () => {
            if (chrome.storage?.onChanged?.removeListener) {
                chrome.storage.onChanged.removeListener(handleStorageChange);
            }
        };
    }, [isCardExisting, manager]);

    // Cleanup pending timers on unmount
    useEffect(() => {
        return () => {
            if (autoSaveTimerRef.current) {
                clearTimeout(autoSaveTimerRef.current);
            }
            if (toastTimerRef.current) {
                clearTimeout(toastTimerRef.current);
            }
        };
    }, []);

    const triggerAutoSave = useCallback((
        currentApproach: string,
        currentTc: string,
        currentSc: string,
        extraFields?: {
            triggerCue?: string;
            mentalModel?: string;
            plainSummary?: string;
            confusableCardIds?: string[];
            cardType?: CardType;
            imageOcclusions?: ImageOcclusionData | null;
        }
    ) => {
        safeFlushSync(() => {
            setSaveStatus("Typing...");
            manager.saveStatus = "Typing...";
        });

        if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = setTimeout(() => {
            saveContentToStorage(currentApproach, currentTc, currentSc, isCardExisting, () => {
                safeFlushSync(() => {
                    setSaveStatus("Changes saved automatically");
                    manager.saveStatus = "Changes saved automatically";
                });
            }, extraFields);
        }, 300);
    }, [manager, isCardExisting, saveContentToStorage]);

    const handleTimeChange = (val: string) => {
        setTimeComplexity(val);
        manager.timeComplexity = val;
        triggerAutoSave(approach, val, spaceComplexity);
    };

    const handleSpaceChange = (val: string) => {
        setSpaceComplexity(val);
        manager.spaceComplexity = val;
        triggerAutoSave(approach, timeComplexity, val);
    };

    const handleApproachChange = (val: string) => {
        setApproach(val);
        manager.approach = val;
        triggerAutoSave(val, timeComplexity, spaceComplexity);
    };

    const handleTriggerCueChange = (val: string) => {
        setTriggerCue(val);
        manager.triggerCue = val;
        triggerAutoSave(approach, timeComplexity, spaceComplexity, { triggerCue: val });
    };

    const handleMentalModelChange = (val: string) => {
        setMentalModel(val);
        manager.mentalModel = val;
        triggerAutoSave(approach, timeComplexity, spaceComplexity, { mentalModel: val });
    };

    const handlePlainSummaryChange = (val: string) => {
        setPlainSummary(val);
        manager.plainSummary = val;
        triggerAutoSave(approach, timeComplexity, spaceComplexity, { plainSummary: val });
    };

    const handleAddConfusableCard = (cardId: string) => {
        if (confusableCardIds.includes(cardId)) return;
        const next = [...confusableCardIds, cardId];
        setConfusableCardIds(next);
        manager.confusableCardIds = next;
        triggerAutoSave(approach, timeComplexity, spaceComplexity, { confusableCardIds: next });
    };

    const handleRemoveConfusableCard = (cardId: string) => {
        const next = confusableCardIds.filter(id => id !== cardId);
        setConfusableCardIds(next);
        manager.confusableCardIds = next;
        triggerAutoSave(approach, timeComplexity, spaceComplexity, { confusableCardIds: next });
    };

    const handleCardTypeChange = (nextType: CardType) => {
        setCardType(nextType);
        manager.cardType = nextType;
        triggerAutoSave(approach, timeComplexity, spaceComplexity, { cardType: nextType });
    };

    const handleImageOcclusionsChange = (next: ImageOcclusionData | undefined) => {
        const sanitized = sanitizeImageOcclusionData(next);
        setImageOcclusions(sanitized);
        manager.imageOcclusions = sanitized;
        triggerAutoSave(approach, timeComplexity, spaceComplexity, { imageOcclusions: sanitized ?? null });
    };

    const handleInsertTemplate = () => {
        const currentVal = textareaRef.current ? textareaRef.current.value : approach;
        if (currentVal.trim().length > 0) {
            if (!confirm('Existing notes detected. Click OK to replace with the structured template, or Cancel to keep your notes.')) {
                return;
            }
        }
        setApproach(SOLVE_IT_TEMPLATE);
        manager.approach = SOLVE_IT_TEMPLATE;
        triggerAutoSave(SOLVE_IT_TEMPLATE, timeComplexity, spaceComplexity);
    };

    const handleInsertThinkingPrompt = (promptTitle: string, promptText: string) => {
        const currentVal = textareaRef.current ? textareaRef.current.value : approach;
        const snippet = `### ${promptTitle}\n${promptText}\n`;
        const nextVal = currentVal.trim().length > 0
            ? `${currentVal.trimEnd()}\n\n${snippet}`
            : snippet;
        setApproach(nextVal);
        manager.approach = nextVal;
        triggerAutoSave(nextVal, timeComplexity, spaceComplexity);
    };

    const handleTogglePreview = () => {
        const currentText = textareaRef.current ? textareaRef.current.value : approach;
        let nextPreviewMode = false;
        safeFlushSync(() => {
            if (currentText !== approach) {
                setApproach(currentText);
                manager.approach = currentText;
            }
            setIsPreviewMode((prev) => {
                nextPreviewMode = !prev;
                manager.isPreviewMode = nextPreviewMode;
                return nextPreviewMode;
            });
        });
        if (!nextPreviewMode && textareaRef.current) {
            textareaRef.current.focus();
        }
    };

    const handleSave = () => {
        const currentApproach = textareaRef.current ? textareaRef.current.value : approach;
        const currentTc = tcInputRef.current ? tcInputRef.current.value.trim() : timeComplexity.trim();
        const currentSc = scInputRef.current ? scInputRef.current.value.trim() : spaceComplexity.trim();

        saveContentToStorage(currentApproach, currentTc, currentSc, isCardExisting, () => {
            showToast(isCardExisting ? "Progress saved!" : "Draft saved locally");
        });
    };

    const handleSaveAndClose = () => {
        const currentApproach = textareaRef.current ? textareaRef.current.value : approach;
        const currentTc = tcInputRef.current ? tcInputRef.current.value.trim() : timeComplexity.trim();
        const currentSc = scInputRef.current ? scInputRef.current.value.trim() : spaceComplexity.trim();

        saveContentToStorage(currentApproach, currentTc, currentSc, isCardExisting, () => {
            UIUtils.closeCurrentTab();
        });
    };

    const handleClose = () => {
        const currentApproach = textareaRef.current ? textareaRef.current.value : approach;
        const currentTc = tcInputRef.current ? tcInputRef.current.value.trim() : timeComplexity.trim();
        const currentSc = scInputRef.current ? scInputRef.current.value.trim() : spaceComplexity.trim();

        saveContentToStorage(currentApproach, currentTc, currentSc, isCardExisting, () => {
            UIUtils.closeCurrentTab();
        });
    };

    // Connect manager bridge synchronously
    manager.title = title;
    manager.url = url;
    manager.saveStatus = saveStatus;
    manager.timeComplexity = timeComplexity;
    manager.spaceComplexity = spaceComplexity;
    manager.approach = approach;
    manager.triggerCue = triggerCue;
    manager.mentalModel = mentalModel;
    manager.plainSummary = plainSummary;
    manager.confusableCardIds = confusableCardIds;
    manager.cardType = cardType;
    manager.imageOcclusions = imageOcclusions;
    manager.isPreviewMode = isPreviewMode;
    manager.isCardExisting = isCardExisting;

    manager.onTogglePreview = () => {
        handleTogglePreview();
    };
    manager.onTriggerAutoSave = () => {
        triggerAutoSave(approach, timeComplexity, spaceComplexity);
    };
    manager.onSaveContent = (cb) => {
        const currentApproach = textareaRef.current ? textareaRef.current.value : approach;
        const currentTc = tcInputRef.current ? tcInputRef.current.value.trim() : timeComplexity.trim();
        const currentSc = scInputRef.current ? scInputRef.current.value.trim() : spaceComplexity.trim();

        saveContentToStorage(currentApproach, currentTc, currentSc, isCardExisting, cb);
    };
    manager.onClose = () => {
        handleClose();
    };
    manager.onShowToast = (msg) => {
        showToast(msg);
    };
    manager.onLoadContent = () => {
        loadContentFromStorage();
    };
    manager.onUpdate = (data) => {
        if (data?.title !== undefined) setTitle(String(data.title));
        if (data?.url !== undefined) setUrl(String(data.url));
        if (data?.approach !== undefined) setApproach(String(data.approach));
        if (data?.timeComplexity !== undefined) setTimeComplexity(String(data.timeComplexity));
        if (data?.spaceComplexity !== undefined) setSpaceComplexity(String(data.spaceComplexity));
        if (data?.triggerCue !== undefined) setTriggerCue(String(data.triggerCue));
        if (data?.mentalModel !== undefined) setMentalModel(String(data.mentalModel));
        if (data?.plainSummary !== undefined) setPlainSummary(String(data.plainSummary));
        if (Array.isArray(data?.confusableCardIds)) setConfusableCardIds(data.confusableCardIds as string[]);
        if (data?.cardType !== undefined) setCardType(data.cardType as CardType);
        if (data && 'imageOcclusions' in data) setImageOcclusions(sanitizeImageOcclusionData(data.imageOcclusions as ImageOcclusionData | undefined));
        if (data?.saveStatus !== undefined) setSaveStatus(String(data.saveStatus));
    };

    const isDraftIndicatorVisible = !isCardExisting && (hasMeaningfulDraftContent({
        approach,
        timeComplexity,
        spaceComplexity,
        triggerCue,
        mentalModel,
        plainSummary,
        confusableCardIds
    }) || Boolean(imageOcclusions?.imageDataUrl) || cardType !== 'basic');

    return (
        <EditorWorkspace
            title={title}
            url={url}
            saveStatus={saveStatus}
            timeComplexity={timeComplexity}
            spaceComplexity={spaceComplexity}
            approach={approach}
            triggerCue={triggerCue}
            mentalModel={mentalModel}
            plainSummary={plainSummary}
            confusableCardIds={confusableCardIds}
            availableCards={availableCards}
            leechInfo={leechInfo}
            isPreviewMode={isPreviewMode}
            isCardExisting={isCardExisting}
            isDraftIndicatorVisible={isDraftIndicatorVisible}
            toastMessage={toastMessage}
            isToastVisible={isToastVisible}
            onTimeChange={handleTimeChange}
            onSpaceChange={handleSpaceChange}
            onApproachChange={handleApproachChange}
            onTriggerCueChange={handleTriggerCueChange}
            onMentalModelChange={handleMentalModelChange}
            onPlainSummaryChange={handlePlainSummaryChange}
            onAddConfusableCard={handleAddConfusableCard}
            onRemoveConfusableCard={handleRemoveConfusableCard}
            onInsertTemplate={handleInsertTemplate}
            onInsertThinkingPrompt={handleInsertThinkingPrompt}
            cardType={cardType}
            isCardTypeLocked={isCardExisting}
            onCardTypeChange={handleCardTypeChange}
            imageOcclusions={imageOcclusions}
            onImageOcclusionsChange={handleImageOcclusionsChange}
            onTogglePreview={handleTogglePreview}
            onSave={handleSave}
            onSaveAndClose={handleSaveAndClose}
            onClose={handleClose}
            textareaRef={textareaRef}
            tcInputRef={tcInputRef}
            scInputRef={scInputRef}
        />
    );
}

// ─────────────────────────────────────────────────────────────────────────────
// EDITOR CONTROLLER CLASS
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Controller and domain helper for the Markdown notes and approach editor page.
 */
export class EditorManager {
    /** Raw problem URL passed via query parameters. */
    problemUrl: string;
    /** Cleaned URL stripped of hash and query fragments. */
    cleanUrl: string;
    /** Canonical draft key in approachDrafts (e.g. normalized URL or url::__new__). */
    draftKey: string;
    /** Card ID if an existing card is being edited. */
    cardId: string;
    /** Whether the edited notes belong to an existing FSRS card or a draft. */
    isCardExisting: boolean;
    /** Whether the editor was explicitly opened in draft / new-card mode. */
    isDraftMode: boolean;
    /** Debounce timer reference for auto-saving typed input. */
    autoSaveTimer: ReturnType<typeof setTimeout> | null;
    /** Active toggle status between Markdown editing and rendered preview modes. */
    isPreviewMode: boolean;
    /** Current problem title. */
    title: string;
    /** Current approach text. */
    approach: string;
    /** Current time complexity note. */
    timeComplexity: string;
    /** Current space complexity note. */
    spaceComplexity: string;
    /** Current recognition trigger cue. */
    triggerCue: string;
    /** Current mental model / core invariant. */
    mentalModel: string;
    /** Current 1-sentence plain-English summary. */
    plainSummary: string;
    /** Current linked confusable counterpart card IDs. */
    confusableCardIds: string[];
    /** Current card type (`basic | cloze`). */
    cardType: CardType;
    /** Current card-embedded image occlusion masks. */
    imageOcclusions?: ImageOcclusionData;
    /** Current save status text. */
    saveStatus: string;
    /** Current displayed url. */
    url: string;
    /** Observer callback notifying root component of state updates. */
    onUpdate?: (data?: Record<string, unknown>) => void;
    /** Observer callbacks wired by active EditorApp instance. */
    onTriggerAutoSave?: () => void;
    onTogglePreview?: () => void;
    onSaveContent?: (callback?: () => void) => void;
    onClose?: () => void;
    onShowToast?: (message: string) => void;
    onLoadContent?: () => void;

    /**
     * Initializes default properties for the editor controller.
     */
    constructor() {
        this.problemUrl = '';
        this.cleanUrl = '';
        this.draftKey = '';
        this.cardId = '';
        this.isCardExisting = false;
        this.isDraftMode = false;
        this.autoSaveTimer = null;
        this.isPreviewMode = true;
        this.title = '';
        this.approach = '';
        this.timeComplexity = '';
        this.spaceComplexity = '';
        this.triggerCue = '';
        this.mentalModel = '';
        this.plainSummary = '';
        this.confusableCardIds = [];
        this.cardType = 'basic';
        this.imageOcclusions = undefined;
        this.saveStatus = '';
        this.url = '';
    }

    /**
     * Triggers auto-save of current editor input.
     */
    triggerAutoSave(): void {
        this.saveStatus = "Typing...";
        if (this.onTriggerAutoSave) {
            this.onTriggerAutoSave();
            return;
        }
        if (this.autoSaveTimer) clearTimeout(this.autoSaveTimer);
        this.autoSaveTimer = setTimeout(() => {
            this.saveContent(() => {
                this.saveStatus = "Changes saved automatically";
            });
        }, 300);
    }

    /**
     * Toggles markdown preview mode.
     */
    togglePreview(): void {
        this.isPreviewMode = !this.isPreviewMode;
        if (this.onTogglePreview) {
            this.onTogglePreview();
        }
    }

    /**
     * Handles closing the editor tab after saving current content.
     */
    handleClose(): void {
        if (this.onClose) {
            this.onClose();
        } else {
            this.saveContent(() => {
                UIUtils.closeCurrentTab();
            });
        }
    }

    /**
     * Mounts the declarative EditorApp component into `#root` or container.
     */
    init(): void {
        try {
            this.loadContent();
            const root = document.getElementById('root') || (typeof document !== 'undefined' ? document.body : null);
            if (root) {
                try {
                    render(null, root);
                } catch { }
                while (root.firstChild) {
                    (root.firstChild as any).remove();
                }
                render(
                    <ErrorBoundary name="EditorApp" fallbackTitle="Failed to load Problem Note Editor">
                        <EditorApp manager={this} />
                    </ErrorBoundary>,
                    root
                );
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('EditorManager', `Failed to initialize EditorManager: ${errorMessage}`, { err });
        }
    }

    /**
     * Retrieves stored cards, bookmarks, and drafts from storage.
     */
    loadContent(): void {
        if (this.onLoadContent) {
            this.onLoadContent();
            return;
        }

        if (typeof window === 'undefined') return;

        const params = new URLSearchParams(window.location.search);
        this.problemUrl = params.get('url') || this.problemUrl || '';
        const cardIdParam = params.get('cardId') || this.cardId || '';
        const draftKeyParam = params.get('draftKey') || '';
        const isNewCardSlot = params.get('newCard') === '1' || cardIdParam === '__new__' || draftKeyParam.endsWith('::__new__');
        this.isDraftMode = params.get('mode') === 'draft' || isNewCardSlot || Boolean(draftKeyParam) || Boolean(this.isDraftMode);
        this.cardId = this.isDraftMode ? '' : cardIdParam;
        this.cleanUrl = cleanUrl(this.problemUrl);
        this.draftKey = draftKeyParam || getDraftKey(this.cleanUrl, isNewCardSlot) || this.draftKey;

        if (!this.problemUrl) {
            this.title = "Error: No URL provided";
            this.saveStatus = "Failed to load";
            if (this.onUpdate) {
                this.onUpdate({ title: this.title, saveStatus: this.saveStatus });
            }
            return;
        }

        this.url = this.problemUrl;

        try {
            if (typeof chrome === 'undefined' || !chrome.storage?.local) {
                Logger.warn('EditorManager', 'Browser extension storage unavailable in loadContent.');
                return;
            }

            chrome.storage.local.get(['fsrsCards', 'bookmarks', 'approachDrafts'], (result: any) => {
                try {
                    if (chrome.runtime?.lastError) {
                        Logger.error('EditorManager', `Storage get error in loadContent: ${chrome.runtime.lastError.message}`);
                        return;
                    }
                    const cards: Card[] = result?.fsrsCards || [];
                    const bookmarks: BookmarkEntry[] = result?.bookmarks || [];
                    const drafts: Record<string, DraftEntry | string> = result?.approachDrafts || {};

                    let card: Card | undefined;
                    if (!this.isDraftMode) {
                        if (this.cardId) {
                            card = cards.find((c: Card) => c.id === this.cardId);
                        }
                        if (!card && this.cleanUrl) {
                            card = cards.find((c: Card) => c.problemUrl && cleanUrl(c.problemUrl) === this.cleanUrl);
                        }
                    }

                    if (card) {
                        this.isCardExisting = true;
                        if (!this.cardId && card.id) this.cardId = card.id;
                        this.title = card.problemTitle || (card as Card & { title?: string }).title || "FSRS Insights";
                        this.approach = card.approach || "";
                        this.timeComplexity = (card as Card & { timeComplexity?: string }).timeComplexity || "";
                        this.spaceComplexity = (card as Card & { spaceComplexity?: string }).spaceComplexity || "";
                        this.triggerCue = card.triggerCue || "";
                        this.mentalModel = card.mentalModel || "";
                        this.plainSummary = card.plainSummary || "";
                        this.confusableCardIds = Array.isArray(card.confusableCardIds) ? [...card.confusableCardIds] : [];
                        const extCard = card as CardWithExtendedFields;
                        this.cardType = extCard.cardType || 'basic';
                        this.imageOcclusions = sanitizeImageOcclusionData(extCard.imageOcclusions);
                        this.saveStatus = "Loaded FSRS card";
                    } else {
                        this.isCardExisting = false;
                        const bookmark = bookmarks.find((b: BookmarkEntry) => b.url && cleanUrl(b.url) === this.cleanUrl);
                        this.title = (bookmark && bookmark.title) || this.getCleanDisplayUrl(this.problemUrl);

                        const targetDraftKey = this.draftKey || getDraftKey(this.cleanUrl);
                        const draftVal = drafts[targetDraftKey] ?? (!targetDraftKey.endsWith('::__new__') ? drafts[this.cleanUrl] : undefined);
                        let draftText = "";
                        let tc = "";
                        let sc = "";
                        let loadedTriggerCue = "";
                        let loadedMentalModel = "";
                        let loadedPlainSummary = "";
                        let loadedConfusables: string[] = [];
                        let loadedCardType: CardType = 'basic';
                        let loadedOcclusions: ImageOcclusionData | undefined;
                        if (draftVal) {
                            if (typeof draftVal === 'object' && draftVal !== null) {
                                draftText = draftVal.approach || "";
                                tc = draftVal.timeComplexity || "";
                                sc = draftVal.spaceComplexity || "";
                                loadedTriggerCue = draftVal.triggerCue || "";
                                loadedMentalModel = draftVal.mentalModel || "";
                                loadedPlainSummary = draftVal.plainSummary || "";
                                loadedConfusables = Array.isArray(draftVal.confusableCardIds) ? [...draftVal.confusableCardIds] : [];
                                loadedCardType = draftVal.cardType || 'basic';
                                loadedOcclusions = sanitizeImageOcclusionData(draftVal.imageOcclusions);
                            } else {
                                draftText = String(draftVal);
                            }
                        }
                        this.approach = draftText;
                        this.timeComplexity = tc;
                        this.spaceComplexity = sc;
                        this.triggerCue = loadedTriggerCue;
                        this.mentalModel = loadedMentalModel;
                        this.plainSummary = loadedPlainSummary;
                        this.confusableCardIds = loadedConfusables;
                        this.cardType = loadedCardType;
                        this.imageOcclusions = loadedOcclusions;
                        this.saveStatus = "Loaded draft notes";
                    }

                    if (this.onUpdate) {
                        this.onUpdate({
                            title: this.title,
                            approach: this.approach,
                            timeComplexity: this.timeComplexity,
                            spaceComplexity: this.spaceComplexity,
                            triggerCue: this.triggerCue,
                            mentalModel: this.mentalModel,
                            plainSummary: this.plainSummary,
                            confusableCardIds: this.confusableCardIds,
                            cardType: this.cardType,
                            imageOcclusions: this.imageOcclusions,
                            saveStatus: this.saveStatus,
                            url: this.problemUrl
                        });
                    }
                } catch (innerErr) {
                    Logger.error('EditorManager', 'Error populating editor content', { innerErr });
                }
            });
        } catch (err) {
            Logger.error('EditorManager', 'Failed to load storage in Editor loadContent', { err });
        }
    }

    bindEvents(): void { }

    /**
     * Persists current markdown text and complexity notes to `chrome.storage.local`.
     */
    saveContent(callback?: () => void): void {
        if (this.onSaveContent) {
            this.onSaveContent(callback);
            return;
        }

        try {
            if (typeof chrome === 'undefined' || !chrome.storage?.local) {
                Logger.warn('EditorManager', 'Browser extension storage unavailable in saveContent.');
                if (callback) callback();
                return;
            }

            const text = this.approach;
            const tc = this.timeComplexity.trim();
            const sc = this.spaceComplexity.trim();
            const resolvedTriggerCue = (this.triggerCue || '').trim();
            const resolvedMentalModel = (this.mentalModel || '').trim();
            const resolvedPlainSummary = (this.plainSummary || '').trim();
            const resolvedConfusables = Array.isArray(this.confusableCardIds) ? [...this.confusableCardIds] : [];
            const resolvedCardType: CardType = this.cardType || 'basic';
            const resolvedOcclusions = sanitizeImageOcclusionData(this.imageOcclusions);
            const targetDraftKey = this.draftKey || getDraftKey(this.cleanUrl);

            chrome.storage.local.get(['fsrsCards', 'approachDrafts'], (result: any) => {
                try {
                    if (chrome.runtime?.lastError) {
                        Logger.error('EditorManager', `Storage get error in saveContent: ${chrome.runtime.lastError.message}`);
                        if (callback) callback();
                        return;
                    }
                    if (this.isCardExisting) {
                        const cards: Card[] = result?.fsrsCards || [];
                        let index = -1;
                        if (this.cardId) {
                            index = cards.findIndex((c: Card) => c.id === this.cardId);
                        }
                        if (index === -1 && this.cleanUrl) {
                            index = cards.findIndex((c: Card) => c.problemUrl && cleanUrl(c.problemUrl) === this.cleanUrl);
                        }
                        if (index > -1) {
                            cards[index].approach = text;
                            cards[index].timeComplexity = tc;
                            cards[index].spaceComplexity = sc;
                            cards[index].triggerCue = resolvedTriggerCue;
                            cards[index].mentalModel = resolvedMentalModel;
                            cards[index].plainSummary = resolvedPlainSummary;
                            cards[index].confusableCardIds = resolvedConfusables;
                            const extCard = cards[index] as CardWithExtendedFields;
                            extCard.cardType = resolvedCardType;
                            if (resolvedOcclusions) {
                                extCard.imageOcclusions = resolvedOcclusions;
                            } else {
                                delete extCard.imageOcclusions;
                            }
                            chrome.storage.local.set({ fsrsCards: cards }, () => {
                                if (callback) callback();
                            });
                        } else {
                            if (callback) callback();
                        }
                    } else {
                        if (!targetDraftKey) {
                            if (callback) callback();
                            return;
                        }
                        updateApproachDrafts((drafts) => {
                            const existingDraft = drafts[targetDraftKey] ?? (!targetDraftKey.endsWith('::__new__') ? drafts[this.cleanUrl] : undefined);
                            const nextDraft: DraftEntry = (existingDraft && typeof existingDraft === 'object')
                                ? { ...existingDraft }
                                : {};
                            nextDraft.approach = text;
                            nextDraft.timeComplexity = tc;
                            nextDraft.spaceComplexity = sc;
                            nextDraft.triggerCue = resolvedTriggerCue;
                            nextDraft.mentalModel = resolvedMentalModel;
                            nextDraft.plainSummary = resolvedPlainSummary;
                            nextDraft.confusableCardIds = resolvedConfusables;
                            if (resolvedCardType !== 'basic') {
                                nextDraft.cardType = resolvedCardType;
                            } else {
                                delete nextDraft.cardType;
                            }
                            if (resolvedOcclusions) {
                                nextDraft.imageOcclusions = resolvedOcclusions;
                            } else {
                                delete nextDraft.imageOcclusions;
                            }
                            if (!targetDraftKey.endsWith('::__new__') && this.cleanUrl && this.cleanUrl !== targetDraftKey && drafts[this.cleanUrl] !== undefined) {
                                delete drafts[this.cleanUrl];
                            }
                            if (!hasMeaningfulDraftContent(nextDraft)) {
                                delete drafts[targetDraftKey];
                            } else {
                                drafts[targetDraftKey] = nextDraft;
                            }
                        }).then(() => {
                            if (callback) callback();
                        });
                    }
                } catch (innerErr) {
                    Logger.error('EditorManager', 'Error writing saveContent payload', { innerErr });
                    if (callback) callback();
                }
            });
        } catch (err) {
            Logger.error('EditorManager', 'Failed to execute saveContent', { err });
            if (callback) callback();
        }
    }

    /**
     * Normalizes a raw URL into a concise hostname + pathname string for interface display.
     */
    getCleanDisplayUrl(url: string): string {
        return normalizeDisplayUrl(url);
    }

    /**
     * Displays a brief status feedback toast in the editor view.
     */
    showToast(message: string): void {
        try {
            if (!this.onShowToast) {
                this.init();
            }
            if (this.onShowToast) {
                this.onShowToast(message);
            }
        } catch {
            // Ignore toast errors
        }
    }
}

export function initEditor(): void {
    try {
        const root = document.getElementById('root');
        if (root) {
            render(
                <ErrorBoundary name="EditorApp" fallbackTitle="Failed to load Problem Note Editor">
                    <EditorApp />
                </ErrorBoundary>,
                root
            );
        }
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : String(err);
        Logger.error('EditorManager', `Initialization failed: ${errorMessage}`, { err });
    }
}

if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initEditor);
    } else {
        initEditor();
    }
}

// Augment CommonJS exports to ensure test and module interoperability
if (typeof module !== 'undefined' && module.exports) {
    (module.exports as any).EditorManager = EditorManager;
    (module.exports as any).EditorHeader = EditorHeader;
    (module.exports as any).ComplexityInputs = ComplexityInputs;
    (module.exports as any).MarkdownViewer = MarkdownViewer;
    (module.exports as any).MarkdownPreview = MarkdownPreview;
    (module.exports as any).EditorFooter = EditorFooter;
    (module.exports as any).EditorToast = EditorToast;
    (module.exports as any).EditorWorkspace = EditorWorkspace;
    (module.exports as any).EditorApp = EditorApp;
}
