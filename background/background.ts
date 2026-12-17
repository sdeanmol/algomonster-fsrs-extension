/**
 * @file Manifest V3 Background Service Worker Engine
 * @module background/background
 * @context Background Service Worker (Manifest V3 lifecycle)
 * @description Central event orchestrator and persistent service worker for the extension.
 * Manages background alarms for due card checking, desktop OS notification scheduling and dispatch,
 * toolbar badge count updates, Pomodoro timer background ticking and state synchronization,
 * SPA URL navigation detection via `chrome.webNavigation`, cross-context runtime messaging,
 * and keyboard shortcut command handling (`chrome.commands`).
 */
import { Logger } from '@common/logger';
import {
    DYNAMIC_SCRIPT_JS,
    DYNAMIC_SCRIPT_CSS,
    DYNAMIC_SCRIPT_RUN_AT,
    buildDynamicScriptConfig,
    getDynamicScriptId,
    hasHostPermission
} from '@common/utils/sitePermissions';
import {
    Card,
    StorageData,
    CURRENT_STORAGE_SCHEMA_VERSION,
    ExtensionMessage,
    MessageResponse,
    NotificationSettings,
    WhitelistedWebsite,
    PomodoroState,
    PomodoroSettings,
    PomodoroStats,
    TagEntry
} from '../types/domain';
import { TagRegistry } from '../features/common/tags/tagRegistry';
import {
    MS_PER_MINUTE,
    MS_PER_DAY,
    MS_PER_WEEK,
    ALARM_DEFAULT_CHECK_INTERVAL_MIN,
    ALARM_DAILY_PERIOD_MIN,
    ALARM_WEEKLY_PERIOD_MIN,
    SNOOZE_DEFAULT_MINUTES,
    DEFAULT_WHITELISTED_WEBSITES,
    DEFAULT_NOTIFICATION_SETTINGS,
    DEFAULT_POMODORO_SETTINGS,
    DEFAULT_POMODORO_STATS
} from '../features/common/constants';
import { BROWSER_CONFIG } from '../features/common/browserConfig';
import { ActionService, CommandActionId } from '../features/common/services/actionService';
import { FsrsScheduler } from '@tracker/scheduler/fsrsScheduler';

(self as unknown as { onerror: (message: string | Event, source?: string, lineno?: number, colno?: number, error?: Error) => boolean }).onerror = function (message: string | Event, source?: string, lineno?: number, colno?: number, error?: Error) {
    try {
        Logger.error('Background', 'Unhandled runtime error', { message, source, lineno, colno, error });
    } catch (err) {
        // Comment: Suppress recursive logging failures during global onerror handler
        console.warn('[AlgoRecall Background] Suppressed error in onerror handler:', err);
    }
    return false;
};

(self as unknown as { onunhandledrejection: (event: PromiseRejectionEvent) => void }).onunhandledrejection = function (event: PromiseRejectionEvent) {
    try {
        Logger.error('Background', 'Unhandled promise rejection', { reason: event?.reason });
    } catch (err) {
        // Comment: Suppress recursive logging failures during unhandled promise rejection handler
        console.warn('[AlgoRecall Background] Suppressed error in onunhandledrejection handler:', err);
    }
};

export type { NotificationSettings, WhitelistedWebsite, PomodoroState, PomodoroSettings, PomodoroStats };

/**
 * Main service worker singleton coordinating background operations, alarms, and badge counters.
 */
export class AlgoRecallBackground {
    /** Active setInterval timer ID for Pomodoro countdown ticking */
    private pomodoroIntervalId: ReturnType<typeof setInterval> | null = null;
    /** Cached action title string to avoid redundant `chrome.action.setTitle` calls */
    private _lastPomodoroTitle: string | null = null;
    /** Cached action badge text string to avoid redundant `chrome.action.setBadgeText` calls */
    private _lastPomodoroBadge: string | null = null;
    /** Cached action badge color string to avoid redundant `chrome.action.setBadgeBackgroundColor` calls */
    private _lastPomodoroColor: string | null = null;
    /** Re-entrancy guard preventing concurrent `checkDueCards` executions */
    private isCheckingDueCards: boolean = false;
    /** Tracks whether an extension update reload was deferred while a Pomodoro timer was running */
    private pendingExtensionUpdate: boolean = false;
    /** Tracks custom domains already notified for missing host permission in this worker session */
    private notifiedMissingPermissionDomains: Set<string> = new Set();

    /**
     * Initializes service worker lifecycle hooks, alarm schedules, and badge state.
     */
    constructor() {
        this.init();
    }

    /**
     * Initializes the service worker listeners and settings.
     * Restores active Pomodoro sessions and recalculates due review badges.
     * @async
     */
    async init(): Promise<void> {
        Logger.info('Background', 'Initializing background service worker...');
        Logger.time('Background', 'Startup');
        try {
            this.bindEvents();
            await this.resumePomodoroBackground();
            await this.updateDueCardsBadge();
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Background', `Failed background initialization: ${errorMessage}`, { err });
            // Comment: Recover gracefully so service worker listeners remain attached
        } finally {
            // Comment: Always end startup timer regardless of init outcome
            Logger.timeEnd('Background', 'Startup');
        }
    }

