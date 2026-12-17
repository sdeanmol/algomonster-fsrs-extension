import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { AlgoRecallBackground as BackgroundServiceWorker } from '../../../background/background';

describe('BackgroundServiceWorker', () => {
  let worker: BackgroundServiceWorker;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();

    (global as any).chrome = {
      runtime: {
        id: 'test-extension-id',
        lastError: undefined as any,
        getURL: jest.fn((path: string) => `chrome-extension://mock_id/${path}`),
        sendMessage: jest.fn(),
        onMessage: { addListener: jest.fn() },
        onInstalled: { addListener: jest.fn() }
      },
      storage: {
        local: {
          get: jest.fn().mockImplementation((keys: any, cb?: any) => {
            const data: any = {
              notificationSettings: { enabled: true, frequency: '30', priority: '2', requireInteraction: true },
              fsrsCards: [
                { id: 'c1', due: Date.now() - 1000, tags: ['array'] },
                { id: 'c2', due: Date.now() + 100000, tags: ['tree'] }
              ],
              fsrsActivity: { '2026-08-03': 5 },
              weeklySummaryEnabled: true,
              whitelistedWebsites: [{ domain: 'algo.monster' }],
              pomodoroState: undefined,
              pomodoroSettings: { focusDuration: 25, shortBreakDuration: 5, longBreakDuration: 15, sessionsBeforeLongBreak: 4 },
              pomodoroStats: { sessionsToday: 0, focusMinutesToday: 0, lastDate: new Date().toLocaleDateString() }
            };
            if (typeof cb === 'function') cb(data);
            return Promise.resolve(data);
          }),
          set: jest.fn().mockImplementation((data: any, cb?: any) => {
            if (typeof cb === 'function') cb();
            return Promise.resolve();
          })
        },
        onChanged: { addListener: jest.fn() }
      },
      alarms: {
        create: jest.fn(),
        clear: jest.fn().mockImplementation((name: any, cb?: any) => {
          if (typeof cb === 'function') cb(true);
          return Promise.resolve(true);
        }),
        onAlarm: { addListener: jest.fn() }
      },
      notifications: {
        create: jest.fn().mockImplementation((id: any, options: any, cb?: any) => {
          if (typeof cb === 'function') cb(id);
        }),
        clear: jest.fn().mockImplementation((id: any, cb?: any) => {
          if (typeof cb === 'function') cb(true);
        }),
        onClicked: { addListener: jest.fn() }
      },
      tabs: {
        query: jest.fn().mockImplementation((query: any, cb: any) => {
          cb([{ id: 101, url: 'https://algo.monster/problems/two_sum' }]);
        }),
        sendMessage: jest.fn().mockImplementation((tabId: any, msg: any, cb: any) => {
          if (typeof cb === 'function') cb({ success: true });
          return Promise.resolve();
        }),
        create: jest.fn()
      },
      webNavigation: {
        onHistoryStateUpdated: { addListener: jest.fn() }
      },
      action: {
        setBadgeText: jest.fn(),
        setBadgeBackgroundColor: jest.fn(),
        setTitle: jest.fn()
      },
      commands: {
        onCommand: { addListener: jest.fn() }
      }
    };

    worker = new BackgroundServiceWorker();
  });

  afterEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
  });

  // ─── init & bindEvents ────────────────────────────────────────────────
  it('initializes event listeners and alarm schedules', async () => {
    await worker.init();
    expect(chrome.alarms.onAlarm.addListener).toHaveBeenCalled();
    expect(chrome.notifications.onClicked.addListener).toHaveBeenCalled();
    expect(chrome.storage.onChanged.addListener).toHaveBeenCalled();
    expect(chrome.runtime.onMessage.addListener).toHaveBeenCalled();
    expect(chrome.commands.onCommand.addListener).toHaveBeenCalled();
  });

  // ─── handleInstalled ──────────────────────────────────────────────────
  it('opens welcome page and stamps schemaVersion on install', async () => {
    (chrome.storage.local.get as jest.Mock).mockImplementation((_keys: any, cb?: any) => {
      const data = {};
      if (typeof cb === 'function') cb(data);
      return Promise.resolve(data);
    });
    await worker.handleInstalled({ reason: 'install' } as chrome.runtime.InstalledDetails);
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: expect.stringContaining('welcome.html') });
    expect(chrome.storage.local.set).toHaveBeenCalledWith({ schemaVersion: 1 });
  });

  it('does not open welcome page on update and runs migrations with previousVersion', async () => {
    const store: Record<string, any> = {
      notificationSettings: { enabled: false, sound: false }
    };
    (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb?: any) => {
      const data: Record<string, any> = {};
      const keyList = Array.isArray(keys) ? keys : [keys];
      for (const k of keyList) {
        if (k in store) data[k] = store[k];
      }
      if (typeof cb === 'function') cb(data);
      return Promise.resolve(data);
    });
    (chrome.storage.local.set as jest.Mock).mockImplementation((patch: any, cb?: any) => {
      Object.assign(store, patch);
      if (typeof cb === 'function') cb();
      return Promise.resolve();
    });

    await worker.handleInstalled({ reason: 'update', previousVersion: '3.0' } as chrome.runtime.InstalledDetails);

    expect(chrome.tabs.create).not.toHaveBeenCalled();
    expect(store.schemaVersion).toBe(1);
    expect(store.notificationSettings).toEqual(expect.objectContaining({
      enabled: false,
      sound: false,
      frequency: expect.any(String),
      requireInteraction: expect.any(Boolean)
    }));
  });

  it('runStorageMigrations is idempotent when schemaVersion is already current', async () => {
    (chrome.storage.local.get as jest.Mock).mockImplementation((_keys: any, cb?: any) => {
      const data = { schemaVersion: 1, notificationSettings: { enabled: true } };
      if (typeof cb === 'function') cb(data);
      return Promise.resolve(data);
    });

    const version = await worker.runStorageMigrations('3.1');
    expect(version).toBe(1);
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
  });

  it('handleUpdateAvailable reloads immediately when Pomodoro is idle and defers when running', async () => {
    const reloadMock = jest.fn();
    (chrome.runtime as any).reload = reloadMock;

    (chrome.storage.local.get as jest.Mock).mockImplementationOnce((_keys: any, cb?: any) => {
      const data = { pomodoroState: { state: 'idle' } };
      if (typeof cb === 'function') cb(data);
      return Promise.resolve(data);
    });
    await worker.handleUpdateAvailable({ version: '3.2' });
    expect(reloadMock).toHaveBeenCalledTimes(1);

    (chrome.storage.local.get as jest.Mock).mockImplementationOnce((_keys: any, cb?: any) => {
      const data = { pomodoroState: { state: 'running' } };
      if (typeof cb === 'function') cb(data);
      return Promise.resolve(data);
    });
    await worker.handleUpdateAvailable({ version: '3.2' });
    expect(reloadMock).toHaveBeenCalledTimes(1);
  });

  it('sends test notification on other install reasons', async () => {
    await worker.handleInstalled({ reason: 'chrome_update' } as chrome.runtime.InstalledDetails);
    expect(chrome.notifications.create).toHaveBeenCalledWith('test-install', expect.anything(), expect.any(Function));
  });

  it('creates default notification settings when not found', async () => {
    (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb?: any) => {
      const data = {};
      if (typeof cb === 'function') cb(data);
      return Promise.resolve(data);
    });
    await worker.handleInstalled({ reason: 'install' } as chrome.runtime.InstalledDetails);
    expect(chrome.storage.local.set).toHaveBeenCalledWith(expect.objectContaining({
      notificationSettings: expect.objectContaining({ enabled: true })
    }));
  });

  // ─── setupAlarm ───────────────────────────────────────────────────────
  it('schedules alarms based on notification settings', async () => {
    await worker.setupAlarm();
    expect(chrome.alarms.create).toHaveBeenCalledWith('checkFsrsReviews', expect.objectContaining({ periodInMinutes: 30 }));
    expect(chrome.alarms.create).toHaveBeenCalledWith('smartReviewSchedule', expect.anything());
  });

  it('uses default interval when frequency is invalid', async () => {
    (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb?: any) => {
      const data = { notificationSettings: { enabled: true, frequency: 'invalid' } };
      if (typeof cb === 'function') cb(data);
      return Promise.resolve(data);
    });
    await worker.setupAlarm();
    expect(chrome.alarms.create).toHaveBeenCalledWith('checkFsrsReviews', expect.anything());
  });

  it('clears alarms when notifications are disabled', async () => {
    (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb?: any) => {
      const data = { notificationSettings: { enabled: false } };
      if (typeof cb === 'function') cb(data);
      return Promise.resolve(data);
    });
    await worker.setupAlarm();
    expect(chrome.alarms.clear).toHaveBeenCalledWith('checkFsrsReviews');
  });

  // ─── setupWeeklySummaryAlarm ──────────────────────────────────────────
  it('sets up weekly summary alarm', async () => {
    await worker.setupWeeklySummaryAlarm();
    expect(chrome.alarms.create).toHaveBeenCalledWith('weeklySummary', expect.anything());
  });

  it('clears weekly summary alarm when disabled', async () => {
    (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb?: any) => {
      const data = { weeklySummaryEnabled: false };
      if (typeof cb === 'function') cb(data);
      return Promise.resolve(data);
    });
    await worker.setupWeeklySummaryAlarm();
    expect(chrome.alarms.clear).toHaveBeenCalledWith('weeklySummary');
  });

  // ─── setupDailyNudgeAlarm ─────────────────────────────────────────────
  it('sets up daily nudge alarm', async () => {
    await worker.setupDailyNudgeAlarm();
    expect(chrome.alarms.create).toHaveBeenCalledWith('dailyNudge', expect.anything());
  });

  // ─── handleAlarm ──────────────────────────────────────────────────────
  it('handles checkFsrsReviews alarm', () => {
    const spy = jest.spyOn(worker, 'checkDueCards').mockResolvedValue(undefined);
    worker.handleAlarm({ name: 'checkFsrsReviews' } as chrome.alarms.Alarm);
    expect(spy).toHaveBeenCalled();
  });

  it('handles snoozeFsrsReviews alarm', () => {
    const spy = jest.spyOn(worker, 'checkDueCards').mockResolvedValue(undefined);
    worker.handleAlarm({ name: 'snoozeFsrsReviews' } as chrome.alarms.Alarm);
    expect(spy).toHaveBeenCalled();
  });

  it('handles smartReviewSchedule alarm', () => {
    const spy = jest.spyOn(worker, 'checkDueCards').mockResolvedValue(undefined);
    worker.handleAlarm({ name: 'smartReviewSchedule' } as chrome.alarms.Alarm);
    expect(spy).toHaveBeenCalled();
  });

  it('handles weeklySummary alarm', () => {
    const spy = jest.spyOn(worker, 'handleWeeklySummary').mockResolvedValue(undefined);
    worker.handleAlarm({ name: 'weeklySummary' } as chrome.alarms.Alarm);
    expect(spy).toHaveBeenCalled();
  });

  it('handles dailyNudge alarm', () => {
    const spy = jest.spyOn(worker, 'handleDailyNudge').mockResolvedValue(undefined);
    worker.handleAlarm({ name: 'dailyNudge' } as chrome.alarms.Alarm);
    expect(spy).toHaveBeenCalled();
  });

  it('handles pomodoroEnd alarm', () => {
    const spy = jest.spyOn(worker, 'handlePomodoroEnd').mockResolvedValue(undefined);
    worker.handleAlarm({ name: 'pomodoroEnd' } as chrome.alarms.Alarm);
    expect(spy).toHaveBeenCalled();
  });

  // ─── handleHistoryStateUpdated ────────────────────────────────────────
  it('sends spa_url_changed message on history state update', () => {
    (chrome.tabs.sendMessage as jest.Mock).mockReturnValue(Promise.resolve());
    worker.handleHistoryStateUpdated({ tabId: 1, url: 'https://algo.monster/problems/two_sum' } as any);
    expect(chrome.tabs.sendMessage).toHaveBeenCalled();
  });

  // ─── handleStorageChanged ─────────────────────────────────────────────
  it('reschedules alarm on notificationSettings storage change', async () => {
    const spy = jest.spyOn(worker, 'setupAlarm').mockResolvedValue(undefined);
    await worker.handleStorageChanged({ notificationSettings: { newValue: {}, oldValue: {} } as any }, 'local');
    expect(spy).toHaveBeenCalled();
  });

  it('reschedules weekly summary alarm on weeklySummaryEnabled change', async () => {
    const spy = jest.spyOn(worker, 'setupWeeklySummaryAlarm').mockResolvedValue(undefined);
    await worker.handleStorageChanged({ weeklySummaryEnabled: { newValue: true, oldValue: false } as any }, 'local');
    expect(spy).toHaveBeenCalled();
  });

  it('ignores storage changes from non-local area', async () => {
    const spy = jest.spyOn(worker, 'setupAlarm');
    await worker.handleStorageChanged({ notificationSettings: {} as any }, 'sync');
    expect(spy).not.toHaveBeenCalled();
  });

  // ─── checkDueCards ────────────────────────────────────────────────────
  it('checks due cards and triggers tab notification', async () => {
    await worker.checkDueCards();
    expect(chrome.tabs.query).toHaveBeenCalled();
  });

  it('returns early when notifications are disabled', async () => {
    (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb?: any) => {
      const data = { notificationSettings: { enabled: false }, fsrsCards: [] };
      if (typeof cb === 'function') cb(data);
      return Promise.resolve(data);
    });
    await worker.checkDueCards();
    expect(chrome.tabs.query).not.toHaveBeenCalled();
  });

  it('returns early when no cards exist', async () => {
    (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb?: any) => {
      const data = { notificationSettings: { enabled: true }, fsrsCards: [] };
      if (typeof cb === 'function') cb(data);
      return Promise.resolve(data);
    });
    await worker.checkDueCards();
    expect(chrome.tabs.query).not.toHaveBeenCalled();
  });

  it('falls back to system notification when tab URL does not match whitelisted sites', async () => {
    (chrome.tabs.query as jest.Mock).mockImplementation((query: any, cb: any) => {
      cb([{ id: 101, url: 'https://non-matching-site.com' }]);
    });
    const spy = jest.spyOn(worker, 'createSystemReviewNotification');
    await worker.checkDueCards();
    expect(spy).toHaveBeenCalled();
  });

  it('suppresses notification during quiet hours (same-day range)', async () => {
    const now = new Date();
    const startH = now.getHours();
    const startM = now.getMinutes();
    const endH = startH + 1;
    (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb?: any) => {
      const data = {
        notificationSettings: { enabled: true, quietHoursEnabled: true, quietHoursStart: `${startH}:00`, quietHoursEnd: `${endH}:00` },
        fsrsCards: [{ id: 'c1', due: Date.now() - 1000, tags: ['array'] }]
      };
      if (typeof cb === 'function') cb(data);
      return Promise.resolve(data);
    });
    await worker.checkDueCards();
    expect(chrome.tabs.query).not.toHaveBeenCalled();
  });

  it('handles tag grouping for due cards with untagged cards', async () => {
    (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb?: any) => {
      const data = {
        notificationSettings: { enabled: true },
        fsrsCards: [
          { id: 'c1', due: Date.now() - 1000, tags: [] },
          { id: 'c2', due: Date.now() - 2000, tags: ['hash'] }
        ]
      };
      if (typeof cb === 'function') cb(data);
      return Promise.resolve(data);
    });
    await worker.checkDueCards();
    expect(chrome.tabs.query).toHaveBeenCalled();
  });

  // ─── createSystemReviewNotification ───────────────────────────────────
  it('creates system review notification', () => {
    worker.createSystemReviewNotification(2, { priority: '2' }, '2 patterns due');
    expect(chrome.notifications.clear).toHaveBeenCalledWith('algo-review-notification', expect.any(Function));
  });

  // ─── handleWeeklySummary ──────────────────────────────────────────────
  it('generates weekly summary digest notification', async () => {
    await worker.handleWeeklySummary(true);
    expect(chrome.notifications.clear).toHaveBeenCalledWith('algo-weekly-summary', expect.any(Function));
  });

  it('skips weekly summary when disabled and not forced', async () => {
    (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb?: any) => {
      const data = { weeklySummaryEnabled: false, fsrsActivity: {}, fsrsCards: [] };
      if (typeof cb === 'function') cb(data);
      return Promise.resolve(data);
    });
    await worker.handleWeeklySummary(false);
    expect(chrome.notifications.clear).not.toHaveBeenCalled();
  });

  it('handles weekly summary with previous week activity comparison', async () => {
    const activity: Record<string, number> = {};
    const today = new Date();
    for (let i = 0; i < 14; i++) {
      const d = new Date(today);
      d.setDate(d.getDate() - i);
      const key = new Date(d.getTime() - (d.getTimezoneOffset() * 60000)).toISOString().split('T')[0];
      activity[key] = i < 7 ? 5 : 3;
    }
    (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb?: any) => {
      const data = { weeklySummaryEnabled: true, fsrsActivity: activity, fsrsCards: [{ id: 'c1', due: Date.now() + 86400000, tags: [] }] };
      if (typeof cb === 'function') cb(data);
      return Promise.resolve(data);
    });
    await worker.handleWeeklySummary(true);
    expect(chrome.notifications.clear).toHaveBeenCalledWith('algo-weekly-summary', expect.any(Function));
  });

  // ─── handleDailyNudge ─────────────────────────────────────────────────
  it('sends daily nudge when no reviews today', async () => {
    (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb?: any) => {
      const data = { fsrsActivity: {}, notificationSettings: { enabled: true } };
      if (typeof cb === 'function') cb(data);
      return Promise.resolve(data);
    });
    await worker.handleDailyNudge();
    expect(chrome.notifications.create).toHaveBeenCalledWith('algo-daily-nudge', expect.anything(), expect.any(Function));
  });

  it('skips daily nudge when reviews have been done today', async () => {
    const today = new Date();
    const dateKey = new Date(today.getTime() - (today.getTimezoneOffset() * 60000)).toISOString().split('T')[0];
    (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb?: any) => {
      const data = { fsrsActivity: { [dateKey]: 5 }, notificationSettings: { enabled: true } };
      if (typeof cb === 'function') cb(data);
      return Promise.resolve(data);
    });
    await worker.handleDailyNudge();
    expect(chrome.notifications.create).not.toHaveBeenCalledWith('algo-daily-nudge', expect.anything(), expect.any(Function));
  });

  it('skips daily nudge when notifications are disabled', async () => {
    (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb?: any) => {
      const data = { notificationSettings: { enabled: false } };
      if (typeof cb === 'function') cb(data);
      return Promise.resolve(data);
    });
    await worker.handleDailyNudge();
    expect(chrome.notifications.create).not.toHaveBeenCalled();
  });

  it('shows active-streak title when yesterday had activity', async () => {
    const today = new Date();
    const yesterday = new Date(today.getTime() - 86400000);
    const yesterdayKey = new Date(yesterday.getTime() - (yesterday.getTimezoneOffset() * 60000)).toISOString().split('T')[0];
    (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb?: any) => {
      const data = { fsrsActivity: { [yesterdayKey]: 5 }, notificationSettings: { enabled: true } };
      if (typeof cb === 'function') cb(data);
      return Promise.resolve(data);
    });
    await worker.handleDailyNudge();
    expect(chrome.notifications.create).toHaveBeenCalledWith(
      'algo-daily-nudge',
      expect.objectContaining({ title: '🔥 Keep Your Streak Alive!' }),
      expect.any(Function)
    );
  });

  it('shows new-streak title when streak has ended (no recent activity)', async () => {
    const today = new Date();
    const threeDaysAgo = new Date(today.getTime() - 3 * 86400000);
    const threeDaysAgoKey = new Date(threeDaysAgo.getTime() - (threeDaysAgo.getTimezoneOffset() * 60000)).toISOString().split('T')[0];
    (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb?: any) => {
      const data = { fsrsActivity: { [threeDaysAgoKey]: 5 }, notificationSettings: { enabled: true } };
      if (typeof cb === 'function') cb(data);
      return Promise.resolve(data);
    });
    await worker.handleDailyNudge();
    expect(chrome.notifications.create).toHaveBeenCalledWith(
      'algo-daily-nudge',
      expect.objectContaining({ title: '🚀 Start a New Streak Today!' }),
      expect.any(Function)
    );
  });

  it('shows new-streak title for new user with no activity history', async () => {
    (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb?: any) => {
      const data = { fsrsActivity: {}, notificationSettings: { enabled: true } };
      if (typeof cb === 'function') cb(data);
      return Promise.resolve(data);
    });
    await worker.handleDailyNudge();
    expect(chrome.notifications.create).toHaveBeenCalledWith(
      'algo-daily-nudge',
      expect.objectContaining({ title: '🚀 Start a New Streak Today!' }),
      expect.any(Function)
    );
  });

  it('correctly detects active streak at day boundary (only yesterday active)', async () => {
    const today = new Date();
    const yesterday = new Date(today.getTime() - 86400000);
    const yesterdayKey = new Date(yesterday.getTime() - (yesterday.getTimezoneOffset() * 60000)).toISOString().split('T')[0];
    const twoDaysAgo = new Date(today.getTime() - 2 * 86400000);
    const twoDaysAgoKey = new Date(twoDaysAgo.getTime() - (twoDaysAgo.getTimezoneOffset() * 60000)).toISOString().split('T')[0];
    (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb?: any) => {
      const data = { fsrsActivity: { [twoDaysAgoKey]: 3, [yesterdayKey]: 3 }, notificationSettings: { enabled: true } };
      if (typeof cb === 'function') cb(data);
      return Promise.resolve(data);
    });
    await worker.handleDailyNudge();
    expect(chrome.notifications.create).toHaveBeenCalledWith(
      'algo-daily-nudge',
      expect.objectContaining({ title: '🔥 Keep Your Streak Alive!' }),
      expect.any(Function)
    );
  });

  // ─── showTestNotification ─────────────────────────────────────────────
  it('shows test notification in active matching tab', async () => {
    await worker.showTestNotification();
    expect(chrome.tabs.query).toHaveBeenCalled();
  });

  it('falls back to system notification for non-matching tab', async () => {
    (chrome.tabs.query as jest.Mock).mockImplementation((query: any, cb: any) => {
      cb([{ id: 102, url: 'https://example.com' }]);
    });
    const spy = jest.spyOn(worker, 'createSystemTestNotification');
    await worker.showTestNotification();
    expect(spy).toHaveBeenCalled();
  });

  it('falls back to system notification when no tabs available', async () => {
    (chrome.tabs.query as jest.Mock).mockImplementation((query: any, cb: any) => { cb([]); });
    const spy = jest.spyOn(worker, 'createSystemTestNotification');
    await worker.showTestNotification();
    expect(spy).toHaveBeenCalled();
  });

  it('falls back to system notification when tab sendMessage fails', async () => {
    (chrome.tabs.sendMessage as jest.Mock).mockImplementation((tabId: any, msg: any, cb: any) => {
      if (typeof cb === 'function') cb(null);
    });
    const spy = jest.spyOn(worker, 'createSystemTestNotification');
    await worker.showTestNotification();
    expect(spy).toHaveBeenCalled();
  });

  // ─── createSystemTestNotification ─────────────────────────────────────
  it('creates system test notification', () => {
    worker.createSystemTestNotification({ frequency: '30', priority: '2' });
    expect(chrome.notifications.clear).toHaveBeenCalledWith('algo-test-notification', expect.any(Function));
  });

  // ─── handleNotificationClicked ────────────────────────────────────────
  it('opens popup on review notification click', () => {
    worker.handleNotificationClicked('algo-review-notification');
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: expect.stringContaining('popup.html') });
  });

  it('opens summary page on weekly summary notification click', () => {
    worker.handleNotificationClicked('algo-weekly-summary');
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: expect.stringContaining('summary.html') });
  });

  it('opens pomodoro page on pomodoro-complete notification click', () => {
    worker.handleNotificationClicked('pomodoro-complete');
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: expect.stringContaining('pomodoro.html') });
  });

  it('opens popup on daily nudge notification click', () => {
    worker.handleNotificationClicked('algo-daily-nudge');
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: expect.stringContaining('popup.html') });
  });

  // ─── handleMessage ────────────────────────────────────────────────────
  it('handles open_fullscreen_editor message', () => {
    const sendResponse = jest.fn();
    worker.handleMessage({ action: 'open_fullscreen_editor', url: 'https://algo.monster/problem' }, {} as any, sendResponse);
    expect(chrome.tabs.create).toHaveBeenCalled();
    expect(sendResponse).toHaveBeenCalledWith({ success: true });
  });

  it('handles open_fullscreen_editor with cardId', () => {
    const sendResponse = jest.fn();
    worker.handleMessage({ action: 'open_fullscreen_editor', url: 'https://algo.monster/problem', cardId: 'c1' }, {} as any, sendResponse);
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: expect.stringContaining('cardId=c1') });
  });

  it('handles open_fullscreen_editor with isDraft flag', () => {
    const sendResponse = jest.fn();
    worker.handleMessage({ action: 'open_fullscreen_editor', url: 'https://algo.monster/problem', isDraft: true }, {} as any, sendResponse);
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: expect.stringContaining('mode=draft') });
    expect(sendResponse).toHaveBeenCalledWith({ success: true });
  });

  it('handles open_fullscreen_editor with draftKey parameter', () => {
    const sendResponse = jest.fn();
    worker.handleMessage(
      {
        action: 'open_fullscreen_editor',
        url: 'https://algo.monster/problem',
        isDraft: true,
        draftKey: 'https://algo.monster/problem::__new__'
      },
      {} as any,
      sendResponse
    );
    expect(chrome.tabs.create).toHaveBeenCalledWith({
      url: expect.stringContaining('draftKey=https%3A%2F%2Falgo.monster%2Fproblem%3A%3A__new__')
    });
    expect(sendResponse).toHaveBeenCalledWith({ success: true });
  });

  it('handles test_notification message', () => {
    const sendResponse = jest.fn();
    const spy = jest.spyOn(worker, 'showTestNotification').mockResolvedValue(undefined);
    const result = worker.handleMessage({ action: 'test_notification' }, {} as any, sendResponse);
    expect(result).toBe(true);
  });

  it('handles snooze_notification message', () => {
    const sendResponse = jest.fn();
    const result = worker.handleMessage({ action: 'snooze_notification', minutes: 15 }, {} as any, sendResponse);
    expect(chrome.alarms.create).toHaveBeenCalledWith('snoozeFsrsReviews', { delayInMinutes: 15 });
    expect(sendResponse).toHaveBeenCalledWith({ success: true });
    expect(result).toBe(true);
  });

  it('handles snooze_notification with default minutes', () => {
    const sendResponse = jest.fn();
    worker.handleMessage({ action: 'snooze_notification' }, {} as any, sendResponse);
    expect(chrome.alarms.create).toHaveBeenCalledWith('snoozeFsrsReviews', expect.anything());
  });

  it('handles toggle_weekly_summary message', () => {
    const sendResponse = jest.fn();
    jest.spyOn(worker, 'setupWeeklySummaryAlarm').mockResolvedValue(undefined);
    const result = worker.handleMessage({ action: 'toggle_weekly_summary' }, {} as any, sendResponse);
    expect(result).toBe(true);
  });

  it('handles test_summary_notification message', () => {
    const sendResponse = jest.fn();
    jest.spyOn(worker, 'handleWeeklySummary').mockResolvedValue(undefined);
    const result = worker.handleMessage({ action: 'test_summary_notification' }, {} as any, sendResponse);
    expect(result).toBe(true);
  });

  it('handles pomodoro_action message', () => {
    const sendResponse = jest.fn();
    jest.spyOn(worker, 'handlePomodoroAction').mockResolvedValue(undefined);
    const result = worker.handleMessage({
      action: 'pomodoro_action',
      payload: { command: 'start', state: { state: 'running', phase: 'focus', targetEndTime: Date.now() + 60000, currentSession: 1 } }
    }, {} as any, sendResponse);
    expect(result).toBe(true);
  });

  // ─── resumePomodoroBackground ─────────────────────────────────────────
  it('resumes pomodoro tick on startup when state is running', async () => {
    (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb?: any) => {
      const data = { pomodoroState: { state: 'running', phase: 'focus', targetEndTime: Date.now() + 60000, currentSession: 1 } };
      if (typeof cb === 'function') cb(data);
      return Promise.resolve(data);
    });
    const spy = jest.spyOn(worker, 'startPomodoroTick');
    await worker.resumePomodoroBackground();
    expect(spy).toHaveBeenCalled();
  });

  it('does not resume pomodoro tick when state is idle', async () => {
    (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb?: any) => {
      const data = { pomodoroState: { state: 'idle' } };
      if (typeof cb === 'function') cb(data);
      return Promise.resolve(data);
    });
    const spy = jest.spyOn(worker, 'startPomodoroTick');
    await worker.resumePomodoroBackground();
    expect(spy).not.toHaveBeenCalled();
  });

  // ─── handlePomodoroAction ─────────────────────────────────────────────
  it('starts pomodoro and creates alarm on start command', async () => {
    const spy = jest.spyOn(worker, 'startPomodoroTick');
    await worker.handlePomodoroAction({
      command: 'start',
      state: { state: 'running', phase: 'focus', targetEndTime: Date.now() + 60000, currentSession: 1 }
    });
    expect(spy).toHaveBeenCalled();
    expect(chrome.alarms.create).toHaveBeenCalledWith('pomodoroEnd', expect.anything());
  });

  it('resumes pomodoro on resume command', async () => {
    const spy = jest.spyOn(worker, 'startPomodoroTick');
    await worker.handlePomodoroAction({
      command: 'resume',
      state: { state: 'running', phase: 'focus', targetEndTime: Date.now() + 60000, currentSession: 1 }
    });
    expect(spy).toHaveBeenCalled();
  });

  it('pauses pomodoro on pause command', async () => {
    const spy = jest.spyOn(worker, 'stopPomodoroTick');
    await worker.handlePomodoroAction({
      command: 'pause',
      state: { state: 'paused', phase: 'focus', targetEndTime: Date.now() + 60000, currentSession: 1 }
    });
    expect(spy).toHaveBeenCalled();
    expect(chrome.action.setBadgeBackgroundColor).toHaveBeenCalledWith({ color: '#95a5a6' });
    expect(chrome.action.setTitle).toHaveBeenCalledWith({ title: 'AlgoRecall (Paused)' });
  });

  it('resets pomodoro on reset command', async () => {
    (chrome.storage.local.get as any).mockImplementation((keys: any, cb?: any) => {
      const data = { fsrsCards: [] };
      if (typeof cb === 'function') cb(data);
      return Promise.resolve(data);
    });
    const spy = jest.spyOn(worker, 'stopPomodoroTick');
    await worker.handlePomodoroAction({
      command: 'reset',
      state: { state: 'idle', phase: 'focus', targetEndTime: 0, currentSession: 1 }
    });
    expect(spy).toHaveBeenCalled();
    expect(chrome.action.setBadgeText).toHaveBeenCalledWith({ text: '' });
    expect(chrome.action.setTitle).toHaveBeenCalledWith({ title: 'AlgoRecall Dashboard' });
  });

  it('skips pomodoro on skip command', async () => {
    (chrome.storage.local.get as any).mockImplementation((keys: any, cb?: any) => {
      const data = { fsrsCards: [] };
      if (typeof cb === 'function') cb(data);
      return Promise.resolve(data);
    });
    await worker.handlePomodoroAction({
      command: 'skip',
      state: { state: 'idle', phase: 'shortBreak', targetEndTime: 0, currentSession: 2 }
    });
    expect(chrome.action.setBadgeText).toHaveBeenCalledWith({ text: '' });
  });

  // ─── startPomodoroTick / stopPomodoroTick ─────────────────────────────
  it('starts tick and updates badge text', () => {
    worker.startPomodoroTick({ state: 'running', phase: 'focus', targetEndTime: Date.now() + 120000, currentSession: 1 });
    expect(chrome.action.setBadgeText).toHaveBeenCalled();
    expect(chrome.action.setBadgeBackgroundColor).toHaveBeenCalledWith({ color: '#e74c3c' });
    worker.stopPomodoroTick();
  });

  it('uses green badge color for break phase', () => {
    worker.startPomodoroTick({ state: 'running', phase: 'shortBreak', targetEndTime: Date.now() + 60000, currentSession: 1 });
    expect(chrome.action.setBadgeBackgroundColor).toHaveBeenCalledWith({ color: '#2ecc71' });
    worker.stopPomodoroTick();
  });

  it('stops tick when time remaining is 0', () => {
    worker.startPomodoroTick({ state: 'running', phase: 'focus', targetEndTime: Date.now() - 1000, currentSession: 1 });
    const spy = jest.spyOn(worker, 'stopPomodoroTick');
    jest.advanceTimersByTime(1100);
    expect(spy).toHaveBeenCalled();
  });

  it('stopPomodoroTick clears interval', () => {
    worker.startPomodoroTick({ state: 'running', phase: 'focus', targetEndTime: Date.now() + 60000, currentSession: 1 });
    worker.stopPomodoroTick();
    expect((worker as any).pomodoroIntervalId).toBeNull();
  });

  // ─── handlePomodoroEnd ────────────────────────────────────────────────
  it('handles pomodoro end for focus phase transitioning to short break', async () => {
    (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb?: any) => {
      const data = {
        pomodoroState: { state: 'running', phase: 'focus', targetEndTime: Date.now() - 1000, currentSession: 1 },
        pomodoroSettings: { focusDuration: 25, shortBreakDuration: 5, longBreakDuration: 15, sessionsBeforeLongBreak: 4 },
        pomodoroStats: { sessionsToday: 0, focusMinutesToday: 0, lastDate: new Date().toLocaleDateString() }
      };
      if (typeof cb === 'function') cb(data);
      return Promise.resolve(data);
    });
    await worker.handlePomodoroEnd();
    expect(chrome.storage.local.set).toHaveBeenCalled();
    expect(chrome.notifications.create).toHaveBeenCalledWith('pomodoro-complete', expect.anything(), expect.any(Function));
  });

  it('transitions to long break when session limit reached', async () => {
    (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb?: any) => {
      const data = {
        pomodoroState: { state: 'running', phase: 'focus', targetEndTime: Date.now() - 1000, currentSession: 4 },
        pomodoroSettings: { focusDuration: 25, shortBreakDuration: 5, longBreakDuration: 15, sessionsBeforeLongBreak: 4 },
        pomodoroStats: { sessionsToday: 3, focusMinutesToday: 75, lastDate: new Date().toLocaleDateString() }
      };
      if (typeof cb === 'function') cb(data);
      return Promise.resolve(data);
    });
    await worker.handlePomodoroEnd();
    const setCall = (chrome.storage.local.set as jest.Mock).mock.calls[0][0] as any;
    expect(setCall.pomodoroState.phase).toBe('longBreak');
  });

  it('transitions from short break to focus and increments session', async () => {
    (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb?: any) => {
      const data = {
        pomodoroState: { state: 'running', phase: 'shortBreak', targetEndTime: Date.now() - 1000, currentSession: 2 },
        pomodoroSettings: { focusDuration: 25, shortBreakDuration: 5, longBreakDuration: 15, sessionsBeforeLongBreak: 4 },
        pomodoroStats: { sessionsToday: 2, focusMinutesToday: 50, lastDate: new Date().toLocaleDateString() }
      };
      if (typeof cb === 'function') cb(data);
      return Promise.resolve(data);
    });
    await worker.handlePomodoroEnd();
    const setCall = (chrome.storage.local.set as jest.Mock).mock.calls[0][0] as any;
    expect(setCall.pomodoroState.phase).toBe('focus');
    expect(setCall.pomodoroState.currentSession).toBe(3);
  });

  it('transitions from long break to focus and resets session to 1', async () => {
    (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb?: any) => {
      const data = {
        pomodoroState: { state: 'running', phase: 'longBreak', targetEndTime: Date.now() - 1000, currentSession: 4 },
        pomodoroStats: { sessionsToday: 4, focusMinutesToday: 100, lastDate: new Date().toLocaleDateString() }
      };
      if (typeof cb === 'function') cb(data);
      return Promise.resolve(data);
    });
    await worker.handlePomodoroEnd();
    const setCall = (chrome.storage.local.set as jest.Mock).mock.calls[0][0] as any;
    expect(setCall.pomodoroState.phase).toBe('focus');
    expect(setCall.pomodoroState.currentSession).toBe(1);
  });

  it('returns early if pomodoro state is not running', async () => {
    (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb?: any) => {
      const data = { pomodoroState: { state: 'idle' } };
      if (typeof cb === 'function') cb(data);
      return Promise.resolve(data);
    });
    await worker.handlePomodoroEnd();
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
  });

  it('resets daily stats when date changes', async () => {
    (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb?: any) => {
      const data = {
        pomodoroState: { state: 'running', phase: 'focus', targetEndTime: Date.now() - 1000, currentSession: 1 },
        pomodoroStats: { sessionsToday: 5, focusMinutesToday: 125, lastDate: 'yesterday' }
      };
      if (typeof cb === 'function') cb(data);
      return Promise.resolve(data);
    });
    await worker.handlePomodoroEnd();
    const setCall = (chrome.storage.local.set as jest.Mock).mock.calls[0][0] as any;
    expect(setCall.pomodoroStats.sessionsToday).toBe(1); // reset + 1 for this session
  });
  describe('Background Service Worker - Error Boundaries and Fallbacks', () => {
  let worker: BackgroundServiceWorker;

  beforeEach(() => {
    jest.clearAllMocks();
    worker = new BackgroundServiceWorker();
  });

  it('safely handles global onerror and recursive logging failures', () => {
    const mockError = new Error('Test Error');
    const spyWarn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const origError = console.error;
    
    // Mock Logger (since it is imported from the original source)
    const Logger = require('../../../features/common/logger').Logger;
    const origLoggerError = Logger.error;

    Logger.error = jest.fn(() => { throw new Error('Logger broke'); });

    // Test recursive logging failure
    expect(() => {
      if ((global as any).onerror) {
        (global as any).onerror('message', 'source', 1, 1, mockError);
      }
    }).not.toThrow();
    
    expect(spyWarn).toHaveBeenCalled();

    Logger.error = origLoggerError;
    spyWarn.mockRestore();
  });

  it('safely handles global onunhandledrejection and recursive logging failures', () => {
    const mockReason = new Error('Rejection');
    const spyWarn = jest.spyOn(console, 'warn').mockImplementation(() => {});

    const Logger = require('../../../features/common/logger').Logger;
    const origLoggerError = Logger.error;

    Logger.error = jest.fn(() => { throw new Error('Logger broke'); });

    // Test recursive logging failure
    expect(() => {
      if ((global as any).onunhandledrejection) {
        (global as any).onunhandledrejection({ reason: mockReason } as any);
      }
    }).not.toThrow();
    
    expect(spyWarn).toHaveBeenCalled();

    Logger.error = origLoggerError;
    spyWarn.mockRestore();
  });

  it('safely handles storage set error in notifyDueCards', async () => {
    const cards = [ { id: 'c1', due: Date.now() - 1000 } ];
    (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb?: any) => {
      if (typeof cb === 'function') cb({ fsrsCards: cards, fsrsConfig: {} });
      return Promise.resolve({ fsrsCards: cards, fsrsConfig: {} });
    });

    (chrome.storage.local.set as jest.Mock).mockImplementation((data: any, cb?: any) => {
      // simulate an error throwing
      if (typeof cb === 'function') {
         cb(null); // this triggers a TypeError when the callback expects none
      }
    });

    // We make sure it doesn't crash the background worker
    await expect(worker.checkDueCards()).resolves.not.toThrow();
  });

  describe('Usability Audit Fixes (UA-024, UA-029)', () => {
    it('UA-024: updates action badge with due cards count when pomodoro is idle', async () => {
      const dueCards = [
        { id: 'c1', due: Date.now() - 5000 },
        { id: 'c2', due: Date.now() - 10000 }
      ];
      (chrome.storage.local.get as any).mockImplementation((keys: any, cb?: any) => {
        const data = { fsrsCards: dueCards };
        if (typeof cb === 'function') cb(data);
        return Promise.resolve(data);
      });

      const dueCount = await worker.updateDueCardsBadge();
      expect(dueCount).toBe(2);
      expect(chrome.action.setBadgeText).toHaveBeenCalledWith({ text: '2' });
      expect(chrome.action.setBadgeBackgroundColor).toHaveBeenCalledWith({ color: '#1a73e8' });

      // When 0 cards are due
      (chrome.storage.local.get as any).mockImplementation((keys: any, cb?: any) => {
        const data = { fsrsCards: [] };
        if (typeof cb === 'function') cb(data);
        return Promise.resolve(data);
      });
      const zeroCount = await worker.updateDueCardsBadge();
      expect(zeroCount).toBe(0);
      expect(chrome.action.setBadgeText).toHaveBeenCalledWith({ text: '' });

      // When user disabled pinned icon due badge in notification settings
      (chrome.storage.local.get as any).mockImplementation((keys: any, cb?: any) => {
        const data = {
          fsrsCards: dueCards,
          notificationSettings: { badgeEnabled: false }
        };
        if (typeof cb === 'function') cb(data);
        return Promise.resolve(data);
      });
      const disabledCount = await worker.updateDueCardsBadge();
      expect(disabledCount).toBe(0);
      expect(chrome.action.setBadgeText).toHaveBeenCalledWith({ text: '' });
      expect(chrome.action.setTitle).toHaveBeenCalledWith({ title: 'AlgoRecall Dashboard' });
    });

    it('updates badge when notificationSettings storage changes', async () => {
      const updateBadgeSpy = jest.spyOn(worker, 'updateDueCardsBadge').mockResolvedValue(0);
      await worker.handleStorageChanged(
        { notificationSettings: { oldValue: { badgeEnabled: true }, newValue: { badgeEnabled: false } } as any },
        'local'
      );
      expect(updateBadgeSpy).toHaveBeenCalled();
    });

    it('UA-029: handles check_due_cards_now message action', async () => {
      const sendResponse = jest.fn();
      jest.spyOn(worker, 'checkDueCards').mockResolvedValue(undefined);
      jest.spyOn(worker, 'updateDueCardsBadge').mockResolvedValue(1);

      const handled = worker.handleMessage({ action: 'check_due_cards_now' }, {} as any, sendResponse);
      expect(handled).toBe(true);

      // flush promise microtasks
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      expect(sendResponse).toHaveBeenCalledWith(expect.objectContaining({ success: true, dueCount: 1 }));
    });
  });

  describe('Optimal retrievability window notifications (TASK-019)', () => {
    it('includes optimal 80-92% recall window count in checkDueCards notification message', async () => {
      const now = Date.now();
      const tenDaysMs = 10 * 24 * 60 * 60 * 1000;
      const optimalCard = {
        id: 'opt-1',
        problemTitle: 'Optimal Card',
        problemUrl: 'https://leetcode.com/problems/opt-1',
        due: now - 1000,
        stability: 10,
        difficulty: 5,
        elapsed_days: 10,
        scheduled_days: 10,
        learning_steps: 0,
        reps: 2,
        lapses: 0,
        state: 2,
        last_review: now - tenDaysMs,
        tags: ['dp'],
        historyLog: [{ rating: 3, date: now - tenDaysMs }]
      };

      (chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb?: any) => {
        const data = {
          notificationSettings: { enabled: true, frequency: '30', priority: '2', requireInteraction: true },
          fsrsCards: [optimalCard],
          whitelistedWebsites: [{ domain: 'algo.monster' }]
        };
        if (typeof cb === 'function') cb(data);
        return Promise.resolve(data);
      });

      await worker.checkDueCards('manual');
      expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(
        101,
        expect.objectContaining({
          action: 'show_custom_notification',
          message: expect.stringContaining('1 in optimal 80–92% recall window')
        }),
        expect.any(Function)
      );
    });
  });

  describe('syncDynamicContentScripts (missing site-* recovery)', () => {
    it('registers missing site-* content scripts for non-default whitelisted sites with host permission', async () => {
      const registerContentScripts = jest.fn((_scripts?: unknown) => Promise.resolve());
      const updateContentScripts = jest.fn(() => Promise.resolve());
      const getRegisteredContentScripts = jest.fn(() => Promise.resolve([]));

      (chrome as any).scripting = {
        getRegisteredContentScripts,
        registerContentScripts,
        updateContentScripts
      };
      (chrome as any).permissions = {
        contains: jest.fn((_opts: any, cb?: (granted: boolean) => void) => {
          if (typeof cb === 'function') cb(true);
          return Promise.resolve(true);
        })
      };
      (chrome.storage.local.get as jest.Mock).mockImplementation((_keys: any, cb?: any) => {
        const data = {
          whitelistedWebsites: [
            { domain: 'algo.monster', isDefault: true },
            { domain: 'algomaster.io', isDefault: false }
          ]
        };
        if (typeof cb === 'function') cb(data);
        return Promise.resolve(data);
      });

      await worker.syncDynamicContentScripts();

      expect(registerContentScripts).toHaveBeenCalledWith([
        expect.objectContaining({
          id: 'site-algomaster-io',
          matches: ['*://*.algomaster.io/*'],
          js: ['features/common/marked.min.js', 'dist/fsrsScheduler.bundle.js', 'content/content.js'],
          css: ['features/highlighter/style.css'],
          runAt: 'document_idle',
          allFrames: true
        })
      ]);
    });

    it('skips registering site-* scripts when host permission is missing', async () => {
      const registerContentScripts = jest.fn((_scripts?: unknown) => Promise.resolve());
      (chrome as any).scripting = {
        getRegisteredContentScripts: jest.fn(() => Promise.resolve([])),
        registerContentScripts,
        updateContentScripts: jest.fn(() => Promise.resolve())
      };
      (chrome as any).permissions = {
        contains: jest.fn((_opts: any, cb?: (granted: boolean) => void) => {
          if (typeof cb === 'function') cb(false);
          return Promise.resolve(false);
        })
      };
      (chrome.storage.local.get as jest.Mock).mockImplementation((_keys: any, cb?: any) => {
        const data = {
          whitelistedWebsites: [{ domain: 'algomaster.io', isDefault: false }]
        };
        if (typeof cb === 'function') cb(data);
        return Promise.resolve(data);
      });

      await worker.syncDynamicContentScripts();

      expect(registerContentScripts).not.toHaveBeenCalled();
    });
  });

  describe('checkTabMissingSitePermission (toolbar badge + notification)', () => {
    it('sets per-tab ! badge and sends notification when tab visits custom whitelisted site without host permission', async () => {
      (chrome as any).permissions = {
        contains: jest.fn((_opts: any, cb?: (granted: boolean) => void) => {
          if (typeof cb === 'function') cb(false);
          return Promise.resolve(false);
        })
      };
      (chrome.storage.local.get as jest.Mock).mockImplementation((_keys: any, cb?: any) => {
        const data = {
          whitelistedWebsites: [{ domain: 'algomaster.io', isDefault: false }]
        };
        if (typeof cb === 'function') cb(data);
        return Promise.resolve(data);
      });

      await worker.checkTabMissingSitePermission(77, 'https://algomaster.io/learn/dsa/lca');

      expect(chrome.action.setBadgeText).toHaveBeenCalledWith({ text: '!', tabId: 77 });
      expect(chrome.action.setBadgeBackgroundColor).toHaveBeenCalledWith({ color: '#f59e0b', tabId: 77 });
      expect(chrome.notifications.create).toHaveBeenCalledWith(
        'algo-missing-perm-algomaster.io',
        expect.objectContaining({
          title: 'AlgoRecall: Permission Needed',
          message: expect.stringContaining('algomaster.io')
        }),
        expect.any(Function)
      );
    });

    it('opens websites.html when missing-permission notification is clicked', () => {
      worker.handleNotificationClicked('algo-missing-perm-algomaster.io');
      expect(chrome.tabs.create).toHaveBeenCalledWith({
        url: expect.stringContaining('features/common/websites/websites.html')
      });
    });

    it('registers script and injects into open tabs when permissions.onAdded fires', async () => {
      const registerContentScripts = jest.fn((_scripts?: unknown) => Promise.resolve());
      const executeScript = jest.fn((_opts?: unknown) => Promise.resolve([]));
      const insertCSS = jest.fn((_opts?: unknown) => Promise.resolve());

      (chrome as any).scripting = {
        getRegisteredContentScripts: jest.fn(() => Promise.resolve([])),
        registerContentScripts,
        updateContentScripts: jest.fn(() => Promise.resolve()),
        executeScript,
        insertCSS
      };
      (chrome as any).permissions = {
        contains: jest.fn((_opts: any, cb?: (granted: boolean) => void) => {
          if (typeof cb === 'function') cb(true);
          return Promise.resolve(true);
        })
      };
      (chrome as any).tabs = {
        ...(chrome as any).tabs,
        query: jest.fn((_q: any, cb?: (tabs: any[]) => void) => {
          const tabs = [{ id: 88, url: 'https://algomaster.io/learn/dsa/lca' }];
          if (typeof cb === 'function') cb(tabs);
          return Promise.resolve(tabs);
        })
      };
      (chrome.storage.local.get as jest.Mock).mockImplementation((_keys: any, cb?: any) => {
        const data = {
          whitelistedWebsites: [{ domain: 'algomaster.io', isDefault: false }]
        };
        if (typeof cb === 'function') cb(data);
        return Promise.resolve(data);
      });

      await worker.handlePermissionsAdded({ origins: ['*://*.algomaster.io/*'] });

      expect(registerContentScripts).toHaveBeenCalled();
      expect(insertCSS).toHaveBeenCalledWith(
        expect.objectContaining({ target: { tabId: 88, allFrames: true } })
      );
      expect(executeScript).toHaveBeenCalledWith(
        expect.objectContaining({ target: { tabId: 88, allFrames: true } })
      );
      expect(chrome.action.setBadgeText).toHaveBeenCalledWith({ text: '', tabId: 88 });
    });
  });
});
});

