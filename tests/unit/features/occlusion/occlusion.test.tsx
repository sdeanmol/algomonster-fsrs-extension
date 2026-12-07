/**
 * @file tests/unit/features/occlusion/occlusion.test.tsx
 * @description Unit and component tests for the Active-Recall 2D Occlusion Box,
 * geometry/clamping utilities, Shadow DOM controller, and backup persistence.
 */

import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import {
    clampOcclusionRect,
    computeResizedRect,
    normalizeOcclusionSettings
} from '../../../../features/occlusion/occlusionUtils';
import { OcclusionBox } from '../../../../features/occlusion/OcclusionBox';
import { OcclusionController, OCCLUSION_HOST_ID } from '../../../../features/occlusion/occlusionController';
import { DEFAULT_OCCLUSION_SETTINGS, OCCLUSION_MIN_HEIGHT, OCCLUSION_MIN_WIDTH } from '../../../../features/common/constants';
import { BackupManager } from '../../../../features/common/data/backupManager';

describe('occlusionUtils', () => {
    it('normalizes partial or invalid occlusion settings with safe defaults and bounds', () => {
        expect(normalizeOcclusionSettings(null)).toEqual(DEFAULT_OCCLUSION_SETTINGS);
        expect(normalizeOcclusionSettings({
            enabled: true,
            color: 'not-a-hex',
            opacity: 0.01,
            x: -50,
            y: -20,
            width: 40,
            height: 20
        })).toEqual({
            enabled: true,
            color: DEFAULT_OCCLUSION_SETTINGS.color,
            opacity: 0.1,
            x: 0,
            y: 0,
            width: OCCLUSION_MIN_WIDTH,
            height: OCCLUSION_MIN_HEIGHT
        });

        expect(normalizeOcclusionSettings({
            enabled: true,
            color: '#38bdf8',
            opacity: 0.55,
            x: 100,
            y: 200,
            width: 420,
            height: 260
        })).toEqual({
            enabled: true,
            color: '#38bdf8',
            opacity: 0.55,
            x: 100,
            y: 200,
            width: 420,
            height: 260
        });
    });

    it('clamps rectangle coordinates and dimensions within viewport bounds', () => {
        const clamped = clampOcclusionRect(
            { x: 1100, y: 650, width: 400, height: 200 },
            { width: 1200, height: 700 }
        );
        expect(clamped).toEqual({ x: 800, y: 500, width: 400, height: 200 });

        const tooSmall = clampOcclusionRect(
            { x: -30, y: -10, width: 50, height: 20 },
            { width: 1000, height: 800 }
        );
        expect(tooSmall).toEqual({
            x: 0,
            y: 0,
            width: OCCLUSION_MIN_WIDTH,
            height: OCCLUSION_MIN_HEIGHT
        });
    });

    it('computes resized rectangles for edges and corners with min size and viewport clamping', () => {
        const start = { x: 100, y: 100, width: 300, height: 200 };
        const viewport = { width: 1000, height: 800 };

        // Bottom-right expand
        expect(computeResizedRect(start, 'se', 50, 40, viewport)).toEqual({
            x: 100,
            y: 100,
            width: 350,
            height: 240
        });

        // Top-left shrink beyond min size clamps to min dimensions
        const shrunk = computeResizedRect(start, 'nw', 250, 180, viewport);
        expect(shrunk.width).toBe(OCCLUSION_MIN_WIDTH);
        expect(shrunk.height).toBe(OCCLUSION_MIN_HEIGHT);
        expect(shrunk.x + shrunk.width).toBe(400);
        expect(shrunk.y + shrunk.height).toBe(300);

        // East edge clamped to viewport right
        expect(computeResizedRect(start, 'e', 900, 0, viewport)).toEqual({
            x: 100,
            y: 100,
            width: 900,
            height: 200
        });
    });
});

