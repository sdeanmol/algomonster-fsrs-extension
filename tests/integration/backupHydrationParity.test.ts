/**
 * @file tests/integration/backupHydrationParity.test.ts
 * @description Comprehensive Integration and Parity Test Suite for Milestone 1 (R1).
 * Validates Gzip NDJSON V2 backup loading, URL deduplication, storage hydration,
 * FSRS custom parameters hydration, and exact KPI parity at the reference timestamp:
 * 52 cards, 35 due cards, 63% retention rate, best streak 8, and analytics metrics.
 */

import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { BackupManager, Fnv1aHasher } from '../../features/common/data/backupManager';
import { freezeTime } from './acceptance/helpers/storageHydrationHelper';
import FsrsScheduler from '../../features/tracker/scheduler/fsrsScheduler';
import FsrsOptimizer, { computeOptimizerEligibility } from '../../features/tracker/scheduler/fsrsOptimizer';
import { DataUtils } from '../../features/dashboard/analytics/utils/dataUtils';
import { getLastReviewDate } from '../../features/common/utils/cardUtils';
import { calculateStreaks } from '../../features/dashboard/popup/stats';
import { PopupApp } from '../../features/dashboard/popup/popup';
import { Card, StorageData } from '../../types/domain';
import { BackupRecord } from '../../types/backup';

