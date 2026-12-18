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
import { useState, useRef, useEffect, useLayoutEffect } from 'preact/hooks';
import { flushSync } from 'preact/compat';
import { Logger } from '@common/logger';
import { ErrorBoundary } from '@common/ui/components/ErrorBoundary';
import { cleanUrl, normalizeDraftUrl, extractDraftBaseUrl, getMeaningfulDraftEntries, getDraftKey, updateApproachDrafts, generateCardId } from '@common/utils/cardUtils';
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

    useEffect(() => {
        setCurrentType(activeType);
    }, [activeType]);

    const handleSelect = (t: string) => {
        setCurrentType(t);
        onSelectType(t);
    };

    const types: Array<{ id: 'highlight' | 'underline'; label: string }> = [
        { id: 'highlight', label: 'Highlight' },
        { id: 'underline', label: 'Underline' }
    ];

    return (
        <div
            className="algo-type-selector"
            role="group"
            aria-label="Highlight Type"
        >
            {types.map(({ id, label }) => {
                const isActive = id === currentType;
                return (
                    <button
                        key={id}
                        type="button"
                        className={`algo-type-btn${isActive ? ' active' : ''}`}
                        aria-pressed={isActive ? 'true' : 'false'}
                        aria-label={label}
                        title={label}
                        onMouseDown={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            handleSelect(id);
                        }}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                handleSelect(id);
                            }
                        }}
                    >
                        {id === 'highlight' ? (
                            <svg className="svg-icon" viewBox="0 0 24 24" aria-hidden="true">
                                <path d="m9 11-6 6v3h9l3-3" />
                                <path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4" />
                            </svg>
                        ) : (
                            <svg className="svg-icon" viewBox="0 0 24 24" aria-hidden="true">
                                <path d="M6 4v6a6 6 0 0 0 12 0V4" />
                                <line x1="4" y1="20" x2="20" y2="20" />
                            </svg>
                        )}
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
    const [showAllColors, setShowAllColors] = useState(false);
    const maxInlineColors = 5;
    const hasOverflow = paletteColors.length > maxInlineColors;
    const visibleColors = hasOverflow && !showAllColors
        ? paletteColors.slice(0, maxInlineColors)
        : paletteColors;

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
        <div className="algo-swatches-group" role="group" aria-label="Highlight colors">
            {visibleColors.map((color) => {
                const isActive = color === currentColor;
                return (
                    <button
                        key={color}
                        type="button"
                        className={`algo-color-swatch ${isActive ? 'active' : ''}`}
                        aria-label={`Highlight with color ${color}`}
                        aria-pressed={isActive ? 'true' : 'false'}
                        title={`Color: ${color}`}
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
            <button
                type="button"
                className={`algo-color-swatch algo-default-swatch ${defaultHighlightColor === currentColor ? 'active' : ''}`}
                id="algo-default-color-swatch"
                aria-label={`Highlight with default color ${defaultHighlightColor}`}
                aria-pressed={defaultHighlightColor === currentColor ? 'true' : 'false'}
                title={`Default Color: ${defaultHighlightColor}`}
                data-default-color={defaultHighlightColor}
                style={{ background: defaultHighlightColor }}
                onMouseDown={(e) => {
                    e.preventDefault();
                    onSelectColor(defaultHighlightColor);
                }}
                onKeyDown={(e) => handleSwatchKeyDown(e as unknown as KeyboardEvent, defaultHighlightColor)}
            />

            {hasOverflow && (
                <button
                    type="button"
                    className="algo-swatches-more-btn"
                    aria-label={showAllColors ? 'Show fewer colors' : 'Show more colors'}
                    aria-expanded={showAllColors ? 'true' : 'false'}
                    title={showAllColors ? 'Fewer colors' : 'More colors'}
                    onMouseDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        safeFlushSync(() => {
                            setShowAllColors((prev) => !prev);
                        });
                    }}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            safeFlushSync(() => {
                                setShowAllColors((prev) => !prev);
                            });
                        }
                    }}
                >
                    {showAllColors ? '−' : '+'}
                </button>
            )}
        </div>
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
            title="Custom Color"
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
        <button
            type="button"
            className="algo-delete-btn"
            aria-label="Delete Highlight"
            title="Delete Highlight"
            onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onDelete();
            }}
            onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onDelete();
            }}
            onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onDelete();
                }
            }}
        >
            <svg className="svg-icon" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M10 11v6M14 11v6" />
            </svg>
        </button>
    );
}

