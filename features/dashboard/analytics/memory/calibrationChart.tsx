/**
 * @file features/dashboard/analytics/memory/calibrationChart.tsx
 * @description Renders a Metacognitive Calibration Chart plotting pre-reveal confidence
 * (1=Low/Guessing, 2=Medium, 3=High/Certain) against actual empirical recall rate (Rating > 1),
 * highlighting the Overconfidence Index ("Illusion of Knowing") and top 3 overconfident topics.
 * @context Popup / Analytics SPA Dashboard
 */

import { h, Fragment, FunctionalComponent } from 'preact';
import { useMemo } from 'preact/hooks';
import { DataUtils } from '../utils/dataUtils';
import { Card, ReviewLog } from '../../../../types/domain';

export const CALIBRATION_MIN_REVIEWS = 10;

const CONFIDENCE_LEVELS: Array<{ level: 1 | 2 | 3; label: string; expectedRecall: number }> = [
    { level: 1, label: 'Low', expectedRecall: 0.33 },
    { level: 2, label: 'Medium', expectedRecall: 0.67 },
    { level: 3, label: 'High', expectedRecall: 0.95 }
];

export interface CalibrationBucket {
    level: 1 | 2 | 3;
    label: string;
    expectedRecall: number;
    total: number;
    recalled: number;
    actualRecall: number;
}

export interface OverconfidentTopic {
    tag: string;
    total: number;
    expectedRecall: number;
    actualRecall: number;
    /** Positive gap (expectedRecall - actualRecall) in 0..1 scale */
    gap: number;
    highConfLapses: number;
}

export interface CalibrationStats {
    totalConfidenceReviews: number;
    buckets: CalibrationBucket[];
    highConfidenceTotal: number;
    highConfidenceLapses: number;
    /** Percentage (0-100) of High-confidence reviews that resulted in Again (rating === 1) */
    overconfidenceIndex: number;
    topOverconfidentTopics: OverconfidentTopic[];
}

/**
 * Aggregates pre-reveal confidence ratings against actual recall outcomes across cards.
 */
export function computeCalibrationStats(
    cards: Card[],
    hydrateTags: (tags?: string[]) => string[] = (t) => (t && t.length > 0 ? t : [])
): CalibrationStats {
    const bucketMap = new Map<1 | 2 | 3, { total: number; recalled: number }>([
        [1, { total: 0, recalled: 0 }],
        [2, { total: 0, recalled: 0 }],
        [3, { total: 0, recalled: 0 }]
    ]);

    const topicMap = new Map<
        string,
        { total: number; recalled: number; expectedSum: number; highConfLapses: number }
    >();

    let totalConfidenceReviews = 0;
    let highConfidenceTotal = 0;
    let highConfidenceLapses = 0;

    if (Array.isArray(cards)) {
        cards.forEach(card => {
            if (!card.historyLog || card.historyLog.length === 0) return;

            const hydrated = hydrateTags(card.tags);
            const cardTags = hydrated.length > 0 ? hydrated : ['Untagged'];

            card.historyLog.forEach((log: ReviewLog | number) => {
                if (typeof log !== 'object' || log === null) return;
                const conf = log.preConfidence;
                const ratingNum = Number(log.rating);
                if ((conf !== 1 && conf !== 2 && conf !== 3) || !(ratingNum > 0)) return;

                const isRecalled = ratingNum > 1;
                totalConfidenceReviews++;

                const bucket = bucketMap.get(conf);
                if (bucket) {
                    bucket.total++;
                    if (isRecalled) bucket.recalled++;
                }

                if (conf === 3) {
                    highConfidenceTotal++;
                    if (ratingNum === 1) {
                        highConfidenceLapses++;
                    }
                }

                const expected = CONFIDENCE_LEVELS.find(c => c.level === conf)?.expectedRecall ?? 0.5;
                cardTags.forEach(tag => {
                    const entry = topicMap.get(tag) || {
                        total: 0,
                        recalled: 0,
                        expectedSum: 0,
                        highConfLapses: 0
                    };
                    entry.total++;
                    if (isRecalled) entry.recalled++;
                    entry.expectedSum += expected;
                    if (conf === 3 && ratingNum === 1) {
                        entry.highConfLapses++;
                    }
                    topicMap.set(tag, entry);
                });
            });
        });
    }

    const buckets: CalibrationBucket[] = CONFIDENCE_LEVELS.map(cfg => {
        const counts = bucketMap.get(cfg.level) || { total: 0, recalled: 0 };
        return {
            level: cfg.level,
            label: cfg.label,
            expectedRecall: cfg.expectedRecall,
            total: counts.total,
            recalled: counts.recalled,
            actualRecall: counts.total > 0 ? counts.recalled / counts.total : 0
        };
    });

    const overconfidenceIndex =
        highConfidenceTotal > 0 ? Math.round((highConfidenceLapses / highConfidenceTotal) * 100) : 0;

    const topOverconfidentTopics: OverconfidentTopic[] = [];
    topicMap.forEach((entry, tag) => {
        if (entry.total === 0) return;
        const expectedRecall = entry.expectedSum / entry.total;
        const actualRecall = entry.recalled / entry.total;
        const gap = expectedRecall - actualRecall;
        if (gap > 0) {
            topOverconfidentTopics.push({
                tag,
                total: entry.total,
                expectedRecall,
                actualRecall,
                gap,
                highConfLapses: entry.highConfLapses
            });
        }
    });

    topOverconfidentTopics.sort((a, b) => {
        if (Math.abs(b.gap - a.gap) > 0.001) return b.gap - a.gap;
        if (b.highConfLapses !== a.highConfLapses) return b.highConfLapses - a.highConfLapses;
        return b.total - a.total;
    });

    return {
        totalConfidenceReviews,
        buckets,
        highConfidenceTotal,
        highConfidenceLapses,
        overconfidenceIndex,
        topOverconfidentTopics: topOverconfidentTopics.slice(0, 3)
    };
}

