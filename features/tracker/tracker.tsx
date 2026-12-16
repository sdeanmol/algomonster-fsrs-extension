/**
 * @file features/tracker/tracker.tsx
 * @description Main Spaced Repetition floating widget interface injected inside target coding domains.
 * Pure declarative Preact 11 architecture replacing all imperative DOM queries and mutations.
 * 
 * Context: Content script environment (injected into whitelisted problem pages).
 * 
 * Key Exports:
 * - `Tracker`: In-page floating widget controller for flashcard review sessions, approaches, and ratings.
 * - Preact components: `TrackerFloatingLauncher`, `TrackerHeader`, `TrackerNavBar`, `TrackerRatingBar`,
 *   `TrackerCardReviewView`, `TrackerTagPicker`, `TrackerOverlay`, `TrackerApp`.
 */

import { h, Fragment, FunctionalComponent, ComponentChildren, render, options, RefObject } from 'preact';
import { useState, useEffect, useLayoutEffect, useRef, useMemo } from 'preact/hooks';
import { flushSync } from 'preact/compat';
import { ensureCardIds, getCardsForUrl, generateCardId, cleanUrl, getDraftKey, hasMeaningfulDraftContent, updateApproachDrafts } from '@common/utils/cardUtils';
import { TagInputControl } from '@common/utils/tagInput';
import { Card, StorageData, ExtensionSettings, TagEntry } from '../../types/domain';
import { TagRegistry } from '@common/tags/tagRegistry';
import { RATING_UI_DEBOUNCE_MS, MASSED_PRACTICE_CONSECUTIVE_TAG_THRESHOLD, LAPSE_REASON_OPTIONS, MAX_LAPSE_NOTE_LENGTH } from '@common/constants';
import FsrsScheduler from './scheduler/fsrsScheduler';
import { interleaveDueCards } from '@tracker/scheduler/queueInterleaver';
import { ClozeRenderer } from './components/ClozeRenderer';
import { CardType, parseClozeText } from './utils/clozeParser';
import { Logger } from '@common/logger';
import { Markdown } from '@common/markdown';
import { ErrorBoundary } from '@common/ui/components/ErrorBoundary';
import { Notifier } from '../../content/notifications';
import {
    getOrCreateTrackerHost,
    removeTrackerHost,
    getTrackerHost,
    isTrackerLauncherPresent
} from '../../content/utils';

declare const jest: any;

const isExtensionContextValid = (): boolean =>
    typeof chrome !== 'undefined' && Boolean(chrome.runtime?.id);

// Synchronous rendering configurations for test environments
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

if (typeof jest !== 'undefined') {
    options.debounceRendering = (cb: () => void) => cb();
}

function safeFlushSync(fn: () => void): void {
    try {
        flushSync(fn);
    } catch (_) {
        fn();
    }
}

const VALID_LAPSE_REASON_IDS = new Set(LAPSE_REASON_OPTIONS.map((r) => r.id));

function sanitizeRating(rating: number): 1 | 2 | 3 | 4 {
    if (!Number.isFinite(rating)) return 3;
    const rounded = Math.round(rating);
    if (rounded <= 1) return 1;
    if (rounded === 2) return 2;
    if (rounded === 3) return 3;
    return 4;
}

interface SmoothDisclosureProps {
    className?: string;
    summaryClassName?: string;
    open: boolean;
    onToggle: (open: boolean) => void;
    summary: ComponentChildren;
    children: ComponentChildren;
    contentClassName?: string;
}

/**
 * Reusable accessible disclosure using CSS Grid row animation (0fr -> 1fr)
 * so expand/collapse animates smoothly to natural content height without hardcoded px.
 */
const SmoothDisclosure: FunctionalComponent<SmoothDisclosureProps> = ({
    className = '',
    summaryClassName = '',
    open,
    onToggle,
    summary,
    children,
    contentClassName = ''
}) => (
    <div class={`fsrs-disclosure${open ? ' is-open' : ''}${className ? ` ${className}` : ''}`}>
        <button
            type="button"
            class={`fsrs-disclosure-summary${summaryClassName ? ` ${summaryClassName}` : ''}`}
            aria-expanded={open}
            onClick={() => onToggle(!open)}
        >
            <span class="fsrs-disclosure-summary-label">{summary}</span>
        </button>
        <div class="fsrs-disclosure-panel" aria-hidden={!open}>
            <div class="fsrs-disclosure-panel-inner">
                <div class={`fsrs-disclosure-content${contentClassName ? ` ${contentClassName}` : ''}`}>
                    {children}
                </div>
            </div>
        </div>
    </div>
);

function sanitizePreConfidence(level: unknown): 1 | 2 | 3 | undefined {
    return level === 1 || level === 2 || level === 3 ? level : undefined;
}

function sanitizeLapseReason(reason: unknown): string | undefined {
    return typeof reason === 'string' && VALID_LAPSE_REASON_IDS.has(reason) ? reason : undefined;
}

function sanitizeCardType(cardType: unknown): CardType {
    return cardType === 'cloze' ? 'cloze' : 'basic';
}

function sanitizeRatingMetadata(
    rating: 1 | 2 | 3 | 4,
    metadata?: { lapseReason?: string; preConfidence?: 1 | 2 | 3; lapseNote?: string }
): { lapseReason?: string; preConfidence?: 1 | 2 | 3; lapseNote?: string } | undefined {
    if (!metadata) return undefined;
    const cleanConfidence = sanitizePreConfidence(metadata.preConfidence);
    const cleanReason = sanitizeLapseReason(metadata.lapseReason);
    const cleanNote = typeof metadata.lapseNote === 'string'
        ? metadata.lapseNote.trim().slice(0, MAX_LAPSE_NOTE_LENGTH)
        : '';

    if (rating === 1 || rating === 2) {
        if (!cleanReason && !cleanNote && !cleanConfidence) return undefined;
        const result: { lapseReason?: string; preConfidence?: 1 | 2 | 3; lapseNote?: string } = {
            ...(cleanConfidence ? { preConfidence: cleanConfidence } : {}),
            ...(cleanReason ? { lapseReason: cleanReason } : {}),
            ...(cleanReason && cleanNote ? { lapseNote: cleanNote } : {})
        };
        return Object.keys(result).length > 0 ? result : undefined;
    }

    if (!cleanConfidence) return undefined;
    return { preConfidence: cleanConfidence };
}

/**
 * Shared in-memory state slice accessed by the tracker.
 */
interface AlgoRecallState {
    cards: Card[];
    tagRegistry?: TagEntry[];
    topicWeights: Record<string, number[]>;
    scheduler: FsrsScheduler;
    extensionSettings?: ExtensionSettings;
}

/**
 * Shape of an approach draft record in storage.
 */
interface DraftEntry {
    approach?: string;
    tags?: string;
    timeComplexity?: string;
    spaceComplexity?: string;
    triggerCue?: string;
    mentalModel?: string;
    plainSummary?: string;
    confusableCardIds?: string[];
    cardType?: CardType;
    [key: string]: unknown;
}

interface AppLogger {
    debug(category: string, message: string, data?: unknown): void;
    info(category: string, message: string, data?: unknown): void;
    warn(category: string, message: string, data?: unknown): void;
    error(category: string, message: string, data?: unknown): void;
}

interface AppUtils {
    getAutoTags(): string[];
    getExtractedProblemTitle(): string;
}

interface AlgoRecallGlobal {
    state: AlgoRecallState;
    Utils: AppUtils;
    Notifier: unknown;
    Tracker: typeof Tracker;
    orchestrator?: { applyThemeClass(): void };
}

function getAlgoRecallGlobal(): AlgoRecallGlobal {
    try {
        const win = window as unknown as { AlgoRecall: AlgoRecallGlobal };
        win.AlgoRecall = win.AlgoRecall || ({} as AlgoRecallGlobal);
        return win.AlgoRecall;
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : String(err);
        Logger.error('Tracker', `Failed to access window in getAlgoRecallGlobal: ${errorMessage}`, { err });
        return {
            state: { cards: [], topicWeights: {}, scheduler: new FsrsScheduler() },
            Utils: { getAutoTags: () => [], getExtractedProblemTitle: () => '' },
            Notifier: null,
            Tracker
        };
    }
}

function getLogger(): AppLogger {
    return Logger;
}

function getRenderMarkdown(): ((text: string) => string) | undefined {
    try {
        return (window as unknown as { renderMarkdown?: (text: string) => string }).renderMarkdown;
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : String(err);
        Logger.warn('Tracker', `Failed to access window in getRenderMarkdown: ${errorMessage}`, { err });
        return undefined;
    }
}

export const LAPSE_REASONS: ReadonlyArray<{ id: string; label: string }> = LAPSE_REASON_OPTIONS;

export type TrackerViewMode = 'recall' | 'author' | 'edit' | 'tag-picker';
export type RevealPhase = 'prompt' | 'revealed';
export type RecallContext =
    | { kind: 'page-card'; cardId: string; isDue: boolean }
    | { kind: 'interleaved-queue'; filterTag: string | null }
    | { kind: 'practice-single'; cardId: string };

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

// ==========================================
// PREACT UI COMPONENTS
// ==========================================

export interface TrackerFloatingLauncherProps {
    isOpen?: boolean;
    showLauncher?: boolean;
    isDragging?: boolean;
    pos?: { x: number; y: number; isCustom: boolean };
    onClick?: (e: MouseEvent) => void;
    onPointerDown?: (e: PointerEvent) => void;
    onMouseDown?: (e: MouseEvent) => void;
    onKeyDown?: (e: KeyboardEvent) => void;
    onContextMenu?: (e: MouseEvent) => void;
    launcherRef?: RefObject<HTMLDivElement | null> | ((el: HTMLDivElement | null) => void);
}

export const TrackerFloatingLauncher: FunctionalComponent<TrackerFloatingLauncherProps> = ({
    isOpen = false,
    showLauncher = true,
    isDragging = false,
    pos,
    onClick,
    onPointerDown,
    onMouseDown,
    onKeyDown,
    onContextMenu,
    launcherRef
}) => {
    const style: Record<string, string | number> = {
        display: !showLauncher ? 'none' : (isOpen ? 'none' : 'flex'),
        cursor: isDragging ? 'grabbing' : 'pointer'
    };
    if (pos && pos.isCustom) {
        style.left = `${pos.x}px`;
        style.top = `${pos.y}px`;
        style.right = 'auto';
        style.bottom = 'auto';
    } else {
        style.left = '';
        style.top = '';
        style.right = '';
        style.bottom = '';
    }

    return (
        <div
            ref={launcherRef as any}
            id="algo-fsrs-launcher"
            className="algo-fsrs-launcher"
            role="button"
            aria-label="Open AlgoRecall Tracker"
            aria-expanded={isOpen ? 'true' : 'false'}
            aria-controls="algo-fsrs-container"
            tabIndex={0}
            title="AlgoRecall Tracker (Drag to move, Right-click to reset position)"
            style={style}
            onClick={onClick}
            onPointerDown={onPointerDown}
            onMouseDown={onMouseDown}
            onKeyDown={onKeyDown}
            onContextMenu={onContextMenu}
        >
            <svg class="algo-launcher-svg" width="22" height="22" viewBox="0 0 24 24">
                <path d="M9.5 2A2.5 2.5 0 0 1 12 4.5v15a2.5 2.5 0 0 1-2.5 2.5C6 22 4 19.5 4 17c0-1.5 1-2.5 1-3.5 0-1-1-2-1-3.5 0-2.5 2-5 5.5-6z"></path>
                <path d="M14.5 2A2.5 2.5 0 0 0 12 4.5v15a2.5 2.5 0 0 0 2.5 2.5C18 22 20 19.5 20 17c0-1.5-1-2.5-1-3.5 0-1 1-2 1-3.5 0-2.5-2-5-5.5-6z"></path>
                <path d="M12 8h2M12 12h3M12 16h2M10 8h2M9 12h3M10 16h2"></path>
            </svg>
        </div>
    );
};

export interface TrackerHeaderProps {
    problemTitle?: string;
    globalDueCount?: number;
    hideTagsDuringReview?: boolean;
    onToggleBlindMode?: () => void;
    onMinimize?: () => void;
    onClose?: () => void;
}

export const TrackerHeader: FunctionalComponent<TrackerHeaderProps> = ({
    problemTitle,
    globalDueCount,
    hideTagsDuringReview = false,
    onToggleBlindMode,
    onMinimize,
    onClose
}) => {
    return (
        <div id="fsrs-header">
            <div class="fsrs-title">
                <svg class="svg-icon fsrs-inline-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
                    <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
                </svg>
                <span class="fsrs-title-text">{problemTitle ? `AlgoRecall Tracker - ${problemTitle}` : 'AlgoRecall Tracker'}</span>
            </div>
            <div class="fsrs-controls">
                {onToggleBlindMode ? (
                    <button
                        id="fsrs-header-blind-toggle"
                        type="button"
                        class={`fsrs-header-blind-btn${hideTagsDuringReview ? ' is-active' : ''}`}
                        aria-pressed={Boolean(hideTagsDuringReview)}
                        title="Toggle Blind Mode (hide topic tags until reveal)"
                        onClick={onToggleBlindMode}
                    >
                        {hideTagsDuringReview ? 'Blind: On' : 'Blind: Off'}
                    </button>
                ) : null}
                <button
                    id="fsrs-close-btn"
                    type="button"
                    class="fsrs-icon-btn"
                    aria-label="Close"
                    title="Close (Esc)"
                    onClick={onClose}
                >
                    <svg class="svg-icon fsrs-inline-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <line x1="18" y1="6" x2="6" y2="18" />
                        <line x1="6" y1="6" x2="18" y2="18" />
                    </svg>
                </button>
            </div>
        </div>
    );
};

export interface TrackerNavBarProps {
    cards: Card[];
    activeCardId: string | null;
    tagRegistry?: TagEntry[];
    isBlindPrompt?: boolean;
    onSelectCard?: (cardId: string) => void;
    onAddCard?: () => void;
    onDeleteCard?: (cardId: string) => void;
}

export const TrackerNavBar: FunctionalComponent<TrackerNavBarProps> = ({
    cards,
    activeCardId,
    tagRegistry = [],
    isBlindPrompt = false,
    onSelectCard,
    onAddCard,
    onDeleteCard
}) => {
    const now = Date.now();
    return (
        <div
            id="fsrs-nav-bar"
            class="fsrs-nav-bar"
            role="tablist"
            aria-label="Problem cards"
            {...({ focusgroup: 'tablist inline' } as Record<string, string>)}
        >
            {cards.map((c, idx) => {
                const isActive = (c.id === activeCardId);
                const isDue = typeof c.due === 'number' && c.due <= now;
                const tagNames = !isBlindPrompt
                    ? (tagRegistry.length > 0 ? TagRegistry.hydrate(c.tags || [], tagRegistry) : (c.tags || []))
                    : [];
                const tagLabel = !isBlindPrompt && tagNames.length > 0 ? ` (${tagNames.join(', ')})` : '';
                const cardTitleText = `Card ${idx + 1}${tagLabel}`;
                return (
                    <div
                        key={c.id}
                        class={`fsrs-card-tab-pill${isActive ? ' is-active' : ''}`}
                    >
                        <button
                            type="button"
                            role="tab"
                            aria-selected={isActive}
                            class="fsrs-card-tab-btn"
                            data-card-id={c.id}
                            title={cardTitleText}
                            aria-label={cardTitleText}
                            onClick={() => onSelectCard && onSelectCard(c.id)}
                        >
                            {isDue ? <span class="fsrs-due-dot" aria-hidden="true" /> : null}
                            <span class="fsrs-card-tab-label">{cardTitleText}</span>
                        </button>
                        <button
                            id={isActive ? 'fsrs-delete-card-btn' : undefined}
                            type="button"
                            class="fsrs-card-bin-btn"
                            data-delete-card-id={c.id}
                            title="Remove this card from future reviews"
                            aria-label={`Remove ${cardTitleText}`}
                            onClick={(e) => {
                                e.stopPropagation();
                                onDeleteCard && onDeleteCard(c.id);
                            }}
                        >
                            <svg class="svg-icon fsrs-inline-icon" width="12" height="12" viewBox="0 0 24 24">
                                <polyline points="3 6 5 6 21 6" />
                                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                            </svg>
                        </button>
                    </div>
                );
            })}
            <button
                type="button"
                role="tab"
                aria-selected={activeCardId === '__new__'}
                class={`fsrs-card-tab-btn fsrs-add-card-btn${activeCardId === '__new__' ? ' is-active' : ''}`}
                data-card-id="__new__"
                title="+ Add Card"
                onClick={() => onAddCard && onAddCard()}
            >
                + Add Card
            </button>
        </div>
    );
};

export interface TrackerRatingBarProps {
    onRate?: (rating: number) => void;
    lastRating?: number;
    existingId?: string;
    savedRatingSuccess?: number | null;
}

export const TrackerRatingBar: FunctionalComponent<TrackerRatingBarProps> = ({
    onRate,
    lastRating,
    existingId,
    savedRatingSuccess
}) => {
    const ratings = [
        { rating: 1, label: 'Again', className: 'fsrs-btn-again', title: 'Reset to rebuild stability — struggle strengthens reconsolidation (Shortcut: 1)' },
        { rating: 2, label: 'Hard', className: 'fsrs-btn-hard', title: 'Effortful recall builds durable memory — desirable difficulty (Shortcut: 2)' },
        { rating: 3, label: 'Good', className: 'fsrs-btn-good', title: 'Remembered cleanly (Shortcut: 3)' },
        { rating: 4, label: 'Easy', className: 'fsrs-btn-easy', title: 'Instant recall (Shortcut: 4)' }
    ];

    return (
        <div class="fsrs-rating-buttons" id="fsrs-save-ratings" role="group" aria-label="Rate recall difficulty" data-existing-id={existingId}>
            {ratings.map(r => {
                const isSelected = lastRating === r.rating;
                const isSaved = savedRatingSuccess === r.rating;
                const stateClass = isSelected ? ' is-selected' : lastRating ? ' is-dimmed' : '';
                const savedClass = isSaved ? ' is-saved' : '';
                return (
                    <button
                        key={r.rating}
                        type="button"
                        data-rating={String(r.rating)}
                        class={`${r.className}${stateClass}${savedClass}`}
                        title={r.title}
                        aria-label={r.title}
                        aria-pressed={isSelected || undefined}
                        onClick={() => onRate && onRate(r.rating)}
                    >
                        {isSaved ? 'Saved ✓' : r.label}
                    </button>
                );
            })}
        </div>
    );
};

export interface TrackerCardReviewViewProps {
    card: Card;
    index: number;
    total: number;
    activeFilter?: string | null;
    tagRegistry?: TagEntry[];
    isAnswerShown?: boolean;
    onShowAnswer?: () => void;
    onSkipReveal?: () => void;
    onBack?: () => void;
    onRate?: (rating: number) => void;
    requireGeneration?: boolean;
    recallAttempt?: string;
    onRecallAttemptChange?: (val: string) => void;
    preConfidence?: 1 | 2 | 3 | null;
    onPreConfidenceChange?: (level: 1 | 2 | 3 | null) => void;
    selectedLapseReason?: string | null;
    onSelectLapseReason?: (reason: string | null) => void;
    lapseNote?: string;
    onLapseNoteChange?: (note: string) => void;
    hideTagsUntilReveal?: boolean;
    isInterleaved?: boolean;
    allCards?: Card[];
    massedPracticeWarning?: boolean;
    onDismissMassedWarning?: () => void;
    onSwitchToInterleaved?: () => void;
    recallContext?: RecallContext | null;
    onEditNotes?: () => void;
    onFullscreen?: () => void;
    recallGateNudge?: boolean;
    onClearRecallGateNudge?: () => void;
    recallAttemptRef?: RefObject<HTMLTextAreaElement | null>;
    /**
     * When true, TrackerApp renders the scrollable #fsrs-review-ui wrapper and
     * places TrackerReviewFooter outside it as a pinned flex sibling.
     */
    pinFooterExternally?: boolean;
}

export interface TrackerReviewFooterProps {
    isAnswerShown: boolean;
    isDueNow: boolean;
    needsRecallGate: boolean;
    disableAgainHard: boolean;
    disableGoodEasy: boolean;
    onRate: (rating: number) => void;
    onAttemptReveal: () => void;
    onSkipReveal: () => void;
}

/**
 * Shared pinned footer for Tracker recall view (rating buttons when revealed,
 * or reveal/skip actions before reveal).
 */