    /**
     * Binds all Chrome API event listeners for installation, alarms, webNavigation history updates,
     * storage modifications, runtime messages, notification clicks, and command shortcuts.
     * Safari-specific: chrome.alarms and chrome.notifications are guarded by build-time flags.
     * @listens chrome.runtime.onInstalled
     * @listens chrome.alarms.onAlarm
     * @listens chrome.webNavigation.onHistoryStateUpdated
     * @listens chrome.storage.onChanged
     * @listens chrome.runtime.onMessage
     * @listens chrome.notifications.onClicked
     * @listens chrome.commands.onCommand
     */
    bindEvents(): void {
        try {
            chrome.runtime.onInstalled.addListener(this.handleInstalled.bind(this));
            if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onStartup) {
                chrome.runtime.onStartup.addListener(() => {
                    void this.syncDynamicContentScripts();
                });
            }
            if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onUpdateAvailable) {
                chrome.runtime.onUpdateAvailable.addListener(this.handleUpdateAvailable.bind(this));
            }
            // Safari does not support chrome.alarms — skip alarm listener registration.
            if (BROWSER_CONFIG.supportsAlarms) {
                chrome.alarms.onAlarm.addListener(this.handleAlarm.bind(this));
            }
            chrome.webNavigation.onHistoryStateUpdated.addListener(this.handleHistoryStateUpdated.bind(this));
            chrome.storage.onChanged.addListener(this.handleStorageChanged.bind(this));
            chrome.runtime.onMessage.addListener(this.handleMessage.bind(this));
            // Safari does not support chrome.notifications — skip notification click listener.
            if (BROWSER_CONFIG.supportsNotifications) {
                chrome.notifications.onClicked.addListener(this.handleNotificationClicked.bind(this));
            }
            if (typeof chrome !== 'undefined' && chrome.commands && chrome.commands.onCommand) {
                chrome.commands.onCommand.addListener(this.handleCommand.bind(this));
            }
            if (typeof chrome !== 'undefined' && chrome.permissions?.onAdded) {
                chrome.permissions.onAdded.addListener((permissions) => {
                    void this.handlePermissionsAdded(permissions);
                });
            }
            if (typeof chrome !== 'undefined' && chrome.tabs) {
                if (chrome.tabs.onUpdated) {
                    chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
                        if (changeInfo.url || changeInfo.status === 'complete') {
                            void this.checkTabMissingSitePermission(tabId, changeInfo.url || tab?.url);
                        }
                    });
                }
                if (chrome.tabs.onActivated) {
                    chrome.tabs.onActivated.addListener((activeInfo) => {
                        if (typeof chrome.tabs.get === 'function') {
                            chrome.tabs.get(activeInfo.tabId, (tab) => {
                                if (!chrome.runtime?.lastError && tab?.url) {
                                    void this.checkTabMissingSitePermission(activeInfo.tabId, tab.url);
                                }
                            });
                        }
                    });
                }
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Background', `Failed to bind background extension API event listeners: ${errorMessage}`, { err });
            // Comment: Catch listener registration error to prevent constructor failure
        }
    }

    /**
     * Handles keyboard shortcuts dispatched via the `chrome.commands` API.
     * Centralized command dispatcher decoupling actions from the popup lifecycle.
     * @param command - Command name registered in manifest.json.
     * @async
     * @fires chrome.action.setBadgeText
     */
    async handleCommand(command: string): Promise<void> {
        Logger.info('Background', `Received browser keyboard command: ${command}`);
        try {
            if (command === 'check-due-reviews') {
                await this.checkDueCards('manual');
                await this.updateDueCardsBadge();
                return;
            }
            const result = await ActionService.executeAction(command as CommandActionId, {
                background: {
                    checkDueCards: this.checkDueCards.bind(this),
                    updateDueCardsBadge: this.updateDueCardsBadge.bind(this),
                    getDueCardsCount: this.getDueCardsCount.bind(this)
                }
            });
            if (!result.success && result.error) {
                Logger.warn('Background', `Command execution result warning for ${command}: ${result.error}`);
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Background', `Failed to execute command ${command}: ${errorMessage}`, { err });
        }
    }

    /**
     * Merges missing default keys into an existing `NotificationSettings` object without
     * overwriting user-configured preferences.
     */
    private mergeNotificationSettings(existing?: unknown): { merged: NotificationSettings; changed: boolean } {
        const current =
            existing && typeof existing === 'object'
                ? (existing as Partial<NotificationSettings>)
                : undefined;
        const merged: NotificationSettings = { ...DEFAULT_NOTIFICATION_SETTINGS };

        if (current) {
            for (const [key, value] of Object.entries(current)) {
                if (value !== undefined) {
                    (merged as Record<string, unknown>)[key] = value;
                }
            }
        }

        const changed =
            !current ||
            Object.keys(DEFAULT_NOTIFICATION_SETTINGS).some(
                (key) => (current as Record<string, unknown>)[key] === undefined
            );

        return { merged, changed };
    }

    /**
     * Runs an ordered, idempotent, non-destructive storage migration pipeline on extension update.
     * Stamps `schemaVersion` in `chrome.storage.local` without overwriting existing user data.
     * @param previousVersion - Previous extension version string reported by `onInstalled`.
     * @returns The resulting storage schema version.
     */
    async runStorageMigrations(previousVersion?: string): Promise<number> {
        try {
            const storage = (await chrome.storage.local.get(['schemaVersion', 'notificationSettings'])) as StorageData;
            if (chrome.runtime.lastError) {
                Logger.error('Background', `Storage get error in runStorageMigrations: ${chrome.runtime.lastError.message}`, { error: chrome.runtime.lastError });
            }

            let currentVersion = typeof storage.schemaVersion === 'number' ? storage.schemaVersion : 0;

            const migrations: Array<{ targetVersion: number; description: string; migrate: () => Promise<void> }> = [
                {
                    targetVersion: 1,
                    description: 'Backfill missing notificationSettings defaults and initialize schemaVersion',
                    migrate: async () => {
                        const { merged, changed } = this.mergeNotificationSettings(storage.notificationSettings);
                        if (changed) {
                            await chrome.storage.local.set({ notificationSettings: merged });
                            if (chrome.runtime.lastError) {
                                Logger.error('Background', `Storage set error in migration v1: ${chrome.runtime.lastError.message}`, { error: chrome.runtime.lastError });
                            }
                        }
                    }
                }
            ];

            for (const step of migrations) {
                if (step.targetVersion > currentVersion) {
                    Logger.info('Background', `Running storage migration v${step.targetVersion}: ${step.description}`, {
                        previousVersion,
                        fromSchemaVersion: currentVersion
                    });
                    await step.migrate();
                    currentVersion = step.targetVersion;
                    await chrome.storage.local.set({ schemaVersion: currentVersion });
                    if (chrome.runtime.lastError) {
                        Logger.error('Background', `Storage set error stamping schemaVersion ${currentVersion}: ${chrome.runtime.lastError.message}`, { error: chrome.runtime.lastError });
                    }
                }
            }

            if (currentVersion < CURRENT_STORAGE_SCHEMA_VERSION) {
                currentVersion = CURRENT_STORAGE_SCHEMA_VERSION;
                await chrome.storage.local.set({ schemaVersion: currentVersion });
            }

            return currentVersion;
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Background', `Error running storage migrations: ${errorMessage}`, { previousVersion, err });
            return 0;
        }
    }

    /**
     * Re-syncs dynamically registered `site-*` content scripts on update if their
     * bundle paths or injection options drifted from the current release.
     */
    async syncDynamicContentScripts(): Promise<void> {
        try {
            const scriptingApi = typeof chrome !== 'undefined' ? (chrome as unknown as {
                scripting?: {
                    getRegisteredContentScripts?: () => Promise<Array<{
                        id: string;
                        matches?: string[];
                        js?: string[];
                        css?: string[];
                        runAt?: string;
                        allFrames?: boolean;
                    }>>;
                    registerContentScripts?: (scripts: Array<{
                        id: string;
                        matches?: string[];
                        js?: string[];
                        css?: string[];
                        runAt?: string;
                        allFrames?: boolean;
                    }>) => Promise<void>;
                    updateContentScripts?: (scripts: Array<{
                        id: string;
                        matches?: string[];
                        js?: string[];
                        css?: string[];
                        runAt?: string;
                        allFrames?: boolean;
                    }>) => Promise<void>;
                };
            }).scripting : undefined;

            if (
                !scriptingApi ||
                typeof scriptingApi.getRegisteredContentScripts !== 'function'
            ) {
                return;
            }

            const expectedJs = [...DYNAMIC_SCRIPT_JS];
            const expectedCss = [...DYNAMIC_SCRIPT_CSS];
            const expectedRunAt = DYNAMIC_SCRIPT_RUN_AT;
            const expectedAllFrames = true;

            const arraysEqual = (a?: string[], b?: string[]): boolean =>
                Array.isArray(a) &&
                Array.isArray(b) &&
                a.length === b.length &&
                a.every((val, idx) => val === b[idx]);

            const registeredRaw = await scriptingApi.getRegisteredContentScripts();
            const registered = Array.isArray(registeredRaw) ? registeredRaw : [];

            const drifted = registered.filter(
                (script) =>
                    typeof script.id === 'string' &&
                    script.id.startsWith('site-') &&
                    (!arraysEqual(script.js, expectedJs) ||
                        !arraysEqual(script.css, expectedCss) ||
                        script.runAt !== expectedRunAt ||
                        script.allFrames !== expectedAllFrames)
            );

            if (drifted.length > 0 && typeof scriptingApi.updateContentScripts === 'function') {
                await scriptingApi.updateContentScripts(
                    drifted.map((script) => ({
                        id: script.id,
                        matches: script.matches,
                        js: expectedJs,
                        css: expectedCss,
                        runAt: expectedRunAt,
                        allFrames: expectedAllFrames
                    }))
                );
                Logger.info('Background', `Re-synced ${drifted.length} dynamic content script(s) on update.`);
            }

            if (typeof scriptingApi.registerContentScripts === 'function' && chrome.storage?.local) {
                const storageData = (await chrome.storage.local.get(['whitelistedWebsites'])) as StorageData;
                const sites = Array.isArray(storageData?.whitelistedWebsites) ? storageData.whitelistedWebsites : [];
                const defaultDomains = new Set(DEFAULT_WHITELISTED_WEBSITES.map((s) => s.domain));
                const registeredIds = new Set(registered.map((s) => s.id));

                const missingToRegister: Array<ReturnType<typeof buildDynamicScriptConfig>> = [];

                for (const site of sites) {
                    if (!site || typeof site.domain !== 'string' || !site.domain || site.isDefault || defaultDomains.has(site.domain)) {
                        continue;
                    }
                    const scriptId = getDynamicScriptId(site.domain);
                    if (registeredIds.has(scriptId)) {
                        continue;
                    }
                    if (await hasHostPermission(site.domain)) {
                        registeredIds.add(scriptId);
                        missingToRegister.push(buildDynamicScriptConfig(site.domain));
                    } else {
                        Logger.error(
                            'Background',
                            `Host permission missing for whitelisted domain "${site.domain}". Dynamic content script cannot be registered until granted via Popup or Websites page.`,
                            { domain: site.domain }
                        );
                    }
                }

                if (missingToRegister.length > 0) {
                    await scriptingApi.registerContentScripts(missingToRegister);
                    Logger.info('Background', `Registered ${missingToRegister.length} missing dynamic content script(s).`);
                }
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.warn('Background', `Failed to re-sync dynamic content scripts: ${errorMessage}`, { err });
        }
    }

    /**
     * Reloads the extension runtime to apply a pending update once safe to do so.
     */
    private applyPendingUpdateReload(): void {
        this.pendingExtensionUpdate = false;
        try {
            const runtimeApi = typeof chrome !== 'undefined' ? (chrome.runtime as unknown as { reload?: () => void }) : undefined;
            if (runtimeApi && typeof runtimeApi.reload === 'function') {
                runtimeApi.reload();
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Background', `Failed to reload extension for pending update: ${errorMessage}`, { err });
        }
    }

    /**
     * Handles `chrome.runtime.onUpdateAvailable` events.
     * Reloads immediately unless a Pomodoro session is actively running, in which case
     * reload is deferred until the Pomodoro timer pauses, resets, skips, or completes.
     * @param details - Optional update metadata containing the incoming version.
     */
    async handleUpdateAvailable(details?: { version?: string }): Promise<void> {
        try {
            Logger.info('Background', 'Extension update available', { version: details?.version });
            const result = (await chrome.storage.local.get(['pomodoroState'])) as { pomodoroState?: PomodoroState };
            if (chrome.runtime.lastError) {
                Logger.error('Background', `Storage get error in handleUpdateAvailable: ${chrome.runtime.lastError.message}`, { error: chrome.runtime.lastError });
            }

            if (result?.pomodoroState?.state === 'running') {
                this.pendingExtensionUpdate = true;
                Logger.info('Background', 'Deferring extension update reload while Pomodoro timer is running.');
                return;
            }

            this.applyPendingUpdateReload();
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Background', `Error handling onUpdateAvailable: ${errorMessage}`, { details, err });
        }
    }

    /**
     * Handles extension installation or update lifecycle events.
     * Seeds/merges default notification preferences, runs versioned storage migrations on update,
     * sets up alarm schedules, and displays the welcome walkthrough page on fresh install only.
     * @param details - Details of install event.
     * @async
     * @fires chrome.storage.local.set
     * @fires chrome.tabs.create
     */
    async handleInstalled(details?: chrome.runtime.InstalledDetails): Promise<void> {
        try {
            // Initialize or backfill missing default notification settings without overwriting user preferences
            const result = await chrome.storage.local.get(['notificationSettings', 'schemaVersion']);
            if (chrome.runtime.lastError) {
                Logger.error('Background', `Storage get error in handleInstalled: ${chrome.runtime.lastError.message}`, { error: chrome.runtime.lastError });
            }
            const { merged: settings, changed } = this.mergeNotificationSettings(result.notificationSettings);
            if (changed) {
                await chrome.storage.local.set({ notificationSettings: settings });
                if (chrome.runtime.lastError) {
                    Logger.error('Background', `Storage set error in handleInstalled: ${chrome.runtime.lastError.message}`, { error: chrome.runtime.lastError });
                }
            }

            await this.setupAlarm();
            await this.setupWeeklySummaryAlarm();
            await this.setupDailyNudgeAlarm();
            Logger.debug('Background', `Extension installed/updated. Reason: ${details ? details.reason : 'unknown'}`);

            if (details?.reason === 'install') {
                if (typeof result.schemaVersion !== 'number') {
                    await chrome.storage.local.set({ schemaVersion: CURRENT_STORAGE_SCHEMA_VERSION });
                }
                chrome.tabs.create({ url: chrome.runtime.getURL('features/common/welcome/welcome.html') });
            } else if (details?.reason === 'update') {
                await this.runStorageMigrations(details.previousVersion);
                await this.syncDynamicContentScripts();
            } else {
                this.dispatchSystemNotification(
                    'test-install',
                    'AlgoRecall Active 🧠',
                    'Notifications are working! You will be alerted when reviews are due.',
                    2,
                    settings.requireInteraction !== false
                );
            }

            await this.checkDueCards();
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Background', `Error in handleInstalled: ${errorMessage}`, { details, err });
            // Comment: Non-fatal error during install setup, background worker remains active
        }
    }

    /**
     * Handles incoming background alarm trigger events for review checking, weekly digest,
     * daily nudge, and Pomodoro cycle completions.
     * @param alarm - Fired alarm details.
     */
    handleAlarm(alarm: chrome.alarms.Alarm): void {
        try {
            if (!alarm || !alarm.name) return;
            if (alarm.name === 'checkFsrsReviews' || alarm.name === 'snoozeFsrsReviews' || alarm.name === 'smartReviewSchedule') {
                this.checkDueCards(alarm.name);
            } else if (alarm.name === 'weeklySummary') {
                this.handleWeeklySummary();
            } else if (alarm.name === 'dailyNudge') {
                this.handleDailyNudge();
            } else if (alarm.name === 'pomodoroEnd') {
                this.handlePomodoroEnd();
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Background', `Error handling background alarm '${alarm?.name}': ${errorMessage}`, { alarm, err });
            // Comment: Recover gracefully on alarm execution failure to maintain service worker longevity
        }
    }

    /**
     * Handles single page application (SPA) client-side history updates via `webNavigation.onHistoryStateUpdated`.
     * Relays `spa_url_changed` runtime messages to the active tab to restore highlight overlays and launcher widgets.
     * @param details - Navigation history update details.
     * @fires chrome.tabs.sendMessage
     */
    handleHistoryStateUpdated(details: chrome.webNavigation.WebNavigationSourceCallbackDetails): void {
        try {
            if (!details || typeof details.tabId !== 'number') return;
            Logger.debug('Background', `History state updated for tab ${details.tabId}`, { url: details.url });
            chrome.tabs.sendMessage(details.tabId, {
                action: "spa_url_changed",
                url: details.url
            }).catch((err) => {
                // Comment: Non-blocking tab message failure catch (e.g., non-whitelisted site or script not injected yet)
                Logger.debug('Background', `Failed to send spa_url_changed to tab ${details.tabId}: script not injected or non-whitelisted site.`, { tabId: details.tabId, err });
            });
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Background', `Error in handleHistoryStateUpdated: ${errorMessage}`, { details, err });
            // Comment: Recover from history state update routing error
        }
    }

    /**
     * Reads user configurations from storage and schedules or reschedules review check alarms.
     * No-op on Safari — `chrome.alarms` is not supported in Safari Web Extensions.
     * @async
     * @fires chrome.alarms.create
     * @fires chrome.alarms.clear
     */
    async setupAlarm(): Promise<void> {
        // Safari does not support chrome.alarms.
        if (!BROWSER_CONFIG.supportsAlarms) {
            Logger.info('Background', 'Skipping alarm setup — chrome.alarms is not supported on this platform.');
            return;
        }
        try {
            const result = await chrome.storage.local.get(['notificationSettings', 'fsrsActivity']);
            if (chrome.runtime.lastError) {
                Logger.error('Background', `Storage get error in setupAlarm: ${chrome.runtime.lastError.message}`, { error: chrome.runtime.lastError });
            }
            const settings: NotificationSettings = result.notificationSettings || { ...DEFAULT_NOTIFICATION_SETTINGS };

            await chrome.alarms.clear('checkFsrsReviews');
            await chrome.alarms.clear('snoozeFsrsReviews');
            await chrome.alarms.clear('smartReviewSchedule');

            if (settings.enabled) {
                const interval = parseInt(settings.frequency || String(ALARM_DEFAULT_CHECK_INTERVAL_MIN), 10);
                if (!isNaN(interval) && interval > 0) {
                    chrome.alarms.create('checkFsrsReviews', { delayInMinutes: interval, periodInMinutes: interval });
                    Logger.info('Background', `Scheduled checkFsrsReviews alarm every ${interval} minutes.`);
                } else {
                    // If frequency is invalid, fall back to default interval
                    chrome.alarms.create('checkFsrsReviews', { delayInMinutes: ALARM_DEFAULT_CHECK_INTERVAL_MIN, periodInMinutes: ALARM_DEFAULT_CHECK_INTERVAL_MIN });
                    Logger.info('Background', `Scheduled checkFsrsReviews alarm every ${ALARM_DEFAULT_CHECK_INTERVAL_MIN} minutes (fallback).`);
                }

                // R8.1 Smart Scheduling: Also schedule a daily check at their most active study hour
                const now = new Date();
                const smartTarget = new Date(now);
                smartTarget.setHours(17, 0, 0, 0);
                if (smartTarget <= now) smartTarget.setDate(smartTarget.getDate() + 1);

                const delayInMinutes = Math.max(1, Math.ceil((smartTarget.getTime() - now.getTime()) / MS_PER_MINUTE));
                chrome.alarms.create('smartReviewSchedule', { delayInMinutes, periodInMinutes: ALARM_DAILY_PERIOD_MIN });
                Logger.info('Background', `Scheduled smartReviewSchedule alarm daily at 17:00.`);

            } else {
                Logger.info('Background', `Notifications are disabled, cleared review alarms.`);
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Background', `Failed to set up alarms: ${errorMessage}`, { err });
            // Comment: Non-fatal error during alarm scheduling, service worker continues running
        }
    }

    /**
     * Sets up the weekly study digest summary alarm.
     * Fires recurringly every Monday at 9:00 AM local time.
     * No-op on Safari — chrome.alarms is not supported.
     * @async
     * @fires chrome.alarms.create
     */
    async setupWeeklySummaryAlarm(): Promise<void> {
        if (!BROWSER_CONFIG.supportsAlarms) return;
        try {
            const result = await chrome.storage.local.get(['weeklySummaryEnabled']);
            if (chrome.runtime.lastError) {
                Logger.error('Background', `Storage get error in setupWeeklySummaryAlarm: ${chrome.runtime.lastError.message}`, { error: chrome.runtime.lastError });
            }
            const enabled = result.weeklySummaryEnabled !== false; // Default true

            await chrome.alarms.clear('weeklySummary');

            if (enabled) {
                // Calculate minutes until next Monday 9:00 AM
                const now = new Date();
                const target = new Date(now);

                // Find next Monday
                const dayOfWeek = now.getDay(); // 0=Sun, 1=Mon, ..., 6=Sat
                let daysUntilMonday = (1 - dayOfWeek + 7) % 7;
                if (daysUntilMonday === 0) {
                    // If today is Monday, check if we're past 9am
                    if (now.getHours() >= 9) {
                        daysUntilMonday = 7; // Next Monday
                    }
                }

                target.setDate(target.getDate() + daysUntilMonday);
                target.setHours(9, 0, 0, 0);

                const delayMs = target.getTime() - now.getTime();
                const delayMinutes = Math.max(1, Math.ceil(delayMs / MS_PER_MINUTE));

                chrome.alarms.create('weeklySummary', {
                    delayInMinutes: delayMinutes,
                    periodInMinutes: ALARM_WEEKLY_PERIOD_MIN
                });
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Background', `Failed to set up weekly summary alarm: ${errorMessage}`, { err });
            // Comment: Catch weekly summary alarm configuration error gracefully
        }
    }

    /**
     * Sets up the daily review reminder nudge alarm firing every day at 8:00 PM (20:00).
     * No-op on Safari — chrome.alarms is not supported.
     * @async
     * @fires chrome.alarms.create
     */
    async setupDailyNudgeAlarm(): Promise<void> {
        if (!BROWSER_CONFIG.supportsAlarms) return;
        try {
            await chrome.alarms.clear('dailyNudge');
            const now = new Date();
            const target = new Date(now);
            target.setHours(20, 0, 0, 0);
            if (target <= now) {
                target.setDate(target.getDate() + 1);
            }
            const delayInMinutes = Math.max(1, Math.ceil((target.getTime() - now.getTime()) / MS_PER_MINUTE));
            chrome.alarms.create('dailyNudge', { delayInMinutes, periodInMinutes: ALARM_DAILY_PERIOD_MIN });
            Logger.info('Background', `Scheduled dailyNudge alarm at 20:00.`);
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Background', `Failed to set up daily nudge alarm: ${errorMessage}`, { err });
            // Comment: Non-fatal error in daily nudge alarm setup
        }
    }

    /**
     * Monitors `chrome.storage.onChanged` events to dynamically reschedule alarms and update badge counters.
     * @param changes - Key differences map.
     * @param areaName - Storage area name ('local' | 'sync').
     * @async
     */
    async handleStorageChanged(changes: { [key: string]: chrome.storage.StorageChange }, areaName: string): Promise<void> {
        try {
            if (areaName === 'local' && changes.notificationSettings) {
                await this.setupAlarm();
                await this.updateDueCardsBadge();
            }
            if (areaName === 'local' && changes.weeklySummaryEnabled) {
                await this.setupWeeklySummaryAlarm();
            }
            if (areaName === 'local' && changes.fsrsCards) {
                await this.updateDueCardsBadge();
            }
            if (areaName === 'local' && changes.pomodoroState && this.pendingExtensionUpdate) {
                const nextPomodoroState = changes.pomodoroState.newValue as PomodoroState | undefined;
                if (nextPomodoroState?.state !== 'running') {
                    this.applyPendingUpdateReload();
                }
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Background', `Error handling storage change: ${errorMessage}`, { changes, areaName, err });
            // Comment: Recover gracefully from storage change handler failure
        }
    }

    /**
     * Coordinates background script runtime communication channels, dispatching commands
     * for due card checks, notification testing, fullscreen editors, snooze timers, and Pomodoro states.
     * @param message - Received payload object.
     * @param sender - Messaging sender metadata.
     * @param sendResponse - Callback for routing replies asynchronously.
     * @returns True if asynchronous response will be delivered via `sendResponse`.
     */
    handleMessage(message: ExtensionMessage, sender: chrome.runtime.MessageSender, sendResponse: (response?: MessageResponse) => void): boolean | void {
        if (!message || typeof message !== 'object') {
            return false;
        }
        Logger.debug('Background', `Received message: ${message.action}`, { senderId: sender.id, tabId: sender.tab?.id });

        if (message.action === 'check_due_cards_now') {
            (async () => {
                try {
                    await this.checkDueCards('manual');
                    const badgeDueCount = (await this.updateDueCardsBadge()) || 0;
                    let dueCount = badgeDueCount;
                    if (dueCount === 0) {
                        dueCount = await this.getDueCardsCount();
                    }
                    sendResponse({ success: true, dueCount });
                } catch (err) {
                    const errorMessage = err instanceof Error ? err.message : String(err);
                    Logger.error('Background', `Error in check_due_cards_now: ${errorMessage}`, { err });
                    sendResponse({ success: false, error: errorMessage });
                }
            })();
            return true;
        }

        if (message.action === 'test_notification') {
            (async () => {
                let success = false;
                let errorMessage: string | undefined;
                try {
                    this.checkDueCards('test');
                    await this.showTestNotification();
                    success = true;
                } catch (err) {
                    errorMessage = err instanceof Error ? err.message : String(err);
                    Logger.error('Background', `Error processing test_notification: ${errorMessage}`, { message, err });
                    // Comment: Recover gracefully by returning error response to client tab
                } finally {
                    // Comment: Guarantee sendResponse call to prevent hanging runtime messaging channel
                    sendResponse(success ? { success: true } : { success: false, error: errorMessage });
                }
            })();
            return true; // Keep message channel open for async response
        }

        if (message.action === 'open_fullscreen_editor') {
            try {
                let targetUrl = 'features/tracker/editor/editor.html?url=' + encodeURIComponent((message.url as string) || '');
                if (message.cardId) {
                    targetUrl += '&cardId=' + encodeURIComponent((message.cardId as string) || '');
                }
                if (message.isDraft) {
                    targetUrl += '&mode=draft';
                }
                if (message.draftKey) {
                    targetUrl += '&draftKey=' + encodeURIComponent(String(message.draftKey));
                }
                chrome.tabs.create({ url: chrome.runtime.getURL(targetUrl) });
                sendResponse({ success: true });
            } catch (err) {
                const errorMessage = err instanceof Error ? err.message : String(err);
                Logger.error('Background', `Error in open_fullscreen_editor: ${errorMessage}`, { message, err });
                sendResponse({ success: false, error: errorMessage });
            }
            return true;
        }

        if (message.action === 'snooze_notification') {
            try {
                if (BROWSER_CONFIG.supportsAlarms) {
                    const minutes = message.minutes || SNOOZE_DEFAULT_MINUTES;
                    chrome.alarms.create('snoozeFsrsReviews', { delayInMinutes: minutes });
                }
                sendResponse({ success: true });
            } catch (err) {
                const errorMessage = err instanceof Error ? err.message : String(err);
                Logger.error('Background', `Error in snooze_notification: ${errorMessage}`, { message, err });
                sendResponse({ success: false, error: errorMessage });
            }
            return true;
        }

        // R3.6: Toggle weekly summary alarm
        if (message.action === 'toggle_weekly_summary') {
            (async () => {
                let success = false;
                let errorMessage: string | undefined;
                try {
                    await this.setupWeeklySummaryAlarm();
                    success = true;
                } catch (err) {
                    errorMessage = err instanceof Error ? err.message : String(err);
                    Logger.error('Background', `Error toggling weekly summary: ${errorMessage}`, { message, err });
                    // Comment: Return error payload to caller without failing SW execution
                } finally {
                    // Comment: Guarantee sendResponse execution in finally block
                    sendResponse(success ? { success: true } : { success: false, error: errorMessage });
                }
            })();
            return true;
        }

        if (message.action === 'test_summary_notification') {
            (async () => {
                let success = false;
                let errorMessage: string | undefined;
                try {
                    await this.handleWeeklySummary(true);
                    success = true;
                } catch (err) {
                    errorMessage = err instanceof Error ? err.message : String(err);
                    Logger.error('Background', `Error processing test_summary_notification: ${errorMessage}`, { message, err });
                } finally {
                    sendResponse(success ? { success: true } : { success: false, error: errorMessage });
                }
            })();
            return true;
        }

        if (message.action === 'pomodoro_action') {
            (async () => {
                let success = false;
                let errorMessage: string | undefined;
                try {
                    await this.handlePomodoroAction(message.payload as { command: string; state: PomodoroState });
                    success = true;
                } catch (err) {
                    errorMessage = err instanceof Error ? err.message : String(err);
                    Logger.error('Background', `Error handling pomodoro_action: ${errorMessage}`, { message, err });
                    // Comment: Return error status to pomodoro UI tab
                } finally {
                    // Comment: Always reply to caller to close messaging channel
                    sendResponse(success ? { success: true } : { success: false, error: errorMessage });
                }
            })();
            return true;
        }

        return false;
    }

    /**
     * Triggers a test notification. Attempts to deliver an in-page DOM alert inside the active tab
     * if it matches whitelisted coding domains; otherwise, triggers a standard system tray OS notification.
     * @async
     * @fires chrome.tabs.query
     * @fires chrome.tabs.sendMessage
     * @fires chrome.notifications.create
     */
    async showTestNotification(): Promise<void> {
        const result = await chrome.storage.local.get(['notificationSettings']);
        if (chrome.runtime.lastError) {
            Logger.error('Background', `Storage get error in showTestNotification: ${chrome.runtime.lastError.message}`, { error: chrome.runtime.lastError });
        }
        const settings: NotificationSettings = result.notificationSettings || { ...DEFAULT_NOTIFICATION_SETTINGS };

        return new Promise<void>((resolve) => {
            try {
                chrome.tabs.query({ active: true, currentWindow: true }, (tabs: chrome.tabs.Tab[]) => {
                    try {
                        if (chrome.runtime.lastError) {
                            Logger.error('Background', `Tabs query error in showTestNotification: ${chrome.runtime.lastError.message}`, { error: chrome.runtime.lastError });
                        }
                        let handledInPage = false;
                        if (tabs && tabs[0] && tabs[0].id) {
                            const tab = tabs[0];
                            const isMatching = tab.url && (tab.url.includes('algo.monster') || tab.url.includes('systemdesignschool.io'));
                            if (isMatching && tab.id !== undefined) {
                                chrome.tabs.sendMessage(tab.id, {
                                    action: 'show_custom_notification',
                                    title: '🔔 Notification Test',
                                    message: `This is a test. Reviews check every ${settings.frequency} minutes.`,
                                    type: 'test'
                                }, (response?: MessageResponse) => {
                                    try {
                                        if (chrome.runtime.lastError || !response || !response.success) {
                                            this.createSystemTestNotification(settings);
                                        }
                                    } catch (err) {
                                        // Comment: Fallback to system notification on custom notification message error
                                        const errorMessage = err instanceof Error ? err.message : String(err);
                                        Logger.error('Background', `Error in test notification message callback: ${errorMessage}`, { err });
                                        this.createSystemTestNotification(settings);
                                    }
                                });
                                handledInPage = true;
                            }
                        }
                        if (!handledInPage) {
                            this.createSystemTestNotification(settings);
                        }
                    } catch (queryCallbackErr) {
                        // Comment: Safe recovery inside tabs query callback
                        const errorMessage = queryCallbackErr instanceof Error ? queryCallbackErr.message : String(queryCallbackErr);
                        Logger.error('Background', `Error in tabs query callback for showTestNotification: ${errorMessage}`, { queryCallbackErr });
                        this.createSystemTestNotification(settings);
                    } finally {
                        // Comment: Resolve promise once tabs query callback completes
                        resolve();
                    }
                });
            } catch (err) {
                // Comment: Safe recovery if chrome.tabs.query throws synchronously
                const errorMessage = err instanceof Error ? err.message : String(err);
                Logger.error('Background', `Failed to query tabs for showTestNotification: ${errorMessage}`, { err });
                this.createSystemTestNotification(settings);
                resolve();
            }
        });
    }

    /**
     * Helper to create and clear system tray notifications securely.
     * No-op on Safari — chrome.notifications is not supported in Safari Web Extensions.
     * @param id - Notification identifier.
     * @param title - Notification banner title.
     * @param message - Notification description message.
     * @param priority - Priority level integer.
     * @param requireInteraction - Whether user dismissal is required.
     * @fires chrome.notifications.clear
     * @fires chrome.notifications.create
     */
    private dispatchSystemNotification(
        id: string,
        title: string,
        message: string,
        priority: number,
        requireInteraction: boolean
    ): void {
        // Safari does not support chrome.notifications — skip silently.
        if (!BROWSER_CONFIG.supportsNotifications) {
            Logger.info('Background', `Skipping notification '${id}' — chrome.notifications is not supported on this platform.`);
            return;
        }
        try {
            chrome.notifications.clear(id, () => {
                try {
                    if (chrome.runtime.lastError) {
                        const errorMessage = chrome.runtime.lastError.message || String(chrome.runtime.lastError);
                        Logger.error('Background', `Error clearing notification ${id}: ${errorMessage}`, { error: chrome.runtime.lastError });
                    }
                    chrome.notifications.create(id, {
                        type: 'basic',
                        iconUrl: '../icons/icon.png',
                        title,
                        message,
                        priority,
                        requireInteraction
                    }, (createdId) => {
                        try {
                            if (chrome.runtime.lastError) {
                                const errorMessage = chrome.runtime.lastError.message || String(chrome.runtime.lastError);
                                Logger.error('Background', `Notification ${id} Error: ${errorMessage}`, { error: chrome.runtime.lastError });
                            } else {
                                Logger.debug('Background', `Notification sent with ID: ${createdId}`);
                            }
                        } catch (createErr) {
                            const errorMessage = createErr instanceof Error ? createErr.message : String(createErr);
                            Logger.error('Background', `Error in notification ${id} create callback: ${errorMessage}`, { createErr });
                        }
                    });
                } catch (clearErr) {
                    const errorMessage = clearErr instanceof Error ? clearErr.message : String(clearErr);
                    Logger.error('Background', `Error handling notification ${id} clear callback: ${errorMessage}`, { clearErr });
                }
            });
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Background', `Failed to create system notification ${id}: ${errorMessage}`, { err });
        }
    }

    /**
     * Generates and triggers a standard Google Chrome system tray test notification.
     * @param settings - Active notification configurations.
     */
    createSystemTestNotification(settings: NotificationSettings): void {
        this.dispatchSystemNotification(
            'algo-test-notification',
            '🔔 Notification Test',
            `This is a test. Reviews will check every ${settings.frequency} minutes.`,
            parseInt(settings.priority || '2', 10) || 2,
            settings.requireInteraction !== false
        );
    }

    /**
     * Queries the list of scheduled cards in storage, filters due items, and prompts the user.
     * Delivers alerts either through an in-page notification frame or a native system notification.
     * Respects quiet hours and throttle intervals.
     * @param source - Optional caller trigger source name (e.g. 'manual', 'snoozeFsrsReviews').
     * @async
     * @fires chrome.storage.local.get
     * @fires chrome.tabs.query
     * @fires chrome.tabs.sendMessage
     */
    async checkDueCards(source?: string): Promise<void> {
        if (this.isCheckingDueCards) {
            Logger.debug('Background', 'checkDueCards is already running, skipping duplicate invocation.');
            return;
        }
        this.isCheckingDueCards = true;
        try {
            const result = (await chrome.storage.local.get(['fsrsCards', 'tagRegistry', 'notificationSettings', 'whitelistedWebsites', 'lastNotificationTime', 'fsrsGlobalParams'])) as StorageData & {
                notificationSettings?: NotificationSettings;
                whitelistedWebsites?: WhitelistedWebsite[];
                lastNotificationTime?: number;
            };
            if (chrome.runtime.lastError) {
                Logger.error('Background', `Storage get error in checkDueCards: ${chrome.runtime.lastError.message}`, { error: chrome.runtime.lastError });
            }
            const settings: NotificationSettings = result.notificationSettings || { ...DEFAULT_NOTIFICATION_SETTINGS };
            const whitelistedWebsites: WhitelistedWebsite[] = result.whitelistedWebsites || DEFAULT_WHITELISTED_WEBSITES;

            // Enforce minimum interval to bypass MV3 alarm bugs (like frequent re-triggering upon wake-up)
            // Allow explicit 'snoozeFsrsReviews', 'test', and 'manual' sources to bypass this throttle
            if (source !== 'snoozeFsrsReviews' && source !== 'test' && source !== 'manual') {
                const interval = parseInt(settings.frequency || String(ALARM_DEFAULT_CHECK_INTERVAL_MIN), 10);
                const lastCheck = result.lastNotificationTime || 0;
                const now = Date.now();
                // 1-minute buffer to account for alarm timing drift
                if (now - lastCheck < (interval * 60000) - 60000) {
                    Logger.info('Background', `Skipping checkDueCards; interval of ${interval} minutes has not passed yet. Source: ${source}`);
                    return;
                }
            }

            // If notifications are disabled, do not notify
            if (settings.enabled === false) return;

            // R8.3 Quiet hours check
            if (settings.quietHoursEnabled) {
                const startStr = settings.quietHoursStart || '23:00';
                const endStr = settings.quietHoursEnd || '07:00';
                const nowTime = new Date();
                const currentHour = nowTime.getHours();
                const currentMinute = nowTime.getMinutes();
                const currentTotal = currentHour * 60 + currentMinute;

                const [startH, startM] = startStr.split(':').map(Number);
                const startTotal = startH * 60 + startM;

                const [endH, endM] = endStr.split(':').map(Number);
                const endTotal = endH * 60 + endM;

                if (startTotal <= endTotal) {
                    if (currentTotal >= startTotal && currentTotal < endTotal) {
                        Logger.debug('Background', 'Quiet hours active. Suppressing review notification.');
                        return;
                    }
                } else {
                    // Crosses midnight
                    if (currentTotal >= startTotal || currentTotal < endTotal) {
                        Logger.debug('Background', 'Quiet hours active (crosses midnight). Suppressing review notification.');
                        return;
                    }
                }
            }

            if (!result.fsrsCards || result.fsrsCards.length === 0) return;
            const now = Date.now();
            const dueCards = result.fsrsCards.filter((c: Card) => c.due <= now);

            if (dueCards.length > 0) {
                // R8.2: Notification grouping by tags
                const tagRegistry: TagEntry[] = Array.isArray(result.tagRegistry) ? result.tagRegistry : [];
                const tagCounts: Record<string, number> = {};
                dueCards.forEach((c: Card) => {
                    if (c.tags && c.tags.length > 0) {
                        const resolvedTags = tagRegistry.length > 0 ? TagRegistry.hydrate(c.tags, tagRegistry) : c.tags;
                        resolvedTags.forEach((t: string) => {
                            tagCounts[t] = (tagCounts[t] || 0) + 1;
                        });
                    } else {
                        tagCounts['Untagged'] = (tagCounts['Untagged'] || 0) + 1;
                    }
                });
                const tagStrs = Object.entries(tagCounts)
                    .sort((a, b) => b[1] - a[1]) // highest count first
                    .slice(0, 3) // top 3 tags
                    .map(([tag, count]) => `${count} ${tag}`);

                const scheduler = new FsrsScheduler(result.fsrsGlobalParams || null);
                let optimalWindowCount = 0;
                for (const c of dueCards) {
                    const retrievability = scheduler.getRetrievability(c, now);
                    if (retrievability >= 0.80 && retrievability <= 0.92) {
                        optimalWindowCount++;
                    }
                }

                const optimalSuffix = optimalWindowCount > 0
                    ? ` (${optimalWindowCount} in optimal 80–92% recall window)`
                    : '';
                const groupMessage = (tagStrs.length > 0
                    ? `You have ${tagStrs.join(', ')} patterns ready for review.`
                    : `You have ${dueCards.length} pattern(s) ready for review.`) + optimalSuffix;

                // Record the time of this notification to enforce intervals across MV3 service worker restarts
                await chrome.storage.local.set({ lastNotificationTime: Date.now() });

                this.dispatchReviewNotification(dueCards.length, groupMessage, settings, whitelistedWebsites);
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Background', `Error checking due cards: ${errorMessage}`, { err });
            // Comment: Non-fatal error during due card check, background worker recovers cleanly
        } finally {
            this.isCheckingDueCards = false;
            await this.updateDueCardsBadge();
        }
    }

    /**
     * Calculates the number of cards currently due for review.
     * Evaluates actual card due dates independent of whether toolbar badge is enabled.
     * @returns Number of cards currently due.
     * @async
     */
    async getDueCardsCount(): Promise<number> {
        if (typeof chrome === 'undefined' || !chrome.storage?.local) return 0;
        const result = (await chrome.storage.local.get(['fsrsCards'])) as { fsrsCards?: Card[] };
        const cards = result.fsrsCards || [];
        const now = Date.now();
        return cards.filter((c: Card) => {
            const due = typeof c.due === 'number' ? c.due : new Date(c.due).getTime();
            return !isNaN(due) && due <= now;
        }).length;
    }

    /**
     * Updates the extension action icon badge to reflect current due reviews.
     * Yields to active Pomodoro sessions when running.
     * @returns Number of cards currently due.
     * @async
     * @fires chrome.action.setBadgeText
     * @fires chrome.action.setBadgeBackgroundColor
     * @fires chrome.action.setTitle
     */
    async updateDueCardsBadge(): Promise<number> {
        try {
            if (typeof chrome === 'undefined' || !chrome.action) return 0;
            if (this.pomodoroIntervalId !== null) {
                return 0;
            }

            const result = (await chrome.storage.local.get(['fsrsCards', 'pomodoroState', 'notificationSettings'])) as {
                fsrsCards?: Card[];
                pomodoroState?: PomodoroState;
                notificationSettings?: NotificationSettings;
            };
            if (result.pomodoroState && result.pomodoroState.state === 'running') {
                return 0;
            }

            const notifSettings = result.notificationSettings || {};
            const isBadgeEnabled = notifSettings.badgeEnabled !== false && notifSettings.showDueBadge !== false;

            if (!isBadgeEnabled) {
                chrome.action.setBadgeText({ text: '' });
                chrome.action.setTitle({ title: 'AlgoRecall Dashboard' });
                return 0;
            }

            const cards = result.fsrsCards || [];
            const now = Date.now();
            const dueCount = cards.filter((c: Card) => c.due <= now).length;

            if (dueCount > 0) {
                chrome.action.setBadgeText({ text: String(dueCount) });
                chrome.action.setBadgeBackgroundColor({ color: '#1a73e8' });
                chrome.action.setTitle({ title: `AlgoRecall: ${dueCount} review${dueCount === 1 ? '' : 's'} due` });
            } else {
                chrome.action.setBadgeText({ text: '' });
                chrome.action.setTitle({ title: 'AlgoRecall Dashboard' });
            }
            return dueCount;
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Background', `Error updating due cards badge: ${errorMessage}`, { err });
            return 0;
        }
    }

    /**
     * Dispatches the review notification to the active tab if whitelisted, or falls back to system notification.
     * @param dueCount - The number of cards currently due.
     * @param groupMessage - The message string.
     * @param settings - Active notification configurations.
     * @param whitelistedWebsites - User configured whitelist.
     * @fires chrome.tabs.query
     * @fires chrome.tabs.sendMessage
     */
    private dispatchReviewNotification(dueCount: number, groupMessage: string, settings: NotificationSettings, whitelistedWebsites: WhitelistedWebsite[]): void {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs: chrome.tabs.Tab[]) => {
            try {
                if (chrome.runtime.lastError) {
                    Logger.error('Background', `Tabs query error in dispatchReviewNotification: ${chrome.runtime.lastError.message}`, { error: chrome.runtime.lastError });
                }
                let handledInPage = false;
                if (tabs && tabs[0] && tabs[0].id) {
                    const tab = tabs[0];
                    const url = tab.url;
                    if (url) {
                        const isMatching = whitelistedWebsites.some(site => url.includes(site.domain));
                        if (isMatching && tab.id !== undefined) {
                            chrome.tabs.sendMessage(tab.id, {
                                action: 'show_custom_notification',
                                title: '🧠 AlgoRecall Reviews Due!',
                                message: groupMessage,
                                type: 'review',
                                count: dueCount
                            }, (response?: MessageResponse) => {
                                try {
                                    if (chrome.runtime.lastError || !response || !response.success) {
                                        this.createSystemReviewNotification(dueCount, settings, groupMessage);
                                    }
                                } catch (msgErr) {
                                    // Comment: Safe recovery in tabs message review notification callback
                                    const errorMessage = msgErr instanceof Error ? msgErr.message : String(msgErr);
                                    Logger.error('Background', `Error in review notification message callback: ${errorMessage}`, { msgErr });
                                    this.createSystemReviewNotification(dueCount, settings, groupMessage);
                                }
                            });
                            handledInPage = true;
                        }
                    }
                }
                if (!handledInPage) {
                    this.createSystemReviewNotification(dueCount, settings, groupMessage);
                }
            } catch (queryErr) {
                // Comment: Safe recovery in tabs query callback for dispatchReviewNotification
                const errorMessage = queryErr instanceof Error ? queryErr.message : String(queryErr);
                Logger.error('Background', `Error in tabs query callback for dispatchReviewNotification: ${errorMessage}`, { queryErr });
                this.createSystemReviewNotification(dueCount, settings, groupMessage);
            }
        });
    }

    /**
     * Triggers a native system alert signaling due cards are waiting for study.
     * @param dueCount - The number of cards currently due.
     * @param settings - Active notification configurations.
     * @param message - The message string.
     * @fires chrome.notifications.create
     */
    createSystemReviewNotification(dueCount: number, settings: NotificationSettings, message?: string): void {
        this.dispatchSystemNotification(
            'algo-review-notification',
            '🧠 AlgoRecall Reviews Due!',
            message || `You have ${dueCount} pattern(s) ready for review.`,
            parseInt(settings.priority || '2', 10) || 2,
            settings.requireInteraction !== false
        );
    }

    /**
     * Computes weekly review statistics and fires a digest notification.
     * Summarizes: reviews this week, active days, current streak, upcoming load.
     * @param ignoreEnabledCheck - If true, bypasses the user's weekly summary enabled toggle (used for test triggers).
     * @async
     * @fires chrome.notifications.create
     */
    async handleWeeklySummary(ignoreEnabledCheck: boolean = false): Promise<void> {
        try {
            const result = (await chrome.storage.local.get(['fsrsActivity', 'fsrsCards', 'weeklySummaryEnabled', 'notificationSettings'])) as StorageData & {
                weeklySummaryEnabled?: boolean;
                notificationSettings?: NotificationSettings;
            };
            if (chrome.runtime.lastError) {
                Logger.error('Background', `Storage get error in handleWeeklySummary: ${chrome.runtime.lastError.message}`, { error: chrome.runtime.lastError });
            }

            // Check if still enabled
            if (!ignoreEnabledCheck && result.weeklySummaryEnabled === false) return;

            const activity = result.fsrsActivity || {};
            const cards = result.fsrsCards || [];
            const now = Date.now();

            // Calculate this week's stats (last 7 days)
            let weekReviews = 0;
            let activeDays = 0;
            const today = new Date();

            for (let i = 0; i < 7; i++) {
                const checkDate = new Date(today);
                checkDate.setDate(checkDate.getDate() - i);
                const dateKey = new Date(checkDate.getTime() - (checkDate.getTimezoneOffset() * 60000)).toISOString().split('T')[0];

                if (activity[dateKey] && activity[dateKey] > 0) {
                    weekReviews += activity[dateKey];
                    activeDays++;
                }
            }

            // Calculate previous week's stats for comparison
            let prevWeekReviews = 0;
            for (let i = 7; i < 14; i++) {
                const checkDate = new Date(today);
                checkDate.setDate(checkDate.getDate() - i);
                const dateKey = new Date(checkDate.getTime() - (checkDate.getTimezoneOffset() * 60000)).toISOString().split('T')[0];

                if (activity[dateKey] && activity[dateKey] > 0) {
                    prevWeekReviews += activity[dateKey];
                }
            }

            // Upcoming load (cards due in next 7 days)
            const nextWeekEnd = now + MS_PER_WEEK;
            const upcomingDue = cards.filter((c: Card) => c.due > now && c.due <= nextWeekEnd).length;
            const currentlyDue = cards.filter((c: Card) => c.due <= now).length;

            // Build message
            const trend = weekReviews > prevWeekReviews ? '📈' : (weekReviews < prevWeekReviews ? '📉' : '➡️');
            const trendText = prevWeekReviews > 0
                ? ` ${trend} ${weekReviews > prevWeekReviews ? '+' : ''}${weekReviews - prevWeekReviews} vs last week.`
                : '';

            const message = `This week: ${weekReviews} reviews across ${activeDays} day(s).${trendText} Upcoming: ${upcomingDue} cards due next week${currentlyDue > 0 ? `, ${currentlyDue} overdue now` : ''}.`;

            const settings: NotificationSettings = result.notificationSettings || {};

            this.dispatchSystemNotification(
                'algo-weekly-summary',
                '📊 AlgoRecall Weekly Summary',
                message,
                2,
                settings.requireInteraction !== false
            );

        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            Logger.error('Background', "Error generating weekly summary", { error, errorMessage });
            // Comment: Recover gracefully from weekly summary digest generation errors
        }
    }

    /**
     * Checks if the user has completed any reviews today.
     * If not, dispatches an encouraging motivational push notification to keep their daily study streak active.
     * @async
     * @fires chrome.notifications.create
     */
    async handleDailyNudge(): Promise<void> {
        try {
            const result = (await chrome.storage.local.get(['fsrsActivity', 'notificationSettings'])) as StorageData & {
                notificationSettings?: NotificationSettings;
            };
            if (chrome.runtime.lastError) {
                Logger.error('Background', `Storage get error in handleDailyNudge: ${chrome.runtime.lastError.message}`, { error: chrome.runtime.lastError });
            }
            const settings: NotificationSettings = result.notificationSettings || {};
            if (settings.enabled === false) return;

            const activity = result.fsrsActivity || {};
            const today = new Date();
            const dateKey = new Date(today.getTime() - (today.getTimezoneOffset() * 60000)).toISOString().split('T')[0];

            if (!activity[dateKey] || activity[dateKey] === 0) {
                // Determine if user has an active streak (activity yesterday)
                const yesterdayMs = today.getTime() - MS_PER_DAY;
                const yesterdayKey = new Date(yesterdayMs - (today.getTimezoneOffset() * 60000)).toISOString().split('T')[0];
                const hasActiveStreak = !!(activity[yesterdayKey] && activity[yesterdayKey] > 0);

                const title = hasActiveStreak
                    ? '🔥 Keep Your Streak Alive!'
                    : '🚀 Start a New Streak Today!';
                const message = hasActiveStreak
                    ? "You haven't reviewed any patterns today. Just 5 minutes can keep your memory sharp!"
                    : "Every expert was once a beginner. Start fresh with just 5 minutes of review!";

                this.dispatchSystemNotification(
                    'algo-daily-nudge',
                    title,
                    message,
                    2,
                    settings.requireInteraction !== false
                );
            }
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            Logger.error('Background', "Error generating daily nudge", { error, errorMessage });
            // Comment: Recover gracefully from daily nudge generation errors
        }
    }

    /**
     * Handles newly granted host permissions (e.g. from the popup prompt, which closes when
     * Chrome's native dialog opens). Re-syncs dynamic content scripts and injects into open tabs.
     */
    async handlePermissionsAdded(permissions: chrome.permissions.Permissions): Promise<void> {
        try {
            const origins = permissions?.origins;
            if (!Array.isArray(origins) || origins.length === 0) {
                return;
            }

            await this.syncDynamicContentScripts();

            const scriptingApi = typeof chrome !== 'undefined' ? (chrome as unknown as {
                scripting?: {
                    insertCSS?: (injection: { target: { tabId: number; allFrames?: boolean }; files: string[] }) => Promise<void>;
                    executeScript?: (injection: { target: { tabId: number; allFrames?: boolean }; files: string[] }) => Promise<unknown[]>;
                };
            }).scripting : undefined;

            if (!chrome.tabs?.query) {
                return;
            }

            for (const origin of origins) {
                const domainMatch = origin.match(/^\*:\/\/\*\.([^/]+)\/\*$/);
                if (domainMatch && domainMatch[1]) {
                    this.notifiedMissingPermissionDomains.delete(domainMatch[1].toLowerCase());
                }

                const matchingTabs = await new Promise<chrome.tabs.Tab[]>((resolve) => {
                    try {
                        chrome.tabs.query({ url: origin }, (tabs) => {
                            resolve(Array.isArray(tabs) ? tabs : []);
                        });
                    } catch {
                        resolve([]);
                    }
                });

                for (const tab of matchingTabs) {
                    if (typeof tab.id !== 'number') continue;
                    const tabId = tab.id;
                    if (chrome.action?.setBadgeText) {
                        chrome.action.setBadgeText({ text: '', tabId });
                    }
                    try {
                        if (scriptingApi && typeof scriptingApi.insertCSS === 'function') {
                            await scriptingApi.insertCSS({
                                target: { tabId, allFrames: true },
                                files: [...DYNAMIC_SCRIPT_CSS]
                            });
                        }
                        if (scriptingApi && typeof scriptingApi.executeScript === 'function') {
                            await scriptingApi.executeScript({
                                target: { tabId, allFrames: true },
                                files: [...DYNAMIC_SCRIPT_JS]
                            });
                        }
                    } catch (injectErr) {
                        const msg = injectErr instanceof Error ? injectErr.message : String(injectErr);
                        Logger.warn('Background', `Deferred tab injection failed for tab ${tabId}: ${msg}`, { tabId, origin });
                    }
                }
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.warn('Background', `Error handling permissions.onAdded: ${errorMessage}`, { err });
        }
    }

    /**
     * Checks if a tab is visiting a custom whitelisted site that lacks Chrome host permission.
     * Sets a per-tab `!` toolbar badge and dispatches a one-time notification pointing to Websites settings.
     */
    async checkTabMissingSitePermission(tabId: number, rawUrl?: string): Promise<void> {
        try {
            if (!rawUrl || (!rawUrl.startsWith('http://') && !rawUrl.startsWith('https://'))) {
                return;
            }
            if (typeof chrome === 'undefined' || !chrome.storage?.local) {
                return;
            }

            let host = new URL(rawUrl).hostname.toLowerCase();
            if (host.startsWith('www.')) host = host.slice(4);
            if (!host) return;

            const data = (await chrome.storage.local.get(['whitelistedWebsites'])) as StorageData;
            const sites = Array.isArray(data?.whitelistedWebsites) ? data.whitelistedWebsites : [];
            const defaultDomains = new Set(DEFAULT_WHITELISTED_WEBSITES.map((s) => s.domain.toLowerCase()));
            const matched = sites.find(
                (s) =>
                    s &&
                    typeof s.domain === 'string' &&
                    s.domain &&
                    !s.isDefault &&
                    !defaultDomains.has(s.domain.toLowerCase()) &&
                    (host === s.domain.toLowerCase() || host.endsWith(`.${s.domain.toLowerCase()}`))
            );

            if (!matched) {
                return;
            }

            const granted = await hasHostPermission(matched.domain);
            if (granted) {
                this.notifiedMissingPermissionDomains.delete(matched.domain);
                return;
            }

            if (chrome.action?.setBadgeText) {
                chrome.action.setBadgeText({ text: '!', tabId });
            }
            if (chrome.action?.setBadgeBackgroundColor) {
                chrome.action.setBadgeBackgroundColor({ color: '#f59e0b', tabId });
            }

            if (
                BROWSER_CONFIG.supportsNotifications &&
                typeof chrome.notifications?.create === 'function' &&
                !this.notifiedMissingPermissionDomains.has(matched.domain)
            ) {
                this.notifiedMissingPermissionDomains.add(matched.domain);
                this.dispatchSystemNotification(
                    `algo-missing-perm-${matched.domain}`,
                    'AlgoRecall: Permission Needed',
                    `Click to grant access for ${matched.domain} so the tracker can load.`,
                    2,
                    false
                );
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.warn('Background', `Failed checking tab site permission: ${errorMessage}`, { tabId, err });
        }
    }

    /**
     * Routes navigation actions when users click a desktop notification banner,
     * opening the corresponding extension page (Pomodoro, Weekly Summary, or Dashboard).
     * @param notificationId - Unique identifier of the clicked notification.
     * @fires chrome.tabs.create
     * @fires chrome.notifications.clear
     */
    handleNotificationClicked(notificationId: string): void {
        try {
            if (notificationId === 'pomodoro-complete') {
                chrome.tabs.create({ url: chrome.runtime.getURL('features/dashboard/pomodoro/pomodoro.html') });
            } else if (notificationId === 'algo-weekly-summary') {
                chrome.tabs.create({ url: chrome.runtime.getURL('features/dashboard/summary/summary.html') });
            } else if (notificationId.startsWith('algo-missing-perm-')) {
                chrome.tabs.create({ url: chrome.runtime.getURL('features/common/websites/websites.html') });
            } else {
                chrome.tabs.create({ url: chrome.runtime.getURL('features/dashboard/popup/popup.html') });
            }
            chrome.notifications.clear(notificationId, () => {
                if (chrome.runtime.lastError) {
                    Logger.error('Background', `Notification clear error in handleNotificationClicked: ${chrome.runtime.lastError.message}`, { error: chrome.runtime.lastError });
                }
            });
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Background', `Error in handleNotificationClicked: ${errorMessage}`, { notificationId, err });
            // Comment: Non-fatal notification click handler catch
        }
    }

    // ========================================================================
    // Persistent Pomodoro Timer Logic
    // ========================================================================

    /**
     * Resumes active Pomodoro timer countdowns when the background service worker wakes up from sleep.
     * @async
     * @fires chrome.storage.local.get
     */
    async resumePomodoroBackground(): Promise<void> {
        try {
            const result = (await chrome.storage.local.get(['pomodoroState'])) as { pomodoroState?: PomodoroState };
            if (chrome.runtime.lastError) {
                Logger.error('Background', `Storage get error in resumePomodoroBackground: ${chrome.runtime.lastError.message}`, { error: chrome.runtime.lastError });
            }
            if (result.pomodoroState && result.pomodoroState.state === 'running') {
                const now = Date.now();
                if (result.pomodoroState.targetEndTime <= now) {
                    // Service worker was sleeping when pomodoro ended
                    await this.handlePomodoroEnd();
                } else {
                    this.startPomodoroTick(result.pomodoroState);
                }
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Background', `Failed to resume pomodoro background state: ${errorMessage}`, { err });
            // Comment: Catch storage read failure on service worker boot gracefully
        }
    }

    /**
     * Handles timer commands ('start', 'resume', 'pause', 'reset', 'skip') dispatched from Pomodoro UI components.
     * Manages background intervals and backup `chrome.alarms` triggers.
     * @param payload - Action command string and current timer state.
     * @async
     * @fires chrome.alarms.create
     * @fires chrome.alarms.clear
     */
    async handlePomodoroAction(payload: { command: string; state: PomodoroState }): Promise<void> {
        try {
            const { command, state } = payload;

            if (command === 'start' || command === 'resume') {
                this.startPomodoroTick(state);

                // Set alarm for exact end time to ensure we never miss it if SW sleeps.
                // Safari does not support chrome.alarms, so this backup mechanism is skipped;
                // the setInterval tick above still provides real-time countdown.
                if (BROWSER_CONFIG.supportsAlarms) {
                    const delayInMinutes = Math.max(0.1, (state.targetEndTime - Date.now()) / 60000);
                    chrome.alarms.create('pomodoroEnd', { delayInMinutes });
                }

            } else if (command === 'pause' || command === 'reset' || command === 'skip') {
                this.stopPomodoroTick();
                if (BROWSER_CONFIG.supportsAlarms) {
                    chrome.alarms.clear('pomodoroEnd');
                }
                this._lastPomodoroTitle = null; // Clear title cache so it resets properly when starting again
                this._lastPomodoroBadge = null;
                this._lastPomodoroColor = null;

                if (command === 'reset' || command === 'skip') {
                    await this.updateDueCardsBadge();
                } else if (command === 'pause') {
                    chrome.action.setBadgeBackgroundColor({ color: '#95a5a6' });
                    chrome.action.setTitle({ title: 'AlgoRecall (Paused)' });
                }

                if (this.pendingExtensionUpdate) {
                    this.applyPendingUpdateReload();
                }
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Background', `Error handling pomodoro action ${payload?.command}: ${errorMessage}`, { payload, err });
            // Comment: Re-throwing error after logging so caller (e.g. handleMessage) receives failure signal
            throw err;
        }
    }

    /**
     * Starts an active 1-second interval ticking countdown, continuously updating
     * the toolbar icon badge text with remaining time and setting badge colors.
     * @param state - Current Pomodoro timer state.
     * @fires chrome.action.setBadgeText
     * @fires chrome.action.setBadgeBackgroundColor
     * @fires chrome.action.setTitle
     */
    startPomodoroTick(state: PomodoroState): void {
        this.stopPomodoroTick();

        const tick = () => {
            try {
                const timeRemaining = Math.max(0, Math.ceil((state.targetEndTime - Date.now()) / 1000));
                const minutes = Math.floor(timeRemaining / 60);
                const seconds = timeRemaining % 60;

                const badgeText = minutes > 0 ? `${minutes}m` : `${seconds}s`;
                const phaseTitle = state.phase === 'focus' ? 'Focus' : state.phase === 'shortBreak' ? 'Short Break' : 'Long Break';

                if (this._lastPomodoroBadge !== badgeText) {
                    chrome.action.setBadgeText({ text: badgeText });
                    this._lastPomodoroBadge = badgeText;
                }

                const badgeColor = state.phase === 'focus' ? '#e74c3c' : '#2ecc71';
                if (this._lastPomodoroColor !== badgeColor) {
                    chrome.action.setBadgeBackgroundColor({ color: badgeColor });
                    this._lastPomodoroColor = badgeColor;
                }

                const newTitle = `AlgoRecall: ${phaseTitle}`;
                if (this._lastPomodoroTitle !== newTitle) {
                    chrome.action.setTitle({ title: newTitle });
                    this._lastPomodoroTitle = newTitle;
                }

                if (timeRemaining <= 0) {
                    this.stopPomodoroTick();
                }
            } catch (err) {
                const errorMessage = err instanceof Error ? err.message : String(err);
                Logger.error('Background', `Error during pomodoro tick: ${errorMessage}`, { err });
                // Comment: Stop tick interval if Chrome Extension action API fails
                this.stopPomodoroTick();
            }
        };

        tick(); // Immediate tick
        this.pomodoroIntervalId = setInterval(tick, 1000);
    }

    /**
     * Halts the active ticking interval and resets the interval ID.
     */
    stopPomodoroTick(): void {
        try {
            if (this.pomodoroIntervalId) {
                clearInterval(this.pomodoroIntervalId);
                this.pomodoroIntervalId = null;
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Background', `Error stopping pomodoro tick interval: ${errorMessage}`, { err });
            // Comment: Non-fatal timer cleanup error catch
        }
    }

    /**
     * Handles completion of a Pomodoro work session or rest break.
     * Transitions phases (focus -> break / break -> focus), increments daily stats,
     * updates storage, and triggers completion notifications.
     * @async
     * @fires chrome.storage.local.set
     * @fires chrome.notifications.create
     */
    async handlePomodoroEnd(): Promise<void> {
        try {
            const result = (await chrome.storage.local.get(['pomodoroState', 'pomodoroSettings', 'pomodoroStats', 'notificationSettings'])) as {
                pomodoroState?: PomodoroState;
                pomodoroSettings?: PomodoroSettings;
                pomodoroStats?: PomodoroStats;
                notificationSettings?: NotificationSettings;
            };
            if (chrome.runtime.lastError) {
                Logger.error('Background', `Storage get error in handlePomodoroEnd: ${chrome.runtime.lastError.message}`, { error: chrome.runtime.lastError });
            }
            const state: PomodoroState | undefined = result.pomodoroState;
            if (!state || state.state !== 'running') return;

            this.stopPomodoroTick();

            // Track stats
            const stats: PomodoroStats = result.pomodoroStats || { ...DEFAULT_POMODORO_STATS, lastDate: new Date().toLocaleDateString() };
            if (stats.lastDate !== new Date().toLocaleDateString()) {
                stats.sessionsToday = 0;
                stats.focusMinutesToday = 0;
                stats.lastDate = new Date().toLocaleDateString();
            }

            if (state.phase === 'focus') {
                stats.sessionsToday++;
                const settings: PomodoroSettings = result.pomodoroSettings || { ...DEFAULT_POMODORO_SETTINGS };
                stats.focusMinutesToday += settings.focusDuration;
            }

            // Advance Phase
            const settings: PomodoroSettings = result.pomodoroSettings || { ...DEFAULT_POMODORO_SETTINGS };
            if (state.phase === 'focus') {
                if (state.currentSession >= settings.sessionsBeforeLongBreak) {
                    state.phase = 'longBreak';
                } else {
                    state.phase = 'shortBreak';
                }
            } else {
                if (state.phase === 'longBreak') {
                    state.currentSession = 1;
                } else {
                    state.currentSession++;
                }
                state.phase = 'focus';
            }

            state.state = 'idle';

            // Save to storage (UI will pick it up)
            await chrome.storage.local.set({ pomodoroState: state, pomodoroStats: stats });
            if (chrome.runtime.lastError) {
                Logger.error('Background', `Storage set error in handlePomodoroEnd: ${chrome.runtime.lastError.message}`, { error: chrome.runtime.lastError });
            }

            const settingsNotif: NotificationSettings = result.notificationSettings || {};

            // Notify user
            this.dispatchSystemNotification(
                'pomodoro-complete',
                '⏱️ Pomodoro Complete!',
                `Time is up! Ready for ${state.phase === 'focus' ? 'Focus Time' : 'a Break'}?`,
                2,
                settingsNotif.requireInteraction !== false
            );

            await this.updateDueCardsBadge();
            if (this.pendingExtensionUpdate) {
                this.applyPendingUpdateReload();
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Background', `Error handling pomodoro end: ${errorMessage}`, { err });
            // Comment: Non-fatal error on pomodoro completion handler
        }
    }
}

try {
    new AlgoRecallBackground();
} catch (err) {
    // Comment: Safe recovery during top-level background worker instantiation
    const errorMessage = err instanceof Error ? err.message : String(err);
    Logger.error('Background', `Failed to instantiate AlgoRecallBackground: ${errorMessage}`, { err });
}
