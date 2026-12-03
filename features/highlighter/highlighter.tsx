/**
 * @file features/highlighter/highlighter.tsx
 * @description In-page text selection highlighter, floating tooltip UI, and CSS Custom Highlights API manager.
 * Detects user text selections, displays anchored color swatch tooltips, manages note annotations,
 * links highlights to flashcard problem approaches, and restores highlight ranges across page sessions.
 * Migrated to Preact with TypeScript for modular, accessible tooltip UI rendering.
 * 
 * Context: Content script environment (injected into target web pages within the extension context).
 * 
 * Key Exports:
 * - `HighlighterState`: State interface managing in-memory marks, bookmarks, and tooltip timers.
 * - `HighlighterUtils`: Helper utilities interface for DOM range serialization and title extraction.
 * - `ApproachDraft`: Draft notes interface for uncommitted problem approaches.
 * - `Highlighter`: Main highlighter controller class managing DOM marks, tooltips, and storage persistence.
 * - `HighlighterTypeSelector`: Preact component for annotation type selection.
 * - `HighlighterSwatches`: Preact component for palette swatches and default color selection.
 * - `HighlighterColorPicker`: Preact component for native custom color picker.
 * - `HighlighterDeleteButton`: Preact component for highlight deletion.
 * - `HighlighterNotesSection`: Preact component for category and note annotations.
 * - `HighlighterTooltipView`: Preact container component for the floating highlighter tooltip.
 */

import { h, Fragment, render, ComponentChildren, VNode, JSX } from 'preact';
import { useState, useRef, useEffect } from 'preact/hooks';
import { flushSync } from 'preact/compat';
import { Logger } from '@common/logger';
import { ErrorBoundary } from '@common/ui/components/ErrorBoundary';
import { cleanUrl, normalizeDraftUrl, extractDraftBaseUrl, getMeaningfulDraftEntries, getDraftKey, updateApproachDrafts } from '@common/utils/cardUtils';
import { HighlightMark, DOMMeta, ExtensionSettings, BookmarkItem, Card } from '../../types/domain';
import { DEFAULT_EXTENSION_SETTINGS, DEFAULT_PALETTES, DEFAULT_HIGHLIGHT_COLOR } from '../common/constants';
import { Utils } from '../../content/utils';

const isExtensionContextValid = (): boolean =>
    typeof chrome !== 'undefined' && Boolean(chrome.runtime?.id);

function safeFlushSync(fn: () => void): void {
    try {
        flushSync(fn);
    } catch (_) {
        fn();
    }
}

/**
 * Shared in-memory highlighter state container.
 */
export interface HighlighterState {
    /** Active theme indicator ('light' | 'dark'). */
    currentTheme?: string;
    /** Identifier of the highlight mark currently hovered by the user cursor. */
    hoveredMarkId?: string | null;
    /** Timer reference to delay tooltip dismissal during mouse movement transitions. */
    hideTooltipTimer?: ReturnType<typeof setTimeout> | null;
    /** Extension layout preferences and active palette selections. */
    extensionSettings: ExtensionSettings;
    /** Collection of all saved text highlight annotations. */
    marks: HighlightMark[];
    /** Saved problem page bookmarks. */
    bookmarks: BookmarkItem[];
    /** Active live DOM Range references and colors for hover detection. */
    activeMarkRanges: Array<{ markId: string; range: Range; color: string }>;
    /** Optional cached study cards collection for approach linking. */
    cards?: Card[];
    /** Flag indicating whether the native color picker dialog is currently open. */
    isColorPickerOpen?: boolean;
    /** Cached range selection preserved while the color picker dialog is focused. */
    savedRange?: Range | null;
    /** Active mark ID being configured during creation mode. */
    activeCreationMarkId?: string | null;
    [key: string]: unknown;
}

/**
 * Utility functions required by the highlighter module.
 */
export interface HighlighterUtils {
    /** Serializes the DOM path coordinates of a given text boundary node. */
    getDOMMeta?: (node: Node | null, offset: number) => DOMMeta;
    /** Reconstructs a DOM Range from serialized start and end metadata coordinates. */
    restoreRangeFromMeta?: (meta: { startMeta?: DOMMeta; endMeta?: DOMMeta } | undefined, text: string) => Range | null;
    /** Injects custom CSS style rules for a specific color and annotation type. */
    ensureHighlightStyle?: (color: string, type: string) => string;
    /** Parses document title and DOM structure for clean problem titles. */
    getExtractedProblemTitle?: () => string;
    /** Resolves active page favicon URL. */
    getFaviconUrl?: () => string;
    /** Resolves active card ID from page DOM or null. */
    getActiveCardIdFromDOM?: () => string | null;
    /** Updates problem approach textarea value for specified card. */
    updateApproachAreaValue?: (cardId: string | null, value: string) => void;
    /** Cleans up floating symbols injected into the host page. */
    cleanFloatingSymbols?: () => void;
    /** Gets or creates the persistent host container element for the highlighter. */
    getOrCreateHighlighterHost?: () => HTMLElement;
    /** Removes the persistent host container element for the highlighter. */
    removeHighlighterHost?: () => void;
    [key: string]: unknown;
}

/**
 * Interface defining approach draft notes stored for problem pages.
 */
export interface ApproachDraft {
    /** Markdown explanation of the algorithmic solution. */
    approach?: string;
    /** Comma-separated topic tag list. */
    tags?: string;
    [key: string]: unknown;
}

// ─────────────────────────────────────────────────────────────────────────────
// PREACT UI COMPONENTS
// ─────────────────────────────────────────────────────────────────────────────

export interface HighlighterTypeSelectorProps {
    activeType?: string;
    onSelectType: (type: string) => void;
}

/**
 * Preact component for annotation type selection ('highlight' vs 'underline').
 */
export function HighlighterTypeSelector({ activeType = 'highlight', onSelectType }: HighlighterTypeSelectorProps): VNode {
    const [currentType, setCurrentType] = useState<string>(activeType);

    const handleSelect = (t: string) => {
        setCurrentType(t);
        onSelectType(t);
    };

    const types = ['highlight', 'underline'];

    return (
        <div
            className="algo-type-selector"
            role="radiogroup"
            aria-label="Highlight Type"
            style={{
                display: 'flex',
                width: '100%',
                marginBottom: '12px',
                borderRadius: '8px',
                overflow: 'hidden',
                border: '1px solid var(--w-border, #444)'
            }}
        >
            {types.map((t) => {
                const isActive = t === currentType;
                return (
                    <button
                        key={t}
                        type="button"
                        className="algo-type-btn"
                        role="radio"
                        aria-checked={isActive ? 'true' : 'false'}
                        tabIndex={isActive ? 0 : -1}
                        style={{
                            flex: '1',
                            padding: '8px 0',
                            fontSize: '12px',
                            fontWeight: '500',
                            cursor: 'pointer',
                            border: 'none',
                            outline: 'none',
                            background: isActive ? 'var(--w-primary-container, #3498db)' : 'var(--w-bg-dark, #333)',
                            color: isActive ? 'var(--w-on-primary-container, #fff)' : 'var(--w-text-med, #ccc)'
                        }}
                        onMouseDown={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            handleSelect(t);
                        }}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                handleSelect(t);
                            }
                        }}
                    >
                        {t.charAt(0).toUpperCase() + t.slice(1)}
                    </button>
                );
            })}
        </div>
    );
}

export interface HighlighterSwatchesProps {
    paletteColors: string[];
    defaultHighlightColor: string;
    currentColor: string | null;
    onSelectColor: (color: string) => void;
}

/**
 * Preact component for color swatches, including the default color swatch.
 */
