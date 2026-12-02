/**
 * @file features/tracker/drafts/drafts.tsx
 * @context Standalone Saved Approach Drafts Manager Tab (features/tracker/drafts/drafts.html)
 * @description Preact functional UI for viewing, searching, filtering, editing, and deleting
 * uncommitted approach drafts stored in `chrome.storage.local.approachDrafts`.
 */

import { h, render, JSX, VNode } from 'preact';
import { useState, useEffect, useCallback, useMemo, useRef } from 'preact/hooks';
import { Logger } from '@common/logger';
import { PLATFORM_NAMES } from '@common/constants';
import {
    getMeaningfulDraftEntries,
    updateApproachDrafts,
    isNewCardDraftKey,
    extractDraftBaseUrl,
    normalizeDraftUrl
} from '@common/utils/cardUtils';
import { TagRegistry } from '@common/tags/tagRegistry';
import { MultiSelect, MultiSelectOption } from '@common/ui/components/MultiSelect';
import { Toast } from '@common/ui/components/Toast';
import { BookmarkItem, Card, DraftEntry, StorageData, TagEntry } from '../../../types/domain';
import { withErrorHandling } from '../../../decorators';

const APPROACH_PREVIEW_LIMIT = 600;

export interface NormalizedDraftItem {
    key: string;
    baseUrl: string;
    isNewCardSlot: boolean;
    title: string;
    platform: string | null;
    platformLabel: string;
    approach: string;
    timeComplexity: string;
    spaceComplexity: string;
    triggerCue: string;
    mentalModel: string;
    plainSummary: string;
    confusableCount: number;
    rawTags: string[];
    hydratedTags: string[];
    updatedAt: number | null;
    hasApproach: boolean;
    isMetadataOnly: boolean;
}

/**
 * Extracts and normalizes the primary domain name (e.g. "leetcode.com") from a URL.
 * Mirrors `DataDashboard.extractPlatform` in `features/common/data/data.tsx`.
 */
export function extractPlatform(url?: string): string | null {
    if (!url || url.startsWith('#')) return null;
    try {
        const hostname = new URL(url).hostname.replace(/^www\./, '');
        const parts = hostname.split('.');
        if (parts.length > 2) {
            return parts.slice(-2).join('.');
        }
        return hostname;
    } catch {
        return null;
    }
}

/**
 * Derives a human-readable fallback title from a problem URL when no bookmark or card title exists.
 */
export function deriveTitleFromUrl(url: string): string {
    if (!url) return 'Untitled Draft';
    try {
        const parsed = new URL(url);
        const segments = parsed.pathname.split('/').filter(Boolean);
        const slug = segments[segments.length - 1];
        if (slug) {
            return slug
                .replace(/[-_]+/g, ' ')
                .replace(/\b\w/g, (ch) => ch.toUpperCase());
        }
        return parsed.hostname.replace(/^www\./, '') || url;
    } catch {
        return url;
    }
}

/**
 * Formats an approach preview string safely, truncating overly long text.
 */
export function formatApproachPreview(text: string, maxLength: number = APPROACH_PREVIEW_LIMIT): string {
    const trimmed = text.trim();
    if (trimmed.length <= maxLength) return trimmed;
    return `${trimmed.slice(0, maxLength).trimEnd()}...`;
}

/**
 * Formats an epoch timestamp for display.
 */
export function formatUpdatedAt(timestamp: number | null): string {
    if (!timestamp || !Number.isFinite(timestamp)) return 'Saved draft';
    try {
        return `Updated ${new Date(timestamp).toLocaleString()}`;
    } catch {
        return 'Saved draft';
    }
}

/**
 * Normalizes a `[key, rawValue]` entry from `approachDrafts` into a structured UI model.
 */