describe('OcclusionBox component', () => {
    let container: HTMLElement;

    beforeEach(() => {
        container = document.createElement('div');
        document.body.appendChild(container);
        Object.defineProperty(window, 'innerWidth', { value: 1200, configurable: true });
        Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
    });

    afterEach(() => {
        render(null, container);
        container.remove();
    });

    it('renders with configured geometry, color, and opacity', () => {
        const onCommit = jest.fn();
        const onClose = jest.fn();
        render(
            <OcclusionBox
                settings={{
                    enabled: true,
                    color: '#0f172a',
                    opacity: 0.75,
                    x: 80,
                    y: 90,
                    width: 320,
                    height: 180
                }}
                onCommit={onCommit}
                onClose={onClose}
            />,
            container
        );

        const box = container.querySelector('#algo-occlusion-box') as HTMLElement;
        const fill = container.querySelector('.algo-occlusion-fill') as HTMLElement;
        expect(box).not.toBeNull();
        expect(box.style.left).toBe('80px');
        expect(box.style.top).toBe('90px');
        expect(box.style.width).toBe('320px');
        expect(box.style.height).toBe('180px');
        expect(fill.style.opacity).toBe('0.75');
        expect(container.querySelector('.algo-occlusion-opacity-value')?.textContent).toBe('75%');
    });

    it('updates aria-pressed on Peek button when toggling between solid and peek opacity', () => {
        const onCommit = jest.fn();
        render(
            <OcclusionBox
                settings={{ ...DEFAULT_OCCLUSION_SETTINGS, enabled: true, opacity: 1 }}
                onCommit={onCommit}
                onClose={jest.fn()}
            />,
            container
        );

        const peekBtn = container.querySelector('.algo-occlusion-peek-btn') as HTMLButtonElement;
        expect(peekBtn).not.toBeNull();
        expect(peekBtn.getAttribute('aria-pressed')).toBe('false');
        expect(peekBtn.textContent).toBe('Peek');

        act(() => {
            peekBtn.click();
        });
        expect(onCommit).toHaveBeenCalledWith(expect.objectContaining({ opacity: 0.3 }));

        act(() => {
            render(
                <OcclusionBox
                    settings={{ ...DEFAULT_OCCLUSION_SETTINGS, enabled: true, opacity: 0.3 }}
                    onCommit={onCommit}
                    onClose={jest.fn()}
                />,
                container
            );
        });
        expect(peekBtn.getAttribute('aria-pressed')).toBe('true');
        expect(peekBtn.textContent).toBe('Solid');

        act(() => {
            peekBtn.click();
        });
        expect(onCommit).toHaveBeenCalledWith(expect.objectContaining({ opacity: 1 }));
    });

    it('drags via pointer events with viewport clamping and commits on pointerup', () => {
        const onCommit = jest.fn();
        render(
            <OcclusionBox
                settings={{ ...DEFAULT_OCCLUSION_SETTINGS, enabled: true, x: 100, y: 100, width: 300, height: 200 }}
                onCommit={onCommit}
                onClose={jest.fn()}
            />,
            container
        );

        const handle = container.querySelector('.algo-occlusion-drag-handle') as HTMLElement;
        handle.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 120, clientY: 120 }));
        handle.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 220, clientY: 170 }));
        handle.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 220, clientY: 170 }));

        expect(onCommit).toHaveBeenCalledWith(expect.objectContaining({
            x: 200,
            y: 150,
            width: 300,
            height: 200
        }));
    });

    it('resizes from corner handle and respects minimum dimensions', () => {
        const onCommit = jest.fn();
        render(
            <OcclusionBox
                settings={{ ...DEFAULT_OCCLUSION_SETTINGS, enabled: true, x: 100, y: 100, width: 300, height: 200 }}
                onCommit={onCommit}
                onClose={jest.fn()}
            />,
            container
        );

        const seHandle = container.querySelector('[data-resize-handle="se"]') as HTMLElement;
        seHandle.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 400, clientY: 300 }));
        seHandle.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 480, clientY: 350 }));
        seHandle.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 480, clientY: 350 }));

        expect(onCommit).toHaveBeenCalledWith(expect.objectContaining({
            x: 100,
            y: 100,
            width: 380,
            height: 250
        }));
    });

    it('updates color via swatches and custom picker, opacity via slider/peek, and closes via button or Escape', () => {
        const onCommit = jest.fn();
        const onClose = jest.fn();
        render(
            <OcclusionBox
                settings={{ ...DEFAULT_OCCLUSION_SETTINGS, enabled: true }}
                onCommit={onCommit}
                onClose={onClose}
            />,
            container
        );

        // Preset swatch
        const swatch = container.querySelector('.algo-occlusion-swatch[title="#dbeafe"]') as HTMLButtonElement;
        swatch.click();
        expect(onCommit).toHaveBeenLastCalledWith(expect.objectContaining({ color: '#dbeafe' }));

        // Custom color input
        const colorInput = container.querySelector('.algo-occlusion-color-input') as HTMLInputElement;
        colorInput.value = '#ff5500';
        colorInput.dispatchEvent(new Event('input', { bubbles: true }));
        expect(onCommit).toHaveBeenLastCalledWith(expect.objectContaining({ color: '#ff5500' }));

        // Opacity slider
        const slider = container.querySelector('.algo-occlusion-opacity-slider') as HTMLInputElement;
        slider.value = '0.4';
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        expect(onCommit).toHaveBeenLastCalledWith(expect.objectContaining({ opacity: 0.4 }));

        // Quick peek button
        const peekBtn = container.querySelector('.algo-occlusion-peek-btn') as HTMLButtonElement;
        peekBtn.click();
        expect(onCommit).toHaveBeenLastCalledWith(expect.objectContaining({ opacity: 0.3 }));

        // Escape key closes
        const box = container.querySelector('#algo-occlusion-box') as HTMLElement;
        box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        expect(onClose).toHaveBeenCalledTimes(1);

        // Close button closes
        const closeBtn = container.querySelector('.algo-occlusion-close-btn') as HTMLButtonElement;
        closeBtn.click();
        expect(onClose).toHaveBeenCalledTimes(2);
    });
});