export interface HighlighterNotesSectionProps {
    mark: HighlightMark | undefined;
    onSaveCategory: (category: string) => void;
    onSaveNote: (note: string) => void;
    onLinkCard: () => void;
    onCreateRetrievalCue?: () => void;
    onEnsureMarkCreated?: () => string | null;
    onClampPosition?: (width: number, height: number) => void;
}

/**
 * Preact component for category selection, elaboration note annotation, and card linking.
 */
export function HighlighterNotesSection({
    mark,
    onSaveCategory,
    onSaveNote,
    onLinkCard
}: HighlighterNotesSectionProps): VNode {
    const [isLinked, setIsLinked] = useState(false);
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

    return (
        <div className="algo-note-section">
            <div className="algo-note-row">
                <select
                    className="algo-category-select"
                    aria-label="Highlight category"
                    value={mark?.category || ''}
                    onChange={(e) => onSaveCategory((e.target as HTMLSelectElement).value)}
                >
                    {categories.map((cat) => (
                        <option key={cat} value={cat}>
                            {cat || 'Tag'}
                        </option>
                    ))}
                </select>

                <button
                    type="button"
                    className={`algo-link-btn${isLinked ? ' is-done' : ''}`}
                    title="Link Highlight to Card"
                    aria-label="Link Highlight to Card"
                    onClick={handleLinkClick}
                >
                    {isLinked ? '✓' : (
                        <svg className="svg-icon" viewBox="0 0 24 24" aria-hidden="true">
                            <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                            <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                        </svg>
                    )}
                </button>
            </div>

            <input
                type="text"
                className="algo-note-input"
                placeholder="Add a brief note or pattern..."
                aria-label="Rephrase in your own words / connect to a pattern"
                value={mark?.note || ''}
                maxLength={200}
                onInput={(e) => onSaveNote((e.target as HTMLInputElement).value)}
            />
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
    onEnsureMarkCreated?: () => string | null;
    onClampPosition?: (width: number, height: number) => void;
}

/**
 * Preact container view rendering a compact floating toolbar pill with progressive disclosure.
 */
export function HighlighterTooltipView(props: HighlighterTooltipViewProps): VNode {
    const isVisible = props.visible !== false;
    const [notesOpen, setNotesOpen] = useState(false);
    const [copied, setCopied] = useState(false);
    const [cueAdded, setCueAdded] = useState(false);
    const [statusAnnouncement, setStatusAnnouncement] = useState('');
    const prevMarkIdRef = useRef<string | null>(props.existingMarkId);

    useEffect(() => {
        const prevMarkId = prevMarkIdRef.current;
        prevMarkIdRef.current = props.existingMarkId;
        if (!isVisible) {
            setNotesOpen(false);
            setCopied(false);
            setCueAdded(false);
        } else if (prevMarkId !== null && prevMarkId !== props.existingMarkId) {
            setNotesOpen(false);
            setCopied(false);
            setCueAdded(false);
        }
    }, [isVisible, props.existingMarkId]);

    const hasDrawer = Boolean(notesOpen);
    const hasNoteContent = Boolean(props.mark?.note || props.mark?.category);
    const tooltipRef = useRef<HTMLDivElement>(null);

    const handleToggleNotes = () => {
        const nextOpen = !notesOpen;
        if (nextOpen && !props.existingMarkId && props.onEnsureMarkCreated) {
            props.onEnsureMarkCreated();
        }
        safeFlushSync(() => {
            setNotesOpen(nextOpen);
        });
    };

    const handleBarCreateCue = () => {
        if (!props.onCreateRetrievalCue) return;
        if (!props.existingMarkId && props.onEnsureMarkCreated) {
            props.onEnsureMarkCreated();
        }
        props.onCreateRetrievalCue();
        safeFlushSync(() => {
            setCueAdded(true);
            setStatusAnnouncement('Retrieval cue added');
        });
        setTimeout(() => {
            safeFlushSync(() => {
                setCueAdded(false);
            });
        }, 1500);
    };

    const handleCopyMarkText = async () => {
        const text = props.mark?.text;
        if (!text) return;
        try {
            if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(text);
                setCopied(true);
                setStatusAnnouncement('Highlighted text copied');
                setTimeout(() => setCopied(false), 1500);
            }
        } catch {
            setStatusAnnouncement('Copy failed');
        }
    };

    const handleBarKeyDown = (e: KeyboardEvent) => {
        if (typeof HTMLElement !== 'undefined' && 'focusGroup' in HTMLElement.prototype) return;
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft' && e.key !== 'Home' && e.key !== 'End') return;
        const bar = e.currentTarget as HTMLElement | null;
        if (!bar) return;
        const items: HTMLElement[] = [];
        const collectFocusable = (node: Element) => {
            for (const child of Array.from(node.children)) {
                if ((child.tagName === 'BUTTON' || child.tagName === 'INPUT') && !child.hasAttribute('disabled')) {
                    items.push(child as HTMLElement);
                } else if (child.children.length > 0) {
                    collectFocusable(child);
                }
            }
        };
        collectFocusable(bar);
        const activeIdx = items.indexOf(document.activeElement as HTMLElement);
        if (activeIdx === -1) return;
        e.preventDefault();
        let nextIdx = activeIdx;
        if (e.key === 'ArrowRight') nextIdx = (activeIdx + 1) % items.length;
        else if (e.key === 'ArrowLeft') nextIdx = (activeIdx - 1 + items.length) % items.length;
        else if (e.key === 'Home') nextIdx = 0;
        else if (e.key === 'End') nextIdx = items.length - 1;
        items[nextIdx]?.focus();
    };

    useLayoutEffect(() => {
        if (!isVisible || !tooltipRef.current || !props.onClampPosition) return;
        const rect = tooltipRef.current.getBoundingClientRect();
        const effectiveWidth = Math.max(rect.width, tooltipRef.current.scrollWidth || 0);
        const effectiveHeight = Math.max(rect.height, tooltipRef.current.scrollHeight || 0);
        if (effectiveWidth <= 0 || effectiveHeight <= 0) return;
        const viewportWidth = (typeof document !== 'undefined' && document.documentElement?.clientWidth)
            ? document.documentElement.clientWidth
            : window.innerWidth;
        const viewportHeight = (typeof document !== 'undefined' && document.documentElement?.clientHeight)
            ? document.documentElement.clientHeight
            : window.innerHeight;
        const margin = 8;
        if (
            rect.left + effectiveWidth > viewportWidth - margin ||
            rect.left < margin ||
            rect.top + effectiveHeight > viewportHeight - margin ||
            rect.top < margin
        ) {
            props.onClampPosition(effectiveWidth, effectiveHeight);
        }
    }, [isVisible, hasDrawer, props.existingMarkId, props.left, props.top]);
    const tooltipStyle = `display: ${isVisible ? 'flex' : 'none'};${props.left !== undefined ? ` left: ${props.left}px;` : ''}${props.top !== undefined ? ` top: ${props.top}px;` : ''}${props.caretLeft !== undefined ? ` --tooltip-caret-left: ${props.caretLeft}px;` : ''} /* ${props.renderCount || 0} */;`;
    const classNames = [
        'algo-highlight-tooltip',
        props.isCaretBottom ? 'caret-bottom' : '',
        props.theme === 'light' ? 'light-theme' : '',
        hasDrawer ? 'has-drawer' : ''
    ].filter(Boolean).join(' ');

    return (
        <div
            ref={tooltipRef}
            id="algo-highlight-tooltip"
            role="toolbar"
            {...({ focusgroup: 'toolbar wrap' } as Record<string, string>)}
            aria-label="Highlight actions"
            className={classNames}
            style={tooltipStyle}
            data-picker-open={props.pickerOpen ? 'true' : undefined}
        >
            <div className="algo-tooltip-bar" onKeyDown={(e) => handleBarKeyDown(e as unknown as KeyboardEvent)}>
                {!props.existingMarkId && (
                    <Fragment>
                        <HighlighterTypeSelector
                            activeType={props.activeType}
                            onSelectType={props.onSelectType}
                        />
                        <span className="algo-tooltip-divider" role="separator" aria-orientation="vertical" />
                    </Fragment>
                )}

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

                <span className="algo-tooltip-divider" role="separator" aria-orientation="vertical" />

                {props.existingMarkId && props.mark?.text && (
                    <button
                        type="button"
                        className={`algo-tooltip-icon-btn algo-copy-btn${copied ? ' is-done' : ''}`}
                        aria-label="Copy highlighted text"
                        title={copied ? 'Copied' : 'Copy text'}
                        onMouseDown={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            void handleCopyMarkText();
                        }}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                void handleCopyMarkText();
                            }
                        }}
                    >
                        {copied ? (
                            <svg className="svg-icon" viewBox="0 0 24 24" aria-hidden="true">
                                <polyline points="20 6 9 17 4 12" />
                            </svg>
                        ) : (
                            <svg className="svg-icon" viewBox="0 0 24 24" aria-hidden="true">
                                <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                            </svg>
                        )}
                    </button>
                )}

                <button
                    type="button"
                    className={`algo-tooltip-icon-btn algo-note-toggle-btn${notesOpen ? ' active' : ''}${props.existingMarkId && hasNoteContent ? ' has-content' : ''}`}
                    aria-label={props.existingMarkId ? 'Edit note' : 'Add note'}
                    aria-expanded={notesOpen ? 'true' : 'false'}
                    title={props.existingMarkId ? 'Edit Note' : 'Add Note'}
                    onMouseDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        handleToggleNotes();
                    }}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            handleToggleNotes();
                        }
                    }}
                >
                    {props.existingMarkId ? (
                        <svg className="svg-icon" viewBox="0 0 24 24" aria-hidden="true">
                            <path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                            <path d="M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z" />
                        </svg>
                    ) : (
                        <svg className="svg-icon" viewBox="0 0 24 24" aria-hidden="true">
                            <path d="M15.5 3H5a2 2 0 0 0-2 2v14c0 1.1.9 2 2 2h14a2 2 0 0 0 2-2V8.5L15.5 3Z" />
                            <path d="M15 3v6h6" />
                            <path d="M12 12v6" />
                            <path d="M9 15h6" />
                        </svg>
                    )}
                </button>

                {props.onCreateRetrievalCue && (
                    <button
                        type="button"
                        className={`algo-bar-cue-btn${cueAdded ? ' is-done' : ''}`}
                        aria-label="Create Retrieval Cue"
                        title="Create Retrieval Cue ({{c1::...}})"
                        onMouseDown={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            handleBarCreateCue();
                        }}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                handleBarCreateCue();
                            }
                        }}
                    >
                        <span className="algo-tooltip-btn-label">{cueAdded ? '✓ Cue Added' : '+ Cue'}</span>
                    </button>
                )}

                {props.existingMarkId && (
                    <HighlighterDeleteButton onDelete={props.onDelete} />
                )}
            </div>

            {hasDrawer && (
                <div className="algo-note-drawer">
                    <HighlighterNotesSection
                        mark={props.mark}
                        onSaveCategory={props.onSaveCategory}
                        onSaveNote={props.onSaveNote}
                        onLinkCard={props.onLinkCard}
                    />
                </div>
            )}

            <span className="algo-visually-hidden" role="status" aria-live="polite">
                {statusAnnouncement}
            </span>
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
    private boundKeyUpHandler: ((e: KeyboardEvent) => void) | null = null;
    private boundKeyDownHandler: ((e: KeyboardEvent) => void) | null = null;
    private boundScrollHandler: (() => void) | null = null;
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
            if (this.boundPointerUpHandler) {
                window.removeEventListener('pointerup', this.boundPointerUpHandler, true);
                this.boundPointerUpHandler = null;
            }
            if (this.boundKeyUpHandler) {
                window.removeEventListener('keyup', this.boundKeyUpHandler);
                this.boundKeyUpHandler = null;
            }
            if (this.boundKeyDownHandler) {
                window.removeEventListener('keydown', this.boundKeyDownHandler);
                this.boundKeyDownHandler = null;
            }
            if (this.boundScrollHandler) {
                window.removeEventListener('scroll', this.boundScrollHandler);
                this.boundScrollHandler = null;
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

    private isEditableTarget(target: EventTarget | null): boolean {
        const el = target as HTMLElement | null;
        if (!el || typeof el.closest !== 'function') return false;
        if (el.closest('#algo-highlight-tooltip')) return false;
        const tag = el.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
        return Boolean(el.isContentEditable || el.closest('[contenteditable="true"]'));
    }

    private findMarkAtPoint(clientX: number, clientY: number): { markId: string; range: Range; color: string } | null {
        if (!this.state.activeMarkRanges || this.state.activeMarkRanges.length === 0) return null;
        for (const item of this.state.activeMarkRanges) {
            const rects = item.range.getClientRects();
            for (let i = 0; i < rects.length; i++) {
                const r = rects[i];
                if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
                    return item;
                }
            }
        }
        return null;
    }

    /**
     * Binds text selection triggers (pointerup), click-to-edit on existing highlights,
     * keyboard selection/Escape dismissal, and scroll dismissal.
     * 
     * @returns {void}
     */
    bindEvents(): void {
        try {
            // 1. Text Selection & Click-on-Mark Logic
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

                    if (this.isEditableTarget(target)) {
                        this.state.hoveredMarkId = null;
                        this.hideTooltip();
                        return;
                    }

                    const selection = window.getSelection();

                    if (!selection || selection.isCollapsed || selection.toString().trim() === '') {
                        const clickedMark = this.findMarkAtPoint(e.clientX, e.clientY);
                        if (clickedMark) {
                            this.state.hoveredMarkId = clickedMark.markId;
                            this.renderTooltipColors(clickedMark.markId, clickedMark.color);
                            const rects = typeof clickedMark.range.getClientRects === 'function'
                                ? Array.from(clickedMark.range.getClientRects())
                                : [];
                            const hitRect = rects.find((rect) =>
                                e.clientX >= rect.left &&
                                e.clientX <= rect.right &&
                                e.clientY >= rect.top &&
                                e.clientY <= rect.bottom
                            );
                            const r = hitRect || clickedMark.range.getBoundingClientRect();
                            const tooltipEl = typeof document !== 'undefined' ? document.getElementById('algo-highlight-tooltip') : null;
                            const tooltipWidth = tooltipEl?.getBoundingClientRect().width || 300;
                            const anchorX = e.clientX > 0 ? e.clientX - tooltipWidth / 2 : (r.width > 0 ? r.left : 0);
                            const anchorBottom = r.height > 0 ? r.bottom : e.clientY;
                            const anchorTop = r.height > 0 ? r.top : e.clientY;
                            this.positionTooltip(anchorX + window.scrollX, anchorBottom + window.scrollY + 6, anchorTop + window.scrollY);
                            return;
                        }

                        this.state.hoveredMarkId = null;
                        this.hideTooltip();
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
                    this.positionTooltip(lastRect.left + window.scrollX, lastRect.bottom + window.scrollY + 6, lastRect.top + window.scrollY);
                } catch (err) {
                    const errorMessage = err instanceof Error ? err.message : String(err);
                    Logger.error('Highlighter', `Error in pointerup event handler: ${errorMessage}`, { err });
                }
            };
            window.addEventListener('pointerup', this.boundPointerUpHandler, true);

            // 2. Keyboard selection shifts
            this.boundKeyUpHandler = (e: KeyboardEvent) => {
                try {
                    if (currentActiveHighlighter !== this) return;
                    if (this.isEditableTarget(e.target)) return;
                    if (e.key === 'Shift' || e.key.startsWith('Arrow')) {
                        this.handleTextSelection();
                    }
                } catch (err) {
                    const errorMessage = err instanceof Error ? err.message : String(err);
                    Logger.error('Highlighter', `Error in keyup event handler: ${errorMessage}`, { err });
                }
            };
            window.addEventListener('keyup', this.boundKeyUpHandler);

            // 3. Escape key dismissal
            this.boundKeyDownHandler = (e: KeyboardEvent) => {
                try {
                    if (currentActiveHighlighter !== this) return;
                    if (e.key === 'Escape' && this.tooltipState.visible) {
                        this.state.hoveredMarkId = null;
                        this.state.isColorPickerOpen = false;
                        this.tooltipState.pickerOpen = false;
                        this.hideTooltip();
                    }
                } catch (err) {
                    const errorMessage = err instanceof Error ? err.message : String(err);
                    Logger.error('Highlighter', `Error in keydown event handler: ${errorMessage}`, { err });
                }
            };
            window.addEventListener('keydown', this.boundKeyDownHandler);

            // 4. Scroll dismissal (unless picker or tooltip input is focused)
            this.boundScrollHandler = () => {
                try {
                    if (currentActiveHighlighter !== this) return;
                    if (!this.tooltipState.visible) return;
                    const isPickerOpen = Boolean(this.state.isColorPickerOpen || this.tooltipState.pickerOpen);
                    if (isPickerOpen) return;
                    const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
                    if (activeEl && typeof activeEl.closest === 'function' && activeEl.closest('#algo-highlight-tooltip')) {
                        return;
                    }
                    this.state.hoveredMarkId = null;
                    this.hideTooltip();
                } catch (err) {
                    const errorMessage = err instanceof Error ? err.message : String(err);
                    Logger.error('Highlighter', `Error in scroll event handler: ${errorMessage}`, { err });
                }
            };
            window.addEventListener('scroll', this.boundScrollHandler, { passive: true });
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
                this.positionTooltip(lastRect.left + window.scrollX, lastRect.bottom + window.scrollY + 6, lastRect.top + window.scrollY);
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
        let width = 300;
        let height = 110;

        if (typeof tooltipOrX === 'number') {
            x = tooltipOrX;
            y = xOrY || 0;
            fallback = yOrFallbackTop || 0;
            if (!this.tooltipState.visible) {
                this.tooltipState = { ...this.tooltipState, visible: true };
                this.renderTooltip();
            }
            const tooltipEl = typeof document !== 'undefined' ? document.getElementById('algo-highlight-tooltip') : null;
            if (tooltipEl && typeof tooltipEl.getBoundingClientRect === 'function') {
                const rect = tooltipEl.getBoundingClientRect();
                const measuredWidth = Math.max(rect.width, tooltipEl.scrollWidth || 0);
                const measuredHeight = Math.max(rect.height, tooltipEl.scrollHeight || 0);
                if (measuredWidth > 0) width = measuredWidth;
                if (measuredHeight > 0) height = measuredHeight;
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

        const margin = 8;
        const viewportWidth = (typeof document !== 'undefined' && document.documentElement?.clientWidth)
            ? document.documentElement.clientWidth
            : window.innerWidth;
        const viewportHeight = (typeof document !== 'undefined' && document.documentElement?.clientHeight)
            ? document.documentElement.clientHeight
            : window.innerHeight;
        const minLeft = window.scrollX + margin;
        const maxLeft = Math.max(minLeft, window.scrollX + viewportWidth - width - margin);
        const left = Math.min(Math.max(x, minLeft), maxLeft);

        let top = y;
        let isFlippedAbove = false;

        if (top + height > window.scrollY + viewportHeight - margin) {
            top = fallback - height - margin;
            isFlippedAbove = true;
        }
        const minTop = window.scrollY + margin;
        const maxTop = Math.max(minTop, window.scrollY + viewportHeight - height - margin);
        top = Math.min(Math.max(top, minTop), maxTop);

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

            const handleEnsureMarkCreated = (): string | null => {
                if (this.tooltipState.existingMarkId) {
                    return this.tooltipState.existingMarkId;
                }
                const color = this.tooltipState.currentColor || defaultHighlightColor;
                return this.saveHighlight(color, this.activeType, { keepTooltipOpen: true });
            };

            const handleSaveCategory = (category: string) => {
                const targetMarkId = this.tooltipState.existingMarkId || handleEnsureMarkCreated();
                if (targetMarkId) this.saveMarkCategory(targetMarkId, category);
            };

            const handleSaveNote = (noteText: string) => {
                const targetMarkId = this.tooltipState.existingMarkId || handleEnsureMarkCreated();
                if (targetMarkId) this.saveMarkNote(targetMarkId, noteText);
            };

            const handleLinkCard = () => {
                const targetMarkId = this.tooltipState.existingMarkId || handleEnsureMarkCreated();
                if (targetMarkId) this.linkHighlightToCard(targetMarkId);
            };

            const handleCreateRetrievalCue = () => {
                const targetMarkId = this.tooltipState.existingMarkId || handleEnsureMarkCreated();
                if (targetMarkId) this.createRetrievalCue(targetMarkId);
            };

            const handleClampPosition = (width: number, height: number) => {
                const margin = 8;
                const viewportWidth = (typeof document !== 'undefined' && document.documentElement?.clientWidth)
                    ? document.documentElement.clientWidth
                    : window.innerWidth;
                const viewportHeight = (typeof document !== 'undefined' && document.documentElement?.clientHeight)
                    ? document.documentElement.clientHeight
                    : window.innerHeight;
                const minLeft = window.scrollX + margin;
                const maxLeft = Math.max(minLeft, window.scrollX + viewportWidth - width - margin);
                const minTop = window.scrollY + margin;
                const maxTop = Math.max(minTop, window.scrollY + viewportHeight - height - margin);
                const nextLeft = Math.min(Math.max(this.tooltipState.left ?? minLeft, minLeft), maxLeft);
                const nextTop = Math.min(Math.max(this.tooltipState.top ?? minTop, minTop), maxTop);
                if (nextLeft !== this.tooltipState.left || nextTop !== this.tooltipState.top) {
                    this.tooltipState = {
                        ...this.tooltipState,
                        left: nextLeft,
                        top: nextTop
                    };
                    this.renderTooltip();
                }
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
                            onEnsureMarkCreated={handleEnsureMarkCreated}
                            onClampPosition={handleClampPosition}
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
        try {
            const clean = cleanUrl(window.location.href);
            const mark = this.state.marks?.find((m: HighlightMark) => m.id === markId);
            if (!mark) return;

            const categoryPrefix = mark.category ? `[${mark.category}] ` : '';
            const cuePrompt = mark.note ? `${categoryPrefix}${mark.note}\n` : categoryPrefix;
            const cueText = `\n\n**Retrieval Cue:** ${cuePrompt}{{c1::${mark.text}}}`;

            if (!isExtensionContextValid() || !chrome.storage?.local) return;
            chrome.storage.local.get(['fsrsCards'], (result: { fsrsCards?: Card[] }) => {
                try {
                    const lastError = typeof chrome !== 'undefined' ? chrome.runtime?.lastError : undefined;
                    if (lastError) {
                        const errorMessage = lastError.message || String(lastError);
                        Logger.error('Highlighter', `Storage error fetching cards for retrieval cue: ${errorMessage}`, { error: lastError });
                        return;
                    }

                    const cards: Card[] = Array.isArray(result.fsrsCards) ? [...result.fsrsCards] : [];
                    const win = window as unknown as {
                        AlgoRecall?: {
                            state?: {
                                cards?: Card[];
                                scheduler?: {
                                    createCard?: (title: string, url: string, difficulty: string, approach: string, tags?: string[]) => Card;
                                };
                            };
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
                    const selectedCard = activeId && activeId !== '__new__'
                        ? cards.find((c: Card) => c.id === activeId) || null
                        : null;

                    let targetClozeCard: Card | null = null;
                    let createdNewCard = false;

                    if (selectedCard && selectedCard.cardType === 'cloze') {
                        targetClozeCard = selectedCard;
                    } else {
                        targetClozeCard = pageCards.find((c: Card) => c.cardType === 'cloze') || null;
                    }

                    if (targetClozeCard) {
                        targetClozeCard.approach = ((targetClozeCard.approach || '') + cueText).trim();
                        if (this.state.cards) {
                            const stateCard = (this.state.cards as Card[]).find((c: Card) => c.id === targetClozeCard!.id);
                            if (stateCard) stateCard.approach = targetClozeCard.approach;
                        }
                    } else {
                        createdNewCard = true;
                        const problemTitle = (this.utils?.getExtractedProblemTitle ? this.utils.getExtractedProblemTitle() : null)
                            || (Utils as any).getExtractedProblemTitle?.()
                            || document.title
                            || clean;
                        const schedulerCreate = win.AlgoRecall?.state?.scheduler?.createCard;
                        const now = Date.now();
                        const newCard: Card = typeof schedulerCreate === 'function'
                            ? schedulerCreate.call(win.AlgoRecall?.state?.scheduler, problemTitle, clean, '', cueText.trim(), [])
                            : {
                                id: generateCardId(),
                                problemTitle,
                                problemUrl: clean,
                                approach: cueText.trim(),
                                tags: [],
                                due: now,
                                stability: 0,
                                difficulty: 0,
                                elapsed_days: 0,
                                scheduled_days: 0,
                                learning_steps: 0,
                                reps: 0,
                                lapses: 0,
                                state: 0,
                                last_review: null,
                                historyLog: []
                            };
                        if (!newCard.id) newCard.id = generateCardId();
                        newCard.cardType = 'cloze';
                        cards.push(newCard);
                        targetClozeCard = newCard;

                        if (win.AlgoRecall?.state?.cards) {
                            win.AlgoRecall.state.cards.push(newCard);
                        }
                    }

                    if (tracker && targetClozeCard) {
                        tracker.activeCardId = targetClozeCard.id;
                    }

                    chrome.storage.local.set({ fsrsCards: cards }, () => {
                        try {
                            const setLastError = typeof chrome !== 'undefined' ? chrome.runtime?.lastError : undefined;
                            if (setLastError) {
                                const errorMessage = setLastError.message || String(setLastError);
                                Logger.error('Highlighter', `Storage set error saving retrieval cue: ${errorMessage}`, { error: setLastError });
                                return;
                            }

                            if (targetClozeCard) {
                                (this.utils?.updateApproachAreaValue || (Utils as any).updateApproachAreaValue)?.(targetClozeCard.id, targetClozeCard.approach || '');
                            }
                            if (tracker?.refreshWidgetState) {
                                tracker.refreshWidgetState();
                            }

                            if (win.AlgoRecall?.Notifier) {
                                win.AlgoRecall.Notifier.showPageNotification(
                                    createdNewCard ? 'Cloze Card Created' : 'Retrieval Cue Added',
                                    createdNewCard
                                        ? 'Created a new Cloze Deletion card with your retrieval cue.'
                                        : 'Cloze retrieval cue appended to Cloze Deletion card.',
                                    'test'
                                );
                            }
                        } catch (setCbErr) {
                            const errorMessage = setCbErr instanceof Error ? setCbErr.message : String(setCbErr);
                            Logger.error('Highlighter', `Error in storage set callback for retrieval cue: ${errorMessage}`, { setCbErr });
                        }
                    });
                } catch (getInnerErr) {
                    const errorMessage = getInnerErr instanceof Error ? getInnerErr.message : String(getInnerErr);
                    Logger.error('Highlighter', `Error inside storage get callback for createRetrievalCue: ${errorMessage}`, { getInnerErr });
                }
            });
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Highlighter', `Error creating retrieval cue for ${markId}: ${errorMessage}`, { markId, err });
        }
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
    saveHighlight(color: string, type: string = 'highlight', options?: { keepTooltipOpen?: boolean }): string | null {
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

            if (!range || !text || text.trim() === '') return null;

            const cleanUrl = window.location.href.split('?')[0].split('#')[0];
            const timestamp = Date.now();

            const startMeta = this.utils.getDOMMeta ? this.utils.getDOMMeta(range.startContainer, range.startOffset) : undefined;
            const endMeta = this.utils.getDOMMeta ? this.utils.getDOMMeta(range.endContainer, range.endOffset) : undefined;

            const newMark: HighlightMark = {
                id: `mark_${timestamp}_${Math.random().toString(36).slice(2, 7)}`,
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
            if (options?.keepTooltipOpen) {
                this.state.hoveredMarkId = newMark.id;
                this.tooltipState = {
                    ...this.tooltipState,
                    visible: true,
                    existingMarkId: newMark.id,
                    currentColor: color
                };
                if (selection) {
                    selection.removeAllRanges();
                }
                this.renderTooltip();
            } else {
                if (!isPickerOpen) this.hideTooltip();
                if (selection && !isPickerOpen) {
                    selection.removeAllRanges();
                }
            }

            this.applyHighlightsForCurrentPage();
            Logger.info('Highlighter', `Created new highlight with color: ${color}`);
            return newMark.id;
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Highlighter', `Failed saving highlight: ${errorMessage}`, { color, type, err });
            return null;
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
