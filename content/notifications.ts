/**
 * @file content/notifications.ts
 * @description In-page interactive alert and review notification overlay system.
 * Injects custom floating toast notifications directly into host DOM, enabling users
 * to review due cards, snooze notifications, or dismiss alerts without leaving the page.
 * 
 * Context: Content script isolation layer (injected into whitelisted problem solving tabs).
 * 
 * Key Exports:
 * - `Notifier`: Static notification controller class managing toast rendering, animations, and actions.
 * - `NotificationToast`: Pure Preact functional component rendering notification content.
 */

import { h, Fragment, FunctionalComponent, render } from 'preact';
import { Logger } from '@common/logger';
import { ErrorBoundary } from '@common/ui/components/ErrorBoundary';
import { AlgoRecallState, getAlgoRecallGlobal } from './state';
import { MessageResponse } from '../types/domain';
import { SNOOZE_DEFAULT_MINUTES } from '../features/common/constants';

export interface NotificationToastProps {
    title: string;
    message: string;
    type: string;
    onClose: () => void;
    onDismiss?: () => void;
    onReview?: () => void;
    onSnooze?: () => void;
}

export const NotificationToast: FunctionalComponent<NotificationToastProps> = ({
    title,
    message,
    type,
    onClose,
    onDismiss,
    onReview,
    onSnooze
}) => {
    const isReview = type === 'review';
    const iconClass = isReview ? 'algo-notif-icon review' : 'algo-notif-icon';

    const reviewSvg = h('svg', {
        class: 'svg-icon',
        viewBox: '0 0 24 24',
        'aria-hidden': 'true',
        style: { stroke: 'var(--w-primary)', width: '16px', height: '16px' }
    }, [
        h('path', { d: 'M9.5 2A2.5 2.5 0 0 1 12 4.5v15a2.5 2.5 0 0 1-2.5 2.5C6 22 4 19.5 4 17c0-1.5 1-2.5 1-3.5 0-1-1-2-1-3.5 0-2.5 2-5 5.5-6z' }),
        h('path', { d: 'M14.5 2A2.5 2.5 0 0 0 12 4.5v15a2.5 2.5 0 0 0 2.5 2.5C18 22 20 19.5 20 17c0-1.5-1-2.5-1-3.5 0-1 1-2 1-3.5 0-2.5-2-5-5.5-6z' }),
        h('path', { d: 'M12 8h2M12 12h3M12 16h2M10 8h2M9 12h3M10 16h2' })
    ]);

    const alertSvg = h('svg', {
        class: 'svg-icon',
        viewBox: '0 0 24 24',
        'aria-hidden': 'true',
        style: { stroke: 'var(--w-primary)', width: '16px', height: '16px' }
    }, [
        h('path', { d: 'M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9' }),
        h('path', { d: 'M13.73 21a2 2 0 0 1-3.46 0' })
    ]);

    return h(Fragment, null, [
        h('div', { class: 'algo-notif-header' }, [
            h('div', { class: 'algo-notif-header-left' }, [
                h('span', { class: iconClass }, isReview ? reviewSvg : alertSvg),
                h('span', { class: 'algo-notif-title' }, title)
            ]),
            h('button', {
                id: 'algo-notif-btn-close',
                type: 'button',
                class: 'algo-notif-close',
                'aria-label': 'Close',
                title: 'Close',
                onClick: onClose
            }, '×')
        ]),
        h('p', { class: 'algo-notif-message' }, message),
        isReview
            ? h('div', { class: 'algo-notif-buttons' }, [
                h('button', {
                    id: 'algo-notif-btn-review',
                    class: 'algo-notif-btn algo-notif-btn-primary',
                    onClick: onReview
                }, 'Review Now'),
                h('button', {
                    id: 'algo-notif-btn-snooze',
                    class: 'algo-notif-btn algo-notif-btn-secondary',
                    onClick: onSnooze
                }, 'Snooze (15m)')
            ])
            : h('div', { class: 'algo-notif-buttons' }, [
                h('button', {
                    id: 'algo-notif-btn-dismiss',
                    class: 'algo-notif-btn algo-notif-btn-secondary',
                    style: { width: '100%' },
                    onClick: onDismiss
                }, 'Dismiss')
            ])
    ]);
};