describe('OcclusionController Shadow DOM & Persistence', () => {
    beforeEach(() => {
        (global as any).chrome = {
            runtime: { id: 'test-runtime-id' },
            storage: {
                local: {
                    set: jest.fn(async () => {})
                }
            }
        };
    });

    afterEach(() => {
        document.getElementById(OCCLUSION_HOST_ID)?.remove();
    });

    it('mounts into an isolated Shadow DOM host when enabled and removes it when toggled off', () => {
        const controller = new OcclusionController();
        const enabled = controller.toggle(true);

        expect(enabled).toBe(true);
        const host = document.getElementById(OCCLUSION_HOST_ID);
        expect(host).not.toBeNull();
        expect(host?.shadowRoot).not.toBeNull();
        expect(host?.shadowRoot?.querySelector('#algo-occlusion-box')).not.toBeNull();
        expect((chrome.storage.local.set as jest.Mock)).toHaveBeenCalledWith({
            occlusionSettings: expect.objectContaining({ enabled: true })
        });

        const disabled = controller.toggle(false);
        expect(disabled).toBe(false);
        expect(document.getElementById(OCCLUSION_HOST_ID)).toBeNull();
        controller.destroy();
    });

    it('contains render errors via ErrorBoundary without propagating to the host page', async () => {
        const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
        const controller = new OcclusionController();
        // Force an invalid settings state or mock OcclusionBox failure via ErrorBoundary directly
        const { ErrorBoundary } = require('../../../../features/common/ui/components/ErrorBoundary');
        const host = document.createElement('div');
        document.body.appendChild(host);
        const shadow = host.attachShadow({ mode: 'open' });
        const root = document.createElement('div');
        shadow.appendChild(root);

        const ThrowingChild = () => {
            throw new Error('Simulated render crash');
        };

        expect(() => {
            render(
                <ErrorBoundary name="OcclusionBox" compact fallbackTitle="Occlusion Box Error">
                    <ThrowingChild />
                </ErrorBoundary>,
                root
            );
        }).not.toThrow();

        await new Promise((r) => setTimeout(r, 0));
        const alert = shadow.querySelector('[role="alert"]');
        expect(alert).not.toBeNull();
        expect(alert?.textContent).toContain('Occlusion Box Error');
        expect(alert?.textContent).toContain('Simulated render crash');

        render(null, root);
        host.remove();
        controller.destroy();
        consoleErrorSpy.mockRestore();
    });

    it('catches event handler exceptions inside OcclusionBox so they never propagate to the host page', () => {
        const container = document.createElement('div');
        document.body.appendChild(container);
        const throwingCommit = jest.fn(() => {
            throw new Error('Host storage failure');
        });
        const throwingClose = jest.fn(() => {
            throw new Error('Host close failure');
        });

        render(
            <OcclusionBox
                settings={{ ...DEFAULT_OCCLUSION_SETTINGS, enabled: true }}
                onCommit={throwingCommit}
                onClose={throwingClose}
            />,
            container
        );

        const swatch = container.querySelector('.algo-occlusion-swatch') as HTMLButtonElement;
        const closeBtn = container.querySelector('.algo-occlusion-close-btn') as HTMLButtonElement;

        expect(() => swatch.click()).not.toThrow();
        expect(() => closeBtn.click()).not.toThrow();
        expect(throwingCommit).toHaveBeenCalledTimes(1);
        expect(throwingClose).toHaveBeenCalledTimes(1);

        render(null, container);
        container.remove();
    });
});

