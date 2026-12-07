/**
 * @file Shadow DOM Controller for the Active-Recall Occlusion Box
 * @module features/occlusion/occlusionController
 * @description Manages the isolated `#algo-occlusion-host` Shadow DOM container,
 * encapsulated styles, Preact render lifecycle, and storage persistence.
 */

import { h, render } from 'preact';
import { Logger } from '@common/logger';
import { DEFAULT_OCCLUSION_SETTINGS } from '@common/constants';
import { ErrorBoundary } from '@common/ui/components/ErrorBoundary';
import { OcclusionBoxSettings } from '../../types/domain';
import { OcclusionBox } from './OcclusionBox';
import { normalizeOcclusionSettings } from './occlusionUtils';
import { isExtensionContextValid } from '@common/utils/extensionContext';

export const OCCLUSION_HOST_ID = 'algo-occlusion-host';

const OCCLUSION_SHADOW_STYLES = `
:host {
    all: initial;
    position: fixed;
    inset: 0;
    pointer-events: none;
    z-index: 2147483645;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
}

*, *::before, *::after {
    box-sizing: border-box;
}

.algo-occlusion-box {
    position: fixed;
    pointer-events: auto;
    border-radius: 12px;
    border: 1px solid rgba(255, 255, 255, 0.16);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.24), 0 1px 3px rgba(0, 0, 0, 0.14);
    overflow: visible;
    cursor: grab;
    touch-action: none;
    -webkit-user-select: none;
    user-select: none;
}

.algo-occlusion-box.is-dragging {
    cursor: grabbing;
}

.algo-occlusion-fill {
    position: absolute;
    inset: 0;
    border-radius: 11px;
    pointer-events: none;
    transition: background-color 0.12s ease;
}

.algo-occlusion-toolbar {
    position: relative;
    z-index: 2;
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 4px 6px;
    margin: 6px;
    border-radius: 10px;
    background: rgba(20, 22, 28, 0.86);
    backdrop-filter: blur(16px) saturate(160%);
    -webkit-backdrop-filter: blur(16px) saturate(160%);
    border: 1px solid rgba(255, 255, 255, 0.12);
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2);
    color: #f8fafc;
    font-size: 11px;
    line-height: 1;
    width: fit-content;
    max-width: calc(100% - 12px);
    flex-wrap: wrap;
}

.algo-occlusion-divider {
    width: 1px;
    height: 14px;
    background: rgba(255, 255, 255, 0.14);
    flex-shrink: 0;
}

.algo-occlusion-drag-handle,
.algo-occlusion-close-btn,
.algo-occlusion-peek-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-inline-size: 24px;
    min-block-size: 24px;
    border: 1px solid transparent;
    background: rgba(255, 255, 255, 0.08);
    color: #f8fafc;
    border-radius: 6px;
    cursor: pointer;
    padding: 3px 7px;
    font-size: 11px;
    font-weight: 600;
    line-height: 1;
    transition: background-color 0.15s ease, border-color 0.15s ease;
}

.algo-occlusion-drag-handle {
    cursor: grab;
    touch-action: none;
    -webkit-user-select: none;
    user-select: none;
    padding: 3px;
}

.algo-occlusion-drag-handle.dragging {
    cursor: grabbing;
}

@media (hover: hover) {
    .algo-occlusion-drag-handle:hover,
    .algo-occlusion-peek-btn:hover {
        background: rgba(255, 255, 255, 0.18);
    }

    .algo-occlusion-close-btn:hover {
        background: rgba(239, 68, 68, 0.32);
        border-color: rgba(248, 113, 113, 0.6);
    }

    .algo-occlusion-swatch:hover {
        transform: scale(1.12);
    }
}

.algo-occlusion-peek-btn[aria-pressed="true"],
.algo-occlusion-peek-btn.is-active {
    background: rgba(168, 199, 250, 0.24);
    border-color: rgba(168, 199, 250, 0.6);
    color: #d3e3fd;
}

.algo-occlusion-close-btn {
    padding: 3px;
    margin-left: auto;
}

.algo-occlusion-colors {
    display: inline-flex;
    align-items: center;
    gap: 4px;
}

.algo-occlusion-swatch {
    width: 15px;
    height: 15px;
    border-radius: 50%;
    border: 1.5px solid rgba(255, 255, 255, 0.35);
    padding: 0;
    cursor: pointer;
    transition: transform 0.12s ease, border-color 0.12s ease;
}

.algo-occlusion-swatch.is-selected {
    border-color: #ffffff;
    box-shadow: 0 0 0 1.5px #a8c7fa;
}

.algo-occlusion-color-input {
    width: 20px;
    height: 18px;
    padding: 0;
    border: 1px solid rgba(255, 255, 255, 0.25);
    border-radius: 4px;
    background: transparent;
    cursor: pointer;
}

.algo-occlusion-opacity-group {
    display: inline-flex;
    align-items: center;
    gap: 5px;
}

.algo-occlusion-opacity-slider {
    width: 68px;
    height: 16px;
    margin: 0;
    accent-color: #38bdf8;
    cursor: pointer;
}

.algo-occlusion-opacity-value {
    min-width: 32px;
    text-align: right;
    font-variant-numeric: tabular-nums;
    color: #cbd5e1;
    font-weight: 600;
}

.algo-occlusion-drag-handle:focus-visible,
.algo-occlusion-close-btn:focus-visible,
.algo-occlusion-peek-btn:focus-visible,
.algo-occlusion-swatch:focus-visible,
.algo-occlusion-color-input:focus-visible,
.algo-occlusion-opacity-slider:focus-visible {
    outline: 2px solid #a8c7fa;
    outline-offset: 2px;
}

@media (pointer: coarse) {
    .algo-occlusion-drag-handle,
    .algo-occlusion-close-btn,
    .algo-occlusion-peek-btn {
        min-inline-size: 32px;
        min-block-size: 32px;
    }

    .algo-occlusion-swatch {
        width: 20px;
        height: 20px;
    }
}

@media (prefers-reduced-motion: reduce) {
    .algo-occlusion-fill,
    .algo-occlusion-drag-handle,
    .algo-occlusion-close-btn,
    .algo-occlusion-peek-btn,
    .algo-occlusion-swatch {
        transition: none !important;
        transform: none !important;
    }
}

@media (forced-colors: active) {
    .algo-occlusion-box,
    .algo-occlusion-toolbar,
    .algo-occlusion-drag-handle,
    .algo-occlusion-close-btn,
    .algo-occlusion-peek-btn {
        border-color: ButtonText;
    }

    .algo-occlusion-peek-btn[aria-pressed="true"],
    .algo-occlusion-peek-btn.is-active {
        background: Highlight;
        color: HighlightText;
    }
}

/* 8-way resize handles */
.algo-occlusion-resize {
    position: absolute;
    z-index: 3;
    touch-action: none;
    -webkit-user-select: none;
    user-select: none;
}

.algo-occlusion-resize-n {
    top: -4px;
    left: 10px;
    right: 10px;
    height: 8px;
    cursor: ns-resize;
}

.algo-occlusion-resize-s {
    bottom: -4px;
    left: 10px;
    right: 10px;
    height: 8px;
    cursor: ns-resize;
}

.algo-occlusion-resize-e {
    right: -4px;
    top: 10px;
    bottom: 10px;
    width: 8px;
    cursor: ew-resize;
}

.algo-occlusion-resize-w {
    left: -4px;
    top: 10px;
    bottom: 10px;
    width: 8px;
    cursor: ew-resize;
}

.algo-occlusion-resize-nw {
    top: -5px;
    left: -5px;
    width: 12px;
    height: 12px;
    cursor: nwse-resize;
}

.algo-occlusion-resize-ne {
    top: -5px;
    right: -5px;
    width: 12px;
    height: 12px;
    cursor: nesw-resize;
}

.algo-occlusion-resize-sw {
    bottom: -5px;
    left: -5px;
    width: 12px;
    height: 12px;
    cursor: nesw-resize;
}

.algo-occlusion-resize-se {
    bottom: -5px;
    right: -5px;
    width: 12px;
    height: 12px;
    cursor: nwse-resize;
}

.visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
}
`;

