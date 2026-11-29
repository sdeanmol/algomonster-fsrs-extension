/**
 * @file features/dashboard/analytics/memory/predictionComparison.tsx
 * @description Renders an SVG comparison chart plotting theoretical FSRS predicted memory retention
 * against actual empirical recall performance across standardized time intervals (0-30 days).
 * @context Popup / Analytics SPA Dashboard
 */

import { h, Fragment, FunctionalComponent, render } from 'preact';
import { useMemo } from 'preact/hooks';
import { UIUtils } from '../../../common/utils/uiUtils';
import { DataUtils } from '../utils/dataUtils';
import { resolveContainer } from '../utils/resolveContainer';
import AbstractScheduler from '../../../tracker/scheduler/scheduler';
import {
    DEFAULT_FSRS_DECAY,
    DEFAULT_FSRS_FACTOR,
    MS_PER_DAY,
    RETENTION_TIME_POINTS
} from '../../../common/constants';
import { Card, ReviewLog } from '../../../../types/domain';

/**
 * Geometric and retrievability point data for comparison curves.
 */
export interface ComparisonPoint {
    /** Elapsed time offset in days */
    t: number;
    /** Retrievability value (probability between 0.0 and 1.0) */
    R: number;
    /** Scaled X coordinate in the SVG coordinate space */
    x: number;
    /** Scaled Y coordinate in the SVG coordinate space */
    y: number;
    /** Number of empirical review samples in this bucket (if empirical) */
    sampleSize?: number;
    /** Number of passed reviews (Rating > 1) in this bucket */
    passed?: number;
}

/**
 * Aggregated empirical recall bucket for a target elapsed-day point.
 */
export interface EmpiricalRecallBucket {
    /** Target elapsed-day bucket from RETENTION_TIME_POINTS */
    t: number;
    /** Count of successful recalls (Rating > 1) */
    passed: number;
    /** Total reviews in this elapsed-day bucket */
    total: number;
    /** Empirical recall rate (passed / total), or null when total === 0 */
    R: number | null;
}

/**
 * Bins consecutive review outcomes from card.historyLog by elapsed days since previous review
 * around RETENTION_TIME_POINTS, returning empirical recall rates (Rating > 1) per bucket.
 */
export function computeEmpiricalRecallBuckets(
    cards: Card[],
    timePoints: number[] = RETENTION_TIME_POINTS
): EmpiricalRecallBucket[] {
    const counts = new Map<number, { passed: number; total: number }>();
    timePoints.forEach(t => counts.set(t, { passed: 0, total: 0 }));

    if (!Array.isArray(cards) || timePoints.length === 0) {
        return timePoints.map(t => ({ t, passed: 0, total: 0, R: null }));
    }

    cards.forEach(card => {
        if (!card.historyLog || card.historyLog.length < 2) return;

        const validLogs = card.historyLog
            .filter((log): log is ReviewLog =>
                typeof log === 'object' &&
                log !== null &&
                typeof log.date === 'number' &&
                log.date > 0 &&
                Number(log.rating) > 0
            )
            .slice()
            .sort((a, b) => a.date - b.date);

        for (let i = 1; i < validLogs.length; i++) {
            const elapsedDays = Math.max(0, (validLogs[i].date - validLogs[i - 1].date) / MS_PER_DAY);
            let nearestT = timePoints[0];
            let bestDist = Math.abs(elapsedDays - nearestT);
            for (let j = 1; j < timePoints.length; j++) {
                const dist = Math.abs(elapsedDays - timePoints[j]);
                if (dist < bestDist) {
                    bestDist = dist;
                    nearestT = timePoints[j];
                }
            }
            const bucket = counts.get(nearestT);
            if (bucket) {
                bucket.total++;
                if (Number(validLogs[i].rating) > 1) {
                    bucket.passed++;
                }
            }
        }
    });

    return timePoints.map(t => {
        const bucket = counts.get(t) || { passed: 0, total: 0 };
        return {
            t,
            passed: bucket.passed,
            total: bucket.total,
            R: bucket.total > 0 ? bucket.passed / bucket.total : null
        };
    });
}

