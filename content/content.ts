/**
 * @file content/content.ts
 * @description Main content script orchestrator injected into whitelisted coding domains.
 * Initializes settings, cards, and styling configurations from extension storage, boots
 * the highlighter and tracker UI overlays, registers click triggers for SPA client-side
 * navigations, and monitors DOM updates via MutationObserver.
 * 
 * Context: Content script environment (runs in isolated world on whitelisted domains).
 * 
 * Key Exports:
 * - `AlgoRecallOrchestrator`: Main orchestrator class managing content script lifecycle and components.
 */

import { Logger } from '@common/logger';
import '../features/common/markdown';
import '../features/tracker/scheduler/scheduler';
import './state';
import './utils';
import '../features/highlighter/highlighter';
import './notifications';
import '../features/tracker/tracker';
import { Card, StorageData, ExtensionMessage, MessageResponse, MessageType, FSRSParameters, HighlightMark, BookmarkItem, TagEntry, ExtensionSettings } from '../types/domain';
import { AlgoRecallState, getAlgoRecallGlobal } from './state';
import { Utils } from './utils';
import { Notifier } from './notifications';
import { Highlighter } from '../features/highlighter/highlighter';
import Tracker from '../features/tracker/tracker';
import { OcclusionController, OCCLUSION_HOST_ID } from '../features/occlusion/occlusionController';
import { DEFAULT_WHITELISTED_WEBSITES, DEFAULT_PALETTES, DEFAULT_EXTENSION_SETTINGS } from '../features/common/constants';
import { isExtensionContextValid } from '@common/utils/extensionContext';

const INITIAL_RUNTIME_ID = isExtensionContextValid() ? chrome.runtime.id : '';

import {
    getOrCreateTrackerHost,
    removeTrackerHost,
    getTrackerHost,
    isTrackerLauncherPresent
} from './utils';

export {
    getOrCreateTrackerHost,
    removeTrackerHost,
    getTrackerHost,
    isTrackerLauncherPresent
};

/**
 * Determines whether a DOM node or its ancestry belongs to an ignored container
 * (AlgoRecall UI widgets or code editors) to avoid recursive observer thrashing.
 */
export function isIgnoredMutationNode(node: Node | null): boolean {
    if (!node) return false;
    let el: Element | null = null;
    if (node.nodeType === Node.ELEMENT_NODE) {
        el = node as Element;
    } else if (node.parentElement) {
        el = node.parentElement;
    } else if (node.parentNode && node.parentNode.nodeType === Node.ELEMENT_NODE) {
        el = node.parentNode as Element;
    }
    if (!el) return false;

    if (typeof el.closest === 'function') {
        if (el.closest(`#algo-tracker-host, #algo-highlighter-host, #${OCCLUSION_HOST_ID}, #algo-custom-notification-el, .algo-custom-notification, #algo-fsrs-launcher, #algo-fsrs-container, .monaco-editor, .ace_editor, textarea`)) {
            return true;
        }
    } else {
        let curr: Element | null = el;
        while (curr) {
            const id = curr.id || '';
            const className = typeof curr.className === 'string' ? curr.className : '';
            const tagName = curr.tagName ? curr.tagName.toLowerCase() : '';
            if (
                id === 'algo-tracker-host' ||
                id === 'algo-highlighter-host' ||
                id === OCCLUSION_HOST_ID ||
                id === 'algo-custom-notification-el' ||
                id === 'algo-fsrs-launcher' ||
                id === 'algo-fsrs-container' ||
                className.includes('algo-custom-notification') ||
                className.includes('monaco-editor') ||
                className.includes('ace_editor') ||
                tagName === 'textarea'
            ) {
                return true;
            }
            curr = curr.parentElement || (curr.parentNode && curr.parentNode.nodeType === Node.ELEMENT_NODE ? curr.parentNode as Element : null);
        }
    }
    return false;
}

/**
 * @class AlgoRecallOrchestrator
 * @description Main content script orchestrator injected into whitelisted coding domains.
 * Initializes settings, cards, and styling configurations from storage, boots the highlighter and tracker UI overlays,
 * registers click triggers for SPA client-side navigations, and monitors DOM updates via MutationObserver.
 */
