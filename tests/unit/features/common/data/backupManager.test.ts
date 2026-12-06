import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { BackupManager, Fnv1aHasher, readLines, isValidBackupRecord } from '../../../../../features/common/data/backupManager';

describe('backupManager', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
    (global as any).mockStorage = {
      fsrsCards: [{ id: '1', problemTitle: 'Mock Card', problemUrl: 'https://test.com', tags: [] }],
      bookmarks: [{ id: '2', url: 'https://test.com', title: 'Mock Bookmark' }],
      theme: 'dark'
    };
    (global as any).chrome = {
      downloads: { download: jest.fn() },
      storage: {
        local: {
          get: jest.fn(async () => (global as any).mockStorage),
          set: jest.fn(async () => {}),
          remove: jest.fn(async () => {})
        }
      }
    };

    (global as any).TransformStream = class {
      readable = new ReadableStream();
      writable = new WritableStream();
    };

    (global as any).URL = { createObjectURL: jest.fn(() => 'blob:mock-url') };
    (global as any).Blob = class MockBlob {
      content: any;
      constructor(content: any) { this.content = content; }
    };
  });

  describe('isValidBackupRecord', () => {
    it('validates correct record structures', () => {
      expect(isValidBackupRecord({ type: 'header', data: {} })).toBe(true);
      expect(isValidBackupRecord({ type: 'card', data: { id: 1 } })).toBe(true);
      expect(isValidBackupRecord({ type: 'draft', data: { key: 'https://test.com', draft: {} } })).toBe(true);
      expect(isValidBackupRecord({ type: 'settings', data: {} })).toBe(true);
      expect(isValidBackupRecord({ type: 'footer', data: {} })).toBe(true);
    });

    it('rejects invalid or corrupted record objects', () => {
      expect(isValidBackupRecord(null)).toBe(false);
      expect(isValidBackupRecord(undefined)).toBe(false);
      expect(isValidBackupRecord('string')).toBe(false);
      expect(isValidBackupRecord({ type: 'invalid_type', data: {} })).toBe(false);
      expect(isValidBackupRecord({ type: 'header', data: null })).toBe(false);
      expect(isValidBackupRecord({ type: 'header' })).toBe(false);

      const throwingObj = {
        get type() {
          throw new Error('Getter error');
        }
      };
      expect(isValidBackupRecord(throwingObj)).toBe(false);
    });
  });

  describe('Fnv1aHasher', () => {
    it('correctly hashes strings and produces hex digest', () => {
      const hasher = new Fnv1aHasher();
      hasher.update('hello world\n');
      expect(hasher.digest()).toBe('5e2d7456');
    });

    it('produces identical hash for chunked vs full string', () => {
      const h1 = new Fnv1aHasher();
      h1.update('abcde');

      const h2 = new Fnv1aHasher();
      h2.update('ab');
      h2.update('cde');

      expect(h1.digest()).toBe(h2.digest());
    });

    it('handles exceptions in update and digest gracefully', () => {
      const hasher = new Fnv1aHasher();
      hasher.update(null as any);

      (hasher as any).hash = { toString: () => { throw new Error('Format error'); } };
      expect(hasher.digest()).toBe('00000000');
    });
  });

  describe('readLines generator', () => {
    it('yields lines from a stream correctly across chunk boundaries', async () => {
      const chunks = [
        new TextEncoder().encode('line1\nli'),
        new TextEncoder().encode('ne2\nline3')
      ];
      let chunkIndex = 0;

      const mockStream = {
        getReader: () => ({
          read: async () => {
            if (chunkIndex < chunks.length) {
              return { done: false, value: chunks[chunkIndex++] };
            }
            return { done: true, value: undefined };
          },
          releaseLock: jest.fn()
        })
      } as any;

      const lines: string[] = [];
      for await (const line of readLines(mockStream)) {
        lines.push(line);
      }
      expect(lines).toEqual(['line1', 'line2', 'line3']);
    });

    it('re-throws error on stream read failure and releases lock', async () => {
      const releaseLockMock = jest.fn();
      const mockStream = {
        getReader: () => ({
          read: async () => {
            throw new Error('Stream error');
          },
          releaseLock: releaseLockMock
        })
      } as any;

      await expect(async () => {
        for await (const _ of readLines(mockStream)) {}
      }).rejects.toThrow('Stream error');

      expect(releaseLockMock).toHaveBeenCalled();
    });
  });

  describe('BackupManager.exportBackup', () => {
    it('fetches storage and triggers browser download for backup without CompressionStream', async () => {
      (global as any).mockStorage = {
        fsrsCards: [{ id: 'c1', problemTitle: 'Two Sum', problemUrl: 'https://leetcode.com/problems/two-sum' }],
        bookmarks: [{ id: 'b1', url: 'https://leetcode.com/problems/two-sum', title: 'Two Sum' }],
        marks: [{ id: 'm1', url: 'https://leetcode.com/problems/two-sum', type: 'highlight' }],
        fsrsActivity: { '2026-08-01': 3 },
        fsrsTopicWeights: { Array: [0.1, 0.2] },
        theme: 'dark',
        whitelistedWebsites: [{ domain: 'leetcode.com', enabled: true }],
        ratingPromptState: { snoozedUntil: 1000 },
        dailyGoalTarget: 10,
        longestStreak: 5
      };

      // Mock CompressionStream transform stream that reads controller enqueue
      (global as any).CompressionStream = jest.fn().mockImplementation(() => {
        return new TransformStream({
          transform(chunk, controller) {
            controller.enqueue(chunk);
          }
        });
      });

      (global as any).Response = class {
        constructor(public stream: any, public opts?: any) {}
        async blob() {
          const reader = this.stream.getReader();
          let done = false;
          while (!done) {
            const res = await reader.read();
            done = res.done;
          }
          return new (global as any).Blob(['mock compressed data']);
        }
      };

      await BackupManager.exportBackup();

      expect((global as any).chrome.storage.local.get).toHaveBeenCalledWith(null);
      expect((global as any).chrome.downloads.download).toHaveBeenCalled();
    });

    it('re-throws export exceptions on failure', async () => {
      (global as any).chrome.storage.local.get = jest.fn(async () => {
        throw new Error('Storage read failure');
      });

      await expect(BackupManager.exportBackup()).rejects.toThrow('Storage read failure');
    });
  });

  describe('BackupManager.validateStream', () => {
    it('validates a correct stream successfully', async () => {
      const headerStr = JSON.stringify({ type: 'header', data: { version: 2, counts: { cards: 1 } } }) + '\n';
      const cardStr = JSON.stringify({ type: 'card', data: { id: '1' } }) + '\n';

      const hasher = new Fnv1aHasher();
      hasher.update(headerStr);
      hasher.update(cardStr);
      const checksum = hasher.digest();
      const footerStr = JSON.stringify({ type: 'footer', data: { checksum, count: 2 } });

      const mockFile = {
        stream: () => ({
          getReader: () => {
            const lines = [headerStr, cardStr, footerStr];
            let idx = 0;
            return {
              read: async () => {
                if (idx < lines.length) return { done: false, value: new TextEncoder().encode(lines[idx++]) };
                return { done: true, value: undefined };
              },
              releaseLock: jest.fn()
            };
          }
        })
      } as any;

      const res = await BackupManager.validateStream(mockFile, false);
      expect(res.isV2).toBe(true);
      expect(res.header).toBeDefined();
    });

    it('returns isV2 false if first line is invalid JSON', async () => {
      const mockFile = {
        stream: () => ({
          getReader: () => {
            const lines = ['NOT_JSON_DATA'];
            let idx = 0;
            return {
              read: async () => {
                if (idx < lines.length) return { done: false, value: new TextEncoder().encode(lines[idx++]) };
                return { done: true, value: undefined };
              },
              releaseLock: jest.fn()
            };
          }
        })
      } as any;

      const res = await BackupManager.validateStream(mockFile, false);
      expect(res.isV2).toBe(false);
    });

    it('throws error when JSON parse fails after line 1', async () => {
      const headerStr = JSON.stringify({ type: 'header', data: { version: 2 } }) + '\n';
      const mockFile = {
        stream: () => ({
          getReader: () => {
            const lines = [headerStr, '{INVALID_JSON'];
            let idx = 0;
            return {
              read: async () => {
                if (idx < lines.length) return { done: false, value: new TextEncoder().encode(lines[idx++]) };
                return { done: true, value: undefined };
              },
              releaseLock: jest.fn()
            };
          }
        })
      } as any;

      await expect(BackupManager.validateStream(mockFile, false)).rejects.toThrow(/Corrupted file: Invalid JSON structure/);
    });

    it('throws error on misformed line record after line 1', async () => {
      const headerStr = JSON.stringify({ type: 'header', data: { version: 2 } }) + '\n';
      const mockFile = {
        stream: () => ({
          getReader: () => {
            const lines = [headerStr, JSON.stringify({ type: 'invalid_type', data: {} })];
            let idx = 0;
            return {
              read: async () => {
                if (idx < lines.length) return { done: false, value: new TextEncoder().encode(lines[idx++]) };
                return { done: true, value: undefined };
              },
              releaseLock: jest.fn()
            };
          }
        })
      } as any;

      await expect(BackupManager.validateStream(mockFile, false)).rejects.toThrow(/Corrupted file: Misformed line record/);
    });

    it('throws error on misplaced header record on non-zero line', async () => {
      const headerStr = JSON.stringify({ type: 'header', data: { version: 2 } }) + '\n';
      const mockFile = {
        stream: () => ({
          getReader: () => {
            const lines = [headerStr, headerStr];
            let idx = 0;
            return {
              read: async () => {
                if (idx < lines.length) return { done: false, value: new TextEncoder().encode(lines[idx++]) };
                return { done: true, value: undefined };
              },
              releaseLock: jest.fn()
            };
          }
        })
      } as any;

      await expect(BackupManager.validateStream(mockFile, false)).rejects.toThrow(/Corrupted file: Backup header misplaced/);
    });

    it('returns isV2 false if line 1 record type is invalid', async () => {
      const mockFile = {
        stream: () => ({
          getReader: () => {
            const lines = [JSON.stringify({ type: 'unknown_type', data: {} })];
            let idx = 0;
            return {
              read: async () => {
                if (idx < lines.length) return { done: false, value: new TextEncoder().encode(lines[idx++]) };
                return { done: true, value: undefined };
              },
              releaseLock: jest.fn()
            };
          }
        })
      } as any;

      const res = await BackupManager.validateStream(mockFile, false);
      expect(res.isV2).toBe(false);
    });

    it('throws error when footer record is missing', async () => {
      const headerStr = JSON.stringify({ type: 'header', data: { version: 2 } }) + '\n';
      const mockFile = {
        stream: () => ({
          getReader: () => {
            const lines = [headerStr];
            let idx = 0;
            return {
              read: async () => {
                if (idx < lines.length) return { done: false, value: new TextEncoder().encode(lines[idx++]) };
                return { done: true, value: undefined };
              },
              releaseLock: jest.fn()
            };
          }
        })
      } as any;

      await expect(BackupManager.validateStream(mockFile, false)).rejects.toThrow(/Missing checksum integrity footer/);
    });

    it('throws error on checksum mismatch', async () => {
      const headerStr = JSON.stringify({ type: 'header', data: { version: 2, counts: { cards: 1 } } }) + '\n';
      const footerStr = JSON.stringify({ type: 'footer', data: { checksum: 'badchecksum' } });

      const mockFile = {
        stream: () => ({
          getReader: () => {
            const lines = [headerStr, footerStr];
            let idx = 0;
            return {
              read: async () => {
                if (idx < lines.length) return { done: false, value: new TextEncoder().encode(lines[idx++]) };
                return { done: true, value: undefined };
              },
              releaseLock: jest.fn()
            };
          }
        })
      } as any;

      await expect(BackupManager.validateStream(mockFile, false)).rejects.toThrow(/Checksum mismatch/);
    });
  });

  describe('BackupManager.importBackup & importLegacy', () => {
    it('handles legacy backup detection on importBackup', async () => {
      const mockFile = {
        name: 'legacy.json',
        size: 50,
        slice: () => ({
          arrayBuffer: async () => new Uint8Array([0x7b, 0x22]).buffer // '{'
        })
      };

      const spyLegacy = jest.spyOn(BackupManager, 'importLegacy').mockResolvedValue();
      const onStatus = jest.fn();

      await BackupManager.importBackup(mockFile as any, onStatus);

      expect(spyLegacy).toHaveBeenCalledWith(mockFile as unknown as File, onStatus);
    });

    it('handles validateStream exception in importBackup', async () => {
      const mockFile = {
        name: 'bad.json',
        size: 50,
        slice: () => ({
          arrayBuffer: async () => new Uint8Array([0x00, 0x00]).buffer
        })
      };

      jest.spyOn(BackupManager, 'validateStream').mockRejectedValue(new Error('Pre-pass failure'));
      const onStatus = jest.fn();

      await BackupManager.importBackup(mockFile as any, onStatus);
      expect(onStatus).toHaveBeenCalledWith('Pre-pass failure', true);
    });

    it('handles pre-pass isV2 false in importBackup', async () => {
      const mockFile = {
        name: 'not_v2.json',
        size: 50,
        slice: () => ({
          arrayBuffer: async () => new Uint8Array([0x00, 0x00]).buffer
        })
      };

      jest.spyOn(BackupManager, 'validateStream').mockResolvedValue({ isV2: false });
      const onStatus = jest.fn();

      await BackupManager.importBackup(mockFile as any, onStatus);
      expect(onStatus).toHaveBeenCalledWith('Corrupted file format', true);
    });

    it('handles invalid line JSON or invalid record in second pass of importBackup', async () => {
      const mockFile = {
        name: 'bad_line.jsonl',
        size: 200,
        slice: () => ({
          arrayBuffer: async () => new Uint8Array([0x00, 0x00]).buffer
        }),
        stream: () => ({
          getReader: () => {
            const lines = ['{INVALID_JSON_LINE\n'];
            let idx = 0;
            return {
              read: async () => {
                if (idx < lines.length) return { done: false, value: new TextEncoder().encode(lines[idx++]) };
                return { done: true, value: undefined };
              },
              releaseLock: jest.fn()
            };
          }
        })
      };

      jest.spyOn(BackupManager, 'validateStream').mockResolvedValue({ isV2: true });
      const onStatus = jest.fn();

      await BackupManager.importBackup(mockFile as any, onStatus);
      expect(onStatus).toHaveBeenCalledWith(expect.stringContaining('Corrupted file: Invalid JSON line format'), true);
    });

    it('restores full V2 backup stream records into local storage and removes whitelistedWebsites if empty', async () => {
      (global as any).DecompressionStream = jest.fn().mockImplementation(() => {
        return new TransformStream({
          transform(chunk, controller) {
            controller.enqueue(chunk);
          }
        });
      });

      const mockFile = {
        name: 'full_backup.jsonl.gz',
        size: 200,
        slice: () => ({
          arrayBuffer: async () => new Uint8Array([0x1f, 0x8b]).buffer // Gzip magic bytes
        }),
        stream: () => {
          const s = {
            pipeThrough: () => s,
            getReader: () => {
              const lines = [
                JSON.stringify({ type: 'page', data: { id: 0, url: 'https://test.com', title: 'Test' } }) + '\n',
                JSON.stringify({ type: 'card', data: { u: 0, stability: 10 } }) + '\n',
                JSON.stringify({ type: 'bookmark', data: { u: 0 } }) + '\n',
                JSON.stringify({ type: 'mark', data: { u: 0 } }) + '\n',
                JSON.stringify({ type: 'activity', data: { '2026-08-01': 5 } }) + '\n',
                JSON.stringify({ type: 'weights', data: { Array: [0.1] } }) + '\n',
                JSON.stringify({ type: 'settings', data: { theme: 'light' } }) + '\n'
              ];
              let idx = 0;
              return {
                read: async () => {
                  if (idx < lines.length) return { done: false, value: new TextEncoder().encode(lines[idx++]) };
                  return { done: true, value: undefined };
                },
                releaseLock: jest.fn()
              };
            }
          };
          return s;
        }
      };

      jest.spyOn(BackupManager, 'validateStream').mockResolvedValue({
        isV2: true,
        counts: { pages: 1, cards: 1, marks: 1, bookmarks: 1 }
      });

      const onStatus = jest.fn();
      await BackupManager.importBackup(mockFile as any, onStatus);

      expect((global as any).chrome.storage.local.set).toHaveBeenCalled();
      expect((global as any).chrome.storage.local.remove).toHaveBeenCalledWith('whitelistedWebsites');
      const setArg = (global as any).chrome.storage.local.set.mock.calls[0][0];
      expect(setArg.fsrsCards[0].problemUrl).toBe('https://test.com');
      expect(setArg.theme).toBe('light');
      expect(onStatus).toHaveBeenCalledWith('Backup restored successfully!');
    });

    it('imports legacy backup format with full object settings', async () => {
      const mockFile = new File([], 'legacy.json', { type: 'application/json' });
      const onStatus = jest.fn();

      const origFileReader = (global as any).FileReader;
      (global as any).FileReader = class {
        onload: any;
        onerror: any;
        readAsText() {
          const self = this;
          setTimeout(() => {
            if (self.onload) {
              self.onload({
                target: {
                  result: JSON.stringify({
                    cards: [{ id: 'card1', problemTitle: 'Two Sum' }],
                    marks: [{ url: 'https://test.com', type: 'highlight' }],
                    bookmarks: [{ url: 'https://test.com' }],
                    extensionSettings: { showMarkerPopup: true },
                    notificationSettings: { enabled: true },
                    theme: 'dark',
                    whitelistedWebsites: [{ domain: 'algo.monster' }],
                    fsrsGlobalParams: { version: 'v1' },
                    ratingPromptState: { snoozed: false },
                    dailyGoalTarget: 5,
                    longestStreak: 12
                  })
                }
              });
            }
          }, 0);
        }
      };

      try {
        await BackupManager.importLegacy(mockFile, onStatus);
        expect((global as any).chrome.storage.local.set).toHaveBeenCalled();
        expect(onStatus).toHaveBeenCalledWith('Legacy backup imported successfully!');
      } finally {
        (global as any).FileReader = origFileReader;
      }
    });

    it('handles legacy file read error gracefully', async () => {
      const mockFile = new File([], 'corrupted.json', { type: 'application/json' });
      const onStatus = jest.fn();

      const origFileReader = (global as any).FileReader;
      (global as any).FileReader = class {
        onload: any;
        onerror: any;
        error = new Error('File read failure');
        readAsText() {
          const self = this;
          setTimeout(() => {
            if (self.onerror) self.onerror();
          }, 0);
        }
      };

      try {
        await expect(BackupManager.importLegacy(mockFile, onStatus)).rejects.toThrow('File read failure');
        expect(onStatus).toHaveBeenCalledWith(expect.stringContaining('Failed to read legacy backup file'), true);
      } finally {
        (global as any).FileReader = origFileReader;
      }
    });

    it('preserves meaningful unsaved drafts and prunes only empty/redundant ones on importBackup', async () => {
      (global as any).mockStorage.approachDrafts = {
        'https://test.com/': { approach: 'Same imported approach' },
        'https://test.com': { approach: 'New unsaved + Add Card draft' },
        'https://other.com': { triggerCue: 'Unsaved trigger cue' },
        'https://tags-only.com': { tags: ['array'] },
        'https://empty.com': '   '
      };

      const mockFile = {
        name: 'backup_with_drafts.jsonl',
        size: 200,
        slice: () => ({
          arrayBuffer: async () => new Uint8Array([0x00, 0x00]).buffer
        }),
        stream: () => ({
          getReader: () => {
            const lines = [
              JSON.stringify({ type: 'page', data: { id: 0, url: 'https://test.com', title: 'Test' } }) + '\n',
              JSON.stringify({ type: 'card', data: { u: 0, approach: '  Same imported approach  ' } }) + '\n'
            ];
            let idx = 0;
            return {
              read: async () => {
                if (idx < lines.length) return { done: false, value: new TextEncoder().encode(lines[idx++]) };
                return { done: true, value: undefined };
              },
              releaseLock: jest.fn()
            };
          }
        })
      };

      jest.spyOn(BackupManager, 'validateStream').mockResolvedValue({ isV2: true });
      const onStatus = jest.fn();

      await BackupManager.importBackup(mockFile as any, onStatus);

      const setArg = (global as any).chrome.storage.local.set.mock.calls[0][0];
      expect(setArg.approachDrafts).toEqual({
        'https://test.com': { approach: 'New unsaved + Add Card draft' },
        'https://other.com': { triggerCue: 'Unsaved trigger cue' }
      });
    });

    it('preserves meaningful unsaved drafts and prunes only empty/redundant ones on importLegacy', async () => {
      (global as any).mockStorage.approachDrafts = {
        'https://legacy.com': { approach: 'Imported legacy approach' },
        'https://legacy.com/': { approach: 'Different unsaved draft' },
        'https://empty.com': { tags: ['dp'], approach: '' }
      };

      const mockFile = new File([], 'legacy_drafts.json', { type: 'application/json' });
      const onStatus = jest.fn();

      const origFileReader = (global as any).FileReader;
      (global as any).FileReader = class {
        onload: any;
        onerror: any;
        readAsText() {
          const self = this;
          setTimeout(() => {
            if (self.onload) {
              self.onload({
                target: {
                  result: JSON.stringify({
                    cards: [
                      {
                        id: 'card1',
                        problemTitle: 'Legacy Problem',
                        problemUrl: 'https://legacy.com/',
                        approach: 'Imported legacy approach'
                      }
                    ]
                  })
                }
              });
            }
          }, 0);
        }
      };

      try {
        await BackupManager.importLegacy(mockFile, onStatus);
        const setArg = (global as any).chrome.storage.local.set.mock.calls[0][0];
        expect(setArg.approachDrafts).toEqual({
          'https://legacy.com/': { approach: 'Different unsaved draft' }
        });
      } finally {
        (global as any).FileReader = origFileReader;
      }
    });

    it('exports V3 backup with version 3, counts.drafts, deduplicated draft URLs, and round-trips via validateStream + importBackup', async () => {
      (global as any).mockStorage = {
        fsrsCards: [
          {
            id: 'c1',
            problemTitle: 'Two Sum',
            problemUrl: 'https://leetcode.com/problems/two-sum',
            approach: 'Hash map'
          }
        ],
        approachDrafts: {
          'https://leetcode.com/problems/two-sum/::__new__': {
            approach: 'Second approach via + Add Card',
            plainSummary: 'Two-pass hash',
            updatedAt: 2000
          },
          'https://leetcode.com/problems/3sum/': {
            approach: 'Sort + two pointers',
            triggerCue: 'Triplet sum zero',
            updatedAt: 1500
          },
          'https://empty.com': { tags: ['array'] }
        },
        theme: 'dark'
      };

      const exportedChunks: Uint8Array[] = [];
      const origReadableStream = (global as any).ReadableStream;
      const origTransformStream = (global as any).TransformStream;
      const origCompressionStream = (global as any).CompressionStream;
      const origResponse = (global as any).Response;
      const { ReadableStream: WebReadableStream, TransformStream: WebTransformStream } = require('stream/web');

      (global as any).ReadableStream = WebReadableStream;
      (global as any).TransformStream = WebTransformStream;
      (global as any).CompressionStream = jest.fn().mockImplementation(() => {
        return new WebTransformStream({
          transform(chunk: Uint8Array, controller: any) {
            exportedChunks.push(chunk);
            controller.enqueue(chunk);
          }
        });
      });

      (global as any).Response = class {
        constructor(public stream: any) {}
        async blob() {
          const reader = this.stream.getReader();
          let done = false;
          while (!done) {
            const res = await reader.read();
            done = res.done;
          }
          return new (global as any).Blob(['mock v3']);
        }
      };

      try {
        await BackupManager.exportBackup();
      } finally {
        (global as any).ReadableStream = origReadableStream;
        (global as any).TransformStream = origTransformStream;
        (global as any).CompressionStream = origCompressionStream;
        (global as any).Response = origResponse;
      }

      const exportedText = new TextDecoder().decode(
        Buffer.concat(exportedChunks.map((c) => Buffer.from(c)))
      );
      const records = exportedText
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));

      const header = records.find((r) => r.type === 'header');
      expect(header.data.version).toBe(3);
      expect(header.data.counts.drafts).toBe(2);

      const pageRecords = records.filter((r) => r.type === 'page');
      // two-sum is deduplicated across card and ::__new__ draft
      expect(pageRecords.filter((p) => p.data.url === 'https://leetcode.com/problems/two-sum')).toHaveLength(1);
      expect(pageRecords.filter((p) => p.data.url === 'https://leetcode.com/problems/3sum')).toHaveLength(1);

      const draftRecords = records.filter((r) => r.type === 'draft');
      expect(draftRecords).toHaveLength(2);
      expect(draftRecords.find((d) => d.data.key === 'https://leetcode.com/problems/two-sum::__new__')).toBeDefined();
      expect(draftRecords.find((d) => d.data.key === 'https://leetcode.com/problems/3sum')).toBeDefined();
      expect(draftRecords.find((d) => d.data.key === 'https://empty.com')).toBeUndefined();

      // Round-trip into a clean local storage
      (global as any).mockStorage = {};
      const makeStream = () => ({
        getReader: () => {
          const lines = exportedText.trim().split('\n').map((l) => l + '\n');
          let idx = 0;
          return {
            read: async () => {
              if (idx < lines.length) return { done: false, value: new TextEncoder().encode(lines[idx++]) };
              return { done: true, value: undefined };
            },
            releaseLock: jest.fn()
          };
        }
      });

      const mockFile = {
        name: 'v3_roundtrip.jsonl',
        size: exportedText.length,
        slice: () => ({ arrayBuffer: async () => new Uint8Array([0x00, 0x00]).buffer }),
        stream: makeStream
      };

      const validation = await BackupManager.validateStream(mockFile as any, false);
      expect(validation.isV2).toBe(true);
      expect(validation.header?.data.version).toBe(3);
      expect(validation.counts?.drafts).toBe(2);

      const onStatus = jest.fn();
      await BackupManager.importBackup(mockFile as any, onStatus);
      expect(onStatus).toHaveBeenCalledWith('Backup restored successfully!');

      const setArg = (global as any).chrome.storage.local.set.mock.calls[0][0];
      expect(setArg.approachDrafts).toEqual({
        'https://leetcode.com/problems/two-sum::__new__': {
          approach: 'Second approach via + Add Card',
          plainSummary: 'Two-pass hash',
          tags: ['Two-sum'],
          updatedAt: 2000
        },
        'https://leetcode.com/problems/3sum': {
          approach: 'Sort + two pointers',
          triggerCue: 'Triplet sum zero',
          tags: ['3sum'],
          updatedAt: 1500
        }
      });
    });

    it('rejects backup streams with version > 3 in validateStream', async () => {
      const headerStr = JSON.stringify({ type: 'header', data: { version: 4, counts: { cards: 0 } } }) + '\n';
      const hasher = new Fnv1aHasher();
      hasher.update(headerStr);
      const footerStr = JSON.stringify({ type: 'footer', data: { checksum: hasher.digest(), count: 1 } });

      const mockFile = {
        stream: () => ({
          getReader: () => {
            const lines = [headerStr, footerStr];
            let idx = 0;
            return {
              read: async () => {
                if (idx < lines.length) return { done: false, value: new TextEncoder().encode(lines[idx++]) };
                return { done: true, value: undefined };
              },
              releaseLock: jest.fn()
            };
          }
        })
      } as any;

      await expect(BackupManager.validateStream(mockFile, false)).rejects.toThrow(
        /newer version of AlgoRecall/i
      );
    });

    it('merges imported V3 drafts by updatedAt, preserves ::__new__ even when Card 1 exists, and preserves drafts with differing metadata', async () => {
      (global as any).mockStorage.approachDrafts = {
        // Local is newer -> local wins
        'https://local-newer.com': { approach: 'Local newer', updatedAt: 5000 },
        // Local is older -> imported wins
        'https://imported-newer.com': { approach: 'Local older', updatedAt: 1000 },
        // Same approach as imported card, but differing metadata -> preserved!
        'https://meta-diff.com': {
          approach: 'Same approach',
          timeComplexity: 'O(N log N)',
          confusableCardIds: ['c_other'],
          updatedAt: 3000
        },
        // ::__new__ draft with same approach as Card 1 -> NEVER pruned!
        'https://card1.com::__new__': {
          approach: 'Card 1 approach',
          updatedAt: 4000
        }
      };

      const lines = [
        JSON.stringify({ type: 'header', data: { version: 3, timestamp: 1, counts: { pages: 2, cards: 2, drafts: 2 } } }) + '\n',
        JSON.stringify({ type: 'page', data: { id: 0, url: 'https://meta-diff.com', title: 'Meta Diff', icon: '' } }) + '\n',
        JSON.stringify({ type: 'page', data: { id: 1, url: 'https://card1.com', title: 'Card 1', icon: '' } }) + '\n',
        JSON.stringify({
          type: 'card',
          data: { id: 'c_meta', u: 0, approach: 'Same approach', timeComplexity: 'O(N)', confusableCardIds: [] }
        }) + '\n',
        JSON.stringify({
          type: 'card',
          data: { id: 'c_1', u: 1, approach: 'Card 1 approach' }
        }) + '\n',
        JSON.stringify({
          type: 'draft',
          data: { key: 'https://local-newer.com', draft: { approach: 'Imported older', updatedAt: 2000 }, updatedAt: 2000 }
        }) + '\n',
        JSON.stringify({
          type: 'draft',
          data: { key: 'https://imported-newer.com', draft: { approach: 'Imported newer', updatedAt: 9000 }, updatedAt: 9000 }
        }) + '\n'
      ];

      const mockFile = {
        name: 'v3_merge.jsonl',
        size: 500,
        slice: () => ({ arrayBuffer: async () => new Uint8Array([0x00, 0x00]).buffer }),
        stream: () => ({
          getReader: () => {
            let idx = 0;
            return {
              read: async () => {
                if (idx < lines.length) return { done: false, value: new TextEncoder().encode(lines[idx++]) };
                return { done: true, value: undefined };
              },
              releaseLock: jest.fn()
            };
          }
        })
      };

      jest.spyOn(BackupManager, 'validateStream').mockResolvedValue({ isV2: true });
      const onStatus = jest.fn();

      await BackupManager.importBackup(mockFile as any, onStatus);

      const setArg = (global as any).chrome.storage.local.set.mock.calls[0][0];
      expect(setArg.approachDrafts).toEqual({
        'https://local-newer.com': { approach: 'Local newer', updatedAt: 5000 },
        'https://imported-newer.com': { approach: 'Imported newer', tags: ['AlgoRecall'], updatedAt: 9000 },
        'https://meta-diff.com': {
          approach: 'Same approach',
          timeComplexity: 'O(N log N)',
          confusableCardIds: ['c_other'],
          updatedAt: 3000
        },
        'https://card1.com::__new__': {
          approach: 'Card 1 approach',
          updatedAt: 4000
        }
      });
    });

    it('imports and merges approachDrafts from legacy JSON backups', async () => {
      (global as any).mockStorage.approachDrafts = {
        'https://existing-local.com': { approach: 'Local draft', updatedAt: 1000 }
      };

      const mockFile = new File([], 'legacy_with_drafts.json', { type: 'application/json' });
      const onStatus = jest.fn();

      const origFileReader = (global as any).FileReader;
      (global as any).FileReader = class {
        onload: any;
        onerror: any;
        readAsText() {
          const self = this;
          setTimeout(() => {
            if (self.onload) {
              self.onload({
                target: {
                  result: JSON.stringify({
                    cards: [],
                    approachDrafts: {
                      'https://from-legacy.com': { approach: 'Legacy draft', updatedAt: 2000 },
                      'https://empty-legacy.com': { tags: ['dp'] }
                    }
                  })
                }
              });
            }
          }, 0);
        }
      };

      try {
        await BackupManager.importLegacy(mockFile, onStatus);
        const setArg = (global as any).chrome.storage.local.set.mock.calls[0][0];
        expect(setArg.approachDrafts).toEqual({
          'https://existing-local.com': { approach: 'Local draft', updatedAt: 1000 },
          'https://from-legacy.com': { approach: 'Legacy draft', tags: ['AlgoRecall'], updatedAt: 2000 }
        });
      } finally {
        (global as any).FileReader = origFileReader;
      }
    });

    it('normalizes string drafts, populates missing/malformed tags on export, and round-trips tags and updatedAt cleanly', async () => {
      (global as any).mockStorage = {
        approachDrafts: {
          'https://leetcode.com/problems/sliding_window': 'Legacy string draft',
          'https://algo.monster/problems/dynamic_programming': {
            approach: 'Bottom-up DP table',
            mentalModel: 'State transition',
            timeComplexity: 'O(N)',
            spaceComplexity: 'O(N)',
            triggerCue: 'Optimal substructure',
            tags: [] as string[]
          },
          'https://leetcode.com/problems/two-sum::__new__': {
            approach: 'Sort + two pointers',
            tags: 'Array, Two Pointers, array' as any,
            updatedAt: 5555
          },
          'https://leetcode.com/problems/valid_parentheses': {
            approach: 'Use stack',
            tags: 123 as any,
            updatedAt: 7777
          }
        }
      };

      const exportedChunks: Uint8Array[] = [];
      const origReadableStream = (global as any).ReadableStream;
      const origTransformStream = (global as any).TransformStream;
      const origCompressionStream = (global as any).CompressionStream;
      const origResponse = (global as any).Response;
      const { ReadableStream: WebReadableStream, TransformStream: WebTransformStream } = require('stream/web');

      (global as any).ReadableStream = WebReadableStream;
      (global as any).TransformStream = WebTransformStream;
      (global as any).CompressionStream = jest.fn().mockImplementation(() => {
        return new WebTransformStream({
          transform(chunk: Uint8Array, controller: any) {
            exportedChunks.push(chunk);
            controller.enqueue(chunk);
          }
        });
      });
      (global as any).Response = class {
        constructor(public stream: any) {}
        async blob() {
          const reader = this.stream.getReader();
          let done = false;
          while (!done) {
            const res = await reader.read();
            done = res.done;
          }
          return new (global as any).Blob(['mock v3 tags']);
        }
      };

      try {
        await BackupManager.exportBackup();
      } finally {
        (global as any).ReadableStream = origReadableStream;
        (global as any).TransformStream = origTransformStream;
        (global as any).CompressionStream = origCompressionStream;
        (global as any).Response = origResponse;
      }

      const exportedText = new TextDecoder().decode(
        Buffer.concat(exportedChunks.map((c) => Buffer.from(c)))
      );
      const records = exportedText
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));

      const draftRecords = records.filter((r) => r.type === 'draft');
      expect(draftRecords).toHaveLength(4);

      const stringDraftRec = draftRecords.find((d) => d.data.key === 'https://leetcode.com/problems/sliding_window');
      expect(stringDraftRec.data.draft).toEqual({
        approach: 'Legacy string draft',
        tags: ['Sliding Window'],
        updatedAt: expect.any(Number)
      });
      expect(stringDraftRec.data.updatedAt).toBe(stringDraftRec.data.draft.updatedAt);

      const dpRec = draftRecords.find((d) => d.data.key === 'https://algo.monster/problems/dynamic_programming');
      expect(dpRec.data.draft).toEqual({
        approach: 'Bottom-up DP table',
        mentalModel: 'State transition',
        timeComplexity: 'O(N)',
        spaceComplexity: 'O(N)',
        triggerCue: 'Optimal substructure',
        tags: ['Dynamic Programming'],
        updatedAt: expect.any(Number)
      });

      const twoSumRec = draftRecords.find((d) => d.data.key === 'https://leetcode.com/problems/two-sum::__new__');
      expect(twoSumRec.data.draft).toEqual({
        approach: 'Sort + two pointers',
        tags: ['Array', 'Two Pointers'],
        updatedAt: 5555
      });
      expect(twoSumRec.data.updatedAt).toBe(5555);

      const parenRec = draftRecords.find((d) => d.data.key === 'https://leetcode.com/problems/valid_parentheses');
      expect(parenRec.data.draft).toEqual({
        approach: 'Use stack',
        tags: ['Valid Parentheses'],
        updatedAt: 7777
      });

      // Round-trip via importBackup into clean storage
      (global as any).mockStorage = {};
      const mockFile = {
        name: 'v3_tags_roundtrip.jsonl',
        size: exportedText.length,
        slice: () => ({ arrayBuffer: async () => new Uint8Array([0x00, 0x00]).buffer }),
        stream: () => ({
          getReader: () => {
            const lines = exportedText.trim().split('\n').map((l) => l + '\n');
            let idx = 0;
            return {
              read: async () => {
                if (idx < lines.length) return { done: false, value: new TextEncoder().encode(lines[idx++]) };
                return { done: true, value: undefined };
              },
              releaseLock: jest.fn()
            };
          }
        })
      };

      const onStatus = jest.fn();
      await BackupManager.importBackup(mockFile as any, onStatus);
      expect(onStatus).toHaveBeenCalledWith('Backup restored successfully!');

      const setArg = (global as any).chrome.storage.local.set.mock.calls[0][0];
      expect(setArg.approachDrafts).toEqual({
        'https://leetcode.com/problems/sliding_window': stringDraftRec.data.draft,
        'https://algo.monster/problems/dynamic_programming': dpRec.data.draft,
        'https://leetcode.com/problems/two-sum::__new__': twoSumRec.data.draft,
        'https://leetcode.com/problems/valid_parentheses': parenRec.data.draft
      });
    });

    it('normalizes string drafts and malformed tags on importBackup and importLegacy', async () => {
      const lines = [
        JSON.stringify({ type: 'header', data: { version: 3, timestamp: 1, counts: { pages: 1, cards: 0, drafts: 2 } } }) + '\n',
        JSON.stringify({ type: 'page', data: { id: 0, url: 'https://leetcode.com/problems/coin_change', title: 'Coin Change', icon: '' } }) + '\n',
        JSON.stringify({
          type: 'draft',
          data: { key: 'https://leetcode.com/problems/coin_change', u: 0, draft: 'DP coin change', updatedAt: 4242 }
        }) + '\n',
        JSON.stringify({
          type: 'draft',
          data: { key: 'https://leetcode.com/problems/lru_cache', draft: { approach: 'HashMap + DLL', tags: ['  ', null], updatedAt: 5151 }, updatedAt: 5151 }
        }) + '\n'
      ];

      const mockV3File = {
        name: 'v3_string_draft.jsonl',
        size: 300,
        slice: () => ({ arrayBuffer: async () => new Uint8Array([0x00, 0x00]).buffer }),
        stream: () => ({
          getReader: () => {
            let idx = 0;
            return {
              read: async () => {
                if (idx < lines.length) return { done: false, value: new TextEncoder().encode(lines[idx++]) };
                return { done: true, value: undefined };
              },
              releaseLock: jest.fn()
            };
          }
        })
      };

      jest.spyOn(BackupManager, 'validateStream').mockResolvedValue({ isV2: true });
      const onStatus = jest.fn();
      await BackupManager.importBackup(mockV3File as any, onStatus);

      const v3SetArg = (global as any).chrome.storage.local.set.mock.calls[0][0];
      expect(v3SetArg.approachDrafts).toEqual({
        'https://leetcode.com/problems/coin_change': {
          approach: 'DP coin change',
          tags: ['Coin Change'],
          updatedAt: 4242
        },
        'https://leetcode.com/problems/lru_cache': {
          approach: 'HashMap + DLL',
          tags: ['Lru Cache'],
          updatedAt: 5151
        }
      });

      // Now test importLegacy with string draft and comma-separated tags
      (global as any).mockStorage = {};
      (global as any).chrome.storage.local.set.mockClear();
      const legacyFile = new File([], 'legacy_string_drafts.json', { type: 'application/json' });
      const origFileReader = (global as any).FileReader;
      (global as any).FileReader = class {
        onload: any;
        readAsText() {
          setTimeout(() => {
            if (this.onload) {
              this.onload({
                target: {
                  result: JSON.stringify({
                    cards: [],
                    approachDrafts: {
                      'https://leetcode.com/problems/merge_intervals': 'Sort by start',
                      'https://leetcode.com/problems/two-sum': { approach: 'Hash map', tags: 'Array, Hash Table', updatedAt: 3333 }
                    }
                  })
                }
              });
            }
          }, 0);
        }
      };

      try {
        await BackupManager.importLegacy(legacyFile, onStatus);
        const legacySetArg = (global as any).chrome.storage.local.set.mock.calls[0][0];
        expect(legacySetArg.approachDrafts).toEqual({
          'https://leetcode.com/problems/merge_intervals': {
            approach: 'Sort by start',
            tags: ['Merge Intervals']
          },
          'https://leetcode.com/problems/two-sum': {
            approach: 'Hash map',
            tags: ['Array', 'Hash Table'],
            updatedAt: 3333
          }
        });
      } finally {
        (global as any).FileReader = origFileReader;
      }
    });
  });

  describe('page record compaction, draft filtering, dangling u, and round-trip integrity', () => {
    const captureExportedNdjson = async (): Promise<string> => {
      const { ReadableStream: WebReadableStream, TransformStream: WebTransformStream } = require('node:stream/web');
      const origReadableStream = (global as any).ReadableStream;
      const origTransformStream = (global as any).TransformStream;
      const origCompressionStream = (global as any).CompressionStream;
      const origResponse = (global as any).Response;

      const exportedChunks: Uint8Array[] = [];
      (global as any).ReadableStream = WebReadableStream;
      (global as any).TransformStream = WebTransformStream;
      (global as any).CompressionStream = jest.fn().mockImplementation(() => {
        return new WebTransformStream({
          transform(chunk: Uint8Array, controller: any) {
            exportedChunks.push(chunk);
            controller.enqueue(chunk);
          }
        });
      });
      (global as any).Response = class {
        constructor(public stream: any) {}
        async blob() {
          const reader = this.stream.getReader();
          let done = false;
          while (!done) {
            const res = await reader.read();
            done = res.done;
          }
          return new (global as any).Blob(['mock ndjson']);
        }
      };

      try {
        await BackupManager.exportBackup();
      } finally {
        (global as any).ReadableStream = origReadableStream;
        (global as any).TransformStream = origTransformStream;
        (global as any).CompressionStream = origCompressionStream;
        (global as any).Response = origResponse;
      }

      return new TextDecoder().decode(
        Buffer.concat(exportedChunks.map((c) => Buffer.from(c)))
      );
    };

    const makeStreamFile = (ndjsonText: string, name = 'backup.jsonl') => {
      const bytes = new TextEncoder().encode(ndjsonText);
      const makeStream = () => ({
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
      });

      return {
        name,
        size: bytes.byteLength,
        slice: () => ({ arrayBuffer: async () => new Uint8Array([0x00, 0x00]).buffer }),
        stream: makeStream
      };
    };

    it('emits zero unreferenced page records, dense 0..N-1 ids, remapped u pointers, and excludes pages for skipped drafts', async () => {
      const cardUtils = require('../../../../../features/common/utils/cardUtils') as {
        normalizeDraftEntry: (draft: unknown, url?: string | null, fallbackUpdatedAt?: number) => unknown;
      };
      const origNormalizeDraftEntry = cardUtils.normalizeDraftEntry;
      const normalizeSpy = jest.spyOn(cardUtils, 'normalizeDraftEntry').mockImplementation(
        (draft: unknown, url?: string | null, fallbackUpdatedAt?: number) => {
          if (url === 'https://leetcode.com/problems/skipped-draft') {
            return null;
          }
          return origNormalizeDraftEntry(draft, url, fallbackUpdatedAt);
        }
      );

      (global as any).mockStorage = {
        fsrsCards: [
          { id: 'c1', problemTitle: 'Two Sum', problemUrl: 'https://leetcode.com/problems/two-sum', tags: [] }
        ],
        bookmarks: [
          { url: 'https://leetcode.com/problems/two-sum', title: 'Two Sum', meta: { favIconUrl: 'https://leetcode.com/favicon.ico' } },
          { url: 'https://leetcode.com/problems/mark-only', title: 'Mark Only' }
        ],
        marks: [
          { id: 'm1', url: 'https://leetcode.com/problems/mark-only', text: 'key idea', color: '#f1c40f' }
        ],
        approachDrafts: {
          'https://leetcode.com/problems/skipped-draft': { approach: 'Will be skipped by normalizeDraftEntry' },
          'https://leetcode.com/problems/kept-draft': { approach: 'Kept draft approach' }
        }
      };

      try {
        const ndjson = await captureExportedNdjson();
        const lines = ndjson.trim().split('\n').map((l) => JSON.parse(l));

        const header = lines.find((r) => r.type === 'header');
        const footer = lines.find((r) => r.type === 'footer');
        const pages = lines.filter((r) => r.type === 'page');
        const cards = lines.filter((r) => r.type === 'card');
        const marks = lines.filter((r) => r.type === 'mark');
        const bookmarks = lines.filter((r) => r.type === 'bookmark');
        const drafts = lines.filter((r) => r.type === 'draft');

        expect(pages.map((p) => p.data.url)).not.toContain('https://leetcode.com/problems/skipped-draft');
        expect(pages.map((p) => p.data.id)).toEqual(pages.map((_, idx) => idx));
        expect(header.data.counts.pages).toBe(pages.length);
        expect(footer.data.count).toBe(lines.length - 1);

        const referencedIds = new Set<number>();
        for (const rec of [...cards, ...marks, ...bookmarks, ...drafts]) {
          if (rec.data.u !== undefined) referencedIds.add(rec.data.u);
        }
        for (const p of pages) {
          expect(referencedIds.has(p.data.id)).toBe(true);
        }

        const validation = await BackupManager.validateStream(makeStreamFile(ndjson) as any, false);
        expect(validation.isV2).toBe(true);
      } finally {
        normalizeSpy.mockRestore();
      }
    });

    it('preserves checksum validity and zero orphaned pages across export -> import -> export round-trip', async () => {
      (global as any).mockStorage = {
        fsrsCards: [
          { id: 'c1', problemTitle: 'Valid Parentheses', problemUrl: 'https://leetcode.com/problems/valid-parentheses', tags: ['Stack'] }
        ],
        bookmarks: [
          { url: 'https://leetcode.com/problems/valid-parentheses', title: 'Valid Parentheses' }
        ],
        marks: [
          { id: 'm1', url: 'https://leetcode.com/problems/valid-parentheses', text: 'Use stack', color: '#3498db' }
        ],
        approachDrafts: {
          'https://leetcode.com/problems/coin-change': { approach: 'Bottom-up DP', updatedAt: 12345 }
        }
      };

      const firstExport = await captureExportedNdjson();
      const firstValidation = await BackupManager.validateStream(makeStreamFile(firstExport, 'first.jsonl') as any, false);
      expect(firstValidation.isV2).toBe(true);

      const onStatus = jest.fn();
      await BackupManager.importBackup(makeStreamFile(firstExport, 'first.jsonl') as any, onStatus);
      expect(onStatus).toHaveBeenCalledWith('Backup restored successfully!');

      const restoredStorage = (global as any).chrome.storage.local.set.mock.calls[0][0];
      (global as any).mockStorage = restoredStorage;

      const secondExport = await captureExportedNdjson();
      const secondValidation = await BackupManager.validateStream(makeStreamFile(secondExport, 'second.jsonl') as any, false);
      expect(secondValidation.isV2).toBe(true);

      const secondLines = secondExport.trim().split('\n').map((l) => JSON.parse(l));
      const secondHeader = secondLines.find((r) => r.type === 'header');
      const secondFooter = secondLines.find((r) => r.type === 'footer');
      const secondPages = secondLines.filter((r) => r.type === 'page');
      const referencedIds = new Set<number>(
        secondLines
          .filter((r) => ['card', 'mark', 'bookmark', 'draft'].includes(r.type) && r.data.u !== undefined)
          .map((r) => r.data.u)
      );

      expect(secondPages.map((p) => p.data.id)).toEqual(secondPages.map((_, idx) => idx));
      expect(secondHeader.data.counts.pages).toBe(secondPages.length);
      expect(secondFooter.data.count).toBe(secondLines.length - 1);
      for (const p of secondPages) {
        expect(referencedIds.has(p.data.id)).toBe(true);
      }
    });

    it('handles sparse page ids and dangling u references safely during importBackup', async () => {
      const nonFooterLines = [
        JSON.stringify({ type: 'header', data: { version: 3, timestamp: 1, counts: { pages: 1, cards: 2, marks: 2, bookmarks: 2 } } }),
        JSON.stringify({ type: 'page', data: { id: 5, url: 'https://leetcode.com/problems/sparse', title: 'Sparse Page', icon: '' } }),
        JSON.stringify({ type: 'card', data: { id: 'c-valid', u: 5, tags: [] } }),
        JSON.stringify({ type: 'card', data: { id: 'c-dangling', u: 99, problemUrl: 'https://leetcode.com/problems/fallback', problemTitle: 'Fallback', tags: [] } }),
        JSON.stringify({ type: 'bookmark', data: { u: 5 } }),
        JSON.stringify({ type: 'bookmark', data: { u: 99 } }),
        JSON.stringify({ type: 'mark', data: { id: 'm-valid', u: 5, text: 'ok', color: '#f1c40f' } }),
        JSON.stringify({ type: 'mark', data: { id: 'm-dangling', u: 99, text: 'orphan', color: '#f1c40f' } })
      ];

      const hasher = new Fnv1aHasher();
      for (const line of nonFooterLines) {
        hasher.update(line + '\n');
      }
      const footer = JSON.stringify({ type: 'footer', data: { checksum: hasher.digest(), count: nonFooterLines.length } });
      const ndjson = [...nonFooterLines, footer].join('\n') + '\n';

      const onStatus = jest.fn();
      await BackupManager.importBackup(makeStreamFile(ndjson, 'sparse.jsonl') as any, onStatus);
      expect(onStatus).toHaveBeenCalledWith('Backup restored successfully!');

      const setArg = (global as any).chrome.storage.local.set.mock.calls[0][0];
      expect(setArg.fsrsCards).toHaveLength(2);
      expect(setArg.fsrsCards[0].problemUrl).toBe('https://leetcode.com/problems/sparse');
      expect(setArg.fsrsCards[0].u).toBeUndefined();
      expect(setArg.fsrsCards[1].problemUrl).toBe('https://leetcode.com/problems/fallback');
      expect(setArg.fsrsCards[1].u).toBeUndefined();

      expect(setArg.bookmarks).toHaveLength(1);
      expect(setArg.bookmarks[0].url).toBe('https://leetcode.com/problems/sparse');

      expect(setArg.marks).toHaveLength(1);
      expect(setArg.marks[0].id).toBe('m-valid');
      expect(setArg.marks[0].url).toBe('https://leetcode.com/problems/sparse');
      expect(setArg.marks[0].u).toBeUndefined();
    });

    it('routes uncompressed V2 NDJSON starting with { to NDJSON import instead of importLegacy', async () => {
      const nonFooterLines = [
        JSON.stringify({ type: 'header', data: { version: 2, timestamp: 1, counts: { pages: 1, cards: 1 } } }),
        JSON.stringify({ type: 'page', data: { id: 1, url: 'https://algo.monster/problems/v2', title: 'V2 Problem', icon: '' } }),
        JSON.stringify({ type: 'card', data: { id: 'c-v2', u: 1, tags: [] } })
      ];
      const hasher = new Fnv1aHasher();
      for (const line of nonFooterLines) {
        hasher.update(line + '\n');
      }
      const footer = JSON.stringify({ type: 'footer', data: { checksum: hasher.digest(), count: nonFooterLines.length } });
      const ndjson = [...nonFooterLines, footer].join('\n') + '\n';

      const spyLegacy = jest.spyOn(BackupManager, 'importLegacy');
      const onStatus = jest.fn();
      await BackupManager.importBackup(makeStreamFile(ndjson, 'v2-uncompressed.jsonl') as any, onStatus);

      expect(spyLegacy).not.toHaveBeenCalled();
      expect(onStatus).toHaveBeenCalledWith('Backup restored successfully!');
      const setArg = (global as any).chrome.storage.local.set.mock.calls[0][0];
      expect(setArg.fsrsCards).toHaveLength(1);
      expect(setArg.fsrsCards[0].id).toBe('c-v2');
    });

    it('validateStream rejects missing, non-numeric, non-finite, < 1, and > 3 header versions', async () => {
      const badVersions: unknown[] = [undefined, '2', 'bad', NaN, 0, -1, 4, 99];
      for (const version of badVersions) {
        const headerLine = JSON.stringify({ type: 'header', data: version === undefined ? { timestamp: 1 } : { version, timestamp: 1 } });
        const hasher = new Fnv1aHasher();
        hasher.update(headerLine + '\n');
        const footerLine = JSON.stringify({ type: 'footer', data: { checksum: hasher.digest(), count: 1 } });
        const ndjson = `${headerLine}\n${footerLine}\n`;

        await expect(
          BackupManager.validateStream(makeStreamFile(ndjson, 'bad-version.jsonl') as any, false)
        ).rejects.toThrow();
      }
    });
  });
});
