/**
 * @file tests/integration/confidenceLapseIntegration.test.ts
 * @description Integration tests for Confidence Score & Lapse Reason across:
 * 1. `Tracker` (`features/tracker/tracker.tsx`) + `FsrsScheduler` (`features/tracker/scheduler/fsrsScheduler.ts`)
 *    - Capture, sanitization, rating-constraint validation, rapid debounce/correction, `recordLapseReasonForCard`, and storage persistence
 * 2. Downstream Analytics & Summary
 *    - `DataUtils` + `CalibrationChart` (`calibrationChart.tsx`)
 *    - `LapseReasonBreakdownComponent` (`lapseReasonBreakdown.tsx`)
 *    - `ConfidenceBand` / `ConfidenceBandPolygon` (`confidenceBand.tsx`)
 *    - `generateSummaryReport` (`summaryGenerator.ts`)
 * 3. Backward compatibility & `BackupManager` round-trip
 *    - Legacy numeric `historyLog` entries + mixed diagnostic `ReviewLog[]` through Gzip NDJSON & Legacy JSON import/export
 */

import * as zlib from 'zlib';
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { Tracker } from '../../features/tracker/tracker';
import FsrsScheduler from '../../features/tracker/scheduler/fsrsScheduler';
import { DataUtils } from '../../features/dashboard/analytics/utils/dataUtils';
import {
    CalibrationChart,
    CALIBRATION_MIN_REVIEWS,
    computeCalibrationStats
} from '../../features/dashboard/analytics/memory/calibrationChart';
import {
    LapseReasonBreakdownComponent,
    computeLapseReasonBreakdown
} from '../../features/dashboard/analytics/performance/lapseReasonBreakdown';
import { ConfidenceBand, ConfidenceBandPolygon, PointR } from '../../features/dashboard/analytics/memory/confidenceBand';
import { generateSummaryReport } from '../../features/dashboard/summary/summaryGenerator';
import { BackupManager } from '../../features/common/data/backupManager';
import { Card, ReviewLog, State } from '../../types/domain';
import { freezeTime, BASELINE_TIMESTAMP } from './acceptance/helpers/storageHydrationHelper';