export function HighlighterSwatches({
    paletteColors,
    defaultHighlightColor,
    currentColor,
    onSelectColor
}: HighlighterSwatchesProps): VNode {
    const handleSwatchKeyDown = (e: KeyboardEvent, color: string) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelectColor(color);
        } else if (e.key === 'ArrowRight') {
            e.preventDefault();
            const next = (e.currentTarget as HTMLElement).nextElementSibling as HTMLElement | null;
            if (next && typeof next.focus === 'function') next.focus();
        } else if (e.key === 'ArrowLeft') {
            e.preventDefault();
            const prev = (e.currentTarget as HTMLElement).previousElementSibling as HTMLElement | null;
            if (prev && typeof prev.focus === 'function') prev.focus();
        }
    };

    return (
        <Fragment>
            {paletteColors.map((color) => {
                const isActive = color === currentColor;
                return (
                    <div
                        key={color}
                        className={`algo-color-swatch ${isActive ? 'active' : ''}`}
                        role="button"
                        aria-label={`Highlight with color ${color}`}
                        title={`Color: ${color}`}
                        tabIndex={0}
                        style={{ background: color }}
                        onMouseDown={(e) => {
                            e.preventDefault();
                            onSelectColor(color);
                        }}
                        onKeyDown={(e) => handleSwatchKeyDown(e as unknown as KeyboardEvent, color)}
                    />
                );
            })}

            {/* Default Highlight Color Swatch */}
            <div
                className={`algo-color-swatch algo-default-swatch ${defaultHighlightColor === currentColor ? 'active' : ''}`}
                id="algo-default-color-swatch"
                role="button"
                aria-label={`Highlight with default color ${defaultHighlightColor}`}
                title={`Default Color: ${defaultHighlightColor}`}
                tabIndex={0}
                data-default-color={defaultHighlightColor}
                style={{ background: defaultHighlightColor }}
                onMouseDown={(e) => {
                    e.preventDefault();
                    onSelectColor(defaultHighlightColor);
                }}
                onKeyDown={(e) => handleSwatchKeyDown(e as unknown as KeyboardEvent, defaultHighlightColor)}
            />
        </Fragment>
    );
}

export interface HighlighterColorPickerProps {
    currentColor: string | null;
    defaultHighlightColor: string;
    onColorInput: (color: string) => void;
    onColorChange: (color: string) => void;
    onCacheSelection: () => void;
    onBlur: () => void;
}

/**
 * Preact component for the custom HTML color picker input.
 */
export function HighlighterColorPicker({
    currentColor,
    defaultHighlightColor,
    onColorInput,
    onColorChange,
    onCacheSelection,
    onBlur
}: HighlighterColorPickerProps): VNode {
    const pickerRef = useRef<HTMLInputElement>(null);
    const colorValue = currentColor || defaultHighlightColor || DEFAULT_HIGHLIGHT_COLOR;

    const handlePointerDown = (e: MouseEvent | PointerEvent) => {
        e.stopPropagation();
        onCacheSelection();
    };

    return (
        <input
            ref={pickerRef}
            type="color"
            id="algo-color-picker"
            aria-label="Custom highlight color"
            title="Custom Color Picker"
            value={colorValue}
            onPointerDown={handlePointerDown}
            onMouseDown={handlePointerDown}
            onClick={handlePointerDown}
            onPointerUp={(e) => e.stopPropagation()}
            onMouseUp={(e) => e.stopPropagation()}
            onInput={(e) => {
                const newColor = (e.target as HTMLInputElement).value;
                onColorInput(newColor);
            }}
            onChange={(e) => {
                const newColor = (e.target as HTMLInputElement).value;
                onColorChange(newColor);
            }}
            onBlur={onBlur}
        />
    );
}

export interface HighlighterDeleteButtonProps {
    onDelete: () => void;
}

/**
 * Preact component for deleting an existing highlight annotation.
 */
export function HighlighterDeleteButton({ onDelete }: HighlighterDeleteButtonProps): VNode {
    return (
        <div
            className="algo-delete-btn"
            role="button"
            aria-label="Delete Highlight"
            tabIndex={0}
            onMouseDown={(e) => {
                e.preventDefault();
                onDelete();
            }}
            onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onDelete();
                }
            }}
        >
            <svg className="svg-icon" viewBox="0 0 24 24" style={{ width: '14px', height: '14px' }}>
                <path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M10 11v6M14 11v6" />
            </svg>
        </div>
    );
}

export interface HighlighterNotesSectionProps {
    mark: HighlightMark | undefined;
    onSaveCategory: (category: string) => void;
    onSaveNote: (note: string) => void;
    onLinkCard: () => void;
    onCreateRetrievalCue?: () => void;
}

/**
 * Preact component for category selection, elaboration note annotation, card linking, and retrieval cue creation.
 */
export function HighlighterNotesSection({
    mark,
    onSaveCategory,
    onSaveNote,
    onLinkCard,
    onCreateRetrievalCue
}: HighlighterNotesSectionProps): VNode {
    const [isLinked, setIsLinked] = useState(false);
    const [isCueCreated, setIsCueCreated] = useState(false);
    const categories = ['', 'Key Insight', 'Gotcha', 'Edge Case', 'Pattern'];

    const handleLinkClick = () => {
        onLinkCard();
        safeFlushSync(() => {
            setIsLinked(true);
        });
        setTimeout(() => {
            safeFlushSync(() => {
                setIsLinked(false);
            });
        }, 1500);
    };

    const handleCreateCueClick = () => {
        if (!onCreateRetrievalCue) return;
        onCreateRetrievalCue();
        safeFlushSync(() => {
            setIsCueCreated(true);
        });
        setTimeout(() => {
            safeFlushSync(() => {
                setIsCueCreated(false);
            });
        }, 1500);
    };

    return (
        <div className="algo-note-section">
            <select
                className="algo-category-select"
                value={mark?.category || ''}
                onChange={(e) => onSaveCategory((e.target as HTMLSelectElement).value)}
            >
                {categories.map((cat) => (
                    <option key={cat} value={cat}>
                        {cat || 'No Category'}
                    </option>
                ))}
            </select>

            <input
                type="text"
                className="algo-note-input"
                placeholder="Rephrase in your own words / connect to a pattern..."
                aria-label="Rephrase in your own words / connect to a pattern"
                value={mark?.note || ''}
                maxLength={200}
                onInput={(e) => onSaveNote((e.target as HTMLInputElement).value)}
            />

            <button
                type="button"
                className="algo-link-btn"
                title="Link Highlight to Card"
                aria-label="Link Highlight to Card"
                onClick={handleLinkClick}
                style={isLinked ? { color: '#2ecc71' } : undefined}
            >
                {isLinked ? '✓' : (
                    <svg className="svg-icon" viewBox="0 0 24 24" style={{ width: '14px', height: '14px' }}>
                        <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                        <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                    </svg>
                )}
            </button>

            {onCreateRetrievalCue && (
                <button
                    type="button"
                    className="algo-cue-btn"
                    title="Create Retrieval Cue ({{c1::...}})"
                    aria-label="Create Retrieval Cue"
                    onClick={handleCreateCueClick}
                    style={{
                        fontSize: '11px',
                        padding: '4px 8px',
                        borderRadius: '6px',
                        border: '1px solid var(--w-border, #444)',
                        background: isCueCreated ? '#2ecc71' : 'var(--w-bg-dark, #2a2a2a)',
                        color: isCueCreated ? '#fff' : 'var(--w-text-med, #ddd)',
                        cursor: 'pointer',
                        whiteSpace: 'nowrap'
                    }}
                >
                    {isCueCreated ? '✓ Cue Added' : 'Create Retrieval Cue'}
                </button>
            )}
        </div>
    );
}

export interface HighlighterTooltipViewProps {
    existingMarkId: string | null;
    currentColor: string | null;
    activeType: string;
    paletteColors: string[];
    defaultHighlightColor: string;
    mark: HighlightMark | undefined;
    visible?: boolean;
    left?: number;
    top?: number;
    caretLeft?: number;
    isCaretBottom?: boolean;
    theme?: string;
    pickerOpen?: boolean;
    renderCount?: number;
    onSelectType: (type: string) => void;
    onSelectColor: (color: string) => void;
    onColorInput: (color: string) => void;
    onColorChange: (color: string) => void;
    onColorBlur: () => void;
    onCacheSelection: () => void;
    onDelete: () => void;
    onSaveCategory: (category: string) => void;
    onSaveNote: (note: string) => void;
    onLinkCard: () => void;
    onCreateRetrievalCue?: () => void;
}