export class OcclusionController {
    private settings: OcclusionBoxSettings = { ...DEFAULT_OCCLUSION_SETTINGS };
    private hostEl: HTMLElement | null = null;
    private mountRoot: HTMLElement | null = null;

    getSettings(): OcclusionBoxSettings {
        return { ...this.settings };
    }

    isEnabled(): boolean {
        return this.settings.enabled;
    }

    /**
     * Applies updated occlusion settings (e.g. from storage init or storage.onChanged)
     * and mounts/updates/unmounts the Shadow DOM overlay accordingly.
     */
    applySettings(rawSettings: unknown): void {
        try {
            this.settings = normalizeOcclusionSettings(rawSettings);
            if (this.settings.enabled) {
                this.renderBox();
            } else {
                this.unmount();
            }
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            Logger.error('Occlusion', `Failed to apply occlusion settings: ${msg}`, { err });
            this.unmount();
        }
    }

    /**
     * Toggles or explicitly sets the occlusion box enabled state and persists it to storage.
     */
    toggle(forceEnabled?: boolean): boolean {
        try {
            const nextEnabled = typeof forceEnabled === 'boolean' ? forceEnabled : !this.settings.enabled;
            const nextSettings: OcclusionBoxSettings = {
                ...this.settings,
                enabled: nextEnabled
            };
            this.commitSettings(nextSettings);
            return nextEnabled;
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            Logger.error('Occlusion', `Failed to toggle occlusion box: ${msg}`, { err });
            return this.settings.enabled;
        }
    }

