/**
 * @file features/dashboard/summary/summaryGenerator.ts
 * @description Pure dynamic summary generator for Weekly and Monthly FSRS performance reports.
 * Calculates review counts, retrievability retention rates, topic mastery distributions,
 * daily review activity points, and actionable performance insights on-the-fly.
 *
 * Architecture Role: Summary Analytics and Reporting Engine.
 * Context: Shared UI Calculation Helper.
 * Key Exports:
 * - {@link TopicMastery}: Metrics interface for mastery under a specific topic tag.
 * - {@link SummaryInsight}: Structured recommendation or feedback item.
 * - {@link DailyActivityPoint}: Timestamped activity data point for charts.
 * - {@link SummaryReport}: Complete weekly/monthly digest data model.
 * - {@link generateSummaryReport}: Main calculation function generating digest reports.
 */

import { Card, State, TagEntry } from '../../../types/domain';
import { MASSED_PRACTICE_WINDOW_MS } from '@common/constants';
import { TagRegistry } from '../../common/tags/tagRegistry';

/**
 * Retention and volume metrics calculated for an individual problem topic tag.
 */
export interface TopicMastery {
    /** Problem tag or category name. */
    tag: string;
    /** Total reviews completed under this tag during the period. */
    totalReviews: number;
    /** Number of reviews graded Successful (Rating > 1). */
    successReviews: number;
    /** Percentage of reviews graded Successful (0-100%). */
    retentionRate: number;
}

/**
 * Actionable insight or recommendation derived from study trends.
 */
export interface SummaryInsight {
    /** Insight sentiment: positive reinforcement, warning alert, or neutral info. */
    type: 'positive' | 'warning' | 'info';
    /** Emoji or icon badge representing the insight category. */
    icon: string;
    /** Short summary headline. */
    title: string;
    /** Explanatory description detailing the metric and actionable advice. */
    description: string;
}

/**
 * Discrete daily review count data point used to plot digest activity charts.
 */
export interface DailyActivityPoint {
    /** Localized short date string (e.g. "Mar 12"). */
    dateStr: string;
    /** ISO date string in local timezone (`YYYY-MM-DD`). */
    fullDate: string;
    /** Number of reviews completed on this calendar day. */
    count: number;
}

/**
 * Summary metadata for a leech card (lapses >= 3) needing re-encoding/elaboration.
 */
export interface LeechCardSummary {
    /** Unique card ID. */
    id: string;
    /** Problem title. */
    problemTitle: string;
    /** Problem URL. */
    problemUrl: string;
    /** Number of lapses recorded on this card. */
    lapses: number;
    /** Hydrated topic tags associated with this card. */
    tags: string[];
    /** Most recent recorded lapse reason, if any. */
    latestLapseReason?: string;
}

/**
 * Complete consolidated summary report structure for weekly or monthly digest views.
 */
export interface SummaryReport {
    /** Timeframe duration: 'weekly' (7 days) or 'monthly' (30 days). */
    period: 'weekly' | 'monthly';
    /** Human-readable period header (e.g. "Weekly Digest"). */
    periodLabel: string;
    /** Localized start date text. */
    startDateStr: string;
    /** Localized end date text. */
    endDateStr: string;

    // Primary KPIs
    /** Total cards reviewed within current period window. */
    totalReviews: number;
    /** Total cards reviewed during the preceding comparison period window. */
    prevPeriodReviews: number;
    /** Percentage change in review volume compared to previous period (+/- %). */
    reviewsChangePct: number;

    /** Current period recall accuracy percentage (0-100%). */
    retentionRate: number;
    /** Preceding period recall accuracy percentage (0-100%). */
    prevRetentionRate: number;
    /** Difference between current and previous retention percentages. */
    retentionChangeDiff: number;

    /** Number of new cards introduced and reviewed for the first time during period. */
    newCardsLearned: number;
    /** Number of unique calendar days with review activity logged. */
    activeDays: number;
    /** Total calendar days in the period (7 or 30). */
    totalDaysInPeriod: number;
    /** Longest consecutive daily study streak achieved during this period. */
    longestStreakInPeriod: number;
    /** Number of cards classified as leeches (3+ lapses). */
    leechCount: number;
    /** Detailed list of leech cards (lapses >= 3) for guided remediation. */
    leechCards: LeechCardSummary[];
    /** Number of Review-state reviews occurring < MASSED_PRACTICE_WINDOW_MS apart on the same card. */
    massedPracticeSessions: number;
    /** Average memory stability in days across cards with stability > 0. */
    avgStability: number;