/**
 * @class PageNotifier
 * @description Injects and manages interactive alerts and notifications directly inside the host page DOM.
 * Handles user actions such as dismissing, snoozing reviews for 15 minutes, or instantly expanding
 * the review widget panel on active tabs.
 */
export class Notifier {
    /**
     * Creates and appends an interactive custom floating notification popup card inside the current tab body.
     * Auto-dismisses standard alert flags after 6 seconds; review reminder flags remain sticky.
     * 
     * @param {string} title - The header title string of the notification.
     * @param {string} message - Descriptive text message.
     * @param {string} type - Notification type: 'review' (displays review/snooze options) or 'test'/other (simple alert).
     * @param {number} [count] - Optional counter indicating total due review items.
     * @fires chrome.runtime.sendMessage Sends `snooze_notification` message when the user clicks snooze.
     * @returns {void}
     */
    static showPageNotification(title: string, message: string, type: string, count?: number): void {
        try {
            // Prevent double notifications by removing the old one first
            const existing = document.getElementById('algo-custom-notification-el');
            if (existing) {
                try {
                    render(null, existing);
                } catch (unmountErr) {
                    const errorMessage = unmountErr instanceof Error ? unmountErr.message : String(unmountErr);
                    Logger.debug('Notifier', `Error unmounting previous notification: ${errorMessage}`, { unmountErr });
                }
                existing.remove();
            }

            const notification = document.createElement('div');
            notification.id = 'algo-custom-notification-el';
            notification.className = 'algo-custom-notification';
            notification.setAttribute('role', type === 'review' ? 'alert' : 'status');
            notification.setAttribute('aria-live', type === 'review' ? 'assertive' : 'polite');
            
            const state = getAlgoRecallGlobal().state;
            if (state && state.currentTheme === 'light') {
                notification.classList.add('light-theme');
            }

            const cleanupDom = () => {
                try {
                    render(null, notification);
                    notification.remove();
                } catch (removeErr) {
                    const errorMessage = removeErr instanceof Error ? removeErr.message : String(removeErr);
                    Logger.debug('Notifier', `Ignore DOM removal error if element was already removed: ${errorMessage}`, { removeErr });
                }
            };

            let autoDismissTimer: ReturnType<typeof setTimeout> | null = null;
            let onEscapeKey: ((e: KeyboardEvent) => void) | null = null;

            // Helper to dismiss
            const dismissNotification = () => {
                try {
                    if (onEscapeKey) {
                        document.removeEventListener('keydown', onEscapeKey);
                        onEscapeKey = null;
                    }
                    notification.classList.remove('show');
                    const prefersReducedMotion =
                        typeof window !== 'undefined' &&
                        typeof window.matchMedia === 'function' &&
                        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
                    if (prefersReducedMotion) {
                        cleanupDom();
                        return;
                    }
                    notification.addEventListener('transitionend', cleanupDom, { once: true });
                } catch (dismissErr) {
                    // Comment: Direct cleanup fallback if transition fails
                    const errorMessage = dismissErr instanceof Error ? dismissErr.message : String(dismissErr);
                    Logger.error('Notifier', `Error in dismissNotification helper: ${errorMessage}`, { dismissErr });
                    cleanupDom();
                }
            };

            onEscapeKey = (e: KeyboardEvent) => {
                if (e.key === 'Escape') {
                    if (autoDismissTimer) clearTimeout(autoDismissTimer);
                    dismissNotification();
                }
            };
            document.addEventListener('keydown', onEscapeKey);

            // Auto-dismiss after 6 seconds for test notifications, or keep review sticky if required
            if (type !== 'review') {
                autoDismissTimer = setTimeout(dismissNotification, 6000);
            }

            const handleClose = () => {
                try {
                    if (autoDismissTimer) clearTimeout(autoDismissTimer);
                    dismissNotification();
                } catch (err) {
                    const errorMessage = err instanceof Error ? err.message : String(err);
                    Logger.error('Notifier', `Error closing notification: ${errorMessage}`, { err });
                }
            };

            const handleDismiss = () => {
                try {
                    if (autoDismissTimer) clearTimeout(autoDismissTimer);
                    dismissNotification();
                } catch (err) {
                    const errorMessage = err instanceof Error ? err.message : String(err);
                    Logger.error('Notifier', `Error dismissing notification: ${errorMessage}`, { err });
                }
            };

            const handleSnooze = () => {
                try {
                    if (autoDismissTimer) clearTimeout(autoDismissTimer);
                    dismissNotification();
                    if (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.sendMessage === 'function') {
                        chrome.runtime.sendMessage({ action: 'snooze_notification', minutes: SNOOZE_DEFAULT_MINUTES }, (_response?: MessageResponse) => {
                            try {
                                if (chrome.runtime?.lastError) {
                                    const errorMessage = chrome.runtime.lastError.message || String(chrome.runtime.lastError);
                                    Logger.error('Notifier', `Error sending snooze message: ${errorMessage}`, { error: chrome.runtime.lastError });
                                }
                            } catch (msgErr) {
                                const errorMessage = msgErr instanceof Error ? msgErr.message : String(msgErr);
                                Logger.error('Notifier', `Error handling snooze response callback: ${errorMessage}`, { msgErr });
                            }
                        });
                    }
                } catch (err) {
                    const errorMessage = err instanceof Error ? err.message : String(err);
                    Logger.error('Notifier', `Context invalidation on snooze message: ${errorMessage}`, { err });
                }
            };

            const handleReview = () => {
                try {
                    if (autoDismissTimer) clearTimeout(autoDismissTimer);
                    dismissNotification();
                    
                    // Open/Show the scheduler container and start the review flow!
                    const launcher = document.getElementById('algo-fsrs-launcher');
                    const container = document.getElementById('algo-fsrs-container');
                    
                    if (launcher) launcher.style.display = 'none';
                    if (container) {
                        container.style.display = 'block';
                        const orchestrator = getAlgoRecallGlobal().orchestrator;
                        if (orchestrator && orchestrator.tracker) {
                            orchestrator.tracker.refreshWidgetState();
                            orchestrator.tracker.startReview();
                        }
                    }
                } catch (err) {
                    const errorMessage = err instanceof Error ? err.message : String(err);
                    Logger.error('Notifier', `Error initiating review session from notification: ${errorMessage}`, { err });
                }
            };

            render(
                h(
                    ErrorBoundary,
                    { name: 'NotificationToast', compact: true, fallbackTitle: 'Notification unavailable' },
                    h(NotificationToast, {
                        title,
                        message,
                        type,
                        onClose: handleClose,
                        onDismiss: handleDismiss,
                        onReview: handleReview,
                        onSnooze: handleSnooze
                    })
                ),
                notification
            );

            document.body.appendChild(notification);

            // Force style recalculation for smooth transition
            requestAnimationFrame(() => {
                try {
                    notification.classList.add('show');
                } catch (animErr) {
                    // Comment: Safe recovery in animation frame style update
                    const errorMessage = animErr instanceof Error ? animErr.message : String(animErr);
                    Logger.error('Notifier', `Error toggling notification show class: ${errorMessage}`, { animErr });
                }
            });
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Notifier', `Failed to render page notification: ${errorMessage}`, { title, type, count, err });
            // Comment: Non-fatal page notification error, host page layout remains unaffected
        }
    }
}

try {
    getAlgoRecallGlobal().Notifier = Notifier;
} catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    Logger.error('Notifier', `Failed to assign Notifier on window global scope: ${errorMessage}`, { err });
    // Comment: Non-fatal global scope registration error
}