    private commitSettings = (nextSettings: OcclusionBoxSettings): void => {
        try {
            const normalized = normalizeOcclusionSettings(nextSettings);
            this.settings = normalized;
            if (normalized.enabled) {
                this.renderBox();
            } else {
                this.unmount();
            }
            this.persistSettings(normalized);
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            Logger.error('Occlusion', `Failed to commit occlusion settings: ${msg}`, { err });
        }
    };

    private handleClose = (): void => {
        try {
            this.commitSettings({
                ...this.settings,
                enabled: false
            });
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            Logger.error('Occlusion', `Failed to close occlusion box: ${msg}`, { err });
            this.unmount();
        }
    };

    private persistSettings(nextSettings: OcclusionBoxSettings): void {
        try {
            if (isExtensionContextValid() && typeof chrome !== 'undefined' && chrome.storage?.local) {
                chrome.storage.local.set({ occlusionSettings: nextSettings });
            }
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            Logger.warn('Occlusion', `Failed to persist occlusionSettings: ${msg}`);
        }
    }

    private ensureShadowHost(): HTMLElement | null {
        try {
            if (typeof document === 'undefined' || !document.body) return null;

            let host = document.getElementById(OCCLUSION_HOST_ID);
            if (!host) {
                host = document.createElement('div');
                host.id = OCCLUSION_HOST_ID;
                document.body.appendChild(host);
            } else if (!document.body.contains(host)) {
                document.body.appendChild(host);
            }

            let shadow = host.shadowRoot;
            if (!shadow) {
                shadow = host.attachShadow({ mode: 'open', delegatesFocus: true });
                const styleEl = document.createElement('style');
                styleEl.textContent = OCCLUSION_SHADOW_STYLES;
                shadow.appendChild(styleEl);

                const root = document.createElement('div');
                root.className = 'algo-occlusion-root';
                shadow.appendChild(root);
                this.mountRoot = root;
            } else if (!this.mountRoot || !shadow.contains(this.mountRoot)) {
                this.mountRoot = shadow.querySelector('.algo-occlusion-root') as HTMLElement | null;
                if (!this.mountRoot) {
                    const root = document.createElement('div');
                    root.className = 'algo-occlusion-root';
                    shadow.appendChild(root);
                    this.mountRoot = root;
                }
            }

            this.hostEl = host;
            return this.mountRoot;
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            Logger.error('Occlusion', `Failed to create Shadow DOM host: ${msg}`, { err });
            return null;
        }
    }

