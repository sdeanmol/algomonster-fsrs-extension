/**
 * @file tests/integration/occlusionIntegration.test.ts
 * @description Integration tests for the Active-Recall Occlusion Box across:
 * 1. PopupApp (`#occlusion-toggle-btn` next to `#pomodoro-btn`) -> `chrome.storage.local` + `TOGGLE_OCCLUSION_BOX` messaging
 * 2. `AlgoRecallOrchestrator` (`content/content.ts`) -> `OcclusionController` -> `#algo-occlusion-host` Shadow DOM
 * 3. `chrome.storage.onChanged` synchronization & UI interactions (color, opacity, close)
 * 4. `BackupManager` export/import round-trips (V3 Gzip NDJSON & Legacy JSON) with normalization
 * 5. Error containment when messaging or storage fails
 */

import * as zlib from 'zlib';
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { PopupApp } from '../../features/dashboard/popup/popup';
import { AlgoRecallOrchestrator } from '../../content/content';
import { OCCLUSION_HOST_ID } from '../../features/occlusion/occlusionController';
import { BackupManager } from '../../features/common/data/backupManager';
import { DEFAULT_OCCLUSION_SETTINGS, OCCLUSION_MIN_HEIGHT, OCCLUSION_MIN_WIDTH } from '../../features/common/constants';
import { MessageType, OcclusionBoxSettings } from '../../types/domain';
import './acceptance/helpers/storageHydrationHelper';

type StorageChangeListener = (changes: Record<string, { oldValue?: unknown; newValue?: unknown }>, areaName: string) => void;
type RuntimeMessageListener = (request: any, sender: any, sendResponse: (res?: any) => void) => boolean | void;

