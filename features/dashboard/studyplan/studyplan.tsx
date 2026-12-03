/**
 * @file features/dashboard/studyplan/studyplan.tsx
 * @description Exam Countdown Mode and study planner controller and Preact components.
 * Redistributes all FSRS cards evenly across remaining calendar days until the target exam date,
 * prioritizing overdue and low-stability cards. Preserves original computed due dates as a backup
 * so spaced repetition schedules can be restored when exam mode is deactivated.
 * Migrated to Preact with TypeScript for modular setup and countdown panels.
 *
 * Architecture Role: Exam Study Plan Standalone Page Controller and Preact Root Component.
 * Context: Extension Standalone Tab (`features/dashboard/studyplan/studyplan.html`).
 * Key Exports:
 * - `StudyPlanSettings`: Configuration schema for active exam countdown deadlines.
 * - `StudyPlanSetupPanel`: Preact component for date selection and preview.
 * - `StudyPlanCountdownRing`: Preact component rendering circular deadline dial.
 * - `StudyPlanActivePanel`: Preact component for active countdown metrics and controls.
 * - `StudyPlanScheduleTable`: Preact component rendering daily schedule breakdown.
 * - `StudyPlanApp`: Root Preact component for the Exam Countdown Mode.
 * - `StudyPlanController`: Controller class managing redistribution logic, previews, and countdown display.
 */

import { h, VNode, render, Fragment } from 'preact';
import { useState, useEffect, useMemo } from 'preact/hooks';
import { Logger } from '@common/logger';
import { UIUtils } from '../../common/utils/uiUtils';
import { getLastReviewDate } from '../../common/utils/cardUtils';
import { TagRegistry } from '@common/tags/tagRegistry';
import { FsrsScheduler } from '@tracker/scheduler/fsrsScheduler';
import { Card, StorageData, TagEntry, TopicGoal } from '../../../types/domain';
import { ErrorBoundary } from '@common/ui/components/ErrorBoundary';

/**
 * Persistent configuration settings for active Exam Countdown Mode.
 */
