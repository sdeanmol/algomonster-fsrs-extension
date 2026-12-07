/**
 * @file Optimized Streaming Backup and Restoration Service
 * @module features/common/data/backupManager
 * @context Shared across Options/Data Management Pages and Background Services
 * @description Manages Gzip-compressed, URL-deduplicated NDJSON backup exports and imports.
 * Streams data line-by-line via Web Streams, computes 32-bit FNV-1a integrity checksums,
 * validates schema conformance, and supports seamless migration from legacy uncompressed JSON archives.
 */
import { Logger } from '@common/logger';
import {
    ensureCardIds,
    extractDraftBaseUrl,
    getMeaningfulDraftEntries,
    hasMeaningfulDraftContent,
    isNewCardDraftKey,
    NEW_CARD_DRAFT_SUFFIX,
    normalizeDraftEntry,
    normalizeDraftUrl
} from '../utils/cardUtils';
import { Card, DraftEntry, StorageData, UserSettings, WhitelistedWebsite, HighlightMark, BookmarkItem, TagEntry, OcclusionBoxSettings } from '../../../types/domain';
import { normalizeOcclusionSettings } from '../../occlusion/occlusionUtils';

/**
 * Validates and preserves diagnostic review metadata (`preConfidence`, `lapseReason`, `lapseNote`)
 * across backup imports while maintaining backward compatibility with legacy numeric historyLog entries.
 */
export function sanitizeCardHistoryLogs(cards: Card[]): Card[] {
    return cards.map((card) => {
        if (!Array.isArray(card.historyLog)) return card;
        const sanitizedLog = card.historyLog.map((entry) => {
            if (typeof entry !== 'object' || entry === null) return entry;
            const cleaned: Record<string, unknown> = { ...entry };
            if (cleaned.preConfidence !== undefined && cleaned.preConfidence !== 1 && cleaned.preConfidence !== 2 && cleaned.preConfidence !== 3) {
                delete cleaned.preConfidence;
            }
            if (cleaned.lapseReason !== undefined) {
                if (typeof cleaned.lapseReason === 'string' && cleaned.lapseReason.trim()) {
                    cleaned.lapseReason = cleaned.lapseReason.trim();
                } else {
                    delete cleaned.lapseReason;
                }
            }
            if (cleaned.lapseNote !== undefined) {
                if (typeof cleaned.lapseNote === 'string' && cleaned.lapseNote.trim()) {
                    cleaned.lapseNote = cleaned.lapseNote.trim().slice(0, 280);
                } else {
                    delete cleaned.lapseNote;
                }
            }
            return cleaned;
        });
        return { ...card, historyLog: sanitizedLog as Card['historyLog'] };
    });
}
import {
    BackupRecord,
    BackupRecordType,
    BackupHeaderRecord,
    PageRecord,
    CardRecordData,
    MarkRecordData,
    BookmarkRecordData,
    BackupDraftData,
    SettingsData,
    FooterRecord
} from '../../../types/backup';
import { BROWSER_CONFIG } from '../browserConfig';
import { VALID_BACKUP_RECORD_TYPES, FNV_OFFSET_BASIS_32, FNV_PRIME_32 } from '../constants';

/** Data payload of a serialized page record */
export type BackupPageData = PageRecord['data'];
/** Serialized card entity payload */
export type BackupCardData = CardRecordData;
/** Serialized bookmark record payload */
export type BackupBookmarkData = BookmarkRecordData;
/** Serialized text highlight mark payload */
export type BackupMarkData = MarkRecordData;
/** Serialized uncommitted approach draft payload */
export type { BackupDraftData };
/** Summary record count map from the backup header */
export type BackupCounts = BackupHeaderRecord['data']['counts'];
/** Header record type */
export type BackupHeader = BackupHeaderRecord;
/** Footer record type */
export type BackupFooter = FooterRecord;
/** Union of all valid line record types */
export type BackupLine = BackupRecord;

const VALID_RECORD_TYPES: ReadonlySet<string> = VALID_BACKUP_RECORD_TYPES;

/**
 * Validates whether a parsed JSON object is a conforming BackupRecord line.
 * @param parsed - Unknown object parsed from a backup line.
 * @returns True if parsed matches the BackupRecord discriminated union.
 */
export function isValidBackupRecord(parsed: unknown): parsed is BackupRecord {
    try {
        if (typeof parsed !== 'object' || parsed === null) return false;
        const rec = parsed as { type?: unknown; data?: unknown };
        if (typeof rec.type !== 'string' || !VALID_RECORD_TYPES.has(rec.type as BackupRecordType)) {
            return false;
        }
        return typeof rec.data === 'object' && rec.data !== null;
    } catch (err) {
        // Comment: Recover gracefully with false if property access throws
        const errorMessage = err instanceof Error ? err.message : String(err);
        Logger.warn('Backup', `Validation error in isValidBackupRecord: ${errorMessage}`, { err });
        return false;
    }
}

/**
 * Incremental 32-bit FNV-1a Hasher for integrity verification.
 */
export class Fnv1aHasher {
    /** Running 32-bit hash value */
    hash: number;

    /**
     * Initializes the hasher with the FNV offset basis.
     */
    constructor() {
        this.hash = FNV_OFFSET_BASIS_32;
    }

    /**
     * Feeds an input string into the rolling hash computation.
     * @param str - Input string to process.
     */
    update(str: string): void {
        try {
            for (let i = 0; i < str.length; i++) {
                this.hash ^= str.charCodeAt(i);
                this.hash = (this.hash * FNV_PRIME_32) >>> 0;
            }
        } catch (err) {
            // Comment: Catch hasher string update error
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Backup', `Fnv1aHasher update failed: ${errorMessage}`, { err });
        }
    }