export interface PredictionComparisonLegendProps {
    gapText: string;
    diff: number;
    sampleCount?: number;
    activeBuckets?: number;
    totalBuckets?: number;
}

export const PredictionComparisonLegend: FunctionalComponent<PredictionComparisonLegendProps> = ({
    gapText,
    diff,
    sampleCount,
    activeBuckets,
    totalBuckets
}) => {
    return (
        <Fragment>
            <div class="prediction-legend">
                <div class="retention-legend-item">
                    <span class="retention-legend-dot" style={{ background: 'transparent', border: '2px dashed #a8c7fa' }} />
                    Predicted Retention
                </div>
                <div class="retention-legend-item">
                    <span class="retention-legend-dot" style={{ background: '#f28b82' }} />
                    Actual Recall
                    {typeof sampleCount === 'number' && (
                        <span class="prediction-sample-info" style={{ marginLeft: '6px', fontSize: '11px', color: 'var(--md-text-low)' }}>
                            ({sampleCount} reviews{typeof activeBuckets === 'number' && typeof totalBuckets === 'number' ? `, ${activeBuckets}/${totalBuckets} buckets` : ''})
                        </span>
                    )}
                </div>
            </div>
            <div class={`prediction-warning ${diff > 0.05 ? 'warning-active' : ''}`}>
                {gapText}
            </div>
        </Fragment>
    );
};

export interface PredictionComparisonChartProps {
    dataUtils: DataUtils;
}

