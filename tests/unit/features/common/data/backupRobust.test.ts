/**
 * @file tests/unit/features/common/data/backupRobust.test.ts
 * @description Robust unit tests for BackupManager, NDJSON stream validation, FNV-1a checksums,
 * sanitizeCardHistoryLogs, occlusionSettings compatibility, draft pruning, legacy imports,
 * error containment, and Data dashboard components (features/common/data/data.tsx).
 */

import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { ReadableStream as WebReadableStream, TransformStream as WebTransformStream } from 'node:stream/web';
import {
    BackupManager,
    Fnv1aHasher,
    isValidBackupRecord,
    readLines,
    sanitizeCardHistoryLogs
} from '../../../../../features/common/data/backupManager';
import {
    CardsTableEmptyState,
    DataAnalyticsPanel
} from '../../../../../features/common/data/data';
import { DEFAULT_OCCLUSION_SETTINGS, OCCLUSION_MAX_OPACITY, OCCLUSION_MIN_WIDTH } from '../../../../../features/common/constants';
import { BackupRecordType } from '../../../../../types/backup';
import { Card } from '../../../../../types/domain';

function makeStreamFile(content: string, name = 'backup.jsonl'): File {
    const bytes = new TextEncoder().encode(content);
    return {
        name,
        size: bytes.byteLength,
        slice: (start = 0, end = bytes.byteLength) => ({
            arrayBuffer: async () => bytes.slice(start, end).buffer
        }),
        stream: () => ({
            getReader: () => {
                let readOnce = false;
                return {
                    read: async () => {
                        if (!readOnce) {
                            readOnce = true;
                            return { done: false, value: bytes };
                        }
                        return { done: true, value: undefined };
                    },
                    releaseLock: jest.fn()
                };
            }
        })
    } as unknown as File;
}

function makeLegacyFile(content: string, name = 'legacy.json'): File {
    const file = new File([content], name, { type: 'application/json' });
    const bytes = new TextEncoder().encode(content);
    Object.defineProperty(file, 'slice', {
        value: (start = 0, end = bytes.byteLength) => ({
            arrayBuffer: async () => bytes.slice(start, end).buffer
        })
    });
    return file;
}

function buildValidNdjson(records: Array<{ type: string; data: unknown }>, version = 2): string {
    const header = JSON.stringify({
        type: 'header',
        data: { version, timestamp: 1_700_000_000_000, counts: {} }
    });
    const bodyLines = records.map((r) => JSON.stringify(r));
    const lines = [header, ...bodyLines];

    const hasher = new Fnv1aHasher();
    for (const line of lines) {
        hasher.update(line + '\n');
    }
    const footer = JSON.stringify({
        type: 'footer',
        data: { checksum: hasher.digest(), count: lines.length }
    });
    return [...lines, footer].join('\n') + '\n';
}

