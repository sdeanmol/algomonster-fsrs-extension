/**
 * @file features/dashboard/interleaved/interleaved.tsx
 * @context Extension Standalone Page / Interleaved Queue
 * @description Dedicated interleaved spaced-repetition practice workspace showing all due/tracked
 * cards ordered by `interleaveDueCards`, pattern distribution filters, Blind Mode, and recall gate.
 */

import { h, Fragment, render } from 'preact';
import { useState, useEffect, useMemo, useRef } from 'preact/hooks';
import { Card, ExtensionSettings, StorageData, TagEntry } from '../../../types/domain';
import { interleaveDueCards } from '@tracker/scheduler/queueInterleaver';
import FsrsScheduler from '@tracker/scheduler/fsrsScheduler';
import { TagRegistry } from '@common/tags/tagRegistry';
import { Markdown } from '@common/markdown';
import { ClozeRenderer } from '@tracker/components/ClozeRenderer';
import { parseClozeText } from '@tracker/utils/clozeParser';
import { ErrorBoundary } from '@common/ui/components/ErrorBoundary';
import { isExtensionContextValid } from '@common/utils/extensionContext';
import {
    DEFAULT_EXTENSION_SETTINGS,
    LAPSE_REASON_OPTIONS,
    MAX_LAPSE_NOTE_LENGTH
} from '@common/constants';
import { Logger } from '@common/logger';

export type QueueScope = 'due' | 'all';

const CONFIDENCE_LEVELS: ReadonlyArray<{ level: 1 | 2 | 3; label: string }> = [
    { level: 1, label: 'Low / Guessing' },
    { level: 2, label: 'Medium' },
    { level: 3, label: 'High / Certain' }
];

const RATING_LABELS: ReadonlyArray<{ rating: 1 | 2 | 3 | 4; label: string; cls: string }> = [
    { rating: 1, label: 'Again', cls: 'iq-rate-again' },
    { rating: 2, label: 'Hard', cls: 'iq-rate-hard' },
    { rating: 3, label: 'Good', cls: 'iq-rate-good' },
    { rating: 4, label: 'Easy', cls: 'iq-rate-easy' }
];

function formatInterval(days: number): string {
    if (!Number.isFinite(days) || days < 1) return '<1d';
    if (days < 30) return `${Math.round(days)}d`;
    if (days < 365) return `${Math.round(days / 30)}mo`;
    return `${(days / 365).toFixed(1)}y`;
}

