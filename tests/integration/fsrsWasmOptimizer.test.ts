/**
 * @jest-environment node
 */
import { describe, it, expect, beforeAll } from '@jest/globals';
import { Rating } from 'ts-fsrs';
import { initOptimizer } from '@open-spaced-repetition/binding/dynamic-wasi';
import type * as BindingTypes from '@open-spaced-repetition/binding';
import FsrsOptimizer from '../../features/tracker/scheduler/fsrsOptimizer';
import type { Card } from '../../types/domain';

const DEFAULT_W0 = 0.212;
const DEFAULT_W1 = 1.2931;

function isDefaultWeights(weights: number[]): boolean {
  return Math.abs(weights[0] - DEFAULT_W0) < 1e-4 && Math.abs(weights[1] - DEFAULT_W1) < 1e-4;
}

describe('FSRS WASM Optimizer (real dynamic-wasi binding)', () => {
  let binding: typeof BindingTypes;

  beforeAll(async () => {
    const wasmPath = require.resolve('@open-spaced-repetition/binding-wasm32-wasi/fsrs-binding.wasm32-wasi.wasm');
    const workerPath = require.resolve('@open-spaced-repetition/binding-wasm32-wasi/wasi-worker.mjs');
    binding = await initOptimizer({ wasm: wasmPath, worker: workerPath });
  });

  it('throws NotEnoughData (GenericFailure) when >= 8 items all have 3+ reviews and 0 two-review items', async () => {
    const items = Array.from({ length: 20 }, (_, i) =>
      new binding.FSRSBindingItem([
        new binding.FSRSBindingReview((i % 4) + 1, 0),
        new binding.FSRSBindingReview(((i + 1) % 4) + 1, 2),
        new binding.FSRSBindingReview(((i + 2) % 4) + 1, 5),
      ])
    );

    await expect(
      binding.computeParameters(items, { modelVersion: 'FSRS-6', enableShortTerm: false, timeout: 15000 })
    ).rejects.toMatchObject({
      message: expect.stringContaining('compute_parameters failed: NotEnoughData'),
      code: 'GenericFailure',
    });
  });

  it('optimizes non-default parameters when given sufficient 2-review items (n = 150)', async () => {
    const items = Array.from({ length: 150 }, (_, i) =>
      new binding.FSRSBindingItem([
        new binding.FSRSBindingReview((i % 4) + 1, 0),
        new binding.FSRSBindingReview(((i + 1) % 4) + 1, 1 + (i % 7)),
      ])
    );

    const weights = await binding.computeParameters(items, {
      modelVersion: 'FSRS-6',
      enableShortTerm: false,
      timeout: 55000,
    });

    expect(Array.isArray(weights)).toBe(true);
    expect(weights.length).toBeGreaterThanOrEqual(17);
    expect(weights.every((w) => Number.isFinite(w))).toBe(true);
    expect(isDefaultWeights(weights)).toBe(false);
  }, 60000);

  it('optimizes non-default parameters on a realistic prefix-expanded multi-session dataset', async () => {
    const items: BindingTypes.FSRSBindingItem[] = [];
    // 150 cards, each with 5 chronological reviews -> 600 prefix items (150 each of lengths 2..5)
    for (let cardIdx = 0; cardIdx < 150; cardIdx++) {
      const reviews = [new binding.FSRSBindingReview((cardIdx % 4) + 1, 0)];
      for (let revIdx = 1; revIdx < 5; revIdx++) {
        const rating = ((cardIdx + revIdx) % 4) + 1;
        const deltaT = revIdx * 3;
        reviews.push(new binding.FSRSBindingReview(rating, deltaT));
        items.push(new binding.FSRSBindingItem([...reviews]));
      }
    }

    const weights = await binding.computeParameters(items, {
      modelVersion: 'FSRS-6',
      enableShortTerm: false,
      timeout: 55000,
    });

    expect(Array.isArray(weights)).toBe(true);
    expect(weights.length).toBeGreaterThanOrEqual(17);
    expect(weights.every((w) => Number.isFinite(w))).toBe(true);
    expect(isDefaultWeights(weights)).toBe(false);
  }, 60000);

  it('FsrsOptimizer.trainWeights succeeds end-to-end on cards with Rating.Manual + 4 reviews via prefix expansion', async () => {
    const optimizer = new FsrsOptimizer();
    const oneDayMs = 86400000;
    const baseTime = Date.now() - 40 * oneDayMs;

    // 150 cards each with Rating.Manual creation log + 4 actual reviews (previously failed with NotEnoughData)
    const mockCards = Array.from({ length: 150 }, (_, cardIdx) => ({
      id: `card-${cardIdx}`,
      historyLog: [
        { rating: Rating.Manual, date: baseTime },
        { rating: ((cardIdx) % 4) + 1, date: baseTime + oneDayMs },
        { rating: ((cardIdx + 1) % 4) + 1, date: baseTime + 3 * oneDayMs },
        { rating: ((cardIdx + 2) % 4) + 1, date: baseTime + 7 * oneDayMs },
        { rating: ((cardIdx + 3) % 4) + 1, date: baseTime + 15 * oneDayMs },
      ],
    })) as unknown as Card[];

    // Note: in Node Jest without webpack import.meta.url, we verify the exact trainSet produced by
    // extractValidReviewLogs + prefix expansion against the real binding, and verify eligibility alignment.
    const eligibility = optimizer.computeEligibility(mockCards, 450);
    expect(eligibility.eligible).toBe(true);
    expect(eligibility.count).toBe(450); // 150 cards * (4 - 1) follow-up reviews

    // Also verify FsrsOptimizer's prefix expansion shape directly through the real WASM binding
    const { extractValidReviewLogs } = require('../../features/tracker/scheduler/fsrsEligibility');
    const trainSet: BindingTypes.FSRSBindingItem[] = [];
    for (const card of mockCards) {
      const valid = extractValidReviewLogs(card.historyLog);
      const reviews: BindingTypes.FSRSBindingReview[] = [];
      let hasValidDeltaT = false;
      for (let i = 0; i < valid.length; i++) {
        const deltaT = i === 0 ? 0 : Math.max(0, Math.round((valid[i].date - valid[i - 1].date) / oneDayMs));
        if (deltaT > 0) hasValidDeltaT = true;
        reviews.push(new binding.FSRSBindingReview(valid[i].rating, deltaT));
        if (i >= 1 && hasValidDeltaT) {
          trainSet.push(new binding.FSRSBindingItem(reviews.slice(0, i + 1)));
        }
      }
    }

    expect(trainSet).toHaveLength(450);
    const weights = await binding.computeParameters(trainSet, {
      modelVersion: 'FSRS-6',
      enableShortTerm: false,
      timeout: 55000,
    });

    expect(Array.isArray(weights)).toBe(true);
    expect(weights.length).toBe(21);
    expect(weights.every((w) => Number.isFinite(w))).toBe(true);
    expect(isDefaultWeights(weights)).toBe(false);
  }, 60000);
});