describe('Integration: Confidence Score & Lapse Reason End-to-End Flows', () => {
    let storageState: Record<string, any>;
    let unfreeze: (() => void) | null = null;
    let originalCreateObjectURL: typeof URL.createObjectURL;
    let originalRevokeObjectURL: typeof URL.revokeObjectURL;

    const createCard = (overrides: Partial<Card> = {}): Card => ({
        id: 'card-1',
        problemUrl: 'https://leetcode.com/problems/two-sum/',
        problemTitle: 'Two Sum',
        approach: 'Hash map lookup',
        tags: ['tag-arrays'],
        due: BASELINE_TIMESTAMP - 1000,
        stability: 5,
        difficulty: 5,
        elapsed_days: 2,
        scheduled_days: 5,
        learning_steps: 0,
        reps: 2,
        lapses: 0,
        state: State.Review,
        last_review: BASELINE_TIMESTAMP - 2 * 86400000,
        historyLog: [],
        ...overrides
    });

    const setupChromeMock = (initialStorage: Record<string, any> = {}) => {
        storageState = { ...initialStorage };
        const mockChrome: any = {
            runtime: {
                id: 'test-extension-id',
                lastError: null,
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

    it('captures preConfidence & lapseReason in Tracker.handleRating -> FsrsScheduler -> chrome.storage.local and enforces rating constraints', () => {
        const card = createCard({ id: 'card-meta-1', lapses: 2 });
        const tracker = new Tracker();
        tracker.state.cards = [card];
        tracker.state.scheduler = new FsrsScheduler();
        tracker.state.tagRegistry = [{ id: 'tag-arrays', name: 'Arrays' }];

        // 1. Again (1) with High preConfidence (3) + lapseReason + oversized lapseNote (> 280 chars) via Tracker.handleRating
        const longNote = '  ' + 'x'.repeat(320) + '  ';
        tracker.handleRating(card, 1, 18, {
            preConfidence: 3,
            lapseReason: 'edge_case',
            lapseNote: longNote
        });

        const persistedCards = storageState.fsrsCards as Card[];
        expect(persistedCards).toHaveLength(1);
        const log1 = persistedCards[0].historyLog![0] as ReviewLog;
        expect(log1.rating).toBe(1);
        expect(log1.preConfidence).toBe(3);
        expect(log1.lapseReason).toBe('edge_case');
        expect(log1.lapseNote).toHaveLength(280);
        expect(log1.preState).toBeDefined();

        // Also verify preConfidence=3 without lapseReason on Again (1) is preserved for Overconfidence Index
        const card2 = createCard({ id: 'card-illusion' });
        tracker.state.cards.push(card2);
        tracker.handleRating(card2, 1, 10, { preConfidence: 3 });
        const illusionLog = (storageState.fsrsCards as Card[])[1].historyLog![0] as ReviewLog;
        expect(illusionLog.rating).toBe(1);
        expect(illusionLog.preConfidence).toBe(3);
        expect(illusionLog.lapseReason).toBeUndefined();

        // 2. Rapid 1-minute debounce: correcting rating from Again (1) to Good (3) should strip lapseReason/lapseNote while keeping preConfidence
        tracker.handleRating(persistedCards[0], 3, 5, {
            preConfidence: 2,
            lapseReason: 'edge_case',
            lapseNote: 'Should be stripped on Good'
        });

        const correctedLog = (storageState.fsrsCards as Card[])[0].historyLog![0] as ReviewLog;
        expect(correctedLog.rating).toBe(3);
        expect(correctedLog.preConfidence).toBe(2);
        expect(correctedLog.lapseReason).toBeUndefined();
        expect(correctedLog.lapseNote).toBeUndefined();

        // 3. Rapid identical Good (3) rating with invalid preConfidence (99 as any) preserves existing valid preConfidence and accumulates duration
        tracker.handleRating((storageState.fsrsCards as Card[])[0], 3, 7, {
            preConfidence: 99 as any
        });
        const mergedLog = (storageState.fsrsCards as Card[])[0].historyLog![0] as ReviewLog;
        expect(mergedLog.duration).toBe(12);
        expect(mergedLog.preConfidence).toBe(2);
    });

    it('updates latest review log via Tracker.recordLapseReasonForCard and surfaces it in LapseReasonBreakdownComponent and SummaryGenerator', async () => {
        const leechCard = createCard({
            id: 'leech-1',
            problemTitle: 'Median of Two Sorted Arrays',
            tags: ['tag-bs'],
            lapses: 3,
            historyLog: [
                { rating: 1, date: BASELINE_TIMESTAMP - 2 * 86400000, lapseReason: 'forgot_invariant', lapseNote: 'Off-by-one mid calc' },
                { rating: 1, date: BASELINE_TIMESTAMP - 86400000, lapseReason: 'edge_case', lapseNote: 'Empty partition' }
            ]
        });
        const tracker = new Tracker();
        tracker.state.cards = [leechCard];
        tracker.state.scheduler = new FsrsScheduler();
        tracker.state.tagRegistry = [{ id: 'tag-bs', name: 'Binary Search' }];

        // Rate Again without lapseReason, then attach via recordLapseReasonForCard
        tracker.handleRating(leechCard, 1, 14, { preConfidence: 3 });
        tracker.recordLapseReasonForCard('leech-1', 'complexity_trap');

        const persisted = storageState.fsrsCards as Card[];
        const latestLog = persisted[0].historyLog![persisted[0].historyLog!.length - 1] as ReviewLog;
        expect(latestLog.lapseReason).toBe('complexity_trap');

        // Downstream LapseReasonBreakdownComponent
        const container = document.createElement('div');
        document.body.appendChild(container);
        await act(async () => {
            render(h(LapseReasonBreakdownComponent, { cards: persisted, filterTags: ['tag-bs'] }), container);
        });

        const listEl = container.querySelector('[data-testid="lapse-breakdown-list"]');
        expect(listEl).not.toBeNull();
        expect(listEl?.textContent).toContain('3 attributed lapses');
        expect(container.querySelector('[data-lapse-category="complexity_trap"]')).not.toBeNull();
        expect(container.querySelector('[data-lapse-category="edge_case"]')?.textContent).toContain('Empty partition');

        // Tag filter excluding card shows empty state
        await act(async () => {
            render(h(LapseReasonBreakdownComponent, { cards: persisted, filterTags: ['tag-graphs'] }), container);
        });
        expect(container.querySelector('[data-testid="lapse-breakdown-empty"]')).not.toBeNull();

        // Downstream SummaryGenerator surfaces latestLapseReason on leechCards
        const report = generateSummaryReport(
            persisted,
            {},
            'weekly',
            BASELINE_TIMESTAMP,
            [{ id: 'tag-bs', name: 'Binary Search' }]
        );
        expect(report.leechCount).toBe(1);
        expect(report.leechCards[0].latestLapseReason).toBe('complexity_trap');
        expect(report.leechCards[0].tags).toEqual(['Binary Search']);

        render(null, container);
    });

    it('flows persisted preConfidence reviews through DataUtils -> CalibrationChart (Overconfidence Index & Top Topics)', async () => {
        const cards: Card[] = [
            createCard({
                id: 'c-dp',
                problemTitle: 'Edit Distance',
                tags: ['tag-dp'],
                historyLog: [
                    // 4 High-confidence (3) reviews on DP where 3 failed (rating 1) -> 75% lapse rate
                    { rating: 1, date: BASELINE_TIMESTAMP - 5000, preConfidence: 3 },
                    { rating: 1, date: BASELINE_TIMESTAMP - 4000, preConfidence: 3 },
                    { rating: 1, date: BASELINE_TIMESTAMP - 3000, preConfidence: 3 },
                    { rating: 3, date: BASELINE_TIMESTAMP - 2000, preConfidence: 3 },
                    // 2 Medium-confidence (2) reviews
                    { rating: 3, date: BASELINE_TIMESTAMP - 1500, preConfidence: 2 },
                    { rating: 1, date: BASELINE_TIMESTAMP - 1000, preConfidence: 2 }
                ]
            }),
            createCard({
                id: 'c-tree',
                problemTitle: 'Lowest Common Ancestor',
                tags: ['tag-tree'],
                historyLog: [
                    // 4 Low-confidence (1) reviews that all succeeded
                    { rating: 3, date: BASELINE_TIMESTAMP - 900, preConfidence: 1 },
                    { rating: 4, date: BASELINE_TIMESTAMP - 800, preConfidence: 1 },
                    { rating: 3, date: BASELINE_TIMESTAMP - 700, preConfidence: 1 },
                    { rating: 3, date: BASELINE_TIMESTAMP - 600, preConfidence: 1 }
                ]
            })
        ];

        const dataUtils = new DataUtils(cards, {}, new FsrsScheduler(), [
            { id: 'tag-dp', name: 'Dynamic Programming' },
            { id: 'tag-tree', name: 'Trees' }
        ]);

        const stats = computeCalibrationStats(dataUtils.cards, (t) => dataUtils.hydrateTags(t));
        expect(stats.totalConfidenceReviews).toBe(10);
        expect(CALIBRATION_MIN_REVIEWS).toBe(10);
        expect(stats.highConfidenceTotal).toBe(4);
        expect(stats.highConfidenceLapses).toBe(3);
        expect(stats.overconfidenceIndex).toBe(75);
        expect(stats.topOverconfidentTopics[0].tag).toBe('Dynamic Programming');

        const container = document.createElement('div');
        document.body.appendChild(container);
        await act(async () => {
            render(h(CalibrationChart, { dataUtils }), container);
        });

        const overconfVal = container.querySelector('.overconfidence-index-value');
        expect(overconfVal?.textContent?.trim()).toBe('75%');
        expect(overconfVal?.classList.contains('calibration-kpi-val--danger')).toBe(true);
        expect(container.textContent).toContain('Dynamic Programming');
        expect(container.textContent).toContain('3/4 High-confidence lapses');

        render(null, container);
    });

    it('renders ConfidenceBand SVG polygons consistently between ConfidenceBand.renderBand and <ConfidenceBandPolygon />', async () => {
        const points: PointR[] = [
            { t: 0, R: 1.0, x: 40, y: 10 },
            { t: 7, R: 0.85, x: 140, y: 38.5 },
            { t: 30, R: 0.65, x: 300, y: 76.5 }
        ];
        const htmlStr = ConfidenceBand.renderBand(points, '#a8c7fa', 16);
        expect(htmlStr).toContain('<polygon points="');
        expect(htmlStr).toContain('class="confidence-band"');

        const container = document.createElement('div');
        document.body.appendChild(container);
        await act(async () => {
            render(h('svg', {}, h(ConfidenceBandPolygon, { points, color: '#a8c7fa', n: 16 })), container);
        });
        const poly = container.querySelector('polygon.confidence-band');
        expect(poly).not.toBeNull();
        expect(htmlStr).toContain(poly!.getAttribute('points')!);

        render(null, container);
    });

    it('preserves backward compatibility with legacy numeric historyLog entries and sanitizes invalid metadata across BackupManager round-trip', async () => {
        const mixedCards: Card[] = [
            createCard({
                id: 'legacy-numeric-card',
                lapses: 3,
                historyLog: [
                    (BASELINE_TIMESTAMP - 5 * 86400000) as unknown as ReviewLog,
                    (BASELINE_TIMESTAMP - 3 * 86400000) as unknown as ReviewLog,
                    { rating: 1, date: BASELINE_TIMESTAMP - 86400000, preConfidence: 3, lapseReason: '  edge_case  ', lapseNote: '  Missed base case  ' },
                    // Invalid diagnostic metadata that should be sanitized on import
                    { rating: 1, date: BASELINE_TIMESTAMP - 1000, preConfidence: 9 as any, lapseReason: '   ', lapseNote: '' }
                ]
            })
        ];

        storageState.fsrsCards = mixedCards;

        let capturedBlob: Blob | null = null;
        (URL as any).createObjectURL = jest.fn((blob: Blob) => {
            capturedBlob = blob;
            return 'blob:mock-url';
        });

        await BackupManager.exportBackup();
        const exportedGzip = Buffer.from(await capturedBlob!.arrayBuffer());

        storageState = {};
        const statuses: Array<{ msg: string; isError?: boolean }> = [];
        const file = {
            name: 'mixed-backup.json.gz',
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

        await BackupManager.importBackup(file, (msg, isError) => statuses.push({ msg, isError }));
        expect(statuses.some(s => s.isError)).toBe(false);

        const restoredCards = storageState.fsrsCards as Card[];
        expect(restoredCards).toHaveLength(1);
        expect(restoredCards[0].historyLog![0]).toBe(BASELINE_TIMESTAMP - 5 * 86400000);
        const validLog = restoredCards[0].historyLog![2] as ReviewLog;
        expect(validLog.preConfidence).toBe(3);
        expect(validLog.lapseReason).toBe('edge_case');
        expect(validLog.lapseNote).toBe('Missed base case');

        const cleanedInvalidLog = restoredCards[0].historyLog![3] as ReviewLog;
        expect(cleanedInvalidLog.preConfidence).toBeUndefined();
        expect(cleanedInvalidLog.lapseReason).toBeUndefined();
        expect(cleanedInvalidLog.lapseNote).toBeUndefined();

        // Downstream analytics & summary handle restored mixed logs cleanly without throwing
        const calStats = computeCalibrationStats(restoredCards);
        expect(calStats.totalConfidenceReviews).toBe(1);
        expect(calStats.overconfidenceIndex).toBe(100);

        const lapseSummary = computeLapseReasonBreakdown(restoredCards);
        expect(lapseSummary.totalAttributedLapses).toBe(1);

        const report = generateSummaryReport(restoredCards, {}, 'weekly', BASELINE_TIMESTAMP);
        expect(report.totalReviews).toBe(4);
        expect(report.leechCards[0].latestLapseReason).toBe('edge_case');
    });
});