export const TrackerReviewFooter = ({
    isAnswerShown,
    isDueNow,
    needsRecallGate,
    disableAgainHard,
    disableGoodEasy,
    onRate,
    onAttemptReveal,
    onSkipReveal
}: TrackerReviewFooterProps) => {
    const renderRatingButtons = () => (
        <div class="fsrs-rating-buttons">
            <div class="fsrs-rating-btn-wrapper">
                <button type="button" class="fsrs-btn-again" data-rating="1" disabled={disableAgainHard} title="Reset to rebuild stability — struggle strengthens reconsolidation (Shortcut: 1)" onClick={() => onRate(1)}>Again</button>
            </div>
            <div class="fsrs-rating-btn-wrapper">
                <button type="button" class="fsrs-btn-hard" data-rating="2" disabled={disableAgainHard} title="Effortful recall builds durable memory — desirable difficulty (Shortcut: 2)" onClick={() => onRate(2)}>Hard</button>
            </div>
            <div class="fsrs-rating-btn-wrapper">
                <button type="button" class="fsrs-btn-good" data-rating="3" disabled={disableGoodEasy} title="Remembered cleanly (Shortcut: 3)" onClick={() => onRate(3)}>Good</button>
            </div>
            <div class="fsrs-rating-btn-wrapper">
                <button type="button" class="fsrs-btn-easy" data-rating="4" disabled={disableGoodEasy} title="Instant recall (Shortcut: 4)" onClick={() => onRate(4)}>Easy</button>
            </div>
        </div>
    );

    return (
        <div class="fsrs-pinned-footer">
            {isAnswerShown ? (
                <div class="fsrs-review-footer">
                    {!isDueNow ? (
                        <div class="fsrs-early-practice-bar">
                            <div class="fsrs-footer-header-row">
                                <span class="fsrs-early-rating-label">Log Early FSRS Review:</span>
                            </div>
                            {renderRatingButtons()}
                        </div>
                    ) : (
                        renderRatingButtons()
                    )}
                </div>
            ) : (
                <div class="fsrs-reveal-actions">
                    <button
                        id="fsrs-show-answer-btn"
                        type="button"
                        class="fsrs-primary-btn"
                        onClick={onAttemptReveal}
                    >
                        <span>Review &amp; Show Approach</span>
                        <kbd class="fsrs-kbd-hint">Space</kbd>
                    </button>
                    {needsRecallGate ? (
                        <button
                            id="fsrs-skip-reveal-btn"
                            type="button"
                            class="fsrs-skip-reveal-btn"
                            onClick={onSkipReveal}
                        >
                            Skip recall &amp; reveal
                        </button>
                    ) : null}
                </div>
            )}
        </div>
    );
};