describe('Integration: Active-Recall Occlusion Box Cross-Module Flows', () => {
    let storageState: Record<string, any>;
    let storageChangeListeners: StorageChangeListener[];
    let runtimeMessageListeners: RuntimeMessageListener[];
    let capturedExportBuffer: Buffer | null;
    let originalCreateObjectURL: typeof URL.createObjectURL;
    let originalRevokeObjectURL: typeof URL.revokeObjectURL;
    let originalBlob: typeof Blob;

    const triggerStorageChanged = (changes: Record<string, { oldValue?: unknown; newValue?: unknown }>) => {
        for (const listener of [...storageChangeListeners]) {
            listener(changes, 'local');
        }
    };

    const setupChromeMock = () => {
        storageState = {
            whitelistedWebsites: [{ domain: 'localhost', isDefault: true, name: 'Localhost' }]
        };
        storageChangeListeners = [];
        runtimeMessageListeners = [];

        const mockChrome: any = {
            runtime: {
                id: 'test-extension-id',
                lastError: null as { message: string } | null,
                getManifest: jest.fn(() => ({ version: '3.1' })),
                sendMessage: jest.fn((msg: any, cb?: (res?: any) => void) => {
                    if (cb) cb({ success: true });
                }),
                onMessage: {
                    addListener: jest.fn((fn: RuntimeMessageListener) => {
                        runtimeMessageListeners.push(fn);
                    }),
                    removeListener: jest.fn((fn: RuntimeMessageListener) => {
                        runtimeMessageListeners = runtimeMessageListeners.filter(l => l !== fn);
                    })
                }
            },
            storage: {
                local: {
                    get: jest.fn((keys: any, cb?: (res: Record<string, any>) => void) => {
                        const res: Record<string, any> = {};
                        if (keys === null || keys === undefined) {
                            Object.assign(res, storageState);
                        } else if (Array.isArray(keys)) {
                            keys.forEach(k => {
                                if (k in storageState) res[k] = storageState[k];
                            });
                        } else if (typeof keys === 'string') {
                            if (keys in storageState) res[keys] = storageState[keys];
                        } else if (typeof keys === 'object') {
                            Object.entries(keys).forEach(([k, def]) => {
                                res[k] = k in storageState ? storageState[k] : def;
                            });
                        }
                        if (typeof cb === 'function') cb(res);
                        return Promise.resolve(res);
                    }),
                    set: jest.fn((items: Record<string, any>, cb?: () => void) => {
                        const changes: Record<string, { oldValue?: unknown; newValue?: unknown }> = {};
                        for (const [k, v] of Object.entries(items)) {
                            changes[k] = { oldValue: storageState[k], newValue: v };
                            storageState[k] = v;
                        }
                        if (typeof cb === 'function') cb();
                        triggerStorageChanged(changes);
                        return Promise.resolve();
                    }),
                    remove: jest.fn((keys: string | string[], cb?: () => void) => {
                        const arr = Array.isArray(keys) ? keys : [keys];
                        arr.forEach(k => delete storageState[k]);
                        if (typeof cb === 'function') cb();
                        return Promise.resolve();
                    })
                },
                onChanged: {
                    addListener: jest.fn((fn: StorageChangeListener) => {
                        storageChangeListeners.push(fn);
                    }),
                    removeListener: jest.fn((fn: StorageChangeListener) => {
                        storageChangeListeners = storageChangeListeners.filter(l => l !== fn);
                    })
                }
            },
            tabs: {
                query: jest.fn((_queryInfo: any, cb: (tabs: any[]) => void) => {
                    cb([{ id: 42, url: 'http://localhost/problem' }]);
                }),
                sendMessage: jest.fn((_tabId: number, msg: any, cb?: (res?: any) => void) => {
                    let response: any;
                    for (const listener of [...runtimeMessageListeners]) {
                        listener(msg, { tab: { id: 42 } }, (res?: any) => {
                            response = res;
                        });
                    }
                    if (cb) cb(response);
                }),
                create: jest.fn()
            },
            downloads: {
                download: jest.fn((_opts: any, cb?: (id: number) => void) => {
                    if (cb) cb(1);
                })
            }
        };

        (global as any).chrome = mockChrome;
        (window as any).chrome = mockChrome;
    };

    const createTextMockFile = (text: string, name = 'legacy.json'): File => {
        const file = new File([text], name, { type: 'application/json' });
        const encoded = new TextEncoder().encode(text);
        (file as any).slice = (start = 0, end = encoded.length) => ({
            arrayBuffer: async () => encoded.slice(start, end).buffer
        });
        return file;
    };

    beforeEach(() => {
        document.body.innerHTML = '';
        setupChromeMock();
        capturedExportBuffer = null;

        originalCreateObjectURL = URL.createObjectURL;
        originalRevokeObjectURL = URL.revokeObjectURL;
        originalBlob = global.Blob;

        // Intercept exported gzip blob in BackupManager.exportBackup
        (URL as any).createObjectURL = jest.fn((blob: any) => {
            if (blob && blob._buffer) {
                capturedExportBuffer = blob._buffer;
            }
            return 'blob:mock-url';
        });
        (URL as any).revokeObjectURL = jest.fn();

        // Mock DecompressionStream as passthrough because createGzipMockFile streams already-decompressed UTF-8 text
        const webStream = require('stream/web');
        (window as any).DecompressionStream = class MockDecompressionStream {
            readable: any;
            writable: any;
            constructor() {
                const ts = new webStream.TransformStream({
                    transform(chunk: any, controller: any) {
                        controller.enqueue(chunk);
                    }
                });
                this.readable = ts.readable;
                this.writable = ts.writable;
            }
        };
        (global as any).DecompressionStream = (window as any).DecompressionStream;
    });

    afterEach(() => {
        document.body.innerHTML = '';
        (URL as any).createObjectURL = originalCreateObjectURL;
        (URL as any).revokeObjectURL = originalRevokeObjectURL;
        global.Blob = originalBlob;
        jest.restoreAllMocks();
    });

    it('routes PopupApp occlusion toggle -> chrome.storage.local & TOGGLE_OCCLUSION_BOX -> AlgoRecallOrchestrator -> Shadow DOM mount/unmount', async () => {
        const orchestrator = new AlgoRecallOrchestrator();
        await orchestrator.init();
        await new Promise(r => setTimeout(r, 20));

        // Initially disabled -> no host mounted
        expect(document.getElementById(OCCLUSION_HOST_ID)).toBeNull();

        const popupContainer = document.createElement('div');
        document.body.appendChild(popupContainer);

        await act(async () => {
            render(h(PopupApp, {}), popupContainer);
            await new Promise(r => setTimeout(r, 30));
        });

        const toggleBtn = popupContainer.querySelector('#occlusion-btn') as HTMLButtonElement | null;
        const pomodoroBtn = popupContainer.querySelector('#pomodoro-btn') as HTMLButtonElement | null;
        expect(toggleBtn).not.toBeNull();
        expect(pomodoroBtn).not.toBeNull();
        expect(toggleBtn?.getAttribute('aria-pressed')).toBe('false');

        // Click toggle ON from popup
        await act(async () => {
            toggleBtn!.click();
            await new Promise(r => setTimeout(r, 30));
        });

        expect(storageState.occlusionSettings).toBeDefined();
        expect(storageState.occlusionSettings.enabled).toBe(true);
        expect((global as any).chrome.tabs.sendMessage).toHaveBeenCalledWith(
            42,
            expect.objectContaining({ action: MessageType.TOGGLE_OCCLUSION_BOX, enabled: true }),
            expect.any(Function)
        );
        expect(toggleBtn?.getAttribute('aria-pressed')).toBe('true');

        // Content orchestrator mounted Shadow DOM host
        const host = document.getElementById(OCCLUSION_HOST_ID);
        expect(host).not.toBeNull();
        expect(host?.shadowRoot).not.toBeNull();
        expect(host?.shadowRoot?.querySelector('.algo-occlusion-box')).not.toBeNull();

        // Click toggle OFF from popup
        await act(async () => {
            toggleBtn!.click();
            await new Promise(r => setTimeout(r, 30));
        });

        expect(storageState.occlusionSettings.enabled).toBe(false);
        expect(document.getElementById(OCCLUSION_HOST_ID)).toBeNull();

        render(null, popupContainer);
        orchestrator.destroy();
    });

    it('persists Shadow DOM OcclusionBox color, opacity, and close actions to chrome.storage.local and syncs back', async () => {
        storageState.occlusionSettings = {
            ...DEFAULT_OCCLUSION_SETTINGS,
            enabled: true
        };

        const orchestrator = new AlgoRecallOrchestrator();
        await orchestrator.init();
        await new Promise(r => setTimeout(r, 30));

        const host = document.getElementById(OCCLUSION_HOST_ID);
        expect(host?.shadowRoot).not.toBeNull();

        // Change color via swatch button in Shadow DOM
        const swatches = host!.shadowRoot!.querySelectorAll('.algo-occlusion-swatch') as NodeListOf<HTMLButtonElement>;
        expect(swatches.length).toBeGreaterThan(1);
        const secondSwatch = swatches[1];
        const expectedColor = secondSwatch.getAttribute('title');

        await act(async () => {
            secondSwatch.click();
            await new Promise(r => setTimeout(r, 20));
        });

        expect(storageState.occlusionSettings.color).toBe(expectedColor);

        // Change opacity via range input in Shadow DOM
        const opacityInput = host!.shadowRoot!.querySelector('.algo-occlusion-opacity-slider') as HTMLInputElement | null;
        expect(opacityInput).not.toBeNull();
        await act(async () => {
            opacityInput!.value = '0.45';
            opacityInput!.dispatchEvent(new Event('input', { bubbles: true }));
            await new Promise(r => setTimeout(r, 20));
        });

        expect(storageState.occlusionSettings.opacity).toBe(0.45);

        // Close via Shadow DOM close button -> disables & persists
        const closeBtn = host!.shadowRoot!.querySelector('.algo-occlusion-close-btn') as HTMLButtonElement | null;
        expect(closeBtn).not.toBeNull();
        await act(async () => {
            closeBtn!.click();
            await new Promise(r => setTimeout(r, 20));
        });

        expect(storageState.occlusionSettings.enabled).toBe(false);
        expect(document.getElementById(OCCLUSION_HOST_ID)).toBeNull();

        orchestrator.destroy();
    });

    it('hydrates and updates OcclusionController via chrome.storage.onChanged and direct handleMessage', async () => {
        const orchestrator = new AlgoRecallOrchestrator();
        await orchestrator.init();
        await new Promise(r => setTimeout(r, 20));

        // Direct TOGGLE_OCCLUSION_BOX via request.type (not just request.action)
        let sendResPayload: any;
        orchestrator.handleMessage(
            { type: MessageType.TOGGLE_OCCLUSION_BOX, enabled: true } as any,
            {} as any,
            (res) => { sendResPayload = res; }
        );
        expect(sendResPayload).toEqual({ success: true, data: { enabled: true } });
        expect(document.getElementById(OCCLUSION_HOST_ID)?.shadowRoot?.querySelector('.algo-occlusion-box')).not.toBeNull();

        // Storage onChanged with out-of-bounds settings -> normalized and applied
        triggerStorageChanged({
            occlusionSettings: {
                newValue: {
                    enabled: true,
                    color: 'invalid-color',
                    opacity: 0.01,
                    x: -50,
                    y: -10,
                    width: 40,
                    height: 15
                }
            }
        });

        const applied = orchestrator.occlusionController.getSettings();
        expect(applied).toEqual({
            enabled: true,
            color: DEFAULT_OCCLUSION_SETTINGS.color,
            opacity: 0.1,
            x: 0,
            y: 0,
            width: OCCLUSION_MIN_WIDTH,
            height: OCCLUSION_MIN_HEIGHT
        });

        orchestrator.destroy();
    });

    it('preserves and normalizes occlusionSettings across BackupManager Gzip NDJSON export/import round-trip', async () => {
        const customOcclusion: OcclusionBoxSettings = {
            enabled: true,
            color: '#1e293b',
            opacity: 0.72,
            x: 180,
            y: 220,
            width: 440,
            height: 280
        };
        storageState.occlusionSettings = customOcclusion;
        storageState.fsrsCards = [];

        // Capture real gzip buffer via Node CompressionStream & URL.createObjectURL
        let capturedBlob: Blob | null = null;
        (URL as any).createObjectURL = jest.fn((blob: Blob) => {
            capturedBlob = blob;
            return 'blob:mock-url';
        });

        await BackupManager.exportBackup();

        expect(capturedBlob).not.toBeNull();
        const exportedGzip = Buffer.from(await capturedBlob!.arrayBuffer());
        expect(exportedGzip.subarray(0, 2)).toEqual(Buffer.from([0x1f, 0x8b]));

        // Wipe storage and import back using real Gzip -> DecompressionStream
        storageState = {};
        const statusCalls: Array<{ msg: string; isError?: boolean }> = [];
        const file = {
            name: 'backup.json.gz',
            size: exportedGzip.length,
            slice: (start = 0, end = exportedGzip.length) => ({
                arrayBuffer: async () => exportedGzip.subarray(start, end).buffer
            }),
            stream: () => {
                const { ReadableStream } = require('stream/web');
                return new ReadableStream({
                    start(controller: any) {
                        controller.enqueue(exportedGzip);
                        controller.close();
                    }
                });
            }
        } as unknown as File;
        const { DecompressionStream: NodeDecompressionStream } = require('stream/web');
        (window as any).DecompressionStream = NodeDecompressionStream;
        (global as any).DecompressionStream = NodeDecompressionStream;
        await BackupManager.importBackup(file, (msg, isError) => statusCalls.push({ msg, isError }));

        expect(statusCalls.some(s => s.isError)).toBe(false);
        expect(storageState.occlusionSettings).toEqual(customOcclusion);

        // Now apply imported settings to a fresh OcclusionController
        const orchestrator = new AlgoRecallOrchestrator();
        await orchestrator.init();
        await new Promise(r => setTimeout(r, 20));
        expect(orchestrator.occlusionController.getSettings()).toEqual(customOcclusion);
        expect(document.getElementById(OCCLUSION_HOST_ID)?.shadowRoot?.querySelector('.algo-occlusion-box')).not.toBeNull();
        orchestrator.destroy();
    });

    it('normalizes out-of-bounds occlusionSettings from legacy JSON backups and contains messaging/storage errors', async () => {
        const legacyPayload = JSON.stringify({
            cards: [],
            occlusionSettings: {
                enabled: true,
                color: 'rgb(1,2,3)',
                opacity: 5,
                x: -100,
                y: -25,
                width: 10,
                height: 5
            }
        });
        const legacyFile = createTextMockFile(legacyPayload, 'legacy.json');
        const statusCalls: Array<{ msg: string; isError?: boolean }> = [];
        await BackupManager.importBackup(legacyFile, (msg, isError) => statusCalls.push({ msg, isError }));

        expect(statusCalls.some(s => s.isError)).toBe(false);
        expect(storageState.occlusionSettings).toEqual({
            enabled: true,
            color: DEFAULT_OCCLUSION_SETTINGS.color,
            opacity: 1,
            x: 0,
            y: 0,
            width: OCCLUSION_MIN_WIDTH,
            height: OCCLUSION_MIN_HEIGHT
        });

        // Error containment: chrome.tabs.sendMessage throws & storage.set rejects
        (global as any).chrome.tabs.sendMessage = jest.fn(() => {
            throw new Error('Receiving end does not exist');
        });
        (global as any).chrome.storage.local.set = jest.fn(async () => {
            throw new Error('Quota exceeded');
        });

        const popupContainer = document.createElement('div');
        document.body.appendChild(popupContainer);
        await act(async () => {
            render(h(PopupApp, {}), popupContainer);
            await new Promise(r => setTimeout(r, 20));
        });

        const toggleBtn = popupContainer.querySelector('#occlusion-btn') as HTMLButtonElement;
        await expect(act(async () => {
            toggleBtn.click();
            await new Promise(r => setTimeout(r, 20));
        })).resolves.not.toThrow();

        render(null, popupContainer);
    });
});