describe('sanitizeCardHistoryLogs — diagnostic metadata & backward compatibility', () => {
    it('preserves legacy numeric historyLog entries and non-array historyLogs without mutating inputs', () => {
        const card1: Card = {
            id: 'c1',
            problemTitle: 'Two Sum',
            problemUrl: 'https://leetcode.com/problems/two-sum/',
            due: 1000,
            stability: 1,
            difficulty: 5,
            elapsed_days: 0,
            scheduled_days: 1,
            learning_steps: 0,
            reps: 1,
            lapses: 0,
            state: 2,
            historyLog: [1, 3, 4] as any
        };
        const card2: Card = { ...card1, id: 'c2', historyLog: undefined };

        const result = sanitizeCardHistoryLogs([card1, card2]);
        expect(result[0].historyLog).toEqual([1, 3, 4]);
        expect(result[1].historyLog).toBeUndefined();
    });

    it('accepts preConfidence 1|2|3 and strips invalid values (0, 4, NaN, string, null)', () => {
        const card: Card = {
            id: 'c1',
            problemTitle: 'P1',
            problemUrl: 'https://leetcode.com/p1',
            due: 1000,
            stability: 1,
            difficulty: 5,
            elapsed_days: 0,
            scheduled_days: 1,
            learning_steps: 0,
            reps: 1,
            lapses: 0,
            state: 2,
            historyLog: [
                { rating: 3, date: 1, preConfidence: 1 },
                { rating: 3, date: 2, preConfidence: 2 },
                { rating: 3, date: 3, preConfidence: 3 },
                { rating: 3, date: 4, preConfidence: 0 as any },
                { rating: 3, date: 5, preConfidence: 4 as any },
                { rating: 3, date: 6, preConfidence: NaN as any },
                { rating: 3, date: 7, preConfidence: '3' as any },
                { rating: 3, date: 8, preConfidence: null as any }
            ]
        };

        const [cleaned] = sanitizeCardHistoryLogs([card]);
        expect((cleaned.historyLog![0] as any).preConfidence).toBe(1);
        expect((cleaned.historyLog![1] as any).preConfidence).toBe(2);
        expect((cleaned.historyLog![2] as any).preConfidence).toBe(3);
        for (let i = 3; i <= 7; i++) {
            expect('preConfidence' in (cleaned.historyLog![i] as any)).toBe(false);
        }
    });

    it('trims lapseReason and caps lapseNote at 280 chars, deleting blank or non-string values', () => {
        const card: Card = {
            id: 'c1',
            problemTitle: 'P1',
            problemUrl: 'https://leetcode.com/p1',
            due: 1000,
            stability: 1,
            difficulty: 5,
            elapsed_days: 0,
            scheduled_days: 1,
            learning_steps: 0,
            reps: 1,
            lapses: 1,
            state: 2,
            historyLog: [
                { rating: 1, date: 1, lapseReason: '  edge_case  ', lapseNote: `  ${'x'.repeat(350)}  ` },
                { rating: 1, date: 2, lapseReason: '   ', lapseNote: '   ' },
                { rating: 1, date: 3, lapseReason: 123 as any, lapseNote: { text: 'bad' } as any }
            ]
        };

        const [cleaned] = sanitizeCardHistoryLogs([card]);
        expect(cleaned.historyLog![0]).toMatchObject({
            rating: 1,
            lapseReason: 'edge_case',
            lapseNote: 'x'.repeat(280)
        });
        expect('lapseReason' in (cleaned.historyLog![1] as any)).toBe(false);
        expect('lapseNote' in (cleaned.historyLog![1] as any)).toBe(false);
        expect('lapseReason' in (cleaned.historyLog![2] as any)).toBe(false);
        expect('lapseNote' in (cleaned.historyLog![2] as any)).toBe(false);
    });

    it('preserves extra ReviewLog fields like duration and preState while sanitizing', () => {
        const card: Card = {
            id: 'c1',
            problemTitle: 'P1',
            problemUrl: 'https://leetcode.com/p1',
            due: 1000,
            stability: 1,
            difficulty: 5,
            elapsed_days: 0,
            scheduled_days: 1,
            learning_steps: 0,
            reps: 1,
            lapses: 0,
            state: 2,
            historyLog: [
                { rating: 3, date: 1000, duration: 4200, preConfidence: 3, preState: { stability: 1 } as any }
            ]
        };

        const [cleaned] = sanitizeCardHistoryLogs([card]);
        expect(cleaned.historyLog![0]).toMatchObject({
            rating: 3,
            date: 1000,
            duration: 4200,
            preConfidence: 3,
            preState: { stability: 1 }
        });
    });

    it('handles null entries inside historyLog without throwing', () => {
        const card: Card = {
            id: 'c-null',
            problemTitle: 'P1',
            problemUrl: 'https://leetcode.com/p1',
            due: 1000,
            stability: 1,
            difficulty: 5,
            elapsed_days: 0,
            scheduled_days: 1,
            learning_steps: 0,
            reps: 1,
            lapses: 0,
            state: 2,
            historyLog: [null as any, 3, { rating: 1, date: 1000, lapseReason: 'edge_case' }]
        };

        const [cleaned] = sanitizeCardHistoryLogs([card]);
        expect(cleaned.historyLog![0]).toBeNull();
        expect(cleaned.historyLog![1]).toBe(3);
        expect((cleaned.historyLog![2] as any).lapseReason).toBe('edge_case');
    });
});

describe('isValidBackupRecord, Fnv1aHasher, and readLines', () => {
    it('accepts all 11 BackupRecordType values with object or array data', () => {
        const allTypes: BackupRecordType[] = [
            'header', 'page', 'card', 'mark', 'bookmark', 'draft',
            'activity', 'weights', 'settings', 'tagregistry', 'footer'
        ];
        for (const t of allTypes) {
            expect(isValidBackupRecord({ type: t, data: {} })).toBe(true);
        }
        expect(isValidBackupRecord({ type: 'tagregistry', data: [] })).toBe(true);
    });

    it('rejects primitives, unknown types, missing/null/primitive data, and throwing getters', () => {
        expect(isValidBackupRecord(null)).toBe(false);
        expect(isValidBackupRecord(123)).toBe(false);
        expect(isValidBackupRecord([])).toBe(false);
        expect(isValidBackupRecord({ type: 'image', data: {} })).toBe(false);
        expect(isValidBackupRecord({ type: 'card', data: null })).toBe(false);
        expect(isValidBackupRecord({ type: 'card', data: 'bad' })).toBe(false);
        expect(isValidBackupRecord({ get type() { throw new Error('boom'); }, data: {} })).toBe(false);
    });

    it('Fnv1aHasher produces deterministic 8-char hex digests for empty, unicode, and chunked inputs', () => {
        const empty = new Fnv1aHasher();
        expect(empty.digest()).toBe('811c9dc5');

        const full = new Fnv1aHasher();
        full.update('{"type":"card","data":{"title":"Two Sum 🚀"}}\n');

        const chunked = new Fnv1aHasher();
        chunked.update('{"type":"card"');
        chunked.update(',"data":{"title":');
        chunked.update('"Two Sum 🚀"}}\n');

        expect(chunked.digest()).toBe(full.digest());
        expect(full.digest()).toMatch(/^[0-9a-f]{8}$/);
    });

    it('Fnv1aHasher contains null update and digest formatting errors gracefully', () => {
        const hasher = new Fnv1aHasher();
        expect(() => hasher.update(null as any)).not.toThrow();
        (hasher as any).hash = { toString: () => { throw new Error('format err'); } };
        expect(hasher.digest()).toBe('00000000');
    });

    it('readLines handles empty streams, multi-chunk UTF-8 splits, and releases lock on error', async () => {
        const emptyStream = {
            getReader: () => ({
                read: async () => ({ done: true, value: undefined }),
                releaseLock: jest.fn()
            })
        } as unknown as ReadableStream;
        const emptyLines: string[] = [];
        for await (const l of readLines(emptyStream)) emptyLines.push(l);
        expect(emptyLines).toEqual([]);

        const releaseLock = jest.fn();
        let reads = 0;
        const failingStream = {
            getReader: () => ({
                read: async () => {
                    if (reads++ === 0) return { done: false, value: new TextEncoder().encode('first\n') };
                    throw new Error('Read aborted');
                },
                releaseLock
            })
        } as unknown as ReadableStream;

        const collected: string[] = [];
        await expect(async () => {
            for await (const l of readLines(failingStream)) collected.push(l);
        }).rejects.toThrow('Read aborted');
        expect(collected).toEqual(['first']);
        expect(releaseLock).toHaveBeenCalledTimes(1);
    });
});