    /**
     * Retrieves the final 8-character hex checksum digest.
     * @returns 8-character hex string.
     */
    digest(): string {
        try {
            return this.hash.toString(16).padStart(8, '0');
        } catch (err) {
            // Comment: Return default empty digest on formatting error
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Backup', `Fnv1aHasher digest failed: ${errorMessage}`, { err });
            return '00000000';
        }
    }
}

/**
 * Generator helper to read line-by-line from a stream of bytes.
 * @param stream - Readable byte stream to decode and split on newlines.
 * @returns AsyncGenerator yielding trimmed or buffered string lines.
 * @throws Error if stream reading fails.
 */
export async function* readLines(stream: ReadableStream<Uint8Array>): AsyncGenerator<string, void, unknown> {
    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
    try {
        reader = stream.getReader();
        const decoder = new TextDecoder("utf-8");
        let { value, done } = await reader.read();
        let buffer = "";
        while (!done) {
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split("\n");
            buffer = lines.pop() || ""; // keep last incomplete line in buffer
            for (const line of lines) {
                yield line;
            }
            ({ value, done } = await reader.read());
        }
        buffer += decoder.decode(); // flush remaining
        if (buffer) {
            yield buffer;
        }
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : String(err);
        Logger.error('Backup', `Error reading line stream: ${errorMessage}`, { err });
        // Comment: Re-throw stream read error so stream consumers are notified of stream failure
        throw err;
    } finally {
        // Comment: Release stream reader lock when line generator finishes or errors
        try {
            if (reader) {
                reader.releaseLock();
            }
        } catch (releaseErr) {
            const errorMessage = releaseErr instanceof Error ? releaseErr.message : String(releaseErr);
            Logger.debug('Backup', `Ignore releaseLock error if stream was already closed: ${errorMessage}`, { releaseErr });
        }
    }
}

/**
 * Core backup manager coordinating streaming backup exports and imports.
 */
