/**
 * @file tests/unit/features/dashboard/popup/PopupComponents.test.tsx
 * @description Unit tests for Preact components across the Main Popup UI & Sub-Components.
 */

import { h, render } from 'preact';
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import {
    PopupHeader,
    PopupNavigationGrid,
    PopupSettingsToggles,
    PopupStatusToast,
    DailyFocusCard,
    computeTodayLearningMetrics,
    BentoCommandCenter,
    AchievementsModal,
    PopupApp
} from '../../../../../features/dashboard/popup/popup';
import {
    PopupHeatmapCell,
    PopupHeatmapGrid
} from '../../../../../features/dashboard/popup/heatmap';
import {
    PopupSearchResultItem,
    PopupSearchResultsList
} from '../../../../../features/dashboard/popup/search';
import {
    PopupRatingPromptCard
} from '../../../../../features/dashboard/popup/rating';
import {
    PopupStatsOverview,
    PopupDailyGoalRing,
    PopupStreakBadge,
    PopupLevelBadge
} from '../../../../../features/dashboard/popup/stats';
import {
    PopupPermissionWarningBanner,
    PopupNotificationSettings
} from '../../../../../features/dashboard/popup/notifications';

describe('Popup Preact Components', () => {
    let container: HTMLElement;

    beforeEach(() => {
        container = document.createElement('div');
        document.body.appendChild(container);
    });

    afterEach(() => {
        render(null, container);
        container.remove();
        document.body.innerHTML = '';
    });

    describe('PopupHeader & NavigationGrid', () => {
        it('renders PopupHeader and responds to theme and analytics clicks', () => {
            const onTheme = jest.fn();
            const onAnalytics = jest.fn();

            render(<PopupHeader onToggleTheme={onTheme} onOpenAnalytics={onAnalytics} />, container);

            expect(container.querySelector('.brand-name')?.textContent).toBe('AlgoRecall');

            (container.querySelector('#theme-toggle-btn') as HTMLElement).click();
            expect(onTheme).toHaveBeenCalled();

            (container.querySelector('#header-analytics-btn') as HTMLElement).click();
            expect(onAnalytics).toHaveBeenCalled();
        });

        it('renders PopupNavigationGrid buttons and handles callbacks', () => {
            const onHeatmap = jest.fn();
            const onHelp = jest.fn();

            render(
                <PopupNavigationGrid
                    onOpenHeatmap={onHeatmap}
                    onOpenHelp={onHelp}
                />,
                container
            );

            const heatmapBtn = container.querySelector('#open-heatmap-tab-btn') as HTMLElement;
            const helpBtn = container.querySelector('#help-btn') as HTMLElement;

            heatmapBtn.click();
            expect(onHeatmap).toHaveBeenCalled();

            helpBtn.click();
            expect(onHelp).toHaveBeenCalled();
        });
    });

    describe('PopupSettingsToggles & Toast', () => {
        it('renders toggle checkboxes and handles changes', () => {
            const onMarker = jest.fn();

            render(
                <PopupSettingsToggles
                    markerEnabled={true}
                    chartsEnabled={false}
                    launcherEnabled={true}
                    devModeEnabled={false}
                    onToggleMarker={onMarker}
                />,
                container
            );

            const markerInput = container.querySelector('#toggle-text-marker') as HTMLInputElement;
            expect(markerInput.checked).toBe(true);

            markerInput.checked = false;
            markerInput.dispatchEvent(new Event('change'));
            expect(onMarker).toHaveBeenCalledWith(false);
        });

        it('renders PopupStatusToast when message is provided', () => {
            render(<PopupStatusToast message="Settings Saved!" />, container);
            expect(container.querySelector('#status-msg')?.textContent).toBe('Settings Saved!');
        });
    });

    describe('PopupHeatmapCell & Grid', () => {
        it('renders heatmap cell with role and title', () => {
            render(<PopupHeatmapCell dateString="2026-08-01" count={3} level={2} />, container);

            const cell = container.querySelector('.heatmap-cell') as HTMLElement;
            expect(cell.classList.contains('level-2')).toBe(true);
            expect(cell.getAttribute('aria-label')).toBe('3 reviews on 2026-08-01');
        });

        it('renders PopupHeatmapGrid with lifetime toggle', () => {
            const onToggle = jest.fn();
            const cells = [
                { dateString: '2026-08-01', count: 1, level: 1 as const }
            ];

            render(<PopupHeatmapGrid cells={cells} isLifetime={false} onToggleLifetime={onToggle} />, container);

            const btn = container.querySelector('#toggle-lifetime-btn') as HTMLElement;
            expect(btn.textContent).toBe('Show Lifetime');

            btn.click();
            expect(onToggle).toHaveBeenCalled();
        });
    });

    describe('PopupSearchResultItem & List', () => {
        it('renders search item with title, tags, and status badge', () => {
            render(
                <PopupSearchResultItem
                    problemTitle="Two Sum"
                    problemUrl="https://leetcode.com/problems/two-sum"
                    isDue={true}
                    tags={['Array', 'Hash Table']}
                />,
                container
            );

            expect(container.querySelector('.popup-search-title')?.textContent).toBe('Two Sum');
            expect(container.querySelector('.popup-badge-due')?.textContent).toBe('Due');
            expect(container.querySelectorAll('.popup-tag').length).toBe(2);
        });

        it('renders empty search state when no results match', () => {
            render(<PopupSearchResultsList cards={[]} totalMatches={0} />, container);
            expect(container.querySelector('.popup-search-empty')?.textContent).toContain('No matching patterns found');
        });

        it('renders view-all overflow link when totalMatches exceeds maxDisplay', () => {
            const cards = [
                { id: '1', problemTitle: 'Two Sum', problemUrl: 'https://leetcode.com/1', isDue: true, tags: ['Array'] }
            ];
            render(<PopupSearchResultsList cards={cards} totalMatches={10} maxDisplay={1} viewAllUrl="https://viewall.url" />, container);
            const viewAllLink = container.querySelector('.popup-search-view-all') as HTMLAnchorElement;
            expect(viewAllLink).not.toBeNull();
            expect(viewAllLink.textContent).toContain('View all 10 results →');
        });
    });

    describe('PopupRatingPromptCard', () => {
        it('renders prompt card and thanks states', () => {
            const onSnooze = jest.fn();
            const onAlready = jest.fn();

            render(
                <PopupRatingPromptCard
                    status="unrated"
                    promptText="Enjoying AlgoRecall?"
                    buttonLabel="Rate Extension"
                    reviewUrl="https://store.url"
                    onSnooze={onSnooze}
                    onAlreadyRated={onAlready}
                    onEdit={jest.fn()}
                />,
                container
            );

            expect(container.querySelector('#rating-prompt-text')?.textContent).toBe('Enjoying AlgoRecall?');
            (container.querySelector('#snooze-rate-btn') as HTMLElement).click();
            expect(onSnooze).toHaveBeenCalled();
        });
    });

    describe('Stats, Goal Ring, & XP Badges', () => {
        it('renders PopupStatsOverview numbers', () => {
            render(<PopupStatsOverview totalCards={45} dueCards={10} retentionRate={92} />, container);

            expect(container.querySelector('#total-cards')?.textContent).toBe('45');
            expect(container.querySelector('#due-cards')?.textContent).toBe('10');
            expect(container.querySelector('#retention-rate')?.textContent).toBe('92%');
        });

        it('renders PopupDailyGoalRing and progress status', () => {
            render(<PopupDailyGoalRing todayReviewed={5} dailyGoal={10} progress={0.5} isGoalMet={false} />, container);

            expect(container.querySelector('#daily-goal-count')?.textContent).toBe('5');
            expect(container.querySelector('#daily-goal-target')?.textContent).toBe('10');
            expect(container.querySelector('#daily-goal-status')?.textContent).toContain('5 more to reach goal');
        });

        it('renders PopupStreakBadge', () => {
            render(<PopupStreakBadge currentStreak={7} longestStreak={14} />, container);

            expect(container.querySelector('#streak-days')?.textContent).toBe('7 Days');
            expect(container.querySelector('#longest-streak-days')?.textContent).toBe('14');
        });

        it('renders PopupLevelBadge', () => {
            render(<PopupLevelBadge level={3} levelTitle="Specialist" currentXP={350} nextLevelXP={500} progress={70} />, container);

            expect(container.querySelector('#user-level')?.textContent).toBe('Level 3');
            expect(container.querySelector('#user-title')?.textContent).toBe('Specialist');
            expect(container.querySelector('#user-current-xp')?.textContent).toBe('350');
        });
    });

    describe('PopupNotificationSettings & Warning Banner', () => {
        it('renders warning banner when permission is not granted', () => {
            const onEnable = jest.fn();
            render(<PopupPermissionWarningBanner permission="default" onEnable={onEnable} />, container);

            expect(container.querySelector('#permission-warning-banner')).not.toBeNull();
            (container.querySelector('#enable-notifications-btn') as HTMLElement).click();
            expect(onEnable).toHaveBeenCalled();
        });

        it('renders PopupNotificationSettings options', () => {
            const onToggle = jest.fn();
            render(
                <PopupNotificationSettings
                    enabled={true}
                    interval={120}
                    requireInteraction={false}
                    quietHoursEnabled={true}
                    quietStart="22:00"
                    quietEnd="08:00"
                    badgeEnabled={true}
                    weeklyDigestEnabled={false}
                    onToggleNotifications={onToggle}
                />,
                container
            );

            const notifInput = container.querySelector('#toggle-notifications') as HTMLInputElement;
            expect(notifInput.checked).toBe(true);
        });
    });

    describe('DailyFocusCard', () => {
        it('renders daily focus card with flame SVG icon and gamification wrapper', () => {
            render(<DailyFocusCard />, container);

            const card = container.querySelector('#daily-focus-card');
            expect(card).not.toBeNull();
            expect(card?.classList.contains('activity-focus-card')).toBe(true);

            expect(container.querySelector('.card-title')?.textContent).toBe('Daily Focus & Momentum');

            const flamePath = container.querySelector('#daily-focus-card svg path');
            expect(flamePath?.getAttribute('d')).toContain('M8.5 14.5A2.5 2.5 0 0 0 11 12');

            expect(container.querySelector('#gamification-panel')?.classList.contains('gamification-wrapper')).toBe(true);
        });

        it('displays learning-quality metrics alongside the daily review count ring (TASK-020)', () => {
            render(
                <DailyFocusCard
                    completedToday={5}
                    dailyGoalTarget={10}
                    topicsPracticedToday={3}
                    hardLapsedTackledToday={2}
                />,
                container
            );

            expect(container.querySelector('#learning-quality-metrics')).not.toBeNull();
            expect(container.querySelector('#topics-practiced-today')?.textContent).toBe('3');
            expect(container.querySelector('#hard-lapsed-tackled-today')?.textContent).toBe('2');
            expect(container.textContent).toContain('Topics Practiced Today');
            expect(container.textContent).toContain('Hard/Lapsed Tackled');
        });

        it('computes today learning metrics accurately from cards and historyLog', () => {
            const now = new Date('2026-11-29T14:00:00Z').getTime();
            const cards = [
                {
                    id: 'c1',
                    problemTitle: 'Two Sum',
                    problemUrl: 'https://leetcode.com/problems/two-sum',
                    due: now,
                    stability: 5,
                    difficulty: 4,
                    elapsed_days: 1,
                    scheduled_days: 5,
                    learning_steps: 0,
                    reps: 2,
                    lapses: 0,
                    state: 2,
                    tags: ['Array', 'Hash Table'],
                    historyLog: [{ date: now - 1000, rating: 3, state: 2 }]
                },
                {
                    id: 'c2',
                    problemTitle: 'Word Break',
                    problemUrl: 'https://leetcode.com/problems/word-break',
                    due: now,
                    stability: 1,
                    difficulty: 8,
                    elapsed_days: 1,
                    scheduled_days: 1,
                    learning_steps: 0,
                    reps: 3,
                    lapses: 1,
                    state: 3,
                    tags: ['DP'],
                    historyLog: [{ date: now - 2000, rating: 2, state: 3 }]
                }
            ];

            const metrics = computeTodayLearningMetrics(cards as any, [], now);
            expect(metrics.topicsPracticedToday).toBe(3);
            expect(metrics.hardLapsedTackledToday).toBe(1);
        });
    });

    describe('BentoCommandCenter', () => {
        it('renders Hero, Quad, and Trio tiles and handles action callbacks', () => {
            const onOpenStudyPlan = jest.fn();
            const onOpenPomodoro = jest.fn();
            const onToggleOcclusion = jest.fn();
            const onOpenAnalytics = jest.fn();
            const onOpenForecast = jest.fn();
            const onOpenSummary = jest.fn();
            const onOpenHistory = jest.fn();
            const onOpenHighlights = jest.fn();
            const onOpenColors = jest.fn();
            const onOpenSettings = jest.fn();

            render(
                <BentoCommandCenter
                    onOpenStudyPlan={onOpenStudyPlan}
                    onOpenPomodoro={onOpenPomodoro}
                    onToggleOcclusion={onToggleOcclusion}
                    occlusionEnabled={true}
                    onOpenAnalytics={onOpenAnalytics}
                    onOpenForecast={onOpenForecast}
                    onOpenSummary={onOpenSummary}
                    onOpenHistory={onOpenHistory}
                    onOpenHighlights={onOpenHighlights}
                    onOpenColors={onOpenColors}
                    onOpenSettings={onOpenSettings}
                />,
                container
            );

            expect(container.querySelector('.quick-launchpad-card')).not.toBeNull();
            expect(container.querySelector('.card-title')?.textContent).toBe('Command Center');

            // Hero tier buttons: Exam Mode, Pomodoro, and Occlusion Box all visible
            const studyPlanBtn = container.querySelector('#studyplan-btn') as HTMLElement;
            expect(studyPlanBtn.querySelector('.tile-headline')?.textContent).toBe('Exam Mode');
            studyPlanBtn.click();
            expect(onOpenStudyPlan).toHaveBeenCalledTimes(1);

            const pomodoroBtn = container.querySelector('#pomodoro-btn') as HTMLElement;
            expect(pomodoroBtn.querySelector('.tile-headline')?.textContent).toBe('Pomodoro');
            pomodoroBtn.click();
            expect(onOpenPomodoro).toHaveBeenCalledTimes(1);

            const occlusionBtn = container.querySelector('#occlusion-btn') as HTMLElement;
            expect(occlusionBtn).not.toBeNull();
            expect(occlusionBtn.querySelector('.tile-headline')?.textContent).toBe('Occlusion');
            expect(occlusionBtn.querySelector('.tile-status-badge')?.textContent).toBe('On');
            expect(pomodoroBtn.nextElementSibling).toBe(occlusionBtn);
            expect(occlusionBtn.classList.contains('is-active')).toBe(true);
            expect(occlusionBtn.getAttribute('aria-pressed')).toBe('true');
            occlusionBtn.click();
            expect(onToggleOcclusion).toHaveBeenCalledTimes(1);

            // Quad tier buttons
            (container.querySelector('#analytics-btn') as HTMLElement).click();
            expect(onOpenAnalytics).toHaveBeenCalledTimes(1);

            (container.querySelector('#forecast-btn') as HTMLElement).click();
            expect(onOpenForecast).toHaveBeenCalledTimes(1);

            (container.querySelector('#open-summary-page-btn') as HTMLElement).click();
            expect(onOpenSummary).toHaveBeenCalledTimes(1);

            (container.querySelector('#history-btn') as HTMLElement).click();
            expect(onOpenHistory).toHaveBeenCalledTimes(1);

            // Trio tier buttons
            (container.querySelector('#manage-highlights-btn') as HTMLElement).click();
            expect(onOpenHighlights).toHaveBeenCalledTimes(1);

            (container.querySelector('#open-options-btn') as HTMLElement).click();
            expect(onOpenColors).toHaveBeenCalledTimes(1);

            (container.querySelector('#settings-hub-btn') as HTMLElement).click();
            expect(onOpenSettings).toHaveBeenCalledTimes(1);
        });
    });

    describe('AchievementsModal', () => {
        it('renders modal hidden by default and visible when isOpen=true', () => {
            render(<AchievementsModal isOpen={false} />, container);
            const modal = container.querySelector('#achievements-modal');
            expect(modal?.classList.contains('hide-panel')).toBe(true);

            render(<AchievementsModal isOpen={true} />, container);
            expect(container.querySelector('#achievements-modal')?.classList.contains('hide-panel')).toBe(false);
            expect(container.querySelector('#achievements-modal-title')?.textContent).toContain('Milestones & Records');
            expect(container.querySelector('#achievements-modal-body')).not.toBeNull();
        });

        it('handles close button callback', () => {
            const onClose = jest.fn();
            render(<AchievementsModal isOpen={true} onClose={onClose} />, container);

            (container.querySelector('#close-achievements-btn') as HTMLElement).click();
            expect(onClose).toHaveBeenCalledTimes(1);
        });

        it('renders records and milestones when achievements and records are provided', () => {
            const achievements = [
                { id: 'a1', title: 'First Review', description: 'Complete 1 review', icon: '🌱', unlocked: true }
            ];
            const records = {
                currentStreak: 5,
                longestStreak: 10,
                maxDailyReviews: 25,
                totalReviews: 100,
                totalCards: 50
            };
            render(<AchievementsModal isOpen={true} achievements={achievements} records={records} />, container);
            expect(container.querySelector('.records-card')).not.toBeNull();
            expect(container.querySelector('.achievements-section')).not.toBeNull();
            expect(container.textContent).toContain('Active Streak');
            expect(container.textContent).toContain('First Review');
        });
    });

    describe('PopupApp Root View', () => {
        it('renders full PopupApp layout with all sections and controls', () => {
            render(<PopupApp />, container);

            expect(container.querySelector('#popup-app-container')).not.toBeNull();
            expect(container.querySelector('#confetti-canvas')).not.toBeNull();
            expect(container.querySelector('.header-modern')).not.toBeNull();
            expect(container.querySelector('#user-level-badge')).not.toBeNull();
            expect(container.querySelector('#header-analytics-btn')).not.toBeNull();
            expect(container.querySelector('#theme-toggle-btn')).not.toBeNull();
            expect(container.querySelector('#help-btn')).not.toBeNull();
            expect(container.querySelector('#xp-progress-bar-container')).not.toBeNull();
            expect(container.querySelector('#permission-warning-banner')).not.toBeNull();
            expect(container.querySelector('#rating-prompt-card')).not.toBeNull();
            expect(container.querySelector('.stats-hero')).not.toBeNull();
            expect(container.querySelector('#box-total')).not.toBeNull();
            expect(container.querySelector('#box-due')).not.toBeNull();
            expect(container.querySelector('#box-retention')).not.toBeNull();
            expect(container.querySelector('#popup-interleaved-queue-btn')).not.toBeNull();
            expect(container.querySelector('#daily-focus-card')).not.toBeNull();
            expect(container.querySelector('#activity-charts-card')).not.toBeNull();
            expect(container.querySelector('.heatmap-section')).not.toBeNull();
            expect(container.querySelector('.quick-launchpad-card')).not.toBeNull();
            expect(container.querySelector('#settings-hub-btn')).not.toBeNull();
            expect(container.querySelector('#achievements-modal')).not.toBeNull();
            expect(container.querySelector('.notification-card')).not.toBeNull();
            expect(container.querySelector('.details-card')).not.toBeNull();
            expect(container.querySelector('.static-review-banner')).not.toBeNull();
            expect(container.querySelector('.footer-modern')).not.toBeNull();
        });

        it('shows #site-permission-warning-banner when active tab is a custom whitelisted site missing host permission', async () => {
            (global.chrome as any).tabs = {
                ...(global.chrome as any).tabs,
                query: jest.fn((_q: any, cb: any) => cb([{ id: 42, url: 'https://algomaster.io/learn/dsa/lca' }])),
                reload: jest.fn()
            };
            (global.chrome as any).permissions = {
                contains: jest.fn((_opts: any, cb?: (granted: boolean) => void) => {
                    if (typeof cb === 'function') cb(false);
                    return Promise.resolve(false);
                }),
                request: jest.fn((_opts: any, cb?: (granted: boolean) => void) => {
                    if (typeof cb === 'function') cb(true);
                })
            };
            (global.chrome as any).scripting = {
                getRegisteredContentScripts: jest.fn(() => Promise.resolve([])),
                registerContentScripts: jest.fn(() => Promise.resolve()),
                updateContentScripts: jest.fn(() => Promise.resolve())
            };
            (global.chrome as any).storage.local.get = jest.fn((_keys: any, cb?: any) => {
                const data = {
                    fsrsCards: [],
                    whitelistedWebsites: [
                        { domain: 'algo.monster', isDefault: true },
                        { domain: 'algomaster.io', isDefault: false }
                    ]
                };
                if (typeof cb === 'function') cb(data);
                return Promise.resolve(data);
            });

            render(<PopupApp />, container);
            await new Promise((r) => setTimeout(r, 30));

            const banner = container.querySelector('#site-permission-warning-banner') as HTMLElement;
            expect(banner).not.toBeNull();
            expect(banner.classList.contains('hide-panel')).toBe(false);
            expect(banner.textContent).toContain('algomaster.io');

            const grantBtn = container.querySelector('#grant-site-permission-btn') as HTMLButtonElement;
            expect(grantBtn).not.toBeNull();
            grantBtn.click();
            expect((global.chrome as any).permissions.request).toHaveBeenCalledWith(
                { origins: ['*://*.algomaster.io/*'] },
                expect.any(Function)
            );
        });
    });
});