export const TrackerCardReviewView: FunctionalComponent<TrackerCardReviewViewProps> = ({
    card,
    index,
    total,
    activeFilter,
    tagRegistry = [],
    isAnswerShown = false,
    onShowAnswer,
    onSkipReveal,
    onBack,
    onRate,
    requireGeneration = true,
    recallAttempt = '',
    onRecallAttemptChange,
    preConfidence = null,
    onPreConfidenceChange,
    selectedLapseReason = null,
    onSelectLapseReason,
    lapseNote = '',
    onLapseNoteChange,
    hideTagsUntilReveal = false,
    isInterleaved = true,
    allCards = [],
    massedPracticeWarning = false,
    onDismissMassedWarning,
    onSwitchToInterleaved,
    recallContext = null,
    onEditNotes,
    onFullscreen,
    recallGateNudge = false,
    onClearRecallGateNudge,
    recallAttemptRef,
    pinFooterExternally = false
}) => {
    const [showTriggerHint, setShowTriggerHint] = useState(false);
    const [showLapseReasons, setShowLapseReasons] = useState(Boolean(selectedLapseReason || preConfidence));
    const [confusableOpen, setConfusableOpen] = useState(false);
    const [historyOpen, setHistoryOpen] = useState(false);
    const [localNudge, setLocalNudge] = useState(false);
    const internalRecallRef = useRef<HTMLTextAreaElement>(null);
    const effectiveRecallRef = recallAttemptRef || internalRecallRef;

    useEffect(() => {
        setShowTriggerHint(false);
        setShowLapseReasons(Boolean(selectedLapseReason || preConfidence));
        setConfusableOpen(false);
        setHistoryOpen(false);
        setLocalNudge(false);
    }, [card.id]);

    useEffect(() => {
        if (selectedLapseReason || preConfidence) {
            setShowLapseReasons(true);
        }
    }, [selectedLapseReason, preConfidence]);

    const progressPct = total > 0 ? Math.round((index / total) * 100) : 0;
    const cardType: CardType = card.cardType || 'basic';
    const isCloze = cardType === 'cloze';
    const clozeParsed = isCloze ? parseClozeText(card.approach || '') : null;
    const hasClozeBlanks = Boolean(clozeParsed?.hasCloze);
    const needsRecallGate = Boolean(requireGeneration && !(isCloze && hasClozeBlanks));
    const isNudgeActive = Boolean(recallGateNudge || localNudge);

    const now = Date.now();
    const isDueNow = typeof card.due !== 'number' || card.due <= now;
    const msRemaining = typeof card.due === 'number' ? Math.max(0, card.due - now) : 0;
    const daysRemaining = Math.ceil(msRemaining / (1000 * 60 * 60 * 24));
    const earlyStatusLabel = daysRemaining <= 1
        ? 'Not Due Yet (<1d)'
        : `Not Due Yet (Next in ${daysRemaining}d)`;

    const approachHtml = useMemo(() => {
        if (!isAnswerShown) return '';
        const renderFn = getRenderMarkdown();
        return typeof renderFn === 'function'
            ? renderFn(card.approach || '')
            : (card.approach || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>');
    }, [isAnswerShown, card.id, card.approach]);
    const filterLabel = activeFilter
        ? (tagRegistry.length > 0 ? TagRegistry.hydrate([activeFilter], tagRegistry)[0] : activeFilter)
        : '';
    const hydratedTags = card.tags && card.tags.length > 0
        ? (tagRegistry.length > 0 ? TagRegistry.hydrate(card.tags, tagRegistry) : card.tags)
        : [];
    const sessionLabel = recallContext?.kind === 'page-card'
        ? (isDueNow ? 'Problem Recall (Due)' : 'Problem Recall (Early)')
        : recallContext?.kind === 'practice-single'
            ? 'Practice Mode'
            : (!activeFilter && isInterleaved !== false ? 'Interleaved Session' : 'Focused Topic Session');

    const confusableCards = (card.confusableCardIds || [])
        .map(cid => allCards.find(c => c.id === cid))
        .filter((c): c is Card => Boolean(c));

    const confidenceLevels: Array<{ level: 1 | 2 | 3; label: string }> = [
        { level: 1, label: 'Low / Guessing' },
        { level: 2, label: 'Medium' },
        { level: 3, label: 'High / Certain' }
    ];

    const renderApproachIconActions = () => (onEditNotes || onFullscreen) ? (
        <div class="fsrs-approach-icon-actions">
            {onEditNotes ? (
                <button
                    id="fsrs-edit-notes-btn"
                    type="button"
                    class="fsrs-icon-btn"
                    title="Edit Notes"
                    aria-label="Edit Notes"
                    onClick={onEditNotes}
                >
                    <svg class="svg-icon fsrs-inline-icon" width="13" height="13" viewBox="0 0 24 24">
                        <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                        <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                    </svg>
                </button>
            ) : null}
            {onFullscreen ? (
                <button
                    id="fsrs-review-fullscreen-btn"
                    type="button"
                    class="fsrs-icon-btn"
                    title="Open in Fullscreen Editor (E)"
                    aria-label="Open in Fullscreen Editor"
                    onClick={onFullscreen}
                >
                    <svg class="svg-icon fsrs-inline-icon" width="13" height="13" viewBox="0 0 24 24">
                        <polyline points="15 3 21 3 21 9" />
                        <polyline points="9 21 3 21 3 15" />
                        <line x1="21" y1="3" x2="14" y2="10" />
                        <line x1="3" y1="21" x2="10" y2="14" />
                    </svg>
                </button>
            ) : null}
        </div>
    ) : null;

    const renderApproachHeader = () => (
        <div class="fsrs-approach-header-row">
            <strong>Your Approach:</strong>
            {renderApproachIconActions()}
        </div>
    );

    const headerTitle = card.problemTitle;

    const handleAttemptReveal = () => {
        if (needsRecallGate && recallAttempt.trim().length === 0) {
            setLocalNudge(true);
            effectiveRecallRef.current?.focus();
            return;
        }
        setLocalNudge(false);
        onClearRecallGateNudge?.();
        onShowAnswer?.();
    };

    const handleSkipAndReveal = () => {
        setLocalNudge(false);
        onClearRecallGateNudge?.();
        if (onSkipReveal) {
            onSkipReveal();
        } else {
            onShowAnswer?.();
        }
    };

    const safeConfidence = sanitizePreConfidence(preConfidence) ?? null;
    const safeLapseReason = sanitizeLapseReason(selectedLapseReason) ?? null;
    const disableAgainHard = Boolean(safeConfidence);
    const disableGoodEasy = Boolean(safeLapseReason);

    const handleSafeRate = (rawRating: number) => {
        const safeRating = sanitizeRating(rawRating);
        if (safeRating <= 2 && safeConfidence) {
            onPreConfidenceChange?.(null);
        } else if (safeRating >= 3 && safeLapseReason) {
            onSelectLapseReason?.(null);
        }
        onRate?.(safeRating);
    };

    const renderRatingButtons = () => (
        <div class="fsrs-rating-buttons">
            <div class="fsrs-rating-btn-wrapper">
                <button type="button" class="fsrs-btn-again" data-rating="1" disabled={disableAgainHard} title="Reset to rebuild stability — struggle strengthens reconsolidation (Shortcut: 1)" onClick={() => handleSafeRate(1)}>Again</button>
            </div>
            <div class="fsrs-rating-btn-wrapper">
                <button type="button" class="fsrs-btn-hard" data-rating="2" disabled={disableAgainHard} title="Effortful recall builds durable memory — desirable difficulty (Shortcut: 2)" onClick={() => handleSafeRate(2)}>Hard</button>
            </div>
            <div class="fsrs-rating-btn-wrapper">
                <button type="button" class="fsrs-btn-good" data-rating="3" disabled={disableGoodEasy} title="Remembered cleanly (Shortcut: 3)" onClick={() => handleSafeRate(3)}>Good</button>
            </div>
            <div class="fsrs-rating-btn-wrapper">
                <button type="button" class="fsrs-btn-easy" data-rating="4" disabled={disableGoodEasy} title="Instant recall (Shortcut: 4)" onClick={() => handleSafeRate(4)}>Easy</button>
            </div>
        </div>
    );

    const scrollableContent = (
        <Fragment>
            <div class="fsrs-problem-hero">
                <div class="fsrs-review-header">
                    <div class="fsrs-review-title-wrap">
                        <h4 class="fsrs-problem-title">{headerTitle}</h4>
                        {activeFilter ? (
                            <div class="fsrs-filter-badge">
                                <svg class="svg-icon fsrs-inline-icon" width="11" height="11" viewBox="0 0 24 24">
                                    <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
                                </svg>
                                {filterLabel}
                            </div>
                        ) : null}
                    </div>
                    {onBack ? (
                        <button
                            id="fsrs-back-btn"
                            type="button"
                            class="fsrs-back-btn"
                            title="Go Back"
                            aria-label="Go Back"
                            onClick={onBack}
                        >
                            <svg class="svg-icon fsrs-inline-icon" width="12" height="12" viewBox="0 0 24 24">
                                <line x1="19" y1="12" x2="5" y2="12" />
                                <polyline points="12 19 5 12 12 5" />
                            </svg>
                            Back
                        </button>
                    ) : null}
                </div>
                <div class="fsrs-recall-status-strip">
                    <span class={`fsrs-due-status-pill${isDueNow ? ' is-due' : ' is-early'}`}>
                        {isDueNow ? 'Due Now' : earlyStatusLabel}
                    </span>
                    <a href={card.problemUrl} target="_blank" rel="noopener noreferrer" class="fsrs-problem-link">
                        <svg class="svg-icon fsrs-inline-icon" width="11" height="11" viewBox="0 0 24 24">
                            <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                            <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                        </svg>
                        Open Problem
                    </a>
                </div>
                {hydratedTags.length > 0 ? (
                    hideTagsUntilReveal && !isAnswerShown ? (
                        <div class="fsrs-blind-tags-hidden">
                            Blind Mode: Topic tags hidden until reveal
                        </div>
                    ) : (
                        <div class="fsrs-review-tags">
                            <svg class="svg-icon fsrs-inline-icon" width="12" height="12" viewBox="0 0 24 24">
                                <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
                                <line x1="7" y1="7" x2="7.01" y2="7" />
                            </svg>
                            <span>{hydratedTags.join(', ')}</span>
                        </div>
                    )
                ) : null}
            </div>
            {recallContext?.kind !== 'page-card' && recallContext?.kind !== 'practice-single' ? (
                <Fragment>
                    <div
                        class="fsrs-progress-bar"
                        role="progressbar"
                        aria-label="Review progress"
                        aria-valuenow={index}
                        aria-valuemin={0}
                        aria-valuemax={total}
                    >
                        <div class="fsrs-progress-fill" style={{ width: `${progressPct}%` }} />
                    </div>
                    <div class="fsrs-review-meta">
                        <span class="fsrs-progress-text">{index} of {total}</span>
                        <span class="fsrs-session-badge">
                            {sessionLabel}
                        </span>
                    </div>
                </Fragment>
            ) : null}
            {massedPracticeWarning ? (
                <div
                    class="fsrs-massed-practice-banner"
                    role="status"
                >
                    <span>Massed Practice Alert: You have reviewed &gt;{MASSED_PRACTICE_CONSECUTIVE_TAG_THRESHOLD} cards on the same topic in a row. Switching topics or taking a spacing break improves long-term discrimination.</span>
                    <div class="fsrs-banner-actions">
                        {activeFilter && onSwitchToInterleaved ? (
                            <button
                                type="button"
                                class="fsrs-secondary-btn"
                                onClick={onSwitchToInterleaved}
                            >
                                Switch to Interleaved
                            </button>
                        ) : null}
                        {onDismissMassedWarning ? (
                            <button
                                type="button"
                                class="fsrs-secondary-btn"
                                onClick={onDismissMassedWarning}
                            >
                                Dismiss
                            </button>
                        ) : null}
                    </div>
                </div>
            ) : null}
            {isCloze && hasClozeBlanks ? (
                <div class="fsrs-cloze-stage">
                    {isAnswerShown ? renderApproachHeader() : null}
                    <ClozeRenderer
                        text={card.approach || ''}
                        activeIndex={card.clozeIndex ?? 1}
                        revealed={isAnswerShown}
                        onRevealClick={handleAttemptReveal}
                    />
                </div>
            ) : null}
            {isCloze && !hasClozeBlanks && !isAnswerShown ? (
                <div class="fsrs-card-type-hint" role="note">
                    Cloze card has no {'{{c1::...}}'} blanks yet — showing as Basic prompt until reveal.
                </div>
            ) : null}
            {!isAnswerShown ? (
                <div class="fsrs-pre-reveal-section">
                    {card.triggerCue ? (
                        <div class="fsrs-hint-container">
                            <button
                                id="fsrs-hint-toggle-btn"
                                type="button"
                                class="fsrs-secondary-btn"
                                aria-expanded={showTriggerHint}
                                onClick={() => setShowTriggerHint(prev => !prev)}
                            >
                                {showTriggerHint ? 'Hide Trigger Hint' : 'Show Trigger Hint'}
                            </button>
                            {showTriggerHint ? (
                                <div class="fsrs-hint-box">
                                    <strong>Trigger Cue:</strong> {card.triggerCue}
                                </div>
                            ) : null}
                        </div>
                    ) : null}
                    {needsRecallGate ? (
                        <div class={`fsrs-recall-gate${isNudgeActive ? ' is-nudge' : ''}`}>
                            <label htmlFor="fsrs-recall-attempt" class="fsrs-field-label">
                                Your Recall Attempt:
                            </label>
                            <textarea
                                ref={effectiveRecallRef}
                                id="fsrs-recall-attempt"
                                class="fsrs-textarea fsrs-recall-textarea"
                                placeholder="Outline your approach, key invariant, and Big-O before revealing..."
                                value={recallAttempt}
                                onInput={(e) => {
                                    setLocalNudge(false);
                                    onClearRecallGateNudge?.();
                                    onRecallAttemptChange?.((e.currentTarget as HTMLTextAreaElement).value);
                                }}
                            />
                            {isNudgeActive ? (
                                <div class="fsrs-recall-nudge-msg" role="alert">
                                    Write a brief recall attempt first, or click &quot;Skip recall &amp; reveal&quot; below.
                                </div>
                            ) : null}
                        </div>
                    ) : null}
                </div>
            ) : null}
            {isAnswerShown ? (
                <div id="fsrs-approach-answer" class="fsrs-answer-stack">
                    <div class="fsrs-answer-content">
                        {(!(isCloze && hasClozeBlanks) || card.plainSummary || card.timeComplexity || card.spaceComplexity || card.triggerCue || card.mentalModel) ? (
                            <div class="fsrs-solution-card">
                                {card.plainSummary ? (
                                    <div class="fsrs-plain-summary-box">
                                        <strong>Core Idea:</strong> {card.plainSummary}
                                    </div>
                                ) : null}
                                {(card.timeComplexity || card.spaceComplexity) ? (
                                    <div class="fsrs-complexity-badges">
                                        {card.timeComplexity ? (
                                            <span class="fsrs-complexity-badge">
                                                Time: {card.timeComplexity}
                                            </span>
                                        ) : null}
                                        {card.spaceComplexity ? (
                                            <span class="fsrs-complexity-badge">
                                                Space: {card.spaceComplexity}
                                            </span>
                                        ) : null}
                                    </div>
                                ) : null}
                                {(card.triggerCue || card.mentalModel) ? (
                                    <div class="fsrs-mental-model-box">
                                        {card.triggerCue ? <div><strong>Trigger:</strong> {card.triggerCue}</div> : null}
                                        {card.mentalModel ? <div><strong>Mental Model:</strong> {card.mentalModel}</div> : null}
                                    </div>
                                ) : null}
                                {(isCloze && hasClozeBlanks) ? null : (requireGeneration && recallAttempt.trim() ? (
                                    <div class="fsrs-recall-comparison">
                                        <div class="fsrs-recall-attempt-box">
                                            <strong>Your Recall Attempt:</strong>
                                            <div class="fsrs-recall-attempt-text">{recallAttempt}</div>
                                        </div>
                                        <div class="fsrs-markdown fsrs-recall-approach-box">
                                            {renderApproachHeader()}
                                            <span dangerouslySetInnerHTML={{ __html: approachHtml }} />
                                        </div>
                                    </div>
                                ) : (
                                    <div class="fsrs-markdown">
                                        {renderApproachHeader()}
                                        <span dangerouslySetInnerHTML={{ __html: approachHtml }} />
                                    </div>
                                ))}
                            </div>
                        ) : null}
                        {confusableCards.length > 0 ? (
                            <SmoothDisclosure
                                className="fsrs-confusable-disclosure"
                                open={confusableOpen}
                                onToggle={setConfusableOpen}
                                summary={`Compare with Counterpart (${confusableCards.length})`}
                                contentClassName="fsrs-confusable-comparison"
                            >
                                <ul class="fsrs-confusable-list">
                                    {confusableCards.map(cc => (
                                        <li key={cc.id}>
                                            <strong>{cc.problemTitle}</strong>
                                            {cc.mentalModel ? ` — ${cc.mentalModel}` : cc.triggerCue ? ` — ${cc.triggerCue}` : ''}
                                        </li>
                                    ))}
                                </ul>
                            </SmoothDisclosure>
                        ) : null}
                        {(card.reps > 0 || card.lapses > 0 || (card.historyLog && card.historyLog.length > 0)) ? (
                            <SmoothDisclosure
                                className="fsrs-history-disclosure"
                                open={historyOpen}
                                onToggle={setHistoryOpen}
                                summary={`Card Stats & Lapse History (${card.reps || 0} reps · ${card.lapses || 0} lapses)`}
                            >
                                {card.historyLog && card.historyLog.length > 0 ? (
                                    <ul class="fsrs-history-list">
                                        {card.historyLog
                                            .map((entry, idx) => {
                                                const rawTs = typeof entry === 'number' || typeof entry === 'string'
                                                    ? entry
                                                    : (entry?.date
                                                        ?? (entry as unknown as { review?: string | number | Date }).review
                                                        ?? (entry as unknown as { timestamp?: string | number | Date }).timestamp
                                                        ?? 0);
                                                const parsedTs = new Date(rawTs).getTime();
                                                const ts = Number.isFinite(parsedTs) ? parsedTs : 0;
                                                return { entry, idx, ts };
                                            })
                                            .sort((a, b) => (b.ts !== a.ts ? b.ts - a.ts : b.idx - a.idx))
                                            .map(({ entry, idx, ts }) => {
                                                const dateStr = ts > 0 ? new Date(ts).toLocaleDateString() : 'Unknown date';
                                                const ratingLabel = typeof entry === 'object' && entry !== null && entry.rating !== undefined
                                                    ? ` · Rating ${entry.rating}`
                                                    : '';
                                                const lapseLabel = typeof entry === 'object' && entry !== null && entry.lapseReason
                                                    ? ` · ${entry.lapseReason}`
                                                    : '';
                                                return (
                                                    <li key={idx} class="fsrs-history-item">
                                                        <span>
                                                            {dateStr}{ratingLabel}{lapseLabel}
                                                        </span>
                                                    </li>
                                                );
                                            })}
                                    </ul>
                                ) : (
                                    <div class="fsrs-card-type-hint">No logged reviews yet.</div>
                                )}
                            </SmoothDisclosure>
                        ) : null}
                    </div>
                    <SmoothDisclosure
                        className="fsrs-lapse-disclosure"
                        summaryClassName="fsrs-lapse-toggle-btn"
                        contentClassName="fsrs-lapse-reasons-wrap"
                        open={showLapseReasons}
                        onToggle={setShowLapseReasons}
                        summary={
                            <Fragment>
                                Optional: Confidence &amp; Lapse Tag
                                {preConfidence ? ` · ${confidenceLevels.find(c => c.level === preConfidence)?.label || preConfidence}` : ''}
                                {selectedLapseReason ? ` · ${LAPSE_REASONS.find(r => r.id === selectedLapseReason)?.label || selectedLapseReason}` : ''}
                            </Fragment>
                        }
                    >
                        <div class="fsrs-confidence-selector">
                            <span class="fsrs-inline-label">Confidence:</span>
                            {confidenceLevels.map(c => {
                                const active = preConfidence === c.level;
                                return (
                                    <button
                                        key={c.level}
                                        type="button"
                                        data-confidence={String(c.level)}
                                        class={`fsrs-secondary-btn fsrs-chip-btn${active ? ' fsrs-confidence-active' : ''}`}
                                        aria-pressed={active}
                                        disabled={Boolean(selectedLapseReason)}
                                        onClick={() => onPreConfidenceChange && onPreConfidenceChange(active ? null : c.level)}
                                    >
                                        {c.label}
                                    </button>
                                );
                            })}
                        </div>
                        <div class="fsrs-diagnostics-divider" />
                        <div class="fsrs-lapse-section-label">If Again / Hard — why did it lapse?</div>
                        <div class="fsrs-lapse-reasons">
                            {LAPSE_REASONS.map(reason => {
                                const active = selectedLapseReason === reason.id;
                                return (
                                    <button
                                        key={reason.id}
                                        type="button"
                                        data-lapse-reason={reason.id}
                                        class={`fsrs-secondary-btn fsrs-chip-btn${active ? ' fsrs-lapse-chip-active' : ''}`}
                                        aria-pressed={active}
                                        disabled={Boolean(preConfidence)}
                                        onClick={() => onSelectLapseReason && onSelectLapseReason(active ? null : reason.id)}
                                    >
                                        {reason.label}
                                    </button>
                                );
                            })}
                        </div>
                        {selectedLapseReason ? (
                            <input
                                id="fsrs-lapse-note-input"
                                type="text"
                                class="fsrs-input fsrs-lapse-note-input"
                                maxLength={MAX_LAPSE_NOTE_LENGTH}
                                placeholder="Optional diagnostic note (e.g. missed empty array case)..."
                                aria-label="Optional lapse diagnostic note"
                                value={lapseNote}
                                onInput={(e) => onLapseNoteChange?.((e.currentTarget as HTMLInputElement).value)}
                                onKeyDown={(e) => e.stopPropagation()}
                            />
                        ) : null}
                    </SmoothDisclosure>
                </div>
            ) : null}
        </Fragment>
    );

    if (pinFooterExternally) {
        return scrollableContent;
    }

    return (
        <Fragment>
            <div id="fsrs-review-ui">
                {scrollableContent}
            </div>
            <TrackerReviewFooter
                isAnswerShown={isAnswerShown}
                isDueNow={isDueNow}
                needsRecallGate={needsRecallGate}
                disableAgainHard={disableAgainHard}
                disableGoodEasy={disableGoodEasy}
                onRate={handleSafeRate}
                onAttemptReveal={handleAttemptReveal}
                onSkipReveal={handleSkipAndReveal}
            />
        </Fragment>
    );
};

export const TrackerCardRecallView = TrackerCardReviewView;

export interface TrackerTagPickerProps {
    uniqueTags: string[];
    allDueCount: number;
    tagCounts: Record<string, number>;
    activeTagChip: string;
    tagRegistry?: TagEntry[];
    onSelectTagChip: (tag: string) => void;
    onBack: () => void;
    onStartReview: () => void;
    hideTagsDuringReview?: boolean;
    onToggleBlindMode?: (enabled: boolean) => void;
}

export const TrackerTagPicker: FunctionalComponent<TrackerTagPickerProps> = ({
    uniqueTags,
    allDueCount,
    tagCounts,
    activeTagChip,
    tagRegistry = [],
    onSelectTagChip,
    onBack,
    onStartReview,
    hideTagsDuringReview = false,
    onToggleBlindMode
}) => {
    const showBlockedWarning = activeTagChip !== '__all__' && (tagCounts[activeTagChip] || 0) >= 3 && uniqueTags.length > 1;

    return (
        <div class="fsrs-tag-picker">
            <div class="fsrs-tag-picker-header">
                <h4>Select Topics to Review</h4>
                <button id="fsrs-picker-back-btn" type="button" class="fsrs-back-btn" title="Go Back" aria-label="Go Back" onClick={onBack}>
                    <svg class="svg-icon fsrs-inline-icon" width="12" height="12" viewBox="0 0 24 24">
                        <line x1="19" y1="12" x2="5" y2="12" />
                        <polyline points="12 19 5 12 12 5" />
                    </svg>
                    Back
                </button>
            </div>
            <div class="fsrs-tag-chips-container" role="group" aria-label="Filter review queue by topic">
                <button
                    type="button"
                    class={`fsrs-tag-chip ${activeTagChip === '__all__' ? 'fsrs-tag-chip-active' : ''}`}
                    data-tag="__all__"
                    aria-pressed={activeTagChip === '__all__'}
                    onClick={() => onSelectTagChip('__all__')}
                >
                    All Topics <span class="fsrs-tag-count">{allDueCount}</span>
                </button>
                {uniqueTags.map(tag => {
                    const displayName = tagRegistry.length > 0 ? TagRegistry.hydrate([tag], tagRegistry)[0] : tag;
                    return (
                        <button
                            key={tag}
                            type="button"
                            class={`fsrs-tag-chip ${activeTagChip === tag ? 'fsrs-tag-chip-active' : ''}`}
                            data-tag={tag}
                            aria-pressed={activeTagChip === tag}
                            onClick={() => onSelectTagChip(tag)}
                        >
                            {displayName} <span class="fsrs-tag-count">{tagCounts[tag] || 0}</span>
                        </button>
                    );
                })}
            </div>
            {showBlockedWarning ? (
                <div
                    class="fsrs-blocked-warning"
                    role="note"
                >
                    Tip: Single-topic drills feel smoother but build weaker pattern discrimination. Consider &quot;All Topics&quot; for interleaved practice.
                </div>
            ) : null}
            <label class="fsrs-blind-mode-toggle">
                <input
                    id="fsrs-blind-mode-checkbox"
                    type="checkbox"
                    checked={Boolean(hideTagsDuringReview)}
                    onChange={(e) => onToggleBlindMode && onToggleBlindMode((e.currentTarget as HTMLInputElement).checked)}
                />
                <span>Blind Mode (Hide tags until reveal)</span>
            </label>
            <button id="fsrs-start-filtered-btn" type="button" class="fsrs-primary-btn fsrs-start-filtered-btn" onClick={onStartReview}>
                <svg class="svg-icon fsrs-inline-icon" width="14" height="14" viewBox="0 0 24 24">
                    <polygon points="5 3 19 12 5 21 5 3" />
                </svg>
                Start Review
            </button>
        </div>
    );
};

export interface TrackerOverlayProps {
    problem?: { title?: string; url?: string } | null;
    autoTagsStr?: string;
    onMinimize?: () => void;
    onClose?: () => void;
    onFullscreen?: () => void;
    onDeleteCard?: () => void;
    onUpdateText?: () => void;
    onRate?: (rating: number) => void;
    onSaveDraft?: () => void;
    onInsertTemplate?: () => void;
    timeComplexity?: string;
    spaceComplexity?: string;
    triggerCue?: string;
    mentalModel?: string;
    onTimeComplexityChange?: (val: string) => void;
    onSpaceComplexityChange?: (val: string) => void;
    onTriggerCueChange?: (val: string) => void;
    onMentalModelChange?: (val: string) => void;
    approachRef?: RefObject<HTMLTextAreaElement>;
    tagsRef?: RefObject<HTMLInputElement>;
}

export const TrackerOverlay: FunctionalComponent<TrackerOverlayProps> = ({
    problem,
    autoTagsStr = '',
    onMinimize,
    onClose,
    onFullscreen,
    onDeleteCard,
    onUpdateText,
    onRate,
    onSaveDraft,
    onInsertTemplate,
    timeComplexity = '',
    spaceComplexity = '',
    triggerCue = '',
    mentalModel = '',
    onTimeComplexityChange,
    onSpaceComplexityChange,
    onTriggerCueChange,
    onMentalModelChange,
    approachRef,
    tagsRef
}) => {
    return (
        <Fragment>
            <TrackerHeader problemTitle={problem?.title} onMinimize={onMinimize} onClose={onClose} />
            <div
                id="fsrs-nav-bar"
                class="fsrs-nav-bar"
            />
            <div
                id="fsrs-empty-url-hint"
                class="fsrs-empty-url-hint"
                style={{ display: 'none' }}
            >
                No cards tracked for this problem yet. Add your initial approach notes below to start!
            </div>
            <div id="fsrs-body">
                <div class="fsrs-tags-container">
                    <svg class="svg-icon fsrs-inline-icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
                        <line x1="7" y1="7" x2="7.01" y2="7" />
                    </svg>
                    <input
                        ref={tagsRef as any}
                        type="text"
                        id="fsrs-tags-input"
                        class="fsrs-tags-input"
                        aria-label="Add tags"
                        placeholder="Add tags (comma separated)..."
                        value={autoTagsStr}
                        onInput={onSaveDraft}
                    />
                </div>
                <div class="fsrs-approach-header">
                    <div class="fsrs-approach-header-top">
                        <label>Your Approach</label>
                    </div>
                </div>
                <div class="fsrs-approach-wrapper">
                    <textarea
                        ref={approachRef as any}
                        id="fsrs-approach"
                        class="fsrs-textarea"
                        placeholder="How did you solve this pattern? Jot down your key insights..."
                        onInput={onSaveDraft}
                    />
                    <div class="fsrs-approach-toolbar" role="toolbar" {...({ focusgroup: 'toolbar wrap' } as Record<string, string>)} aria-label="Approach actions">
                        <button
                            id="fsrs-insert-template-btn"
                            type="button"
                            class="fsrs-toolbar-btn"
                            title="Insert Structured Template"
                            aria-label="Insert Structured Template"
                            onClick={onInsertTemplate}
                        >
                            <svg class="svg-icon fsrs-inline-icon" width="11" height="11" viewBox="0 0 24 24">
                                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                                <polyline points="14 2 14 8 20 8" />
                                <line x1="16" y1="13" x2="8" y2="13" />
                                <line x1="16" y1="17" x2="8" y2="17" />
                            </svg>
                            Template
                        </button>
                        <button
                            id="fsrs-update-text-btn"
                            type="button"
                            class="fsrs-toolbar-btn"
                            style={{ display: 'none' }}
                            title="Edit approach notes"
                            aria-label="Edit approach notes"
                            onClick={onUpdateText}
                        >
                            <svg class="svg-icon fsrs-inline-icon" width="11" height="11" viewBox="0 0 24 24">
                                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                                <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                            </svg>
                            Edit
                        </button>
                        <button
                            id="fsrs-fullscreen-btn"
                            type="button"
                            class="fsrs-toolbar-btn"
                            title="Open in fullscreen new tab"
                            aria-label="Open in fullscreen new tab"
                            onClick={onFullscreen}
                        >
                            <svg class="svg-icon fsrs-inline-icon" width="11" height="11" viewBox="0 0 24 24">
                                <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                                <polyline points="15 3 21 3 21 9" />
                                <line x1="10" y1="14" x2="21" y2="3" />
                            </svg>
                            Fullscreen
                        </button>
                    </div>
                </div>
                <div class="fsrs-rating-section">
                    <p id="fsrs-action-label" class="fsrs-rating-label">Save & Rate Initial Difficulty:</p>
                    <TrackerRatingBar onRate={onRate} />
                </div>
            </div>
            <div id="fsrs-review-ui" style={{ display: 'none' }} />
        </Fragment>
    );
};

interface TrackerAppControls {
    setIsOpen: (open: boolean) => void;
    setShowLauncherSetting: (show: boolean) => void;
    setViewMode: (mode: TrackerViewMode) => void;
    setRevealPhase: (phase: RevealPhase) => void;
    setRecallContext: (ctx: RecallContext | null) => void;
    setGlobalDueCount: (count: number) => void;
    setRequireGenerationSetting: (req: boolean) => void;
    setInterleaveQueueSetting: (interleave: boolean) => void;
    setUrlCards: (cards: Card[]) => void;
    setActiveCardId: (id: string | null) => void;
    setApproachText: (text: string) => void;
    setTagsText: (text: string) => void;
    setTimeComplexityText: (text: string) => void;
    setSpaceComplexityText: (text: string) => void;
    setTriggerCueText: (text: string) => void;
    setMentalModelText: (text: string) => void;
    setPlainSummaryText: (text: string) => void;
    setConfusableCardIds: (ids: string[]) => void;
    setCardType: (cardType: CardType) => void;
    setActionLabelText: (text: string) => void;
    setShowUpdateBtn: (show: boolean) => void;
    setApproachMode: (mode: 'edit' | 'preview') => void;
    setShowDeleteBtn: (show: boolean) => void;
    setExistingCardId: (id: string | undefined) => void;
    setLastRating: (rating: number | undefined) => void;
    setIsSavedText: (saved: boolean) => void;
    setSavedRatingNum: (num: number | null) => void;
    setUniqueTags: (tags: string[]) => void;
    setAllDueCount: (count: number) => void;
    setTagCounts: (counts: Record<string, number>) => void;
    setActiveTagChip: (tag: string) => void;
    setHideTagsDuringReview: (hide: boolean) => void;
    setReviewCard: (card: Card | null) => void;
    setReviewIndex: (index: number) => void;
    setTotalToReview: (total: number) => void;
    setIsAnswerShown: (shown: boolean) => void;
    setRecallAttempt: (text: string) => void;
    setPreConfidence: (level: 1 | 2 | 3 | null) => void;
    setSelectedLapseReason: (reason: string | null) => void;
    setMassedPracticeWarning: (warn: boolean) => void;
    setPendingLapseCardId: (cardId: string | null) => void;
    setFeedbackMsg: (msg: string) => void;
    setFeedbackVisible: (visible: boolean) => void;
    setFeedbackLeaving: (leaving: boolean) => void;
    approachRef: RefObject<HTMLTextAreaElement | null>;
    tagsRef: RefObject<HTMLInputElement | null>;
    launcherRef: RefObject<HTMLDivElement | null>;
    containerRef: RefObject<HTMLDivElement | null>;
}

export interface TrackerAppProps {
    tracker: Tracker;
}

export const TrackerApp: FunctionalComponent<TrackerAppProps> = ({ tracker }) => {
    // 1. Visibility & Drag State
    const [isOpen, setIsOpen] = useState(false);
    const [showLauncherSetting, setShowLauncherSetting] = useState(
        tracker.state?.extensionSettings?.showLauncher !== false
    );
    const [isDragging, setIsDragging] = useState(false);
    const [launcherPos, setLauncherPos] = useState({ x: 0, y: 0, isCustom: false });

    // 2. View Mode & Cognitive State Machine: 'recall' | 'author' | 'edit' | 'tag-picker'
    const [viewMode, setViewMode] = useState<TrackerViewMode>('author');
    const [revealPhase, setRevealPhase] = useState<RevealPhase>('prompt');
    const [recallContext, setRecallContext] = useState<RecallContext | null>(null);
    const [globalDueCount, setGlobalDueCount] = useState<number>(0);
    const [requireGenerationSetting, setRequireGenerationSetting] = useState<boolean>(
        tracker.state?.extensionSettings?.requireGenerationBeforeReveal !== false
    );
    const [interleaveQueueSetting, setInterleaveQueueSetting] = useState<boolean>(
        tracker.state?.extensionSettings?.interleaveReviewQueue !== false
    );
    const [recallGateNudge, setRecallGateNudge] = useState(false);

    // 3. Author / Edit view state
    const [urlCards, setUrlCards] = useState<Card[]>([]);
    const [activeCardId, setActiveCardId] = useState<string | null>(tracker.activeCardId);
    const [approachText, setApproachText] = useState('');
    const [tagsText, setTagsText] = useState('');
    const [timeComplexityText, setTimeComplexityText] = useState('');
    const [spaceComplexityText, setSpaceComplexityText] = useState('');
    const [triggerCueText, setTriggerCueText] = useState('');
    const [mentalModelText, setMentalModelText] = useState('');
    const [plainSummaryText, setPlainSummaryText] = useState('');
    const [confusableCardIds, setConfusableCardIds] = useState<string[]>([]);
    const [cardType, setCardType] = useState<CardType>('basic');
    const [actionLabelText, setActionLabelText] = useState('Save & Rate Initial Difficulty for New Card:');
    const [showUpdateBtn, setShowUpdateBtn] = useState(false);
    const [cuesOpen, setCuesOpen] = useState<boolean>(false);
    const [approachMode, setApproachMode] = useState<'edit' | 'preview'>('edit');
    const [showDeleteBtn, setShowDeleteBtn] = useState(false);
    const [existingCardId, setExistingCardId] = useState<string | undefined>(undefined);
    const [lastRating, setLastRating] = useState<number | undefined>(undefined);
    const [isSavedText, setIsSavedText] = useState(false);
    const [savedRatingNum, setSavedRatingNum] = useState<number | null>(null);

    // 4. Tag Picker mode state
    const [uniqueTags, setUniqueTags] = useState<string[]>([]);
    const [allDueCount, setAllDueCount] = useState<number>(0);
    const [tagCounts, setTagCounts] = useState<Record<string, number>>({});
    const [activeTagChip, setActiveTagChip] = useState<string>('__all__');
    const [hideTagsDuringReview, setHideTagsDuringReview] = useState<boolean>(
        Boolean(tracker.state?.extensionSettings?.hideTagsDuringReview)
    );

    // 5. Recall / Review mode state
    const [reviewCard, setReviewCard] = useState<Card | null>(null);
    const [reviewIndex, setReviewIndex] = useState(0);
    const [totalToReview, setTotalToReview] = useState(0);
    const isAnswerShown = revealPhase === 'revealed';
    const setIsAnswerShown = (shown: boolean) => setRevealPhase(shown ? 'revealed' : 'prompt');
    const [recallAttempt, setRecallAttempt] = useState('');
    const [preConfidence, setPreConfidence] = useState<1 | 2 | 3 | null>(null);
    const [selectedLapseReason, setSelectedLapseReason] = useState<string | null>(null);
    const [lapseNote, setLapseNote] = useState('');
    const [massedPracticeWarning, setMassedPracticeWarning] = useState(false);

    // 6. Post-review feedback banner state
    const [feedbackMsg, setFeedbackMsg] = useState('');
    const [feedbackVisible, setFeedbackVisible] = useState(false);
    const [feedbackLeaving, setFeedbackLeaving] = useState(false);
    const [pendingLapseCardId, setPendingLapseCardId] = useState<string | null>(null);

    // Refs
    const launcherRef = useRef<HTMLDivElement>(null);
    const containerRef = useRef<HTMLDivElement>(null);
    const approachRef = useRef<HTMLTextAreaElement>(null);
    const recallAttemptRef = useRef<HTMLTextAreaElement>(null);
    const shouldFocusApproachRef = useRef(false);
    const tagsRef = useRef<HTMLInputElement>(null);
    const previouslyFocused = useRef<HTMLElement | null>(null);

    const dragStart = useRef({ x: 0, y: 0 });
    const initialPos = useRef({ x: 0, y: 0 });
    const isDraggingRef = useRef(false);

    // Register with tracker controller synchronously on mount
    useLayoutEffect(() => {
        tracker._registerApp({
            setIsOpen,
            setShowLauncherSetting,
            setViewMode,
            setRevealPhase,
            setRecallContext,
            setGlobalDueCount,
            setRequireGenerationSetting,
            setInterleaveQueueSetting,
            setUrlCards,
            setActiveCardId,
            setApproachText,
            setTagsText,
            setTimeComplexityText,
            setSpaceComplexityText,
            setTriggerCueText,
            setMentalModelText,
            setPlainSummaryText,
            setConfusableCardIds,
            setCardType,
            setActionLabelText,
            setShowUpdateBtn,
            setApproachMode,
            setShowDeleteBtn,
            setExistingCardId,
            setLastRating,
            setIsSavedText,
            setSavedRatingNum,
            setUniqueTags,
            setAllDueCount,
            setTagCounts,
            setActiveTagChip,
            setHideTagsDuringReview,
            setReviewCard,
            setReviewIndex,
            setTotalToReview,
            setIsAnswerShown,
            setRecallAttempt,
            setPreConfidence,
            setSelectedLapseReason,
            setMassedPracticeWarning,
            setPendingLapseCardId,
            setFeedbackMsg,
            setFeedbackVisible,
            setFeedbackLeaving,
            approachRef,
            tagsRef,
            launcherRef,
            containerRef
        });
        const onPageHide = () => {
            tracker.clearFeedbackBanner();
        };
        window.addEventListener('pagehide', onPageHide);
        return () => {
            window.removeEventListener('pagehide', onPageHide);
            tracker._unregisterApp();
        };
    }, [tracker]);

    // Clear any pending feedback banner timers when the tracker is closed or minimized
    useEffect(() => {
        if (!isOpen) {
            tracker.clearFeedbackBanner();
        }
    }, [isOpen, tracker]);

    // Focus approach textarea after switching to Edit mode
    useEffect(() => {
        if (approachMode === 'edit' && shouldFocusApproachRef.current && approachRef.current) {
            shouldFocusApproachRef.current = false;
            approachRef.current.focus();
        }
    }, [approachMode]);

    // Tag autocomplete attachment
    useEffect(() => {
        if ((viewMode === 'author' || viewMode === 'edit') && tagsRef.current) {
            try {
                TagInputControl.attach(tagsRef.current, {
                    getSuggestions: () => tracker.getDatabaseTags()
                });
            } catch (_) { }
        }
    }, [tracker, viewMode]);

    // Global drag mouse/pointer listeners
    useEffect(() => {
        const onMouseMove = (e: MouseEvent | PointerEvent) => {
            try {
                if (dragStart.current.x === 0 && dragStart.current.y === 0) return;
                const dx = e.clientX - dragStart.current.x;
                const dy = e.clientY - dragStart.current.y;

                if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
                    isDraggingRef.current = true;
                    setIsDragging(true);
                }

                if (isDraggingRef.current) {
                    setLauncherPos({
                        x: initialPos.current.x + dx,
                        y: initialPos.current.y + dy,
                        isCustom: true
                    });
                }
            } catch (err) {
                const errorMessage = err instanceof Error ? err.message : String(err);
                Logger.error('Tracker', `Error handling launcher mousemove: ${errorMessage}`, { err });
            }
        };

        const onMouseUp = (e: MouseEvent | PointerEvent) => {
            try {
                if (launcherRef.current && (launcherRef.current as any).releasePointerCapture && (e as PointerEvent).pointerId !== undefined) {
                    try {
                        (launcherRef.current as any).releasePointerCapture((e as PointerEvent).pointerId);
                    } catch (_) { }
                }
                dragStart.current = { x: 0, y: 0 };
                setTimeout(() => {
                    try {
                        isDraggingRef.current = false;
                        setIsDragging(false);
                    } catch (cursorErr) {
                        const errorMessage = cursorErr instanceof Error ? cursorErr.message : String(cursorErr);
                        Logger.error('Tracker', `Error resetting launcher cursor on mouseup: ${errorMessage}`, { cursorErr });
                    }
                }, 50);
            } catch (err) {
                const errorMessage = err instanceof Error ? err.message : String(err);
                Logger.error('Tracker', `Error handling launcher mouseup: ${errorMessage}`, { err });
            }
        };

        window.addEventListener('mousemove', onMouseMove, true);
        window.addEventListener('pointermove', onMouseMove as any, true);
        window.addEventListener('mouseup', onMouseUp, true);
        window.addEventListener('pointerup', onMouseUp as any, true);
        window.addEventListener('pointercancel', onMouseUp as any, true);

        return () => {
            window.removeEventListener('mousemove', onMouseMove, true);
            window.removeEventListener('pointermove', onMouseMove as any, true);
            window.removeEventListener('mouseup', onMouseUp, true);
            window.removeEventListener('pointerup', onMouseUp as any, true);
            window.removeEventListener('pointercancel', onMouseUp as any, true);
        };
    }, []);

    // Review keyboard shortcuts listener
    useEffect(() => {
        if (viewMode !== 'recall' || !reviewCard) return;

        const handleKeyDown = (e: KeyboardEvent) => {
            try {
                const active = document.activeElement as HTMLElement | null;
                const target = e.target as HTMLElement | null;
                const isTypingEl = (el: HTMLElement | null) =>
                    Boolean(
                        el && (
                            el.tagName === 'INPUT' ||
                            el.tagName === 'TEXTAREA' ||
                            el.isContentEditable ||
                            (typeof el.closest === 'function' && el.closest('[contenteditable], .monaco-editor, .ace_editor'))
                        )
                    );
                if (isTypingEl(active) || isTypingEl(target)) return;

                // E for Quick-Edit / Open Fullscreen Editor
                if (e.code === 'KeyE' && !e.ctrlKey && !e.metaKey && !e.altKey) {
                    e.preventDefault();
                    tracker.openQuickEditForCard(reviewCard);
                    return;
                }

                // Space or Enter to show answer (enforcing Guided Recall Gate)
                if ((e.code === 'Space' || e.code === 'Enter') && revealPhase === 'prompt') {
                    e.preventDefault();
                    const isClozeCard = (reviewCard.cardType || 'basic') === 'cloze';
                    const hasClozeBlanks = isClozeCard && parseClozeText(reviewCard.approach || '').hasCloze;
                    const needsGate = requireGenerationSetting && !hasClozeBlanks;
                    if (needsGate && recallAttempt.trim().length === 0) {
                        setRecallGateNudge(true);
                        recallAttemptRef.current?.focus();
                        return;
                    }
                    setRecallGateNudge(false);
                    setRevealPhase('revealed');
                    return;
                }

                // 1-4 for ratings (only when answer is revealed)
                if (revealPhase === 'revealed') {
                    const ratingMap: Record<string, number> = {
                        Digit1: 1, Digit2: 2, Digit3: 3, Digit4: 4,
                        Numpad1: 1, Numpad2: 2, Numpad3: 3, Numpad4: 4
                    };
                    const rating = ratingMap[e.code];
                    if (rating) {
                        if (preConfidence && (rating === 1 || rating === 2)) return;
                        if (selectedLapseReason && (rating === 3 || rating === 4)) return;
                        e.preventDefault();
                        if (tracker.isRatingDebounced) return;
                        tracker.isRatingDebounced = true;
                        setTimeout(() => { tracker.isRatingDebounced = false; }, RATING_UI_DEBOUNCE_MS);

                        const timeTaken = tracker.cardStartTime ? Date.now() - tracker.cardStartTime : 0;
                        const hasLapse = Boolean(selectedLapseReason && (rating === 1 || rating === 2));
                        if (preConfidence || hasLapse) {
                            tracker.handleRating(reviewCard, rating, timeTaken, {
                                ...(preConfidence ? { preConfidence } : {}),
                                ...(hasLapse && selectedLapseReason ? { lapseReason: selectedLapseReason } : {})
                            });
                        } else {
                            tracker.handleRating(reviewCard, rating, timeTaken);
                        }
                        if (recallContext?.kind === 'page-card') {
                            tracker.refreshWidgetState(true);
                        } else {
                            tracker.showCard();
                        }
                    }
                }
            } catch (err) {
                const errorMessage = err instanceof Error ? err.message : String(err);
                Logger.error('Tracker', `Error in review keyboard shortcut handler: ${errorMessage}`, { err });
            }
        };

        tracker._reviewKeyHandler = handleKeyDown;
        window.addEventListener('keydown', handleKeyDown, true);
        return () => {
            window.removeEventListener('keydown', handleKeyDown, true);
            tracker._reviewKeyHandler = null;
        };
    }, [viewMode, revealPhase, reviewCard, recallAttempt, requireGenerationSetting, preConfidence, selectedLapseReason, recallContext, tracker]);

    const handlePointerDown = (e: PointerEvent | MouseEvent) => {
        try {
            if (e.button !== 0) return;
            isDraggingRef.current = false;
            setIsDragging(false);
            dragStart.current = { x: e.clientX, y: e.clientY };

            if (launcherRef.current) {
                const rect = launcherRef.current.getBoundingClientRect();
                initialPos.current = { x: rect.left, y: rect.top };
                if ((launcherRef.current as any).setPointerCapture && (e as PointerEvent).pointerId !== undefined) {
                    try {
                        (launcherRef.current as any).setPointerCapture((e as PointerEvent).pointerId);
                    } catch (_) { }
                }
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Tracker', `Error on launcher pointerdown: ${errorMessage}`, { err });
        }
    };

    const handleLauncherClick = (e: MouseEvent) => {
        try {
            if (isDraggingRef.current) {
                e.preventDefault();
                e.stopPropagation();
                return;
            }
            safeFlushSync(() => {
                setIsOpen(true);
            });
            previouslyFocused.current = document.activeElement as HTMLElement;
            tracker._resetApproachMode();
            tracker.refreshWidgetState(true);
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Tracker', `Error on launcher click: ${errorMessage}`, { err });
        }
    };

    const handleLauncherKeyDown = (e: KeyboardEvent) => {
        try {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                safeFlushSync(() => {
                    setIsOpen(true);
                });
                tracker._resetApproachMode();
                tracker.refreshWidgetState(true);
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Tracker', `Error on launcher keydown: ${errorMessage}`, { err });
        }
    };

    const handleContextMenu = (e: MouseEvent) => {
        try {
            e.preventDefault();
            safeFlushSync(() => {
                setLauncherPos({ x: 0, y: 0, isCustom: false });
            });
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Tracker', `Error resetting launcher position via contextmenu: ${errorMessage}`, { err });
        }
    };

    const handleMinimize = () => {
        try {
            safeFlushSync(() => {
                setIsOpen(true);
            });
            safeFlushSync(() => {
                setIsOpen(false);
            });
            if (previouslyFocused.current) {
                previouslyFocused.current.focus();
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Tracker', `Error on minimize button click: ${errorMessage}`, { err });
        }
    };

    const handleClose = () => {
        try {
            safeFlushSync(() => {
                setIsOpen(true);
            });
            safeFlushSync(() => {
                setIsOpen(false);
            });
            if (showLauncherSetting && launcherRef.current) {
                launcherRef.current.focus();
            }
            if (previouslyFocused.current) {
                previouslyFocused.current.focus();
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Tracker', `Error on close button click: ${errorMessage}`, { err });
        }
    };

    const handleContainerKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
            e.preventDefault();
            handleClose();
            return;
        }
        if (e.key !== 'Tab' || !containerRef.current) return;
        const focusable = Array.from(
            containerRef.current.querySelectorAll<HTMLElement>('button, input, textarea, [tabindex]:not([tabindex="-1"])')
        ).filter(el => !el.hasAttribute('disabled') && el.style.display !== 'none');
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
        }
    };

    const handleSelectCardTab = (cid: string) => {
        try {
            if (tracker._draftSaveTimer) {
                void tracker.flushPendingDraftSave();
            }
            tracker._lastLocalDraftEditAt = 0;
            tracker._resetApproachMode();
            tracker._inEditMode = false;
            tracker.activeCardId = cid;
            setRecallGateNudge(false);
            tracker.refreshWidgetState(true);
        } catch (tabErr) {
            const errorMessage = tabErr instanceof Error ? tabErr.message : String(tabErr);
            Logger.error('Tracker', `Error switching card tab: ${errorMessage}`, { tabErr });
        }
    };

    const handleAddCardTab = (selectedType?: CardType) => {
        try {
            if (tracker._draftSaveTimer) {
                void tracker.flushPendingDraftSave();
            }
            tracker._lastLocalDraftEditAt = 0;
            tracker._resetApproachMode();
            tracker._inEditMode = false;
            tracker.activeCardId = '__new__';
            setRecallGateNudge(false);
            tracker.refreshWidgetState(true);
            if (selectedType) {
                setCardType(selectedType);
                tracker.currentCardType = selectedType;
                tracker.saveDraft();
            }
        } catch (tabErr) {
            const errorMessage = tabErr instanceof Error ? tabErr.message : String(tabErr);
            Logger.error('Tracker', `Error adding card tab: ${errorMessage}`, { tabErr });
        }
    };

    const handlePickerBack = () => {
        tracker._resetApproachMode();
        tracker.refreshWidgetState(true);
    };

    const handlePickerStart = () => {
        tracker.activeReviewFilter = activeTagChip === '__all__' ? null : activeTagChip;
        tracker._startReviewSession();
    };

    const handleReviewBack = () => {
        tracker._inReviewSession = false;
        tracker._isPracticeSession = false;
        tracker._practiceCardId = null;
        tracker._cleanupReviewKeyboard();
        tracker._resetApproachMode();
        tracker.activeReviewFilter = null;
        tracker.refreshWidgetState(true);
    };

    const handlePreConfidenceChange = (level: 1 | 2 | 3 | null) => {
        const clean = sanitizePreConfidence(level) ?? null;
        safeFlushSync(() => {
            setPreConfidence(clean);
            if (clean) {
                setSelectedLapseReason(null);
                setLapseNote('');
            }
        });
    };

    const handleSelectLapseReason = (reason: string | null) => {
        const clean = sanitizeLapseReason(reason) ?? null;
        safeFlushSync(() => {
            setSelectedLapseReason(clean);
            if (clean) {
                setPreConfidence(null);
            } else {
                setLapseNote('');
            }
        });
    };

    const handleReviewRate = (card: Card, rating: number) => {
        if (tracker.isRatingDebounced) return;
        tracker.isRatingDebounced = true;
        setTimeout(() => { tracker.isRatingDebounced = false; }, RATING_UI_DEBOUNCE_MS);

        const safeRating = sanitizeRating(rating);
        const timeTaken = tracker.cardStartTime ? Date.now() - tracker.cardStartTime : 0;
        const cleanMetadata = sanitizeRatingMetadata(safeRating, {
            preConfidence: preConfidence ?? undefined,
            lapseReason: selectedLapseReason ?? undefined,
            lapseNote
        });
        if (cleanMetadata) {
            tracker.handleRating(card, safeRating, timeTaken, cleanMetadata);
        } else {
            tracker.handleRating(card, safeRating, timeTaken);
        }
        setLapseNote('');
        if (recallContext?.kind === 'page-card') {
            tracker.refreshWidgetState(true);
        } else {
            tracker.showCard();
        }
    };

    const handleInsertTemplate = () => {
        const currentVal = tracker.approachInputRef?.current ? tracker.approachInputRef.current.value : approachText;
        if (currentVal.trim().length > 0) {
            if (!confirm('Existing notes detected. Click OK to replace with the structured template, or Cancel to keep your notes.')) {
                return;
            }
        }
        setApproachText(SOLVE_IT_TEMPLATE);
        tracker.currentApproachText = SOLVE_IT_TEMPLATE;
        if (approachRef.current) {
            approachRef.current.value = SOLVE_IT_TEMPLATE;
        }
        shouldFocusApproachRef.current = true;
        setApproachMode('edit');
        tracker.saveDraft(true);
    };

    const handleToggleBlindMode = (enabled: boolean) => {
        safeFlushSync(() => {
            setHideTagsDuringReview(enabled);
        });
        tracker.setBlindMode(enabled);
    };

    const handleToggleApproachMode = () => {
        if (approachMode === 'preview') {
            shouldFocusApproachRef.current = true;
            safeFlushSync(() => {
                setApproachMode('edit');
            });
            if (approachRef.current && approachRef.current.style.display !== 'none') {
                shouldFocusApproachRef.current = false;
                approachRef.current.focus();
            }
            return;
        }

        const latestText = approachRef.current ? approachRef.current.value : approachText;
        tracker.currentApproachText = latestText;
        tracker.saveDraft(true);
        safeFlushSync(() => {
            setApproachText(latestText);
            setApproachMode('preview');
        });
    };

    const isApproachPreview = approachMode === 'preview';
    const approachPreviewHtml = useMemo(() => {
        if ((viewMode !== 'author' && viewMode !== 'edit') || !isApproachPreview) {
            return '';
        }
        const renderMarkdownFn = getRenderMarkdown() || Markdown.render;
        return approachText.trim().length > 0
            ? renderMarkdownFn(approachText)
            : '<p class="fsrs-approach-preview-empty">No approach notes yet.</p>';
    }, [viewMode, isApproachPreview, approachText]);

    const utilsAny = tracker.utils as any;
    const problem = utilsAny && typeof utilsAny.extractProblemDetails === 'function' ? utilsAny.extractProblemDetails() : null;

    const showNavBar =
        viewMode !== 'tag-picker' &&
        !(viewMode === 'recall' && recallContext?.kind === 'interleaved-queue');
    const isBlindPrompt =
        viewMode === 'recall' && revealPhase === 'prompt' && hideTagsDuringReview;

    return (
        <Fragment>
            <TrackerFloatingLauncher
                launcherRef={launcherRef}
                isOpen={isOpen}
                showLauncher={showLauncherSetting}
                isDragging={isDragging}
                pos={launcherPos}
                onClick={handleLauncherClick}
                onPointerDown={handlePointerDown}
                onMouseDown={handlePointerDown}
                onKeyDown={handleLauncherKeyDown}
                onContextMenu={handleContextMenu}
            />
            <div
                ref={containerRef}
                id="algo-fsrs-container"
                role="dialog"
                aria-modal="true"
                aria-label="AlgoRecall Tracker"
                style={{ display: isOpen ? 'block' : 'none' }}
                onKeyDown={handleContainerKeyDown}
            >
                <div class="fsrs-container-inner">
                    <TrackerHeader
                        problemTitle={problem?.title}
                        globalDueCount={globalDueCount}
                        hideTagsDuringReview={hideTagsDuringReview}
                        onToggleBlindMode={viewMode === 'recall' && revealPhase === 'revealed' ? undefined : () => handleToggleBlindMode(!hideTagsDuringReview)}
                        onMinimize={handleMinimize}
                        onClose={handleClose}
                    />
                    {showNavBar ? (
                        <TrackerNavBar
                            cards={urlCards}
                            activeCardId={activeCardId}
                            tagRegistry={tracker.state.tagRegistry}
                            isBlindPrompt={isBlindPrompt}
                            onSelectCard={handleSelectCardTab}
                            onAddCard={handleAddCardTab}
                            onDeleteCard={(cardId) => tracker.handleDeleteCard(cardId)}
                        />
                    ) : null}
                    <div
                        id="fsrs-empty-url-hint"
                        class="fsrs-empty-url-hint"
                        style={{
                            display: urlCards.length === 0 && viewMode === 'author' ? 'block' : 'none'
                        }}
                    >
                        No cards tracked for this problem yet. Add your initial approach notes below to start!
                    </div>
                    <div
                        id="fsrs-feedback-banner"
                        class={`fsrs-feedback-banner${feedbackVisible ? ' fsrs-feedback-visible' : ''}${feedbackLeaving ? ' fsrs-feedback-leaving' : ''}`}
                        style={{ display: feedbackVisible ? 'block' : 'none' }}
                        role="status"
                        aria-live="polite"
                    >
                        <div>{feedbackMsg}</div>
                        {pendingLapseCardId ? (
                            <div class="fsrs-post-lapse-chips">
                                <span class="fsrs-post-lapse-label">Tag why it lapsed:</span>
                                {LAPSE_REASONS.map(r => (
                                    <button
                                        key={r.id}
                                        type="button"
                                        class="fsrs-secondary-btn fsrs-post-lapse-chip"
                                        data-post-lapse-reason={r.id}
                                        onClick={() => tracker.recordLapseReasonForCard(pendingLapseCardId, r.id)}
                                    >
                                        {r.label}
                                    </button>
                                ))}
                            </div>
                        ) : null}
                    </div>
                    {(viewMode === 'author' || viewMode === 'edit') ? (
                        <Fragment>
                        <div id="fsrs-body">
                            <div class="fsrs-tags-container">
                                <svg class="svg-icon fsrs-inline-icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                    <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
                                    <line x1="7" y1="7" x2="7.01" y2="7" />
                                </svg>
                                <input
                                    ref={tagsRef}
                                    type="text"
                                    id="fsrs-tags-input"
                                    class="fsrs-tags-input"
                                    aria-label="Add tags"
                                    placeholder="Add tags (comma separated)..."
                                    value={tagsText}
                                    onInput={(e) => {
                                        const val = (e.currentTarget as HTMLInputElement).value;
                                        setTagsText(val);
                                        tracker.currentTagsText = val;
                                        tracker.saveDraft();
                                    }}
                                />
                            </div>

                            <div class="fsrs-approach-header">
                                <div class="fsrs-approach-header-top">
                                    <label htmlFor="fsrs-approach">Your Approach</label>
                                    <div class="fsrs-approach-header-right">
                                        {!existingCardId && hasMeaningfulDraftContent({
                                            approach: approachText,
                                            timeComplexity: timeComplexityText,
                                            spaceComplexity: spaceComplexityText,
                                            triggerCue: triggerCueText,
                                            mentalModel: mentalModelText,
                                            plainSummary: plainSummaryText,
                                            confusableCardIds
                                        }) ? (
                                            <span
                                                id="fsrs-draft-indicator"
                                                class="fsrs-draft-indicator"
                                            >
                                                Saved as draft (included in backups, not yet an FSRS card)
                                            </span>
                                        ) : null}
                                        {!existingCardId ? (
                                            <div class="fsrs-type-segmented" role="radiogroup" aria-label="Card Type">
                                                <button
                                                    type="button"
                                                    role="radio"
                                                    aria-checked={cardType === 'basic'}
                                                    class={`fsrs-type-segment${cardType === 'basic' ? ' is-active' : ''}`}
                                                    data-card-type="basic"
                                                    onClick={() => {
                                                        setCardType('basic');
                                                        tracker.currentCardType = 'basic';
                                                        tracker.saveDraft();
                                                    }}
                                                >
                                                    Basic
                                                </button>
                                                <button
                                                    type="button"
                                                    role="radio"
                                                    aria-checked={cardType === 'cloze'}
                                                    class={`fsrs-type-segment${cardType === 'cloze' ? ' is-active' : ''}`}
                                                    data-card-type="cloze"
                                                    onClick={() => {
                                                        setCardType('cloze');
                                                        tracker.currentCardType = 'cloze';
                                                        tracker.saveDraft();
                                                    }}
                                                >
                                                    Cloze
                                                </button>
                                            </div>
                                        ) : null}
                                    </div>
                                </div>
                            </div>
                            <div class="fsrs-approach-wrapper">
                                <textarea
                                    ref={approachRef}
                                    id="fsrs-approach"
                                    class="fsrs-textarea"
                                    style={{ display: isApproachPreview ? 'none' : 'block' }}
                                    placeholder={cardType === 'cloze'
                                        ? 'Cloze: Wrap key phrases in {{c1::text}} to mask them during review.'
                                        : 'How did you solve this pattern? Jot down your key insights...'}
                                    value={approachText}
                                    onInput={(e) => {
                                        const val = (e.currentTarget as HTMLTextAreaElement).value;
                                        setApproachText(val);
                                        tracker.currentApproachText = val;
                                        tracker.saveDraft();
                                    }}
                                />
                                {isApproachPreview ? (
                                    <div
                                        id="fsrs-approach-preview"
                                        class="fsrs-approach-preview fsrs-markdown"
                                    >
                                        {cardType === 'cloze' ? (
                                            <div class="fsrs-cloze-preview-box">
                                                <ClozeRenderer
                                                    text={approachText}
                                                    activeIndex={1}
                                                    revealed={false}
                                                />
                                            </div>
                                        ) : (
                                            <div dangerouslySetInnerHTML={{ __html: approachPreviewHtml }} />
                                        )}
                                    </div>
                                ) : null}
                                <div class="fsrs-approach-toolbar" role="toolbar" {...({ focusgroup: 'toolbar wrap' } as Record<string, string>)} aria-label="Approach actions">
                                    <button
                                        id="fsrs-insert-template-btn"
                                        type="button"
                                        class="fsrs-toolbar-btn"
                                        title="Insert Structured Template"
                                        aria-label="Insert Structured Template"
                                        onClick={handleInsertTemplate}
                                    >
                                        <svg class="svg-icon fsrs-inline-icon" width="11" height="11" viewBox="0 0 24 24">
                                            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                                            <polyline points="14 2 14 8 20 8" />
                                            <line x1="16" y1="13" x2="8" y2="13" />
                                            <line x1="16" y1="17" x2="8" y2="17" />
                                        </svg>
                                        Template
                                    </button>
                                    <button
                                        id="fsrs-update-text-btn"
                                        type="button"
                                        class="fsrs-toolbar-btn"
                                        style={{ display: 'inline-flex' }}
                                        title={isApproachPreview ? 'Edit approach notes' : 'Preview approach notes'}
                                        aria-label={isApproachPreview ? 'Edit approach notes' : 'Preview approach notes'}
                                        onClick={handleToggleApproachMode}
                                    >
                                        {isApproachPreview ? (
                                            <Fragment>
                                                <svg class="svg-icon fsrs-inline-icon" width="11" height="11" viewBox="0 0 24 24">
                                                    <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                                                    <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                                                </svg>
                                                Edit
                                            </Fragment>
                                        ) : (
                                            <Fragment>
                                                <svg class="svg-icon fsrs-inline-icon" width="11" height="11" viewBox="0 0 24 24">
                                                    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                                                    <circle cx="12" cy="12" r="3" />
                                                </svg>
                                                Preview
                                            </Fragment>
                                        )}
                                    </button>
                                    {cardType === 'cloze' ? (
                                        <button
                                            id="fsrs-wrap-cloze-btn"
                                            type="button"
                                            class="fsrs-toolbar-btn"
                                            title="Wrap selected text in {{c1::...}} cloze deletion"
                                            aria-label="Wrap selected text in cloze deletion"
                                            onClick={() => {
                                                const textarea = approachRef.current;
                                                const currentVal = textarea ? textarea.value : approachText;
                                                let nextVal = currentVal;
                                                if (textarea && textarea.selectionStart !== textarea.selectionEnd) {
                                                    const start = textarea.selectionStart;
                                                    const end = textarea.selectionEnd;
                                                    const selected = currentVal.slice(start, end);
                                                    const wrapped = selected.startsWith('{{c') ? selected : `{{c1::${selected}}}`;
                                                    nextVal = currentVal.slice(0, start) + wrapped + currentVal.slice(end);
                                                } else {
                                                    const sep = currentVal.trim().length > 0 ? ' ' : '';
                                                    nextVal = `${currentVal}${sep}{{c1::key idea}}`;
                                                }
                                                setApproachText(nextVal);
                                                tracker.currentApproachText = nextVal;
                                                if (textarea) textarea.value = nextVal;
                                                setApproachMode('edit');
                                                tracker.saveDraft();
                                            }}
                                        >
                                            + Cloze
                                        </button>
                                    ) : null}
                                    <button
                                        id="fsrs-fullscreen-btn"
                                        type="button"
                                        class="fsrs-toolbar-btn"
                                        title="Open in fullscreen new tab"
                                        aria-label="Open in fullscreen new tab"
                                        onClick={() => tracker.handleFullscreen()}
                                    >
                                        <svg class="svg-icon fsrs-inline-icon" width="11" height="11" viewBox="0 0 24 24">
                                            <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                                            <polyline points="15 3 21 3 21 9" />
                                            <line x1="10" y1="14" x2="21" y2="3" />
                                        </svg>
                                        Fullscreen
                                    </button>
                                </div>
                            </div>

                            <SmoothDisclosure
                                className="fsrs-cues-disclosure"
                                open={cuesOpen}
                                onToggle={setCuesOpen}
                                summary={
                                    <Fragment>
                                        Cognitive Cues &amp; Complexity <span class="fsrs-optional-badge">(Optional)</span>
                                    </Fragment>
                                }
                            >
                                <div class="fsrs-form-group">
                                    <label htmlFor="fsrs-trigger-cue-input" class="fsrs-field-label">Trigger Cue</label>
                                    <input
                                        id="fsrs-trigger-cue-input"
                                        type="text"
                                        class="fsrs-input"
                                        placeholder="What signal in the prompt points to this pattern?"
                                        value={triggerCueText}
                                        onInput={(e) => {
                                            const val = (e.currentTarget as HTMLInputElement).value;
                                            setTriggerCueText(val);
                                            tracker.currentTriggerCue = val;
                                            tracker.saveDraft();
                                        }}
                                    />
                                </div>
                                <div class="fsrs-form-group">
                                    <label htmlFor="fsrs-mental-model-input" class="fsrs-field-label">Mental Model</label>
                                    <input
                                        id="fsrs-mental-model-input"
                                        type="text"
                                        class="fsrs-input"
                                        placeholder="Core invariant or analogy..."
                                        value={mentalModelText}
                                        onInput={(e) => {
                                            const val = (e.currentTarget as HTMLInputElement).value;
                                            setMentalModelText(val);
                                            tracker.currentMentalModel = val;
                                            tracker.saveDraft();
                                        }}
                                    />
                                </div>
                                <div class="fsrs-form-group">
                                    <label htmlFor="fsrs-plain-summary-input" class="fsrs-field-label">Core Idea (Plain Summary)</label>
                                    <input
                                        id="fsrs-plain-summary-input"
                                        type="text"
                                        class="fsrs-input"
                                        placeholder="One-line plain English summary..."
                                        value={plainSummaryText}
                                        onInput={(e) => {
                                            const val = (e.currentTarget as HTMLInputElement).value;
                                            setPlainSummaryText(val);
                                            tracker.currentPlainSummary = val;
                                            tracker.saveDraft();
                                        }}
                                    />
                                </div>
                                <div class="fsrs-form-grid">
                                    <div class="fsrs-form-group">
                                        <label htmlFor="fsrs-time-complexity-input" class="fsrs-field-label">Time</label>
                                        <input
                                            id="fsrs-time-complexity-input"
                                            type="text"
                                            class="fsrs-input"
                                            placeholder="e.g. O(n log n)"
                                            value={timeComplexityText}
                                            onInput={(e) => {
                                                const val = (e.currentTarget as HTMLInputElement).value;
                                                setTimeComplexityText(val);
                                                tracker.currentTimeComplexity = val;
                                                tracker.saveDraft();
                                            }}
                                        />
                                    </div>
                                    <div class="fsrs-form-group">
                                        <label htmlFor="fsrs-space-complexity-input" class="fsrs-field-label">Space</label>
                                        <input
                                            id="fsrs-space-complexity-input"
                                            type="text"
                                            class="fsrs-input"
                                            placeholder="e.g. O(n)"
                                            value={spaceComplexityText}
                                            onInput={(e) => {
                                                const val = (e.currentTarget as HTMLInputElement).value;
                                                setSpaceComplexityText(val);
                                                tracker.currentSpaceComplexity = val;
                                                tracker.saveDraft();
                                            }}
                                        />
                                    </div>
                                </div>
                            </SmoothDisclosure>
                        </div>
                        <div class="fsrs-pinned-footer">
                            {viewMode === 'edit' && existingCardId ? (
                                <div class="fsrs-edit-actions">
                                    <button
                                        id="fsrs-save-edit-btn"
                                        type="button"
                                        class="fsrs-primary-btn"
                                        onClick={() => tracker.exitEditModeToRecall(true)}
                                    >
                                        Save &amp; Done
                                    </button>
                                    <button
                                        id="fsrs-cancel-edit-btn"
                                        type="button"
                                        class="fsrs-secondary-btn"
                                        onClick={() => tracker.exitEditModeToRecall(false)}
                                    >
                                        Back to Recall
                                    </button>
                                </div>
                            ) : (
                                <div class="fsrs-rating-section">
                                    <p id="fsrs-action-label" class="fsrs-rating-label">{actionLabelText}</p>
                                    <TrackerRatingBar
                                        onRate={(r) => tracker.handleRatingBarClick(r)}
                                        lastRating={lastRating}
                                        existingId={existingCardId}
                                        savedRatingSuccess={savedRatingNum}
                                    />
                                </div>
                            )}
                        </div>
                        </Fragment>
                    ) : null}

                    {(viewMode === 'tag-picker' || viewMode === 'recall') ? (
                        <Fragment>
                            <div id="fsrs-review-ui">
                                {viewMode === 'tag-picker' ? (
                                    <TrackerTagPicker
                                        uniqueTags={uniqueTags}
                                        allDueCount={allDueCount}
                                        tagCounts={tagCounts}
                                        activeTagChip={activeTagChip}
                                        tagRegistry={tracker.state.tagRegistry}
                                        hideTagsDuringReview={hideTagsDuringReview}
                                        onToggleBlindMode={handleToggleBlindMode}
                                        onSelectTagChip={(tag) => {
                                            tracker.activeReviewFilter = tag === '__all__' ? null : tag;
                                            safeFlushSync(() => {
                                                setActiveTagChip(tag);
                                            });
                                        }}
                                        onBack={handlePickerBack}
                                        onStartReview={handlePickerStart}
                                    />
                                ) : null}

                                {viewMode === 'recall' && reviewCard ? (
                                    <TrackerCardReviewView
                                        card={reviewCard}
                                        index={reviewIndex}
                                        total={totalToReview}
                                        activeFilter={tracker.activeReviewFilter}
                                        tagRegistry={tracker.state.tagRegistry}
                                        isAnswerShown={isAnswerShown}
                                        requireGeneration={requireGenerationSetting}
                                        recallAttempt={recallAttempt}
                                        onRecallAttemptChange={setRecallAttempt}
                                        preConfidence={preConfidence}
                                        onPreConfidenceChange={handlePreConfidenceChange}
                                        selectedLapseReason={selectedLapseReason}
                                        onSelectLapseReason={handleSelectLapseReason}
                                        lapseNote={lapseNote}
                                        onLapseNoteChange={setLapseNote}
                                        hideTagsUntilReveal={hideTagsDuringReview}
                                        isInterleaved={interleaveQueueSetting}
                                        allCards={tracker.state?.cards || []}
                                        massedPracticeWarning={massedPracticeWarning}
                                        onDismissMassedWarning={() => setMassedPracticeWarning(false)}
                                        onSwitchToInterleaved={() => {
                                            tracker.activeReviewFilter = null;
                                            setMassedPracticeWarning(false);
                                            tracker.consecutiveSameTagCount = 0;
                                            tracker._startReviewSession();
                                        }}
                                        recallContext={recallContext}
                                        onEditNotes={() => tracker.enterEditModeForCard(reviewCard.id, true)}
                                        onFullscreen={() => tracker.openQuickEditForCard(reviewCard)}
                                        recallGateNudge={recallGateNudge}
                                        onClearRecallGateNudge={() => setRecallGateNudge(false)}
                                        recallAttemptRef={recallAttemptRef}
                                        onShowAnswer={() => {
                                            setRecallGateNudge(false);
                                            safeFlushSync(() => {
                                                setRevealPhase('revealed');
                                            });
                                        }}
                                        onSkipReveal={() => {
                                            setRecallGateNudge(false);
                                            safeFlushSync(() => {
                                                setRevealPhase('revealed');
                                            });
                                        }}
                                        onBack={recallContext?.kind !== 'page-card' ? handleReviewBack : undefined}
                                        onRate={(r) => handleReviewRate(reviewCard, r)}
                                        pinFooterExternally={true}
                                    />
                                ) : null}
                            </div>
                            {viewMode === 'recall' && reviewCard ? (
                                <TrackerReviewFooter
                                    isAnswerShown={isAnswerShown}
                                    isDueNow={(reviewCard.due || 0) <= Date.now()}
                                    needsRecallGate={Boolean(requireGenerationSetting && !(reviewCard.cardType === 'cloze' && parseClozeText(reviewCard.approach || '').indices.length > 0))}
                                    disableAgainHard={Boolean(sanitizePreConfidence(preConfidence))}
                                    disableGoodEasy={Boolean(sanitizeLapseReason(selectedLapseReason))}
                                    onRate={(rawRating) => {
                                        const safeRating = sanitizeRating(rawRating);
                                        if (safeRating <= 2 && sanitizePreConfidence(preConfidence)) {
                                            handlePreConfidenceChange(null);
                                        } else if (safeRating >= 3 && sanitizeLapseReason(selectedLapseReason)) {
                                            handleSelectLapseReason(null);
                                        }
                                        handleReviewRate(reviewCard, safeRating);
                                    }}
                                    onAttemptReveal={() => {
                                        const needsGate = Boolean(requireGenerationSetting && !(reviewCard.cardType === 'cloze' && parseClozeText(reviewCard.approach || '').indices.length > 0));
                                        if (needsGate && recallAttempt.trim().length === 0) {
                                            setRecallGateNudge(true);
                                            recallAttemptRef.current?.focus();
                                            return;
                                        }
                                        setRecallGateNudge(false);
                                        safeFlushSync(() => {
                                            setRevealPhase('revealed');
                                        });
                                    }}
                                    onSkipReveal={() => {
                                        setRecallGateNudge(false);
                                        safeFlushSync(() => {
                                            setRevealPhase('revealed');
                                        });
                                    }}
                                />
                            ) : null}
                        </Fragment>
                    ) : null}
                </div>
            </div>
        </Fragment>
    );
};