export class BackupManager {
    /**
     * Exports all user data into a compressed, deduplicated backup file.
     * Yields output chunks using a ReadableStream and triggers a download.
     * @async
     * @fires chrome.storage.local.get
     * @fires chrome.downloads.download
     * @throws Error if storage retrieval, compression, or download generation fails.
     */
    static async exportBackup(): Promise<void> {
        Logger.time('Backup', 'exportBackup');
        Logger.info('Backup', 'Starting backup export process...');
        try {
            const raw = (await chrome.storage.local.get(null)) as StorageData & {
                marks?: BackupMarkData[];
                bookmarks?: BackupBookmarkData[];
                ratingPromptState?: unknown;
                dailyGoalTarget?: number | null;
                longestStreak?: number;
                weeklySummaryEnabled?: boolean;
            };

            // Extract and deduplicate URLs across bookmarks, cards, marks, drafts
            const pages: BackupPageData[] = [];
            const urlToPageId = new Map<string, number>();

            const getOrCreatePageId = (url: string | undefined, title: string = '', icon: string = ''): number | null => {
                if (!url) return null;
                let id = urlToPageId.get(url);
                if (id === undefined) {
                    id = pages.length;
                    urlToPageId.set(url, id);
                    pages.push({ id, url, title, icon });
                } else {
                    if (title && !pages[id].title) pages[id].title = title;
                    if (icon && !pages[id].icon) pages[id].icon = icon;
                }
                return id;
            };

            // Populate URLs from bookmarks
            for (const b of raw.bookmarks || []) {
                getOrCreatePageId(b.url, b.title, b.meta?.favIconUrl);
            }

            // Populate URLs from FSRS cards
            for (const c of raw.fsrsCards || []) {
                getOrCreatePageId(c.problemUrl, c.problemTitle);
            }

            // Populate URLs from marks
            for (const m of raw.marks || []) {
                getOrCreatePageId(m.url);
            }

            // Generate deduplicated structures
            const dupBookmarks: BackupBookmarkData[] = (raw.bookmarks || []).map((b) => {
                const copy: BackupBookmarkData = {
                    u: b.url ? (urlToPageId.get(b.url) ?? undefined) : undefined
                };
                if (b.meta) {
                    const metaCopy = { ...(b.meta as Record<string, unknown>) };
                    delete metaCopy.favIconUrl;
                    if (Object.keys(metaCopy).length > 0) {
                        copy.meta = metaCopy;
                    }
                }
                return copy;
            });

            const dupCards: BackupCardData[] = (raw.fsrsCards || []).map((c) => {
                const copy: BackupCardData = { ...(c as unknown as BackupCardData) };
                if (c.problemUrl) copy.u = urlToPageId.get(c.problemUrl) ?? undefined;
                delete copy.problemUrl;
                delete copy.problemTitle;
                return copy;
            });

            const dupMarks: BackupMarkData[] = (raw.marks || []).map((m) => {
                const copy: BackupMarkData = { ...m };
                if (m.url) copy.u = urlToPageId.get(m.url) ?? undefined;
                delete copy.url;
                return copy;
            });

            const meaningfulDrafts = getMeaningfulDraftEntries(raw.approachDrafts);
            const exportTimestamp = Date.now();
            const dupDrafts: BackupDraftData[] = [];
            for (const [key, draft] of meaningfulDrafts) {
                const isNewSlot = isNewCardDraftKey(key);
                const baseUrl = extractDraftBaseUrl(key);
                const normalizedKey = baseUrl
                    ? (isNewSlot ? `${baseUrl}${NEW_CARD_DRAFT_SUFFIX}` : baseUrl)
                    : key;
                const normalizedDraft = normalizeDraftEntry(draft, baseUrl || key, exportTimestamp);
                if (!normalizedDraft) continue;

                // Register draft page only after normalization succeeds so skipped drafts leave no orphan page
                const pageId = baseUrl ? (getOrCreatePageId(baseUrl) ?? undefined) : undefined;
                const data: BackupDraftData = {
                    key: normalizedKey,
                    draft: normalizedDraft
                };
                if (pageId !== undefined) {
                    data.u = pageId;
                }
                if (typeof normalizedDraft.updatedAt === 'number') {
                    data.updatedAt = normalizedDraft.updatedAt;
                }
                dupDrafts.push(data);
            }

            // Defensive reachability & dense 0..M-1 re-indexing pass across all emitted entities
            const entityLists: Array<Array<{ u?: number }>> = [dupCards, dupMarks, dupBookmarks, dupDrafts];
            const referencedIds = new Set<number>();
            for (const list of entityLists) {
                for (const item of list) {
                    if (item.u !== undefined) {
                        referencedIds.add(item.u);
                    }
                }
            }

            const activePages: BackupPageData[] = [];
            const oldIdToNewId = new Map<number, number>();
            for (const page of pages) {
                if (referencedIds.has(page.id)) {
                    const newId = activePages.length;
                    oldIdToNewId.set(page.id, newId);
                    activePages.push({ ...page, id: newId });
                }
            }

            for (const list of entityLists) {
                for (const item of list) {
                    if (item.u !== undefined) {
                        item.u = oldIdToNewId.get(item.u);
                    }
                }
            }

            // Generator yielding each serialized line
            function* generateLines(): Generator<string, void, unknown> {
                const header: BackupHeaderRecord = {
                    type: "header",
                    data: {
                        version: 3,
                        timestamp: Date.now(),
                        counts: {
                            pages: activePages.length,
                            cards: dupCards.length,
                            marks: dupMarks.length,
                            bookmarks: dupBookmarks.length,
                            drafts: dupDrafts.length,
                            tagregistry: (raw.tagRegistry?.length ?? 0) > 0 ? 1 : 0
                        }
                    }
                };
                yield JSON.stringify(header);

                for (const p of activePages) {
                    yield JSON.stringify({ type: "page", data: p });
                }
                for (const c of dupCards) {
                    yield JSON.stringify({ type: "card", data: c });
                }
                for (const m of dupMarks) {
                    yield JSON.stringify({ type: "mark", data: m });
                }
                for (const b of dupBookmarks) {
                    yield JSON.stringify({ type: "bookmark", data: b });
                }
                for (const d of dupDrafts) {
                    yield JSON.stringify({ type: "draft", data: d });
                }

                if (raw.fsrsActivity) {
                    yield JSON.stringify({ type: "activity", data: raw.fsrsActivity });
                }

                if (raw.fsrsTopicWeights) {
                    yield JSON.stringify({ type: "weights", data: raw.fsrsTopicWeights });
                }

                // Export general user preferences and statistics
                const settings: SettingsData = {
                    extensionSettings: raw.extensionSettings || {},
                    notificationSettings: raw.notificationSettings || {},
                    theme: raw.theme || 'dark',
                    fsrsGlobalParams: raw.fsrsGlobalParams || {},
                    ratingPromptState: raw.ratingPromptState as { snoozedUntil?: number; status?: string } || {},
                    dailyGoalTarget: raw.dailyGoalTarget || null,
                    longestStreak: raw.longestStreak || 0
                };
                if (raw.weeklySummaryEnabled !== undefined) {
                    settings.weeklySummaryEnabled = raw.weeklySummaryEnabled;
                }
                if (raw.whitelistedWebsites !== undefined) {
                    settings.whitelistedWebsites = raw.whitelistedWebsites;
                }
                if (raw.occlusionSettings !== undefined) {
                    settings.occlusionSettings = normalizeOcclusionSettings(raw.occlusionSettings);
                }
                yield JSON.stringify({ type: "settings", data: settings });

                if (raw.tagRegistry && raw.tagRegistry.length > 0) {
                    yield JSON.stringify({ type: "tagregistry", data: raw.tagRegistry });
                }
            }

            const lineGenerator = generateLines();
            const hasher = new Fnv1aHasher();
            const encoder = new TextEncoder();
            let totalCount = 0;

            const stream = new ReadableStream({
                pull(controller) {
                    try {
                        const { value, done } = lineGenerator.next();
                        if (done) {
                            const checksum = hasher.digest();
                            const footerLine = JSON.stringify({ type: "footer", data: { checksum, count: totalCount } });
                            controller.enqueue(encoder.encode(footerLine + "\n"));
                            controller.close();
                            return;
                        }

                        const lineWithNewline = value + "\n";
                        hasher.update(lineWithNewline);
                        totalCount++;

                        controller.enqueue(encoder.encode(lineWithNewline));
                    } catch (pullErr) {
                        // Comment: Abort stream controller on line generation error
                        const errorMessage = pullErr instanceof Error ? pullErr.message : String(pullErr);
                        Logger.error('Backup', `Error in export stream pull: ${errorMessage}`, { pullErr });
                        controller.error(pullErr);
                    }
                }
            });

            // Native Compression Stream
            const windowWithCompression = window as unknown as { CompressionStream: new (format: string) => TransformStream };
            const compressedStream = stream.pipeThrough(new windowWithCompression.CompressionStream('gzip'));
            const response = new Response(compressedStream, {
                headers: { 'Content-Type': 'application/gzip' }
            });
            const rawBlob = await response.blob();
            const blob = new Blob([rawBlob], { type: 'application/gzip' });
            const blobUrl = URL.createObjectURL(blob);

            const filename = `algo_pro_backup_${new Date().toISOString().split('T')[0]}.json.gz`;

            // Safari does not support chrome.downloads. Fall back to an anchor-click download,
            // which works cross-browser and does not require the 'downloads' permission.
            const isFirefoxAndroid = BROWSER_CONFIG.target === 'firefox' && /Android/i.test(navigator.userAgent || '');
            
            if (BROWSER_CONFIG.supportsDownloads && !isFirefoxAndroid) {
                chrome.downloads.download({
                    url: blobUrl,
                    filename: filename,
                    saveAs: true
                }, () => {
                    if (chrome.runtime.lastError) {
                        Logger.error('Backup', `chrome.downloads error: ${chrome.runtime.lastError.message}`);
                        const a = document.createElement('a');
                        a.href = blobUrl;
                        a.download = filename;
                        document.body.appendChild(a);
                        a.click();
                        document.body.removeChild(a);
                    }
                    setTimeout(() => {
                        try {
                            URL.revokeObjectURL(blobUrl);
                        } catch (e) {
                            Logger.debug('Backup', 'Blob URL revocation exception', { error: e });
                        }
                    }, 5000); // Wait longer before revoking just in case
                });
            } else if (isFirefoxAndroid) {
                // Firefox Android: OS download manager often fails to resolve extension blob URLs.
                // We use a base64 Data URL to bypass origin resolution issues entirely.
                const reader = new FileReader();
                reader.onloadend = () => {
                    const dataUrl = reader.result as string;
                    chrome.downloads.download({
                        url: dataUrl,
                        filename: filename,
                        saveAs: false // saveAs is unsupported on Firefox Android
                    }, () => {
                        if (chrome.runtime.lastError) {
                            Logger.error('Backup', `Firefox Android download error: ${chrome.runtime.lastError.message}`);
                            // Absolute last resort
                            const a = document.createElement('a');
                            a.href = dataUrl;
                            a.download = filename;
                            document.body.appendChild(a);
                            a.click();
                            document.body.removeChild(a);
                        }
                    });
                };
                reader.readAsDataURL(blob);
            } else {
                // Anchor-click fallback for Safari
                const a = document.createElement('a');
                a.href = blobUrl;
                a.download = filename;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                setTimeout(() => {
                    try {
                        URL.revokeObjectURL(blobUrl);
                    } catch (e) {
                        Logger.debug('Backup', 'Blob URL revocation exception', { error: e });
                    }
                }, 1000);
            }
            Logger.info('Backup', `Backup export completed successfully. Download started for ${filename}.`);

        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Backup', `Backup export failed: ${errorMessage}`, { err });
            // Comment: Re-throw export error so calling UI component can show error notification
            throw err;
        } finally {
            // Comment: Always end exportBackup performance timer regardless of success or failure
            Logger.timeEnd('Backup', 'exportBackup');
        }
    }