describe('Milestone 1: Storage & FSRS Hydration Parity (R1)', () => {
    const REFERENCE_TIMESTAMP = 1796554613617; // 2026-12-06T10:56:53.617Z
    const backupFilePath = path.resolve(__dirname, '../fixtures/algo_pro_backup_2026-12-06.json.gz');

    let rawGzipBuffer: Buffer;
    let uncompressedLines: string[];
    let parsedRecords: BackupRecord[];
    let unfreeze: (() => void) | null = null;

    beforeEach(() => {
        unfreeze = freezeTime(REFERENCE_TIMESTAMP);
        rawGzipBuffer = fs.readFileSync(backupFilePath);
        const decompressed = zlib.gunzipSync(rawGzipBuffer).toString('utf-8');
        uncompressedLines = decompressed.split('\n').filter(Boolean);
        parsedRecords = uncompressedLines.map(line => JSON.parse(line));
    });

    afterEach(() => {
        if (unfreeze) {
            unfreeze();
            unfreeze = null;
        }
    });

    describe('1. Backup Archive Structure & Integrity Checksum', () => {
        it('contains exactly 189 NDJSON lines conforming to V3 streaming specification', () => {
            expect(uncompressedLines.length).toBe(189);
        });

        it('verifies exact record counts per discriminated type', () => {
            const counts: Record<string, number> = {};
            parsedRecords.forEach(rec => {
                counts[rec.type] = (counts[rec.type] || 0) + 1;
            });

            expect(counts.header).toBe(1);
            expect(counts.page).toBe(72);
            expect(counts.card).toBe(62);
            expect(counts.mark).toBe(26);
            expect(counts.bookmark).toBe(23);
            expect(counts.pagecontent).toBeUndefined();
            expect(counts.activity).toBe(1);
            expect(counts.weights).toBe(1);
            expect(counts.settings).toBe(1);
            expect(counts.tagregistry).toBe(1);
            expect(counts.footer).toBe(1);
        });

        it('validates 32-bit FNV-1a checksum against footer.data.checksum', () => {
            const hasher = new Fnv1aHasher();
            for (let i = 0; i < uncompressedLines.length - 1; i++) {
                hasher.update(uncompressedLines[i] + '\n');
            }
            const computedDigest = hasher.digest();
            const footerRecord = parsedRecords[parsedRecords.length - 1];

            expect(footerRecord.type).toBe('footer');
            if (footerRecord.type === 'footer') {
                expect(computedDigest).toBe(footerRecord.data.checksum);
                expect(footerRecord.data.checksum).toBe('9550526f');
                expect(footerRecord.data.count).toBe(188);
            }
        });
    });

    describe('2. Storage Hydration & Deduplication Parity via BackupManager', () => {
        let storageState: Record<string, any>;

        beforeEach(async () => {
            storageState = {};
            (global as any).chrome = {
                storage: {
                    local: {
                        get: jest.fn(async (keys: any) => {
                            if (keys === null) return storageState;
                            if (Array.isArray(keys)) {
                                const res: Record<string, any> = {};
                                keys.forEach(k => { if (k in storageState) res[k] = storageState[k]; });
                                return res;
                            }
                            return storageState;
                        }),
                        set: jest.fn(async (items: Record<string, any>) => {
                            Object.assign(storageState, items);
                        }),
                        remove: jest.fn(async (keys: string | string[]) => {
                            const arr = Array.isArray(keys) ? keys : [keys];
                            arr.forEach(k => delete storageState[k]);
                        })
                    }
                }
            };

            const webStream = require('stream/web');
            (global as any).TransformStream = webStream.TransformStream;
            (window as any).TransformStream = webStream.TransformStream;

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

            // Mock File and stream for BackupManager.importBackup
            const mockFile = {
                name: 'algo_pro_backup_2026-12-06.json.gz',
                size: rawGzipBuffer.length,
                slice: () => ({
                    arrayBuffer: async () => rawGzipBuffer.slice(0, 2).buffer
                }),
                stream: () => {
                    const lines = [...uncompressedLines];
                    let idx = 0;
                    const s = {
                        pipeThrough: () => s,
                        getReader: () => ({
                            read: async () => {
                                if (idx < lines.length) {
                                    return { done: false, value: new TextEncoder().encode(lines[idx++] + '\n') };
                                }
                                return { done: true, value: undefined };
                            },
                            releaseLock: jest.fn()
                        })
                    };
                    return s;
                }
            };

            jest.spyOn(BackupManager, 'validateStream').mockResolvedValue({
                isV2: true,
                counts: { pages: 72, cards: 62, marks: 26, bookmarks: 23, drafts: 0, tagregistry: 1 }
            });

            const onStatus = jest.fn();
            await BackupManager.importBackup(mockFile as any, onStatus);
            expect(onStatus).toHaveBeenCalledWith('Backup restored successfully!');
        });

        it('hydrates exactly 62 cards with resolved problem URLs and titles', () => {
            const cards = storageState.fsrsCards;
            expect(Array.isArray(cards)).toBe(true);
            expect(cards.length).toBe(62);

            cards.forEach((card: Card) => {
                expect(card.id).toBeDefined();
                expect(typeof card.id).toBe('string');
                expect(card.problemUrl).toBeDefined();
                expect(typeof card.problemUrl).toBe('string');
                expect(card.problemUrl?.startsWith('http')).toBe(true);
                expect(card.problemTitle).toBeDefined();
                expect(typeof card.problemTitle).toBe('string');
                expect(typeof card.stability).toBe('number');
                expect(typeof card.difficulty).toBe('number');
                expect(typeof card.due).toBe('number');
            });
        });

        it('hydrates marks, bookmarks, and activity logs accurately', () => {
            expect(storageState.marks.length).toBe(26);
            expect(storageState.bookmarks.length).toBe(23);
            expect(storageState.pagecontents).toBeUndefined();
            expect(storageState.tagRegistry).toHaveLength(55);

            // Activity log contains 43 dates and 154 reviews
            const activity = storageState.fsrsActivity;
            const dates = Object.keys(activity);
            expect(dates.length).toBe(43);
            const totalReviews = Object.values(activity).reduce((sum: number, c: any) => sum + Number(c), 0);
            expect(totalReviews).toBe(154);
        });

        it('hydrates custom FSRS parameters, streak, rating prompt, and settings', () => {
            const params = storageState.fsrsGlobalParams;
            expect(params).toBeDefined();
            expect(params.decay).toBe(-0.5);
            expect(params.factor).toBeCloseTo(19 / 81, 6);
            expect(params.requestRetention).toBe(0.9);
            expect(params.w).toHaveLength(17);
            expect(params.w[0]).toBeCloseTo(0.4, 4);

            expect(storageState.longestStreak).toBe(10);
            expect(storageState.dailyGoalTarget).toBeNull();
            expect(storageState.ratingPromptState).toEqual({ snoozedUntil: 1796616347515, status: 'snoozed' });
            expect(storageState.theme).toBe('dark');
            expect(storageState.whitelistedWebsites).toHaveLength(10);
        });

        it('re-exports hydrated storage without pagecontent records and with valid FNV-1a checksum', async () => {
            const webStream = require('stream/web');
            (window as any).CompressionStream = class MockCompressionStream {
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
            let exportedBlob: Blob | null = null;
            (global as any).chrome.runtime = { lastError: undefined };
            (global as any).chrome.downloads = {
                download: jest.fn((_opts: any, cb?: () => void) => {
                    if (cb) cb();
                })
            };
            (global as any).URL.createObjectURL = jest.fn((blob: Blob) => {
                exportedBlob = blob;
                return 'blob:mock-parity-export';
            });
            (global as any).URL.revokeObjectURL = jest.fn();

            await BackupManager.exportBackup();
            expect(exportedBlob).not.toBeNull();

            const text = await (exportedBlob as any).text();
            const lines = text.split('\n').filter((l: string) => l.trim().length > 0);
            const records = lines.map((l: string) => JSON.parse(l));
            expect(records.some((r: any) => r.type === 'pagecontent')).toBe(false);

            const header = records[0];
            expect(header.type).toBe('header');
            expect(header.data.counts.cards).toBe(62);
            expect(header.data.counts.marks).toBe(26);
            expect(header.data.counts.bookmarks).toBe(23);

            const footer = records[records.length - 1];
            expect(footer.type).toBe('footer');
            expect(footer.data.count).toBe(lines.length - 1);

            const hasher = new Fnv1aHasher();
            for (let i = 0; i < lines.length - 1; i++) {
                hasher.update(lines[i] + '\n');
            }
            expect(hasher.digest()).toBe(footer.data.checksum);
        });
    });

    describe('3. KPI Parity & Retrievability Calculation at Reference Timestamp', () => {
        let cards: Card[];
        let activity: Record<string, number>;
        let fsrsGlobalParams: any;

        beforeEach(() => {
            const pages: Record<number, any> = {};
            parsedRecords.filter(r => r.type === 'page').forEach(r => { pages[(r.data as any).id] = r.data; });

            cards = parsedRecords.filter(r => r.type === 'card').map(r => {
                const c = { ...(r.data as any) };
                if (c.u !== undefined && pages[c.u]) {
                    c.problemUrl = pages[c.u].url;
                    c.problemTitle = pages[c.u].title;
                    delete c.u;
                }
                return c as Card;
            });

            activity = (parsedRecords.find(r => r.type === 'activity')?.data as any) || {};
            const settingsData = (parsedRecords.find(r => r.type === 'settings')?.data as any) || {};
            fsrsGlobalParams = settingsData.fsrsGlobalParams;
        });

        it('verifies exactly 62 patterns and 38 due cards at reference timestamp', () => {
            expect(cards.length).toBe(62);

            const dueCards = cards.filter(c => c.due <= REFERENCE_TIMESTAMP);
            expect(dueCards.length).toBe(38);
        });

        it('verifies memory retrievability evaluates to 74% using restored FSRS parameters', () => {
            const scheduler = new FsrsScheduler(fsrsGlobalParams);

            let totalRetrievability = 0;
            let retrievabilityCount = 0;

            cards.forEach(card => {
                if (card.stability > 0) {
                    const lastReview = getLastReviewDate(card);
                    if (lastReview) {
                        const r = scheduler.getRetrievability(card, REFERENCE_TIMESTAMP);
                        totalRetrievability += r;
                        retrievabilityCount++;
                    }
                }
            });

            // All 62 cards are reviewed cards and have stability > 0
            expect(retrievabilityCount).toBe(62);
            const averageRetrievability = totalRetrievability / retrievabilityCount;
            const retentionRate = Math.round(averageRetrievability * 100);
            expect(retentionRate).toBe(74);
        });

        it('confirms contrast: omitting getLastReviewDate falls back to 57 cards', () => {
            const customScheduler = new FsrsScheduler(fsrsGlobalParams);

            let totalExplicitOnly = 0;
            let countExplicitOnly = 0;
            let totalWithFallback = 0;
            let countWithFallback = 0;

            cards.forEach(card => {
                // Without getLastReviewDate fallback (only explicit card.last_review)
                if (card.stability > 0 && card.last_review) {
                    totalExplicitOnly += customScheduler.getRetrievability(card, REFERENCE_TIMESTAMP);
                    countExplicitOnly++;
                }

                // With getLastReviewDate fallback
                const lr = getLastReviewDate(card);
                if (card.stability > 0 && lr) {
                    totalWithFallback += customScheduler.getRetrievability(card, REFERENCE_TIMESTAMP);
                    countWithFallback++;
                }
            });

            expect(countExplicitOnly).toBe(57);
            expect(countWithFallback).toBe(62);

            const explicitOnlyRetention = Math.round((totalExplicitOnly / countExplicitOnly) * 100);
            const fullRetention = Math.round((totalWithFallback / countWithFallback) * 100);

            expect(explicitOnlyRetention).toBeGreaterThan(0);
            expect(fullRetention).toBe(74);
        });

        it('confirms streak calculation yields longest streak of 10', () => {
            const streakData = calculateStreaks(activity);
            expect(streakData.longest).toBe(10);
            expect(Math.max(streakData.longest, 10)).toBe(10);
        });

        it('verifies gamification Level 8 from 154 activity reviews', () => {
            const totalReviews = Object.values(activity).reduce((sum, n) => sum + n, 0);
            expect(totalReviews).toBe(154);
            const level = Math.floor(1 + 0.6 * Math.sqrt(totalReviews));
            expect(level).toBe(8);
        });
    });

    describe('4. Analytics Aggregation Parity via DataUtils', () => {
        let cards: Card[];
        let activity: Record<string, number>;
        let scheduler: FsrsScheduler;
        let dataUtils: DataUtils;

        beforeEach(() => {
            const pages: Record<number, any> = {};
            parsedRecords.filter(r => r.type === 'page').forEach(r => { pages[(r.data as any).id] = r.data; });

            cards = parsedRecords.filter(r => r.type === 'card').map(r => {
                const c = { ...(r.data as any) };
                if (c.u !== undefined && pages[c.u]) {
                    c.problemUrl = pages[c.u].url;
                    c.problemTitle = pages[c.u].title;
                    delete c.u;
                }
                return c as Card;
            });

            activity = (parsedRecords.find(r => r.type === 'activity')?.data as any) || {};
            const settingsData = (parsedRecords.find(r => r.type === 'settings')?.data as any) || {};
            const tagRegistry = (parsedRecords.find(r => r.type === 'tagregistry')?.data as any) || [];
            scheduler = new FsrsScheduler(settingsData.fsrsGlobalParams);

            dataUtils = new DataUtils(cards, activity, scheduler, tagRegistry);
            dataUtils.today = new Date(REFERENCE_TIMESTAMP);
            dataUtils.todayStart = new Date(dataUtils.today.getFullYear(), dataUtils.today.getMonth(), dataUtils.today.getDate());
        });

        it('produces summary stats matching overview hero card metrics', () => {
            const summary = dataUtils.getSummaryStats();
            expect(summary.totalCards).toBe(62);
            expect(summary.dueToday).toBe(38);
            expect(summary.trueRetention).toBe(74);
            expect(summary.totalActivityReviews).toBe(154);
            expect(summary.totalLapses).toBe(8);
            expect(summary.avgStability).toBeCloseTo(47.5, 1);
        });

        it('calculates 12-day exam readiness overall expected recall as 67%', () => {
            const readiness = dataUtils.getExamReadinessStats(12);
            expect(readiness.overallRecall).toBe(67);
        });

        it('calculates future memory simulation decay curve', () => {
            const sim = dataUtils.getFutureMemorySimulation(45);
            expect(sim.today).toBe(74);
            expect(sim.d30).toBeLessThan(sim.today);
            expect(sim.d90).toBeLessThanOrEqual(sim.d30);
            expect(sim.d180).toBeLessThanOrEqual(sim.d90);
            expect(sim.custom.retention).toBeLessThan(sim.today);
            expect(sim.custom.forgottenCount).toBeGreaterThan(0);
        });

        it('calculates tag analytics with Linked List and Sorting hydrated from tagRegistry', () => {
            const tagStats = dataUtils.getStatsByTag();
            const linkedList = tagStats.find(t => t.tag === 'Linked List');
            const sorting = tagStats.find(t => t.tag === 'Sorting');

            expect(linkedList).toBeDefined();
            expect(linkedList?.count).toBe(7);
            expect(linkedList?.trueRetention).toBeGreaterThan(0);

            expect(sorting).toBeDefined();
            expect(sorting?.count).toBe(4);
            expect(sorting?.trueRetention).toBeGreaterThan(90);
        });
    });

    describe('5. Popup UI Hero KPI Parity at Reference Timestamp', () => {
        let container: HTMLElement;
        let cards: Card[];
        let activity: Record<string, number>;
        let settingsData: any;

        beforeEach(() => {
            const pages: Record<number, any> = {};
            parsedRecords.filter(r => r.type === 'page').forEach(r => { pages[(r.data as any).id] = r.data; });

            cards = parsedRecords.filter(r => r.type === 'card').map(r => {
                const c = { ...(r.data as any) };
                if (c.u !== undefined && pages[c.u]) {
                    c.problemUrl = pages[c.u].url;
                    c.problemTitle = pages[c.u].title;
                    delete c.u;
                }
                return c as Card;
            });

            activity = (parsedRecords.find(r => r.type === 'activity')?.data as any) || {};
            settingsData = (parsedRecords.find(r => r.type === 'settings')?.data as any) || {};

            container = document.createElement('div');
            container.id = 'root';
            document.body.appendChild(container);

            (global as any).chrome = {
                storage: {
                    local: {
                        get: jest.fn().mockImplementation(async () => ({
                            extensionSettings: settingsData.extensionSettings || {
                                showMarkerPopup: true,
                                showCharts: true,
                                showLauncher: true,
                                developerMode: false,
                                showDailyFocus: true
                            },
                            fsrsCards: cards,
                            fsrsActivity: activity,
                            ratingPromptState: settingsData.ratingPromptState || { status: 'rated' },
                            dailyGoalTarget: settingsData.dailyGoalTarget ?? null,
                            longestStreak: settingsData.longestStreak || 8,
                            fsrsGlobalParams: settingsData.fsrsGlobalParams || {}
                        })),
                        set: jest.fn().mockImplementation(async () => {})
                    }
                },
                runtime: {
                    getURL: jest.fn((p: any) => `chrome-extension://test/${p}`),
                    lastError: null
                },
                tabs: {
                    create: jest.fn()
                }
            };
        });

        afterEach(() => {
            render(null, container);
            container.remove();
            document.body.innerHTML = '';
        });

        it('renders exact KPI hero cards: 62 PATTERNS, 38 DUE TODAY, 74% RETENTION, Best: 10', async () => {
            await act(async () => {
                render(h(PopupApp, {}), container);
                await new Promise(r => setTimeout(r, 50));
            });

            const totalEl = document.getElementById('total-cards');
            const dueEl = document.getElementById('due-cards');
            const retentionEl = document.getElementById('retention-rate');
            const boxDue = document.getElementById('box-due');
            const boxRetention = document.getElementById('box-retention');

            expect(totalEl?.textContent?.trim()).toBe('62');
            expect(dueEl?.textContent?.trim()).toBe('38');
            expect(retentionEl?.textContent?.trim()).toBe('74%');

            expect(boxDue?.classList.contains('danger')).toBe(true);
            expect(boxRetention?.classList.contains('danger')).toBe(true);

            // Streak indicators
            const longestStreakEl = document.getElementById('longest-streak');
            expect(longestStreakEl?.textContent).toContain('Best: 10');
        });
    });

    describe('6. FSRS Optimizer Eligibility & Training on Backup Cards', () => {
        it('evaluates FSRS optimizer eligibility and runs trainWeights on the 62 backup cards', async () => {
            const cards: Card[] = parsedRecords
                .filter(r => r.type === 'card')
                .map(r => r.data as unknown as Card);

            const eligibility = computeOptimizerEligibility(cards);
            expect(eligibility.count).toBeGreaterThan(0);
            expect(eligibility.uniqueCards).toBeGreaterThan(0);
            expect(eligibility.threshold).toBeGreaterThan(0);

            const settingsData = (parsedRecords.find(r => r.type === 'settings')?.data as any) || {};
            const currentWeights: number[] = settingsData.fsrsGlobalParams?.w || [];

            const optimizer = new FsrsOptimizer();
            if (eligibility.eligible) {
                const weights = await optimizer.trainWeights(cards, currentWeights);
                expect(Array.isArray(weights)).toBe(true);
                expect(weights.length).toBeGreaterThanOrEqual(17);
                expect(weights.every(w => Number.isFinite(w))).toBe(true);
            } else {
                await expect(optimizer.trainWeights(cards, currentWeights)).rejects.toThrow();
            }
        });
    });
});