/**
 * Preact container view rendering all sub-components inside the floating tooltip.
 */
export function HighlighterTooltipView(props: HighlighterTooltipViewProps): VNode {
    const isVisible = props.visible !== false;
    const tooltipStyle = `display: ${isVisible ? 'flex' : 'none'};${props.left !== undefined ? ` left: ${props.left}px;` : ''}${props.top !== undefined ? ` top: ${props.top}px;` : ''}${props.caretLeft !== undefined ? ` --tooltip-caret-left: ${props.caretLeft}px;` : ''} /* ${props.renderCount || 0} */;`;
    const classNames = [
        'algo-highlight-tooltip',
        props.isCaretBottom ? 'caret-bottom' : '',
        props.theme === 'light' ? 'light-theme' : ''
    ].filter(Boolean).join(' ');

    return (
        <div
            id="algo-highlight-tooltip"
            role="dialog"
            aria-label="Highlighter Options"
            className={classNames}
            style={tooltipStyle}
            data-picker-open={props.pickerOpen ? 'true' : undefined}
        >
            {!props.existingMarkId && (
                <HighlighterTypeSelector
                    activeType={props.activeType}
                    onSelectType={props.onSelectType}
                />
            )}

            <div
                style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    width: '100%',
                    flexWrap: 'wrap'
                }}
            >
                <HighlighterSwatches
                    paletteColors={props.paletteColors}
                    defaultHighlightColor={props.defaultHighlightColor}
                    currentColor={props.currentColor}
                    onSelectColor={props.onSelectColor}
                />

                <HighlighterColorPicker
                    currentColor={props.currentColor}
                    defaultHighlightColor={props.defaultHighlightColor}
                    onColorInput={props.onColorInput}
                    onColorChange={props.onColorChange}
                    onCacheSelection={props.onCacheSelection}
                    onBlur={props.onColorBlur}
                />

                {props.existingMarkId && (
                    <Fragment>
                        <div className="algo-tooltip-divider" />
                        <HighlighterDeleteButton onDelete={props.onDelete} />
                    </Fragment>
                )}
            </div>

            {props.existingMarkId && (
                <HighlighterNotesSection
                    mark={props.mark}
                    onSaveCategory={props.onSaveCategory}
                    onSaveNote={props.onSaveNote}
                    onLinkCard={props.onLinkCard}
                    onCreateRetrievalCue={props.onCreateRetrievalCue}
                />
            )}
        </div>
    );
}

// ─────────────────────────────────────────────────────────────────────────────
// HIGHLIGHTER CONTROLLER CLASS
// ─────────────────────────────────────────────────────────────────────────────

let currentActiveHighlighter: Highlighter | null = null;

/**
 * Controller for in-page text selection highlights, floating action tooltips, and CSS Custom Highlights.
 */
export class Highlighter {
    /** Shared state slice accessed by the highlighter. */
    state: HighlighterState;
    /** Content script utilities. */
    utils: HighlighterUtils;
    /** Flag tracking whether document pointer and keyboard listeners have been bound. */
    isHighlighterListenersBound: boolean = false;
    /** Active annotation type ('highlight' or 'underline') for new marks. */
    activeType: string = 'highlight';
    private boundPointerUpHandler: ((e: MouseEvent) => void) | null = null;
    private boundMouseMoveHandler: ((e: MouseEvent) => void) | null = null;
    private boundKeyUpHandler: ((e: KeyboardEvent) => void) | null = null;
    private mouseMoveRafId: number | null = null;
    private pendingMouseMoveEvent: { clientX: number; clientY: number; target: EventTarget | null } | null = null;
    /** Declarative state governing tooltip visibility, position, theme, and content. */
    tooltipState: {
        visible: boolean;
        left: number;
        top: number;
        caretLeft: number;
        isCaretBottom: boolean;
        existingMarkId: string | null;
        currentColor: string | null;
        theme: string;
        pickerOpen: boolean;
        renderCount?: number;
    };

    /**
     * Initializes the highlighter controller, attaching to `window.AlgoRecall.state` if available.
     */
    constructor() {
        currentActiveHighlighter = this;
        this.tooltipState = {
            visible: false,
            left: 0,
            top: 0,
            caretLeft: 20,
            isCaretBottom: false,
            existingMarkId: null,
            currentColor: null,
            theme: 'dark',
            pickerOpen: false,
            renderCount: 0
        };

        try {
            const win = window as unknown as {
                AlgoRecall?: {
                    state?: HighlighterState;
                    Utils?: HighlighterUtils;
                };
            };
            this.state = (win.AlgoRecall && win.AlgoRecall.state) ? win.AlgoRecall.state : {
                extensionSettings: { ...DEFAULT_EXTENSION_SETTINGS },
                marks: [],
                bookmarks: [],
                activeMarkRanges: [],
                hoveredMarkId: null,
                hideTooltipTimer: null,
                isColorPickerOpen: false,
                savedRange: null,
                activeCreationMarkId: null
            };
            this.utils = (win.AlgoRecall && win.AlgoRecall.Utils) ? win.AlgoRecall.Utils : {};
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Highlighter', `Error in Highlighter constructor: ${errorMessage}`, { err });
            this.state = {
                extensionSettings: { ...DEFAULT_EXTENSION_SETTINGS },
                marks: [],
                bookmarks: [],
                activeMarkRanges: [],
                hoveredMarkId: null,
                hideTooltipTimer: null,
                isColorPickerOpen: false,
                savedRange: null,
                activeCreationMarkId: null
            };
            this.utils = {};
        }
    }

    /**
     * Injects the floating tooltip element `#algo-highlight-tooltip` into `document.body`
     * and binds pointerup, mousemove, and keyboard selection events.
     * 
     * @returns {void}
     */
    createHighlighterUI(): void {
        try {
            currentActiveHighlighter = this;
            const host = (this.utils?.getOrCreateHighlighterHost || (Utils as any).getOrCreateHighlighterHost)?.();
            this.tooltipState.theme = this.state.currentTheme || 'dark';
            if (host) {
                this.renderTooltip();
            }

            if (this.isHighlighterListenersBound) return;

            this.bindEvents();
            this.isHighlighterListenersBound = true;
            Logger.debug('Highlighter', 'Highlighter UI created.');
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Highlighter', `Error creating highlighter UI: ${errorMessage}`, { err });
        }
    }

    /**
     * Removes the floating highlighter tooltip DOM element if present.
     * 
     * @returns {void}
     */
    removeHighlighterUI(): void {
        try {
            if (currentActiveHighlighter === this) {
                currentActiveHighlighter = null;
            }
            if (this.state.hideTooltipTimer) {
                clearTimeout(this.state.hideTooltipTimer);
                this.state.hideTooltipTimer = null;
            }
            if (this.mouseMoveRafId !== null && typeof cancelAnimationFrame === 'function') {
                cancelAnimationFrame(this.mouseMoveRafId);
                this.mouseMoveRafId = null;
            }
            this.pendingMouseMoveEvent = null;

            if (this.boundPointerUpHandler) {
                window.removeEventListener('pointerup', this.boundPointerUpHandler, true);
                this.boundPointerUpHandler = null;
            }
            if (this.boundMouseMoveHandler) {
                window.removeEventListener('mousemove', this.boundMouseMoveHandler);
                this.boundMouseMoveHandler = null;
            }
            if (this.boundKeyUpHandler) {
                window.removeEventListener('keyup', this.boundKeyUpHandler);
                this.boundKeyUpHandler = null;
            }
            this.isHighlighterListenersBound = false;

            const host = (this.utils?.getOrCreateHighlighterHost || (Utils as any).getOrCreateHighlighterHost)?.();
            if (host) {
                render(null, host);
            }
            (this.utils?.removeHighlighterHost || (Utils as any).removeHighlighterHost)?.();
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Highlighter', `Error removing highlighter UI: ${errorMessage}`, { err });
        }
    }