    /**
     * Imports a backup file. Auto-detects Gzip/Text, performs schema version checks,
     * validates checksum, and hydrates local storage atomically.
     * @param file - Backup file selected by the user.
     * @param onStatus - Status reporting callback for progress updates.
     * @async
     * @fires chrome.storage.local.set
     * @throws Error if file reading or checksum validation fails.
     */
    static async importBackup(file: File, onStatus: (msg: string, isError?: boolean) => void): Promise<void> {
        Logger.time('Backup', 'importBackup');
        Logger.info('Backup', `Starting backup import from file: ${file.name} (${file.size} bytes)`);
        try {
            // 1. Detect format using magic bytes and first-line header inspection
            const headerBuffer = await file.slice(0, 4096).arrayBuffer();
            const bytes = new Uint8Array(headerBuffer);
            const isGzip = (bytes[0] === 0x1f && bytes[1] === 0x8b);
            let isLegacy = false;
            if (!isGzip && (bytes[0] === 0x7b || bytes[0] === 0x5b)) { // '{' or '['
                if (bytes[0] === 0x5b) {
                    isLegacy = true;
                } else {
                    const preview = new TextDecoder('utf-8').decode(bytes);
                    const newlineIdx = preview.indexOf('\n');
                    const firstLine = (newlineIdx !== -1 ? preview.slice(0, newlineIdx) : preview).trim();
                    let isNdjsonHeader = false;
                    try {
                        const parsed = JSON.parse(firstLine) as { type?: unknown };
                        if (parsed && typeof parsed === 'object' && parsed.type === 'header') {
                            isNdjsonHeader = true;
                        }
                    } catch {
                        // Incomplete first line (> 4096 bytes) or truncated mock; check for NDJSON header prefix
                        if (newlineIdx === -1 && /^\{\s*"type"\s*:\s*"header"/.test(firstLine)) {
                            isNdjsonHeader = true;
                        }
                    }
                    isLegacy = !isNdjsonHeader;
                }
            }

            if (isLegacy) {
                onStatus("Parsing legacy backup file...");
                await this.importLegacy(file, onStatus);
                return;
            }

            // 2. Perform fast pre-pass validation to check integrity (only for V2 backups)
            let prePassResult: { isV2: boolean; header?: BackupHeaderRecord; counts?: BackupCounts };
            try {
                prePassResult = await this.validateStream(file, isGzip);
            } catch (err) {
                const errorObj = err instanceof Error ? err : new Error(String(err));
                Logger.error('Backup', `Integrity/Checksum error during pre-pass validation: ${errorObj.message}`, { err: errorObj });
                onStatus(errorObj.message, true);
                return;
            }

            if (!prePassResult.isV2) {
                onStatus("Corrupted file format", true);
                return;
            }

            onStatus("Pre-pass validated! Restoring data...");

            // 3. Reconstruct tables from lines in the second pass
            let stream: ReadableStream = file.stream();
            if (isGzip) {
                const windowWithDecompression = window as unknown as { DecompressionStream: new (format: string) => TransformStream };
                stream = stream.pipeThrough(new windowWithDecompression.DecompressionStream('gzip'));
            }

            const pageMap = new Map<number, BackupPageData>();
            const cards: BackupCardData[] = [];
            const marks: BackupMarkData[] = [];
            const bookmarks: BackupBookmarkData[] = [];
            const drafts: BackupDraftData[] = [];
            let activity: Record<string, number> = {};
            let weights: Record<string, number[]> = {};
            let settings: SettingsData = {};
            let tagRegistry: TagEntry[] = [];

            const linesIterable = readLines(stream);
            for await (const line of linesIterable) {
                if (!line.trim()) continue;
                let parsed: unknown;
                try {
                    parsed = JSON.parse(line);
                } catch (jsonErr) {
                    const jsonErrMsg = jsonErr instanceof Error ? jsonErr.message : String(jsonErr);
                    Logger.error('Backup', `Invalid JSON line format during backup parsing: ${jsonErrMsg}`, { line, jsonErr });
                    throw new Error("Corrupted file: Invalid JSON line format");
                }

                if (!isValidBackupRecord(parsed)) {
                    throw new Error("Corrupted file: Misformed or unknown backup line record type");
                }

                switch (parsed.type) {
                    case "page":
                        if (typeof parsed.data.id === 'number' && Number.isFinite(parsed.data.id)) {
                            pageMap.set(parsed.data.id, parsed.data);
                        }
                        break;
                    case "card":
                        cards.push(parsed.data);
                        break;
                    case "mark":
                        marks.push(parsed.data);
                        break;
                    case "bookmark":
                        bookmarks.push(parsed.data);
                        break;
                    case "draft":
                        drafts.push(parsed.data);
                        break;
                    case "activity":
                        activity = parsed.data;
                        break;
                    case "weights":
                        weights = parsed.data;
                        break;
                    case "settings":
                        settings = parsed.data;
                        break;
                    case "tagregistry":
                        tagRegistry = Array.isArray(parsed.data) ? parsed.data : [];
                        break;
                    case "header":
                    case "footer":
                        break;
                }
            }

            const getPage = (u: unknown): BackupPageData | undefined =>
                typeof u === 'number' && Number.isFinite(u) ? pageMap.get(u) : undefined;

            // Reconstruct URL references (safely stripping any dangling `u` references)
            const reconstructedCards: Card[] = cards.map(c => {
                const page = getPage(c.u);
                const rc: Card = { ...(c as unknown as Card) };
                delete (rc as unknown as BackupCardData).u;
                if (page) {
                    rc.problemUrl = page.url;
                    rc.problemTitle = page.title;
                }
                return rc;
            });
            ensureCardIds(reconstructedCards);

            const reconstructedBookmarks: BackupBookmarkData[] = [];
            for (const b of bookmarks) {
                const page = getPage(b.u);
                if (!page) {
                    if (b.url) {
                        const rb: BackupBookmarkData = { ...b };
                        delete rb.u;
                        reconstructedBookmarks.push(rb);
                    }
                    continue;
                }
                const meta: Record<string, unknown> = b.meta ? { ...(b.meta as Record<string, unknown>) } : {};
                if (page.icon && !meta.favIconUrl) {
                    meta.favIconUrl = page.icon;
                }
                reconstructedBookmarks.push({
                    url: page.url,
                    title: page.title,
                    meta: Object.keys(meta).length > 0 ? meta : undefined
                });
            }

            const reconstructedMarks: BackupMarkData[] = [];
            for (const m of marks) {
                const page = getPage(m.u);
                if (!page && !m.url) {
                    continue;
                }
                const rm: BackupMarkData = { ...m };
                delete rm.u;
                if (page) {
                    rm.url = page.url;
                }
                rm.type = rm.type || 'highlight';
                reconstructedMarks.push(rm);
            }

            const importedDrafts: Record<string, unknown> = {};
            for (const d of drafts) {
                const page = getPage(d.u);
                const rawKey = typeof d.key === 'string' && d.key ? d.key : (page?.url || '');
                if (!rawKey) continue;
                const isNewSlot = isNewCardDraftKey(rawKey);
                const baseUrl = extractDraftBaseUrl(rawKey);
                if (!baseUrl) continue;
                const normalizedKey = isNewSlot ? `${baseUrl}${NEW_CARD_DRAFT_SUFFIX}` : baseUrl;

                const fallbackTs = typeof d.updatedAt === 'number' && Number.isFinite(d.updatedAt) ? d.updatedAt : undefined;
                const normalizedDraft = normalizeDraftEntry(d.draft, baseUrl, fallbackTs);
                if (normalizedDraft && hasMeaningfulDraftContent(normalizedDraft)) {
                    importedDrafts[normalizedKey] = normalizedDraft;
                }
            }

            // Hydrate local storage atomically
            const storageUpdate: StorageData & Record<string, unknown> = {
                fsrsCards: sanitizeCardHistoryLogs(reconstructedCards),
                tagRegistry,
                fsrsActivity: activity,
                fsrsTopicWeights: weights,
                marks: reconstructedMarks as unknown as HighlightMark[],
                bookmarks: reconstructedBookmarks as unknown as BookmarkItem[],
                extensionSettings: settings.extensionSettings || {},
                notificationSettings: settings.notificationSettings || {},
                theme: (settings.theme as 'dark' | 'light') || 'dark',
                fsrsGlobalParams: settings.fsrsGlobalParams || {},
                ratingPromptState: settings.ratingPromptState || {},
                dailyGoalTarget: (settings.dailyGoalTarget as number | null) || null,
                longestStreak: (settings.longestStreak as number) || 0
            };

            if (typeof settings.weeklySummaryEnabled === 'boolean') {
                storageUpdate.weeklySummaryEnabled = settings.weeklySummaryEnabled;
            }

            if (settings.occlusionSettings !== undefined) {
                storageUpdate.occlusionSettings = normalizeOcclusionSettings(settings.occlusionSettings);
            }

            if (settings.whitelistedWebsites && Array.isArray(settings.whitelistedWebsites) && settings.whitelistedWebsites.length > 0) {
                storageUpdate.whitelistedWebsites = settings.whitelistedWebsites as WhitelistedWebsite[];
            } else {
                await chrome.storage.local.remove('whitelistedWebsites');
            }

            const prunedDrafts = await this.pruneApproachDrafts(reconstructedCards, importedDrafts);
            if (prunedDrafts !== undefined) {
                storageUpdate.approachDrafts = prunedDrafts;
            }

            await chrome.storage.local.set(storageUpdate);
            onStatus("Backup restored successfully!");
            Logger.info('Backup', 'Backup restored successfully!');
        } catch (err) {
            const errorObj = err instanceof Error ? err : new Error(String(err));
            Logger.error('Backup', `Backup restoration failed: ${errorObj.message}`, { err: errorObj });
            onStatus("Restoration failed: " + errorObj.message, true);
        } finally {
            // Comment: Always end importBackup performance timer regardless of outcome
            Logger.timeEnd('Backup', 'importBackup');
        }
    }

    /**
     * Reads through the backup file stream without executing database writes,
     * ensuring formatting constraints and the checksum match.
     * @param file - Backup file to validate.
     * @param isGzip - Whether the file has Gzip magic bytes.
     * @returns Validation report containing V2 status, header, and counts.
     * @async
     * @throws Error if stream contains corrupted JSON or checksum mismatch.
     */
    static async validateStream(file: File, isGzip: boolean): Promise<{ isV2: boolean; header?: BackupHeaderRecord; counts?: BackupCounts }> {
        try {
            let stream: ReadableStream = file.stream();
            if (isGzip) {
                const windowWithDecompression = window as unknown as { DecompressionStream: new (format: string) => TransformStream };
                stream = stream.pipeThrough(new windowWithDecompression.DecompressionStream('gzip'));
            }

            const hasher = new Fnv1aHasher();
            let lineCount = 0;
            let header: BackupHeaderRecord | null = null;
            let footer: FooterRecord | null = null;

            const linesIterable = readLines(stream);
            for await (const line of linesIterable) {
                if (!line.trim()) continue;

                let parsed: unknown;
                try {
                    parsed = JSON.parse(line);
                } catch (err) {
                    const errorMessage = err instanceof Error ? err.message : String(err);
                    Logger.error('Backup', `JSON parse error in validateStream line ${lineCount + 1}: ${errorMessage}`, { lineContent: line, lineCount, err });
                    // If it fails on the first line, it's definitely not V2 JSONL
                    if (lineCount === 0) {
                        return { isV2: false };
                    }
                    // Comment: Re-throw validation error to abort corrupted backup validation
                    throw new Error(`Corrupted file: Invalid JSON structure at line ${lineCount + 1}`);
                }

                if (!isValidBackupRecord(parsed)) {
                    if (lineCount === 0) {
                        return { isV2: false };
                    }
                    Logger.error('Backup', `Misformed line record in validateStream line ${lineCount + 1}`, { parsed, lineCount });
                    // Comment: Re-throw validation error for misformed backup record type
                    throw new Error(`Corrupted file: Misformed line record at line ${lineCount + 1}`);
                }

                if (parsed.type === "header") {
                    if (lineCount !== 0) {
                        Logger.error('Backup', 'Misplaced header record in backup file', { lineCount });
                        // Comment: Re-throw error for misplaced header record
                        throw new Error("Corrupted file: Backup header misplaced");
                    }
                    header = parsed;
                    const lineWithNewline = line + "\n";
                    hasher.update(lineWithNewline);
                } else if (parsed.type === "footer") {
                    footer = parsed;
                    break;
                } else {
                    const lineWithNewline = line + "\n";
                    hasher.update(lineWithNewline);
                }
                lineCount++;
            }

            if (!header) {
                return { isV2: false };
            }

            const version = header.data?.version;
            if (typeof version !== 'number' || !Number.isFinite(version) || version < 1) {
                throw new Error("Corrupted file: Missing or invalid backup version");
            }
            if (version > 3) {
                throw new Error("This backup was created by a newer version of AlgoRecall. Please update the extension to restore it.");
            }

            if (!footer) {
                throw new Error("Corrupted file: Missing checksum integrity footer");
            }

            const calculatedChecksum = hasher.digest();
            if (calculatedChecksum !== footer.data.checksum) {
                throw new Error(`Integrity check failed: Checksum mismatch (expected ${footer.data.checksum}, calculated ${calculatedChecksum})`);
            }

            return { isV2: true, header, counts: header.data.counts };
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.error('Backup', `Error during validateStream: ${errorMessage}`, { err });
            // Comment: Re-throw stream validation exception to notify importer caller
            throw err;
        }
    }

    /**
     * Handles legacy JSON formatting structure and migrates it successfully to local storage.
     * @param file - Legacy uncompressed JSON backup file.
     * @param onStatus - Status reporting callback.
     * @returns Promise resolving when legacy data is migrated into storage.
     * @fires chrome.storage.local.set
     */
    static importLegacy(file: File, onStatus: (msg: string, isError?: boolean) => void): Promise<void> {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();

            reader.onerror = () => {
                const errorMsg = reader.error ? reader.error.message : 'File read error';
                Logger.error('Backup', `FileReader error during legacy import: ${errorMsg}`, { error: reader.error });
                onStatus("Failed to read legacy backup file: " + errorMsg, true);
                reject(new Error(errorMsg));
            };

            reader.onload = async (event: ProgressEvent<FileReader>) => {
                try {
                    const text = event.target?.result as string;
                    const imported = JSON.parse(text) as {
                        cards?: Card[];
                        activity?: Record<string, number>;
                        weights?: Record<string, number[]>;
                        marks?: BackupMarkData[];
                        bookmarks?: BackupBookmarkData[];
                        extensionSettings?: Record<string, unknown>;
                        notificationSettings?: Record<string, unknown>;
                        theme?: 'dark' | 'light';
                        whitelistedWebsites?: WhitelistedWebsite[];
                        fsrsGlobalParams?: Record<string, unknown>;
                        ratingPromptState?: Record<string, unknown>;
                        dailyGoalTarget?: number | null;
                        longestStreak?: number;
                        approachDrafts?: Record<string, unknown>;
                        occlusionSettings?: OcclusionBoxSettings;
                    } | Card[];

                    let rawImportedCards: Card[] = [];
                    if (Array.isArray(imported)) {
                        rawImportedCards = imported;
                    } else if (imported.cards && Array.isArray(imported.cards)) {
                        rawImportedCards = imported.cards;
                    }

                    ensureCardIds(rawImportedCards);
                    const sanitizedLegacyCards = sanitizeCardHistoryLogs(rawImportedCards);

                    const storageUpdate: StorageData & Record<string, unknown> = {
                        fsrsCards: sanitizedLegacyCards,
                        fsrsActivity: Array.isArray(imported) ? {} : (imported.activity || {}),
                        fsrsTopicWeights: Array.isArray(imported) ? {} : (imported.weights || {})
                    };

                    if (!Array.isArray(imported)) {
                        if (imported.marks) {
                            storageUpdate.marks = (imported.marks as unknown as HighlightMark[]).map((m) => {
                                m.type = m.type || 'highlight';
                                return m;
                            });
                        }
                        if (imported.bookmarks) storageUpdate.bookmarks = imported.bookmarks as unknown as BookmarkItem[];
                        if (imported.extensionSettings) storageUpdate.extensionSettings = imported.extensionSettings;
                        if (imported.notificationSettings) storageUpdate.notificationSettings = imported.notificationSettings;

                        if (imported.theme) storageUpdate.theme = imported.theme;
                        if (imported.whitelistedWebsites && imported.whitelistedWebsites.length > 0) {
                            storageUpdate.whitelistedWebsites = imported.whitelistedWebsites;
                        }
                        if (imported.fsrsGlobalParams) storageUpdate.fsrsGlobalParams = imported.fsrsGlobalParams;
                        if (imported.ratingPromptState) storageUpdate.ratingPromptState = imported.ratingPromptState;
                        if (imported.dailyGoalTarget !== undefined) storageUpdate.dailyGoalTarget = imported.dailyGoalTarget;
                        if (imported.longestStreak !== undefined) storageUpdate.longestStreak = imported.longestStreak;
                        if (imported.occlusionSettings !== undefined) {
                            storageUpdate.occlusionSettings = normalizeOcclusionSettings(imported.occlusionSettings);
                        }
                    }

                    let importedDrafts: Record<string, unknown> | undefined;
                    if (!Array.isArray(imported) && imported.approachDrafts && typeof imported.approachDrafts === 'object' && !Array.isArray(imported.approachDrafts)) {
                        importedDrafts = {};
                        for (const [k, v] of getMeaningfulDraftEntries(imported.approachDrafts)) {
                            const normalizedDraft = normalizeDraftEntry(v, extractDraftBaseUrl(k) || k);
                            if (normalizedDraft) {
                                importedDrafts[k] = normalizedDraft;
                            }
                        }
                    }

                    const prunedDrafts = await this.pruneApproachDrafts(rawImportedCards, importedDrafts);
                    if (prunedDrafts !== undefined) {
                        storageUpdate.approachDrafts = prunedDrafts;
                    }

                    await chrome.storage.local.set(storageUpdate);
                    onStatus("Legacy backup imported successfully!");
                    resolve();
                } catch (err) {
                    const errorObj = err instanceof Error ? err : new Error(String(err));
                    Logger.error('Backup', `Error reading legacy file: ${errorObj.message}`, { err: errorObj });
                    onStatus("Failed to parse JSON: " + errorObj.message, true);
                    reject(errorObj);
                }
            };
            reader.readAsText(file);
        });
    }

    private static getDraftUpdatedAt(draft: unknown): number | undefined {
        if (typeof draft === 'object' && draft !== null && !Array.isArray(draft)) {
            const ts = (draft as Record<string, unknown>).updatedAt;
            return typeof ts === 'number' && Number.isFinite(ts) ? ts : undefined;
        }
        return undefined;
    }

    private static hasDifferingDraftMetadata(draft: Record<string, unknown>, card: Card): boolean {
        const stringMetadataFields = ['timeComplexity', 'spaceComplexity', 'triggerCue', 'mentalModel', 'plainSummary'] as const;
        for (const field of stringMetadataFields) {
            const draftVal = draft[field];
            if (typeof draftVal === 'string' && draftVal.trim().length > 0) {
                const cardVal = (card as unknown as Record<string, unknown>)[field];
                const cardStr = typeof cardVal === 'string' ? cardVal.trim() : '';
                if (cardStr !== draftVal.trim()) {
                    return true;
                }
            }
        }

        const draftConfusables = draft.confusableCardIds;
        if (Array.isArray(draftConfusables) && draftConfusables.length > 0) {
            const cardConfusables = (card as unknown as Record<string, unknown>).confusableCardIds;
            if (!Array.isArray(cardConfusables) || cardConfusables.length !== draftConfusables.length) {
                return true;
            }
            for (let i = 0; i < draftConfusables.length; i++) {
                if (cardConfusables[i] !== draftConfusables[i]) {
                    return true;
                }
            }
        }

        return false;
    }

    /**
     * Reads existing `approachDrafts` from storage, safely merges any `importedDrafts`
     * (preferring newer `updatedAt`, or local draft on collision/tie), and prunes only
     * empty/invalid entries and drafts that are completely redundant with an imported card
     * for the same URL (matching trimmed `approach` AND no differing non-empty metadata fields).
     * Never prunes `::__new__` (`+ Add Card`) drafts just because Card 1 exists.
     */
    private static async pruneApproachDrafts(
        importedCards: Card[],
        importedDrafts?: Record<string, unknown>
    ): Promise<Record<string, DraftEntry | string> | undefined> {
        try {
            const res = await new Promise<Record<string, unknown>>((resolve) => {
                try {
                    let settled = false;
                    const maybePromise: unknown = chrome.storage.local.get(['approachDrafts'], (result: Record<string, unknown>) => {
                        if (settled) return;
                        settled = true;
                        resolve(result || {});
                    });
                    if (maybePromise && typeof (maybePromise as Promise<unknown>).then === 'function') {
                        (maybePromise as Promise<Record<string, unknown>>).then(
                            (result) => {
                                if (settled) return;
                                settled = true;
                                resolve(result || {});
                            },
                            () => {
                                if (settled) return;
                                settled = true;
                                resolve({});
                            }
                        );
                    }
                } catch {
                    resolve({});
                }
            });

            const rawDrafts = res?.approachDrafts;
            const hasLocal = Boolean(rawDrafts && typeof rawDrafts === 'object' && !Array.isArray(rawDrafts));
            const hasImported = Boolean(importedDrafts && Object.keys(importedDrafts).length > 0);
            if (!hasLocal && !hasImported) {
                return undefined;
            }

            const mergedDrafts: Record<string, unknown> = {};
            if (hasLocal) {
                for (const [key, val] of Object.entries(rawDrafts as Record<string, unknown>)) {
                    if (hasMeaningfulDraftContent(val)) {
                        mergedDrafts[key] = val;
                    }
                }
            }

            if (hasImported && importedDrafts) {
                for (const [key, impVal] of Object.entries(importedDrafts)) {
                    if (!hasMeaningfulDraftContent(impVal)) continue;
                    const localVal = mergedDrafts[key];
                    if (localVal !== undefined && hasMeaningfulDraftContent(localVal)) {
                        const localTs = this.getDraftUpdatedAt(localVal);
                        const impTs = this.getDraftUpdatedAt(impVal);
                        if (typeof impTs === 'number' && typeof localTs === 'number' && impTs > localTs) {
                            mergedDrafts[key] = impVal;
                        }
                    } else {
                        mergedDrafts[key] = impVal;
                    }
                }
            }

            const cardsByUrl = new Map<string, Card[]>();
            for (const card of importedCards) {
                if (!card || !card.problemUrl) continue;
                const normalizedCardUrl = normalizeDraftUrl(card.problemUrl);
                if (!normalizedCardUrl) continue;
                let list = cardsByUrl.get(normalizedCardUrl);
                if (!list) {
                    list = [];
                    cardsByUrl.set(normalizedCardUrl, list);
                }
                list.push(card);
            }

            const prunedDrafts: Record<string, DraftEntry | string> = {};
            for (const [key, val] of Object.entries(mergedDrafts)) {
                if (!hasMeaningfulDraftContent(val)) {
                    continue;
                }

                // Never prune + Add Card (::__new__) drafts just because Card 1 exists
                if (isNewCardDraftKey(key)) {
                    prunedDrafts[key] = val as DraftEntry | string;
                    continue;
                }

                const draftApproach =
                    typeof val === 'string'
                        ? val.trim()
                        : typeof val === 'object' && val !== null && typeof (val as Record<string, unknown>).approach === 'string'
                            ? ((val as Record<string, unknown>).approach as string).trim()
                            : '';

                const normalizedKey = normalizeDraftUrl(key);
                const matchingCards = normalizedKey ? cardsByUrl.get(normalizedKey) : undefined;
                let isRedundant = false;
                if (draftApproach.length > 0 && matchingCards) {
                    const draftObj = typeof val === 'object' && val !== null && !Array.isArray(val)
                        ? (val as Record<string, unknown>)
                        : null;
                    isRedundant = matchingCards.some((card) => {
                        const cardApproach = typeof card.approach === 'string' ? card.approach.trim() : '';
                        if (cardApproach !== draftApproach) return false;
                        if (draftObj && this.hasDifferingDraftMetadata(draftObj, card)) return false;
                        return true;
                    });
                }

                if (isRedundant) {
                    continue;
                }

                prunedDrafts[key] = val as DraftEntry | string;
            }

            return prunedDrafts;
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            Logger.warn('Backup', `Failed to prune approachDrafts during import: ${errorMessage}`, { err });
            return undefined;
        }
    }
}