describe('BackupManager.validateStream — corruption & integrity checks', () => {
    it('accepts a valid NDJSON stream with matching footer checksum and blank lines', async () => {
        const ndjson = buildValidNdjson([
            { type: 'page', data: { id: 0, url: 'https://leetcode.com/problems/two-sum/', title: 'Two Sum', icon: '' } },
            { type: 'card', data: { id: 'c1', u: 0, due: 1000, stability: 2, difficulty: 5, elapsed_days: 1, scheduled_days: 2, reps: 1, lapses: 0, state: 2 } }
        ]) + '\n\n';
        const res = await BackupManager.validateStream(makeStreamFile(ndjson), false);
        expect(res.isV2).toBe(true);
    });

    it('returns isV2: false when first line is not a header record or is invalid JSON', async () => {
        const nonHeader = JSON.stringify({ type: 'card', data: { id: 'c1' } }) + '\n';
        expect(await BackupManager.validateStream(makeStreamFile(nonHeader), false)).toEqual({ isV2: false });

        const badFirstLine = 'not-json\n';
        expect(await BackupManager.validateStream(makeStreamFile(badFirstLine), false)).toEqual({ isV2: false });
    });

    it('rejects misplaced header record on line > 0', async () => {
        const misplaced = [
            JSON.stringify({ type: 'header', data: { version: 2, timestamp: 1, counts: {} } }),
            JSON.stringify({ type: 'header', data: { version: 2, timestamp: 2, counts: {} } })
        ].join('\n') + '\n';
        await expect(BackupManager.validateStream(makeStreamFile(misplaced), false)).rejects.toThrow(/misplaced/i);
    });

    it('rejects stream with unsupported or invalid backup version (< 1 or > 3)', async () => {
        await expect(BackupManager.validateStream(makeStreamFile(buildValidNdjson([], 99)), false)).rejects.toThrow(/newer version/i);
        await expect(BackupManager.validateStream(makeStreamFile(buildValidNdjson([], 0)), false)).rejects.toThrow(/invalid backup version/i);
        await expect(BackupManager.validateStream(makeStreamFile(buildValidNdjson([], 'v2' as any)), false)).rejects.toThrow(/invalid backup version/i);
    });

    it('rejects stream with checksum mismatch in footer', async () => {
        const valid = buildValidNdjson([{ type: 'settings', data: { theme: 'dark' } }]);
        const tampered = valid.replace(/"checksum":"[0-9a-f]{8}"/, '"checksum":"deadbeef"');
        await expect(BackupManager.validateStream(makeStreamFile(tampered), false)).rejects.toThrow(/checksum/i);
    });

    it('rejects truncated stream missing footer record', async () => {
        const valid = buildValidNdjson([{ type: 'settings', data: { theme: 'dark' } }]);
        const withoutFooter = valid.split('\n').slice(0, -2).join('\n') + '\n';
        await expect(BackupManager.validateStream(makeStreamFile(withoutFooter), false)).rejects.toThrow(/footer/i);
    });

    it('rejects stream containing invalid JSON line or unknown record type after header', async () => {
        const badJson = '{"type":"header","data":{"version":2,"timestamp":1,"counts":{}}}\n{broken-json\n';
        await expect(BackupManager.validateStream(makeStreamFile(badJson), false)).rejects.toThrow(/Invalid JSON/i);

        const badType = '{"type":"header","data":{"version":2,"timestamp":1,"counts":{}}}\n{"type":"unknown","data":{}}\n';
        await expect(BackupManager.validateStream(makeStreamFile(badType), false)).rejects.toThrow(/Misformed/i);
    });
});

