import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import {
    getOriginPattern,
    getDynamicScriptId,
    buildDynamicScriptConfig,
    hasHostPermission,
    registerDynamicSiteScript
} from '@common/utils/sitePermissions';

describe('sitePermissions', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('builds origin pattern, script id, and script config for a domain', () => {
        expect(getOriginPattern('algomaster.io')).toBe('*://*.algomaster.io/*');
        expect(getDynamicScriptId('algomaster.io')).toBe('site-algomaster-io');
        expect(buildDynamicScriptConfig('algomaster.io')).toEqual({
            id: 'site-algomaster-io',
            matches: ['*://*.algomaster.io/*'],
            js: ['features/common/marked.min.js', 'dist/fsrsScheduler.bundle.js', 'content/content.js'],
            css: ['features/highlighter/style.css'],
            runAt: 'document_idle',
            allFrames: true
        });
    });

    it('checks host permission via chrome.permissions.contains', async () => {
        (chrome as any).permissions = {
            contains: jest.fn((_opts: any, cb?: (granted: boolean) => void) => {
                if (typeof cb === 'function') cb(true);
                return Promise.resolve(true);
            })
        };
        await expect(hasHostPermission('algomaster.io')).resolves.toBe(true);

        (chrome as any).permissions.contains = jest.fn((_opts: any, cb?: (granted: boolean) => void) => {
            if (typeof cb === 'function') cb(false);
            return Promise.resolve(false);
        });
        await expect(hasHostPermission('algomaster.io')).resolves.toBe(false);
    });

    it('registers missing dynamic script and updates existing one', async () => {
        const registerContentScripts = jest.fn((_scripts?: unknown) => Promise.resolve());
        const updateContentScripts = jest.fn((_scripts?: unknown) => Promise.resolve());
        (chrome as any).scripting = {
            getRegisteredContentScripts: jest.fn(() => Promise.resolve([])),
            registerContentScripts,
            updateContentScripts
        };

        const res1 = await registerDynamicSiteScript('algomaster.io');
        expect(res1.ok).toBe(true);
        expect(registerContentScripts).toHaveBeenCalledWith([buildDynamicScriptConfig('algomaster.io')]);

        (chrome as any).scripting.getRegisteredContentScripts = jest.fn(() =>
            Promise.resolve([{ id: 'site-algomaster-io' }])
        );
        const res2 = await registerDynamicSiteScript('algomaster.io');
        expect(res2.ok).toBe(true);
        expect(updateContentScripts).toHaveBeenCalledWith([buildDynamicScriptConfig('algomaster.io')]);
    });
});