// ==========================================
// TRACKER CONTROLLER CLASS (FULL COMPATIBILITY)
// ==========================================

/**
 * @class Tracker
 * @description Main Spaced Repetition floating widget interface injected inside target domains.
 * Pure declarative controller class with zero imperative DOM queries or mutations.
 */
export class Tracker {
    /** Optional topic tag filter restricting due cards in the active review queue. */
    activeReviewFilter: string | null;
    /** Current zero-based index of the card being reviewed. */
    reviewIndex: number;
    /** Total cards queued for review in the active session. */
    totalToReview: number;
    /** Optional single card ID when practicing a specific card on demand. */
    _practiceCardId: string | null = null;
    /** True when the active review session is a single-card practice run. */
    _isPracticeSession: boolean = false;
    /** True while a review session is actively displayed so background storage syncs don't kick back to edit. */
    _inReviewSession: boolean = false;
    /** True when the user explicitly unlocked Edit mode for an existing card. */
    _inEditMode: boolean = false;
    /** Document keydown event handler for review hotkeys (1-4, Space, Enter). */
    _reviewKeyHandler: ((e: KeyboardEvent) => void) | null;
    /** Flag tracking whether event listeners are registered. */
    isListenersBound: boolean;
    /** Timestamp when the current card was displayed to compute review duration. */
    cardStartTime?: number;
    /** ID of the active card displayed in the widget tab navigation, or '__new__' for creation mode. */
    activeCardId: string | null;
    /** Short debounce flag preventing duplicate button clicks during rating animations. */
    isRatingDebounced: boolean;
    /** Tracks whether UI component hierarchy has been mounted into the DOM. */
    isMounted: boolean;
    /** In-memory cache of current approach text input. */
    currentApproachText: string;
    /** In-memory cache of current tags text input. */
    currentTagsText: string;
    /** In-memory cache of current time complexity input. */
    currentTimeComplexity: string;
    /** In-memory cache of current space complexity input. */
    currentSpaceComplexity: string;
    /** In-memory cache of current trigger cue input. */
    currentTriggerCue: string;
    /** In-memory cache of current mental model input. */
    currentMentalModel: string;
    /** In-memory cache of plain summary preserved from draft/editor. */
    currentPlainSummary: string;
    /** In-memory cache of confusable card IDs preserved from draft/editor. */
    currentConfusableCardIds: string[];
    /** In-memory cache of selected card type (`basic | cloze`). */
    currentCardType: CardType;
    /** Consecutive review count sharing the same primary tag in the current session. */
    consecutiveSameTagCount: number;
    /** Primary tag ID of the most recently rated card in the current session. */
    lastReviewedPrimaryTag: string | null;