export function buildNormalizedDraft(
    key: string,
    rawValue: unknown,
    bookmarks: BookmarkItem[],
    cards: Card[],
    tagRegistry: TagEntry[]
): NormalizedDraftItem {
    const isNewCardSlot = isNewCardDraftKey(key);
    const baseUrl = extractDraftBaseUrl(key) || key;

    const matchingBookmark = bookmarks.find((b) => normalizeDraftUrl(b.url) === baseUrl);
    const matchingCard = cards.find((c) => normalizeDraftUrl(c.problemUrl) === baseUrl);
    const title = matchingBookmark?.title || matchingCard?.problemTitle || deriveTitleFromUrl(baseUrl);

    const platform = extractPlatform(baseUrl);
    const platformLabel = platform ? PLATFORM_NAMES[platform] || platform : 'Other';

    const record: DraftEntry =
        typeof rawValue === 'string'
            ? { approach: rawValue }
            : (rawValue as DraftEntry) || {};

    const approach = typeof record.approach === 'string' ? record.approach : '';
    const timeComplexity = typeof record.timeComplexity === 'string' ? record.timeComplexity.trim() : '';
    const spaceComplexity = typeof record.spaceComplexity === 'string' ? record.spaceComplexity.trim() : '';
    const triggerCue = typeof record.triggerCue === 'string' ? record.triggerCue.trim() : '';
    const mentalModel = typeof record.mentalModel === 'string' ? record.mentalModel.trim() : '';
    const plainSummary = typeof record.plainSummary === 'string' ? record.plainSummary.trim() : '';
    const confusableCount = Array.isArray(record.confusableCardIds) ? record.confusableCardIds.length : 0;
    const rawTags = Array.isArray(record.tags) ? record.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0) : [];
    const hydratedTags = tagRegistry.length > 0 ? TagRegistry.hydrate(rawTags, tagRegistry) : rawTags;
    const updatedAt = typeof record.updatedAt === 'number' && Number.isFinite(record.updatedAt) ? record.updatedAt : null;

    const hasApproach = approach.trim().length > 0;
    const isMetadataOnly = !hasApproach;

    return {
        key,
        baseUrl,
        isNewCardSlot,
        title,
        platform,
        platformLabel,
        approach,
        timeComplexity,
        spaceComplexity,
        triggerCue,
        mentalModel,
        plainSummary,
        confusableCount,
        rawTags,
        hydratedTags,
        updatedAt,
        hasApproach,
        isMetadataOnly
    };
}

export interface DraftsEmptyStateProps {
    isFilterActive: boolean;
    onClearFilters: () => void;
}

export function DraftsEmptyState({ isFilterActive, onClearFilters }: DraftsEmptyStateProps): VNode {
    const message = isFilterActive
        ? 'No saved approach drafts match your current search or filter selection.'
        : 'You have no uncommitted approach drafts. Start writing an approach on any tracked problem to see drafts here.';

    return (
        <div className="empty-state-card" id="drafts-empty-state">
            <svg className="svg-icon empty-state-icon" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
                <line x1="16" y1="13" x2="8" y2="13" />
                <line x1="16" y1="17" x2="8" y2="17" />
            </svg>
            <h4 className="empty-state-title">
                {isFilterActive ? 'No Matching Drafts' : 'No Saved Approach Drafts'}
            </h4>
            <p className="empty-state-desc">{message}</p>
            {isFilterActive && (
                <button
                    id="empty-clear-filters-btn"
                    type="button"
                    className="btn btn-secondary"
                    style={{ marginTop: '14px' }}
                    onClick={onClearFilters}
                >
                    Clear Filters
                </button>
            )}
        </div>
    );
}

export interface DraftCardProps {
    draft: NormalizedDraftItem;
    onEdit: (draft: NormalizedDraftItem) => void;
    onDelete: (key: string) => void;
}