export const PredictionComparisonChart: FunctionalComponent<PredictionComparisonChartProps> = ({ dataUtils }) => {
    const timePoints = RETENTION_TIME_POINTS;
    const svgW = 900, svgH = 200;
    const padL = 50, padR = 20, padT = 20, padB = 40;
    const chartW = svgW - padL - padR;
    const chartH = svgH - padT - padB;

    const xScale = (t: number) => padL + (t / 30) * chartW;
    const yScale = (r: number) => padT + (1 - r) * chartH;

    const data = useMemo(() => {
        const stats = dataUtils ? dataUtils.getSummaryStats() : null;
        const avgStability = (stats && stats.avgStability > 0) ? stats.avgStability : 10;
        const decay = DEFAULT_FSRS_DECAY;
        const factor = DEFAULT_FSRS_FACTOR;

        const sched = dataUtils ? (dataUtils.scheduler as (AbstractScheduler & { getProjectedRetrievability?: (stability: number, days: number) => number }) | null) : null;

        const predPoints: ComparisonPoint[] = timePoints.map(t => {
            let R = 0;
            if (sched && typeof sched.getProjectedRetrievability === 'function') {
                R = sched.getProjectedRetrievability(avgStability, t);
            } else {
                R = Math.pow(1 + (factor * t) / avgStability, decay);
            }
            return { t, R, x: xScale(t), y: yScale(R) };
        });

        const buckets = computeEmpiricalRecallBuckets(dataUtils ? dataUtils.cards : [], timePoints);
        const actPoints: ComparisonPoint[] = buckets
            .filter((b): b is EmpiricalRecallBucket & { R: number } => b.R !== null)
            .map(b => ({
                t: b.t,
                R: b.R,
                x: xScale(b.t),
                y: yScale(b.R),
                sampleSize: b.total,
                passed: b.passed
            }));

        const totalEmpiricalReviews = buckets.reduce((sum, b) => sum + b.total, 0);

        let diff = 0;
        if (actPoints.length > 0 && totalEmpiricalReviews > 0) {
            const predByT = new Map(predPoints.map(p => [p.t, p.R]));
            let weightedDiffSum = 0;
            actPoints.forEach(p => {
                const predR = predByT.get(p.t) ?? 0;
                weightedDiffSum += (predR - p.R) * (p.sampleSize || 1);
            });
            diff = weightedDiffSum / totalEmpiricalReviews;
        }

        const gapText = diff > 0.05
            ? `Actual recall is ${Math.round(diff * 100)}% below expected. Consider reviewing more consistently.`
            : `Actual recall is tracking closely to predictions!`;

        return {
            predPoints,
            actPoints,
            diff,
            gapText,
            totalEmpiricalReviews,
            activeBuckets: actPoints.length,
            totalBuckets: timePoints.length
        };
    }, [dataUtils]);

    return (
        <Fragment>
            <svg class="prediction-svg multi-line" viewBox={`0 0 ${svgW} ${svgH}`} preserveAspectRatio="none" style={{ width: '100%', height: '100%', minHeight: '250px' }}>
                {[0, 0.5, 1.0].map(r => {
                    const y = yScale(r);
                    return (
                        <g key={r}>
                            <line class="retention-grid-line" x1={padL} y1={y} x2={svgW - padR} y2={y} />
                            <text class="retention-axis-label" x={padL - 10} y={y + 4} text-anchor="end">{Math.round(r * 100)}%</text>
                        </g>
                    );
                })}
                {timePoints.map(t => {
                    const x = xScale(t);
                    return (
                        <text key={t} class="retention-axis-label" x={x} y={svgH - 10} text-anchor="middle">{t}d</text>
                    );
                })}
                <polyline points={data.predPoints.map(p => `${p.x},${p.y}`).join(' ')} stroke="#a8c7fa" stroke-dasharray="5,5" fill="none" stroke-width="2" />
                {data.actPoints.length >= 2 && (
                    <polyline points={data.actPoints.map(p => `${p.x},${p.y}`).join(' ')} stroke="#f28b82" fill="none" stroke-width="2" />
                )}
                {data.actPoints.map(p => (
                    <circle
                        key={p.t}
                        class="prediction-empirical-point"
                        cx={p.x}
                        cy={p.y}
                        r="4"
                        fill="#f28b82"
                        data-day={p.t}
                        data-sample-size={p.sampleSize}
                    >
                        <title>{`${p.t}d: ${Math.round(p.R * 100)}% recall (${p.passed}/${p.sampleSize} reviews)`}</title>
                    </circle>
                ))}
            </svg>
            <PredictionComparisonLegend
                gapText={data.gapText}
                diff={data.diff}
                sampleCount={data.totalEmpiricalReviews}
                activeBuckets={data.activeBuckets}
                totalBuckets={data.totalBuckets}
            />
        </Fragment>
    );
};

/**
 * Visualizes model calibration by comparing expected memory retention (dashed line)
 * against measured or estimated actual recall (solid line), highlighting algorithm divergence.
 */
export class PredictionComparison {
    /** Data utility instance providing summary statistics and scheduler methods */
    dataUtils: DataUtils;

    /**
     * Initializes the PredictionComparison component.
     * @param dataUtils - Card statistics helper instance.
     */
    constructor(dataUtils: DataUtils) {
        try {
            this.dataUtils = dataUtils;
        } catch (err) {
            UIUtils.catchError('PredictionComparison', 'Error initializing PredictionComparison constructor', err);
            this.dataUtils = dataUtils;
        }
    }

    /**
     * Main entry point to render the prediction vs actual comparison chart into the container.
     * Computes projection points, builds SVG polylines, and injects legend and gap warning.
     * @param containerId - DOM ID of the container element hosting the comparison.
     * @returns void
     */
    render(containerId: string): void {
        try {
            const container = resolveContainer(containerId);
            if (!container) return;

            render(<PredictionComparisonChart dataUtils={this.dataUtils} />, container);
        } catch (err) {
            UIUtils.catchError('PredictionComparison', 'Error rendering PredictionComparison', err, { containerId });
        }
    }
}