    /** Component element references. */
    approachInputRef: RefObject<HTMLTextAreaElement | null> | null;
    tagsInputRef: RefObject<HTMLInputElement | null> | null;
    launcherRef: RefObject<HTMLDivElement | null> | null;
    containerRef: RefObject<HTMLDivElement | null> | null;

    /** Registered Preact state control delegates. */
    _appControls: TrackerAppControls | null;

    /** Timer ID for auto-hiding the post-review feedback banner. */
    _feedbackTimeout: ReturnType<typeof setTimeout> | null;

    /** Timer ID for starting the Apple HIG exit transition before hiding the banner. */
    _feedbackLeaveTimeout: ReturnType<typeof setTimeout> | null;

    /** Tracks the last hydrated URL+card key for default approach mode selection. */
    _lastApproachModeKey: string | null;

    /** Debounce timer for persisting draft changes. */
    _draftSaveTimer: ReturnType<typeof setTimeout> | null;

    /** Monotonic generation counter to discard stale async draft hydration callbacks. */
    _draftRefreshGeneration: number;

    /** Timestamp of the most recent local draft edit to guard against storage echo overwrites. */
    _lastLocalDraftEditAt: number;

    /** Keys of drafts currently being deleted so immediate refreshWidgetState ignores stale storage reads. */
    _pendingDeletedDraftKeys: Set<string>;

    /** Once-per-instance guard so stale-context refresh notices do not spam toasts. */
    private staleContextNotified: boolean = false;

    /** Tracks the last rendered view mode and page-card ID to avoid resetting in-progress recall on passive refreshes. */
    private _currentViewMode: TrackerViewMode | null = null;
    private _currentRecallCardId: string | null = null;
    private _blindModeWriteSeq: number = 0;
    private _fallbackState: AlgoRecallState | null = null;

    /**
     * Initializes default widget state and binds callback handlers.
     */
    constructor() {
        this.activeReviewFilter = null;
        this.reviewIndex = 0;
        this.totalToReview = 0;
        this._reviewKeyHandler = null;
        this.isListenersBound = false;
        this.cardStartTime = 0;
        this.activeCardId = null;
        this.isRatingDebounced = false;
        this.isMounted = false;
        this.currentApproachText = '';
        this.currentTagsText = '';
        this.currentTimeComplexity = '';
        this.currentSpaceComplexity = '';
        this.currentTriggerCue = '';
        this.currentMentalModel = '';
        this.currentPlainSummary = '';
        this.currentConfusableCardIds = [];
        this.currentCardType = 'basic';
        this.consecutiveSameTagCount = 0;
        this.lastReviewedPrimaryTag = null;
        this.approachInputRef = null;
        this.tagsInputRef = null;
        this.launcherRef = null;
        this.containerRef = null;
        this._appControls = null;
        this._feedbackTimeout = null;
        this._feedbackLeaveTimeout = null;
        this._lastApproachModeKey = null;
        this._draftSaveTimer = null;
        this._draftRefreshGeneration = 0;
        this._lastLocalDraftEditAt = 0;
        this._pendingDeletedDraftKeys = new Set();

        // Bind functions to avoid lexical context issues
        this.saveDraft = this.saveDraft.bind(this);
    }