    // Detailed Breakdown
    /** Ordered daily activity metrics for column chart visualization. */
    dailyActivity: DailyActivityPoint[];
    /** Top 5 topic tags sorted by highest retention and review volume. */
    topTopics: TopicMastery[];
    /** Lowest 5 topic tags sorted by lowest retention rates. */
    weakestTopics: TopicMastery[];
    /** Dynamic rule-based insights and suggestions. */
    insights: SummaryInsight[];
}

/**
 * Formats a Date instance as YYYY-MM-DD string using local timezone.
 * @param d - Date object to format.
 * @returns Formatted ISO date string (`YYYY-MM-DD`).
 */
function toLocalDateString(d: Date): string {
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

/**
 * Generates an on-the-fly SummaryReport for either 'weekly' (last 7 days) or 'monthly' (last 30 days).
 * 
 * @param cards Collection of saved FSRS cards
 * @param fsrsActivity Daily activity counts recorded by extension
 * @param period 'weekly' | 'monthly'
 * @param nowMs Optional timestamp representing current time
 */
export function generateSummaryReport(
    cards: Card[],
    fsrsActivity: { [date: string]: number } = {},
    period: 'weekly' | 'monthly' = 'weekly',
    nowMs: number = Date.now(),
    tagRegistry?: TagEntry[]
): SummaryReport {
    const daysInPeriod = period === 'weekly' ? 7 : 30;
    const endDate = new Date(nowMs);
    
    const startDate = new Date(nowMs);
    startDate.setDate(startDate.getDate() - (daysInPeriod - 1));
    
    const prevStartDate = new Date(nowMs);
    prevStartDate.setDate(prevStartDate.getDate() - (daysInPeriod * 2 - 1));

    const startTimestamp = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate()).getTime();
    const endTimestamp = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate(), 23, 59, 59, 999).getTime();
    const prevStartTimestamp = new Date(prevStartDate.getFullYear(), prevStartDate.getMonth(), prevStartDate.getDate()).getTime();

    // 1. Gather all review logs within current & previous windows
    const stats = calculateReviewStats(cards, startTimestamp, endTimestamp, prevStartTimestamp, tagRegistry);

    // 2. Compute Retention Rates
    const retentionRate = calculatePercentage(stats.currentSuccessReviews, stats.currentTotalReviews);
    const prevRetentionRate = calculatePercentage(stats.prevSuccessReviews, stats.prevTotalReviews);
    const retentionChangeDiff = retentionRate - prevRetentionRate;

    // 3. Compute Review Velocity Change Percentage
    const reviewsChangePct = calculatePercentage(
        stats.currentTotalReviews - stats.prevTotalReviews, 
        stats.prevTotalReviews, 
        stats.currentTotalReviews > 0 ? 100 : 0
    );

    // 4 & 5. Compute Daily Activity breakdown and active days & Streaks
    const activityStats = calculateDailyActivity(fsrsActivity, daysInPeriod, nowMs);

    // 6. Topic Mastery Lists
    const mastery = calculateTopicMastery(stats.topicStats);

    // 7. Dynamic Actionable Insights
    const insights = generateInsights({
        retentionRate,
        reviewsChangePct,
        currentTotalReviews: stats.currentTotalReviews,
        prevTotalReviews: stats.prevTotalReviews,
        weakestTopics: mastery.weakestTopics,
        leechCount: stats.leechCount,
        massedPracticeSessions: stats.massedPracticeSessions,
        totalReviewStateReviews: stats.totalReviewStateReviews,
        activeDays: activityStats.activeDays,
        daysInPeriod,
        period
    });

    const avgStability = stats.stabilityCardCount > 0 ? parseFloat((stats.totalStability / stats.stabilityCardCount).toFixed(1)) : 0;

    const periodLabel = period === 'weekly' ? 'Weekly Digest' : 'Monthly Digest';
    const startDateStr = startDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
    const endDateStr = endDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

    return {
        period,
        periodLabel,
        startDateStr,
        endDateStr,
        totalReviews: stats.currentTotalReviews,
        prevPeriodReviews: stats.prevTotalReviews,
        reviewsChangePct,
        retentionRate,
        prevRetentionRate,
        retentionChangeDiff,
        newCardsLearned: stats.newCardsLearned,
        activeDays: activityStats.activeDays,
        totalDaysInPeriod: daysInPeriod,
        longestStreakInPeriod: activityStats.longestStreakInPeriod,
        leechCount: stats.leechCount,
        leechCards: stats.leechCards,
        massedPracticeSessions: stats.massedPracticeSessions,
        avgStability,
        dailyActivity: activityStats.dailyActivity,
        topTopics: mastery.topTopics,
        weakestTopics: mastery.weakestTopics,
        insights
    };
}

