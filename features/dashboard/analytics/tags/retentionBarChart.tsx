/**
 * @file features/dashboard/analytics/tags/retentionBarChart.tsx
 * @description Renders a sorted horizontal bar chart comparing memory performance metrics
 * (retention, stability, card count, or lapse rate) across the top 10 tags.
 * Supports interactive tag filtering via Chrome tab creation.
 * @context Popup / Analytics SPA Dashboard
 */

import { h, Fragment, FunctionalComponent, render as preactRender } from 'preact';
import { useState } from 'preact/hooks';
import { Logger } from '@common/logger';
import { DataUtils, TagStats } from '../utils/dataUtils';
import { resolveContainer } from '../utils/resolveContainer';
import { getTagColorClass } from './coverageTable';

export interface RetentionBarRowProps {
    tag: string;
    due: number;
    val: number;
    displayVal: string;
    fillClass: string;
    onTagClick?: (tag: string) => void;
}

export const RetentionBarRow: FunctionalComponent<RetentionBarRowProps> = ({
    tag,
    due,
    val,
    displayVal,
    fillClass,
    onTagClick
}) => {
    const colorClass = getTagColorClass(due);
    return (
        <div class="h-bar-row">
            <div class="h-bar-label">
                <span
                    class={`tag-badge clickable-tag ${colorClass}`}
                    data-tag={tag}
                    role="button"
                    tabIndex={0}
                    title="View all cards for this tag"
                    onClick={() => onTagClick && onTagClick(tag)}
                    onKeyDown={(e) => {
                        if ((e.key === 'Enter' || e.key === ' ') && onTagClick) {
                            e.preventDefault();
                            onTagClick(tag);
                        }
                    }}
                >
                    {tag}
                </span>
            </div>
            <div class="h-bar-track-wrapper">
                <div class="h-bar-track">
                    <div class={`h-bar-fill ${fillClass}`} style={{ width: `${val}%` }} />
                </div>
            </div>
            <div class="h-bar-value">{displayVal}</div>
        </div>
    );
};

export interface RetentionBarChartProps {
    stats: TagStats[];
    sortBy: string;
    onTagClick?: (tag: string) => void;
}

export const RetentionBarChartComponent: FunctionalComponent<RetentionBarChartProps> = ({
    stats: rawStats,
    sortBy,
    onTagClick
}) => {
    const [searchQuery, setSearchQuery] = useState('');
    const query = searchQuery.trim().toLowerCase();

    let stats = [...(rawStats || [])];
    if (query) {
        stats = stats.filter(s => s.tag.toLowerCase().includes(query));
    }

    if (sortBy === 'retention') {
        stats.sort((a, b) => b.trueRetention - a.trueRetention);
    } else if (sortBy === 'stability') {
        stats.sort((a, b) => b.avgStability - a.avgStability);
    } else if (sortBy === 'cards') {
        stats.sort((a, b) => b.count - a.count);
    } else if (sortBy === 'lapses') {
        stats.sort((a, b) => b.lapses - a.lapses);
    }

    if (!query) {
        stats = stats.slice(0, 10);
    }

    return (
        <div class="retention-chart-wrapper">
            <div class="ana-section-toolbar">
                <input
                    type="search"
                    id="retention-tag-search-input"
                    class="ana-search-input"
                    placeholder="Search retention by tag..."
                    aria-label="Search retention by tag"
                    value={searchQuery}
                    onInput={(e) => setSearchQuery((e.target as HTMLInputElement).value)}
                />
            </div>
            <div class="retention-bars-container ana-scroll-container" data-testid="retention-scroll-container">
                {stats.length === 0 && query ? (
                    <div class="retention-empty" data-testid="retention-search-empty">No tags match "{searchQuery.trim()}".</div>
                ) : (
                    stats.map(s => {
                        let val = 0;
                        let displayVal = '';
                        let fillClass = '';

                        if (sortBy === 'retention') {
                            val = s.trueRetention;
                            displayVal = `${s.trueRetention}%`;
                            fillClass = val < 70 ? 'fill-danger' : (val < 85 ? 'fill-warning' : 'fill-good');
                        } else if (sortBy === 'stability') {
                            val = Math.min(100, (s.avgStability / 30) * 100);
                            displayVal = `${s.avgStability.toFixed(1)}d`;
                            fillClass = 'fill-default';
                        } else if (sortBy === 'cards') {
                            const max = Math.max(...stats.map(x => x.count), 1);
                            val = (s.count / max) * 100;
                            displayVal = `${s.count}`;
                            fillClass = 'fill-default';
                        } else if (sortBy === 'lapses') {
                            const max = Math.max(...stats.map(x => x.lapses), 1);
                            val = (s.lapses / max) * 100;
                            displayVal = `${s.lapses}`;
                            fillClass = 'fill-danger';
                        }

                        return (
                            <RetentionBarRow
                                key={s.tag}
                                tag={s.tag}
                                due={s.due}
                                val={val}
                                displayVal={displayVal}
                                fillClass={fillClass}
                                onTagClick={onTagClick}
                            />
                        );
                    })
                )}
            </div>
        </div>
    );
};