export const InterleavedQueueApp = () => {
    const [cards, setCards] = useState<Card[]>([]);
    const [tagRegistry, setTagRegistry] = useState<TagEntry[]>([]);
    const [settings, setSettings] = useState<ExtensionSettings>({ ...DEFAULT_EXTENSION_SETTINGS });
    const [fsrsGlobalParams, setFsrsGlobalParams] = useState<Record<string, unknown> | undefined>(undefined);
    const [topicWeights, setTopicWeights] = useState<Record<string, number[]>>({});
    const [loading, setLoading] = useState(true);

    const [scope, setScope] = useState<QueueScope>('due');
    const [selectedPattern, setSelectedPattern] = useState<string>('__all__');
    const [optionsSearch, setOptionsSearch] = useState<string>('');
    const [queueSearch, setQueueSearch] = useState<string>('');
    const [currentIndex, setCurrentIndex] = useState<number>(0);
    const [isRevealed, setIsRevealed] = useState<boolean>(false);
    const [recallAttempt, setRecallAttempt] = useState<string>('');
    const [recallNudge, setRecallNudge] = useState<boolean>(false);
    const [preConfidence, setPreConfidence] = useState<1 | 2 | 3 | null>(null);
    const [selectedLapseReason, setSelectedLapseReason] = useState<string | null>(null);
    const [lapseNote, setLapseNote] = useState<string>('');
    const [completedCount, setCompletedCount] = useState<number>(0);

    const recallRef = useRef<HTMLTextAreaElement>(null);
    const cardStartTimeRef = useRef<number>(Date.now());

    // Read initial filter query parameter if launched from popup tag filter
    useEffect(() => {
        try {
            const params = new URLSearchParams(window.location.search);
            const tagParam = params.get('tag');
            if (tagParam) setSelectedPattern(tagParam);
            const scopeParam = params.get('scope');
            if (scopeParam === 'all' || scopeParam === 'due') setScope(scopeParam);
        } catch {
            // ignore URL parse errors
        }
    }, []);

    useEffect(() => {
        if (!isExtensionContextValid() || !chrome.storage?.local) {
            setLoading(false);
            return;
        }

        const loadAll = () => {
            chrome.storage.local.get(
                ['fsrsCards', 'tagRegistry', 'extensionSettings', 'fsrsGlobalParams', 'fsrsTopicWeights'],
                (res: Partial<StorageData>) => {
                    if (Array.isArray(res?.fsrsCards)) setCards(res.fsrsCards);
                    if (Array.isArray(res?.tagRegistry)) setTagRegistry(res.tagRegistry);
                    if (res?.extensionSettings) {
                        setSettings({ ...DEFAULT_EXTENSION_SETTINGS, ...res.extensionSettings });
                    }
                    if (res?.fsrsGlobalParams) setFsrsGlobalParams(res.fsrsGlobalParams as Record<string, unknown>);
                    if (res?.fsrsTopicWeights) setTopicWeights(res.fsrsTopicWeights);
                    setLoading(false);
                }
            );
        };

        loadAll();

        const onChanged = (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => {
            if (areaName !== 'local') return;
            if (changes.fsrsCards?.newValue) setCards(changes.fsrsCards.newValue);
            if (changes.tagRegistry?.newValue) setTagRegistry(changes.tagRegistry.newValue);
            if (changes.extensionSettings?.newValue) {
                setSettings({ ...DEFAULT_EXTENSION_SETTINGS, ...changes.extensionSettings.newValue });
            }
            if (changes.fsrsGlobalParams?.newValue) setFsrsGlobalParams(changes.fsrsGlobalParams.newValue);
            if (changes.fsrsTopicWeights?.newValue) setTopicWeights(changes.fsrsTopicWeights.newValue);
        };

        chrome.storage.onChanged?.addListener(onChanged);
        return () => chrome.storage.onChanged?.removeListener(onChanged);
    }, []);

    const blindMode = Boolean(settings.hideTagsDuringReview);
    const requireRecall = settings.requireGenerationBeforeReveal !== false;
    const interleaveEnabled = settings.interleaveReviewQueue !== false;

    const updateSetting = (patch: Partial<ExtensionSettings>) => {
        const next = { ...settings, ...patch };
        setSettings(next);
        if (isExtensionContextValid() && chrome.storage?.local) {
            chrome.storage.local.set({ extensionSettings: next });
        }
    };

    const now = Date.now();
    const dueCards = useMemo(
        () => cards.filter(c => typeof c.due !== 'number' || c.due <= now),
        [cards, now]
    );

    const basePool = scope === 'due' ? dueCards : cards;

    // Pattern distribution across basePool
    const patternStats = useMemo(() => {
        const counts = new Map<string, { raw: string; name: string; count: number }>();
        for (const card of basePool) {
            const tags = Array.isArray(card.tags) ? card.tags : [];
            for (const raw of tags) {
                const name = tagRegistry.length > 0 ? TagRegistry.hydrate([raw], tagRegistry)[0] : raw;
                const existing = counts.get(raw);
                if (existing) {
                    existing.count += 1;
                } else {
                    counts.set(raw, { raw, name, count: 1 });
                }
            }
        }
        return Array.from(counts.values()).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    }, [basePool, tagRegistry]);

    const queueCards = useMemo(() => {
        const filtered = selectedPattern === '__all__'
            ? basePool
            : basePool.filter(c => Array.isArray(c.tags) && c.tags.includes(selectedPattern));
        if (interleaveEnabled) {
            return interleaveDueCards(filtered, tagRegistry);
        }
        return [...filtered].sort((a, b) => (a.due || 0) - (b.due || 0));
    }, [basePool, selectedPattern, interleaveEnabled, tagRegistry]);

    const safeIndex = queueCards.length > 0 ? Math.min(currentIndex, queueCards.length - 1) : 0;
    const activeCard = queueCards[safeIndex] || null;

    const normalizedOptionsQuery = optionsSearch.trim().toLowerCase();
    const sessionOptionItems = [
        {
            id: 'iq-toggle-blind',
            label: 'Blind Mode (Hide pattern tags until reveal)',
            checked: blindMode,
            onChange: (checked: boolean) => updateSetting({ hideTagsDuringReview: checked })
        },
        {
            id: 'iq-toggle-recall-gate',
            label: 'Require Recall Attempt Before Reveal',
            checked: requireRecall,
            onChange: (checked: boolean) => updateSetting({ requireGenerationBeforeReveal: checked })
        },
        {
            id: 'iq-toggle-interleave',
            label: 'Interleave Patterns',
            checked: interleaveEnabled,
            onChange: (checked: boolean) => updateSetting({ interleaveReviewQueue: checked })
        }
    ];
    const filteredPatternStats = normalizedOptionsQuery
        ? patternStats.filter(p =>
            p.name.toLowerCase().includes(normalizedOptionsQuery)
            || p.raw.toLowerCase().includes(normalizedOptionsQuery)
        )
        : patternStats;
    const showAllPatternsChip = !normalizedOptionsQuery || 'all patterns'.includes(normalizedOptionsQuery);

    const normalizedQueueQuery = queueSearch.trim().toLowerCase();
    const filteredQueueEntries = useMemo(() => {
        return queueCards
            .map((card, idx) => {
                const cardTags = card.tags?.length
                    ? (tagRegistry.length > 0 ? TagRegistry.hydrate(card.tags, tagRegistry) : card.tags)
                    : [];
                return { card, idx, cardTags };
            })
            .filter(({ card, cardTags }) => {
                if (!normalizedQueueQuery) return true;
                const titleMatch = (card.problemTitle || '').toLowerCase().includes(normalizedQueueQuery);
                const tagMatch = cardTags.some(t => t.toLowerCase().includes(normalizedQueueQuery))
                    || (card.tags || []).some(t => t.toLowerCase().includes(normalizedQueueQuery));
                return titleMatch || tagMatch;
            });
    }, [queueCards, tagRegistry, normalizedQueueQuery]);

    const resetCardInteraction = () => {
        setIsRevealed(false);
        setRecallAttempt('');
        setRecallNudge(false);
        setPreConfidence(null);
        setSelectedLapseReason(null);
        setLapseNote('');
        cardStartTimeRef.current = Date.now();
    };

    const selectQueueIndex = (idx: number) => {
        setCurrentIndex(idx);
        resetCardInteraction();
    };

    const handleScopeChange = (nextScope: QueueScope) => {
        setScope(nextScope);
        setCurrentIndex(0);
        resetCardInteraction();
    };

    const handlePatternChange = (rawTag: string) => {
        setSelectedPattern(rawTag);
        setCurrentIndex(0);
        resetCardInteraction();
    };

    const handleReveal = () => {
        const isCloze = (activeCard?.cardType || 'basic') === 'cloze' && parseClozeText(activeCard?.approach || '').hasCloze;
        if (requireRecall && !isCloze && recallAttempt.trim().length === 0) {
            setRecallNudge(true);
            recallRef.current?.focus();
            return;
        }
        setRecallNudge(false);
        setIsRevealed(true);
    };

    const handleSkipReveal = () => {
        setRecallNudge(false);
        setIsRevealed(true);
    };

    const nextIntervals = useMemo(() => {
        if (!activeCard || !isRevealed) return {};
        try {
            const fsrs = new FsrsScheduler(fsrsGlobalParams as any);
            const map: Record<number, string> = {};
            const nowTs = Date.now();
            for (const r of [1, 2, 3, 4] as const) {
                const preview = fsrs.reviewCard(activeCard, r, null, nowTs, 0);
                map[r] = formatInterval(preview.scheduled_days ?? 0);
            }
            return map;
        } catch {
            return {};
        }
    }, [activeCard, isRevealed, fsrsGlobalParams]);

    const handleRate = (rating: 1 | 2 | 3 | 4) => {
        if (!activeCard) return;
        try {
            const elapsedMs = Math.max(0, Date.now() - cardStartTimeRef.current);
            const firstTag = activeCard.tags?.[0];
            const firstTagName = firstTag && tagRegistry.length > 0
                ? TagRegistry.hydrate([firstTag], tagRegistry)[0]
                : firstTag;
            const customWeights = firstTagName && topicWeights[firstTagName]
                ? topicWeights[firstTagName]
                : undefined;

            const fsrs = new FsrsScheduler(fsrsGlobalParams as any);
            const updatedCard = fsrs.reviewCard(
                activeCard,
                rating,
                customWeights || null,
                Date.now(),
                elapsedMs,
                {
                    ...(preConfidence ? { preConfidence } : {}),
                    ...(selectedLapseReason ? { lapseReason: selectedLapseReason } : {}),
                    ...(lapseNote.trim() ? { lapseNote: lapseNote.trim() } : {})
                }
            );

            const nextCards = cards.map(c => c.id === activeCard.id ? updatedCard : c);
            setCards(nextCards);
            setCompletedCount(prev => prev + 1);

            if (isExtensionContextValid() && chrome.storage?.local) {
                const todayKey = new Date().toISOString().slice(0, 10);
                chrome.storage.local.get(['fsrsActivity'], (res: Partial<StorageData>) => {
                    const activity: Record<string, number> = { ...(res?.fsrsActivity || {}) };
                    activity[todayKey] = (activity[todayKey] || 0) + 1;
                    chrome.storage.local.set({ fsrsCards: nextCards, fsrsActivity: activity });
                });
            }

            if (scope === 'all') {
                setCurrentIndex(prev => (prev + 1 < queueCards.length ? prev + 1 : 0));
            } else {
                setCurrentIndex(0);
            }
            resetCardInteraction();
        } catch (err) {
            Logger.error('InterleavedQueue', 'Failed to rate card', { err });
        }
    };

    const hydratedTags = useMemo(() => {
        if (!activeCard?.tags?.length) return [];
        return tagRegistry.length > 0 ? TagRegistry.hydrate(activeCard.tags, tagRegistry) : activeCard.tags;
    }, [activeCard, tagRegistry]);

    const approachHtml = useMemo(() => {
        if (!activeCard || !isRevealed) return '';
        return Markdown.render(activeCard.approach || '');
    }, [activeCard, isRevealed]);

    const showBlockedWarning = selectedPattern !== '__all__'
        && (patternStats.find(p => p.raw === selectedPattern)?.count || 0) >= 3
        && patternStats.length > 1;

    if (loading) {
        return (
            <div class="iq-container">
                <div class="iq-card iq-loading-state" role="status" aria-live="polite">
                    Loading interleaved queue...
                </div>
            </div>
        );
    }

    return (
        <div class="iq-container">
            <header class="iq-header">
                <div class="iq-header-main">
                    <h1>Interleaved Queue</h1>
                    <p class="iq-subtitle">
                        Mix problems across patterns to build pattern-recognition discrimination instead of chapter-cued recall.
                    </p>
                </div>
                <div class="iq-header-controls">
                    <div class="iq-scope-pills" role="tablist" aria-label="Queue scope">
                        <button
                            id="iq-scope-due"
                            type="button"
                            role="tab"
                            aria-selected={scope === 'due'}
                            class={`iq-scope-btn${scope === 'due' ? ' is-active' : ''}`}
                            onClick={() => handleScopeChange('due')}
                        >
                            Due Now ({dueCards.length})
                        </button>
                        <button
                            id="iq-scope-all"
                            type="button"
                            role="tab"
                            aria-selected={scope === 'all'}
                            class={`iq-scope-btn${scope === 'all' ? ' is-active' : ''}`}
                            onClick={() => handleScopeChange('all')}
                        >
                            All Cards ({cards.length})
                        </button>
                    </div>
                </div>
            </header>

            <div class="iq-toolbar">
                <details class="iq-options-disclosure">
                    <summary class="iq-options-summary">
                        <span>Session Options</span>
                        <span class="iq-options-summary-badges">
                            {blindMode ? <span class="iq-options-badge">Blind Mode</span> : null}
                            {requireRecall ? <span class="iq-options-badge">Recall Gate</span> : null}
                            {interleaveEnabled ? <span class="iq-options-badge">Interleaved</span> : null}
                        </span>
                    </summary>
                    <div class="iq-search-wrap iq-options-search-wrap">
                        <input
                            id="iq-options-search"
                            type="search"
                            class="iq-search-input"
                            aria-label="Filter subjects and tags"
                            placeholder="Filter subjects/tags..."
                            value={optionsSearch}
                            onInput={(e) => setOptionsSearch((e.currentTarget as HTMLInputElement).value)}
                        />
                    </div>
                    <div class="iq-toggles-row">
                        {sessionOptionItems.map(opt => (
                            <label key={opt.id} class="iq-toggle-pill">
                                <input
                                    id={opt.id}
                                    type="checkbox"
                                    checked={opt.checked}
                                    onChange={(e) => opt.onChange((e.currentTarget as HTMLInputElement).checked)}
                                />
                                <span>{opt.label}</span>
                            </label>
                        ))}
                    </div>
                </details>

                <div class="iq-pattern-strip" id="iq-pattern-chips" role="group" aria-label="Pattern filters">
                    {showAllPatternsChip ? (
                        <button
                            type="button"
                            data-pattern="__all__"
                            aria-pressed={selectedPattern === '__all__'}
                            class={`iq-pattern-chip${selectedPattern === '__all__' ? ' is-active' : ''}`}
                            onClick={() => handlePatternChange('__all__')}
                        >
                            <span>All Patterns</span>
                            <span class="iq-pattern-count">{basePool.length}</span>
                        </button>
                    ) : null}
                    {filteredPatternStats.map(p => (
                        <button
                            key={p.raw}
                            type="button"
                            data-pattern={p.raw}
                            aria-pressed={selectedPattern === p.raw}
                            class={`iq-pattern-chip${selectedPattern === p.raw ? ' is-active' : ''}`}
                            onClick={() => handlePatternChange(p.raw)}
                        >
                            <span>{p.name}</span>
                            <span class="iq-pattern-count">{p.count}</span>
                        </button>
                    ))}
                    {!showAllPatternsChip && filteredPatternStats.length === 0 ? (
                        <div class="iq-search-empty" id="iq-pattern-empty">No matching subjects or tags.</div>
                    ) : null}
                </div>
                {showBlockedWarning ? (
                    <div class="iq-blocked-warning" role="note">
                        Tip: Single-pattern drills build weaker pattern discrimination. Use &quot;All Patterns&quot; for interleaved practice.
                    </div>
                ) : null}
            </div>

            <div class="iq-layout">
                <aside class="iq-card iq-queue-pane" aria-label="Queue cards">
                    <div class="iq-queue-pane-header">
                        <h3>Queue Cards ({normalizedQueueQuery ? `${filteredQueueEntries.length} / ${queueCards.length}` : queueCards.length})</h3>
                        <div class="iq-nav-btns">
                            <button
                                id="iq-prev-btn"
                                type="button"
                                class="iq-nav-step-btn"
                                disabled={safeIndex <= 0}
                                onClick={() => selectQueueIndex(Math.max(0, safeIndex - 1))}
                            >
                                ← Prev
                            </button>
                            <button
                                id="iq-next-btn"
                                type="button"
                                class="iq-nav-step-btn"
                                disabled={safeIndex >= queueCards.length - 1}
                                onClick={() => selectQueueIndex(Math.min(queueCards.length - 1, safeIndex + 1))}
                            >
                                Next →
                            </button>
                        </div>
                    </div>
                    <div class="iq-search-wrap iq-queue-search-wrap">
                        <input
                            id="iq-queue-search"
                            type="search"
                            class="iq-search-input"
                            aria-label="Search queue cards"
                            placeholder="Search queue by title or topic..."
                            value={queueSearch}
                            onInput={(e) => setQueueSearch((e.currentTarget as HTMLInputElement).value)}
                        />
                    </div>
                    <div class="iq-queue-list" id="iq-queue-list">
                        {queueCards.length === 0 ? (
                            <div class="iq-queue-empty">No cards in this queue.</div>
                        ) : filteredQueueEntries.length === 0 ? (
                            <div class="iq-queue-empty" id="iq-queue-search-empty">No matching cards in queue.</div>
                        ) : filteredQueueEntries.map(({ card: c, idx, cardTags }) => {
                            const isCurrent = idx === safeIndex;
                            const hideRowTags = blindMode && !(isCurrent && isRevealed);
                            return (
                                <button
                                    key={c.id}
                                    type="button"
                                    aria-current={isCurrent ? 'step' : undefined}
                                    class={`iq-queue-item${isCurrent ? ' is-current' : ''}`}
                                    onClick={() => selectQueueIndex(idx)}
                                >
                                    <span class="iq-queue-item-title">
                                        {idx + 1}. {c.problemTitle}
                                    </span>
                                    <span class="iq-queue-item-meta">
                                        {hideRowTags ? 'Hidden' : (cardTags[0] || 'Untagged')}
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                </aside>

                <main class="iq-card iq-stage-pane" id="iq-active-stage">
                    {!activeCard ? (
                        <div class="iq-empty-state" id="iq-empty-state">
                            <h2>{scope === 'due' ? 'All due cards reviewed!' : 'No tracked cards yet'}</h2>
                            <p>
                                {completedCount > 0
                                    ? `You completed ${completedCount} review${completedCount === 1 ? '' : 's'} this session.`
                                    : 'Switch to "All Cards" to practice any tracked problem in interleaved order.'}
                            </p>
                            {scope === 'due' && cards.length > 0 ? (
                                <button
                                    id="iq-switch-all-btn"
                                    type="button"
                                    class="iq-primary-btn"
                                    onClick={() => handleScopeChange('all')}
                                >
                                    Practice All Cards ({cards.length})
                                </button>
                            ) : null}
                        </div>
                    ) : (
                        <Fragment>
                            <div class="iq-progress-wrap">
                                <div
                                    class="iq-progress-bar"
                                    role="progressbar"
                                    aria-label="Queue progress"
                                    aria-valuenow={safeIndex + 1}
                                    aria-valuemin={1}
                                    aria-valuemax={queueCards.length}
                                >
                                    <div
                                        class="iq-progress-fill"
                                        style={{ width: `${Math.round(((safeIndex + 1) / queueCards.length) * 100)}%` }}
                                    />
                                </div>
                                <div class="iq-meta-row">
                                    <span>Card {safeIndex + 1} of {queueCards.length}</span>
                                    <span class="iq-session-badge">
                                        {selectedPattern === '__all__' && interleaveEnabled ? 'Interleaved Session' : 'Pattern Practice'}
                                    </span>
                                </div>
                            </div>

                            <h2 class="iq-problem-title">{activeCard.problemTitle}</h2>
                            <a
                                href={activeCard.problemUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                class="iq-problem-link"
                            >
                                Open Problem Page ↗
                            </a>

                            {hydratedTags.length > 0 ? (
                                blindMode && !isRevealed ? (
                                    <div class="iq-blind-notice">
                                        Blind Mode: Pattern tags hidden until reveal
                                    </div>
                                ) : (
                                    <div class="iq-tags-row">
                                        {hydratedTags.map(tag => (
                                            <span key={tag} class="iq-tag-pill">{tag}</span>
                                        ))}
                                    </div>
                                )
                            ) : null}

                            {(activeCard.cardType || 'basic') === 'cloze' && parseClozeText(activeCard.approach || '').hasCloze ? (
                                <ClozeRenderer text={activeCard.approach || ''} revealed={isRevealed} />
                            ) : null}

                            {!isRevealed ? (
                                <Fragment>
                                    {requireRecall && !((activeCard.cardType || 'basic') === 'cloze' && parseClozeText(activeCard.approach || '').hasCloze) ? (
                                        <div>
                                            <label htmlFor="iq-recall-attempt" class="iq-recall-label">
                                                Your Recall Attempt (identify pattern, invariant, Big-O):
                                            </label>
                                            <textarea
                                                ref={recallRef}
                                                id="iq-recall-attempt"
                                                class={`iq-textarea${recallNudge ? ' is-nudge' : ''}`}
                                                placeholder="What pattern applies here and why? Outline approach & complexity..."
                                                value={recallAttempt}
                                                onInput={(e) => {
                                                    setRecallAttempt((e.currentTarget as HTMLTextAreaElement).value);
                                                    if (recallNudge) setRecallNudge(false);
                                                }}
                                            />
                                            {recallNudge ? (
                                                <div class="iq-nudge-msg">
                                                    Outline your recall attempt first — or use Skip recall &amp; reveal below.
                                                </div>
                                            ) : null}
                                        </div>
                                    ) : null}

                                    <div class="iq-reveal-actions">
                                        <button
                                            id="iq-show-answer-btn"
                                            type="button"
                                            class="iq-primary-btn"
                                            onClick={handleReveal}
                                        >
                                            Show Approach
                                        </button>
                                        {requireRecall ? (
                                            <button
                                                id="iq-skip-reveal-btn"
                                                type="button"
                                                class="iq-skip-btn"
                                                onClick={handleSkipReveal}
                                            >
                                                Skip recall &amp; reveal
                                            </button>
                                        ) : null}
                                    </div>
                                </Fragment>
                            ) : (
                                <div class="iq-answer-section" id="iq-answer-section">
                                    {(activeCard.timeComplexity || activeCard.spaceComplexity) ? (
                                        <div class="iq-tags-row">
                                            {activeCard.timeComplexity ? <span class="iq-tag-pill">Time: {activeCard.timeComplexity}</span> : null}
                                            {activeCard.spaceComplexity ? <span class="iq-tag-pill">Space: {activeCard.spaceComplexity}</span> : null}
                                        </div>
                                    ) : null}
                                    {recallAttempt.trim() ? (
                                        <div class="iq-comparison-grid">
                                            <div class="iq-box">
                                                <div class="iq-box-title">Your Recall Attempt</div>
                                                <div>{recallAttempt}</div>
                                            </div>
                                            <div class="iq-box">
                                                <div class="iq-box-title">Saved Approach</div>
                                                <div class="fsrs-markdown" dangerouslySetInnerHTML={{ __html: approachHtml }} />
                                            </div>
                                        </div>
                                    ) : (
                                        <div class="iq-box">
                                            <div class="iq-box-title">Saved Approach</div>
                                            <div class="fsrs-markdown" dangerouslySetInnerHTML={{ __html: approachHtml }} />
                                        </div>
                                    )}

                                    <div class="iq-lapse-section">
                                        <div class="iq-recall-label">Lapse reason (optional if Again/Hard):</div>
                                        <div class="iq-pattern-chips">
                                            {LAPSE_REASON_OPTIONS.map(r => {
                                                const active = selectedLapseReason === r.id;
                                                return (
                                                    <button
                                                        key={r.id}
                                                        type="button"
                                                        data-lapse-reason={r.id}
                                                        class={`iq-chip-btn${active ? ' is-active' : ''}`}
                                                        aria-pressed={active}
                                                        disabled={Boolean(preConfidence)}
                                                        onClick={() => setSelectedLapseReason(active ? null : r.id)}
                                                    >
                                                        {r.label}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                        {selectedLapseReason ? (
                                            <input
                                                type="text"
                                                maxLength={MAX_LAPSE_NOTE_LENGTH}
                                                class="iq-textarea iq-lapse-note-input"
                                                aria-label="Optional diagnostic lapse note"
                                                placeholder="Optional diagnostic note..."
                                                value={lapseNote}
                                                onInput={(e) => setLapseNote((e.currentTarget as HTMLInputElement).value)}
                                            />
                                        ) : null}
                                    </div>

                                    <div class="iq-confidence-row">
                                        <span class="iq-confidence-label">Confidence:</span>
                                        {CONFIDENCE_LEVELS.map(c => {
                                            const active = preConfidence === c.level;
                                            return (
                                                <button
                                                    key={c.level}
                                                    type="button"
                                                    data-confidence={String(c.level)}
                                                    class={`iq-chip-btn${active ? ' is-active' : ''}`}
                                                    aria-pressed={active}
                                                    disabled={Boolean(selectedLapseReason)}
                                                    onClick={() => setPreConfidence(active ? null : c.level)}
                                                >
                                                    {c.label}
                                                </button>
                                            );
                                        })}
                                    </div>

                                    <div class="iq-rating-grid">
                                        {RATING_LABELS.map(item => (
                                            <button
                                                key={item.rating}
                                                type="button"
                                                data-rating={String(item.rating)}
                                                class={`iq-rate-btn ${item.cls}`}
                                                onClick={() => handleRate(item.rating)}
                                            >
                                                <span>{item.label}</span>
                                                {nextIntervals[item.rating] ? (
                                                    <span class="iq-rate-interval">{nextIntervals[item.rating]}</span>
                                                ) : null}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </Fragment>
                    )}
                </main>
            </div>
        </div>
    );
};

if (typeof document !== 'undefined') {
    const root = document.getElementById('root');
    if (root) {
        render(
            <ErrorBoundary>
                <InterleavedQueueApp />
            </ErrorBoundary>,
            root
        );
    }
}