/**
 * Scans through a user's entire card collection to aggregate review activity, stability, 
 * and tag mastery for both the current and previous period.
 * 
 * @param cards Collection of all FSRS cards
 * @param startMs Start timestamp of the current period
 * @param endMs End timestamp of the current period
 * @param prevStartMs Start timestamp of the previous period (for comparison)
 * @returns Aggregated statistics for the period
 */
function calculateReviewStats(
    cards: Card[],
    startMs: number,
    endMs: number,
    prevStartMs: number,
    tagRegistry?: TagEntry[]
) {
    const stats = {
        currentTotalReviews: 0,
        currentSuccessReviews: 0,
        prevTotalReviews: 0,
        prevSuccessReviews: 0,
        newCardsLearned: 0,
        leechCount: 0,
        leechCards: [] as LeechCardSummary[],
        massedPracticeSessions: 0,
        totalReviewStateReviews: 0,
        totalStability: 0,
        stabilityCardCount: 0,
        topicStats: {} as Record<string, { total: number; success: number }>
    };

    cards.forEach(card => {
        const resolvedCardTags = (card.tags && Array.isArray(card.tags))
            ? ((tagRegistry && tagRegistry.length > 0) ? TagRegistry.hydrate(card.tags, tagRegistry) : card.tags)
            : [];

        const history = card.historyLog || [];
        if ((card.lapses || 0) >= 3) {
            stats.leechCount++;
            let latestLapseReason: string | undefined;
            for (let i = history.length - 1; i >= 0; i--) {
                const entry = history[i];
                if (typeof entry === 'object' && entry !== null && typeof entry.lapseReason === 'string' && entry.lapseReason.trim()) {
                    latestLapseReason = entry.lapseReason;
                    break;
                }
            }
            stats.leechCards.push({
                id: card.id,
                problemTitle: card.problemTitle,
                problemUrl: card.problemUrl,
                lapses: card.lapses || 0,
                tags: resolvedCardTags,
                latestLapseReason
            });
        }
        if (card.stability > 0) {
            stats.totalStability += card.stability;
            stats.stabilityCardCount++;
        }

        const reviewStateDatesInPeriod: number[] = [];

        history.forEach((logEntry) => {
            const dateMs = typeof logEntry === 'object' && logEntry !== null && 'date' in logEntry
                ? Number(logEntry.date) : typeof logEntry === 'number' ? logEntry : 0;

            if (!dateMs) return;

            const rating = typeof logEntry === 'object' && logEntry !== null && 'rating' in logEntry
                ? Number(logEntry.rating) : 3;

            const isSuccess = rating > 1;

            if (dateMs >= startMs && dateMs <= endMs) {
                stats.currentTotalReviews++;
                if (isSuccess) stats.currentSuccessReviews++;

                if (typeof logEntry === 'object' && logEntry !== null && logEntry.state === State.Review) {
                    stats.totalReviewStateReviews++;
                    reviewStateDatesInPeriod.push(dateMs);
                }

                // Track Topic Mastery
                if (resolvedCardTags.length > 0) {
                    resolvedCardTags.forEach(tag => {
                        if (!stats.topicStats[tag]) stats.topicStats[tag] = { total: 0, success: 0 };
                        stats.topicStats[tag].total++;
                        if (isSuccess) stats.topicStats[tag].success++;
                    });
                }
            } else if (dateMs >= prevStartMs && dateMs < startMs) {
                stats.prevTotalReviews++;
                if (isSuccess) stats.prevSuccessReviews++;
            }
        });

        if (reviewStateDatesInPeriod.length > 1) {
            reviewStateDatesInPeriod.sort((a, b) => a - b);
            for (let i = 1; i < reviewStateDatesInPeriod.length; i++) {
                if (reviewStateDatesInPeriod[i] - reviewStateDatesInPeriod[i - 1] < MASSED_PRACTICE_WINDOW_MS) {
                    stats.massedPracticeSessions++;
                }
            }
        }

        // Determine if card was created/learned in this period
        const firstReviewMs = history.length > 0
            ? (typeof history[0] === 'object' && history[0] !== null && 'date' in history[0] ? Number(history[0].date) : Number(history[0]))
            : 0;

        if (firstReviewMs >= startMs && firstReviewMs <= endMs) {
            stats.newCardsLearned++;
        }
    });

    stats.leechCards.sort((a, b) => b.lapses - a.lapses);

    return stats;
}