export interface CalibrationChartProps {
    dataUtils: DataUtils;
}

export const CalibrationChart: FunctionalComponent<CalibrationChartProps> = ({ dataUtils }) => {
    const stats = useMemo(() => {
        const cards = dataUtils ? dataUtils.cards : [];
        const hydrate = dataUtils && typeof dataUtils.hydrateTags === 'function'
            ? (t?: string[]) => dataUtils.hydrateTags(t)
            : (t?: string[]) => (t && t.length > 0 ? t : []);
        return computeCalibrationStats(cards, hydrate);
    }, [dataUtils]);

    if (stats.totalConfidenceReviews < CALIBRATION_MIN_REVIEWS) {
        return (
            <div class="calibration-empty retention-empty" style={{ padding: '20px', textAlign: 'center' }}>
                <p style={{ margin: '0 0 6px 0', fontWeight: 600 }}>
                    Not enough pre-reveal confidence data yet ({stats.totalConfidenceReviews}/{CALIBRATION_MIN_REVIEWS} reviews)
                </p>
                <p style={{ margin: 0, fontSize: '12px', color: 'var(--md-text-low)' }}>
                    Rate your confidence (Low / Medium / High) before revealing answers during review to measure metacognitive calibration.
                </p>
            </div>
        );
    }

    const svgW = 540;
    const svgH = 210;
    const padL = 48;
    const padR = 24;
    const padT = 20;
    const padB = 42;
    const chartW = svgW - padL - padR;
    const chartH = svgH - padT - padB;

    const barWidth = 44;
    const xCenter = (idx: number) => padL + ((idx + 0.5) / stats.buckets.length) * chartW;
    const yScale = (r: number) => padT + (1 - Math.max(0, Math.min(1, r))) * chartH;

    const diagPoints = stats.buckets
        .map((b, idx) => `${xCenter(idx)},${yScale(b.expectedRecall)}`)
        .join(' ');

    return (
        <div class="calibration-container" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div class="calibration-summary-row" style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', alignItems: 'center' }}>
                <div class="calibration-kpi" style={{ padding: '10px 14px', borderRadius: '8px', background: 'var(--md-surface-variant)', minWidth: '170px' }}>
                    <div style={{ fontSize: '11px', color: 'var(--md-text-low)', textTransform: 'uppercase' }}>Overconfidence Index</div>
                    <div class="overconfidence-index-value" style={{ fontSize: '20px', fontWeight: 700, color: stats.overconfidenceIndex > 20 ? 'var(--md-danger)' : 'var(--md-text-high)' }}>
                        {stats.overconfidenceIndex}%
                    </div>
                    <div style={{ fontSize: '11px', color: 'var(--md-text-low)' }}>
                        {stats.highConfidenceLapses}/{stats.highConfidenceTotal} High-confidence lapses
                    </div>
                </div>
                <div class="calibration-kpi" style={{ padding: '10px 14px', borderRadius: '8px', background: 'var(--md-surface-variant)', minWidth: '150px' }}>
                    <div style={{ fontSize: '11px', color: 'var(--md-text-low)', textTransform: 'uppercase' }}>Calibrated Reviews</div>
                    <div style={{ fontSize: '20px', fontWeight: 700 }}>{stats.totalConfidenceReviews}</div>
                    <div style={{ fontSize: '11px', color: 'var(--md-text-low)' }}>With pre-reveal confidence</div>
                </div>
            </div>

            <svg class="calibration-svg" viewBox={`0 0 ${svgW} ${svgH}`} style={{ width: '100%', maxHeight: '220px' }}>
                {[0, 0.5, 1.0].map(r => {
                    const y = yScale(r);
                    return (
                        <g key={r}>
                            <line class="retention-grid-line" x1={padL} y1={y} x2={svgW - padR} y2={y} />
                            <text class="retention-axis-label" x={padL - 8} y={y + 4} text-anchor="end">
                                {Math.round(r * 100)}%
                            </text>
                        </g>
                    );
                })}

                {stats.buckets.map((b, idx) => {
                    const cx = xCenter(idx);
                    const yVal = yScale(b.actualRecall);
                    const barH = Math.max(0, yScale(0) - yVal);
                    const isOverconfident = b.total > 0 && b.actualRecall < b.expectedRecall - 0.1;
                    const barColor = isOverconfident ? '#f28b82' : '#81c995';
                    return (
                        <g key={b.level}>
                            <rect
                                class="calibration-bar"
                                x={cx - barWidth / 2}
                                y={yVal}
                                width={barWidth}
                                height={barH}
                                rx="4"
                                fill={barColor}
                                opacity="0.85"
                            >
                                <title>{`${b.label} Confidence: ${Math.round(b.actualRecall * 100)}% actual recall vs ${Math.round(b.expectedRecall * 100)}% expected (${b.recalled}/${b.total})`}</title>
                            </rect>
                            <text class="retention-axis-label" x={cx} y={Math.max(padT + 10, yVal - 6)} text-anchor="middle">
                                {b.total > 0 ? `${Math.round(b.actualRecall * 100)}%` : '—'}
                            </text>
                            <text class="retention-axis-label" x={cx} y={svgH - 20} text-anchor="middle">
                                {b.label} ({Math.round(b.expectedRecall * 100)}%)
                            </text>
                            <text class="retention-axis-label" x={cx} y={svgH - 6} text-anchor="middle" style={{ fontSize: '10px', opacity: 0.75 }}>
                                n={b.total}
                            </text>
                        </g>
                    );
                })}

                <polyline
                    points={diagPoints}
                    stroke="#a8c7fa"
                    stroke-dasharray="5,5"
                    stroke-width="2"
                    fill="none"
                />
            </svg>

            <div class="calibration-topics">
                <h4 style={{ margin: '0 0 8px 0', fontSize: '13px' }}>Top Overconfident Topics</h4>
                {stats.topOverconfidentTopics.length === 0 ? (
                    <p style={{ margin: 0, fontSize: '12px', color: 'var(--md-text-low)' }}>
                        No overconfident topics detected — your confidence aligns well with recall!
                    </p>
                ) : (
                    <ul class="calibration-topics-list" style={{ margin: 0, paddingLeft: '18px', fontSize: '12px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                        {stats.topOverconfidentTopics.map(t => (
                            <li key={t.tag}>
                                <strong>{t.tag}</strong>: {Math.round(t.actualRecall * 100)}% actual vs {Math.round(t.expectedRecall * 100)}% expected
                                {' '}(gap {Math.round(t.gap * 100)}%, {t.total} reviews)
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        </div>
    );
};