    /**
     * Binds text selection triggers (pointerup), hover detection across active highlights (mousemove),
     * and keyboard selection adjustments (keyup).
     * 
     * @returns {void}
     */
    bindEvents(): void {
        try {
            // 1. Text Selection Logic (For NEW highlights)
            this.boundPointerUpHandler = (e: MouseEvent) => {
                try {
                    if (currentActiveHighlighter !== this) return;
                    const showPopup = this.state.extensionSettings?.showMarkerPopup !== false;
                    if (!showPopup) return;

                    const isPickerOpen = Boolean(this.state.isColorPickerOpen || this.tooltipState.pickerOpen);
                    if (isPickerOpen) {
                        if (this.state.hideTooltipTimer) {
                            clearTimeout(this.state.hideTooltipTimer);
                            this.state.hideTooltipTimer = null;
                        }
                        return;
                    }

                    const target = e.target as HTMLElement | null;
                    if (target && typeof target.closest === 'function' && (target.closest('#algo-highlight-tooltip') || target.closest('#algo-fsrs-container'))) return;

                    const selection = window.getSelection();

                    if (!selection || selection.isCollapsed || selection.toString().trim() === '') {
                        if (this.state.hoveredMarkId === null) {
                            this.hideTooltip();
                        }
                        return;
                    }

                    this.state.hoveredMarkId = null;
                    if (this.state.hideTooltipTimer) {
                        clearTimeout(this.state.hideTooltipTimer);
                        this.state.hideTooltipTimer = null;
                    }

                    const range = selection.getRangeAt(0);

                    // Position tooltip anchored to end of text selection
                    const rects = range.getClientRects();
                    let lastRect = rects.length > 0 ? rects[rects.length - 1] : null;

                    if (!lastRect) {
                        const bounding = range.getBoundingClientRect();
                        if (bounding && (bounding.width > 0 || bounding.height > 0)) {
                            lastRect = bounding;
                        }
                    }

                    if (!lastRect) return;

                    this.renderTooltipColors(null, null);
                    this.positionTooltip(lastRect.right + window.scrollX, lastRect.bottom + window.scrollY, lastRect.top + window.scrollY);
                } catch (err) {
                    const errorMessage = err instanceof Error ? err.message : String(err);
                    Logger.error('Highlighter', `Error in pointerup event handler: ${errorMessage}`, { err });
                }
            };
            window.addEventListener('pointerup', this.boundPointerUpHandler, true);

            // 2. Hover Detection Logic (For EXISTING highlights)
            const processMouseMove = (evt: { clientX: number; clientY: number; target: EventTarget | null }) => {
                try {
                    if (currentActiveHighlighter !== this) return;
                    const showPopup = this.state.extensionSettings?.showMarkerPopup !== false;
                    if (!showPopup) return;

                    const isPickerOpen = Boolean(this.state.isColorPickerOpen || this.tooltipState.pickerOpen);
                    if (isPickerOpen) {
                        if (this.state.hideTooltipTimer) {
                            clearTimeout(this.state.hideTooltipTimer);
                            this.state.hideTooltipTimer = null;
                        }
                        return;
                    }

                    const target = evt.target as HTMLElement | null;
                    if (target && typeof target.closest === 'function' && (target.closest('#algo-highlight-tooltip') || target.closest('#algo-fsrs-container'))) {
                        if (this.state.hideTooltipTimer) {
                            clearTimeout(this.state.hideTooltipTimer);
                            this.state.hideTooltipTimer = null;
                        }
                        return;
                    }

                    const selection = window.getSelection();
                    if (selection && !selection.isCollapsed && selection.toString().trim() !== '') return;

                    let foundMark: { markId: string; range: Range; color: string } | null = null;
                    if (this.state.activeMarkRanges && this.state.activeMarkRanges.length > 0) {
                        for (const item of this.state.activeMarkRanges) {
                            const rects = item.range.getClientRects();
                            for (let i = 0; i < rects.length; i++) {
                                const r = rects[i];
                                if (evt.clientX >= r.left - 5 && evt.clientX <= r.right + 5 && evt.clientY >= r.top - 5 && evt.clientY <= r.bottom + 5) {
                                    foundMark = item;
                                    break;
                                }
                            }
                            if (foundMark) break;
                        }
                    }

                    if (foundMark) {
                        if (this.state.hideTooltipTimer) {
                            clearTimeout(this.state.hideTooltipTimer);
                            this.state.hideTooltipTimer = null;
                        }

                        if (this.state.hoveredMarkId !== foundMark.markId) {
                            this.state.hoveredMarkId = foundMark.markId;
                            this.renderTooltipColors(this.state.hoveredMarkId, foundMark.color);
                            const r = foundMark.range.getBoundingClientRect();
                            this.positionTooltip(evt.clientX + window.scrollX + 15, evt.clientY + window.scrollY, r.top + window.scrollY);
                        }
                    } else {
                        if (this.state.hoveredMarkId !== null && !this.state.hideTooltipTimer) {
                            this.state.hideTooltipTimer = setTimeout(() => {
                                try {
                                    this.state.hoveredMarkId = null;
                                    this.hideTooltip();
                                    this.state.hideTooltipTimer = null;
                                } catch (timerErr) {
                                    const errorMessage = timerErr instanceof Error ? timerErr.message : String(timerErr);
                                    Logger.error('Highlighter', `Error in hide tooltip timer: ${errorMessage}`, { timerErr });
                                }
                            }, 400);
                        }
                    }
                } catch (err) {
                    const errorMessage = err instanceof Error ? err.message : String(err);
                    Logger.error('Highlighter', `Error in mousemove event handler: ${errorMessage}`, { err });
                }
            };

            this.boundMouseMoveHandler = (e: MouseEvent) => {
                if (currentActiveHighlighter !== this) return;
                if ((!this.state.activeMarkRanges || this.state.activeMarkRanges.length === 0) && this.state.hoveredMarkId === null) {
                    return;
                }
                this.pendingMouseMoveEvent = { clientX: e.clientX, clientY: e.clientY, target: e.target };
                if (this.mouseMoveRafId !== null) return;
                if (typeof requestAnimationFrame === 'function') {
                    this.mouseMoveRafId = requestAnimationFrame(() => {
                        this.mouseMoveRafId = null;
                        const evt = this.pendingMouseMoveEvent;
                        this.pendingMouseMoveEvent = null;
                        if (evt) processMouseMove(evt);
                    });
                } else {
                    const evt = this.pendingMouseMoveEvent;
                    this.pendingMouseMoveEvent = null;
                    if (evt) processMouseMove(evt);
                }
            };
            window.addEventListener('mousemove', this.boundMouseMoveHandler);

            // Fallback for keyboard selection shifts
            this.boundKeyUpHandler = (e: KeyboardEvent) => {
                try {
                    if (currentActiveHighlighter !== this) return;
                    if (e.key === 'Shift' || e.key.startsWith('Arrow')) {
                        this.handleTextSelection();
                    }
                } catch (err) {
                    const errorMessage = err instanceof Error ? err.message : String(err);
                    Logger.error('Highlighter', `Error in keyup event handler: ${errorMessage}`, { err });
                }
            };
            window.addEventListener('keyup', this.boundKeyUpHandler);
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Highlighter', `Error binding events: ${errorMessage}`, { err });
        }
    }