    /**
     * Returns true when the user is actively typing in the draft approach or tags inputs.
     */
    isActivelyEditingDraft(): boolean {
        try {
            if (this._draftSaveTimer !== null) return true;
            if (this._lastLocalDraftEditAt > 0 && (Date.now() - this._lastLocalDraftEditAt) < 1000) return true;
            const activeEl = typeof document !== 'undefined' ? document.activeElement as HTMLElement | null : null;
            const draftFieldIds = new Set([
                'fsrs-trigger-cue-input',
                'fsrs-mental-model-input',
                'fsrs-plain-summary-input',
                'fsrs-time-complexity-input',
                'fsrs-space-complexity-input'
            ]);
            if (activeEl && (
                activeEl === this.approachInputRef?.current ||
                activeEl === this.tagsInputRef?.current ||
                draftFieldIds.has(activeEl.id)
            )) {
                return true;
            }
        } catch (_) { }
        return false;
    }

    /**
     * Resets the tracked approach mode hydration key so the next refresh applies
     * the default Preview/Edit mode for the active card or draft.
     * @internal
     */
    _resetApproachMode(): void {
        this._lastApproachModeKey = null;
    }

    /**
     * Registers the active Preact TrackerApp controls with this controller.
     * @internal
     */
    _registerApp(controls: TrackerAppControls): void {
        this._appControls = controls;
        this.approachInputRef = controls.approachRef;
        this.tagsInputRef = controls.tagsRef;
        this.launcherRef = controls.launcherRef;
        this.containerRef = controls.containerRef;
    }

    /**
     * Unregisters the active Preact TrackerApp controls.
     * @internal
     */
    _unregisterApp(): void {
        this._clearFeedbackTimers();
        this._appControls = null;
        this.approachInputRef = null;
        this.tagsInputRef = null;
        this.launcherRef = null;
        this.containerRef = null;
    }

    /**
     * Safely retrieves the shared content script state from `window.AlgoRecall.state`.
     * @returns {AlgoRecallState}
     */
    get state(): AlgoRecallState {
        try {
            const globalObj = getAlgoRecallGlobal();
            if (!globalObj.state) {
                if (!this._fallbackState) {
                    this._fallbackState = { cards: [], topicWeights: {}, scheduler: new FsrsScheduler() };
                }
                globalObj.state = this._fallbackState as any;
            }
            return globalObj.state as AlgoRecallState;
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Tracker', `Failed to get AlgoRecall state: ${errorMessage}`, { err });
            if (!this._fallbackState) {
                this._fallbackState = { cards: [], topicWeights: {}, scheduler: new FsrsScheduler() };
            }
            return this._fallbackState;
        }
    }

    /**
     * Safely retrieves content script DOM and title utilities.
     * @returns {AppUtils}
     */
    get utils(): AppUtils {
        try {
            return getAlgoRecallGlobal().Utils;
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Tracker', `Failed to get AlgoRecall utils: ${errorMessage}`, { err });
            return { getAutoTags: () => [], getExtractedProblemTitle: () => '' };
        }
    }

    /**
     * Safely retrieves the in-page notifier controller.
     * @returns {unknown}
     */
    get notifier(): unknown {
        try {
            return getAlgoRecallGlobal().Notifier;
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Tracker', `Failed to get AlgoRecall notifier: ${errorMessage}`, { err });
            return null;
        }
    }

    /**
     * Commits the current flashcard collection array to `chrome.storage.local`.
     * 
     * @returns {void}
     */
    saveCards(): void {
        const logger = getLogger();
        try {
            if (!isExtensionContextValid() || !chrome.storage?.local) return;
            if (logger) logger.info('Tracker', `Saving ${this.state.cards.length} FSRS cards to storage`);
            chrome.storage.local.set({ fsrsCards: this.state.cards }, () => {
                try {
                    if (chrome.runtime.lastError) {
                        const errorMessage = chrome.runtime.lastError.message || String(chrome.runtime.lastError);
                        Logger.error('Tracker', `Chrome storage error saving FSRS cards: ${errorMessage}`, { error: chrome.runtime.lastError });
                    }
                } catch (callbackErr) {
                    const errorMessage = callbackErr instanceof Error ? callbackErr.message : String(callbackErr);
                    Logger.error('Tracker', `Error in saveCards storage callback: ${errorMessage}`, { callbackErr });
                }
            });
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            if (logger) logger.error('Tracker', `Failed to save FSRS cards to storage: ${errorMessage}`, { cardCount: this.state.cards?.length || 0, err });
        }
    }

    /**
     * Increments the user's daily review count in `fsrsActivity` storage dictionary,
     * indexed by the current local calendar date string (YYYY-MM-DD).
     * 
     * @returns {void}
     */
    logReviewActivity(): void {
        const logger = getLogger();
        try {
            if (!isExtensionContextValid() || !chrome.storage?.local) return;
            chrome.storage.local.get(['fsrsActivity'], (result: StorageData & { fsrsActivity?: Record<string, number> }) => {
                try {
                    if (chrome.runtime.lastError) {
                        const errorMessage = chrome.runtime.lastError.message || String(chrome.runtime.lastError);
                        Logger.error('Tracker', `Chrome storage error getting fsrsActivity: ${errorMessage}`, { error: chrome.runtime.lastError });
                        return;
                    }
                    const activity = result.fsrsActivity || {};
                    const today = new Date();
                    const dateString = new Date(today.getTime() - (today.getTimezoneOffset() * 60000)).toISOString().split('T')[0];
                    activity[dateString] = (activity[dateString] || 0) + 1;
                    chrome.storage.local.set({ fsrsActivity: activity }, () => {
                        try {
                            if (chrome.runtime.lastError) {
                                const errorMessage = chrome.runtime.lastError.message || String(chrome.runtime.lastError);
                                Logger.error('Tracker', `Chrome storage error setting fsrsActivity: ${errorMessage}`, { error: chrome.runtime.lastError });
                            }
                        } catch (setErr) {
                            const errorMessage = setErr instanceof Error ? setErr.message : String(setErr);
                            Logger.error('Tracker', `Error setting activity log: ${errorMessage}`, { setErr });
                        }
                    });
                    if (logger) logger.debug('Tracker', `Logged review activity for ${dateString}: ${activity[dateString]} reviews`);
                } catch (innerErr) {
                    const errorMessage = innerErr instanceof Error ? innerErr.message : String(innerErr);
                    if (logger) logger.error('Tracker', `Error in logReviewActivity callback: ${errorMessage}`, { innerErr });
                }
            });
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            if (logger) logger.error('Tracker', `Failed to fetch activity storage: ${errorMessage}`, { err });
        }
    }

    /**
     * Pushes updated extension settings reactively into TrackerApp without
     * clobbering active typing or resetting in-progress review/edit state.
     */
    syncExtensionSettings(settings: ExtensionSettings): void {
        try {
            this.state.extensionSettings = {
                ...(this.state.extensionSettings || {}),
                ...settings
            };
            const merged = this.state.extensionSettings;
            safeFlushSync(() => {
                if (this._appControls) {
                    this._appControls.setShowLauncherSetting(merged.showLauncher !== false);
                    this._appControls.setHideTagsDuringReview(Boolean(merged.hideTagsDuringReview));
                    this._appControls.setRequireGenerationSetting(merged.requireGenerationBeforeReveal !== false);
                    this._appControls.setInterleaveQueueSetting(merged.interleaveReviewQueue !== false);
                }
            });
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Tracker', `Failed to sync extension settings: ${errorMessage}`, { err });
        }
    }

    /**
     * Enters explicit Edit mode for an existing card, guarding with a confirmation
     * prompt when any cognitive gate (Blind Mode or Recall Gate) is active.
     */
    enterEditModeForCard(cardId: string, skipConfirm = false): void {
        try {
            const blindOn = Boolean(this.state.extensionSettings?.hideTagsDuringReview);
            const recallGateOn = this.state.extensionSettings?.requireGenerationBeforeReveal !== false;
            if (!skipConfirm && (blindOn || recallGateOn)) {
                if (!confirm('Editing reveals tags and approach without recording recall. Continue?')) {
                    return;
                }
            }
            this._inEditMode = true;
            this._inReviewSession = false;
            this.activeCardId = cardId;
            this._resetApproachMode();
            this.refreshWidgetState(false);
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Tracker', `Failed to enter edit mode: ${errorMessage}`, { cardId, err });
        }
    }

    /**
     * Exits Edit mode back to spoiler-free Recall mode, optionally saving edits first.
     */
    exitEditModeToRecall(saveChanges: boolean): void {
        try {
            if (saveChanges) {
                this.handleUpdateText();
            }
            this._inEditMode = false;
            this._resetApproachMode();
            this.refreshWidgetState(true);
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Tracker', `Failed to exit edit mode: ${errorMessage}`, { err });
        }
    }

    /**
     * Completes an early-review practice pass on a page card without mutating FSRS state.
     */
    handlePageCardPracticeDone(): void {
        try {
            safeFlushSync(() => {
                if (this._appControls) {
                    this._appControls.setRevealPhase('prompt');
                    this._appControls.setRecallAttempt('');
                    this._appControls.setPreConfidence(null);
                    this._appControls.setSelectedLapseReason(null);
                    this._showFeedbackBanner('Practice completed (schedule unchanged)', 2500);
                }
            });
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Tracker', `Failed to finish practice pass: ${errorMessage}`, { err });
        }
    }

    /**
     * Synchronizes the floating widget UI status to align with the current problem page.
     * Routes deterministically:
     * - Existing cards on URL -> 'recall' (prompt phase, earliest-due card selected)
     * - Zero cards on URL or '__new__' -> 'author' (hydrating approachDrafts)
     * - Explicit edit mode -> 'edit'
     * 
     * @returns {void}
     */
    refreshWidgetState(forceReset = false): void {
        try {
            if (!isExtensionContextValid()) {
                if (!this.staleContextNotified) {
                    this.staleContextNotified = true;
                    const logger = getLogger();
                    if (logger) {
                        logger.warn('Tracker', 'Extension context invalidated. Ignoring refresh.');
                    }
                    const notifier = (this.notifier as any) || (getAlgoRecallGlobal() as any)?.Notifier || Notifier;
                    if (notifier?.showPageNotification) {
                        notifier.showPageNotification('AlgoRecall Notice', 'Extension updated. Please refresh the page.', 'test');
                    }
                }
                return;
            }
            this.staleContextNotified = false;

            const globalDueCount = this.getDueCards().length;

            if (!forceReset && (this._inReviewSession || this._currentViewMode === 'tag-picker')) {
                ensureCardIds(this.state.cards);
                const targetCleanUrl = cleanUrl(window.location.href);
                const urlCards = getCardsForUrl(this.state.cards, targetCleanUrl);
                safeFlushSync(() => {
                    if (this._appControls) {
                        this._appControls.setUrlCards(urlCards);
                        this._appControls.setGlobalDueCount(globalDueCount);
                        this._appControls.setHideTagsDuringReview(Boolean(this.state.extensionSettings?.hideTagsDuringReview));
                        this._appControls.setRequireGenerationSetting(this.state.extensionSettings?.requireGenerationBeforeReveal !== false);
                        this._appControls.setInterleaveQueueSetting(this.state.extensionSettings?.interleaveReviewQueue !== false);
                    }
                });
                return;
            }

            const draftModeCleanUrl = cleanUrl(window.location.href);
            const draftModeUrlCards = getCardsForUrl(this.state.cards || [], draftModeCleanUrl);
            const isSameAuthorOrEditSession =
                (this._inEditMode && this._currentViewMode === 'edit') ||
                (this._currentViewMode === 'author' && (draftModeUrlCards.length === 0 || this.activeCardId === '__new__'));
            if (!forceReset && isSameAuthorOrEditSession && this.isActivelyEditingDraft()) {
                ensureCardIds(this.state.cards);
                const targetCleanUrl = cleanUrl(window.location.href);
                const urlCards = getCardsForUrl(this.state.cards, targetCleanUrl);
                safeFlushSync(() => {
                    if (this._appControls) {
                        this._appControls.setUrlCards(urlCards);
                        this._appControls.setGlobalDueCount(globalDueCount);
                    }
                });
                return;
            }

            if (forceReset) {
                this.clearFeedbackBanner();
                this._inReviewSession = false;
                this._inEditMode = false;
                this._isPracticeSession = false;
                this._practiceCardId = null;
                this._cleanupReviewKeyboard();
                this.activeReviewFilter = null;
            }

            ensureCardIds(this.state.cards);
            const targetCleanUrl = cleanUrl(window.location.href);
            const urlCards = getCardsForUrl(this.state.cards, targetCleanUrl);
            const now = Date.now();

            const pickDefaultUrlCard = (): string | null => {
                if (urlCards.length === 0) return null;
                const dueOnUrl = urlCards
                    .filter(c => typeof c.due === 'number' && c.due <= now)
                    .sort((a, b) => a.due - b.due);
                return dueOnUrl.length > 0 ? dueOnUrl[0].id : urlCards[0].id;
            };

            if (this.activeCardId === '__new__') {
                // Keep on new card author slot
                this._inEditMode = false;
            } else if (this.activeCardId) {
                const exists = urlCards.find(c => c.id === this.activeCardId);
                if (!exists) {
                    this.activeCardId = pickDefaultUrlCard();
                    this._inEditMode = false;
                }
            } else {
                this.activeCardId = pickDefaultUrlCard();
                this._inEditMode = false;
            }

            const activeCard = (this.activeCardId && this.activeCardId !== '__new__')
                ? urlCards.find(c => c.id === this.activeCardId)
                : null;
            const modeKey = `${targetCleanUrl}::${this.activeCardId ?? '__none__'}`;
            const shouldSyncDefaultMode = this._lastApproachModeKey !== modeKey;

            safeFlushSync(() => {
                if (this._appControls) {
                    this._appControls.setUrlCards(urlCards);
                    this._appControls.setActiveCardId(this.activeCardId);
                    this._appControls.setGlobalDueCount(globalDueCount);
                    this._appControls.setHideTagsDuringReview(Boolean(this.state.extensionSettings?.hideTagsDuringReview));
                    this._appControls.setRequireGenerationSetting(this.state.extensionSettings?.requireGenerationBeforeReveal !== false);
                    this._appControls.setInterleaveQueueSetting(this.state.extensionSettings?.interleaveReviewQueue !== false);

                    if (activeCard) {
                        this.currentApproachText = activeCard.approach || '';
                        const tagNames = TagRegistry.hydrate(activeCard.tags || [], this.state.tagRegistry || []);
                        this.currentTagsText = tagNames.join(', ');
                        this.currentTimeComplexity = activeCard.timeComplexity || '';
                        this.currentSpaceComplexity = activeCard.spaceComplexity || '';
                        this.currentTriggerCue = activeCard.triggerCue || '';
                        this.currentMentalModel = activeCard.mentalModel || '';
                        this.currentPlainSummary = activeCard.plainSummary || '';
                        this.currentConfusableCardIds = Array.isArray(activeCard.confusableCardIds) ? [...activeCard.confusableCardIds] : [];
                        this.currentCardType = activeCard.cardType || 'basic';

                        this._appControls.setExistingCardId(activeCard.id);
                        this._appControls.setLastRating((activeCard as any).lastRating);

                        if (this._inEditMode) {
                            this._currentViewMode = 'edit';
                            this._currentRecallCardId = null;
                            this._appControls.setViewMode('edit');
                            this._appControls.setRecallContext(null);
                            this._appControls.setReviewCard(null);
                            this._appControls.setApproachText(this.currentApproachText);
                            this._appControls.setTagsText(this.currentTagsText);
                            this._appControls.setTimeComplexityText(this.currentTimeComplexity);
                            this._appControls.setSpaceComplexityText(this.currentSpaceComplexity);
                            this._appControls.setTriggerCueText(this.currentTriggerCue);
                            this._appControls.setMentalModelText(this.currentMentalModel);
                            this._appControls.setPlainSummaryText(this.currentPlainSummary);
                            this._appControls.setConfusableCardIds(this.currentConfusableCardIds);
                            this._appControls.setCardType(this.currentCardType);
                            if (this.approachInputRef?.current && this.approachInputRef.current.value !== this.currentApproachText) {
                                this.approachInputRef.current.value = this.currentApproachText;
                            }
                            if (this.tagsInputRef?.current && this.tagsInputRef.current.value !== this.currentTagsText) {
                                this.tagsInputRef.current.value = this.currentTagsText;
                            }
                            if (shouldSyncDefaultMode) {
                                this._lastApproachModeKey = modeKey;
                                this._appControls.setApproachMode('edit');
                            }
                            this._appControls.setActionLabelText(`Editing Card ${urlCards.indexOf(activeCard) + 1}:`);
                            this._appControls.setShowUpdateBtn(true);
                            this._appControls.setShowDeleteBtn(true);
                        } else {
                            // Default existing-card entry: spoiler-free Recall mode (prompt phase)
                            // Preserve active recall progress (revealPhase, recallAttempt, preConfidence)
                            // when passively refreshing the same page card without forceReset.
                            const preserveRecallProgress =
                                !forceReset &&
                                this._currentViewMode === 'recall' &&
                                this._currentRecallCardId === activeCard.id;
                            const isDue = typeof activeCard.due !== 'number' || activeCard.due <= now;
                            this._currentViewMode = 'recall';
                            this._currentRecallCardId = activeCard.id;
                            this._appControls.setViewMode('recall');
                            this._appControls.setRecallContext({
                                kind: 'page-card',
                                cardId: activeCard.id,
                                isDue
                            });
                            this._appControls.setReviewCard(activeCard);
                            this._appControls.setReviewIndex(urlCards.indexOf(activeCard) + 1);
                            this._appControls.setTotalToReview(urlCards.length);
                            if (!preserveRecallProgress) {
                                this.cardStartTime = now;
                                this._appControls.setRevealPhase('prompt');
                                this._appControls.setRecallAttempt('');
                                this._appControls.setPreConfidence(null);
                                this._appControls.setSelectedLapseReason(null);
                            }
                        }
                    } else {
                        // Zero cards on URL or '+ Add Card' -> Author mode
                        this._currentViewMode = 'author';
                        this._currentRecallCardId = null;
                        this._appControls.setViewMode('author');
                        this._appControls.setRevealPhase('prompt');
                        this._appControls.setRecallContext(null);
                        this._appControls.setReviewCard(null);
                        this._appControls.setActionLabelText('Save & Rate Initial Difficulty for New Card:');
                        this._appControls.setShowUpdateBtn(false);
                        this._appControls.setShowDeleteBtn(false);
                        this._appControls.setExistingCardId(undefined);
                        this._appControls.setLastRating(undefined);

                        const isNewCardSlot = this.activeCardId === '__new__';
                        const draftKey = getDraftKey(targetCleanUrl, isNewCardSlot);
                        const refreshGen = ++this._draftRefreshGeneration;
                        if (!isExtensionContextValid() || !chrome.storage?.local) return;
                        chrome.storage.local.get(['approachDrafts'], (res: { approachDrafts?: Record<string, DraftEntry | string> }) => {
                            try {
                                if (chrome.runtime.lastError) {
                                    const errorMessage = chrome.runtime.lastError.message || String(chrome.runtime.lastError);
                                    Logger.error('Tracker', `Chrome storage error getting approachDrafts: ${errorMessage}`, { error: chrome.runtime.lastError });
                                    return;
                                }
                                if (refreshGen !== this._draftRefreshGeneration || this.isActivelyEditingDraft()) {
                                    return;
                                }
                                const currentKey = `${cleanUrl(window.location.href)}::${this.activeCardId ?? '__none__'}`;
                                if (currentKey !== modeKey) {
                                    return;
                                }
                                const drafts = res.approachDrafts || {};
                                const isPendingDeleted =
                                    this._pendingDeletedDraftKeys.has(draftKey) ||
                                    (!isNewCardSlot && this._pendingDeletedDraftKeys.has(targetCleanUrl));
                                const draft = isPendingDeleted
                                    ? undefined
                                    : (drafts[draftKey] ?? (!isNewCardSlot ? drafts[targetCleanUrl] : undefined));

                                let draftApproach = '';
                                let draftTags = '';
                                let draftTc = '';
                                let draftSc = '';
                                let draftTrigger = '';
                                let draftModel = '';
                                let draftPlainSummary = '';
                                let draftConfusables: string[] = [];
                                let draftCardType: CardType = 'basic';
                                if (typeof draft === 'object' && draft !== null) {
                                    draftApproach = draft.approach || '';
                                    draftTc = draft.timeComplexity || '';
                                    draftSc = draft.spaceComplexity || '';
                                    draftTrigger = draft.triggerCue || '';
                                    draftModel = draft.mentalModel || '';
                                    draftPlainSummary = typeof draft.plainSummary === 'string' ? draft.plainSummary : '';
                                    draftConfusables = Array.isArray(draft.confusableCardIds) ? [...draft.confusableCardIds] : [];
                                    draftCardType = draft.cardType || 'basic';
                                    if (draft.tags !== undefined) {
                                        draftTags = draft.tags;
                                    } else if (this.utils && typeof this.utils.getAutoTags === 'function') {
                                        draftTags = this.utils.getAutoTags().join(', ');
                                    }
                                } else if (typeof draft === 'string') {
                                    draftApproach = draft;
                                    if (this.utils && typeof this.utils.getAutoTags === 'function') {
                                        draftTags = this.utils.getAutoTags().join(', ');
                                    }
                                } else if (this.utils && typeof this.utils.getAutoTags === 'function') {
                                    draftTags = this.utils.getAutoTags().join(', ');
                                }

                                safeFlushSync(() => {
                                    this.currentApproachText = draftApproach;
                                    this.currentTagsText = draftTags;
                                    this.currentTimeComplexity = draftTc;
                                    this.currentSpaceComplexity = draftSc;
                                    this.currentTriggerCue = draftTrigger;
                                    this.currentMentalModel = draftModel;
                                    this.currentPlainSummary = draftPlainSummary;
                                    this.currentConfusableCardIds = draftConfusables;
                                    this.currentCardType = draftCardType;
                                    if (this._appControls) {
                                        this._appControls.setApproachText(draftApproach);
                                        this._appControls.setTagsText(draftTags);
                                        this._appControls.setTimeComplexityText(draftTc);
                                        this._appControls.setSpaceComplexityText(draftSc);
                                        this._appControls.setTriggerCueText(draftTrigger);
                                        this._appControls.setMentalModelText(draftModel);
                                        this._appControls.setPlainSummaryText(draftPlainSummary);
                                        this._appControls.setConfusableCardIds(draftConfusables);
                                        this._appControls.setCardType(draftCardType);
                                        if (shouldSyncDefaultMode) {
                                            this._lastApproachModeKey = modeKey;
                                            this._appControls.setApproachMode(draftApproach.trim().length > 0 ? 'preview' : 'edit');
                                        }
                                    }
                                    if (this.approachInputRef?.current && this.approachInputRef.current.value !== draftApproach) {
                                        this.approachInputRef.current.value = draftApproach;
                                    }
                                    if (this.tagsInputRef?.current && this.tagsInputRef.current.value !== draftTags) {
                                        this.tagsInputRef.current.value = draftTags;
                                    }
                                });
                            } catch (draftErr) {
                                const errorMessage = draftErr instanceof Error ? draftErr.message : String(draftErr);
                                Logger.error('Tracker', `Error in approachDrafts storage callback: ${errorMessage}`, { draftErr });
                            }
                        });
                    }
                }
            });
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Tracker', `Failed to refresh widget state: ${errorMessage}`, { err });
        }
    }