export function DraftCard({ draft, onEdit, onDelete }: DraftCardProps): JSX.Element {
    const hasStructuredMetadata =
        Boolean(draft.timeComplexity) ||
        Boolean(draft.spaceComplexity) ||
        Boolean(draft.triggerCue) ||
        Boolean(draft.mentalModel) ||
        Boolean(draft.plainSummary) ||
        draft.confusableCount > 0;

    return (
        <article className="draft-card" data-draft-key={draft.key}>
            <div className="draft-card-header">
                <div className="draft-title-block">
                    <div className="draft-title-row">
                        <h3 className="draft-title">{draft.title}</h3>
                        {draft.platform && (
                            <span className="draft-badge draft-badge-platform">{draft.platformLabel}</span>
                        )}
                        {draft.isNewCardSlot && (
                            <span className="draft-badge draft-badge-new-slot">New Card Slot</span>
                        )}
                    </div>
                    <a
                        className="draft-url-link"
                        href={draft.baseUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                    >
                        {draft.baseUrl}
                    </a>
                </div>

                <div className="draft-actions">
                    <button
                        type="button"
                        className="btn btn-primary btn-sm draft-edit-btn"
                        onClick={() => onEdit(draft)}
                    >
                        Edit in Fullscreen
                    </button>
                    <button
                        type="button"
                        className="btn btn-danger btn-sm draft-delete-btn"
                        onClick={() => onDelete(draft.key)}
                    >
                        Delete Draft
                    </button>
                </div>
            </div>

            {hasStructuredMetadata && (
                <div className="draft-meta-grid">
                    {draft.timeComplexity && (
                        <span className="draft-meta-item">
                            <strong>Time:</strong> {draft.timeComplexity}
                        </span>
                    )}
                    {draft.spaceComplexity && (
                        <span className="draft-meta-item">
                            <strong>Space:</strong> {draft.spaceComplexity}
                        </span>
                    )}
                    {draft.triggerCue && (
                        <span className="draft-meta-item">
                            <strong>Trigger Cue:</strong> {draft.triggerCue}
                        </span>
                    )}
                    {draft.mentalModel && (
                        <span className="draft-meta-item">
                            <strong>Mental Model:</strong> {draft.mentalModel}
                        </span>
                    )}
                    {draft.plainSummary && (
                        <span className="draft-meta-item">
                            <strong>Summary:</strong> {draft.plainSummary}
                        </span>
                    )}
                    {draft.confusableCount > 0 && (
                        <span className="draft-meta-item">
                            <strong>Confusables:</strong> {draft.confusableCount} linked
                        </span>
                    )}
                </div>
            )}

            {draft.hasApproach && (
                <div className="draft-approach-preview">
                    {formatApproachPreview(draft.approach)}
                </div>
            )}

            <div className="draft-card-footer">
                {draft.hydratedTags.length > 0 && (
                    <div className="draft-tags">
                        {draft.hydratedTags.map((tag, idx) => (
                            <span key={`${draft.key}-tag-${idx}`} className="tag-badge">
                                {tag}
                            </span>
                        ))}
                    </div>
                )}
                <span className="draft-updated">{formatUpdatedAt(draft.updatedAt)}</span>
            </div>
        </article>
    );
}

/**
 * Root Preact application for the Saved Approach Drafts page.
 */
export function DraftsApp(): JSX.Element {
    const [rawDrafts, setRawDrafts] = useState<Record<string, unknown>>({});
    const [bookmarks, setBookmarks] = useState<BookmarkItem[]>([]);
    const [cards, setCards] = useState<Card[]>([]);
    const [tagRegistry, setTagRegistry] = useState<TagEntry[]>([]);

    const [searchQuery, setSearchQuery] = useState<string>('');
    const [selectedTags, setSelectedTags] = useState<string[]>([]);
    const [selectedStatuses, setSelectedStatuses] = useState<string[]>([]);
    const [selectedPlatforms, setSelectedPlatforms] = useState<string[]>([]);

    const [toast, setToast] = useState<{ message: string; isError: boolean; visible: boolean }>({
        message: '',
        isError: false,
        visible: false
    });
    const toastTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const showToast = useCallback((message: string, isError: boolean = false) => {
        if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
        setToast({ message, isError, visible: true });
        toastTimeoutRef.current = setTimeout(() => {
            setToast((prev) => ({ ...prev, visible: false }));
        }, 3000);
    }, []);

    const loadStorageData = useCallback(async () => {
        if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
        try {
            const result = (await chrome.storage.local.get([
                'approachDrafts',
                'bookmarks',
                'fsrsCards',
                'tagRegistry'
            ])) as StorageData & { approachDrafts?: Record<string, unknown> | null };

            setRawDrafts(
                result.approachDrafts && typeof result.approachDrafts === 'object' && !Array.isArray(result.approachDrafts)
                    ? result.approachDrafts
                    : {}
            );
            setBookmarks(Array.isArray(result.bookmarks) ? result.bookmarks : []);
            setCards(Array.isArray(result.fsrsCards) ? result.fsrsCards : []);
            setTagRegistry(Array.isArray(result.tagRegistry) ? result.tagRegistry : []);
        } catch (err) {
            Logger.error('DraftsApp', 'Error loading drafts from storage', { err });
        }
    }, []);

    useEffect(() => {
        loadStorageData();

        const handleStorageChange = (
            changes: { [key: string]: chrome.storage.StorageChange },
            areaName: string
        ) => {
            if (areaName !== 'local') return;
            if (changes.approachDrafts || changes.bookmarks || changes.fsrsCards || changes.tagRegistry) {
                loadStorageData();
            }
        };

        if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
            chrome.storage.onChanged.addListener(handleStorageChange);
        }
        return () => {
            if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
                chrome.storage.onChanged.removeListener(handleStorageChange);
            }
            if (toastTimeoutRef.current) {
                clearTimeout(toastTimeoutRef.current);
            }
        };
    }, [loadStorageData]);

    const allDrafts = useMemo<NormalizedDraftItem[]>(() => {
        const entries = getMeaningfulDraftEntries(rawDrafts);
        return entries
            .map(([key, val]) => buildNormalizedDraft(key, val, bookmarks, cards, tagRegistry))
            .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    }, [rawDrafts, bookmarks, cards, tagRegistry]);

    const tagOptions = useMemo<MultiSelectOption[]>(() => {
        if (tagRegistry.length > 0) {
            return [...tagRegistry]
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((entry) => ({ value: entry.id, label: entry.name }));
        }
        const uniqueTags = new Set<string>();
        allDrafts.forEach((d) => {
            d.rawTags.forEach((t) => uniqueTags.add(t));
        });
        return Array.from(uniqueTags)
            .sort()
            .map((t) => ({ value: t, label: t }));
    }, [tagRegistry, allDrafts]);

    const statusOptions: MultiSelectOption[] = useMemo(
        () => [
            { value: 'has-approach', label: 'Has Approach' },
            { value: 'metadata-only', label: 'Metadata Only' },
            { value: 'new-card-slot', label: 'New Card Slot' }
        ],
        []
    );

    const platformOptions = useMemo<MultiSelectOption[]>(() => {
        const uniquePlatforms = new Set<string>();
        allDrafts.forEach((d) => {
            if (d.platform) uniquePlatforms.add(d.platform);
        });
        return Array.from(uniquePlatforms)
            .sort()
            .map((p) => ({ value: p, label: PLATFORM_NAMES[p] || p }));
    }, [allDrafts]);

    const filteredDrafts = useMemo<NormalizedDraftItem[]>(() => {
        const query = searchQuery.trim().toLowerCase();

        return allDrafts.filter((draft) => {
            if (query) {
                const haystack = [
                    draft.title,
                    draft.baseUrl,
                    draft.key,
                    draft.approach,
                    draft.triggerCue,
                    draft.mentalModel,
                    draft.plainSummary,
                    ...draft.hydratedTags
                ]
                    .join(' ')
                    .toLowerCase();
                if (!haystack.includes(query)) return false;
            }

            if (selectedTags.length > 0) {
                const matchesTag = selectedTags.some(
                    (selected) =>
                        draft.rawTags.includes(selected) || draft.hydratedTags.includes(selected)
                );
                if (!matchesTag) return false;
            }

            if (selectedStatuses.length > 0) {
                const matchesStatus = selectedStatuses.some((status) => {
                    if (status === 'has-approach') return draft.hasApproach;
                    if (status === 'metadata-only') return draft.isMetadataOnly;
                    if (status === 'new-card-slot') return draft.isNewCardSlot;
                    return false;
                });
                if (!matchesStatus) return false;
            }

            if (selectedPlatforms.length > 0) {
                if (!draft.platform || !selectedPlatforms.includes(draft.platform)) {
                    return false;
                }
            }

            return true;
        });
    }, [allDrafts, searchQuery, selectedTags, selectedStatuses, selectedPlatforms]);

    const isFilterActive =
        searchQuery.trim() !== '' ||
        selectedTags.length > 0 ||
        selectedStatuses.length > 0 ||
        selectedPlatforms.length > 0;

    const handleClearFilters = useCallback(() => {
        setSearchQuery('');
        setSelectedTags([]);
        setSelectedStatuses([]);
        setSelectedPlatforms([]);
    }, []);

    const handleEditDraft = useCallback((draft: NormalizedDraftItem) => {
        const cardSlotParam = draft.isNewCardSlot ? '&cardId=__new__' : '';
        const relativePath = `features/tracker/editor/editor.html?url=${encodeURIComponent(draft.baseUrl)}&mode=draft${cardSlotParam}`;
        const url =
            typeof chrome !== 'undefined' && chrome.runtime?.getURL
                ? chrome.runtime.getURL(relativePath)
                : `../editor/editor.html?url=${encodeURIComponent(draft.baseUrl)}&mode=draft${cardSlotParam}`;

        if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
            chrome.tabs.create({ url });
        } else if (typeof window !== 'undefined' && typeof window.open === 'function') {
            window.open(url, '_blank');
        }
    }, []);

    const handleDeleteDraft = useCallback(
        async (key: string) => {
            try {
                await updateApproachDrafts((drafts) => {
                    delete drafts[key];
                });
                setRawDrafts((prev) => {
                    const next = { ...prev };
                    delete next[key];
                    return next;
                });
                showToast('Draft deleted');
            } catch (err) {
                Logger.error('DraftsApp', 'Error deleting draft', { key, err });
                showToast('Failed to delete draft', true);
            }
        },
        [showToast]
    );

    const handleBackToSettings = useCallback(() => {
        const relativePath = 'features/common/settings/settings.html#data';
        const url =
            typeof chrome !== 'undefined' && chrome.runtime?.getURL
                ? chrome.runtime.getURL(relativePath)
                : `../../common/settings/settings.html#data`;
        if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
            chrome.tabs.create({ url });
        } else if (typeof window !== 'undefined') {
            window.location.href = url;
        }
    }, []);

    const subtitle = isFilterActive
        ? `Showing ${filteredDrafts.length} of ${allDrafts.length} saved approach ${allDrafts.length === 1 ? 'draft' : 'drafts'}.`
        : `You have ${allDrafts.length} saved approach ${allDrafts.length === 1 ? 'draft' : 'drafts'} awaiting promotion.`;

    return (
        <div className="container">
            <header className="header">
                <div className="header-main">
                    <div className="algorecall-brand-badge">
                        <svg className="svg-icon logo-icon algorecall-brand-icon" viewBox="0 0 24 24" aria-hidden="true">
                            <path d="M9.5 2A2.5 2.5 0 0 1 12 4.5v15a2.5 2.5 0 0 1-2.5 2.5C6 22 4 19.5 4 17c0-1.5 1-2.5 1-3.5 0-1-1-2-1-3.5 0-2.5 2-5 5.5-6z" />
                            <path d="M14.5 2A2.5 2.5 0 0 0 12 4.5v15a2.5 2.5 0 0 0 2.5 2.5C18 22 20 19.5 20 17c0-1.5-1-2.5-1-3.5 0-1 1-2 1-3.5 0-2.5-2-5-5.5-6z" />
                            <path d="M12 8h2M12 12h3M12 16h2M10 8h2M9 12h3M10 16h2" />
                        </svg>
                        <span className="algorecall-brand-name">AlgoRecall</span>
                    </div>
                    <h1 id="page-title">Saved Approach Drafts</h1>
                    <p id="page-subtitle" className="subtitle">{subtitle}</p>
                </div>

                <div className="header-actions">
                    <button
                        id="back-to-settings-btn"
                        type="button"
                        className="btn btn-secondary"
                        onClick={handleBackToSettings}
                    >
                        Back to Settings
                    </button>
                </div>
            </header>

            <div className="filters-panel">
                <div className="search-box-wrapper">
                    <svg className="svg-icon search-icon" viewBox="0 0 24 24" aria-hidden="true">
                        <circle cx="11" cy="11" r="8" />
                        <line x1="21" y1="21" x2="16.65" y2="16.65" />
                    </svg>
                    <input
                        type="text"
                        id="search-input"
                        className="input-field search-input"
                        placeholder="Search pattern title, URL, or tags..."
                        value={searchQuery}
                        onInput={(e) => setSearchQuery((e.target as HTMLInputElement).value)}
                    />
                </div>

                <div className="filters-row">
                    <div className="filter-group">
                        <label htmlFor="tag-select">Filter by Tag</label>
                        <MultiSelect
                            id="tag-select"
                            options={tagOptions}
                            selectedValues={selectedTags}
                            placeholder="All Tags"
                            searchPlaceholder="Search tags..."
                            ariaLabel="Filter by Tag"
                            onChange={setSelectedTags}
                        />
                    </div>

                    <div className="filter-group">
                        <label htmlFor="status-select">Status</label>
                        <MultiSelect
                            id="status-select"
                            options={statusOptions}
                            selectedValues={selectedStatuses}
                            placeholder="All Drafts"
                            searchPlaceholder="Search status..."
                            ariaLabel="Filter by Status"
                            onChange={setSelectedStatuses}
                        />
                    </div>

                    <div className="filter-group">
                        <label htmlFor="platform-select">Platform</label>
                        <MultiSelect
                            id="platform-select"
                            options={platformOptions}
                            selectedValues={selectedPlatforms}
                            placeholder="All Platforms"
                            searchPlaceholder="Search platforms..."
                            ariaLabel="Filter by Platform"
                            onChange={setSelectedPlatforms}
                        />
                    </div>

                    <div className="filter-group reset-group">
                        <button
                            id="clear-filters-btn"
                            type="button"
                            className="btn btn-text"
                            style={{ display: isFilterActive ? 'inline-flex' : 'none' }}
                            onClick={handleClearFilters}
                        >
                            Clear Filters
                        </button>
                    </div>
                </div>
            </div>

            {filteredDrafts.length === 0 ? (
                <DraftsEmptyState isFilterActive={isFilterActive} onClearFilters={handleClearFilters} />
            ) : (
                <div className="drafts-list" id="drafts-list">
                    {filteredDrafts.map((draft) => (
                        <DraftCard
                            key={draft.key}
                            draft={draft}
                            onEdit={handleEditDraft}
                            onDelete={handleDeleteDraft}
                        />
                    ))}
                </div>
            )}

            <Toast
                id="status-toast"
                message={toast.message}
                isVisible={toast.visible}
                className={`toast modern-toast${toast.isError ? ' error' : ''}`}
            />
        </div>
    );
}

/**
 * Bootstrap entry function mounting `<DraftsApp />` into `#root`.
 */
export function initDrafts(): void {
    withErrorHandling(() => {
        const root = document.getElementById('root');
        if (root) {
            render(<DraftsApp />, root);
        }
    }, 'DraftsApp', 'Error instantiating Drafts UI')();
}

if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initDrafts);
    } else {
        initDrafts();
    }
}

export default DraftsApp;
