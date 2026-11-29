/**
 * @file features/dashboard/analytics/insights/insights.tsx
 * @description Main controller for the Behavioral Insights tab in the Analytics Dashboard.
 * Embeds time-of-day study analytics and presents actionable recommendation banners
 * advising optimal review scheduling based on retention patterns.
 *
 * Architecture Role: Analytics Tab Sub-View Controller (Behavioral Insights).
 * Context: Extension Standalone Tab (`features/dashboard/analytics/analytics.html`).
 * Key Exports:
 * - {@link InsightsTab}: View controller class rendering study habits and recommendation banners.
 */

import { h, Fragment, FunctionalComponent, render as preactRender } from 'preact';
import { UIUtils } from '../../../common/utils/uiUtils';
import { Card } from '../../../../types/domain';
import { ReviewTimeAnalytics, ReviewTimeAnalyticsView } from './reviewTimeAnalytics';
import { DataUtils, PracticePatternInsights } from '../utils/dataUtils';
import { resolveContainer } from '../utils/resolveContainer';

export interface InsightsNextActionBannerProps {
    type: 'empty' | 'optimize' | 'collect';
    bucketName?: string;
}

export const InsightsNextActionBanner: FunctionalComponent<InsightsNextActionBannerProps> = ({ type, bucketName }) => {
    if (type === 'empty') {
        return (
            <div class="actionable-insight-banner warning" style={{ marginBottom: 0 }}>
                <svg class="svg-icon" viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <circle cx="12" cy="12" r="10" />
                    <polyline points="12 6 12 12 16 14" />
                </svg>
                <div class="insight-content">
                    <h3>Next Action: Keep Reviewing</h3>
                    <p>Not enough timestamp data available yet. Your next action is to <strong>do more reviews</strong> so we can figure out your best study time.</p>
                </div>
            </div>
        );
    }

    if (type === 'optimize') {
        return (
            <div class="actionable-insight-banner success" style={{ marginBottom: 0 }}>
                <svg class="svg-icon" viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <circle cx="12" cy="12" r="10" />
                    <line x1="12" y1="8" x2="12" y2="12" />
                    <line x1="12" y1="16" x2="12.01" y2="16" />
                </svg>
                <div class="insight-content">
                    <h3>Next Action: Optimize Your Schedule</h3>
                    <p>Based on your FSRS review logs, you retain information best in the <strong>{bucketName}</strong>. Your next action is to <strong>schedule your heaviest study sessions during this time</strong> to maximize your memory consolidation.</p>
                </div>
            </div>
        );
    }

    return (
        <div class="actionable-insight-banner success" style={{ marginBottom: 0 }}>
            <svg class="svg-icon" viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
                <polyline points="22 4 12 14.01 9 11.01" />
            </svg>
            <div class="insight-content">
                <h3>Next Action: Collect More Data</h3>
                <p>We're starting to track your habits in the FSRS logs. Keep reviewing at different times of the day to discover when your memory is sharpest!</p>
            </div>
        </div>
    );
};

export function formatSpacingGap(hours: number): string {
    if (!hours || hours <= 0) return '0h';
    if (hours >= 24) {
        return `${(hours / 24).toFixed(1)}d`;
    }
    return `${hours.toFixed(1)}h`;
}

export interface PracticePatternPanelProps {
    insights: PracticePatternInsights;
}