    /**
     * Resolves or creates the dedicated host mounting container `#algo-tracker-host`
     * for the Tracker widget, isolating it from host SPA Virtual DOM trees.
     * Boundary 2: Host container injection in content script layer.
     */
    static getOrCreateHost(): HTMLElement | null {
        try {
            const utils = (getAlgoRecallGlobal() as any)?.Utils;
            if (typeof utils?.getOrCreateTrackerHost === 'function') {
                return utils.getOrCreateTrackerHost();
            }
            return getOrCreateTrackerHost();
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Tracker', `Failed to get or create tracker host: ${errorMessage}`, { err });
            return null;
        }
    }

    /**
     * Safely queries the host container without creating it.
     */
    static getHost(): HTMLElement | null {
        try {
            const utils = (getAlgoRecallGlobal() as any)?.Utils;
            if (typeof utils?.getTrackerHost === 'function') {
                return utils.getTrackerHost();
            }
            return getTrackerHost();
        } catch {
            return null;
        }
    }

    /**
     * Injects the Preact Tracker widget root component hierarchy into `#algo-tracker-host`.
     * 
     * @returns {void}
     */
    createUI(): void {
        try {
            const host = Tracker.getOrCreateHost();
            if (!host) return;

            // SPA Route Navigation Recovery:
            // Check if host is disconnected from DOM or if launcher element was wiped out by host SPA navigation/reconciliation.
            const utils = (getAlgoRecallGlobal() as any)?.Utils;
            const launcherPresent = typeof utils?.hasTrackerLauncher === 'function'
                ? utils.hasTrackerLauncher()
                : isTrackerLauncherPresent(host);
            const isHostConnected = host.isConnected ?? (typeof document !== 'undefined' && document.body?.contains(host));

            if (this.isMounted && isHostConnected && launcherPresent) {
                return;
            }

            // If previously mounted but elements were wiped, reset isMounted to re-mount
            if (this.isMounted && (!isHostConnected || !launcherPresent)) {
                this.isMounted = false;
                this._cleanupReviewKeyboard();
                this.activeReviewFilter = null;
                delete (host as any).__k;
                if (!isHostConnected) {
                    Tracker.getOrCreateHost();
                }
            }

            render(
                <ErrorBoundary name="TrackerApp" compact fallbackTitle="Tracker unavailable">
                    <TrackerApp tracker={this} />
                </ErrorBoundary>,
                host
            );
            this.isMounted = true;

            try {
                const globalAlgo = getAlgoRecallGlobal();
                if (globalAlgo.orchestrator) {
                    globalAlgo.orchestrator.applyThemeClass();
                }
            } catch (themeErr) {
                const errorMessage = themeErr instanceof Error ? themeErr.message : String(themeErr);
                Logger.error('Tracker', `Failed to apply theme class: ${errorMessage}`, { themeErr });
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Tracker', `Failed to create UI elements: ${errorMessage}`, { err });
        }
    }

    /**
     * Removes the Preact Tracker widget from the DOM and cleans up its dedicated host container.
     * 
     * @returns {void}
     */
    removeUI(): void {
        try {
            this._cleanupReviewKeyboard();
            const host = Tracker.getHost();
            if (host) {
                try {
                    render(null, host);
                } catch (renderErr) {
                    const errorMessage = renderErr instanceof Error ? renderErr.message : String(renderErr);
                    Logger.error('Tracker', `Error unmounting Preact in removeUI: ${errorMessage}`, { renderErr });
                }
            }
            const utils = (getAlgoRecallGlobal() as any)?.Utils;
            if (typeof utils?.removeTrackerHost === 'function') {
                utils.removeTrackerHost();
            } else {
                removeTrackerHost();
            }
            this._appControls = null;
            this.activeReviewFilter = null;
            this.isMounted = false;
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Tracker', `Failed to remove UI: ${errorMessage}`, { err });
        }
    }

    /**
     * Debounced auto-save handler persisting in-progress approach notes and tags
     * to `chrome.storage.local`, ensuring work is never lost during accidental page reloads.
     * 
     * @returns {void}
     */
    saveDraft(immediate = false): void {
        try {
            this._draftRefreshGeneration++;
            this._lastLocalDraftEditAt = Date.now();
            const existingId = this.activeCardId && this.activeCardId !== '__new__' ? this.activeCardId : undefined;

            const text = this.approachInputRef?.current ? this.approachInputRef.current.value : this.currentApproachText;
            const tagsText = this.tagsInputRef?.current ? this.tagsInputRef.current.value : this.currentTagsText;

            if (existingId) {
                const card = this.state.cards.find((c: Card) => c.id === existingId);
                if (card) {
                    card.approach = text;
                    card.tags = this.resolveTagIds(tagsText);
                    card.timeComplexity = this.currentTimeComplexity.trim();
                    card.spaceComplexity = this.currentSpaceComplexity.trim();
                    card.triggerCue = this.currentTriggerCue.trim();
                    card.mentalModel = this.currentMentalModel.trim();
                    card.plainSummary = this.currentPlainSummary.trim();
                    card.cardType = this.currentCardType || 'basic';
                    this.saveCards();
                }
            } else {
                if (this._draftSaveTimer) {
                    clearTimeout(this._draftSaveTimer);
                    this._draftSaveTimer = null;
                }
                if (immediate) {
                    void this._persistDraftNow();
                } else {
                    this._draftSaveTimer = setTimeout(() => {
                        this._draftSaveTimer = null;
                        void this._persistDraftNow();
                    }, 150);
                }
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Tracker', `Failed to save draft: ${errorMessage}`, { err });
        }
    }

    /**
     * Flushes any pending debounced draft write immediately and resolves once persisted.
     */
    flushPendingDraftSave(): Promise<void> {
        if (this._draftSaveTimer) {
            clearTimeout(this._draftSaveTimer);
            this._draftSaveTimer = null;
        }
        return this._persistDraftNow();
    }

    /**
     * Persists the current in-progress draft fields to `approachDrafts` via serialized storage queue,
     * removing the draft entry when all structured fields are empty.
     */
    _persistDraftNow(): Promise<void> {
        try {
            const targetCleanUrl = cleanUrl(window.location.href);
            const isNewCardSlot = this.activeCardId === '__new__';
            const existingId = this.activeCardId && !isNewCardSlot ? this.activeCardId : undefined;
            const draftKey = getDraftKey(targetCleanUrl, isNewCardSlot);
            if (existingId || !draftKey) {
                return Promise.resolve();
            }

            const text = this.approachInputRef?.current ? this.approachInputRef.current.value : this.currentApproachText;
            const tagsText = this.tagsInputRef?.current ? this.tagsInputRef.current.value : this.currentTagsText;
            const draftObj: DraftEntry = {
                approach: text,
                tags: tagsText,
                timeComplexity: this.currentTimeComplexity.trim(),
                spaceComplexity: this.currentSpaceComplexity.trim(),
                triggerCue: this.currentTriggerCue.trim(),
                mentalModel: this.currentMentalModel.trim(),
                plainSummary: this.currentPlainSummary.trim(),
                cardType: this.currentCardType || 'basic'
            };
            const cachedConfusables = this.currentConfusableCardIds.length > 0 ? [...this.currentConfusableCardIds] : undefined;

            return updateApproachDrafts((drafts) => {
                const rawExisting = drafts[draftKey] ?? (!isNewCardSlot ? drafts[targetCleanUrl] : undefined);
                const existingObj = rawExisting && typeof rawExisting === 'object' ? (rawExisting as DraftEntry) : undefined;
                const mergedDraft: DraftEntry = {
                    ...(existingObj || {}),
                    ...draftObj
                };
                if (!draftObj.plainSummary) {
                    delete mergedDraft.plainSummary;
                }
                const preservedConfusables = Array.isArray(existingObj?.confusableCardIds) && existingObj.confusableCardIds.length > 0
                    ? [...existingObj.confusableCardIds]
                    : cachedConfusables;
                if (preservedConfusables && preservedConfusables.length > 0) {
                    mergedDraft.confusableCardIds = preservedConfusables;
                }

                if (!isNewCardSlot && targetCleanUrl !== draftKey) {
                    delete drafts[targetCleanUrl];
                }
                if (!hasMeaningfulDraftContent(mergedDraft)) {
                    delete drafts[draftKey];
                } else {
                    drafts[draftKey] = mergedDraft;
                }
            });
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Tracker', `Failed to persist draft: ${errorMessage}`, { err });
            return Promise.resolve();
        }
    }

    /**
     * Filters and returns flashcards currently due for spaced repetition review (`due <= now`),
     * optionally filtered by a specific topic tag, sorted chronologically by due date.
     * 
     * @param {string | null} [filterTag] - Optional topic tag filter.
     * @returns {Card[]} Array of due study cards.
     */
    getDueCards(filterTag?: string | null): Card[] {
        try {
            const now = Date.now();
            let due = (this.state.cards || []).filter((c: Card) => c && c.due <= now);
            if (filterTag && filterTag !== '__all__') {
                due = due.filter((c: Card) => c.tags && c.tags.includes(filterTag));
                return due.sort((a: Card, b: Card) => a.due - b.due);
            }
            if (this.state.extensionSettings?.interleaveReviewQueue !== false) {
                return interleaveDueCards(due, this.state.tagRegistry);
            }
            return due.sort((a: Card, b: Card) => a.due - b.due);
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Tracker', `Failed to compute due cards: ${errorMessage}`, { filterTag, err });
            return [];
        }
    }

    /**
     * Initiates the review queue workflow. If due cards span multiple topics, displays
     * a topic filter picker dialog; otherwise, immediately enters the review sequence.
     * 
     * @returns {void}
     */
    startReview(): void {
        try {
            const allDue = this.getDueCards();
            if (allDue.length === 0) {
                const notifier = (this.notifier as any) || (getAlgoRecallGlobal() as any)?.Notifier || Notifier;
                if (notifier?.showPageNotification) {
                    notifier.showPageNotification('AlgoRecall', 'No cards due right now!', 'test');
                }
                return;
            }

            const tagSet = new Set<string>();
            allDue.forEach((c: Card) => { if (c.tags) c.tags.forEach((t: string) => tagSet.add(t)); });
            const uniqueTags = [...tagSet].sort();

            if (uniqueTags.length <= 1) {
                this.activeReviewFilter = null;
                this._startReviewSession();
                return;
            }

            const tagCounts: Record<string, number> = {};
            uniqueTags.forEach(tag => {
                tagCounts[tag] = allDue.filter((c: Card) => c.tags && c.tags.includes(tag)).length;
            });

            safeFlushSync(() => {
                if (this._appControls) {
                    this._currentViewMode = 'tag-picker';
                    this._currentRecallCardId = null;
                    this._appControls.setViewMode('tag-picker');
                    this._appControls.setUniqueTags(uniqueTags);
                    this._appControls.setAllDueCount(allDue.length);
                    this._appControls.setTagCounts(tagCounts);
                    this._appControls.setActiveTagChip('__all__');
                }
            });
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Tracker', `Failed to start review workflow: ${errorMessage}`, { err });
        }
    }

    /**
     * Resolves human-readable tag text (comma-separated) into canonical tag IDs,
     * registering any new tags in TagRegistry synchronously and persisting.
     */
    resolveTagIds(tagsText: string): string[] {
        const names = tagsText.split(',').map(t => t.trim()).filter(t => t.length > 0);
        if (names.length === 0) return [];
        if (!Array.isArray(this.state.tagRegistry)) {
            this.state.tagRegistry = [];
        }
        let registryChanged = false;
        const ids: string[] = [];
        for (const name of names) {
            const { id, created } = TagRegistry.getOrCreateSync(name, this.state.tagRegistry);
            if (created) registryChanged = true;
            if (!ids.includes(id)) ids.push(id);
        }
        if (registryChanged) {
            TagRegistry.save(this.state.tagRegistry).catch((err) => {
                const errorMessage = err instanceof Error ? err.message : String(err);
                Logger.error('Tracker', `Failed to persist tagRegistry: ${errorMessage}`, { err });
            });
        }
        return ids;
    }

    /**
     * Collects unique tag strings from tag registry for autocomplete suggestions.
     * @returns {string[]}
     */
    getDatabaseTags(): string[] {
        const registry = this.state.tagRegistry || [];
        return registry.map((entry) => entry.name).sort();
    }

    /**
     * Launches Review Mode immediately for a single existing card (even if not yet due),
     * letting users test Basic, Cloze, and Type-the-Answer flows on demand.
     */
    practiceCard(cardId: string): void {
        try {
            const target = (this.state.cards || []).find((c: Card) => c.id === cardId);
            if (!target) return;
            this.saveDraft(true);
            this._practiceCardId = cardId;
            this._isPracticeSession = true;
            this.totalToReview = 1;
            this.reviewIndex = 0;
            this.consecutiveSameTagCount = 0;
            this.lastReviewedPrimaryTag = null;
            this.showCard();
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Tracker', `Failed to practice card: ${errorMessage}`, { err });
        }
    }

    /**
     * Begins an active card review session with the specified filter.
     * @internal
     */
    _startReviewSession(): void {
        try {
            this._practiceCardId = null;
            this._isPracticeSession = false;
            const dueCards = this.getDueCards(this.activeReviewFilter);
            if (dueCards.length === 0) {
                const notifier = (this.notifier as any) || (getAlgoRecallGlobal() as any)?.Notifier || Notifier;
                if (notifier?.showPageNotification) {
                    notifier.showPageNotification('AlgoRecall', 'No cards due for this filter!', 'test');
                }
                this.activeReviewFilter = null;
                return;
            }

            this.totalToReview = dueCards.length;
            this.reviewIndex = 0;
            this.consecutiveSameTagCount = 0;
            this.lastReviewedPrimaryTag = null;
            if (this._appControls) {
                this._appControls.setMassedPracticeWarning(false);
                this._appControls.setPendingLapseCardId(null);
            }
            this.showCard();
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Tracker', `Failed to start review session: ${errorMessage}`, { err });
        }
    }

    /**
     * Displays the current card in review mode or finishes the review queue.
     * 
     * @returns {void}
     */
    showCard(): void {
        try {
            this.isRatingDebounced = false;
            let remaining: Card[];
            if (this._practiceCardId) {
                const match = (this.state.cards || []).find((c: Card) => c.id === this._practiceCardId);
                remaining = match ? [match] : [];
                this._practiceCardId = null;
            } else if (this._isPracticeSession && this.reviewIndex >= 1) {
                this._isPracticeSession = false;
                remaining = [];
            } else {
                remaining = this.getDueCards(this.activeReviewFilter);
            }

            if (remaining.length === 0) {
                this._inReviewSession = false;
                this._isPracticeSession = false;
                this._practiceCardId = null;
                this._cleanupReviewKeyboard();
                this.activeReviewFilter = null;
                safeFlushSync(() => {
                    if (this._appControls) {
                        this._appControls.setReviewCard(null);
                        this._appControls.setRevealPhase('prompt');
                        this._appControls.setRecallContext(null);
                    }
                });
                this.refreshWidgetState(true);
                return;
            }

            this._inReviewSession = true;
            this.reviewIndex++;
            const currentCard = remaining[0];
            this.cardStartTime = Date.now();

            safeFlushSync(() => {
                if (this._appControls) {
                    this._currentViewMode = 'recall';
                    this._currentRecallCardId = currentCard.id;
                    this._appControls.setViewMode('recall');
                    this._appControls.setRevealPhase('prompt');
                    this._appControls.setRecallContext(
                        this._isPracticeSession
                            ? { kind: 'practice-single', cardId: currentCard.id }
                            : { kind: 'interleaved-queue', filterTag: this.activeReviewFilter }
                    );
                    this._appControls.setReviewCard(currentCard);
                    this._appControls.setReviewIndex(this.reviewIndex);
                    this._appControls.setTotalToReview(this.totalToReview);
                    this._appControls.setRecallAttempt('');
                    this._appControls.setPreConfidence(null);
                    this._appControls.setSelectedLapseReason(null);
                }
            });
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Tracker', `Failed to show card: ${errorMessage}`, { err });
        }
    }

    /**
     * Applies the selected rating score to a card, invokes the FSRS scheduler algorithm
     * with custom topic weights if matched, updates storage, and logs user activity.
     * 
     * @param {Card} card - Card being reviewed.
     * @param {number} rating - User recall rating (1: Again, 2: Hard, 3: Good, 4: Easy).
     * @param {number} [timeTaken=0] - Active time spent on card in milliseconds.
     * @returns {void}
     */
    private _getTopicWeightsForTag(tagName: string): number[] | null {
        const weights = this.state.topicWeights;
        if (!weights) return null;
        if (weights[tagName]) return weights[tagName];
        const lower = tagName.toLowerCase();
        const matchKey = Object.keys(weights).find(k => k.toLowerCase() === lower);
        return matchKey ? weights[matchKey] : null;
    }

    /**
     * Persists Blind Mode (hideTagsDuringReview) preference to extensionSettings.
     */
    setBlindMode(enabled: boolean): void {
        try {
            this.state.extensionSettings = {
                ...(this.state.extensionSettings || {}),
                hideTagsDuringReview: enabled
            };
            if (this._appControls) {
                safeFlushSync(() => {
                    this._appControls?.setHideTagsDuringReview(enabled);
                });
            }
            const writeSeq = ++this._blindModeWriteSeq;
            if (isExtensionContextValid() && chrome.storage?.local) {
                chrome.storage.local.get(['extensionSettings'], (res: StorageData) => {
                    try {
                        if (writeSeq !== this._blindModeWriteSeq) return;
                        if (!isExtensionContextValid() || !chrome.storage?.local) return;
                        const nextSettings: ExtensionSettings = {
                            ...(res?.extensionSettings || {}),
                            hideTagsDuringReview: enabled
                        };
                        chrome.storage.local.set({ extensionSettings: nextSettings });
                    } catch { }
                });
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Tracker', `Failed to update Blind Mode setting: ${errorMessage}`, { err });
        }
    }

    /**
     * Attaches a diagnostic lapse reason to the most recent ReviewLog entry of a card.
     */
    recordLapseReasonForCard(cardId: string, reason: string): void {
        try {
            const card = (this.state.cards || []).find((c: Card) => c.id === cardId);
            if (!card || !Array.isArray(card.historyLog) || card.historyLog.length === 0) return;
            const lastLog = card.historyLog[card.historyLog.length - 1];
            if (typeof lastLog === 'object' && lastLog !== null) {
                lastLog.lapseReason = reason;
                this.saveCards();
            }
            if (this._appControls) {
                safeFlushSync(() => {
                    this._appControls?.setPendingLapseCardId(null);
                    const label = LAPSE_REASONS.find(r => r.id === reason)?.label || reason;
                    this._appControls?.setFeedbackMsg(`Lapse tagged: ${label}`);
                });
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Tracker', `Failed to record lapse reason: ${errorMessage}`, { cardId, reason, err });
        }
    }

    private _clearFeedbackTimers(): void {
        if (this._feedbackLeaveTimeout) {
            clearTimeout(this._feedbackLeaveTimeout);
            this._feedbackLeaveTimeout = null;
        }
        if (this._feedbackTimeout) {
            clearTimeout(this._feedbackTimeout);
            this._feedbackTimeout = null;
        }
    }

    /**
     * Immediately cancels any active feedback banner timers and resets the banner visibility.
     */
    clearFeedbackBanner(): void {
        this._clearFeedbackTimers();
        try {
            if (this._appControls) {
                safeFlushSync(() => {
                    this._appControls?.setFeedbackVisible?.(false);
                    this._appControls?.setFeedbackLeaving?.(false);
                });
            } else {
                const banner = document.getElementById('fsrs-feedback-banner');
                if (banner) {
                    banner.classList.remove('fsrs-feedback-visible', 'fsrs-feedback-leaving');
                    banner.style.display = 'none';
                }
            }
        } catch {
            // Non-fatal banner cleanup catch
        }
    }

    /**
     * Shows the feedback banner with an Apple HIG entrance animation and schedules a smooth exit before hiding.
     */
    private _showFeedbackBanner(msg: string, durationMs: number): void {
        this._clearFeedbackTimers();

        if (this._appControls) {
            safeFlushSync(() => {
                this._appControls?.setFeedbackLeaving?.(false);
                this._appControls?.setFeedbackMsg(msg);
                this._appControls?.setFeedbackVisible(true);
            });
        } else {
            const banner = document.getElementById('fsrs-feedback-banner');
            if (!banner) return;
            banner.classList.remove('fsrs-feedback-leaving');
            banner.textContent = msg;
            banner.style.display = 'block';
            banner.classList.add('fsrs-feedback-visible');
        }

        const exitLeadMs = 260;
        if (durationMs > exitLeadMs) {
            this._feedbackLeaveTimeout = setTimeout(() => {
                try {
                    if (this._appControls) {
                        safeFlushSync(() => {
                            this._appControls?.setFeedbackLeaving?.(true);
                        });
                    } else {
                        const banner = document.getElementById('fsrs-feedback-banner');
                        banner?.classList.add('fsrs-feedback-leaving');
                    }
                } catch {
                    // Non-fatal banner leave transition catch
                }
            }, durationMs - exitLeadMs);
        }

        this._feedbackTimeout = setTimeout(() => {
            try {
                if (this._appControls) {
                    safeFlushSync(() => {
                        this._appControls?.setFeedbackVisible(false);
                        this._appControls?.setFeedbackLeaving?.(false);
                    });
                } else {
                    const banner = document.getElementById('fsrs-feedback-banner');
                    if (banner) {
                        banner.classList.remove('fsrs-feedback-visible', 'fsrs-feedback-leaving');
                        banner.style.display = 'none';
                    }
                }
            } catch {
                // Non-fatal banner timer cleanup catch
            }
        }, durationMs);
    }

    /**
     * Displays a transient post-review feedback banner with daily goal progress and cognitive reframing.
     */
    showReviewFeedback(rating?: number, preConfidence?: 1 | 2 | 3 | null): void {
        try {
            if (!isExtensionContextValid() || !chrome.storage?.local) return;
            chrome.storage.local.get(['fsrsActivity', 'dailyGoalTarget'], (res: StorageData & { dailyGoalTarget?: number }) => {
                try {
                    const activity = (res?.fsrsActivity || {}) as Record<string, number>;
                    const target = typeof res?.dailyGoalTarget === 'number' ? res.dailyGoalTarget : 10;
                    const today = new Date();
                    const dateString = new Date(today.getTime() - (today.getTimezoneOffset() * 60000)).toISOString().split('T')[0];
                    const todayCount = activity[dateString] || 1;

                    let msg = `✨ Review saved • ${todayCount} today`;
                    if (preConfidence === 3 && rating === 1) {
                        msg = `Illusion of Knowing: High confidence vs Again — resetting to rebuild stability • ${todayCount} today`;
                    } else if (rating === 1) {
                        msg = `Struggle strengthens reconsolidation — scheduled for a closer follow-up • ${todayCount} today`;
                    } else if (rating === 2) {
                        msg = `Effortful recall builds durable memory — desirable difficulty • ${todayCount} today`;
                    } else if (todayCount === target) {
                        msg = `Daily goal reached! (${todayCount}/${target})`;
                    } else if (todayCount > target) {
                        msg = `Goal completed! (${todayCount}/${target} today)`;
                    } else if (target - todayCount <= 3 && target > todayCount) {
                        msg = `Almost there! ${target - todayCount} more to hit daily goal`;
                    }

                    this._showFeedbackBanner(msg, 15000);
                } catch {
                    // Non-fatal review feedback storage callback catch
                }
            });
        } catch {
            // Non-fatal review feedback catch
        }
    }

    handleRating(
        card: Card,
        rating: number,
        timeTaken: number = 0,
        metadata?: { lapseReason?: string; preConfidence?: 1 | 2 | 3; lapseNote?: string }
    ): void {
        try {
            const index = this.state.cards.findIndex((c: Card) => c.id === card.id);
            if (index === -1) return;

            const safeRating = sanitizeRating(rating);
            const safeMetadata = sanitizeRatingMetadata(safeRating, metadata);

            let customWeightsToApply: number[] | null = null;
            if (card.tags && card.tags.length > 0) {
                const tagNames = TagRegistry.hydrate(card.tags, this.state.tagRegistry || []);
                for (const tag of tagNames) {
                    const matchedWeights = this._getTopicWeightsForTag(tag);
                    if (matchedWeights) {
                        customWeightsToApply = matchedWeights;
                        break;
                    }
                }
            }

            const now = Date.now();

            this.state.cards[index] = safeMetadata !== undefined
                ? this.state.scheduler.reviewCard(card, safeRating, customWeightsToApply, now, timeTaken, safeMetadata)
                : this.state.scheduler.reviewCard(card, safeRating, customWeightsToApply, now, timeTaken);
            (this.state.cards[index] as Card & { lastRating?: number }).lastRating = safeRating;

            // Track consecutive same-tag reviews for massed-practice alert (TASK-012)
            const primaryTag = card.tags && card.tags.length > 0 ? card.tags[0] : null;
            if (primaryTag && primaryTag === this.lastReviewedPrimaryTag) {
                this.consecutiveSameTagCount += 1;
            } else {
                this.lastReviewedPrimaryTag = primaryTag;
                this.consecutiveSameTagCount = primaryTag ? 1 : 0;
            }
            if (this._appControls) {
                if (this.consecutiveSameTagCount > MASSED_PRACTICE_CONSECUTIVE_TAG_THRESHOLD) {
                    this._appControls.setMassedPracticeWarning(true);
                }
                if ((safeRating === 1 || safeRating === 2) && !safeMetadata?.lapseReason) {
                    this._appControls.setPendingLapseCardId(card.id);
                } else {
                    this._appControls.setPendingLapseCardId(null);
                }
            }

            this.saveCards();
            this.logReviewActivity();
            this.showReviewFeedback(safeRating, safeMetadata?.preConfidence);
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Tracker', `Failed to handle card rating: ${errorMessage}`, { cardId: card.id, rating, err });
        }
    }

    /**
     * Opens the fullscreen Markdown editor for a card during review (`E` shortcut / quick-edit).
     */
    openQuickEditForCard(card: Card): void {
        try {
            if (!isExtensionContextValid() || typeof chrome.runtime?.sendMessage !== 'function') return;
            const targetUrl = cleanUrl(card.problemUrl || window.location.href);
            chrome.runtime.sendMessage({
                action: 'open_fullscreen_editor',
                url: targetUrl,
                cardId: card.id
            }, () => {
                if (chrome.runtime?.lastError) {
                    const errorMessage = chrome.runtime.lastError.message || String(chrome.runtime.lastError);
                    Logger.error('Tracker', `Chrome runtime error sending open_fullscreen_editor message: ${errorMessage}`, { error: chrome.runtime.lastError });
                }
            });
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Tracker', `Failed to open quick edit for card: ${errorMessage}`, { cardId: card?.id, err });
        }
    }

    /**
     * Removes the currently selected card from future reviews after user confirmation.
     * 
     * @returns {void}
     */
    handleDeleteCard(cardId?: string): void {
        try {
            const targetId = cardId || (this.activeCardId && this.activeCardId !== '__new__' ? this.activeCardId : undefined);
            if (targetId) {
                if (confirm("Remove this card from future reviews? This will delete the card and its repetition history.")) {
                    const deletedCard = this.state.cards.find((c: Card) => c.id === targetId);
                    this.state.cards = this.state.cards.filter((c: Card) => c.id !== targetId);
                    if (this.activeCardId === targetId) {
                        this.activeCardId = null;
                    }
                    this._lastLocalDraftEditAt = 0;
                    this.saveCards();

                    const targetCleanUrl = deletedCard?.problemUrl ? cleanUrl(deletedCard.problemUrl) : cleanUrl(window.location.href);
                    const remainingForUrl = targetCleanUrl ? getCardsForUrl(this.state.cards, targetCleanUrl) : [];
                    if (remainingForUrl.length === 0 && targetCleanUrl) {
                        if (this._draftSaveTimer) {
                            clearTimeout(this._draftSaveTimer);
                            this._draftSaveTimer = null;
                        }
                        const firstCardDraftKey = getDraftKey(targetCleanUrl, false);
                        this._pendingDeletedDraftKeys.add(firstCardDraftKey);
                        if (targetCleanUrl !== firstCardDraftKey) {
                            this._pendingDeletedDraftKeys.add(targetCleanUrl);
                        }
                        void updateApproachDrafts((drafts) => {
                            delete drafts[firstCardDraftKey];
                            if (targetCleanUrl !== firstCardDraftKey) {
                                delete drafts[targetCleanUrl];
                            }
                        }).then(() => {
                            this._pendingDeletedDraftKeys.delete(firstCardDraftKey);
                            this._pendingDeletedDraftKeys.delete(targetCleanUrl);
                        });
                    }

                    this.refreshWidgetState();
                }
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Tracker', `Error deleting card: ${errorMessage}`, { err });
        }
    }

    /**
     * Saves approach note edits for the active card without submitting a repetition review.
     * 
     * @returns {void}
     */
    handleUpdateText(): void {
        try {
            const existingId = this.activeCardId && this.activeCardId !== '__new__' ? this.activeCardId : undefined;
            if (existingId) {
                const index = this.state.cards.findIndex((c: Card) => c.id === existingId);
                if (index > -1) {
                    const text = this.approachInputRef?.current ? this.approachInputRef.current.value : this.currentApproachText;
                    const tagsVal = this.tagsInputRef?.current ? this.tagsInputRef.current.value : this.currentTagsText;
                    this.state.cards[index].approach = text;
                    this.state.cards[index].tags = this.resolveTagIds(tagsVal);
                    this.state.cards[index].timeComplexity = this.currentTimeComplexity.trim();
                    this.state.cards[index].spaceComplexity = this.currentSpaceComplexity.trim();
                    this.state.cards[index].triggerCue = this.currentTriggerCue.trim();
                    this.state.cards[index].mentalModel = this.currentMentalModel.trim();
                    this.state.cards[index].cardType = this.currentCardType || 'basic';
                    this.saveCards();

                    safeFlushSync(() => {
                        if (this._appControls) {
                            this._appControls.setIsSavedText(true);
                        }
                    });
                    setTimeout(() => {
                        try {
                            safeFlushSync(() => {
                                if (this._appControls) {
                                    this._appControls.setIsSavedText(false);
                                }
                            });
                        } catch (timerErr) {
                            const errorMessage = timerErr instanceof Error ? timerErr.message : String(timerErr);
                            Logger.error('Tracker', `Error resetting update button text: ${errorMessage}`, { timerErr });
                        }
                    }, 1500);
                }
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Tracker', `Error updating card text: ${errorMessage}`, { err });
        }
    }

    /**
     * Opens the standalone Fullscreen Markdown Note Editor tab for the active card or draft.
     * 
     * @returns {void}
     */
    handleFullscreen(): void {
        try {
            const targetCleanUrl = cleanUrl(window.location.href);
            const currentText = this.approachInputRef?.current ? this.approachInputRef.current.value : this.currentApproachText;
            const currentTagsText = this.tagsInputRef?.current ? this.tagsInputRef.current.value : this.currentTagsText;
            const existingId = this.activeCardId && this.activeCardId !== '__new__' ? this.activeCardId : undefined;

            if (existingId) {
                const index = this.state.cards.findIndex((c: Card) => c.id === existingId);
                if (index > -1) {
                    this.state.cards[index].approach = currentText;
                    this.state.cards[index].tags = this.resolveTagIds(currentTagsText);
                    this.state.cards[index].timeComplexity = this.currentTimeComplexity.trim();
                    this.state.cards[index].spaceComplexity = this.currentSpaceComplexity.trim();
                    this.state.cards[index].triggerCue = this.currentTriggerCue.trim();
                    this.state.cards[index].mentalModel = this.currentMentalModel.trim();
                    this.state.cards[index].cardType = this.currentCardType || 'basic';
                    this.saveCards();
                }
                if (!isExtensionContextValid() || typeof chrome.runtime.sendMessage !== 'function') return;
                chrome.runtime.sendMessage({
                    action: "open_fullscreen_editor",
                    url: targetCleanUrl,
                    cardId: existingId
                }, () => {
                    if (chrome.runtime?.lastError) {
                        const errorMessage = chrome.runtime.lastError.message || String(chrome.runtime.lastError);
                        Logger.error('Tracker', `Chrome runtime error sending open_fullscreen_editor message: ${errorMessage}`, { error: chrome.runtime.lastError });
                    }
                });
            } else {
                const isNewCardSlot = this.activeCardId === '__new__';
                const draftKey = getDraftKey(targetCleanUrl, isNewCardSlot);
                void this.flushPendingDraftSave().then(() => {
                    try {
                        if (!isExtensionContextValid() || typeof chrome.runtime.sendMessage !== 'function') return;
                        chrome.runtime.sendMessage({
                            action: "open_fullscreen_editor",
                            url: targetCleanUrl,
                            isDraft: true,
                            draftKey,
                            ...(isNewCardSlot ? { cardId: '__new__' } : {})
                        }, () => {
                            if (chrome.runtime?.lastError) {
                                const errorMessage = chrome.runtime.lastError.message || String(chrome.runtime.lastError);
                                Logger.error('Tracker', `Chrome runtime error sending open_fullscreen_editor message: ${errorMessage}`, { error: chrome.runtime.lastError });
                            }
                        });
                    } catch (msgErr) {
                        const errorMessage = msgErr instanceof Error ? msgErr.message : String(msgErr);
                        Logger.error('Tracker', `Error sending open_fullscreen_editor message: ${errorMessage}`, { msgErr });
                    }
                });
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Tracker', `Error in fullscreen button click handler: ${errorMessage}`, { err });
        }
    }

    /**
     * Handles initial difficulty rating button clicks on edit mode or card creation.
     * 
     * @param {number} rating - User difficulty rating.
     * @returns {void}
     */
    handleRatingBarClick(rating: number): void {
        try {
            const approach = this.approachInputRef?.current ? this.approachInputRef.current.value : this.currentApproachText;
            if (!approach) {
                const notifier = (this.notifier as any) || (getAlgoRecallGlobal() as any)?.Notifier || Notifier;
                if (notifier?.showPageNotification) {
                    notifier.showPageNotification('AlgoRecall', 'Please enter your approach.', 'test');
                }
                return;
            }

            const tagsVal = this.tagsInputRef?.current ? this.tagsInputRef.current.value : this.currentTagsText;
            const parsedTagNames = tagsVal.split(',').map(t => t.trim()).filter(t => t.length > 0);
            const parsedTags = this.resolveTagIds(tagsVal);
            const wasNewCardSlot = this.activeCardId === '__new__';
            const existingId = this.activeCardId && !wasNewCardSlot ? this.activeCardId : undefined;
            const targetCleanUrl = cleanUrl(window.location.href);
            const draftKey = getDraftKey(targetCleanUrl, wasNewCardSlot);
            const problemTitle = (this.utils && typeof this.utils.getExtractedProblemTitle === 'function') ? this.utils.getExtractedProblemTitle() : document.title;

            let customWeights: number[] | null = null;
            if (this.state.topicWeights && parsedTagNames.length > 0) {
                for (const tagName of parsedTagNames) {
                    const matchedWeights = this._getTopicWeightsForTag(tagName);
                    if (matchedWeights) {
                        customWeights = matchedWeights;
                        break;
                    }
                }
            }

            if (existingId) {
                const index = this.state.cards.findIndex((c: Card) => c.id === existingId);
                if (index > -1) {
                    this.state.cards[index].approach = approach;
                    this.state.cards[index].tags = parsedTags;
                    this.state.cards[index].timeComplexity = this.currentTimeComplexity.trim();
                    this.state.cards[index].spaceComplexity = this.currentSpaceComplexity.trim();
                    this.state.cards[index].triggerCue = this.currentTriggerCue.trim();
                    this.state.cards[index].mentalModel = this.currentMentalModel.trim();
                    this.state.cards[index].cardType = this.currentCardType || 'basic';
                    this.state.cards[index] = this.state.scheduler.reviewCard(this.state.cards[index], rating, customWeights);
                    (this.state.cards[index] as Card & { lastRating?: number }).lastRating = rating;
                    this.activeCardId = existingId;
                }
            } else {
                let newCard = this.state.scheduler.createCard(problemTitle, targetCleanUrl, "", approach, parsedTags);
                newCard.id = generateCardId();
                newCard.timeComplexity = this.currentTimeComplexity.trim();
                newCard.spaceComplexity = this.currentSpaceComplexity.trim();
                newCard.triggerCue = this.currentTriggerCue.trim();
                newCard.mentalModel = this.currentMentalModel.trim();
                newCard.cardType = this.currentCardType || 'basic';
                if (this.currentPlainSummary.trim()) {
                    newCard.plainSummary = this.currentPlainSummary.trim();
                }
                if (this.currentConfusableCardIds.length > 0) {
                    newCard.confusableCardIds = [...this.currentConfusableCardIds];
                }
                newCard = this.state.scheduler.reviewCard(newCard, rating, customWeights);
                (newCard as Card & { lastRating?: number }).lastRating = rating;
                this.state.cards.push(newCard);
                this.activeCardId = newCard.id;
                this.currentPlainSummary = '';
                this.currentConfusableCardIds = [];
            }

            if (this._draftSaveTimer) {
                clearTimeout(this._draftSaveTimer);
                this._draftSaveTimer = null;
            }
            this._lastLocalDraftEditAt = 0;

            this.saveCards();

            this._pendingDeletedDraftKeys.add(draftKey);
            if (!wasNewCardSlot && targetCleanUrl !== draftKey) {
                this._pendingDeletedDraftKeys.add(targetCleanUrl);
            }
            void updateApproachDrafts((drafts) => {
                delete drafts[draftKey];
                if (!wasNewCardSlot && targetCleanUrl !== draftKey) {
                    delete drafts[targetCleanUrl];
                }
            }).then(() => {
                this._pendingDeletedDraftKeys.delete(draftKey);
                this._pendingDeletedDraftKeys.delete(targetCleanUrl);
            });

            this.logReviewActivity();
            this.refreshWidgetState();

            safeFlushSync(() => {
                if (this._appControls) {
                    this._appControls.setSavedRatingNum(rating);
                }
            });
            setTimeout(() => {
                try {
                    safeFlushSync(() => {
                        if (this._appControls) {
                            this._appControls.setSavedRatingNum(null);
                        }
                    });
                } catch (timerErr) {
                    const errorMessage = timerErr instanceof Error ? timerErr.message : String(timerErr);
                    Logger.error('Tracker', `Error resetting save-rating button text: ${errorMessage}`, { timerErr });
                }
            }, 1500);
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Tracker', `Error saving card rating: ${errorMessage}`, { err });
        }
    }

    /**
     * Unbinds active document keydown listeners attached during card review sessions.
     * 
     * @internal
     * @returns {void}
     */
    _cleanupReviewKeyboard(): void {
        try {
            if (this._reviewKeyHandler) {
                window.removeEventListener('keydown', this._reviewKeyHandler, true);
                this._reviewKeyHandler = null;
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Tracker', `Error during review keyboard cleanup: ${errorMessage}`, { err });
        }
    }
}

if (typeof window !== 'undefined') {
    try {
        const win = window as unknown as { AlgoRecall: { Tracker: typeof Tracker } };
        win.AlgoRecall = win.AlgoRecall || {};
        win.AlgoRecall.Tracker = Tracker;
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : String(err);
        Logger.error('Tracker', `Failed to register Tracker on window global scope: ${errorMessage}`, { err });
    }
}

// Preserve CommonJS and default exports
if (typeof module !== 'undefined' && module.exports) {
    (module.exports as any) = Tracker;
    (module.exports as any).default = Tracker;
    (module.exports as any).Tracker = Tracker;
    (module.exports as any).TrackerFloatingLauncher = TrackerFloatingLauncher;
    (module.exports as any).TrackerHeader = TrackerHeader;
    (module.exports as any).TrackerNavBar = TrackerNavBar;
    (module.exports as any).TrackerRatingBar = TrackerRatingBar;
    (module.exports as any).TrackerCardReviewView = TrackerCardReviewView;
    (module.exports as any).TrackerCardRecallView = TrackerCardRecallView;
    (module.exports as any).TrackerTagPicker = TrackerTagPicker;
    (module.exports as any).TrackerOverlay = TrackerOverlay;
    (module.exports as any).TrackerApp = TrackerApp;
    (module.exports as any).SOLVE_IT_TEMPLATE = SOLVE_IT_TEMPLATE;
    (module.exports as any).LAPSE_REASONS = LAPSE_REASONS;
}

export default Tracker;