describe('BackupManager.exportBackup & importBackup — round-trips, normalization, and error containment', () => {
    let mockStorage: Record<string, any>;

    beforeEach(() => {
        jest.restoreAllMocks();
        jest.clearAllMocks();
        mockStorage = {};

        (global as any).chrome = {
            runtime: { lastError: null },
            downloads: { download: jest.fn((_opts: any, cb?: any) => { if (cb) cb(1); }) },
            storage: {
                local: {
                    get: jest.fn(async (keys?: any) => {
                        if (!keys) return mockStorage;
                        if (Array.isArray(keys)) {
                            const out: Record<string, any> = {};
                            for (const k of keys) if (k in mockStorage) out[k] = mockStorage[k];
                            return out;
                        }
                        return mockStorage;
                    }),
                    set: jest.fn(async (data: any) => { Object.assign(mockStorage, data); }),
                    remove: jest.fn(async (key: string) => { delete mockStorage[key]; })
                }
            }
        };

        (global as any).URL = { createObjectURL: jest.fn(() => 'blob:mock-url'), revokeObjectURL: jest.fn() };
        (global as any).Blob = class MockBlob {
            parts: any[];
            constructor(parts: any[]) { this.parts = parts; }
        };
    });

    async function captureExportedNdjson(): Promise<string> {
        const origReadable = (global as any).ReadableStream;
        const origTransform = (global as any).TransformStream;
        const origCompression = (global as any).CompressionStream;
        const origResponse = (global as any).Response;

        const exportedChunks: Uint8Array[] = [];
        (global as any).ReadableStream = WebReadableStream;
        (global as any).TransformStream = WebTransformStream;
        (global as any).CompressionStream = jest.fn().mockImplementation(() =>
            new WebTransformStream({
                transform(chunk: Uint8Array, controller: any) {
                    exportedChunks.push(chunk);
                    controller.enqueue(chunk);
                }
            })
        );
        (global as any).Response = class {
            constructor(public stream: any) {}
            async blob() {
                const reader = this.stream.getReader();
                let done = false;
                while (!done) {
                    const res = await reader.read();
                    done = res.done;
                }
                return new (global as any).Blob(['mock']);
            }
        };

        try {
            await BackupManager.exportBackup();
        } finally {
            (global as any).ReadableStream = origReadable;
            (global as any).TransformStream = origTransform;
            (global as any).CompressionStream = origCompression;
            (global as any).Response = origResponse;
        }

        return new TextDecoder().decode(Buffer.concat(exportedChunks.map((c) => Buffer.from(c))));
    }

    it('exports normalized occlusionSettings and diagnostic card historyLog metadata into NDJSON', async () => {
        mockStorage = {
            fsrsCards: [
                {
                    id: 'c1',
                    problemTitle: 'Two Sum',
                    problemUrl: 'https://leetcode.com/problems/two-sum/',
                    due: 1000,
                    stability: 2,
                    difficulty: 5,
                    elapsed_days: 1,
                    scheduled_days: 2,
                    learning_steps: 0,
                    reps: 1,
                    lapses: 1,
                    state: 2,
                    historyLog: [
                        3,
                        { rating: 1, date: 1000, preConfidence: 3, lapseReason: 'edge_case', lapseNote: 'Empty array' }
                    ]
                }
            ],
            occlusionSettings: {
                enabled: true,
                color: 'not-a-hex',
                opacity: 5,
                x: -10,
                y: 25,
                width: 40,
                height: 300
            }
        };

        const text = await captureExportedNdjson();
        expect(chrome.downloads.download).toHaveBeenCalledTimes(1);

        const lines = text.trim().split('\n').map((l) => JSON.parse(l));
        const cardLine = lines.find((l) => l.type === 'card');
        const settingsLine = lines.find((l) => l.type === 'settings');

        expect(cardLine.data.historyLog[0]).toBe(3);
        expect(cardLine.data.historyLog[1]).toMatchObject({
            rating: 1,
            preConfidence: 3,
            lapseReason: 'edge_case',
            lapseNote: 'Empty array'
        });
        expect(settingsLine.data.occlusionSettings).toEqual({
            enabled: true,
            color: DEFAULT_OCCLUSION_SETTINGS.color,
            opacity: OCCLUSION_MAX_OPACITY,
            x: 0,
            y: 25,
            width: OCCLUSION_MIN_WIDTH,
            height: 300
        });
    });

    it('deduplicates shared URLs across cards, bookmarks, marks, and drafts into a single page record', async () => {
        const sharedUrl = 'https://leetcode.com/problems/two-sum';
        mockStorage = {
            fsrsCards: [{ id: 'c1', problemTitle: 'Two Sum', problemUrl: sharedUrl, tags: [] }],
            bookmarks: [{ url: sharedUrl, title: 'Two Sum', meta: { favIconUrl: 'https://icon' } }],
            marks: [{ id: 'm1', url: sharedUrl, text: 'hash map', color: '#ff0', createdAt: 1 }],
            approachDrafts: {
                [sharedUrl]: { approach: 'Draft approach', updatedAt: 100 },
                'https://leetcode.com/problems/empty/': { approach: '   ' }
            }
        };

        const text = await captureExportedNdjson();
        const lines = text.trim().split('\n').map((l) => JSON.parse(l));
        const pages = lines.filter((l) => l.type === 'page');
        const drafts = lines.filter((l) => l.type === 'draft');

        expect(pages).toHaveLength(1);
        expect(pages[0].data.url).toBe(sharedUrl);
        expect(drafts).toHaveLength(1);
    });

    it('falls back to anchor-click download when chrome.downloads sets runtime.lastError', async () => {
        mockStorage = {};
        (chrome.runtime as any).lastError = { message: 'Download blocked' };
        const clickSpy = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

        await captureExportedNdjson();
        expect(clickSpy).toHaveBeenCalledTimes(1);
        clickSpy.mockRestore();
    });

    it('imports NDJSON backup with occlusionSettings normalization, historyLog sanitization, and page URL reconstruction', async () => {
        const ndjson = buildValidNdjson([
            { type: 'page', data: { id: 0, url: 'https://leetcode.com/problems/two-sum/', title: 'Two Sum', icon: '' } },
            {
                type: 'card',
                data: {
                    id: 'c1',
                    u: 0,
                    due: 1000,
                    stability: 2,
                    difficulty: 5,
                    elapsed_days: 1,
                    scheduled_days: 2,
                    reps: 1,
                    lapses: 1,
                    state: 2,
                    historyLog: [
                        4,
                        { rating: 1, date: 1000, preConfidence: 3, lapseReason: '  edge_case  ', lapseNote: '  note  ' },
                        { rating: 3, date: 2000, preConfidence: 99, lapseReason: '   ' }
                    ]
                }
            },
            { type: 'mark', data: { id: 'm1', u: 0, text: 'complement', color: '#fde047', createdAt: 10 } },
            { type: 'activity', data: { '2026-12-07': 5 } },
            { type: 'weights', data: { DP: [0.4, 0.6] } },
            { type: 'tagregistry', data: [{ id: 't1', name: 'Arrays' }] },
            {
                type: 'settings',
                data: {
                    theme: 'light',
                    dailyGoalTarget: 15,
                    longestStreak: 12,
                    weeklySummaryEnabled: false,
                    occlusionSettings: { enabled: true, color: '#0ea5e9', opacity: 0.01, x: -5, y: 15, width: 50, height: 200 }
                }
            }
        ]);

        const onStatus = jest.fn();
        await BackupManager.importBackup(makeStreamFile(ndjson), onStatus);

        expect(onStatus).toHaveBeenLastCalledWith('Backup restored successfully!');
        expect(mockStorage.theme).toBe('light');
        expect(mockStorage.dailyGoalTarget).toBe(15);
        expect(mockStorage.longestStreak).toBe(12);
        expect(mockStorage.weeklySummaryEnabled).toBe(false);
        expect(mockStorage.fsrsActivity).toEqual({ '2026-12-07': 5 });
        expect(mockStorage.fsrsTopicWeights).toEqual({ DP: [0.4, 0.6] });
        expect(mockStorage.tagRegistry).toEqual([{ id: 't1', name: 'Arrays' }]);
        expect(mockStorage.marks[0].url).toBe('https://leetcode.com/problems/two-sum/');
        expect(mockStorage.fsrsCards[0].problemUrl).toBe('https://leetcode.com/problems/two-sum/');
        expect(mockStorage.fsrsCards[0].problemTitle).toBe('Two Sum');
        expect(mockStorage.occlusionSettings).toEqual({
            enabled: true,
            color: '#0ea5e9',
            opacity: 0.1,
            x: 0,
            y: 15,
            width: OCCLUSION_MIN_WIDTH,
            height: 200
        });
        expect(mockStorage.fsrsCards[0].historyLog[0]).toBe(4);
        expect(mockStorage.fsrsCards[0].historyLog[1]).toMatchObject({
            preConfidence: 3,
            lapseReason: 'edge_case',
            lapseNote: 'note'
        });
        expect(mockStorage.fsrsCards[0].historyLog[2].preConfidence).toBeUndefined();
        expect(mockStorage.fsrsCards[0].historyLog[2].lapseReason).toBeUndefined();
    });

    it('does not overwrite chrome.storage.local when checksum fails during importBackup', async () => {
        mockStorage = { fsrsCards: [{ id: 'existing' }], theme: 'dark' };
        const valid = buildValidNdjson([{ type: 'settings', data: { theme: 'light' } }]);
        const corrupted = valid.replace(/"checksum":"[0-9a-f]{8}"/, '"checksum":"00000000"');

        const onStatus = jest.fn();
        await BackupManager.importBackup(makeStreamFile(corrupted), onStatus);

        expect(chrome.storage.local.set).not.toHaveBeenCalledWith(expect.objectContaining({ theme: 'light' }));
        expect(mockStorage.theme).toBe('dark');
        expect(onStatus).toHaveBeenCalledWith(expect.stringMatching(/checksum/i), true);
    });

    it('restores sparse header+footer-only NDJSON backup cleanly with empty defaults', async () => {
        const emptyNdjson = buildValidNdjson([]);
        const onStatus = jest.fn();
        await BackupManager.importBackup(makeStreamFile(emptyNdjson), onStatus);

        expect(onStatus).toHaveBeenLastCalledWith('Backup restored successfully!');
        expect(mockStorage.fsrsCards).toEqual([]);
        expect(mockStorage.marks).toEqual([]);
        expect(mockStorage.bookmarks).toEqual([]);
    });

    it('removes whitelistedWebsites when imported backup has none, and restores when present', async () => {
        mockStorage = { whitelistedWebsites: [{ domain: 'custom.com', isDefault: false, name: 'custom.com' }] };
        const ndjsonEmptyWl = buildValidNdjson([{ type: 'settings', data: { theme: 'dark', whitelistedWebsites: [] } }]);
        await BackupManager.importBackup(makeStreamFile(ndjsonEmptyWl), jest.fn());
        expect(chrome.storage.local.remove).toHaveBeenCalledWith('whitelistedWebsites');
        expect(mockStorage.whitelistedWebsites).toBeUndefined();

        const ndjsonWithWl = buildValidNdjson([
            { type: 'settings', data: { whitelistedWebsites: [{ domain: 'example.org', isDefault: false, name: 'example.org' }] } }
        ]);
        await BackupManager.importBackup(makeStreamFile(ndjsonWithWl), jest.fn());
        expect(mockStorage.whitelistedWebsites).toHaveLength(1);
        expect(mockStorage.whitelistedWebsites[0].domain).toBe('example.org');
    });

    it('prunes redundant approachDrafts matching imported cards while preserving ::__new__ and newer local drafts', async () => {
        mockStorage = {
            approachDrafts: {
                'https://leetcode.com/problems/two-sum': { approach: 'Old local', updatedAt: 100 },
                'https://leetcode.com/problems/three-sum': { approach: 'Newer local', updatedAt: 900 },
                'https://leetcode.com/problems/two-sum::__new__': { approach: 'New card idea', updatedAt: 500 }
            }
        };

        const ndjson = buildValidNdjson([
            { type: 'page', data: { id: 0, url: 'https://leetcode.com/problems/two-sum', title: 'Two Sum', icon: '' } },
            { type: 'page', data: { id: 1, url: 'https://leetcode.com/problems/three-sum', title: 'Three Sum', icon: '' } },
            {
                type: 'card',
                data: {
                    id: 'c1',
                    u: 0,
                    approach: 'Committed approach',
                    due: 1000,
                    stability: 1,
                    difficulty: 5,
                    elapsed_days: 0,
                    scheduled_days: 1,
                    reps: 1,
                    lapses: 0,
                    state: 2
                }
            },
            {
                type: 'draft',
                data: {
                    key: 'https://leetcode.com/problems/two-sum',
                    u: 0,
                    draft: { approach: 'Committed approach', updatedAt: 200 },
                    updatedAt: 200
                }
            },
            {
                type: 'draft',
                data: {
                    key: 'https://leetcode.com/problems/three-sum',
                    u: 1,
                    draft: { approach: 'Older imported', updatedAt: 300 },
                    updatedAt: 300
                }
            }
        ]);

        await BackupManager.importBackup(makeStreamFile(ndjson), jest.fn());
        expect(mockStorage.approachDrafts['https://leetcode.com/problems/two-sum']).toBeUndefined();
        expect(mockStorage.approachDrafts['https://leetcode.com/problems/three-sum']).toMatchObject({ approach: 'Newer local' });
        expect(mockStorage.approachDrafts['https://leetcode.com/problems/two-sum::__new__']).toBeDefined();
    });

    it('imports legacy v1 JSON object and array backups with normalized occlusionSettings and sanitized historyLogs', async () => {
        const legacyPayload = JSON.stringify({
            cards: [
                {
                    id: 'leg-1',
                    problemTitle: 'Legacy',
                    problemUrl: 'https://leetcode.com/problems/legacy/',
                    due: 1000,
                    stability: 1,
                    difficulty: 5,
                    elapsed_days: 0,
                    scheduled_days: 1,
                    reps: 1,
                    lapses: 0,
                    state: 2,
                    historyLog: [3, { rating: 1, date: 1000, preConfidence: 7, lapseReason: '  wrong_pattern  ' }]
                }
            ],
            occlusionSettings: { enabled: true, color: 'bad', opacity: 0.5, x: 10, y: 20, width: 200, height: 150 },
            theme: 'light'
        });

        const onStatus = jest.fn();
        await BackupManager.importBackup(makeLegacyFile(legacyPayload, 'legacy.json'), onStatus);

        expect(mockStorage.theme).toBe('light');
        expect(mockStorage.occlusionSettings).toEqual({
            enabled: true,
            color: DEFAULT_OCCLUSION_SETTINGS.color,
            opacity: 0.5,
            x: 10,
            y: 20,
            width: 200,
            height: 150
        });
        expect(mockStorage.fsrsCards[0].historyLog[0]).toBe(3);
        expect(mockStorage.fsrsCards[0].historyLog[1].preConfidence).toBeUndefined();
        expect(mockStorage.fsrsCards[0].historyLog[1].lapseReason).toBe('wrong_pattern');
        expect(onStatus).toHaveBeenLastCalledWith('Legacy backup imported successfully!');

        // Legacy array format
        const arrayPayload = JSON.stringify([{ id: 'arr-1', problemTitle: 'ArrayCard', problemUrl: 'https://leetcode.com/a' }]);
        await BackupManager.importBackup(makeLegacyFile(arrayPayload, 'legacy-arr.json'), onStatus);
        expect(mockStorage.fsrsCards[0].id).toBe('arr-1');
    });

    it('contains malformed legacy JSON and storage.local.set errors cleanly via onStatus', async () => {
        const onStatusBadJson = jest.fn();
        await expect(BackupManager.importLegacy(makeLegacyFile('{not-valid-json', 'bad.json'), onStatusBadJson)).rejects.toThrow();
        expect(onStatusBadJson).toHaveBeenCalledWith(expect.stringMatching(/failed/i), true);

        (chrome.storage.local.set as jest.Mock).mockImplementationOnce(async () => {
            throw new Error('QuotaExceededError');
        });
        const ndjson = buildValidNdjson([{ type: 'settings', data: { theme: 'dark' } }]);
        const onStatusQuota = jest.fn();
        await BackupManager.importBackup(makeStreamFile(ndjson), onStatusQuota);
        expect(onStatusQuota).toHaveBeenCalledWith(expect.stringContaining('QuotaExceededError'), true);
    });

    it('handles empty storage export without throwing and rejects when storage.get fails', async () => {
        mockStorage = {};
        await expect(captureExportedNdjson()).resolves.toContain('"type":"header"');
        expect(chrome.downloads.download).toHaveBeenCalledTimes(1);

        (chrome.storage.local.get as jest.Mock).mockImplementationOnce(async () => {
            throw new Error('Storage unavailable');
        });
        await expect(BackupManager.exportBackup()).rejects.toThrow('Storage unavailable');
    });

    it('omits occlusionSettings from exported settings when absent in storage, and preserves when present', async () => {
        mockStorage = { theme: 'dark' };
        const ndjsonWithout = await captureExportedNdjson();
        const settingsWithout = ndjsonWithout.trim().split('\n').map(l => JSON.parse(l)).find(r => r.type === 'settings');
        expect('occlusionSettings' in settingsWithout.data).toBe(false);

        mockStorage = { theme: 'dark', occlusionSettings: { ...DEFAULT_OCCLUSION_SETTINGS, enabled: false, x: 55 } };
        const ndjsonWith = await captureExportedNdjson();
        const settingsWith = ndjsonWith.trim().split('\n').map(l => JSON.parse(l)).find(r => r.type === 'settings');
        expect(settingsWith.data.occlusionSettings).toMatchObject({ enabled: false, x: 55 });
    });

    it('exports extensionSettings, notificationSettings, fsrsGlobalParams, tagRegistry, activity, and weights', async () => {
        mockStorage = {
            extensionSettings: { showCharts: false },
            notificationSettings: { enabled: true },
            fsrsGlobalParams: { requestRetention: 0.92 },
            dailyGoalTarget: 20,
            longestStreak: 15,
            weeklySummaryEnabled: true,
            tagRegistry: [{ id: 't1', name: 'DP' }],
            fsrsActivity: { '2026-12-01': 3 },
            fsrsTopicWeights: { DP: [0.5, 0.5] }
        };

        const ndjson = await captureExportedNdjson();
        const records = ndjson.trim().split('\n').map(l => JSON.parse(l));
        expect(records.find(r => r.type === 'activity')?.data).toEqual({ '2026-12-01': 3 });
        expect(records.find(r => r.type === 'weights')?.data).toEqual({ DP: [0.5, 0.5] });
        expect(records.find(r => r.type === 'tagregistry')?.data).toEqual([{ id: 't1', name: 'DP' }]);
        expect(records.find(r => r.type === 'settings')?.data).toMatchObject({
            extensionSettings: { showCharts: false },
            notificationSettings: { enabled: true },
            fsrsGlobalParams: { requestRetention: 0.92 },
            dailyGoalTarget: 20,
            longestStreak: 15,
            weeklySummaryEnabled: true
        });
    });

    it('reconstructs marks (defaulting type to highlight) and bookmarks with page favIconUrl on import', async () => {
        const ndjson = buildValidNdjson([
            { type: 'page', data: { id: 0, url: 'https://algo.monster/p1', title: 'Pattern 1', icon: 'data:image/png;base64,abc' } },
            { type: 'mark', data: { id: 'm1', u: 0, text: 'key insight', color: '#38bdf8', createdAt: 100 } },
            { type: 'bookmark', data: { u: 0, meta: { note: 'important' } } }
        ]);

        await BackupManager.importBackup(makeStreamFile(ndjson), jest.fn());
        expect(mockStorage.marks[0]).toMatchObject({ id: 'm1', url: 'https://algo.monster/p1', type: 'highlight' });
        expect(mockStorage.bookmarks[0]).toMatchObject({
            url: 'https://algo.monster/p1',
            title: 'Pattern 1',
            meta: { note: 'important', favIconUrl: 'data:image/png;base64,abc' }
        });
    });

    it('normalizes legacy string drafts during NDJSON import and retains drafts differing from card approach', async () => {
        const ndjson = buildValidNdjson([
            { type: 'page', data: { id: 0, url: 'https://leetcode.com/problems/two-sum', title: 'Two Sum', icon: '' } },
            {
                type: 'card',
                data: {
                    id: 'c1',
                    u: 0,
                    approach: 'Hash map',
                    due: 1000,
                    stability: 1,
                    difficulty: 5,
                    elapsed_days: 0,
                    scheduled_days: 1,
                    reps: 1,
                    lapses: 0,
                    state: 2
                }
            },
            {
                type: 'draft',
                data: {
                    key: 'https://leetcode.com/problems/two-sum',
                    u: 0,
                    draft: 'Different draft notes',
                    updatedAt: 500
                }
            }
        ]);

        await BackupManager.importBackup(makeStreamFile(ndjson), jest.fn());
        expect(mockStorage.approachDrafts['https://leetcode.com/problems/two-sum']).toMatchObject({
            approach: 'Different draft notes'
        });
    });

    it('retains draft when approach matches card but metadata (triggerCue) differs', async () => {
        const ndjson = buildValidNdjson([
            { type: 'page', data: { id: 0, url: 'https://leetcode.com/problems/two-sum', title: 'Two Sum', icon: '' } },
            {
                type: 'card',
                data: {
                    id: 'c1',
                    u: 0,
                    approach: 'Same approach',
                    triggerCue: 'Old cue',
                    due: 1000,
                    stability: 1,
                    difficulty: 5,
                    elapsed_days: 0,
                    scheduled_days: 1,
                    reps: 1,
                    lapses: 0,
                    state: 2
                }
            },
            {
                type: 'draft',
                data: {
                    key: 'https://leetcode.com/problems/two-sum',
                    u: 0,
                    draft: { approach: 'Same approach', triggerCue: 'Updated cue', updatedAt: 500 },
                    updatedAt: 500
                }
            }
        ]);

        await BackupManager.importBackup(makeStreamFile(ndjson), jest.fn());
        expect(mockStorage.approachDrafts['https://leetcode.com/problems/two-sum']).toMatchObject({
            triggerCue: 'Updated cue'
        });
    });

    it('reports corrupted JSON or unknown record type in pass 2 of importBackup via onStatus', async () => {
        const validateSpy = jest.spyOn(BackupManager, 'validateStream').mockResolvedValue({ isV2: true });
        const onStatus1 = jest.fn();
        await BackupManager.importBackup(makeStreamFile('{"type":"header","data":{}}\n{bad-json\n'), onStatus1);
        expect(onStatus1).toHaveBeenCalledWith(expect.stringContaining('Invalid JSON'), true);

        const onStatus2 = jest.fn();
        await BackupManager.importBackup(makeStreamFile('{"type":"header","data":{}}\n{"type":"bogus","data":{}}\n'), onStatus2);
        expect(onStatus2).toHaveBeenCalledWith(expect.stringContaining('Misformed or unknown'), true);
        validateSpy.mockRestore();
    });

    it('importLegacy normalizes marks type to highlight and imports approachDrafts', async () => {
        const legacy = JSON.stringify({
            cards: [],
            marks: [{ id: 'm1', url: 'https://leetcode.com/p', text: 'hi', color: '#fff', createdAt: 1 }],
            approachDrafts: { 'https://leetcode.com/p': 'Legacy draft text' }
        });
        const onStatus = jest.fn();
        await BackupManager.importBackup(makeLegacyFile(legacy, 'leg.json'), onStatus);

        expect(mockStorage.marks[0].type).toBe('highlight');
        expect(mockStorage.approachDrafts['https://leetcode.com/p']).toMatchObject({ approach: 'Legacy draft text' });
        expect(onStatus).toHaveBeenLastCalledWith('Legacy backup imported successfully!');
    });

    it('importBackup reports Corrupted file format when validateStream returns isV2: false', async () => {
        const onStatus = jest.fn();
        await BackupManager.importBackup(makeStreamFile('random non-json non-legacy text'), onStatus);
        expect(onStatus).toHaveBeenCalledWith('Corrupted file format', true);
    });
});