export const PracticePatternPanel: FunctionalComponent<PracticePatternPanelProps> = ({ insights }) => {
    const interleavingLabel =
        insights.interleavingStatus === 'high'
            ? 'High Interleaving'
            : insights.interleavingStatus === 'moderate'
                ? 'Moderate Mix'
                : insights.interleavingStatus === 'low'
                    ? 'Blocked Practice'
                    : 'Need More Data';

    const interleavingBadgeStyle =
        insights.interleavingStatus === 'high'
            ? { background: 'rgba(129, 201, 149, 0.2)', color: 'var(--md-success)' }
            : insights.interleavingStatus === 'low'
                ? { background: 'rgba(242, 139, 130, 0.2)', color: 'var(--md-danger)' }
                : { background: 'var(--md-surface-variant)', color: 'var(--md-text-low)' };

    const spacingLabel =
        insights.spacingStatus === 'healthy'
            ? 'Healthy Spacing'
            : insights.spacingStatus === 'massed'
                ? 'Massed Practice Risk'
                : 'Need More Data';

    const spacingBadgeStyle =
        insights.spacingStatus === 'healthy'
            ? { background: 'rgba(129, 201, 149, 0.2)', color: 'var(--md-success)' }
            : insights.spacingStatus === 'massed'
                ? { background: 'rgba(242, 139, 130, 0.2)', color: 'var(--md-danger)' }
                : { background: 'var(--md-surface-variant)', color: 'var(--md-text-low)' };

    let patternBanner: h.JSX.Element | null = null;
    if (insights.interleavingStatus === 'low') {
        patternBanner = (
            <div class="actionable-insight-banner warning" style={{ marginTop: '12px', marginBottom: 0 }}>
                <div class="insight-content">
                    <h3>Practice Pattern Tip: Mix Up Your Topics</h3>
                    <p>
                        Only <strong>{insights.interleavingIndex}%</strong> of consecutive reviews switch topics. Try reviewing in <strong>All Topics (Interleaved)</strong> mode to sharpen pattern discrimination.
                    </p>
                </div>
            </div>
        );
    } else if (insights.spacingStatus === 'massed') {
        patternBanner = (
            <div class="actionable-insight-banner warning" style={{ marginTop: '12px', marginBottom: 0 }}>
                <div class="insight-content">
                    <h3>Practice Pattern Tip: Space Out Repeat Reviews</h3>
                    <p>
                        Your median repeat-review gap is <strong>{formatSpacingGap(insights.medianSpacingHours)}</strong>. Waiting at least 4+ hours between reviews builds stronger long-term retention than cramming.
                    </p>
                </div>
            </div>
        );
    } else if (insights.interleavingStatus === 'high' && insights.spacingStatus === 'healthy') {
        patternBanner = (
            <div class="actionable-insight-banner success" style={{ marginTop: '12px', marginBottom: 0 }}>
                <div class="insight-content">
                    <h3>Strong Learning Habits</h3>
                    <p>
                        You switch topics on <strong>{insights.interleavingIndex}%</strong> of reviews with a healthy <strong>{formatSpacingGap(insights.medianSpacingHours)}</strong> median spacing gap.
                    </p>
                </div>
            </div>
        );
    }

    return (
        <div class="insights-panel ana-panel-wide practice-patterns-panel">
            <div class="ana-panel-header">
                <span class="ana-panel-title">
                    Interleaving &amp; Spacing Health
                    <span class="help-icon" data-tooltip="Measures how often you mix different topics between consecutive reviews (Interleaving Index) and how well you space out repeated reviews.">?</span>
                </span>
                <span class="ana-panel-hint">How do you study?</span>
            </div>
            <div class="practice-patterns-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px' }}>
                <div class="practice-metric-card" style={{ padding: '14px', borderRadius: '8px', background: 'var(--md-surface-variant)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                        <span style={{ fontSize: '12px', color: 'var(--md-text-low)', textTransform: 'uppercase' }}>Interleaving Index</span>
                        <span class="tag-badge" style={{ ...interleavingBadgeStyle, fontSize: '11px', padding: '2px 8px' }}>{interleavingLabel}</span>
                    </div>
                    <div class="interleaving-index-value" style={{ fontSize: '24px', fontWeight: 700 }}>{insights.interleavingIndex}%</div>
                    <div style={{ fontSize: '12px', color: 'var(--md-text-low)', marginTop: '4px' }}>
                        Topic switches across {insights.transitionCount} review transitions
                    </div>
                </div>

                <div class="practice-metric-card" style={{ padding: '14px', borderRadius: '8px', background: 'var(--md-surface-variant)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                        <span style={{ fontSize: '12px', color: 'var(--md-text-low)', textTransform: 'uppercase' }}>Spacing Gap</span>
                        <span class="tag-badge" style={{ ...spacingBadgeStyle, fontSize: '11px', padding: '2px 8px' }}>{spacingLabel}</span>
                    </div>
                    <div class="spacing-median-value" style={{ fontSize: '24px', fontWeight: 700 }}>
                        {formatSpacingGap(insights.medianSpacingHours)} <span style={{ fontSize: '13px', fontWeight: 400, color: 'var(--md-text-low)' }}>median</span>
                    </div>
                    <div style={{ fontSize: '12px', color: 'var(--md-text-low)', marginTop: '4px' }}>
                        Avg {formatSpacingGap(insights.avgSpacingHours)} across {insights.spacingSampleCount} repeat intervals
                    </div>
                </div>
            </div>
            {patternBanner}
        </div>
    );
};

export interface InsightsTabProps {
    cards?: Card[];
    dataUtils?: DataUtils;
}

export const InsightsTabComponent: FunctionalComponent<InsightsTabProps> = ({ cards, dataUtils: propDataUtils }) => {
    const dataUtils = propDataUtils || new DataUtils(cards || [], {}, null);
    const timeInsights = dataUtils.getReviewTimeInsights();
    const patternInsights = typeof dataUtils.getPracticePatternInsights === 'function'
        ? dataUtils.getPracticePatternInsights()
        : null;
    const { hasTimeData, data } = timeInsights;

    let bannerType: 'empty' | 'optimize' | 'collect' = 'empty';
    let bestBucketName: string | undefined = undefined;

    if (hasTimeData && data && !data.every(d => d.reviews === 0)) {
        const validData = data.filter(d => d.reviews > 5);
        const best = validData.length > 0 
            ? validData.reduce((prev, current) => (prev.retention > current.retention) ? prev : current)
            : null;

        if (best) {
            bannerType = 'optimize';
            bestBucketName = best.bucket;
        } else {
            bannerType = 'collect';
        }
    }

    return (
        <div class="insights-grid">
            <div id="insights-next-action-container">
                <InsightsNextActionBanner type={bannerType} bucketName={bestBucketName} />
            </div>
            <div class="insights-panel ana-panel-wide">
                <div class="ana-panel-header">
                    <span class="ana-panel-title">
                        Review Time Analytics
                        <span class="help-icon" data-tooltip="Analyzes your retention rates based on the time of day you do your reviews to find your most effective study time.">?</span>
                    </span>
                    <span class="ana-panel-hint">When do you study best?</span>
                </div>
                <div id="review-time-analytics-container">
                    <ReviewTimeAnalyticsView timeInsights={timeInsights} />
                </div>
            </div>
            {patternInsights && <PracticePatternPanel insights={patternInsights} />}
        </div>
    );
};

export const InsightsTabContent: FunctionalComponent = () => {
    return (
        <div class="insights-grid">
            <div id="insights-next-action-container" />
            <div class="insights-panel ana-panel-wide">
                <div class="ana-panel-header">
                    <span class="ana-panel-title">
                        Review Time Analytics
                        <span class="help-icon" data-tooltip="Analyzes your retention rates based on the time of day you do your reviews to find your most effective study time.">?</span>
                    </span>
                    <span class="ana-panel-hint">When do you study best?</span>
                </div>
                <div id="review-time-analytics-container" />
            </div>
        </div>
    );
};

/**
 * Controller for the Insights tab, rendering behavioral study metrics and next actions.
 */
export class InsightsTabClass {
    props?: InsightsTabProps;
    /** Shared statistical calculation engine. */
    dataUtils: DataUtils;
    /** Sub-component rendering time-of-day charts and duration statistics. */
    reviewTimeAnalytics: ReviewTimeAnalytics;
    /** Tracks whether static DOM container scaffolding has already been injected. */
    rendered: boolean;

    /**
     * Initializes the Insights tab with a DataUtils reference.
     * @param dataUtils - Statistical engine instance.
     */
    constructor(dataUtils: DataUtils) {
        try {
            this.dataUtils = dataUtils;
            this.reviewTimeAnalytics = new ReviewTimeAnalytics(this.dataUtils);
            this.rendered = false;
        } catch (err) {
            UIUtils.catchError('InsightsTab', 'Error initializing InsightsTab constructor', err);
            this.dataUtils = dataUtils;
            this.reviewTimeAnalytics = new ReviewTimeAnalytics(dataUtils);
            this.rendered = false;
        }
    }

    /**
     * Renders container structure and initiates child component rendering.
     * @param containerId - ID of parent DOM element.
     */
    render(containerId: string): void {
        try {
            const container = resolveContainer(containerId);
            if (!container) return;

            preactRender(<InsightsTabComponent dataUtils={this.dataUtils} />, container);
            this.rendered = true;

            this.reviewTimeAnalytics.render('review-time-analytics-container');
            this.renderNextAction('insights-next-action-container');
        } catch (err) {
            UIUtils.catchError('InsightsTab', 'Error rendering InsightsTab', err, { containerId });
        }
    }

    /**
     * Evaluates study time buckets and renders an actionable recommendation banner.
     * @param containerId - ID of the container element for the banner.
     */
    renderNextAction(containerId: string): void {
        try {
            const container = resolveContainer(containerId);
            if (!container) return;

            const timeInsights = this.dataUtils ? this.dataUtils.getReviewTimeInsights() : { hasTimeData: false, data: [] };
            const { hasTimeData, data } = timeInsights;

            if (!hasTimeData || !data || data.every(d => d.reviews === 0)) {
                preactRender(
                    <InsightsNextActionBanner type="empty" />,
                    container
                );
                return;
            }

            // Find the time bucket with the highest retention (minimum 5 reviews)
            const validData = data.filter(d => d.reviews > 5);
            const best = validData.length > 0 
                ? validData.reduce((prev, current) => (prev.retention > current.retention) ? prev : current)
                : null;

            if (best) {
                preactRender(
                    <InsightsNextActionBanner type="optimize" bucketName={best.bucket} />,
                    container
                );
            } else {
                preactRender(
                    <InsightsNextActionBanner type="collect" />,
                    container
                );
            }
        } catch (err) {
            UIUtils.catchError('InsightsTab', 'Error rendering insights next action', err, { containerId });
        }
    }
}

export type InsightsTab = InsightsTabClass;

export const InsightsTab: FunctionalComponent<InsightsTabProps> & {
    new (dataUtils: DataUtils): InsightsTabClass;
} = function(this: any, propsOrDataUtils: any) {
    if (new.target) {
        return new InsightsTabClass(propsOrDataUtils);
    }
    return <InsightsTabComponent {...propsOrDataUtils} />;
} as any;
