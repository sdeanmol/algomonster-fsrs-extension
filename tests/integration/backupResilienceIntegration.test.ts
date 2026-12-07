/**
 * @file tests/integration/backupResilienceIntegration.test.ts
 * @description Integration tests for `BackupManager` (`features/common/data/backupManager.ts`),
 * `DataApp` (`features/common/data/data.tsx`), and `<ErrorBoundary>` containment:
 * 1. Empty storage export/import round-trip
 * 2. Large payload (200+ cards + drafts + marks + occlusionSettings + tagRegistry) Gzip NDJSON streaming & FNV-1a checksum parity
 * 3. Corrupted Gzip, truncated NDJSON, invalid JSON lines, and checksum-mismatched payloads (zero storage mutation on failure)
 * 4. Legacy JSON v1 array & object imports with `sanitizeCardHistoryLogs` + `ensureCardIds`
 * 5. `DataApp` storage hydration + `<ErrorBoundary>` containment
 */

import * as zlib from 'zlib';
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { BackupManager, Fnv1aHasher } from '../../features/common/data/backupManager';
import { DataApp } from '../../features/common/data/data';
import { ErrorBoundary } from '../../features/common/ui/components/ErrorBoundary';
import { Card, State } from '../../types/domain';
import { BASELINE_TIMESTAMP, freezeTime } from './acceptance/helpers/storageHydrationHelper';

