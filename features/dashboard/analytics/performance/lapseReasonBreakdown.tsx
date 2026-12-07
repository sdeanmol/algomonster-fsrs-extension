/**
 * @file features/dashboard/analytics/performance/lapseReasonBreakdown.tsx
 * @description Diagnostic Lapse Reason breakdown for Analytics -> Performance.
 * Aggregates `lapseReason` and optional `lapseNote` entries from `card.historyLog`
 * to turn review failures into actionable study feedback.
 */

import { h, FunctionalComponent } from 'preact';
import { Card, ReviewLog } from '../../../../types/domain';
import { LAPSE_REASON_OPTIONS } from '@common/constants';

export interface LapseReasonStat {
    id: string;
    label: string;
    count: number;
    percent: number;
    recentNotes: string[];
}

export interface LapseReasonSummary {
    totalAttributedLapses: number;
    categories: LapseReasonStat[];
}

/**
 * Computes aggregated lapse reason counts and percentages from card review logs.
 */
export function computeLapseReasonBreakdown(
    cards: Card[],
    filterTagIds: string[] = []
): LapseReasonSummary {
    const counts = new Map<string, { count: number; notes: string[] }>();
    const hasFilter = Array.isArray(filterTagIds) && filterTagIds.length > 0;
    const filterSet = new Set(filterTagIds);

    for (const card of cards || []) {
        if (hasFilter) {
            const cardTags = Array.isArray(card.tags) ? card.tags : [];
            if (!cardTags.some(t => filterSet.has(t))) continue;
        }
        if (!Array.isArray(card.historyLog)) continue;

        for (const entry of card.historyLog) {
            if (typeof entry !== 'object' || entry === null) continue;
            const log = entry as ReviewLog;
            if (typeof log.lapseReason !== 'string' || !log.lapseReason.trim()) continue;

            const reasonId = log.lapseReason.trim();
            const bucket = counts.get(reasonId) || { count: 0, notes: [] };
            bucket.count += 1;
            if (typeof log.lapseNote === 'string' && log.lapseNote.trim() && bucket.notes.length < 3) {
                bucket.notes.push(log.lapseNote.trim());
            }
            counts.set(reasonId, bucket);
        }
    }

    let totalAttributedLapses = 0;
    counts.forEach(v => { totalAttributedLapses += v.count; });

    const labelMap = new Map(LAPSE_REASON_OPTIONS.map(o => [o.id, o.label]));
    const categories: LapseReasonStat[] = Array.from(counts.entries())
        .map(([id, data]) => ({
            id,
            label: labelMap.get(id) || id,
            count: data.count,
            percent: totalAttributedLapses > 0 ? Math.round((data.count / totalAttributedLapses) * 100) : 0,
            recentNotes: data.notes
        }))
        .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

    return { totalAttributedLapses, categories };
}

export interface LapseReasonBreakdownProps {
    cards: Card[];
    filterTags?: string[];
}

/**
 * Renders diagnostic lapse-reason bars and recent notes inside Analytics -> Performance.
 */
export const LapseReasonBreakdownComponent: FunctionalComponent<LapseReasonBreakdownProps> = ({
    cards,
    filterTags = []
}) => {
    const summary = computeLapseReasonBreakdown(cards, filterTags);

    if (summary.totalAttributedLapses === 0) {
        return (
            <div class="lapse-breakdown-empty" data-testid="lapse-breakdown-empty">
                No lapse reasons logged yet. When rating <strong>Again</strong> or <strong>Hard</strong> during review, tag why you missed to surface diagnostic patterns here.
            </div>
        );
    }

    return (
        <div class="lapse-breakdown-list" data-testid="lapse-breakdown-list">
            <div class="lapse-breakdown-summary">
                <strong>{summary.totalAttributedLapses}</strong> attributed {summary.totalAttributedLapses === 1 ? 'lapse' : 'lapses'}
            </div>
            {summary.categories.map(cat => (
                <div key={cat.id} class="lapse-breakdown-row" data-lapse-category={cat.id}>
                    <div class="lapse-breakdown-row-header">
                        <span class="lapse-breakdown-label">{cat.label}</span>
                        <span class="lapse-breakdown-count">{cat.count} ({cat.percent}%)</span>
                    </div>
                    <div class="lapse-breakdown-bar-track">
                        <div class="lapse-breakdown-bar-fill" style={{ width: `${cat.percent}%` }} />
                    </div>
                    {cat.recentNotes.length > 0 ? (
                        <ul class="lapse-breakdown-notes">
                            {cat.recentNotes.map((note, idx) => (
                                <li key={idx}>{note}</li>
                            ))}
                        </ul>
                    ) : null}
                </div>
            ))}
        </div>
    );
};