/**
 * Helper to safely calculate a percentage without dividing by zero.
 * 
 * @param part The numerator
 * @param total The denominator
 * @param defaultVal Default value if denominator is 0 (defaults to 100)
 */
function calculatePercentage(part: number, total: number, defaultVal: number = 100): number {
    return total > 0 ? Math.round((part / total) * 100) : defaultVal;
}

/**
 * Computes daily review activity points and tracks consecutive active days (streaks) 
 * over the specified period.
 * 
 * @param fsrsActivity Map of date strings (YYYY-MM-DD) to review counts
 * @param daysInPeriod The number of days in the current period (e.g. 7 or 30)
 * @param nowMs The timestamp of the current day
 */
function calculateDailyActivity(fsrsActivity: { [date: string]: number }, daysInPeriod: number, nowMs: number) {
    const dailyActivity: DailyActivityPoint[] = [];
    let activeDays = 0;
    let currentStreakInPeriod = 0;
    let longestStreakInPeriod = 0;

    for (let i = daysInPeriod - 1; i >= 0; i--) {
        const d = new Date(nowMs);
        d.setDate(d.getDate() - i);
        
        const dateStr = toLocalDateString(d);
        const count = fsrsActivity[dateStr] || 0;

        if (count > 0) {
            activeDays++;
            currentStreakInPeriod++;
            if (currentStreakInPeriod > longestStreakInPeriod) longestStreakInPeriod = currentStreakInPeriod;
        } else {
            currentStreakInPeriod = 0;
        }

        const shortDateStr = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
        dailyActivity.push({
            dateStr: shortDateStr,
            fullDate: dateStr,
            count
        });
    }

    return { dailyActivity, activeDays, longestStreakInPeriod };
}

/**
 * Sorts and filters the user's tags to identify their strongest and weakest topics
 * based on retention rates and review volume.
 * 
 * @param topicStats Dictionary of tag names to review success metrics
 * @returns The top 5 and weakest 5 topics
 */
function calculateTopicMastery(topicStats: Record<string, { total: number; success: number }>) {
    const allTopics: TopicMastery[] = Object.keys(topicStats).map(tag => {
        const t = topicStats[tag];
        return {
            tag,
            totalReviews: t.total,
            successReviews: t.success,
            retentionRate: calculatePercentage(t.success, t.total)
        };
    });

    // Sort top topics by highest retention and count
    const topTopics = [...allTopics]
        .sort((a, b) => b.retentionRate - a.retentionRate || b.totalReviews - a.totalReviews)
        .slice(0, 5);

    // Sort weakest topics by lowest retention rate (min 1 review)
    const weakestTopics = [...allTopics]
        .filter(t => t.totalReviews >= 1)
        .sort((a, b) => a.retentionRate - b.retentionRate || b.totalReviews - a.totalReviews)
        .slice(0, 5);

    return { topTopics, weakestTopics };
}

/**
 * Parameters used by {@link generateInsights} to synthesize rule-based advice.
 */