describe('BackupManager occlusionSettings compatibility', () => {
    it('exports and imports occlusionSettings cleanly and remains backwards compatible with older backups', async () => {
        const storedOcclusion = {
            enabled: true,
            color: '#dbeafe',
            opacity: 0.45,
            x: 140,
            y: 160,
            width: 380,
            height: 240
        };

        const storageSetMock = jest.fn<(...args: any[]) => Promise<void>>(async () => {});
        (global as any).chrome = {
            downloads: { download: jest.fn((_opts: unknown, cb?: () => void) => cb?.()) },
            runtime: {},
            storage: {
                local: {
                    get: jest.fn(async () => ({
                        fsrsCards: [],
                        theme: 'dark',
                        occlusionSettings: storedOcclusion
                    })),
                    set: storageSetMock,
                    remove: jest.fn(async () => {})
                }
            }
        };

        // Capture exported NDJSON lines using Node's real ReadableStream
        const { ReadableStream: NodeReadableStream } = require('stream/web');
        const origReadableStream = (global as any).ReadableStream;
        const origNodePipeThrough = NodeReadableStream.prototype.pipeThrough;
        (global as any).ReadableStream = NodeReadableStream;
        const chunks: Uint8Array[] = [];
        NodeReadableStream.prototype.pipeThrough = function () { return this; };
        (global as any).CompressionStream = class {};
        (global as any).Response = class {
            constructor(public stream: ReadableStream<Uint8Array>) {}
            async blob() {
                const reader = this.stream.getReader();
                while (true) {
                    const { value, done } = await reader.read();
                    if (done) break;
                    if (value) chunks.push(value);
                }
                return new (global as any).Blob(['mock compressed data']);
            }
        };
        (global as any).URL = { createObjectURL: jest.fn(() => 'blob:test'), revokeObjectURL: jest.fn() };
        (global as any).Blob = class {
            parts: unknown[];
            constructor(parts: unknown[]) { this.parts = parts; }
        };

        try {
            await BackupManager.exportBackup();
            const totalLen = chunks.reduce((n, c) => n + c.length, 0);
            const merged = new Uint8Array(totalLen);
            let offset = 0;
            for (const c of chunks) {
                merged.set(c, offset);
                offset += c.length;
            }
            const capturedText = new TextDecoder().decode(merged);
            const lines = capturedText.trim().split('\n').map((l) => JSON.parse(l));
            const settingsLine = lines.find((l) => l.type === 'settings');
            expect(settingsLine?.data?.occlusionSettings).toEqual(storedOcclusion);

            // Import back via importBackup
            const encodedExport = new TextEncoder().encode(capturedText);
            const fakeFile = {
                slice: (start = 0, end = encodedExport.length) => ({
                    arrayBuffer: async () => encodedExport.slice(start, end).buffer
                }),
                stream: () => new NodeReadableStream({
                    start(controller: ReadableStreamDefaultController<Uint8Array>) {
                        controller.enqueue(encodedExport);
                        controller.close();
                    }
                })
            } as unknown as File;

            const onStatus = jest.fn();
            await BackupManager.importBackup(fakeFile, onStatus);
            expect(onStatus).toHaveBeenCalledWith('Backup restored successfully!');
            expect(storageSetMock).toHaveBeenCalledWith(expect.objectContaining({
                occlusionSettings: storedOcclusion
            }));

            // Older backup without occlusionSettings still imports without error
            const legacyLines = lines.map((l) => {
                if (l.type === 'settings') {
                    const { occlusionSettings: _omitted, ...rest } = l.data;
                    return { ...l, data: rest };
                }
                return l;
            });
            // Recompute footer checksum for modified stream
            const bodyLines = legacyLines.filter((l) => l.type !== 'footer');
            const { Fnv1aHasher } = require('../../../../features/common/data/backupManager');
            const hasher = new Fnv1aHasher();
            for (const l of bodyLines) {
                hasher.update(JSON.stringify(l) + '\n');
            }
            const olderText = bodyLines.map((l) => JSON.stringify(l)).join('\n') + '\n' +
                JSON.stringify({ type: 'footer', data: { checksum: hasher.digest(), count: bodyLines.length } }) + '\n';

            storageSetMock.mockClear();
            const encodedOlder = new TextEncoder().encode(olderText);
            const olderFile = {
                slice: (start = 0, end = encodedOlder.length) => ({
                    arrayBuffer: async () => encodedOlder.slice(start, end).buffer
                }),
                stream: () => new NodeReadableStream({
                    start(controller: ReadableStreamDefaultController<Uint8Array>) {
                        controller.enqueue(encodedOlder);
                        controller.close();
                    }
                })
            } as unknown as File;

            await BackupManager.importBackup(olderFile, onStatus);
            expect(onStatus).toHaveBeenCalledWith('Backup restored successfully!');
            const lastSetArg = (storageSetMock.mock.calls[0] as any)[0];
            expect(lastSetArg.occlusionSettings).toBeUndefined();
        } finally {
            NodeReadableStream.prototype.pipeThrough = origNodePipeThrough;
            (global as any).ReadableStream = origReadableStream;
        }
    });
});