    /**
     * Inspects current window text selection boundaries and anchors the floating highlighter tooltip.
     * 
     * @returns {void}
     */
    handleTextSelection(): void {
        try {
            if (this.state.isColorPickerOpen) return;
            const selection = window.getSelection();

            if (!selection || selection.isCollapsed || selection.toString().trim() === '') {
                if (!this.state.hoveredMarkId) {
                    this.hideTooltip();
                }
                return;
            }

            const showPopup = this.state.extensionSettings?.showMarkerPopup !== false;
            if (!showPopup) return;

            const range = selection.getRangeAt(0);
            const rects = range.getClientRects();
            let lastRect = rects.length > 0 ? rects[rects.length - 1] : null;
            if (!lastRect) {
                const bounding = range.getBoundingClientRect();
                if (bounding && (bounding.width > 0 || bounding.height > 0)) lastRect = bounding;
            }

            if (lastRect) {
                this.renderTooltipColors(null, null);
                this.positionTooltip(lastRect.right + window.scrollX, lastRect.bottom + window.scrollY, lastRect.top + window.scrollY);
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Highlighter', `Error in handleTextSelection: ${errorMessage}`, { err });
        }
    }

    /**
     * Calculates absolute screen coordinates for the floating tooltip, ensuring it stays within viewport
     * boundaries and flipping above the text range when bottom clearance is insufficient.
     * 
     * @param {HTMLElement | number} tooltipOrX - Floating tooltip container element or target horizontal coordinate.
     * @param {number} [xOrY] - Target horizontal or vertical coordinate.
     * @param {number} [yOrFallbackTop] - Target vertical or fallback top coordinate.
     * @param {number} [fallbackTop] - Alternate top coordinate for upward flipping.
     * @returns {void}
     */
    positionTooltip(
        tooltipOrX: HTMLElement | number,
        xOrY?: number,
        yOrFallbackTop?: number,
        fallbackTop?: number
    ): void {
        let x: number;
        let y: number;
        let fallback: number;
        let width = 200;
        let height = 40;

        if (typeof tooltipOrX === 'number') {
            x = tooltipOrX;
            y = xOrY || 0;
            fallback = yOrFallbackTop || 0;
            const tooltipEl = typeof document !== 'undefined' ? document.getElementById('algo-highlight-tooltip') : null;
            if (tooltipEl && typeof tooltipEl.getBoundingClientRect === 'function') {
                const rect = tooltipEl.getBoundingClientRect();
                if (rect.width > 0) width = rect.width;
                if (rect.height > 0) height = rect.height;
            }
        } else {
            if (tooltipOrX && typeof tooltipOrX.getBoundingClientRect === 'function') {
                const rect = tooltipOrX.getBoundingClientRect();
                if (rect.width > 0) width = rect.width;
                if (rect.height > 0) height = rect.height;
            }
            x = xOrY || 0;
            y = yOrFallbackTop || 0;
            fallback = fallbackTop || 0;
        }

        let left = x;
        let top = y;
        let isFlippedAbove = false;

        if (left + width > window.scrollX + window.innerWidth) {
            left = window.scrollX + window.innerWidth - width - 15;
        }
        if (left < window.scrollX + 5) left = window.scrollX + 5;

        if (top + height > window.scrollY + window.innerHeight) {
            top = fallback - height - 10;
            isFlippedAbove = true;
        }
        if (top < window.scrollY + 5) top = window.scrollY + 5;

        const relativeX = x - left;
        const caretLeft = Math.min(Math.max(relativeX, 16), width - 16);

        this.tooltipState = {
            ...this.tooltipState,
            visible: true,
            left,
            top,
            caretLeft,
            isCaretBottom: isFlippedAbove
        };
        this.renderTooltip();
    }

    /**
     * Dismisses the floating highlighter tooltip declaratively.
     */
    hideTooltip(): void {
        this.tooltipState = {
            ...this.tooltipState,
            visible: false
        };
        this.renderTooltip();
    }

    handleMouseMove(_e: MouseEvent): void {
        // Main mousemove handling is bound in bindEvents
    }

    /**
     * Renders palette color swatches, native color picker, type selector, and note editing forms
     * inside the floating tooltip. Adapts layout depending on whether creating a new or modifying an existing highlight.
     * 
     * @param {string | null} [existingMarkId=null] - Mark ID if editing an existing highlight.
     * @param {string | null} [currentColor=null] - Currently assigned hex color string.
     * @returns {void}
     */
    renderTooltipColors(existingMarkId: string | null = null, currentColor: string | null = null): void {
        try {
            if (this.state.isColorPickerOpen) return;
            this.tooltipState = {
                ...this.tooltipState,
                visible: true,
                existingMarkId,
                currentColor
            };
            this.renderTooltip();
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Highlighter', `Error in renderTooltipColors: ${errorMessage}`, { err });
        }
    }

    /**
     * Mounts or updates the Preact HighlighterTooltipView declaratively.
     */
    renderTooltip(): void {
        try {
            const host = (this.utils?.getOrCreateHighlighterHost || (Utils as any).getOrCreateHighlighterHost)?.();
            if (!host) return;

            this.tooltipState.renderCount = (this.tooltipState.renderCount || 0) + 1;

            const activeIndex = this.state.extensionSettings?.activePaletteIndex || 0;
            const activePalette = (this.state.extensionSettings?.palettes && this.state.extensionSettings.palettes.length > activeIndex)
                ? this.state.extensionSettings.palettes[activeIndex]
                : { colors: DEFAULT_PALETTES[0].colors };

            const paletteColors = activePalette.colors || [];
            const defaultHighlightColor = this.state.extensionSettings?.defaultHighlightColor || DEFAULT_HIGHLIGHT_COLOR;

            const existingMarkId = this.tooltipState.existingMarkId;
            const currentColor = this.tooltipState.currentColor;

            const existingMark = existingMarkId
                ? this.state.marks.find((m: HighlightMark) => (m.id || m.createdAt.toString()) === existingMarkId)
                : undefined;

            const handleSelectType = (typeVal: string) => {
                this.activeType = typeVal;
            };

            const handleSelectColor = (color: string) => {
                try {
                    if (existingMarkId) {
                        this.updateHighlightColor(existingMarkId, color);
                    } else {
                        this.saveHighlight(color, this.activeType);
                    }
                } catch (err) {
                    const errorMessage = err instanceof Error ? err.message : String(err);
                    Logger.error('Highlighter', `Error handling select color ${color}: ${errorMessage}`, { color, err });
                }
            };

            const handleColorInput = (newColor: string) => {
                try {
                    this.tooltipState.currentColor = newColor;
                    this.updateRecentColors(newColor);

                    if (existingMarkId) {
                        this.updateHighlightColor(existingMarkId, newColor);
                    } else if (this.state.activeCreationMarkId) {
                        this.updateHighlightColor(this.state.activeCreationMarkId, newColor);
                    } else {
                        this.saveHighlight(newColor, this.activeType);
                    }
                    this.renderTooltip();
                } catch (err) {
                    const errorMessage = err instanceof Error ? err.message : String(err);
                    Logger.error('Highlighter', `Error in custom color picker input: ${errorMessage}`, { err });
                }
            };

            const handleColorChange = (newColor: string) => {
                try {
                    setTimeout(() => {
                        this.state.isColorPickerOpen = false;
                        this.tooltipState.pickerOpen = false;
                        this.state.savedRange = null;
                        this.state.activeCreationMarkId = null;
                        if (!existingMarkId) {
                            this.hideTooltip();
                            const selection = window.getSelection();
                            if (selection) selection.removeAllRanges();
                        } else {
                            this.renderTooltipColors(existingMarkId, newColor);
                        }
                    }, 50);
                } catch (err) {
                    const errorMessage = err instanceof Error ? err.message : String(err);
                    Logger.error('Highlighter', `Error in picker change handler: ${errorMessage}`, { err });
                }
            };

            const handleCacheSelection = () => {
                const selection = window.getSelection();
                if (selection && !selection.isCollapsed && selection.rangeCount > 0) {
                    this.state.savedRange = selection.getRangeAt(0).cloneRange();
                }
                this.state.isColorPickerOpen = true;
                this.tooltipState.pickerOpen = true;
                if (this.state.hideTooltipTimer) {
                    clearTimeout(this.state.hideTooltipTimer);
                    this.state.hideTooltipTimer = null;
                }
            };

            const handleColorBlur = () => {
                setTimeout(() => {
                    if (document.activeElement?.id !== 'algo-color-picker') {
                        this.state.isColorPickerOpen = false;
                        this.tooltipState.pickerOpen = false;
                        this.state.savedRange = null;
                        this.state.activeCreationMarkId = null;
                        this.renderTooltip();
                    }
                }, 250);
            };

            const handleDelete = () => {
                try {
                    if (existingMarkId) {
                        this.deleteHighlight(existingMarkId);
                    }
                } catch (err) {
                    const errorMessage = err instanceof Error ? err.message : String(err);
                    Logger.error('Highlighter', `Error handling delete button click: ${errorMessage}`, { existingMarkId, err });
                }
            };

            const handleSaveCategory = (category: string) => {
                if (existingMarkId) this.saveMarkCategory(existingMarkId, category);
            };

            const handleSaveNote = (noteText: string) => {
                if (existingMarkId) this.saveMarkNote(existingMarkId, noteText);
            };

            const handleLinkCard = () => {
                if (existingMarkId) this.linkHighlightToCard(existingMarkId);
            };

            const handleCreateRetrievalCue = () => {
                if (existingMarkId) this.createRetrievalCue(existingMarkId);
            };

            safeFlushSync(() => {
                render(
                    <ErrorBoundary name="HighlighterTooltipView" compact fallbackTitle="Highlighter unavailable">
                        <HighlighterTooltipView
                            renderCount={this.tooltipState.renderCount}
                            visible={this.tooltipState.visible}
                            left={this.tooltipState.left}
                            top={this.tooltipState.top}
                            caretLeft={this.tooltipState.caretLeft}
                            isCaretBottom={this.tooltipState.isCaretBottom}
                            theme={this.tooltipState.theme}
                            pickerOpen={this.tooltipState.pickerOpen}
                            existingMarkId={existingMarkId}
                            currentColor={currentColor}
                            activeType={this.activeType}
                            paletteColors={paletteColors}
                            defaultHighlightColor={defaultHighlightColor}
                            mark={existingMark}
                            onSelectType={handleSelectType}
                            onSelectColor={handleSelectColor}
                            onColorInput={handleColorInput}
                            onColorChange={handleColorChange}
                            onColorBlur={handleColorBlur}
                            onCacheSelection={handleCacheSelection}
                            onDelete={handleDelete}
                            onSaveCategory={handleSaveCategory}
                            onSaveNote={handleSaveNote}
                            onLinkCard={handleLinkCard}
                            onCreateRetrievalCue={handleCreateRetrievalCue}
                        />
                    </ErrorBoundary>,
                    host
                );
            });
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Highlighter', `Error rendering highlighter tooltip: ${errorMessage}`, { err });
        }
    }

    /**
     * Updates the category tag (e.g. 'Key Insight', 'Gotcha', 'Edge Case') for a saved highlight.
     * 
     * @param {string} markId - ID of the target highlight mark.
     * @param {string} category - Selected category string.
     * @returns {void}
     */
    saveMarkCategory(markId: string, category: string): void {
        try {
            const markIndex = this.state.marks.findIndex((m: HighlightMark) => (m.id || m.createdAt.toString()) === markId);
            if (markIndex > -1) {
                this.state.marks[markIndex].category = category;
                if (isExtensionContextValid() && chrome.storage?.local) {
                    chrome.storage.local.set({ marks: this.state.marks });
                }
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Highlighter', `Error saving mark category for ${markId}: ${errorMessage}`, { markId, category, err });
        }
    }

    /**
     * Appends a formatted snippet derived from a highlight mark to the active
     * card's approach notes or unsaved draft notes in storage.
     *
     * @param {string} markId - ID of the highlight to append.
     * @param {(mark: HighlightMark) => string} buildSnippet - Formatter producing the snippet to append.
     * @param {string} notificationTitle - Notification title shown on success.
     * @param {string} cardMessage - Notification body when appended to a saved card.
     * @param {string} draftMessage - Notification body when appended to an unsaved draft.
     * @returns {void}
     */
    private appendSnippetToActiveCardOrDraft(
        markId: string,
        buildSnippet: (mark: HighlightMark) => string,
        notificationTitle: string,
        cardMessage: string,
        draftMessage: string
    ): void {
        try {
            const mark = this.state.marks.find((m: HighlightMark) => (m.id || m.createdAt.toString()) === markId);
            if (!mark) return;

            const clean = cleanUrl(window.location.href);
            const appendText = buildSnippet(mark);

            if (!isExtensionContextValid() || !chrome.storage?.local) return;
            chrome.storage.local.get(['fsrsCards', 'approachDrafts'], (result: { fsrsCards?: Card[]; approachDrafts?: Record<string, ApproachDraft | string> }) => {
                try {
                    const lastError = typeof chrome !== 'undefined' ? chrome.runtime?.lastError : undefined;
                    if (lastError) {
                        const errorMessage = lastError.message || String(lastError);
                        Logger.error('Highlighter', `Storage error fetching cards for linking: ${errorMessage}`, { error: lastError });
                        return;
                    }

                    const cards: Card[] = result.fsrsCards || [];
                    const drafts = result.approachDrafts || {};
                    const win = window as unknown as {
                        AlgoRecall?: {
                            orchestrator?: { tracker?: { activeCardId?: string | null; refreshWidgetState?: () => void } };
                            trackerInstance?: { activeCardId?: string | null; refreshWidgetState?: () => void };
                            Notifier?: { showPageNotification: (title: string, message: string, type?: string) => void };
                        };
                    };

                    const tracker = win.AlgoRecall?.orchestrator?.tracker || win.AlgoRecall?.trackerInstance;
                    const trackerActiveId = tracker?.activeCardId;
                    const domActiveId = (this.utils?.getActiveCardIdFromDOM ? this.utils.getActiveCardIdFromDOM() : null) || (Utils as any).getActiveCardIdFromDOM?.() || null;
                    const activeId = trackerActiveId || domActiveId;

                    const pageCards = cards.filter((c: Card) => cleanUrl(c.problemUrl) === clean);
                    let targetCard: Card | null = null;
                    let isNewDraft = false;

                    if (activeId === '__new__') {
                        isNewDraft = true;
                    } else if (activeId) {
                        targetCard = cards.find((c: Card) => c.id === activeId) || null;
                    }

                    if (!isNewDraft && !targetCard && pageCards.length > 0) {
                        targetCard = pageCards[0];
                    }

                    if (targetCard) {
                        const approach = targetCard.approach || '';
                        targetCard.approach = (approach + appendText).trim();

                        if (this.state.cards) {
                            const stateCard = (this.state.cards as Card[]).find((c: Card) => c.id === targetCard!.id);
                            if (stateCard) stateCard.approach = targetCard.approach;
                        }

                        if (!isExtensionContextValid() || !chrome.storage?.local) return;
                        chrome.storage.local.set({ fsrsCards: cards }, () => {
                            try {
                                const setLastError = typeof chrome !== 'undefined' ? chrome.runtime?.lastError : undefined;
                                if (setLastError) {
                                    const errorMessage = setLastError.message || String(setLastError);
                                    Logger.error('Highlighter', `Storage set error saving targetCard approach: ${errorMessage}`, { error: setLastError });
                                    return;
                                }

                                (this.utils?.updateApproachAreaValue || (Utils as any).updateApproachAreaValue)?.(targetCard!.id, targetCard!.approach || '');

                                if (win.AlgoRecall?.Notifier) {
                                    win.AlgoRecall.Notifier.showPageNotification(notificationTitle, cardMessage, 'test');
                                }
                            } catch (setCbErr) {
                                const errorMessage = setCbErr instanceof Error ? setCbErr.message : String(setCbErr);
                                Logger.error('Highlighter', `Error in storage set callback for card link: ${errorMessage}`, { setCbErr });
                            }
                        });
                    } else {
                        let nextApproach = '';
                        const draftKey = getDraftKey(clean, isNewDraft);
                        updateApproachDrafts((currentDrafts) => {
                            const rawDraft = currentDrafts[draftKey] ?? (!isNewDraft ? currentDrafts[clean] : undefined);
                            let draft: ApproachDraft;
                            if (!rawDraft) {
                                draft = { approach: '', tags: '' };
                            } else if (typeof rawDraft === 'string') {
                                draft = { approach: rawDraft, tags: '' };
                            } else {
                                draft = { ...rawDraft };
                            }

                            draft.approach = ((draft.approach || '') + appendText).trim();
                            nextApproach = draft.approach;
                            if (!isNewDraft && clean !== draftKey && currentDrafts[clean] !== undefined) {
                                delete currentDrafts[clean];
                            }
                            currentDrafts[draftKey] = draft;
                        }).then(() => {
                            try {
                                (this.utils?.updateApproachAreaValue || (Utils as any).updateApproachAreaValue)?.(null, nextApproach);

                                if (win.AlgoRecall?.Notifier) {
                                    win.AlgoRecall.Notifier.showPageNotification(notificationTitle, draftMessage, 'test');
                                }
                            } catch (draftCbErr) {
                                const errorMessage = draftCbErr instanceof Error ? draftCbErr.message : String(draftCbErr);
                                Logger.error('Highlighter', `Error in storage set callback for draft link: ${errorMessage}`, { draftCbErr });
                            }
                        });
                    }
                } catch (getInnerErr) {
                    const errorMessage = getInnerErr instanceof Error ? getInnerErr.message : String(getInnerErr);
                    Logger.error('Highlighter', `Error inside storage get callback for linkHighlightToCard: ${errorMessage}`, { getInnerErr });
                }
            });
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Highlighter', `Error linking highlight ${markId} to card: ${errorMessage}`, { markId, err });
        }
    }

    /**
     * Appends the selected highlight snippet (and any attached note) into the active FSRS problem
     * card's approach notes or unsaved draft notes in storage.
     * 
     * @param {string} markId - ID of the highlight to link.
     * @returns {void}
     */
    linkHighlightToCard(markId: string): void {
        this.appendSnippetToActiveCardOrDraft(
            markId,
            (mark) => {
                const prefix = mark.category ? `**${mark.category}:** ` : '';
                return `\n\n> ${prefix}${mark.text}` + (mark.note ? `\n> *Note: ${mark.note}*` : '');
            },
            'Highlight Linked',
            'Highlight appended to active FSRS card approach.',
            'Highlight appended to active unsaved card draft.'
        );
    }

    /**
     * Converts a highlight and its elaboration note into a `{{c1::...}}` cloze
     * retrieval cue appended to the active card's approach or unsaved draft.
     *
     * @param {string} markId - ID of the highlight to convert into a retrieval cue.
     * @returns {void}
     */
    createRetrievalCue(markId: string): void {
        this.appendSnippetToActiveCardOrDraft(
            markId,
            (mark) => {
                const categoryPrefix = mark.category ? `[${mark.category}] ` : '';
                const cuePrompt = mark.note ? `${categoryPrefix}${mark.note}\n` : categoryPrefix;
                return `\n\n**Retrieval Cue:** ${cuePrompt}{{c1::${mark.text}}}`;
            },
            'Retrieval Cue Added',
            'Cloze retrieval cue appended to active FSRS card approach.',
            'Cloze retrieval cue appended to active unsaved card draft.'
        );
    }

    /**
     * Caches recently used custom color selections in `extensionSettings.recentColors`.
     * 
     * @param {string} newColor - Hex color code.
     * @returns {void}
     */
    updateRecentColors(newColor: string): void {
        try {
            if (!this.state.extensionSettings || !this.state.extensionSettings.palettes) {
                this.state.extensionSettings = JSON.parse(JSON.stringify(DEFAULT_EXTENSION_SETTINGS));
            }
            this.state.extensionSettings.defaultHighlightColor = newColor;
            const recent = this.state.extensionSettings.recentColors || [];
            this.state.extensionSettings.recentColors = [newColor, ...recent.filter((c: string) => c !== newColor)].slice(0, 4);
            if (isExtensionContextValid() && chrome.storage?.local) {
                chrome.storage.local.set({ extensionSettings: this.state.extensionSettings });
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Highlighter', `Error updating recent colors with ${newColor}: ${errorMessage}`, { newColor, err });
        }
    }

    /**
     * Alias method triggering `saveHighlight`.
     * 
     * @param {string} color - Hex color code.
     * @param {string} [type='highlight'] - Annotation style type.
     * @returns {void}
     */
    createHighlight(color: string, type: string = 'highlight'): void {
        try {
            this.saveHighlight(color, type);
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Highlighter', `Error creating highlight: ${errorMessage}`, { color, type, err });
        }
    }

    /**
     * Serializes the active text selection or cached range coordinates into a new `HighlightMark` record,
     * updates bookmarks and page content snapshots, persists to storage, and activates DOM highlights.
     * 
     * @param {string} color - Hex color code for the highlight.
     * @param {string} [type='highlight'] - Visual style ('highlight' or 'underline').
     * @returns {void}
     */
    saveHighlight(color: string, type: string = 'highlight'): void {
        try {
            const selection = window.getSelection();
            let range: Range | null = null;
            let text = '';

            if (selection && !selection.isCollapsed && selection.rangeCount > 0) {
                range = selection.getRangeAt(0);
                text = selection.toString();
            } else if (this.state.savedRange) {
                range = this.state.savedRange;
                text = range.toString();
            }

            if (!range || !text || text.trim() === '') return;

            const cleanUrl = window.location.href.split('?')[0].split('#')[0];
            const timestamp = Date.now();

            const startMeta = this.utils.getDOMMeta ? this.utils.getDOMMeta(range.startContainer, range.startOffset) : undefined;
            const endMeta = this.utils.getDOMMeta ? this.utils.getDOMMeta(range.endContainer, range.endOffset) : undefined;

            const newMark: HighlightMark = {
                id: `mark_${timestamp}_${Math.random().toString(36).substr(2, 5)}`,
                createdAt: timestamp,
                url: cleanUrl,
                text: text,
                color: color,
                type: type,
                note: '',
                highlightSource: { startMeta, endMeta }
            };

            if (!this.state.marks) this.state.marks = [];
            this.state.marks.push(newMark);
            if (this.state.isColorPickerOpen) {
                this.state.activeCreationMarkId = newMark.id;
            }

            if (!this.state.bookmarks) this.state.bookmarks = [];
            if (!this.state.bookmarks.find((b: BookmarkItem) => b.url === cleanUrl)) {
                const problemTitle = this.utils.getExtractedProblemTitle ? this.utils.getExtractedProblemTitle() : document.title;
                const favIconUrl = (this.utils && typeof this.utils.getFaviconUrl === 'function')
                    ? this.utils.getFaviconUrl()
                    : ((Utils as any).getFaviconUrl ? (Utils as any).getFaviconUrl() : '');
                this.state.bookmarks.push({
                    url: cleanUrl,
                    title: problemTitle,
                    meta: favIconUrl ? { favIconUrl } : undefined
                });
            }

            if (isExtensionContextValid() && chrome.storage?.local) {
                chrome.storage.local.set({
                    marks: this.state.marks,
                    bookmarks: this.state.bookmarks
                });
            }

            const isPickerOpen = Boolean(this.state.isColorPickerOpen || this.tooltipState.pickerOpen);
            if (!isPickerOpen) this.hideTooltip();
            if (selection && !isPickerOpen) {
                selection.removeAllRanges();
            }

            this.applyHighlightsForCurrentPage();
            Logger.info('Highlighter', `Created new highlight with color: ${color}`);
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Highlighter', `Failed saving highlight: ${errorMessage}`, { color, type, err });
        }
    }

    /**
     * Modifies the color of an existing highlight mark and updates the CSS highlight representation.
     * 
     * @param {string} markId - Identifier of the target highlight mark.
     * @param {string} newColor - New hex color code.
     * @returns {void}
     */
    updateHighlightColor(markId: string, newColor: string): void {
        try {
            const markIndex = this.state.marks.findIndex((m: HighlightMark) => (m.id || m.createdAt.toString()) === markId);
            if (markIndex > -1) {
                this.state.marks[markIndex].color = newColor;
                if (isExtensionContextValid() && chrome.storage?.local) {
                    chrome.storage.local.set({ marks: this.state.marks });
                }
                this.applyHighlightsForCurrentPage();
                if (!this.state.isColorPickerOpen) {
                    this.renderTooltipColors(markId, newColor);
                }
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Highlighter', `Error updating highlight color for ${markId}: ${errorMessage}`, { markId, newColor, err });
        }
    }

    /**
     * Deletes a highlight mark from extension storage and clears its CSS highlight overlay.
     * Prunes the corresponding `BookmarkItem` when zero marks remain for that URL and no
     * meaningful `approachDrafts` entry exists for it (preserving bookmarks used as a title
     * fallback by `drafts.tsx` / `editor.tsx`).
     * 
     * @param {string} markId - ID of the mark to delete.
     * @returns {void}
     */
    deleteHighlight(markId: string): void {
        try {
            if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local || !chrome.runtime || !chrome.runtime.id) {
                Logger.warn('Highlighter', 'Extension context invalidated. Cannot delete highlight mark.');
                return;
            }
            Logger.debug('Highlighter', `Deleting highlight ID: ${markId}`);
            const deletedMark = this.state.marks.find((m: HighlightMark) => (m.id || m.createdAt.toString()) === markId);
            this.state.marks = this.state.marks.filter((m: HighlightMark) => (m.id || m.createdAt.toString()) !== markId);

            const targetCleanUrl = deletedMark?.url ? cleanUrl(deletedMark.url) : '';
            const hasRemainingMarks = targetCleanUrl
                ? this.state.marks.some((m: HighlightMark) => cleanUrl(m.url) === targetCleanUrl)
                : true;
            const hasMatchingBookmark = Boolean(
                targetCleanUrl &&
                Array.isArray(this.state.bookmarks) &&
                this.state.bookmarks.some((b: BookmarkItem) => cleanUrl(b.url) === targetCleanUrl)
            );

            if (!hasRemainingMarks && hasMatchingBookmark && deletedMark?.url) {
                const targetDraftUrl = normalizeDraftUrl(deletedMark.url);
                chrome.storage.local.get(['approachDrafts'], (result: { approachDrafts?: Record<string, unknown> }) => {
                    try {
                        if (chrome.runtime?.lastError) {
                            chrome.storage.local.set({ marks: this.state.marks });
                            return;
                        }
                        const hasActiveDraft = getMeaningfulDraftEntries(result?.approachDrafts).some(
                            ([draftKey]) => extractDraftBaseUrl(draftKey) === targetDraftUrl
                        );
                        if (!hasActiveDraft && Array.isArray(this.state.bookmarks)) {
                            this.state.bookmarks = this.state.bookmarks.filter(
                                (b: BookmarkItem) => cleanUrl(b.url) !== targetCleanUrl
                            );
                            chrome.storage.local.set({
                                marks: this.state.marks,
                                bookmarks: this.state.bookmarks
                            });
                        } else {
                            chrome.storage.local.set({ marks: this.state.marks });
                        }
                    } catch (storageErr) {
                        const errorMessage = storageErr instanceof Error ? storageErr.message : String(storageErr);
                        Logger.error('Highlighter', `Error pruning bookmark for ${markId}: ${errorMessage}`, { markId, err: storageErr });
                        chrome.storage.local.set({ marks: this.state.marks });
                    }
                });
            } else {
                chrome.storage.local.set({ marks: this.state.marks });
            }

            this.hideTooltip();
            this.state.hoveredMarkId = null;
            this.applyHighlightsForCurrentPage();
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Highlighter', `Error deleting highlight ${markId}: ${errorMessage}`, { markId, err });
        }
    }

    /**
     * Saves user note text attached to a specific highlight mark.
     * 
     * @param {string} markId - ID of the mark.
     * @param {string} noteText - Note content string.
     * @returns {void}
     */
    saveMarkNote(markId: string, noteText: string): void {
        try {
            if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local || !chrome.runtime || !chrome.runtime.id) {
                Logger.warn('Highlighter', 'Extension context invalidated. Cannot save mark note.');
                return;
            }
            const markIndex = this.state.marks.findIndex((m: HighlightMark) => (m.id || m.createdAt.toString()) === markId);
            if (markIndex > -1) {
                this.state.marks[markIndex].note = noteText.trim();
                chrome.storage.local.set({ marks: this.state.marks });
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Highlighter', `Error saving note for mark ${markId}: ${errorMessage}`, { markId, err });
        }
    }

    /**
     * Queries all saved marks for the active URL, deserializes their DOM tree ranges,
     * registers CSS style rules, and renders annotations via the CSS Custom Highlights API.
     * 
     * @returns {void}
     */
    applyHighlightsForCurrentPage(): void {
        try {
            if (typeof CSS === 'undefined' || !('highlights' in CSS)) {
                Logger.warn('Highlighter', 'CSS Custom Highlights API not supported in this browser.');
                return;
            }

            Logger.time('Highlighter', 'applyHighlightsForCurrentPage');

            const cleanUrl = window.location.href.split('?')[0].split('#')[0];
            const pageMarks = this.state.marks.filter((m: HighlightMark) => m.url === cleanUrl);

            (CSS as unknown as { highlights: { clear(): void; set(name: string, highlight: unknown): void } }).highlights.clear();

            (this.utils?.cleanFloatingSymbols || (Utils as any).cleanFloatingSymbols)?.();

            const highlightsByColor: Record<string, Range[]> = {};
            this.state.activeMarkRanges = [];

            pageMarks.forEach((mark: HighlightMark) => {
                try {
                    const range = this.utils.restoreRangeFromMeta ? this.utils.restoreRangeFromMeta(mark.highlightSource, mark.text) : null;
                    if (range) {
                        const targetId = mark.id || mark.createdAt.toString();
                        this.state.activeMarkRanges.push({ markId: targetId, range: range, color: mark.color });

                        const type = mark.type || 'highlight';
                        const colorName = this.utils.ensureHighlightStyle ? this.utils.ensureHighlightStyle(mark.color, type) : mark.color;

                        if (!highlightsByColor[colorName]) highlightsByColor[colorName] = [];
                        highlightsByColor[colorName].push(range);
                    }
                } catch (markErr) {
                    const errorMessage = markErr instanceof Error ? markErr.message : String(markErr);
                    Logger.error('Highlighter', `Error restoring range for mark: ${errorMessage}`, { mark, markErr });
                }
            });

            for (const [colorName, ranges] of Object.entries(highlightsByColor)) {
                try {
                    const WindowHighlight = (window as unknown as { Highlight: new (...ranges: Range[]) => unknown }).Highlight;
                    (CSS as unknown as { highlights: { set(name: string, highlight: unknown): void } }).highlights.set(colorName, new WindowHighlight(...ranges));
                } catch (cssErr) {
                    const errorMessage = cssErr instanceof Error ? cssErr.message : String(cssErr);
                    Logger.error('Highlighter', `Error setting CSS highlight for ${colorName}: ${errorMessage}`, { colorName, cssErr });
                }
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Highlighter', `Error applying highlights for current page: ${errorMessage}`, { err });
        } finally {
            try {
                Logger.timeEnd('Highlighter', 'applyHighlightsForCurrentPage');
            } catch (timeErr) {
                // Ignore timer end error if time wasn't started
            }
        }
    }
}

try {
    const win = window as unknown as { AlgoRecall: { Highlighter?: typeof Highlighter } };
    win.AlgoRecall = win.AlgoRecall || {};
    win.AlgoRecall.Highlighter = Highlighter;
} catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    Logger.error('Highlighter', `Error attaching Highlighter to window.AlgoRecall: ${errorMessage}`, { err });
}

// Augment CommonJS exports to preserve backward compatibility for tests and callers
if (typeof module !== 'undefined' && module.exports) {
    (module.exports as any).Highlighter = Highlighter;
    (module.exports as any).HighlighterTooltipView = HighlighterTooltipView;
    (module.exports as any).HighlighterTypeSelector = HighlighterTypeSelector;
    (module.exports as any).HighlighterSwatches = HighlighterSwatches;
    (module.exports as any).HighlighterColorPicker = HighlighterColorPicker;
    (module.exports as any).HighlighterDeleteButton = HighlighterDeleteButton;
    (module.exports as any).HighlighterNotesSection = HighlighterNotesSection;
}