describe('Data Dashboard Preact components (features/common/data/data.tsx)', () => {
    let container: HTMLDivElement;

    beforeEach(() => {
        container = document.createElement('div');
        document.body.appendChild(container);
    });

    afterEach(() => {
        render(null, container);
        container.remove();
    });

    it('CardsTableEmptyState renders filter-active vs empty-deck copy and Clear Filters action', () => {
        const onClear = jest.fn();
        act(() => {
            render(h(CardsTableEmptyState, { isFilterActive: false }), container);
        });
        expect(container.querySelector('.empty-state-title')?.textContent).toBe('No Patterns Found');
        expect(container.querySelector('#empty-clear-filters-btn')).toBeNull();

        act(() => {
            render(h(CardsTableEmptyState, { isFilterActive: true, onClearFilters: onClear }), container);
        });
        expect(container.querySelector('.empty-state-title')?.textContent).toBe('No Matching Patterns');
        const btn = container.querySelector('#empty-clear-filters-btn') as HTMLButtonElement;
        act(() => { btn.click(); });
        expect(onClear).toHaveBeenCalledTimes(1);
    });

    it('DataAnalyticsPanel renders card state segments and top hydrated tags', () => {
        const cards: Card[] = [
            { id: '1', problemTitle: 'A', problemUrl: 'u1', due: 1, stability: 0, difficulty: 5, elapsed_days: 0, scheduled_days: 0, learning_steps: 0, reps: 0, lapses: 0, state: 0, tags: ['t1'] },
            { id: '2', problemTitle: 'B', problemUrl: 'u2', due: 1, stability: 2, difficulty: 5, elapsed_days: 1, scheduled_days: 1, learning_steps: 0, reps: 1, lapses: 0, state: 1, tags: ['t1'] },
            { id: '3', problemTitle: 'C', problemUrl: 'u3', due: 1, stability: 5, difficulty: 5, elapsed_days: 2, scheduled_days: 5, learning_steps: 0, reps: 3, lapses: 0, state: 2, tags: ['t2'] },
            { id: '4', problemTitle: 'D', problemUrl: 'u4', due: 1, stability: 1, difficulty: 7, elapsed_days: 1, scheduled_days: 1, learning_steps: 0, reps: 2, lapses: 1, state: 3, tags: ['t1'] }
        ];
        const tagRegistry = [
            { id: 't1', name: 'Dynamic Programming' },
            { id: 't2', name: 'Graphs' }
        ];

        act(() => {
            render(h(DataAnalyticsPanel, { cards, tagRegistry }), container);
        });

        expect(container.querySelector('.seg-new')?.getAttribute('title')).toContain('New: 1');
        expect(container.querySelector('.seg-learning')?.getAttribute('title')).toContain('Learning: 1');
        expect(container.querySelector('.seg-review')?.getAttribute('title')).toContain('Review: 1');
        expect(container.querySelector('.seg-lapsed')?.getAttribute('title')).toContain('Lapsed: 1');
        expect(container.textContent).toContain('Dynamic Programming');
        expect(container.textContent).toContain('Graphs');
    });

    it('DataAnalyticsPanel handles empty cards array without crashing or showing tags', () => {
        act(() => {
            render(h(DataAnalyticsPanel, { cards: [], tagRegistry: [] }), container);
        });
        expect(container.querySelector('#analytics-panel')).not.toBeNull();
        expect(container.querySelectorAll('.bar-segment')).toHaveLength(0);
    });
});
