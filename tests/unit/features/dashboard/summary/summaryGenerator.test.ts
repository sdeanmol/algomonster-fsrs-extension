import { describe, it, expect } from '@jest/globals';
import { generateSummaryReport } from '../../../../../features/dashboard/summary/summaryGenerator';
import { Card } from '../../../../../types/domain';

describe('summaryGenerator Utility', () => {
  const fixedNow = new Date('2026-08-03T12:00:00Z').getTime();

  const sampleCards: Card[] = [
    {
      id: 'card-1',
      problemTitle: 'Two Sum',
      problemUrl: 'https://leetcode.com/problems/two-sum',
      due: fixedNow + 86400000,
      stability: 5.5,
      difficulty: 4.2,
      elapsedDays: 2,
      scheduledDays: 5,
      reps: 4,
      lapses: 0,
      state: 2,
      tags: ['Array', 'Hash Table'],
      historyLog: [
        { date: fixedNow - 2 * 86400000, rating: 3 },
        { date: fixedNow - 5 * 86400000, rating: 3 },
        { date: fixedNow - 10 * 86400000, rating: 4 }
      ]
    } as unknown as Card,
    {
      id: 'card-2',
      problemTitle: 'Course Schedule',
      problemUrl: 'https://leetcode.com/problems/course-schedule',
      due: fixedNow - 3600000,
      stability: 1.2,
      difficulty: 8.1,
      elapsedDays: 1,
      scheduledDays: 1,
      reps: 5,
      lapses: 3,
      state: 3,
      tags: ['Graph', 'BFS'],
      historyLog: [
        { date: fixedNow - 1 * 86400000, rating: 1 },
        { date: fixedNow - 3 * 86400000, rating: 2 }
      ]
    } as unknown as Card
  ];

  const sampleActivity = {
    '2026-08-03': 1,
    '2026-08-02': 2,
    '2026-08-01': 1,
    '2026-07-30': 1
  };

  it('generates weekly summary report accurately', () => {
    const report = generateSummaryReport(sampleCards, sampleActivity, 'weekly', fixedNow);

    expect(report.period).toBe('weekly');
    expect(report.periodLabel).toBe('Weekly Digest');
    expect(report.totalDaysInPeriod).toBe(7);

    expect(report.totalReviews).toBe(4);
    expect(report.retentionRate).toBe(75);
    expect(report.leechCount).toBe(1);

    expect(report.weakestTopics.length).toBeGreaterThan(0);
    const graphTopic = report.weakestTopics.find(t => t.tag === 'Graph');
    expect(graphTopic).toBeDefined();
    expect(graphTopic?.retentionRate).toBe(50);
  });

  it('generates monthly summary report accurately', () => {
    const report = generateSummaryReport(sampleCards, sampleActivity, 'monthly', fixedNow);

    expect(report.period).toBe('monthly');
    expect(report.periodLabel).toBe('Monthly Digest');
    expect(report.totalDaysInPeriod).toBe(30);

    expect(report.totalReviews).toBe(5);
    expect(report.activeDays).toBeGreaterThan(0);
  });

  it('handles empty cards and empty activity gracefully', () => {
    const report = generateSummaryReport([], {}, 'weekly', fixedNow);

    expect(report.totalReviews).toBe(0);
    expect(report.retentionRate).toBe(100);
    expect(report.leechCount).toBe(0);
    expect(report.newCardsLearned).toBe(0);
    expect(report.insights.some(i => i.title === 'Quiet Study Period')).toBe(true);
  });

  it('detects massed practice when >25% of Review-state reviews occur <4h apart on the same card (TASK-012)', () => {
    const massedCards: Card[] = [
      {
        id: 'massed-1',
        problemTitle: '3Sum',
        problemUrl: 'https://leetcode.com/problems/3sum',
        due: fixedNow + 86400000,
        stability: 5,
        difficulty: 5,
        elapsed_days: 1,
        scheduled_days: 5,
        learning_steps: 0,
        reps: 4,
        lapses: 0,
        state: 2,
        tags: ['Two Pointers'],
        historyLog: [
          { date: fixedNow - 3 * 3600000, rating: 3, state: 2 },
          { date: fixedNow - 2 * 3600000, rating: 3, state: 2 },
          { date: fixedNow - 1 * 3600000, rating: 4, state: 2 }
        ]
      }
    ];

    const report = generateSummaryReport(massedCards, {}, 'weekly', fixedNow);
    expect(report.massedPracticeSessions).toBe(2);
    expect(report.insights.some(i => i.title === 'Massed Practice Detected')).toBe(true);
  });

  it('does not emit massed practice insight when Review-state reviews are spaced >=4h apart', () => {
    const spacedCards: Card[] = [
      {
        id: 'spaced-1',
        problemTitle: 'Valid Parentheses',
        problemUrl: 'https://leetcode.com/problems/valid-parentheses',
        due: fixedNow + 86400000,
        stability: 5,
        difficulty: 4,
        elapsed_days: 2,
        scheduled_days: 5,
        learning_steps: 0,
        reps: 3,
        lapses: 0,
        state: 2,
        tags: ['Stack'],
        historyLog: [
          { date: fixedNow - 48 * 3600000, rating: 3, state: 2 },
          { date: fixedNow - 24 * 3600000, rating: 3, state: 2 }
        ]
      }
    ];

    const report = generateSummaryReport(spacedCards, {}, 'weekly', fixedNow);
    expect(report.massedPracticeSessions).toBe(0);
    expect(report.insights.some(i => i.title === 'Massed Practice Detected')).toBe(false);
  });

  it('surfaces leech cards (lapses >= 3) with latest lapseReason (TASK-017)', () => {
    const cardsWithLeech: Card[] = [
      {
        ...sampleCards[1],
        lapses: 4,
        historyLog: [
          { date: fixedNow - 2 * 86400000, rating: 1, lapseReason: 'wrong_pattern' },
          { date: fixedNow - 1 * 86400000, rating: 1, lapseReason: 'edge_case' }
        ]
      }
    ];

    const report = generateSummaryReport(cardsWithLeech, {}, 'weekly', fixedNow);
    expect(report.leechCards.length).toBe(1);
    expect(report.leechCards[0].id).toBe('card-2');
    expect(report.leechCards[0].lapses).toBe(4);
    expect(report.leechCards[0].latestLapseReason).toBe('edge_case');
  });
});