export class AlgoRecallOrchestrator {
    /** Shared in-memory content script runtime state. */
    state: AlgoRecallState;
    /** DOM helper and tag extraction utilities. */
    utils: typeof Utils;
    /** In-page notification and alert manager. */
    notifier: typeof Notifier;
    /** Text highlighter controller for active DOM selections. */
    highlighter: Highlighter;
    /** Problem tracking floating widget and rating overlay controller. */
    tracker: Tracker;
    /** Active-recall 2D occlusion box Shadow DOM controller. */
    occlusionController: OcclusionController;
    /** MutationObserver monitoring DOM tree alterations during SPA navigations. */
    domObserver: MutationObserver | null;
    /** Timer for deferred widget refresh when approachDrafts changes during active editing. */
    _deferredDraftRefreshTimer: ReturnType<typeof setTimeout> | null = null;
    /** Retry counter for deferred draft refresh to avoid unbounded timer loops. */
    _deferredDraftRefreshAttempts = 0;
    /** Pending SPA navigation debounce timers created by click or runtime messages. */
    private _pendingTimers: Set<ReturnType<typeof setTimeout>> = new Set();
    /** Bound document click listener reference for teardown in destroy(). */
    private _boundClickListener: ((e: MouseEvent) => void) | null = null;
    /** Bound window popstate listener reference for teardown in destroy(). */
    private _boundPopstateListener: (() => void) | null = null;
    /** Bound chrome.storage.onChanged listener reference for teardown in destroy(). */
    private _boundStorageListener: ((changes: { [key: string]: chrome.storage.StorageChange }, areaName: string) => void) | null = null;
    /** Bound chrome.runtime.onMessage listener reference for teardown in destroy(). */
    private _boundMessageListener: ((request: ExtensionMessage, sender: chrome.runtime.MessageSender, sendResponse: (response?: MessageResponse) => void) => boolean | void) | null = null;
    /** Whether this orchestrator instance has been torn down. */
    private _destroyed = false;

    /**
     * Initializes orchestrator references and instantiates component controllers.
     */
    constructor() {
        Logger.info('ContentScript', 'Orchestrator initializing...');
        const algoGlobal = getAlgoRecallGlobal();
        this.state = algoGlobal.state as AlgoRecallState;
        this.utils = algoGlobal.Utils || Utils;
        this.notifier = algoGlobal.Notifier || Notifier;


        // Instantiate component controllers
        const HighlighterClass = algoGlobal.Highlighter || Highlighter;
        const TrackerClass = algoGlobal.Tracker || Tracker;
        this.highlighter = new HighlighterClass();
        this.tracker = new TrackerClass();
        this.occlusionController = new OcclusionController();

        this.domObserver = null;
    }