interface InsightsConfig {
    /** Period retention percentage. */
    retentionRate: number;
    /** Velocity change percentage vs prior period. */
    reviewsChangePct: number;
    /** Total reviews in current period. */
    currentTotalReviews: number;
    /** Total reviews in prior period. */
    prevTotalReviews: number;
    /** Identified weakest topic tags. */
    weakestTopics: TopicMastery[];
    /** Count of lapsed leech cards. */
    leechCount: number;
    /** Number of Review-state reviews occurring < MASSED_PRACTICE_WINDOW_MS apart. */
    massedPracticeSessions: number;
    /** Total Review-state reviews in current period. */
    totalReviewStateReviews: number;
    /** Active days in current period. */
    activeDays: number;
    /** Total days in period (7 or 30). */
    daysInPeriod: number;
    /** Period name string ('weekly' or 'monthly'). */
    period: string;
}

/**
 * Generates dynamic, actionable insights based on the user's recent performance metrics.
 * Provides encouragement for positive trends and warnings/tips for negative trends.
 * 
 * @param config Contextual metrics for the current and previous periods
 * @returns An array of generated insights
 */
function generateInsights(config: InsightsConfig): SummaryInsight[] {
    const {
        retentionRate,
        reviewsChangePct,
        currentTotalReviews,
        prevTotalReviews,
        weakestTopics,
        leechCount,
        massedPracticeSessions,
        totalReviewStateReviews,
        activeDays,
        daysInPeriod,
        period
    } = config;
    const insights: SummaryInsight[] = [];

    // Retention Insight
    if (retentionRate >= 85) {
        insights.push({
            type: 'positive',
            icon: '🎯',
            title: 'High Retention Mastery',
            description: `Outstanding work! You achieved a ${retentionRate}% recall rate during this ${period} period.`
        });
    } else if (retentionRate < 70 && currentTotalReviews > 0) {
        insights.push({
            type: 'warning',
            icon: '⚡',
            title: 'Retention Warning',
            description: `Recall rate dropped to ${retentionRate}%. Consider shortening your review intervals or checking difficult cards.`
        });
    }

    // Velocity / Review Volume Insight
    if (reviewsChangePct > 20 && prevTotalReviews > 0) {
        insights.push({
            type: 'positive',
            icon: '📈',
            title: 'Study Momentum Boost',
            description: `Review activity jumped by +${reviewsChangePct}% compared to the previous ${period} period!`
        });
    } else if (currentTotalReviews === 0) {
        insights.push({
            type: 'info',
            icon: '🔔',
            title: 'Quiet Study Period',
            description: `No review logs were recorded for this ${period} timeframe. Keep up daily practice!`
        });
    }

    // Weak Topic Insight
    if (weakestTopics.length > 0 && weakestTopics[0].retentionRate < 75) {
        insights.push({
            type: 'warning',
            icon: '🔍',
            title: `Focus Needed: ${weakestTopics[0].tag}`,
            description: `The tag "${weakestTopics[0].tag}" has a ${weakestTopics[0].retentionRate}% retention rate across ${weakestTopics[0].totalReviews} reviews. Focus on this tag in your next session.`
        });
    }

    // Leech Alert Insight
    if (leechCount > 0) {
        insights.push({
            type: 'warning',
            icon: '⚠️',
            title: `${leechCount} Leech Pattern${leechCount > 1 ? 's' : ''} Detected`,
            description: `${leechCount} pattern(s) have lapsed 3+ times. Try re-reading the solution approach and breaking down key sub-problems.`
        });
    }

    // Massed Practice / Spacing Insight (TASK-012)
    if (totalReviewStateReviews > 0 && (massedPracticeSessions / totalReviewStateReviews) > 0.25) {
        const massedPct = Math.round((massedPracticeSessions / totalReviewStateReviews) * 100);
        insights.push({
            type: 'warning',
            icon: '⏱️',
            title: 'Massed Practice Detected',
            description: `${massedPct}% of your Review-state reviews (${massedPracticeSessions}/${totalReviewStateReviews}) occurred less than 4 hours apart on the same card. Space out re-reviews to build durable long-term recall.`
        });
    }

    // Consistency / Active Days Insight
    const activePct = Math.round((activeDays / daysInPeriod) * 100);
    if (activePct >= 70) {
        insights.push({
            type: 'positive',
            icon: '🔥',
            title: 'Consistency Star',
            description: `You logged study activity on ${activeDays} out of ${daysInPeriod} days (${activePct}% consistency)!`
        });
    }

    return insights;
}
