/**
 * @file features/dashboard/analytics/tags/coverageTable.tsx
 * @description Renders the tag coverage and stability table for tag analytics.
 * Displays card counts, deck proportion percentages, FSRS retrievability, average memory
 * stability, and due card indicators for each distinct tag in the user's collection.
 * Supports clicking a tag badge to open filtered deck views via chrome.tabs.create.
 * @context Popup / Analytics SPA Dashboard
 */

import { h, Fragment, FunctionalComponent, render as preactRender } from 'preact';
import { useState } from 'preact/hooks';
import { Logger } from '@common/logger';
import { DataUtils, TagStats } from '../utils/dataUtils';
import { resolveContainer } from '../utils/resolveContainer';

export interface CoverageTableProps {
    stats: TagStats[];
    totalCards: number;
    onTagClick?: (tag: string) => void;
}

export const getTagColorClass = (dueCount: number): string => {
    if (dueCount === 0) return 'tag-color-4';
    if (dueCount <= 5) return 'tag-color-2';
    if (dueCount <= 10) return 'tag-color-5';
    if (dueCount <= 20) return 'tag-color-1';
    return 'tag-color-6';
};

export const CoverageTableComponent: FunctionalComponent<CoverageTableProps> = ({ stats, totalCards, onTagClick }) => {
    const [showAll, setShowAll] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');

    if (!stats || stats.length === 0) {
        return <div class="retention-empty">No tags found.</div>;
    }

    const query = searchQuery.trim().toLowerCase();
    const filteredStats = query
        ? stats.filter(s => s.tag.toLowerCase().includes(query))
        : stats;

    const INITIAL_LIMIT = 12;
    const hasMore = !query && filteredStats.length > INITIAL_LIMIT;
    const visibleStats = hasMore && !showAll ? filteredStats.slice(0, INITIAL_LIMIT) : filteredStats;

    return (
        <div class="coverage-table-wrapper">
            <div class="ana-section-toolbar">
                <input
                    type="search"
                    id="coverage-search-input"
                    class="ana-search-input"
                    placeholder="Search tag coverage..."
                    aria-label="Search tag coverage"
                    value={searchQuery}
                    onInput={(e) => setSearchQuery((e.target as HTMLInputElement).value)}
                />
            </div>
            <div class="table-responsive ana-scroll-container" data-testid="coverage-scroll-container">
                {visibleStats.length === 0 ? (
                    <div class="retention-empty" data-testid="coverage-search-empty">No tags match "{searchQuery.trim()}".</div>
                ) : (
                    <table class="coverage-table">
                <thead>
                    <tr>
                        <th>Tag</th>
                        <th>Cards</th>
                        <th>Coverage <span class="help-icon" data-tooltip="The percentage of your total flashcard deck that belongs to this specific tag. Helps you identify if you are over-studying or under-studying a specific subject.">?</span></th>
                        <th>Retrievability <span class="help-icon" data-tooltip="The current probability of successfully recalling cards in this tag, calculated mathematically using the FSRS forgetting curve.">?</span></th>
                        <th>Avg Stability <span class="help-icon tooltip-right-align" data-tooltip="The average time (in days) it takes for your memory to decay from 100% to 90% for cards in this tag.">?</span></th>
                        <th>Due <span class="help-icon tooltip-right-align" data-tooltip="The number of cards in this tag that are currently due for review.">?</span></th>
                    </tr>
                </thead>
                <tbody>
                    {visibleStats.map(s => {
                        const pct = totalCards > 0 ? Math.round((s.count / totalCards) * 100) : 0;
                        const retentionPct = Math.min(100, Math.max(0, Math.round(s.trueRetention)));
                        const colorClass = getTagColorClass(s.due);

                        return (
                            <tr key={s.tag}>
                                <td class="tag-name-cell">
                                    <span
                                        class={`tag-badge clickable-tag ${colorClass}`}
                                        data-tag={s.tag}
                                        role="button"
                                        tabIndex={0}
                                        title="View all cards for this tag"
                                        onClick={() => onTagClick && onTagClick(s.tag)}
                                        onKeyDown={(e) => {
                                            if ((e.key === 'Enter' || e.key === ' ') && onTagClick) {
                                                e.preventDefault();
                                                onTagClick(s.tag);
                                            }
                                        }}
                                    >
                                        {s.tag}
                                    </span>
                                </td>
                                <td>{s.count}</td>
                                <td class="coverage-bar-cell">
                                    <div class="cov-val">{pct}%</div>
                                    <div class="lapse-bar-track">
                                        <div class="lapse-bar-fill cov-fill" style={{ width: `${pct}%` }} />
                                    </div>
                                </td>
                                <td class="retrievability-bar-cell">
                                    <div class="coverage-bar-cell">
                                        <div class="cov-val">{s.trueRetention}%</div>
                                        <div class="lapse-bar-track">
                                            <div class="lapse-bar-fill" style={{ width: `${retentionPct}%` }} />
                                        </div>
                                    </div>
                                </td>
                                <td>{s.avgStability.toFixed(1)}d</td>
                                <td class={s.due > 0 ? 'due-alert' : ''}>{s.due}</td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
                )}
            </div>
            {hasMore && (
                <div class="ana-show-more-wrap">
                    <button
                        type="button"
                        class="btn btn-secondary btn-compact"
                        aria-expanded={showAll}
                        onClick={() => setShowAll(prev => !prev)}
                    >
                        {showAll ? 'Show Fewer Tags' : `Show All ${filteredStats.length} Tags`}
                    </button>
                </div>
            )}
        </div>
    );
};

/**
 * Renders an interactive tabular breakdown of card coverage, retrievability,
 * and review urgency across all tags in the card collection.
 */
export class CoverageTable {
    /** Data utility instance for querying card stats grouped by tag */
    dataUtils: DataUtils;

    /**
     * Creates an instance of CoverageTable.
     * @param dataUtils - Card statistics helper instance.
     */
    constructor(dataUtils: DataUtils) {
        try {
            this.dataUtils = dataUtils;
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('CoverageTable', `Error initializing CoverageTable constructor: ${errorMessage}`, { err });
            this.dataUtils = dataUtils;
        }
    }

    /**
     * Generates and injects the coverage table HTML into the target container.
     * Attaches click handlers to tag badges to open the data view tab filtered by tag.
     * @param containerId - DOM ID of the container element hosting the table.
     * @returns void
     * @fires chrome.tabs.create
     */
    render(containerId: string): void {
        try {
            const container = resolveContainer(containerId);
            if (!container) return;

            const stats = this.dataUtils.getStatsByTag();
            const totalCards = this.dataUtils.cards ? this.dataUtils.cards.length : 0;

            const handleTagClick = (tag: string) => {
                try {
                    const dataUrl = chrome.runtime.getURL(`features/common/data/data.html?view=total&tag=${encodeURIComponent(tag)}`);
                    chrome.tabs.create({ url: dataUrl }, () => {
                        const lastError = typeof chrome !== 'undefined' ? chrome.runtime?.lastError : undefined;
                        if (lastError) {
                            const errorMessage = lastError.message || String(lastError);
                            Logger.error('CoverageTable', `Error creating tab on tag click: ${errorMessage}`, { tag, error: lastError });
                        }
                    });
                } catch (clickErr) {
                    const errorMessage = clickErr instanceof Error ? clickErr.message : String(clickErr);
                    Logger.error('CoverageTable', `Error in tag click event handler: ${errorMessage}`, { clickErr });
                }
            };

            preactRender(
                <CoverageTableComponent
                    stats={stats}
                    totalCards={totalCards}
                    onTagClick={handleTagClick}
                />,
                container
            );
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('CoverageTable', `Error rendering coverage table: ${errorMessage}`, { containerId, err });
        }
    }
}

