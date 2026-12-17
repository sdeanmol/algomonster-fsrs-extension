/**
 * @file Dynamic Site Permission & Content Script Helpers
 * @module features/common/utils/sitePermissions
 * @context Shared across Background Service Worker, Websites Manager, and Popup UI
 * @description Centralizes origin match patterns, dynamic content script configs,
 * host permission checks, and user-gesture permission requests for custom whitelisted domains.
 */

import { Logger } from '../logger';

export const DYNAMIC_SCRIPT_JS = [
    'features/common/marked.min.js',
    'dist/fsrsScheduler.bundle.js',
    'content/content.js'
] as const;

export const DYNAMIC_SCRIPT_CSS = ['features/highlighter/style.css'] as const;
export const DYNAMIC_SCRIPT_RUN_AT = 'document_idle' as const;

export interface DynamicSiteScriptConfig {
    id: string;
    matches: string[];
    js: string[];
    css: string[];
    runAt: 'document_idle';
    allFrames: boolean;
}

/**
 * Returns the Chrome host match pattern for a domain and its subdomains.
 */
export function getOriginPattern(domain: string): string {
    return `*://*.${domain}/*`;
}

/**
 * Returns the deterministic `chrome.scripting` registration ID for a custom domain.
 */
export function getDynamicScriptId(domain: string): string {
    return `site-${domain.replace(/[^a-z0-9]/g, '-')}`;
}

/**
 * Builds the `chrome.scripting.registerContentScripts` payload for a custom domain.
 */
export function buildDynamicScriptConfig(domain: string): DynamicSiteScriptConfig {
    return {
        id: getDynamicScriptId(domain),
        matches: [getOriginPattern(domain)],
        js: [...DYNAMIC_SCRIPT_JS],
        css: [...DYNAMIC_SCRIPT_CSS],
        runAt: DYNAMIC_SCRIPT_RUN_AT,
        allFrames: true
    };
}

/**
 * Checks whether Chrome currently holds host permission for the given domain.
 */
export function hasHostPermission(domain: string): Promise<boolean> {
    if (typeof chrome === 'undefined') return Promise.resolve(false);
    const permsApi = (chrome as unknown as {
        permissions?: {
            contains?: (
                details: { origins: string[] },
                callback?: (result: boolean) => void
            ) => Promise<boolean> | void;
        };
    }).permissions;

    if (!permsApi || typeof permsApi.contains !== 'function') {
        return Promise.resolve(false);
    }

    const originPattern = getOriginPattern(domain);
    return new Promise((resolve) => {
        try {
            let settled = false;
            const finish = (granted: boolean) => {
                if (settled) return;
                settled = true;
                resolve(Boolean(granted));
            };
            const maybePromise = permsApi.contains!({ origins: [originPattern] }, finish);
            if (maybePromise && typeof (maybePromise as Promise<boolean>).then === 'function') {
                (maybePromise as Promise<boolean>).then(finish).catch(() => finish(false));
            }
        } catch {
            resolve(false);
        }
    });
}

/**
 * Registers (or updates if already registered) the dynamic content script for a custom domain.
 */
export async function registerDynamicSiteScript(domain: string): Promise<{ ok: boolean; error?: string }> {
    if (typeof chrome === 'undefined') {
        return { ok: false, error: 'Chrome APIs unavailable' };
    }
    const scriptingApi = (chrome as unknown as {
        scripting?: {
            getRegisteredContentScripts?: (filter?: { ids?: string[] }) => Promise<Array<{ id: string }>>;
            registerContentScripts?: (scripts: DynamicSiteScriptConfig[]) => Promise<void>;
            updateContentScripts?: (scripts: DynamicSiteScriptConfig[]) => Promise<void>;
        };
    }).scripting;

    if (!scriptingApi || typeof scriptingApi.registerContentScripts !== 'function') {
        return { ok: false, error: 'chrome.scripting API unavailable' };
    }

    const config = buildDynamicScriptConfig(domain);
    try {
        let alreadyRegistered = false;
        if (typeof scriptingApi.getRegisteredContentScripts === 'function') {
            const existing = await scriptingApi.getRegisteredContentScripts({ ids: [config.id] });
            alreadyRegistered = Array.isArray(existing) && existing.some((s) => s.id === config.id);
        }

        if (alreadyRegistered && typeof scriptingApi.updateContentScripts === 'function') {
            await scriptingApi.updateContentScripts([config]);
        } else {
            await scriptingApi.registerContentScripts([config]);
        }
        return { ok: true };
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        Logger.error('SitePermissions', `Failed to register dynamic script for ${domain}: ${msg}`, { domain, err });
        return { ok: false, error: msg };
    }
}

/**
 * Requests host permission synchronously inside a user-gesture handler and registers the dynamic script.
 */
export function requestAndEnableSite(
    domain: string,
    callback: (result: { granted: boolean; registered: boolean; error?: string }) => void
): void {
    if (typeof chrome === 'undefined' || !chrome.permissions?.request) {
        callback({ granted: false, registered: false, error: 'chrome.permissions.request unavailable' });
        return;
    }

    const originPattern = getOriginPattern(domain);
    chrome.permissions.request({ origins: [originPattern] }, (granted: boolean) => {
        if (chrome.runtime?.lastError) {
            const msg = chrome.runtime.lastError.message || String(chrome.runtime.lastError);
            Logger.error('SitePermissions', `Permission request failed for ${domain}: ${msg}`, { domain });
            callback({ granted: false, registered: false, error: msg });
            return;
        }
        if (!granted) {
            callback({ granted: false, registered: false });
            return;
        }
        void registerDynamicSiteScript(domain).then((res) => {
            callback({ granted: true, registered: res.ok, error: res.error });
        });
    });
}