    /**
     * Initializes the orchestrator and components.
     * Loads cards, settings, bookmarks, and parameters from `chrome.storage.local`.
     * Verifies domain whitelisting before injecting UI widgets.
     * 
     * @async
     * @returns {Promise<void>} Resolves when asynchronous initialization begins.
     */
    async init(): Promise<void> {
        Logger.time('ContentScript', 'Init Storage Load');
        this._destroyed = false;
        try {
            if (!isExtensionContextValid() || !chrome.storage || !chrome.storage.local) {
                Logger.warn('ContentScript', 'Extension context invalid or chrome APIs unavailable during init.');
                Logger.timeEnd('ContentScript', 'Init Storage Load');
                return;
            }
            chrome.storage.local.get(['fsrsCards', 'tagRegistry', 'fsrsTopicWeights', 'marks', 'bookmarks', 'extensionSettings', 'theme', 'whitelistedWebsites', 'fsrsGlobalParams', 'occlusionSettings'], (result: StorageData & {
                marks?: HighlightMark[];
                bookmarks?: BookmarkItem[];
                whitelistedWebsites?: Array<{ domain: string }>;
            }) => {
                try {
                    if (!isExtensionContextValid()) {
                        Logger.warn('ContentScript', 'Extension context invalidated before init storage callback completed.');
                        this.destroy();
                        return;
                    }
                    if (chrome.runtime.lastError) {
                        const errorMessage = chrome.runtime.lastError.message || String(chrome.runtime.lastError);
                        Logger.error('ContentScript', `Chrome storage error in init: ${errorMessage}`, { error: chrome.runtime.lastError });
                        return;
                    }
                    // Verify whitelisting (guard against malformed non-array storage values)
                    const whitelistedWebsites: Array<{ domain: string }> = Array.isArray(result.whitelistedWebsites)
                        ? result.whitelistedWebsites
                        : DEFAULT_WHITELISTED_WEBSITES;

                    const currentDomain = window.location.hostname;
                    const isWhitelisted = whitelistedWebsites.some(
                        (site) => site && typeof site.domain === 'string' && currentDomain.includes(site.domain)
                    );
                    if (!isWhitelisted) {
                        Logger.info('ContentScript', `Domain ${currentDomain} is not whitelisted. Exiting.`);
                        return; // Exit early, disabled by user
                    }
                    Logger.debug('ContentScript', `Domain ${currentDomain} is whitelisted. Proceeding with init.`);

                    if (result.fsrsGlobalParams) {
                        this.applyFsrsGlobalParams(result.fsrsGlobalParams as Partial<FSRSParameters>);
                    }

                    if (result.fsrsCards) this.state.cards = result.fsrsCards;
                    if (result.tagRegistry) this.state.tagRegistry = result.tagRegistry;
                    if (result.fsrsTopicWeights) this.state.topicWeights = result.fsrsTopicWeights;

                    if (result.marks) this.state.marks = result.marks;
                    if (result.bookmarks) this.state.bookmarks = result.bookmarks;
                    if (result.theme) this.state.currentTheme = result.theme;
                    if (result.extensionSettings) {
                        this.state.extensionSettings = { ...this.state.extensionSettings, ...result.extensionSettings };
                    }
                    // Ensure palettes are initialized
                    if (!this.state.extensionSettings.palettes || this.state.extensionSettings.palettes.length === 0) {
                        this.state.extensionSettings.palettes = DEFAULT_PALETTES;
                        this.state.extensionSettings.activePaletteIndex = 0;
                    }

                    // Create Highlighter & Tracker UI elements
                    this.tracker.createUI();
                    this.highlighter.createHighlighterUI();
                    this.highlighter.applyHighlightsForCurrentPage();
                    if (result.occlusionSettings) {
                        this.occlusionController.applySettings(result.occlusionSettings);
                    }

                    if (this.state.extensionSettings && this.state.extensionSettings.showLauncher === false) {
                        const launcher = document.getElementById('algo-fsrs-launcher');
                        if (launcher) launcher.style.display = 'none';
                    }

                    this.bindEvents();
                    this.setupMutationObserver();
                } catch (innerErr) {
                    const errorMessage = innerErr instanceof Error ? innerErr.message : String(innerErr);
                    Logger.error('ContentScript', `Error processing storage data in init: ${errorMessage}`, { innerErr });
                    // Comment: Recover gracefully so host page is not disrupted
                } finally {
                    // Comment: Always end performance timer for storage load init regardless of inner outcome
                    Logger.timeEnd('ContentScript', 'Init Storage Load');
                }
            });
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('ContentScript', `Error in orchestrator init: ${errorMessage}`, { err });
            Logger.timeEnd('ContentScript', 'Init Storage Load');
            // Comment: Catch storage retrieval failure gracefully
        }
    }

    /**
     * Schedules a tracked timeout that automatically removes itself on execution
     * and can be cancelled in `destroy()`.
     */
    private _scheduleTrackedTimeout(fn: () => void, delayMs: number): void {
        const timer = setTimeout(() => {
            this._pendingTimers.delete(timer);
            if (this._destroyed) return;
            fn();
        }, delayMs);
        this._pendingTimers.add(timer);
    }