    private renderBox(): void {
        try {
            const root = this.ensureShadowHost();
            if (!root) return;
            render(
                h(
                    ErrorBoundary,
                    {
                        name: 'OcclusionBox',
                        compact: true,
                        fallbackTitle: 'Occlusion Box Error',
                        fallback: (errorMessage: string, reset: () => void) =>
                            h(
                                'div',
                                {
                                    className: 'algo-occlusion-error-fallback',
                                    role: 'alert',
                                    style: {
                                        position: 'fixed',
                                        top: '16px',
                                        right: '16px',
                                        pointerEvents: 'auto',
                                        maxWidth: '280px',
                                        padding: '10px 12px',
                                        borderRadius: '8px',
                                        background: 'rgba(127, 29, 29, 0.94)',
                                        border: '1px solid rgba(248, 113, 113, 0.5)',
                                        color: '#fecaca',
                                        fontSize: '12px',
                                        lineHeight: '1.4',
                                        boxShadow: '0 8px 24px rgba(0, 0, 0, 0.35)'
                                    }
                                },
                                h('div', { style: { fontWeight: 600, marginBottom: '4px' } }, 'Occlusion Box Error'),
                                h('div', { style: { opacity: 0.9, marginBottom: '8px', wordBreak: 'break-word' } }, errorMessage),
                                h(
                                    'div',
                                    { style: { display: 'flex', gap: '6px' } },
                                    h(
                                        'button',
                                        {
                                            type: 'button',
                                            className: 'algo-occlusion-error-retry',
                                            onClick: reset,
                                            style: {
                                                padding: '4px 10px',
                                                borderRadius: '6px',
                                                border: '1px solid rgba(255, 255, 255, 0.25)',
                                                background: 'rgba(255, 255, 255, 0.14)',
                                                color: '#ffffff',
                                                cursor: 'pointer',
                                                fontSize: '11px',
                                                fontWeight: 600
                                            }
                                        },
                                        'Retry'
                                    ),
                                    h(
                                        'button',
                                        {
                                            type: 'button',
                                            className: 'algo-occlusion-error-dismiss',
                                            onClick: this.handleClose,
                                            style: {
                                                padding: '4px 10px',
                                                borderRadius: '6px',
                                                border: '1px solid rgba(255, 255, 255, 0.2)',
                                                background: 'transparent',
                                                color: '#fecaca',
                                                cursor: 'pointer',
                                                fontSize: '11px',
                                                fontWeight: 600
                                            }
                                        },
                                        'Dismiss'
                                    )
                                )
                            )
                    },
                    h(OcclusionBox, {
                        settings: this.settings,
                        onCommit: this.commitSettings,
                        onClose: this.handleClose
                    })
                ),
                root
            );
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            Logger.error('Occlusion', `Failed to render OcclusionBox: ${msg}`, { err });
            this.unmount();
        }
    }

    unmount(): void {
        try {
            if (this.mountRoot) {
                render(null, this.mountRoot);
            }
            const host = this.hostEl || (typeof document !== 'undefined' ? document.getElementById(OCCLUSION_HOST_ID) : null);
            if (host) {
                host.remove();
            }
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            Logger.debug('Occlusion', `Ignored unmount error: ${msg}`);
        } finally {
            this.hostEl = null;
            this.mountRoot = null;
        }
    }

    destroy(): void {
        this.unmount();
    }
}