describe('Integration: BackupManager Resilience, Streaming & ErrorBoundary Containment', () => {
    let storageState: Record<string, any>;
    let unfreeze: (() => void) | null = null;
    let originalCreateObjectURL: typeof URL.createObjectURL;
    let originalRevokeObjectURL: typeof URL.revokeObjectURL;

    const setupChromeMock = (initial: Record<string, any> = {}) => {
        storageState = { ...initial };
        const mockChrome: any = {
            runtime: {
                id: 'test-extension-id',
                lastError: null,
                getManifest: jest.fn(() => ({ version: '3.1' })),
                sendMessage: jest.fn((_msg: any, cb?: (res?: any) => void) => {
                    if (cb) cb({ success: true });
                }),
                onMessage: { addListener: jest.fn(), removeListener: jest.fn() }
            },
            storage: {
                local: {
                    get: jest.fn((keys: any, cb?: (res: Record<string, any>) => void) => {
                        const res: Record<string, any> = {};
                        if (keys === null || keys === undefined) {
                            Object.assign(res, storageState);
                        } else if (Array.isArray(keys)) {
                            keys.forEach(k => { if (k in storageState) res[k] = storageState[k]; });
                        } else if (typeof keys === 'string') {
                            if (keys in storageState) res[keys] = storageState[keys];
                        }
                        if (typeof cb === 'function') cb(res);
                        return Promise.resolve(res);
                    }),
                    set: jest.fn((items: Record<string, any>, cb?: () => void) => {
                        Object.assign(storageState, items);
                        if (typeof cb === 'function') cb();
                        return Promise.resolve();
                    }),
                    remove: jest.fn((keys: string | string[], cb?: () => void) => {
                        const arr = Array.isArray(keys) ? keys : [keys];
                        arr.forEach(k => delete storageState[k]);
                        if (typeof cb === 'function') cb();
                        return Promise.resolve();
                    })
                },
                onChanged: { addListener: jest.fn(), removeListener: jest.fn() }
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

    const makeGzipFile = (gzipBuffer: Buffer, name = 'backup.json.gz'): File => ({
        name,
        size: gzipBuffer.length,
        slice: (start = 0, end = gzipBuffer.length) => ({
            arrayBuffer: async () => gzipBuffer.subarray(start, end).buffer
        }),
        stream: () => {
            const { ReadableStream } = require('stream/web');
            return new ReadableStream({
                start(controller: any) {
                    controller.enqueue(gzipBuffer);
                    controller.close();
                }
            });
        }
    } as unknown as File);

    const makeTextFile = (text: string, name = 'backup.json'): File => {
        const file = new File([text], name, { type: 'application/json' });
        const encoded = new TextEncoder().encode(text);
        (file as any).slice = (start = 0, end = encoded.length) => ({
            arrayBuffer: async () => encoded.slice(start, end).buffer
        });
        return file;
    };

    beforeEach(() => {
        document.body.innerHTML = '';
        unfreeze = freezeTime(BASELINE_TIMESTAMP);
        setupChromeMock();
        originalCreateObjectURL = URL.createObjectURL;
        originalRevokeObjectURL = URL.revokeObjectURL;
        (URL as any).revokeObjectURL = jest.fn();
    });

    afterEach(() => {
        if (unfreeze) {
            unfreeze();
            unfreeze = null;
        }
        document.body.innerHTML = '';
        (URL as any).createObjectURL = originalCreateObjectURL;
        (URL as any).revokeObjectURL = originalRevokeObjectURL;
        jest.restoreAllMocks();
    });

    it('handles empty storage export and import round-trip cleanly', async () => {
        let capturedBlob: Blob | null = null;
        (URL as any).createObjectURL = jest.fn((blob: Blob) => {
            capturedBlob = blob;
            return 'blob:empty-test';
        });

        await BackupManager.exportBackup();
        expect(capturedBlob).not.toBeNull();

        const gzipBuf = Buffer.from(await capturedBlob!.arrayBuffer());
        const decompressed = zlib.gunzipSync(gzipBuf).toString('utf-8').trim().split('\n');
        const header = JSON.parse(decompressed[0]);
        const footer = JSON.parse(decompressed[decompressed.length - 1]);

        expect(header.type).toBe('header');
        expect(header.data.counts.cards).toBe(0);
        expect(footer.type).toBe('footer');
        expect(typeof footer.data.checksum).toBe('string');

        storageState = { fsrsCards: [{ id: 'stale' }] };
        const statuses: Array<{ msg: string; isError?: boolean }> = [];
        await BackupManager.importBackup(makeGzipFile(gzipBuf, 'empty.json.gz'), (msg, isError) => {
            statuses.push({ msg, isError });
        });

        expect(statuses.some(s => s.isError)).toBe(false);
        expect(storageState.fsrsCards).toEqual([]);
    });

    it('streams large 200-card payload with diagnostic logs, drafts, tags, and occlusionSettings with FNV-1a parity', async () => {
        const largeCards: Card[] = Array.from({ length: 200 }, (_, idx) => ({
            id: `card-${idx}`,
            problemUrl: `https://leetcode.com/problems/problem-${idx}/`,
            problemTitle: `Problem ${idx}`,
            approach: `Approach notes for problem ${idx} using DP/Graph.`,
            tags: [idx % 2 === 0 ? 'tag-dp' : 'tag-graph'],
            due: BASELINE_TIMESTAMP + idx * 3600000,
            stability: 4.5 + (idx % 10),
            difficulty: 5.2,
            elapsed_days: 3,
            scheduled_days: 6,
            learning_steps: 0,
            reps: 3,
            lapses: idx % 4 === 0 ? 1 : 0,
            state: State.Review,
            last_review: BASELINE_TIMESTAMP - 86400000,
            historyLog: [
                {
                    rating: idx % 4 === 0 ? 1 : 3,
                    date: BASELINE_TIMESTAMP - 86400000,
                    preConfidence: ((idx % 3) + 1) as 1 | 2 | 3,
                    ...(idx % 4 === 0 ? { lapseReason: 'edge_case', lapseNote: `Note ${idx}` } : {})
                }
            ]
        }));

        setupChromeMock({
            fsrsCards: largeCards,
            tagRegistry: [
                { id: 'tag-dp', name: 'DP' },
                { id: 'tag-graph', name: 'Graph' }
            ],
            occlusionSettings: {
                enabled: true,
                color: '#0f172a',
                opacity: 0.85,
                x: 120,
                y: 140,
                width: 360,
                height: 220
            },
            approachDrafts: {
                'https://leetcode.com/problems/uncommitted-draft/': {
                    approach: 'Draft in progress',
                    updatedAt: BASELINE_TIMESTAMP
                }
            },
            fsrsActivity: { '2026-12-06': 12 }
        });

        let capturedBlob: Blob | null = null;
        (URL as any).createObjectURL = jest.fn((blob: Blob) => {
            capturedBlob = blob;
            return 'blob:large-test';
        });

        await BackupManager.exportBackup();
        const gzipBuf = Buffer.from(await capturedBlob!.arrayBuffer());

        // Verify validateStream pre-pass
        const validation = await BackupManager.validateStream(makeGzipFile(gzipBuf, 'large.json.gz'), true);
        expect(validation.isV2).toBe(true);
        expect(validation.counts?.cards).toBe(200);

        // Wipe storage and restore
        storageState = {};
        const statuses: Array<{ msg: string; isError?: boolean }> = [];
        await BackupManager.importBackup(makeGzipFile(gzipBuf, 'large.json.gz'), (msg, isError) => {
            statuses.push({ msg, isError });
        });

        expect(statuses.some(s => s.isError)).toBe(false);
        expect(storageState.fsrsCards).toHaveLength(200);
        expect(storageState.fsrsCards[0].historyLog[0].lapseReason).toBe('edge_case');
        expect(storageState.tagRegistry).toHaveLength(2);
        expect(storageState.occlusionSettings.enabled).toBe(true);
        expect(storageState.approachDrafts['https://leetcode.com/problems/uncommitted-draft']).toBeDefined();
    });

    it('rejects checksum-mismatched, truncated, and corrupted payloads without mutating existing storage', async () => {
        const sentinelCards = [{ id: 'sentinel-keep', problemTitle: 'Keep Me' }];
        setupChromeMock({ fsrsCards: sentinelCards });

        // 1. Checksum mismatch NDJSON
        const lines = [
            JSON.stringify({ type: 'header', data: { version: 2, timestamp: BASELINE_TIMESTAMP, counts: { cards: 0 } } }),
            JSON.stringify({ type: 'footer', data: { checksum: 'deadbeef', count: 1 } })
        ].join('\n') + '\n';
        const badChecksumGz = zlib.gzipSync(Buffer.from(lines, 'utf-8'));

        const statuses1: Array<{ msg: string; isError?: boolean }> = [];
        await BackupManager.importBackup(makeGzipFile(badChecksumGz, 'bad-checksum.json.gz'), (msg, isError) => {
            statuses1.push({ msg, isError });
        });
        expect(statuses1.some(s => s.isError)).toBe(true);
        expect(storageState.fsrsCards).toEqual(sentinelCards);

        // 2. Truncated NDJSON (missing footer)
        const truncatedLines = JSON.stringify({ type: 'header', data: { version: 2, timestamp: BASELINE_TIMESTAMP, counts: { cards: 0 } } }) + '\n';
        const truncatedGz = zlib.gzipSync(Buffer.from(truncatedLines, 'utf-8'));

        const statuses2: Array<{ msg: string; isError?: boolean }> = [];
        await BackupManager.importBackup(makeGzipFile(truncatedGz, 'truncated.json.gz'), (msg, isError) => {
            statuses2.push({ msg, isError });
        });
        expect(statuses2.some(s => s.isError)).toBe(true);
        expect(storageState.fsrsCards).toEqual(sentinelCards);

        // 3. Corrupted Gzip bytes
        const corruptGz = Buffer.from([0x1f, 0x8b, 0x08, 0x00, 0xff, 0xff, 0x00, 0x01, 0x02]);
        const statuses3: Array<{ msg: string; isError?: boolean }> = [];
        await BackupManager.importBackup(makeGzipFile(corruptGz, 'corrupt.json.gz'), (msg, isError) => {
            statuses3.push({ msg, isError });
        });
        expect(statuses3.some(s => s.isError)).toBe(true);
        expect(storageState.fsrsCards).toEqual(sentinelCards);

        // 4. Corrupted legacy JSON text
        const statuses4: Array<{ msg: string; isError?: boolean }> = [];
        await BackupManager.importBackup(makeTextFile('{ invalid json !!!', 'bad.json'), (msg, isError) => {
            statuses4.push({ msg, isError });
        });
        expect(statuses4.some(s => s.isError)).toBe(true);
        expect(storageState.fsrsCards).toEqual(sentinelCards);
    });

    it('imports legacy JSON v1 array backups with ensureCardIds and sanitizeCardHistoryLogs', async () => {
        const legacyArray = [
            {
                problemUrl: 'https://algo.monster/problems/two_pointers',
                problemTitle: 'Two Pointers',
                due: BASELINE_TIMESTAMP,
                stability: 2,
                difficulty: 5,
                reps: 1,
                lapses: 0,
                state: State.Review,
                historyLog: [
                    BASELINE_TIMESTAMP - 86400000,
                    { rating: 1, date: BASELINE_TIMESTAMP - 1000, preConfidence: 42, lapseReason: '  ' }
                ]
            }
        ];

        const statuses: Array<{ msg: string; isError?: boolean }> = [];
        await BackupManager.importBackup(makeTextFile(JSON.stringify(legacyArray), 'legacy-array.json'), (msg, isError) => {
            statuses.push({ msg, isError });
        });

        expect(statuses.some(s => s.isError)).toBe(false);
        expect(storageState.fsrsCards).toHaveLength(1);
        expect(typeof storageState.fsrsCards[0].id).toBe('string');
        expect(storageState.fsrsCards[0].id.length).toBeGreaterThan(0);
        // Invalid preConfidence & blank lapseReason stripped
        expect(storageState.fsrsCards[0].historyLog[1].preConfidence).toBeUndefined();
        expect(storageState.fsrsCards[0].historyLog[1].lapseReason).toBeUndefined();
    });

    it('renders DataApp from hydrated storage and contains child errors inside <ErrorBoundary>', async () => {
        setupChromeMock({
            fsrsCards: [
                {
                    id: 'data-app-card-1',
                    problemUrl: 'https://leetcode.com/problems/lru-cache/',
                    problemTitle: 'LRU Cache',
                    due: BASELINE_TIMESTAMP,
                    stability: 10,
                    difficulty: 4,
                    reps: 4,
                    lapses: 0,
                    state: State.Review,
                    tags: ['tag-design'],
                    historyLog: [{ rating: 3, date: BASELINE_TIMESTAMP - 86400000, preConfidence: 3 }]
                }
            ],
            tagRegistry: [{ id: 'tag-design', name: 'Design' }]
        });

        const container = document.createElement('div');
        document.body.appendChild(container);

        await act(async () => {
            render(h(ErrorBoundary, { name: 'DataAppTest' }, h(DataApp as any, {})), container);
            await new Promise(r => setTimeout(r, 40));
        });

        expect(container.textContent).toContain('LRU Cache');

        // Verify ErrorBoundary contains a throwing child without crashing
        const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
        const ThrowingChild = () => {
            throw new Error('Simulated DataPanel render crash');
        };

        await act(async () => {
            render(
                h(ErrorBoundary, { name: 'DataPanelBoundary' }, h(ThrowingChild, {})),
                container
            );
        });

        expect(container.textContent).toContain('Something went wrong');
        consoleErrorSpy.mockRestore();
        render(null, container);
    });
});