    /**
     * Binds general orchestrator events: click listeners for SPA navigation heuristics,
     * `chrome.storage.onChanged` for live configuration synchronization, and `chrome.runtime.onMessage`
     * for commands from the background service worker.
     * 
     * @listens document#click
     * @listens chrome.storage.onChanged
     * @listens chrome.runtime.onMessage
     * @returns {void}
     */
    bindEvents(): void {
        try {
            this._destroyed = false;

            // 1. Hyper-Responsive Click Listener
            if (this._boundClickListener) {
                document.removeEventListener('click', this._boundClickListener);
            }
            this._boundClickListener = (e: MouseEvent) => {
                try {
                    if (this._destroyed) return;
                    if (!isExtensionContextValid()) {
                        this.destroy();
                        return;
                    }
                    const target = e.target as HTMLElement | null;
                    if (target && !isIgnoredMutationNode(target) && target.closest('a, button, [role="button"]')) {
                        this._scheduleTrackedTimeout(() => {
                            try {
                                this.triggerAggressiveUIUpdate();
                            } catch (err) {
                                const errorMessage = err instanceof Error ? err.message : String(err);
                                Logger.error('ContentScript', `Error in click update timeout 50ms: ${errorMessage}`, { err });
                            }
                        }, 50);
                        this._scheduleTrackedTimeout(() => {
                            try {
                                this.triggerAggressiveUIUpdate();
                            } catch (err) {
                                const errorMessage = err instanceof Error ? err.message : String(err);
                                Logger.error('ContentScript', `Error in click update timeout 400ms: ${errorMessage}`, { err });
                            }
                        }, 400);
                    }
                } catch (err) {
                    // Comment: Recover from click listener target check error to prevent breaking host page clicks
                    const errorMessage = err instanceof Error ? err.message : String(err);
                    Logger.error('ContentScript', `Error in click listener: ${errorMessage}`, { err });
                }
            };
            document.addEventListener('click', this._boundClickListener);

            // 2. Storage Changed Listener
            if (isExtensionContextValid() && chrome.storage?.onChanged) {
                if (this._boundStorageListener) {
                    try {
                        chrome.storage.onChanged.removeListener(this._boundStorageListener);
                    } catch {
                        // Ignore listener cleanup error
                    }
                }
                this._boundStorageListener = this.handleStorageChanged.bind(this);
                chrome.storage.onChanged.addListener(this._boundStorageListener);
            }

            // 3. Message Listener
            if (isExtensionContextValid() && chrome.runtime?.onMessage) {
                if (this._boundMessageListener) {
                    try {
                        chrome.runtime.onMessage.removeListener(this._boundMessageListener);
                    } catch {
                        // Ignore listener cleanup error
                    }
                }
                this._boundMessageListener = this.handleMessage.bind(this);
                chrome.runtime.onMessage.addListener(this._boundMessageListener);
            }

            // 4. Popstate Listener for browser Back/Forward navigation
            if (typeof window !== 'undefined') {
                if (this._boundPopstateListener) {
                    window.removeEventListener('popstate', this._boundPopstateListener);
                }
                this._boundPopstateListener = () => {
                    try {
                        if (this._destroyed) return;
                        if (!isExtensionContextValid()) {
                            this.destroy();
                            return;
                        }
                        this.triggerAggressiveUIUpdate();
                    } catch (err) {
                        const errorMessage = err instanceof Error ? err.message : String(err);
                        Logger.error('ContentScript', `Error in popstate handler: ${errorMessage}`, { err });
                    }
                };
                window.addEventListener('popstate', this._boundPopstateListener);
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('ContentScript', `Error binding orchestrator events: ${errorMessage}`, { err });
            // Comment: Catch event registration error to prevent stopping script injection
        }
    }

    /**
     * Tears down the orchestrator lifecycle: disconnects the DOM MutationObserver,
     * clears all pending debounce/deferred timers, and detaches document, window,
     * storage, and runtime listeners.
     *
     * @returns {void}
     */
    destroy(): void {
        if (this._destroyed) return;
        this._destroyed = true;

        if (this.domObserver) {
            try {
                this.domObserver.disconnect();
            } catch {
                // Ignore disconnect error if observer was already stopped
            }
            this.domObserver = null;
        }

        if (this.state.highlightDebounceTimer) {
            clearTimeout(this.state.highlightDebounceTimer);
            this.state.highlightDebounceTimer = null;
        }

        this._clearDeferredDraftRefresh();
        this.occlusionController.destroy();

        for (const timer of this._pendingTimers) {
            clearTimeout(timer);
        }
        this._pendingTimers.clear();

        if (this._boundClickListener) {
            try {
                document.removeEventListener('click', this._boundClickListener);
            } catch {
                // Ignore listener removal error
            }
            this._boundClickListener = null;
        }

        if (this._boundPopstateListener && typeof window !== 'undefined') {
            try {
                window.removeEventListener('popstate', this._boundPopstateListener);
            } catch {
                // Ignore listener removal error
            }
            this._boundPopstateListener = null;
        }

        if (this._boundStorageListener && typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
            try {
                chrome.storage.onChanged.removeListener(this._boundStorageListener);
            } catch {
                // Ignore listener removal error
            }
            this._boundStorageListener = null;
        }

        if (this._boundMessageListener && typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
            try {
                chrome.runtime.onMessage.removeListener(this._boundMessageListener);
            } catch {
                // Ignore listener removal error
            }
            this._boundMessageListener = null;
        }
    }

    /**
     * Sets up the DOM MutationObserver to detect React/Vue dynamic view transitions and SPA route updates.
     * Re-applies active text highlights and re-creates widget DOM elements if clobbered by host site re-rendering.
     * 
     * @returns {void}
     */
    setupMutationObserver(): void {
        try {
            if (this.domObserver) {
                try {
                    this.domObserver.disconnect();
                } catch (disconnectErr) {
                    const errorMessage = disconnectErr instanceof Error ? disconnectErr.message : String(disconnectErr);
                    Logger.debug('ContentScript', `Safe disconnect cleanup if observer was already stopped: ${errorMessage}`, { disconnectErr });
                }
                this.domObserver = null;
            }
            this.domObserver = new MutationObserver((mutations: MutationRecord[]) => {
                // If all mutations in the batch originate within AlgoRecall UI containers or code editors, skip
                if (mutations && mutations.length > 0) {
                    const allIgnored = mutations.every((record) => {
                        // 1. If mutation target is inside an ignored container (Monaco, Ace, textarea, AlgoRecall host),
                        // all child mutations (additions, removals, text edits) are internal to it
                        if (isIgnoredMutationNode(record.target)) {
                            return true;
                        }

                        // 2. If target is an external container (e.g. document.body), verify all added/removed nodes are ignored elements
                        const hasAdded = record.addedNodes && record.addedNodes.length > 0;
                        const hasRemoved = record.removedNodes && record.removedNodes.length > 0;

                        if (!hasAdded && !hasRemoved) {
                            return false;
                        }

                        if (hasAdded) {
                            for (let i = 0; i < record.addedNodes.length; i++) {
                                if (!isIgnoredMutationNode(record.addedNodes[i])) return false;
                            }
                        }

                        if (hasRemoved) {
                            for (let i = 0; i < record.removedNodes.length; i++) {
                                if (!isIgnoredMutationNode(record.removedNodes[i])) return false;
                            }
                        }

                        return true;
                    });
                    if (allIgnored) {
                        return;
                    }
                }

                if (this.state.highlightDebounceTimer) clearTimeout(this.state.highlightDebounceTimer);
                this.state.highlightDebounceTimer = setTimeout(() => {
                    try {
                        if (this._destroyed) return;
                        if (!isExtensionContextValid()) {
                            this.destroy();
                            return;
                        }
                        this.highlighter.applyHighlightsForCurrentPage();

                        // If client-side routing/hydration wiped out our elements, re-inject them
                        if (document.body) {
                            if (!document.getElementById('algo-tracker-host') || !document.getElementById('algo-fsrs-launcher')) {
                                this.tracker.createUI();
                                this.tracker.refreshWidgetState();
                            }
                            if (!document.getElementById('algo-highlight-tooltip')) {
                                this.highlighter.createHighlighterUI();
                            }
                        }

                        // If the URL changed without a click, force an update
                        if (window.location.href !== this.state.lastCheckedUrl) {
                            this.triggerAggressiveUIUpdate();
                        }
                    } catch (err) {
                        const errorMessage = err instanceof Error ? err.message : String(err);
                        Logger.error('ContentScript', `Error in mutation observer callback: ${errorMessage}`, { err });
                        // Comment: Non-fatal DOM observer error recovery
                    }
                }, 150);
            });
            if (document.body) {
                try {
                    this.domObserver.observe(document.body, { childList: true, subtree: true, characterData: true });
                } catch (err) {
                    const errorMessage = err instanceof Error ? err.message : String(err);
                    Logger.error('ContentScript', `Failed to attach mutation observer: ${errorMessage}`, { err });
                    // Comment: Catch observer attachment error if document.body is invalid
                }
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('ContentScript', `Failed to set up mutation observer: ${errorMessage}`, { err });
            // Comment: Safe recovery when setting up mutation observer
        }
    }

    /**
     * Handles `chrome.storage.onChanged` events, dynamically syncing state updates
     * (cards, topic weights, highlights, theme, whitelist rules, settings) without requiring tab reload.
     * 
     * @param {{ [key: string]: chrome.storage.StorageChange }} changes - Map of changed keys to previous and new values.
     * @param {string} areaName - Storage namespace classification (e.g., 'local', 'sync').
     * @listens chrome.storage.onChanged
     * @returns {void}
     */
    handleStorageChanged(changes: { [key: string]: chrome.storage.StorageChange }, areaName: string): void {
        try {
            const changedKeys = Object.keys(changes).filter(key => key !== 'debugLogs');
            if (changedKeys.length > 0) {
                Logger.debug('ContentScript', `Storage changed in ${areaName}`, changedKeys);
            }
            if (areaName === 'local') {
                if (changes.extensionSettings) {
                    if (changes.extensionSettings.newValue === undefined) {
                        this.state.extensionSettings = { ...DEFAULT_EXTENSION_SETTINGS };
                    } else {
                        this.state.extensionSettings = { ...this.state.extensionSettings, ...changes.extensionSettings.newValue };
                    }
                    (this.tracker as { syncExtensionSettings?: (s: ExtensionSettings) => void })?.syncExtensionSettings?.(this.state.extensionSettings);
                    const launcher = document.getElementById('algo-fsrs-launcher') as HTMLElement | null;
                    const container = document.getElementById('algo-fsrs-container') as HTMLElement | null;
                    if (launcher) {
                        const showLauncher = this.state.extensionSettings.showLauncher !== false;
                        if (!showLauncher) {
                            launcher.style.display = 'none';
                        } else if (!container || container.style.display !== 'block') {
                            launcher.style.display = 'flex';
                        }
                    }
                    const tooltip = document.getElementById('algo-highlight-tooltip') as HTMLElement | null;
                    if (!this.state.extensionSettings.showMarkerPopup) {
                        if (tooltip) tooltip.style.display = 'none';
                    } else {
                        // Automatically show the tooltip if text is already selected on the page
                        const selection = window.getSelection();
                        if (selection && !selection.isCollapsed && selection.toString().trim() !== '' && tooltip && tooltip.style.display === 'none') {
                            const range = selection.getRangeAt(0);
                            const rects = range.getClientRects();
                            let lastRect = rects.length > 0 ? rects[rects.length - 1] : null;
                            if (!lastRect) {
                                const bounding = range.getBoundingClientRect();
                                if (bounding && (bounding.width > 0 || bounding.height > 0)) lastRect = bounding;
                            }
                            if (lastRect) {
                                this.highlighter.renderTooltipColors(null, null);
                                tooltip.style.display = 'flex';
                                this.highlighter.positionTooltip(lastRect.right + window.scrollX, lastRect.bottom + window.scrollY + 6, lastRect.top + window.scrollY);
                            }
                        }
                    }
                }
                if (changes.fsrsCards) {
                    this.state.cards = (changes.fsrsCards.newValue as Card[]) || [];
                    this.tracker.refreshWidgetState();
                }
                if (changes.tagRegistry) {
                    this.state.tagRegistry = (changes.tagRegistry.newValue as TagEntry[]) || [];
                    this.tracker.refreshWidgetState();
                }
                if (changes.fsrsTopicWeights) {
                    this.state.topicWeights = (changes.fsrsTopicWeights.newValue as Record<string, number[]>) || {};
                }
                if (changes.marks) {
                    this.state.marks = (changes.marks.newValue as HighlightMark[]) || [];
                    this.highlighter.applyHighlightsForCurrentPage();
                }
                if (changes.bookmarks) {
                    this.state.bookmarks = (changes.bookmarks.newValue as BookmarkItem[]) || [];
                }
                if (changes.whitelistedWebsites) {
                    const currentDomain = window.location.hostname;
                    const rawWhitelisted = changes.whitelistedWebsites.newValue;
                    const whitelistedWebsites: Array<{ domain: string }> = Array.isArray(rawWhitelisted)
                        ? rawWhitelisted
                        : DEFAULT_WHITELISTED_WEBSITES;
                    const isWhitelisted = whitelistedWebsites.some(
                        (site) => site && typeof site.domain === 'string' && currentDomain.includes(site.domain)
                    );
                    if (!isWhitelisted) {
                        this.highlighter.removeHighlighterUI();
                        this.tracker.removeUI?.();
                        this.destroy();
                    } else {
                        if ((!document.getElementById('algo-tracker-host') || !document.getElementById('algo-fsrs-launcher')) && document.body) {
                            this.tracker.createUI();
                            this.highlighter.createHighlighterUI();
                        }
                    }
                }
                if (changes.fsrsGlobalParams) {
                    this.applyFsrsGlobalParams((changes.fsrsGlobalParams.newValue || {}) as Partial<FSRSParameters>);
                }
                if (changes.approachDrafts) {
                    if (!this.tracker.isActivelyEditingDraft?.()) {
                        this._clearDeferredDraftRefresh();
        this.occlusionController.destroy();
                        this.tracker.refreshWidgetState();
                    } else {
                        this._scheduleDeferredDraftRefresh();
                    }
                }
                if (changes.theme) {
                    this.state.currentTheme = (changes.theme.newValue as string) || 'dark';
                    this.applyThemeClass();
                }
                if (changes.occlusionSettings) {
                    this.occlusionController.applySettings(changes.occlusionSettings.newValue);
                }
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('ContentScript', `Error handling storage change: ${errorMessage}`, { changes, areaName, err });
            // Comment: Non-fatal storage change sync failure
        }
    }

    /**
     * Clears any pending deferred draft refresh timer.
     */
    _clearDeferredDraftRefresh(): void {
        if (this._deferredDraftRefreshTimer) {
            clearTimeout(this._deferredDraftRefreshTimer);
            this._deferredDraftRefreshTimer = null;
        }
        this._deferredDraftRefreshAttempts = 0;
    }

    /**
     * Schedules a deferred widget refresh when an `approachDrafts` storage change arrives
     * while the user is actively editing in the Tracker widget.
     */
    _scheduleDeferredDraftRefresh(): void {
        if (this._deferredDraftRefreshTimer) {
            clearTimeout(this._deferredDraftRefreshTimer);
        }
        this._deferredDraftRefreshTimer = setTimeout(() => {
            this._deferredDraftRefreshTimer = null;
            if (this.tracker.isActivelyEditingDraft?.()) {
                if (this._deferredDraftRefreshAttempts < 20) {
                    this._deferredDraftRefreshAttempts++;
                    this._scheduleDeferredDraftRefresh();
                } else {
                    this._deferredDraftRefreshAttempts = 0;
                }
                return;
            }
            this._deferredDraftRefreshAttempts = 0;
            this.tracker.refreshWidgetState();
        }, 300);
    }

    /**
     * Handles runtime messages sent from the background service worker or popup UI.
     * Routes actions such as SPA route changes (`spa_url_changed`) and in-page notifications (`show_custom_notification`).
     * 
     * @param {ExtensionMessage} request - Message payload containing action discriminator and parameters.
     * @param {chrome.runtime.MessageSender} sender - Information regarding the sender of the message.
     * @param {(response?: MessageResponse) => void} sendResponse - Callback function to reply asynchronously.
     * @listens chrome.runtime.onMessage
     * @returns {boolean | void}
     */
    handleMessage(request: ExtensionMessage, sender: chrome.runtime.MessageSender, sendResponse: (response?: MessageResponse) => void): boolean | void {
        try {
            Logger.debug('ContentScript', `Received message: ${request.action}`);
            if (request.action === "spa_url_changed") {
                this._scheduleTrackedTimeout(() => {
                    try {
                        this.triggerAggressiveUIUpdate();
                    } catch (err) {
                        const errorMessage = err instanceof Error ? err.message : String(err);
                        Logger.error('ContentScript', `Error in spa_url_changed update timeout: ${errorMessage}`, { err });
                    }
                }, 50);
            }
            if (request.action === MessageType.TOGGLE_OCCLUSION_BOX || request.type === MessageType.TOGGLE_OCCLUSION_BOX) {
                const enabled = this.occlusionController.toggle(
                    typeof request.enabled === 'boolean' ? request.enabled : undefined
                );
                if (sendResponse) sendResponse({ success: true, data: { enabled } });
            }
            if (request.action === "show_custom_notification") {
                try {
                    this.notifier.showPageNotification((request.title as string) || '', (request.message as string) || '', (request.type as string) || '', request.count as number | undefined);
                    if (sendResponse) sendResponse({ success: true });
                } catch (e) {
                    const errorObj = e instanceof Error ? e : new Error(String(e));
                    Logger.error('ContentScript', 'Failed to show page notification', { error: errorObj.message });
                    if (sendResponse) sendResponse({ success: false, error: errorObj.message });
                }
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('ContentScript', `Error handling content script message '${request?.action}': ${errorMessage}`, { request, err });
            if (sendResponse) sendResponse({ success: false, error: errorMessage });
        }
    }

    /**
     * Centrally updates floating widgets layout and contents when URL adjustments or SPA navigations occur.
     * Restores launcher buttons if hidden, refreshes auto-extracted tags, and re-applies active highlights.
     * 
     * @returns {void}
     */
    triggerAggressiveUIUpdate(): void {
        try {
            if (this._destroyed) return;
            if (!isExtensionContextValid()) {
                this.destroy();
                return;
            }
            this.state.lastCheckedUrl = window.location.href;

            if ((!document.getElementById('algo-tracker-host') || !document.getElementById('algo-fsrs-launcher')) && document.body) {
                this.tracker.createUI(); // Inject if the SPA accidentally destroyed it
                this.tracker.refreshWidgetState();
            } else {
                // Restore launcher display on page transition so it's not permanently lost
                const launcher = document.getElementById('algo-fsrs-launcher') as HTMLElement | null;
                const container = document.getElementById('algo-fsrs-container') as HTMLElement | null;
                const showLauncher = this.state.extensionSettings?.showLauncher !== false;
                if (launcher && container && container.style.display !== 'block' && showLauncher) {
                    launcher.style.display = 'flex';
                }

                this.tracker.refreshWidgetState();
            }
            this.highlighter.applyHighlightsForCurrentPage();
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('ContentScript', `Error triggering UI update: ${errorMessage}`, { err });
            // Comment: Non-fatal UI refresh error on page navigation
        }
    }

    /**
     * Updates visual class names (such as the `.light-theme` toggle) on active extension container elements
     * to reflect the user's selected theme preference.
     * 
     * @returns {void}
     */
    applyThemeClass(): void {
        try {
            const launcher = document.getElementById('algo-fsrs-launcher') as HTMLElement | null;
            const container = document.getElementById('algo-fsrs-container') as HTMLElement | null;
            const tooltip = document.getElementById('algo-highlight-tooltip') as HTMLElement | null;

            const isLight = this.state.currentTheme === 'light';

            if (launcher) launcher.classList.toggle('light-theme', isLight);
            if (container) container.classList.toggle('light-theme', isLight);
            if (tooltip) tooltip.classList.toggle('light-theme', isLight);

            document.querySelectorAll('.algo-custom-notification').forEach((n: Element) => {
                n.classList.toggle('light-theme', isLight);
            });
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('ContentScript', `Error applying theme class: ${errorMessage}`, { err });
            // Comment: Catch theme class DOM updates error gracefully
        }
    }

    /**
     * Centralized helper to apply global FSRS scheduling parameters (weights, decay, factor, target retention)
     * directly onto the active scheduler instance.
     * 
     * @private
     * @param {Partial<FSRSParameters>} params - Partial FSRS parameter payload.
     * @returns {void}
     */
    private applyFsrsGlobalParams(params: Partial<FSRSParameters>): void {
        if (!params || !this.state.scheduler) return;
        const scheduler = this.state.scheduler as unknown as { w?: number[], decay?: number, factor?: number, requestRetention?: number };
        if (params.w !== undefined) scheduler.w = params.w;
        if (params.decay !== undefined) scheduler.decay = params.decay;
        if (params.factor !== undefined) scheduler.factor = params.factor;
        if (params.requestRetention !== undefined) scheduler.requestRetention = params.requestRetention;
    }
}

try {
    getAlgoRecallGlobal().Orchestrator = AlgoRecallOrchestrator;
} catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    Logger.error('ContentScript', `Failed to assign Orchestrator on window global scope: ${errorMessage}`, { err });
}

// Auto-run coordinates bootstrapping inside content scope
document.addEventListener('DOMContentLoaded', () => {
    try {
        const algoGlobal = getAlgoRecallGlobal();
        algoGlobal.orchestrator = new AlgoRecallOrchestrator();
        algoGlobal.orchestrator.init();
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : String(err);
        Logger.error('ContentScript', `Error during DOMContentLoaded orchestrator boot: ${errorMessage}`, { err });
    }
});

// Fallback if DOMContentLoaded fired early
if (document.readyState === 'interactive' || document.readyState === 'complete') {
    try {
        const algoGlobal = getAlgoRecallGlobal();
        if (!algoGlobal.orchestrator) {
            algoGlobal.orchestrator = new AlgoRecallOrchestrator();
            algoGlobal.orchestrator.init();
        }
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : String(err);
        Logger.error('ContentScript', `Error during readyState orchestrator fallback boot: ${errorMessage}`, { err });
    }
}

// Global Error Handlers for Content Script Isolation
window.addEventListener('error', function (event: ErrorEvent) {
    try {
        const filename = event.filename || '';
        const message = event.message || '';
        const isCurrentExtensionError =
            isExtensionContextValid() && Boolean(filename) && filename.includes(chrome.runtime.id);
        const isPostInvalidationExtensionError =
            !isExtensionContextValid() &&
            ((Boolean(INITIAL_RUNTIME_ID) && filename.includes(INITIAL_RUNTIME_ID)) ||
                filename.startsWith('chrome-extension://') ||
                filename.startsWith('moz-extension://') ||
                filename.startsWith('safari-web-extension://') ||
                message.includes('Extension context invalidated'));

        if (isCurrentExtensionError || isPostInvalidationExtensionError) {
            Logger.error('ContentScript', 'Unhandled runtime error', { message: event.message, filename: event.filename, lineno: event.lineno, colno: event.colno, error: event.error });
        }
    } catch (err) {
        // Comment: Suppress recursive logging error during window error handler
        try {
            Logger.warn('ContentScript', 'Suppressed error in window error handler', { err });
        } catch {
            // Silently suppress in production
        }
    }
});

window.addEventListener('unhandledrejection', function (event: PromiseRejectionEvent) {
    try {
        Logger.error('ContentScript', 'Unhandled promise rejection', { reason: event?.reason });
    } catch (err) {
        // Comment: Suppress recursive logging error during window unhandled rejection handler
        try {
            Logger.warn('ContentScript', 'Suppressed error in window unhandledrejection handler', { err });
        } catch {
            // Silently suppress in production
        }
    }
});