export interface StudyPlanSettings {
    /** Whether exam countdown redistribution is currently active. */
    isActive: boolean;
    /** Target exam date string in ISO format (`YYYY-MM-DD`). */
    examDate: string;
    /** Calculated or user-constrained daily review quota. */
    dailyTarget: number;
    /** Epoch timestamp in milliseconds when exam mode was activated. */
    activatedAt: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// PREACT UI COMPONENTS
// ─────────────────────────────────────────────────────────────────────────────

export interface StudyPlanSetupPanelProps {
    examDateMin: string;
    daysLeft: number;
    totalCards: number;
    dailyTarget: number;
    showPreview: boolean;
    onExamDateChange: (e: Event) => void;
    onDailyLimitChange: (e: Event) => void;
    onActivate: () => void;
}

/**
 * Preact component for configuring exam deadline date and daily study quota.
 */
export function StudyPlanSetupPanel({
    examDateMin,
    daysLeft,
    totalCards,
    dailyTarget,
    showPreview,
    onExamDateChange,
    onDailyLimitChange,
    onActivate
}: StudyPlanSetupPanelProps): VNode {
    return (
        <div id="setup-panel" className="panel setup-panel">
            <h2 className="panel-title-lg">Set Your Exam Date</h2>
            <p className="panel-description">
                All pattern cards will be redistributed evenly across the remaining days until your exam, prioritizing the most difficult and overdue patterns first.
            </p>

            <div className="setup-form">
                <div className="form-group input-group">
                    <label htmlFor="exam-date-input">Exam Date</label>
                    <input
                        type="date"
                        id="exam-date-input"
                        className="input-field date-input"
                        min={examDateMin}
                        onChange={onExamDateChange}
                        onInput={onExamDateChange}
                    />
                </div>
                <div className="form-group input-group">
                    <label htmlFor="daily-limit-input">Max Patterns per Day (optional)</label>
                    <input
                        type="number"
                        id="daily-limit-input"
                        className="input-field"
                        placeholder="Auto-calculated"
                        min={1}
                        max={200}
                        onInput={onDailyLimitChange}
                    />
                </div>
            </div>

            <div
                id="setup-preview"
                className="setup-preview"
                style={{ display: showPreview ? 'block' : 'none' }}
            >
                <div className="preview-stats">
                    <div className="preview-stat">
                        <div className="preview-stat-value" id="preview-days">{daysLeft}</div>
                        <div className="preview-stat-label">Days Left</div>
                    </div>
                    <div className="preview-stat">
                        <div className="preview-stat-value" id="preview-total">{totalCards}</div>
                        <div className="preview-stat-label">Total Patterns</div>
                    </div>
                    <div className="preview-stat">
                        <div className="preview-stat-value" id="preview-daily">{dailyTarget}</div>
                        <div className="preview-stat-label">Patterns/Day</div>
                    </div>
                </div>
            </div>

            <button
                id="activate-btn"
                className="btn btn-primary btn-lg btn-block"
                disabled={!showPreview}
                onClick={onActivate}
            >
                <svg className="svg-icon" viewBox="0 0 24 24" style={{ marginRight: '6px' }} aria-hidden="true">
                    <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
                    <polyline points="22 4 12 14.01 9 11.01" />
                </svg>
                Activate Exam Mode
            </button>
        </div>
    );
}

export interface StudyPlanCountdownRingProps {
    daysLeft: number;
    progress: number;
    title: string;
    examDateFormatted: string;
}

/**
 * Preact component rendering SVG countdown ring and deadline label.
 */
export function StudyPlanCountdownRing({
    daysLeft,
    progress,
    title,
    examDateFormatted
}: StudyPlanCountdownRingProps): VNode {
    const circumference = 2 * Math.PI * 52;
    const offset = circumference - (progress * circumference);
    const ringClass = daysLeft <= 3 ? 'urgent' : (daysLeft <= 7 ? 'warning' : '');

    return (
        <div className="countdown-ring-wrap countdown-ring-container">
            <svg className="countdown-ring countdown-ring-svg" viewBox="0 0 120 120">
                <circle className="countdown-ring-bg ring-bg" cx="60" cy="60" r="52" />
                <circle
                    id="countdown-ring-fill"
                    className={`countdown-ring-fill ring-fill ${ringClass}`}
                    cx="60"
                    cy="60"
                    r="52"
                    strokeDasharray={String(circumference)}
                    strokeDashoffset={String(offset)}
                />
            </svg>
            <div className="countdown-ring-text countdown-text">
                <span id="countdown-days" className="countdown-days countdown-number">{daysLeft}</span>
                <span className="countdown-label" id="countdown-title">{title}</span>
                <span className="countdown-date" id="countdown-exam-date">{examDateFormatted}</span>
            </div>
        </div>
    );
}

export interface StudyPlanScheduleRow {
    dayIndex: number;
    dateFormatted: string;
    cardsCount: number;
    status: 'Done' | 'Today' | 'Upcoming';
    isToday: boolean;
    isPast: boolean;
}

export interface StudyPlanScheduleTableProps {
    rows: StudyPlanScheduleRow[];
}

/**
 * Preact component rendering schedule table rows for upcoming review quotas.
 */
export function StudyPlanScheduleTable({ rows }: StudyPlanScheduleTableProps): VNode {
    return (
        <table id="schedule-table" className="schedule-table">
            <thead>
                <tr>
                    <th>Day</th>
                    <th>Date</th>
                    <th>Patterns Due</th>
                    <th>Status</th>
                </tr>
            </thead>
            <tbody id="schedule-body">
                {rows.map((row) => (
                    <tr
                        key={row.dayIndex}
                        className={row.isToday ? 'today-row' : (row.isPast ? 'past-row' : '')}
                    >
                        <td>Day {row.dayIndex}</td>
                        <td>{row.dateFormatted}</td>
                        <td>{row.cardsCount}</td>
                        <td>
                            <span
                                className={`badge badge-${
                                    row.status === 'Done' ? 'complete' : (row.status === 'Today' ? 'today' : 'upcoming')
                                }`}
                            >
                                {row.status}
                            </span>
                        </td>
                    </tr>
                ))}
            </tbody>
        </table>
    );
}

export interface StudyPlanActivePanelProps {
    totalCards: number;
    dailyTarget: number;
    completedCards: number;
    daysLeft: number;
    progress: number;
    title: string;
    examDateFormatted: string;
    rows?: StudyPlanScheduleRow[];
    onDeactivate: () => void;
}

/**
 * Preact component rendering active exam mode dashboard and metrics.
 */
export function StudyPlanActivePanel({
    totalCards,
    dailyTarget,
    completedCards,
    daysLeft,
    progress,
    title,
    examDateFormatted,
    rows = [],
    onDeactivate
}: StudyPlanActivePanelProps): VNode {
    return (
        <div id="active-panel" className="panel active-panel">
            <div className="countdown-section">
                <StudyPlanCountdownRing
                    daysLeft={daysLeft}
                    progress={progress}
                    title={title}
                    examDateFormatted={examDateFormatted}
                />
                <div className="countdown-info">
                    <h2 className="countdown-title">{title}</h2>
                    <div className="countdown-meta">
                        <span>{examDateFormatted}</span>
                    </div>
                    <div className="countdown-stats-row active-stats-grid">
                        <div className="countdown-stat stat-card">
                            <span id="active-total-cards" className="countdown-stat-value stat-value">{totalCards}</span>
                            <span className="countdown-stat-label stat-label">Total Patterns</span>
                        </div>
                        <div className="countdown-stat stat-card">
                            <span id="active-daily-target" className="countdown-stat-value stat-value">{dailyTarget}</span>
                            <span className="countdown-stat-label stat-label">Patterns/Day</span>
                        </div>
                        <div className="countdown-stat stat-card">
                            <span id="active-completed" className="countdown-stat-value stat-value">{completedCards}</span>
                            <span className="countdown-stat-label stat-label">Completed</span>
                        </div>
                    </div>
                </div>
            </div>

            {rows.length > 0 && (
                <div>
                    <h3 className="section-title">Daily Review Schedule</h3>
                    <div className="schedule-table-wrap">
                        <StudyPlanScheduleTable rows={rows} />
                    </div>
                </div>
            )}

            <div className="active-actions">
                <button
                    id="deactivate-btn"
                    className="btn btn-danger btn-secondary btn-block"
                    onClick={onDeactivate}
                >
                    <svg className="svg-icon" viewBox="0 0 24 24" style={{ marginRight: '6px', width: '14px', height: '14px' }} aria-hidden="true">
                        <line x1="18" y1="6" x2="6" y2="18" />
                        <line x1="6" y1="6" x2="18" y2="18" />
                    </svg>
                    Deactivate Exam Mode
                </button>
                <p className="deactivate-note">
                    Deactivating will restore all patterns to their original FSRS-computed due dates.
                </p>
            </div>
        </div>
    );
}

/**
 * Normalizes a targetRetention value (either 0..1 fraction or 0..100 percentage) to 0..100 integer.
 */
export function normalizeTargetRetention(targetRetention: number): number {
    if (!Number.isFinite(targetRetention)) return 85;
    return targetRetention <= 1 ? Math.round(targetRetention * 100) : Math.round(targetRetention);
}

function resolveTagLabel(tagId: string, tagRegistry: TagEntry[] = []): string {
    const match = tagRegistry.find(t => t.id === tagId);
    return match ? match.name : tagId;
}

/**
 * Computes average current FSRS retrievability percentage (0..100) for all cards matching tagId.
 */
export function computeTopicRetentionPct(
    tagId: string,
    cards: Card[],
    tagRegistry: TagEntry[] = [],
    now: number = Date.now()
): number {
    const resolvedTarget = resolveTagLabel(tagId, tagRegistry);
    const matchingCards = cards.filter(card => {
        if (!Array.isArray(card.tags) || card.tags.length === 0) return false;
        const hydrated = tagRegistry.length > 0 ? TagRegistry.hydrate(card.tags, tagRegistry) : card.tags;
        return card.tags.includes(tagId) || hydrated.includes(resolvedTarget);
    });
    if (matchingCards.length === 0) return 0;

    const scheduler = new FsrsScheduler();
    let totalR = 0;
    matchingCards.forEach(card => {
        totalR += scheduler.getRetrievability(card, now);
    });
    return Math.round((totalR / matchingCards.length) * 100);
}

/**
 * Returns display names/IDs of prerequisite topics whose current retention is below target.
 */
export function getUnmetPrerequisites(
    goal: TopicGoal,
    allGoals: TopicGoal[],
    cards: Card[],
    tagRegistry: TagEntry[] = [],
    now: number = Date.now()
): string[] {
    if (!Array.isArray(goal.prerequisiteTagIds) || goal.prerequisiteTagIds.length === 0) return [];
    const unmet: string[] = [];
    goal.prerequisiteTagIds.forEach(prereqId => {
        const prereqGoal = allGoals.find(g => g.tagId === prereqId);
        const targetPct = prereqGoal ? normalizeTargetRetention(prereqGoal.targetRetention) : 80;
        const currentPct = computeTopicRetentionPct(prereqId, cards, tagRegistry, now);
        if (currentPct < targetPct) {
            unmet.push(resolveTagLabel(prereqId, tagRegistry));
        }
    });
    return unmet;
}

export interface TopicMasteryRoadmapProps {
    topicGoals: TopicGoal[];
    allCards: Card[];
    tagRegistry?: TagEntry[];
    availableTags: string[];
    onAddGoal: (goal: Omit<TopicGoal, 'order'>) => void;
    onMoveGoal: (tagId: string, direction: 'up' | 'down') => void;
    onRemoveGoal: (tagId: string) => void;
}

/**
 * Preact component for the Topic Mastery Roadmap section (TASK-016).
 * Allows adding, reordering, and tracking FSRS retention vs targets with prerequisite flags.
 */
export function TopicMasteryRoadmap({
    topicGoals,
    allCards,
    tagRegistry = [],
    availableTags,
    onAddGoal,
    onMoveGoal,
    onRemoveGoal
}: TopicMasteryRoadmapProps): VNode {
    const [tagInput, setTagInput] = useState('');
    const [targetInput, setTargetInput] = useState(85);
    const [prereqInput, setPrereqInput] = useState('');
    const [isTagDropdownOpen, setIsTagDropdownOpen] = useState(false);

    const sortedGoals = [...topicGoals].sort(
        (a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER)
    );
    const now = Date.now();

    const filteredTags = useMemo(() => {
        const query = tagInput.trim().toLowerCase();
        const unique = Array.from(new Set(availableTags.filter(t => t && t !== '(deleted)')));
        unique.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
        if (!query) return unique;
        return unique.filter(tag => tag.toLowerCase().includes(query));
    }, [availableTags, tagInput]);

    const handleAddSubmit = (e: Event) => {
        e.preventDefault();
        const trimmedTag = tagInput.trim();
        if (!trimmedTag) return;
        const clampedTarget = Math.min(99, Math.max(50, Number(targetInput) || 85));
        const prerequisiteTagIds = prereqInput.trim() ? [prereqInput.trim()] : [];
        onAddGoal({
            tagId: trimmedTag,
            targetRetention: clampedTarget,
            prerequisiteTagIds
        });
        setTagInput('');
        setTargetInput(85);
        setPrereqInput('');
        setIsTagDropdownOpen(false);
    };

    return (
        <section id="topic-mastery-roadmap" className="panel roadmap-panel">
            <h2 className="panel-title-lg">Topic Mastery Roadmap</h2>
            <p className="panel-description">
                Define FSRS retention targets and prerequisite order across topics to build foundational mastery.
            </p>

            <form id="add-topic-goal-form" className="roadmap-add-form" onSubmit={handleAddSubmit}>
                <div className="form-group input-group">
                    <label htmlFor="goal-tag-input">Topic Tag</label>
                    <div className="topic-tag-combobox">
                        <input
                            id="goal-tag-input"
                            type="text"
                            className="input-field topic-tag-input"
                            role="combobox"
                            aria-expanded={isTagDropdownOpen}
                            aria-controls="topic-tag-dropdown"
                            aria-autocomplete="list"
                            autoComplete="off"
                            placeholder="e.g., Arrays, Dynamic Programming"
                            value={tagInput}
                            onFocus={() => setIsTagDropdownOpen(true)}
                            onBlur={() => setTimeout(() => setIsTagDropdownOpen(false), 150)}
                            onInput={(e) => {
                                setTagInput((e.target as HTMLInputElement).value);
                                setIsTagDropdownOpen(true);
                            }}
                        />
                        <button
                            type="button"
                            className="topic-tag-toggle-btn"
                            aria-label="Toggle topic tag options"
                            tabIndex={-1}
                            onMouseDown={(e) => {
                                e.preventDefault();
                                setIsTagDropdownOpen(prev => !prev);
                            }}
                        >
                            ▾
                        </button>
                        {isTagDropdownOpen && filteredTags.length > 0 && (
                            <ul id="topic-tag-dropdown" className="topic-tag-dropdown" role="listbox">
                                {filteredTags.map(tag => (
                                    <li
                                        key={tag}
                                        role="option"
                                        aria-selected={tagInput === tag}
                                        className={`topic-tag-option ${tagInput === tag ? 'selected' : ''}`}
                                        onMouseDown={(e) => {
                                            e.preventDefault();
                                            setTagInput(tag);
                                            setIsTagDropdownOpen(false);
                                        }}
                                    >
                                        {tag}
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                </div>
                <div className="form-group input-group">
                    <label htmlFor="goal-target-input">Target Retention (%)</label>
                    <input
                        id="goal-target-input"
                        type="number"
                        className="input-field"
                        min={50}
                        max={99}
                        value={targetInput}
                        onInput={(e) => setTargetInput(parseInt((e.target as HTMLInputElement).value, 10) || 85)}
                    />
                </div>
                <div className="form-group input-group">
                    <label htmlFor="goal-prereq-select">Prerequisite Topic (optional)</label>
                    <select
                        id="goal-prereq-select"
                        className="input-field"
                        value={prereqInput}
                        onChange={(e) => setPrereqInput((e.target as HTMLSelectElement).value)}
                    >
                        <option value="">None</option>
                        {sortedGoals.map(g => {
                            const label = resolveTagLabel(g.tagId, tagRegistry);
                            return (
                                <option key={g.tagId} value={g.tagId}>{label}</option>
                            );
                        })}
                    </select>
                </div>
                <button type="submit" id="add-goal-btn" className="btn btn-primary roadmap-add-btn">
                    Add Topic Goal
                </button>
            </form>

            <div id="topic-goals-list" className="topic-goals-list">
                {sortedGoals.length === 0 ? (
                    <div className="empty-state">No topic mastery goals yet. Add a topic above to start your roadmap.</div>
                ) : (
                    sortedGoals.map((goal, idx) => {
                        const label = resolveTagLabel(goal.tagId, tagRegistry);
                        const currentPct = computeTopicRetentionPct(goal.tagId, allCards, tagRegistry, now);
                        const targetPct = normalizeTargetRetention(goal.targetRetention);
                        const isMastered = currentPct >= targetPct;
                        const unmetPrereqs = getUnmetPrerequisites(goal, sortedGoals, allCards, tagRegistry, now);

                        return (
                            <div key={goal.tagId} className="topic-goal-item" data-tag-id={goal.tagId}>
                                <div className="topic-goal-header">
                                    <span className="topic-goal-name">{label}</span>
                                    <span className={`badge ${isMastered ? 'badge-complete' : 'badge-upcoming'}`}>
                                        {isMastered ? 'Mastered' : 'In Progress'}
                                    </span>
                                </div>
                                <div className="topic-goal-metrics">
                                    <span className="topic-goal-retention">
                                        Current: {currentPct}% / Target: {targetPct}%
                                    </span>
                                </div>
                                {unmetPrereqs.length > 0 && (
                                    <div className="prereq-warning">
                                        Unmet prerequisite{unmetPrereqs.length > 1 ? 's' : ''}: {unmetPrereqs.join(', ')}
                                    </div>
                                )}
                                <div className="topic-goal-actions">
                                    <button
                                        type="button"
                                        className="btn btn-secondary goal-move-up-btn"
                                        disabled={idx === 0}
                                        title={idx === 0 ? 'Already at top' : 'Move topic up'}
                                        aria-label={`Move ${label} up`}
                                        onClick={() => onMoveGoal(goal.tagId, 'up')}
                                    >
                                        ↑
                                    </button>
                                    <button
                                        type="button"
                                        className="btn btn-secondary goal-move-down-btn"
                                        disabled={idx === sortedGoals.length - 1}
                                        title={idx === sortedGoals.length - 1 ? 'Already at bottom' : 'Move topic down'}
                                        aria-label={`Move ${label} down`}
                                        onClick={() => onMoveGoal(goal.tagId, 'down')}
                                    >
                                        ↓
                                    </button>
                                    <button
                                        type="button"
                                        className="btn btn-danger goal-remove-btn"
                                        aria-label={`Remove ${label}`}
                                        onClick={() => onRemoveGoal(goal.tagId)}
                                    >
                                        Remove
                                    </button>
                                </div>
                            </div>
                        );
                    })
                )}
            </div>
        </section>
    );
}

// ─────────────────────────────────────────────────────────────────────────────
// ROOT PREACT COMPONENT
// ─────────────────────────────────────────────────────────────────────────────

export interface StudyPlanAppProps {
    controller?: StudyPlanController;
}

export function StudyPlanApp({ controller: initialController }: StudyPlanAppProps): VNode {
    const [controller] = useState(() => initialController || new StudyPlanController());
    const [isActive, setIsActive] = useState<boolean>(controller.settings?.isActive ?? false);
    const [settings, setSettings] = useState<StudyPlanSettings | null>(controller.settings);
    const [allCards, setAllCards] = useState<Card[]>(controller.allCards);
    const [topicGoals, setTopicGoals] = useState<TopicGoal[]>(controller.topicGoals || []);
    const [tagRegistry, setTagRegistry] = useState<TagEntry[]>(controller.tagRegistry || []);
    const [examDate, setExamDate] = useState<string>('');
    const [dailyLimit, setDailyLimit] = useState<number | undefined>(undefined);
    const [, setRenderTrigger] = useState(0);

    const forceUpdate = () => setRenderTrigger(c => c + 1);

    useEffect(() => {
        controller.onUpdate = () => {
            const nextActive = controller.settings?.isActive ?? false;
            setIsActive(nextActive);
            setSettings(controller.settings ? { ...controller.settings } : null);
            setAllCards([...controller.allCards]);
            setTopicGoals([...(controller.topicGoals || [])]);
            setTagRegistry([...(controller.tagRegistry || [])]);
            if (!nextActive) {
                setExamDate('');
                setDailyLimit(undefined);
            }
            forceUpdate();
        };

        if (controller.allCards.length === 0 && !controller.settings) {
            controller.init();
        }
    }, [controller]);

    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const examDateMin = controller.formatDate(tomorrow);

    const preview = useMemo(() => {
        if (!examDate) return null;
        const examTime = new Date(examDate + 'T23:59:59').getTime();
        const now = Date.now();
        const days = Math.ceil((examTime - now) / (1000 * 60 * 60 * 24));
        if (days <= 0) return null;
        const totalCardsCount = allCards.length;
        const uncappedTarget = Math.ceil(totalCardsCount / days);
        const isCapped = Boolean(dailyLimit && dailyLimit > 0 && dailyLimit < uncappedTarget);
        const target = isCapped ? (dailyLimit as number) : uncappedTarget;
        const total = isCapped ? target * days : totalCardsCount;
        return { days, total, target };
    }, [examDate, dailyLimit, allCards.length]);

    const handleExamDateChange = (e: Event) => {
        const val = (e.target as HTMLInputElement).value;
        setExamDate(val);
    };

    const handleDailyLimitChange = (e: Event) => {
        const val = parseInt((e.target as HTMLInputElement).value, 10);
        setDailyLimit(isNaN(val) ? undefined : val);
    };

    const handleActivate = () => {
        controller.activateExamMode(examDate, dailyLimit);
    };

    const handleDeactivate = () => {
        controller.deactivateExamMode();
        setExamDate('');
        setDailyLimit(undefined);
    };

    // Calculate active metrics
    let daysLeft = 0;
    let progress = 0;
    let title = 'Exam Countdown';
    let examDateFormatted = '';
    let completedCards = 0;
    let scheduleRows: StudyPlanScheduleRow[] = [];

    if (settings && isActive) {
        const now = Date.now();
        const examTime = new Date(settings.examDate + 'T23:59:59').getTime();
        const totalDays = Math.ceil((examTime - settings.activatedAt) / (1000 * 60 * 60 * 24));
        daysLeft = Math.max(0, Math.ceil((examTime - now) / (1000 * 60 * 60 * 24)));
        const daysPassed = totalDays - daysLeft;
        progress = totalDays > 0 ? Math.min(daysPassed / totalDays, 1) : 0;
        title = daysLeft === 0 ? 'Exam Day!' : 'Exam Countdown';
        examDateFormatted = new Date(settings.examDate).toLocaleDateString(undefined, {
            weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'
        });

        completedCards = allCards.filter(c => {
            const lastReview = getLastReviewDate(c);
            return lastReview && lastReview > settings.activatedAt;
        }).length;

        scheduleRows = controller.computeScheduleRows(totalDays);
    }

    return (
        <div className="container">
            <div className="header">
                <div className="header-main">
                    <div className="algorecall-brand-badge">
                        <svg className="svg-icon logo-icon algorecall-brand-icon" viewBox="0 0 24 24" aria-hidden="true">
                            <path d="M9.5 2A2.5 2.5 0 0 1 12 4.5v15a2.5 2.5 0 0 1-2.5 2.5C6 22 4 19.5 4 17c0-1.5 1-2.5 1-3.5 0-1-1-2-1-3.5 0-2.5 2-5 5.5-6z" />
                            <path d="M14.5 2A2.5 2.5 0 0 0 12 4.5v15a2.5 2.5 0 0 0 2.5 2.5C18 22 20 19.5 20 17c0-1.5-1-2.5-1-3.5 0-1 1-2 1-3.5 0-2.5-2-5-5.5-6z" />
                            <path d="M12 8h2M12 12h3M12 16h2M10 8h2M9 12h3M10 16h2" />
                        </svg>
                        <span className="algorecall-brand-name">AlgoRecall</span>
                    </div>
                    <h1>
                        <svg className="svg-icon header-icon" viewBox="0 0 24 24" aria-hidden="true">
                            <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                            <line x1="16" y1="2" x2="16" y2="6" />
                            <line x1="8" y1="2" x2="8" y2="6" />
                            <line x1="3" y1="10" x2="21" y2="10" />
                        </svg>
                        Exam Countdown Mode
                    </h1>
                    <p className="subtitle">Redistribute your reviews to guarantee full coverage before your exam date.</p>
                </div>
            </div>

            {!isActive ? (
                <StudyPlanSetupPanel
                    examDateMin={examDateMin}
                    daysLeft={preview?.days ?? 0}
                    totalCards={preview?.total ?? 0}
                    dailyTarget={preview?.target ?? 0}
                    showPreview={Boolean(preview)}
                    onExamDateChange={handleExamDateChange}
                    onDailyLimitChange={handleDailyLimitChange}
                    onActivate={handleActivate}
                />
            ) : (
                <StudyPlanActivePanel
                    totalCards={allCards.length}
                    dailyTarget={settings?.dailyTarget || 0}
                    completedCards={completedCards}
                    daysLeft={daysLeft}
                    progress={progress}
                    title={title}
                    examDateFormatted={examDateFormatted}
                    rows={scheduleRows}
                    onDeactivate={handleDeactivate}
                />
            )}

            <TopicMasteryRoadmap
                topicGoals={topicGoals}
                allCards={allCards}
                tagRegistry={tagRegistry}
                availableTags={Array.from(new Set(allCards.flatMap(c => {
                    if (!Array.isArray(c.tags)) return [];
                    return tagRegistry.length > 0 ? TagRegistry.hydrate(c.tags, tagRegistry) : c.tags;
                }))).sort()}
                onAddGoal={(goal) => controller.addTopicGoal(goal)}
                onMoveGoal={(tagId, dir) => controller.moveTopicGoal(tagId, dir)}
                onRemoveGoal={(tagId) => controller.removeTopicGoal(tagId)}
            />
        </div>
    );
}

// ─────────────────────────────────────────────────────────────────────────────
// STUDY PLAN CONTROLLER CLASS
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Controller for Exam Countdown Mode, enabling students to compress
 * and evenly redistribute their entire card inventory ahead of an interview or exam.
 */
export class StudyPlanController {
    /** Complete in-memory card collection loaded from extension storage. */
    allCards: Card[];
    /** Active exam plan settings, or null if exam mode is inactive. */
    settings: StudyPlanSettings | null;
    /** User-defined topic mastery goals persisted in chrome.storage.local. */
    topicGoals: TopicGoal[];
    /** Canonical tag registry mapping stable UUIDs to display names. */
    tagRegistry: TagEntry[];
    /** State change observer callback. */
    onUpdate?: () => void;

    /**
     * Initializes the controller with empty cards array and null settings.
     */
    constructor() {
        this.allCards = [];
        this.settings = null;
        this.topicGoals = [];
        this.tagRegistry = [];
    }

    /**
     * Bootstraps study plan UI by registering event listeners and loading cards
     * and plan settings from local storage.
     * @listens chrome.storage.local
     */
    init(): void {
        try {
            this.bindEvents();

            chrome.storage.local.get(
                ['fsrsCards', 'studyPlanSettings', 'topicGoals', 'tagRegistry'],
                (result: StorageData & { studyPlanSettings?: StudyPlanSettings }) => {
                    try {
                        const lastError = typeof chrome !== 'undefined' ? chrome.runtime?.lastError : undefined;
                        if (lastError) {
                            const errorMessage = lastError.message || String(lastError);
                            Logger.error('StudyPlan', `Storage error fetching cards/settings: ${errorMessage}`, { error: lastError });
                            return;
                        }

                        this.allCards = result.fsrsCards || [];
                        this.settings = result.studyPlanSettings || null;
                        this.topicGoals = Array.isArray(result.topicGoals)
                            ? result.topicGoals
                                .slice()
                                .sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER))
                                .map((g, idx) => ({ ...g, order: idx }))
                            : [];
                        this.tagRegistry = Array.isArray(result.tagRegistry) ? result.tagRegistry : [];

                        if (this.settings && this.settings.isActive) {
                            this.renderActivePanel();
                        } else {
                            this.renderSetupPanel();
                        }

                        if (this.onUpdate) this.onUpdate();
                    } catch (innerErr) {
                        UIUtils.catchError('StudyPlan', 'Error initializing study plan UI from storage', innerErr);
                    }
                }
            );
        } catch (err) {
            UIUtils.catchError('StudyPlan', 'Error initiating storage get for StudyPlanController', err);
        }
    }

    /**
     * Persists updated topicGoals to chrome.storage.local and notifies listeners.
     */
    saveTopicGoals(goals: TopicGoal[]): void {
        this.topicGoals = goals.map((g, idx) => ({ ...g, order: idx }));
        chrome.storage.local.set({ topicGoals: this.topicGoals }, () => {
            const lastError = typeof chrome !== 'undefined' ? chrome.runtime?.lastError : undefined;
            if (lastError) {
                Logger.error('StudyPlan', `Storage error saving topicGoals: ${lastError.message || String(lastError)}`);
            }
        });
        if (this.onUpdate) this.onUpdate();
    }

    /**
     * Adds or updates a TopicGoal entry in the roadmap.
     */
    addTopicGoal(goal: Omit<TopicGoal, 'order'>): void {
        const filtered = this.topicGoals.filter(g => g.tagId !== goal.tagId);
        const nextGoal: TopicGoal = {
            ...goal,
            order: filtered.length
        };
        this.saveTopicGoals([...filtered, nextGoal]);
    }

    /**
     * Reorders a TopicGoal entry up or down in the roadmap.
     */
    moveTopicGoal(tagId: string, direction: 'up' | 'down'): void {
        const sorted = [...this.topicGoals].sort(
            (a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER)
        );
        const idx = sorted.findIndex(g => g.tagId === tagId);
        if (idx === -1) return;
        const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
        if (targetIdx < 0 || targetIdx >= sorted.length) return;
        const swapped = [...sorted];
        const temp = swapped[idx];
        swapped[idx] = swapped[targetIdx];
        swapped[targetIdx] = temp;
        this.saveTopicGoals(swapped);
    }

    /**
     * Removes a TopicGoal entry from the roadmap.
     */
    removeTopicGoal(tagId: string): void {
        const next = this.topicGoals
            .filter(g => g.tagId !== tagId)
            .map(g => ({
                ...g,
                prerequisiteTagIds: (g.prerequisiteTagIds || []).filter(id => id !== tagId)
            }));
        this.saveTopicGoals(next);
    }

    /**
     * Binds input change and click listeners for the exam configuration form and activation buttons.
     */
    bindEvents(): void {}

    /**
     * Formats a Date object into an ISO date string (`YYYY-MM-DD`) in local time.
     * @param date - Date to convert.
     * @returns Formatted ISO date string.
     */
    formatDate(date: Date): string {
        try {
            return new Date(date.getTime() - (date.getTimezoneOffset() * 60000)).toISOString().split('T')[0];
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('StudyPlan', `Error formatting date: ${errorMessage}`, { date, err });
            return new Date().toISOString().split('T')[0];
        }
    }

    /**
     * Updates the setup preview with calculated stats based on selected date.
     */
    updatePreview(): void {}

    /**
     * Activates exam mode: backs up original due dates, redistributes cards evenly.
     */
    activateExamMode(examDateArg?: string, dailyLimitArg?: number): void {
        try {
            const examDate = examDateArg;
            if (!examDate) return;

            const examTime = new Date(examDate + 'T23:59:59').getTime();
            const now = Date.now();
            const daysLeft = Math.max(1, Math.ceil((examTime - now) / (1000 * 60 * 60 * 24)));
            let cardsPerDay = Math.ceil(this.allCards.length / daysLeft);

            if (dailyLimitArg && dailyLimitArg > 0 && dailyLimitArg < cardsPerDay) {
                cardsPerDay = dailyLimitArg;
            }

            // Backup original due dates
            this.allCards.forEach((card: Card & { originalDue?: number }) => {
                if (!card.originalDue) {
                    card.originalDue = card.due;
                }
            });

            // Sort cards by priority: overdue first, then by stability (lowest first), then difficulty (highest first)
            const sortedCards = [...this.allCards].sort((a, b) => {
                const aOverdue = a.due <= now ? 1 : 0;
                const bOverdue = b.due <= now ? 1 : 0;
                if (aOverdue !== bOverdue) return bOverdue - aOverdue;
                if ((a.stability || 0) !== (b.stability || 0)) return (a.stability || 0) - (b.stability || 0);
                return (b.difficulty || 0) - (a.difficulty || 0);
            });

            // Distribute cards across days
            const startOfToday = new Date();
            startOfToday.setHours(0, 0, 0, 0);

            sortedCards.forEach((card, index) => {
                const dayOffset = Math.floor(index / cardsPerDay);

                if (dayOffset >= daysLeft) return;

                const dueDate = new Date(startOfToday);
                dueDate.setDate(dueDate.getDate() + dayOffset);
                dueDate.setHours(9, 0, 0, 0);

                const originalCard = this.allCards.find(c => c.id === card.id);
                if (originalCard) {
                    originalCard.due = dueDate.getTime();
                }
            });

            const settings: StudyPlanSettings = {
                isActive: true,
                examDate: examDate,
                dailyTarget: cardsPerDay,
                activatedAt: now
            };

            chrome.storage.local.set({
                fsrsCards: this.allCards,
                studyPlanSettings: settings
            }, () => {
                try {
                    const lastError = typeof chrome !== 'undefined' ? chrome.runtime?.lastError : undefined;
                    if (lastError) {
                        const errorMessage = lastError.message || String(lastError);
                        Logger.error('StudyPlan', `Storage error saving active exam mode settings: ${errorMessage}`, { error: lastError });
                        return;
                    }
                    this.settings = settings;
                    this.renderActivePanel();
                    if (this.onUpdate) this.onUpdate();
                } catch (cbErr) {
                    UIUtils.catchError('StudyPlan', 'Error in storage set callback for activateExamMode', cbErr);
                }
            });
        } catch (err) {
            UIUtils.catchError('StudyPlan', 'Error activating exam mode', err);
        }
    }

    /**
     * Deactivates exam mode: restores original due dates from backup.
     */
    deactivateExamMode(): void {
        try {
            if (typeof window !== 'undefined' && window.confirm && !window.confirm('Deactivate Exam Mode? This will restore all cards to their original FSRS-computed due dates.')) return;

            const activatedAt = this.settings?.activatedAt || 0;
            this.allCards.forEach((card: Card & { originalDue?: number; lastReview?: number }) => {
                if (card.originalDue) {
                    const lastReviewTime = typeof card.lastReview === 'number' ? card.lastReview : (typeof card.last_review === 'number' ? card.last_review : 0);
                    const wasReviewedDuringExam = !!(lastReviewTime && activatedAt > 0 && lastReviewTime >= activatedAt);
                    if (!wasReviewedDuringExam) {
                        card.due = card.originalDue;
                    }
                    delete card.originalDue;
                }
            });

            chrome.storage.local.set({
                fsrsCards: this.allCards,
                studyPlanSettings: null
            }, () => {
                try {
                    const lastError = typeof chrome !== 'undefined' ? chrome.runtime?.lastError : undefined;
                    if (lastError) {
                        const errorMessage = lastError.message || String(lastError);
                        Logger.error('StudyPlan', `Storage error deactivating exam mode settings: ${errorMessage}`, { error: lastError });
                        return;
                    }
                    this.settings = null;
                    this.renderSetupPanel();
                    if (this.onUpdate) this.onUpdate();
                } catch (cbErr) {
                    UIUtils.catchError('StudyPlan', 'Error in storage set callback for deactivateExamMode', cbErr);
                }
            });
        } catch (err) {
            UIUtils.catchError('StudyPlan', 'Error deactivating exam mode', err);
        }
    }

    /**
     * Shows the setup panel and hides the active panel.
     */
    renderSetupPanel(): void {}

    /**
     * Shows the active countdown panel with ring, stats, and daily schedule.
     */
    renderActivePanel(): void {}

    /**
     * Computes schedule row data objects for the daily review schedule table.
     */
    computeScheduleRows(totalDays: number): StudyPlanScheduleRow[] {
        if (!this.settings) return [];
        const rows: StudyPlanScheduleRow[] = [];
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const todayTime = today.getTime();
        const daysToShow = Math.min(totalDays, 30);

        for (let i = 0; i < daysToShow; i++) {
            const dayDate = new Date(this.settings.activatedAt);
            dayDate.setHours(0, 0, 0, 0);
            dayDate.setDate(dayDate.getDate() + i);

            const dayStart = dayDate.getTime();
            const nextDay = new Date(dayDate);
            nextDay.setDate(nextDay.getDate() + 1);
            const dayEnd = nextDay.getTime();

            const cardsForDay = this.allCards.filter(c => c.due >= dayStart && c.due < dayEnd).length;
            const isToday = dayDate.getTime() === todayTime;
            const isPast = dayDate.getTime() < todayTime;
            const status: 'Done' | 'Today' | 'Upcoming' = isPast ? 'Done' : (isToday ? 'Today' : 'Upcoming');

            rows.push({
                dayIndex: i + 1,
                dateFormatted: dayDate.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }),
                cardsCount: cardsForDay,
                status,
                isToday,
                isPast
            });
        }
        return rows;
    }

    /**
     * Renders the daily review schedule breakdown table.
     */
    renderScheduleTable(totalDays: number, daysLeft: number): void {}
}

/**
 * Initializes the study plan controller on DOM load.
 */
export function initStudyPlan(): void {
    try {
        const root = document.getElementById('root');
        const controller = new StudyPlanController();
        if (root) {
            render(
                <ErrorBoundary name="StudyPlanApp" fallbackTitle="Failed to load Study Plan">
                    <StudyPlanApp controller={controller} />
                </ErrorBoundary>,
                root
            );
        }
    } catch (err) {
        UIUtils.catchError('StudyPlan', 'Initialization failed', err);
    }
}

if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initStudyPlan);
    } else {
        initStudyPlan();
    }
}

if (typeof module !== 'undefined' && module.exports) {
    (module.exports as any).StudyPlanController = StudyPlanController;
    (module.exports as any).StudyPlanSetupPanel = StudyPlanSetupPanel;
    (module.exports as any).StudyPlanCountdownRing = StudyPlanCountdownRing;
    (module.exports as any).StudyPlanActivePanel = StudyPlanActivePanel;
    (module.exports as any).StudyPlanScheduleTable = StudyPlanScheduleTable;
    (module.exports as any).TopicMasteryRoadmap = TopicMasteryRoadmap;
    (module.exports as any).normalizeTargetRetention = normalizeTargetRetention;
    (module.exports as any).computeTopicRetentionPct = computeTopicRetentionPct;
    (module.exports as any).getUnmetPrerequisites = getUnmetPrerequisites;
    (module.exports as any).StudyPlanApp = StudyPlanApp;
    (module.exports as any).initStudyPlan = initStudyPlan;
}
