import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import {
  getLastReviewDate,
  generateCardId,
  cleanUrl,
  normalizeDraftUrl,
  getDraftKey,
  isNewCardDraftKey,
  extractDraftBaseUrl,
  getAutoTagsForUrl,
  normalizeDraftTags,
  normalizeDraftEntry,
  getCardsForUrl,
  ensureCardIds,
  hasMeaningfulDraftContent,
  getMeaningfulDraftEntries,
  updateApproachDrafts
} from '../../../../../features/common/utils/cardUtils';
import { Card } from '../../../../../types/domain';

describe('cardUtils', () => {
  let originalNow: () => number;

  beforeEach(() => {
    originalNow = Date.now;
  });

  afterEach(() => {
    Date.now = originalNow;
    jest.restoreAllMocks();
  });

  describe('getLastReviewDate', () => {
    it('returns null for null, undefined, or empty card', () => {
      expect(getLastReviewDate(null)).toBeNull();
      expect(getLastReviewDate(undefined)).toBeNull();
      expect(getLastReviewDate({})).toBeNull();
    });

    it('returns timestamp when lastReview is a number', () => {
      const now = Date.now();
      expect(getLastReviewDate({ lastReview: now })).toBe(now);
    });

    it('returns timestamp when last_review is a number', () => {
      const now = Date.now();
      expect(getLastReviewDate({ last_review: now })).toBe(now);
    });

    it('parses valid string dates for lastReview or last_review', () => {
      const iso = '2026-08-01T12:00:00.000Z';
      const timestamp = Date.parse(iso);
      expect(getLastReviewDate({ lastReview: iso })).toBe(timestamp);
      expect(getLastReviewDate({ last_review: iso })).toBe(timestamp);
    });

    it('returns null for invalid string dates', () => {
      expect(getLastReviewDate({ lastReview: 'invalid-date-string' })).toBeNull();
    });

    it('handles Date instances', () => {
      const d = new Date(1700000000000);
      expect(getLastReviewDate({ lastReview: d })).toBe(1700000000000);
    });

    it('extracts date from historyLog if lastReview/last_review is absent', () => {
      const logTs = 1690000000000;
      expect(getLastReviewDate({ historyLog: [{ date: logTs }] })).toBe(logTs);
      expect(getLastReviewDate({ historyLog: [logTs] })).toBe(logTs);
      expect(getLastReviewDate({ historyLog: [{ date: '2026-08-01T00:00:00Z' }] })).toBe(Date.parse('2026-08-01T00:00:00Z'));
    });

    it('returns null when historyLog is empty or contains no valid date', () => {
      expect(getLastReviewDate({ historyLog: [] })).toBeNull();
      expect(getLastReviewDate({ historyLog: [{ date: 'bad-date' }] })).toBeNull();
    });

    it('catches exceptions and returns null safely', () => {
      const invalidCard = {
        get lastReview() {
          throw new Error('Access error');
        }
      };
      expect(getLastReviewDate(invalidCard as any)).toBeNull();
    });
  });

  describe('generateCardId', () => {
    it('generates a non-empty unique string ID', () => {
      const id1 = generateCardId();
      const id2 = generateCardId();
      expect(typeof id1).toBe('string');
      expect(id1.length).toBeGreaterThan(5);
      expect(id1).not.toBe(id2);
    });

    it('falls back to random string on error', () => {
      let callCount = 0;
      Date.now = jest.fn(() => {
        callCount++;
        if (callCount === 1) throw new Error('Date error');
        return 1700000000000;
      }) as any;

      const fallbackId = generateCardId();
      expect(fallbackId).toBeDefined();
      expect(typeof fallbackId).toBe('string');
    });
  });

  describe('cleanUrl', () => {
    it('returns empty string for null, undefined, or empty url', () => {
      expect(cleanUrl(null)).toBe('');
      expect(cleanUrl(undefined)).toBe('');
      expect(cleanUrl('')).toBe('');
    });

    it('removes query parameters and hash anchors', () => {
      expect(cleanUrl('https://leetcode.com/problems/two-sum/?envType=daily-question#description')).toBe('https://leetcode.com/problems/two-sum/');
      expect(cleanUrl('https://algomonster.com/problems/two_sum?lang=python')).toBe('https://algomonster.com/problems/two_sum');
      expect(cleanUrl('https://algomonster.com/problems/two_sum#solution')).toBe('https://algomonster.com/problems/two_sum');
    });

    it('returns URL unchanged if no query params or hash present', () => {
      expect(cleanUrl('https://leetcode.com/problems/two-sum/')).toBe('https://leetcode.com/problems/two-sum/');
    });

    it('handles unexpected non-string inputs via fallback', () => {
      expect(cleanUrl(12345 as any)).toBe('12345');
    });
  });

  describe('getCardsForUrl', () => {
    it('returns empty array for invalid inputs', () => {
      expect(getCardsForUrl(null as any, 'https://test.com')).toEqual([]);
      expect(getCardsForUrl([], '')).toEqual([]);
      expect(getCardsForUrl(undefined as any, 'https://test.com')).toEqual([]);
    });

    it('filters cards by clean URL', () => {
      const mockCards = [
        { id: '1', problemUrl: 'https://leetcode.com/problems/two-sum?foo=1' },
        { id: '2', problemUrl: 'https://leetcode.com/problems/two-sum#bar' },
        { id: '3', problemUrl: 'https://leetcode.com/problems/3sum' }
      ] as Card[];

      const result = getCardsForUrl(mockCards, 'https://leetcode.com/problems/two-sum');
      expect(result).toHaveLength(2);
      expect(result.map(c => c.id)).toEqual(['1', '2']);
    });

    it('handles exceptions gracefully', () => {
      const mockCards = [null] as any;
      expect(getCardsForUrl(mockCards, 'https://test.com')).toEqual([]);
    });
  });

  describe('ensureCardIds', () => {
    it('returns empty array for non-array input', () => {
      expect(ensureCardIds(null as any)).toEqual([]);
    });

    it('preserves existing card IDs', () => {
      const cards = [{ id: 'existing_1' }, { id: 'existing_2' }] as Card[];
      const result = ensureCardIds(cards);
      expect(result[0].id).toBe('existing_1');
      expect(result[1].id).toBe('existing_2');
    });

    it('generates IDs for cards missing an ID', () => {
      const cards = [{ problemTitle: 'No ID Card 1' }, { id: 'existing_1' }, { problemTitle: 'No ID Card 2' }] as unknown as Card[];
      const result = ensureCardIds(cards);
      expect(result[0].id).toBeDefined();
      expect(result[2].id).toBeDefined();
      expect(result[0].id).not.toBe(result[2].id);
      expect(result[1].id).toBe('existing_1');
    });

    it('handles unexpected errors gracefully', () => {
      const invalidCards = [
        {
          get id() {
            throw new Error('Property error');
          }
        }
      ] as any;
      expect(() => ensureCardIds(invalidCards)).not.toThrow();
    });
  });

  describe('normalizeDraftUrl', () => {
    it('returns empty string for null, undefined, or empty url', () => {
      expect(normalizeDraftUrl(null)).toBe('');
      expect(normalizeDraftUrl(undefined)).toBe('');
      expect(normalizeDraftUrl('')).toBe('');
    });

    it('strips query parameters, hash anchors, whitespace, and trailing slashes', () => {
      expect(normalizeDraftUrl('  https://leetcode.com/problems/two-sum/?envType=daily#desc  '))
        .toBe('https://leetcode.com/problems/two-sum');
      expect(normalizeDraftUrl('https://leetcode.com/problems/two-sum///'))
        .toBe('https://leetcode.com/problems/two-sum');
      expect(normalizeDraftUrl('https://leetcode.com/problems/two-sum'))
        .toBe('https://leetcode.com/problems/two-sum');
    });
  });

  describe('getDraftKey / isNewCardDraftKey / extractDraftBaseUrl', () => {
    it('returns empty string for null, undefined, or empty url', () => {
      expect(getDraftKey(null)).toBe('');
      expect(getDraftKey(undefined, true)).toBe('');
      expect(getDraftKey('')).toBe('');
    });

    it('builds normalized base draft key and isolated ::__new__ key', () => {
      const rawUrl = 'https://leetcode.com/problems/two-sum/?envType=daily#desc';
      expect(getDraftKey(rawUrl)).toBe('https://leetcode.com/problems/two-sum');
      expect(getDraftKey(rawUrl, false)).toBe('https://leetcode.com/problems/two-sum');
      expect(getDraftKey(rawUrl, true)).toBe('https://leetcode.com/problems/two-sum::__new__');
    });

    it('identifies ::__new__ keys and extracts normalized base URL', () => {
      expect(isNewCardDraftKey('https://leetcode.com/problems/two-sum::__new__')).toBe(true);
      expect(isNewCardDraftKey('https://leetcode.com/problems/two-sum')).toBe(false);
      expect(extractDraftBaseUrl('https://leetcode.com/problems/two-sum/::__new__')).toBe('https://leetcode.com/problems/two-sum');
      expect(extractDraftBaseUrl('https://leetcode.com/problems/two-sum/')).toBe('https://leetcode.com/problems/two-sum');
    });
  });

  describe('hasMeaningfulDraftContent', () => {
    it('returns false for null, undefined, empty strings, arrays, or empty objects', () => {
      expect(hasMeaningfulDraftContent(null)).toBe(false);
      expect(hasMeaningfulDraftContent(undefined)).toBe(false);
      expect(hasMeaningfulDraftContent('')).toBe(false);
      expect(hasMeaningfulDraftContent('   \n\t  ')).toBe(false);
      expect(hasMeaningfulDraftContent({})).toBe(false);
      expect(hasMeaningfulDraftContent(['approach'])).toBe(false);
      expect(hasMeaningfulDraftContent(42)).toBe(false);
    });

    it('does not treat auto-populated tags alone as meaningful draft content', () => {
      expect(hasMeaningfulDraftContent({ tags: ['array', 'hash-table'] })).toBe(false);
      expect(hasMeaningfulDraftContent({ approach: '   ', tags: ['dp'] })).toBe(false);
    });

    it('returns true for non-empty trimmed string drafts', () => {
      expect(hasMeaningfulDraftContent('  Use two pointers  ')).toBe(true);
    });

    it('returns true when any meaningful text field or confusableCardIds is non-empty', () => {
      expect(hasMeaningfulDraftContent({ approach: 'Binary search' })).toBe(true);
      expect(hasMeaningfulDraftContent({ timeComplexity: 'O(N log N)' })).toBe(true);
      expect(hasMeaningfulDraftContent({ spaceComplexity: 'O(1)' })).toBe(true);
      expect(hasMeaningfulDraftContent({ triggerCue: 'Sorted array' })).toBe(true);
      expect(hasMeaningfulDraftContent({ mentalModel: 'Monotonic invariant' })).toBe(true);
      expect(hasMeaningfulDraftContent({ plainSummary: 'Track window bounds' })).toBe(true);
      expect(hasMeaningfulDraftContent({ confusableCardIds: ['card_1'] })).toBe(true);
      expect(hasMeaningfulDraftContent({ confusableCardIds: [] })).toBe(false);
    });
  });

  describe('getMeaningfulDraftEntries', () => {
    it('returns empty array for null or undefined drafts', () => {
      expect(getMeaningfulDraftEntries(null)).toEqual([]);
      expect(getMeaningfulDraftEntries(undefined)).toEqual([]);
    });

    it('filters out empty and tags-only entries', () => {
      const drafts = {
        'https://a.com': '   ',
        'https://b.com': { tags: ['dp'] },
        'https://c.com': { approach: 'Sliding window', tags: ['sliding-window'] },
        'https://d.com': 'Legacy string draft'
      };
      expect(getMeaningfulDraftEntries(drafts)).toEqual([
        ['https://c.com', { approach: 'Sliding window', tags: ['sliding-window'] }],
        ['https://d.com', 'Legacy string draft']
      ]);
    });
  });

  describe('updateApproachDrafts', () => {
    let store: Record<string, any>;

    beforeEach(() => {
      store = { approachDrafts: {} };
      (global as any).chrome = {
        runtime: { lastError: undefined },
        storage: {
          local: {
            get: jest.fn((_keys: string[], cb?: (res: any) => void) => {
              const res = { approachDrafts: store.approachDrafts };
              if (cb) cb(res);
              return Promise.resolve(res);
            }),
            set: jest.fn((data: Record<string, any>, cb?: () => void) => {
              if (!(global as any).chrome.runtime.lastError) {
                Object.assign(store, data);
              }
              if (cb) cb();
              return Promise.resolve();
            })
          }
        }
      };
    });

    it('mutates shallow copy, prunes non-meaningful entries, and persists', async () => {
      store.approachDrafts = {
        'https://keep.com': { approach: 'Keep me' },
        'https://stale-tags.com': { tags: ['auto'] }
      };

      await updateApproachDrafts((drafts) => {
        drafts['https://new.com'] = { triggerCue: 'Prefix sum' };
        drafts['https://empty.com'] = { approach: '   ' };
      });

      expect(store.approachDrafts).toEqual({
        'https://keep.com': { approach: 'Keep me' },
        'https://new.com': { triggerCue: 'Prefix sum', updatedAt: expect.any(Number) }
      });
    });

    it('supports returning a replacement object from updater', async () => {
      store.approachDrafts = { 'https://old.com': { approach: 'Old' } };

      await updateApproachDrafts(() => ({
        'https://replaced.com': { mentalModel: 'Two pointers' },
        'https://dropped.com': { tags: ['only-tags'] }
      }));

      expect(store.approachDrafts).toEqual({
        'https://replaced.com': { mentalModel: 'Two pointers', updatedAt: expect.any(Number) }
      });
    });

    it('serializes concurrent updates so no writes are lost', async () => {
      ((global as any).chrome.storage.local.get as jest.Mock<any>).mockImplementation((_keys: string[], cb?: (res: any) => void) => {
        setTimeout(() => {
          if (cb) cb({ approachDrafts: store.approachDrafts });
        }, 10);
      });
      ((global as any).chrome.storage.local.set as jest.Mock<any>).mockImplementation((data: Record<string, any>, cb?: () => void) => {
        setTimeout(() => {
          Object.assign(store, data);
          if (cb) cb();
        }, 10);
      });

      await Promise.all([
        updateApproachDrafts((drafts) => {
          drafts['https://one.com'] = { approach: 'One' };
        }),
        updateApproachDrafts((drafts) => {
          drafts['https://two.com'] = { approach: 'Two' };
        })
      ]);

      expect(store.approachDrafts).toEqual({
        'https://one.com': { approach: 'One', updatedAt: expect.any(Number) },
        'https://two.com': { approach: 'Two', updatedAt: expect.any(Number) }
      });
    });

    it('handles chrome.runtime.lastError gracefully without breaking the queue', async () => {
      (global as any).chrome.runtime.lastError = { message: 'Quota exceeded' };
      await expect(
        updateApproachDrafts((drafts) => {
          drafts['https://a.com'] = { approach: 'A' };
        })
      ).resolves.toBeUndefined();

      (global as any).chrome.runtime.lastError = undefined;
      await expect(
        updateApproachDrafts((drafts) => {
          drafts['https://b.com'] = { approach: 'B' };
        })
      ).resolves.toBeUndefined();

      expect(store.approachDrafts).toEqual({
        'https://b.com': { approach: 'B', updatedAt: expect.any(Number) }
      });
    });

    it('preserves explicit updatedAt set by updater and skips storage.set on no-op updates', async () => {
      store.approachDrafts = {
        'https://same.com': { approach: 'Unchanged', updatedAt: 123456 }
      };

      // No-op update (re-writing identical content without updatedAt)
      await updateApproachDrafts((drafts) => {
        drafts['https://same.com'] = { approach: 'Unchanged' };
      });
      expect((global as any).chrome.storage.local.set).not.toHaveBeenCalled();

      // Explicit updatedAt is preserved
      await updateApproachDrafts((drafts) => {
        drafts['https://explicit.com'] = { approach: 'Custom ts', updatedAt: 999999 };
      });
      expect((global as any).chrome.storage.local.set).toHaveBeenCalledTimes(1);
      expect(store.approachDrafts['https://explicit.com']).toEqual({
        approach: 'Custom ts',
        updatedAt: 999999
      });
    });
  });

  describe('getAutoTagsForUrl / normalizeDraftTags / normalizeDraftEntry', () => {
    it('derives title-cased auto tags from URL pathname and strips ::__new__ suffix', () => {
      expect(getAutoTagsForUrl('https://algo.monster/problems/dynamic_programming')).toEqual(['Dynamic Programming']);
      expect(getAutoTagsForUrl('https://leetcode.com/problems/two-sum/::__new__?env=daily#top')).toEqual(['Two-sum']);
    });

    it('falls back to AlgoRecall for root, empty, or invalid URLs and when global.URL is mocked', () => {
      expect(getAutoTagsForUrl('https://leetcode.com/')).toEqual(['AlgoRecall']);
      expect(getAutoTagsForUrl('')).toEqual(['AlgoRecall']);
      expect(getAutoTagsForUrl(null)).toEqual(['AlgoRecall']);
      expect(getAutoTagsForUrl('not-a-valid-url')).toEqual(['AlgoRecall']);

      const origURL = (global as any).URL;
      (global as any).URL = { createObjectURL: jest.fn() };
      try {
        expect(getAutoTagsForUrl('https://leetcode.com/problems/binary_search')).toEqual(['Binary Search']);
      } finally {
        (global as any).URL = origURL;
      }
    });

    it('normalizes array, comma-separated string, and malformed tags with case-insensitive deduplication', () => {
      expect(normalizeDraftTags(['  Array ', 'array', 'Hash Table', '', 123 as any], 'https://leetcode.com/problems/two-sum'))
        .toEqual(['Array', 'Hash Table']);
      expect(normalizeDraftTags('DP, Sliding Window, dp,  ', 'https://leetcode.com/problems/two-sum'))
        .toEqual(['DP', 'Sliding Window']);
      expect(normalizeDraftTags([], 'https://leetcode.com/problems/two-sum')).toEqual(['Two-sum']);
      expect(normalizeDraftTags('  ,  ', 'https://leetcode.com/problems/two-sum')).toEqual(['Two-sum']);
      expect(normalizeDraftTags(undefined, 'https://algo.monster/problems/binary_tree')).toEqual(['Binary Tree']);
      expect(normalizeDraftTags(null, 'https://leetcode.com/')).toEqual(['AlgoRecall']);
      expect(normalizeDraftTags({ invalid: true }, 'https://leetcode.com/problems/graphs')).toEqual(['Graphs']);
    });

    it('normalizes legacy string drafts and structured draft objects cleanly', () => {
      expect(normalizeDraftEntry('Use two pointers', 'https://leetcode.com/problems/two-sum', 12345)).toEqual({
        approach: 'Use two pointers',
        tags: ['Two-sum'],
        updatedAt: 12345
      });

      expect(normalizeDraftEntry('No timestamp', 'https://leetcode.com/')).toEqual({
        approach: 'No timestamp',
        tags: ['AlgoRecall']
      });

      expect(
        normalizeDraftEntry(
          {
            approach: 'BFS',
            mentalModel: 'Level order queue',
            timeComplexity: 'O(V+E)',
            spaceComplexity: 'O(V)',
            triggerCue: 'Shortest unweighted path',
            tags: 'Graph, BFS, graph',
            updatedAt: 9000
          },
          'https://leetcode.com/problems/word-ladder',
          10000
        )
      ).toEqual({
        approach: 'BFS',
        mentalModel: 'Level order queue',
        timeComplexity: 'O(V+E)',
        spaceComplexity: 'O(V)',
        triggerCue: 'Shortest unweighted path',
        tags: ['Graph', 'BFS'],
        updatedAt: 9000
      });

      expect(
        normalizeDraftEntry(
          {
            approach: 'DFS',
            tags: 42 as any,
            updatedAt: Number.NaN
          },
          'https://algo.monster/problems/depth_first_search',
          7777
        )
      ).toEqual({
        approach: 'DFS',
        tags: ['Depth First Search'],
        updatedAt: 7777
      });

      expect(normalizeDraftEntry(null, 'https://leetcode.com/')).toBeNull();
      expect(normalizeDraftEntry(['bad'], 'https://leetcode.com/')).toBeNull();
    });
  });
});