/**
 * Visualizes comparative performance across tags using horizontal progress bars.
 * Allows sorting by retrievability, stability, card count, or lapse count.
 */
export class RetentionBarChart {
    /** Data utility instance for querying card stats grouped by tag */
    dataUtils: DataUtils;
    /** Current metric used to sort the displayed tags ('retention' | 'stability' | 'cards' | 'lapses') */
    sortBy: string;

    /**
     * Initializes the RetentionBarChart with the data provider and default sorting.
     * @param dataUtils - Card statistics helper instance.
     */
    constructor(dataUtils: DataUtils) {
        try {
            this.dataUtils = dataUtils;
            this.sortBy = 'retention';
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('RetentionBarChart', `Error initializing RetentionBarChart constructor: ${errorMessage}`, { err });
            this.dataUtils = dataUtils;
            this.sortBy = 'retention';
        }
    }

    /**
     * Updates the current sort criterion for the bar chart.
     * @param val - Selected sorting key ('retention', 'stability', 'cards', or 'lapses').
     * @returns void
     */
    setSortBy(val: string): void {
        try {
            this.sortBy = val || 'retention';
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('RetentionBarChart', `Error setting sortBy value: ${errorMessage}`, { val, err });
        }
    }

    /**
     * Generates horizontal bars for the top 10 tags sorted by the selected metric
     * and injects the markup into the target container. Attaches click handlers to tag pills.
     * @param containerId - DOM ID of the container element hosting the bar chart.
     * @returns void
     * @fires chrome.tabs.create
     */
    render(containerId: string): void {
        try {
            const container = resolveContainer(containerId);
            if (!container) return;

            const stats = this.dataUtils.getStatsByTag();

            const handleTagClick = (tag: string) => {
                try {
                    const dataUrl = chrome.runtime.getURL(`features/common/data/data.html?view=total&tag=${encodeURIComponent(tag)}`);
                    chrome.tabs.create({ url: dataUrl }, () => {
                        const lastError = typeof chrome !== 'undefined' ? chrome.runtime?.lastError : undefined;
                        if (lastError) {
                            const errorMessage = lastError.message || String(lastError);
                            Logger.error('RetentionBarChart', `Error creating tab on tag click: ${errorMessage}`, { tag, error: lastError });
                        }
                    });
                } catch (clickErr) {
                    const errorMessage = clickErr instanceof Error ? clickErr.message : String(clickErr);
                    Logger.error('RetentionBarChart', `Error in tag click event handler: ${errorMessage}`, { clickErr });
                }
            };

            preactRender(
                <RetentionBarChartComponent
                    stats={stats}
                    sortBy={this.sortBy}
                    onTagClick={handleTagClick}
                />,
                container
            );
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('RetentionBarChart', `Error rendering retention bar chart: ${errorMessage}`, { containerId, sortBy: this.sortBy, err });
        }
    }
}

