import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { AlgoRecallOrchestrator } from '../../../content/content';

describe('AlgoRecallOrchestrator (Content Script)', () => {
  let orchestrator: AlgoRecallOrchestrator;

  beforeEach(() => {
    document.body.innerHTML = '';
    jest.useFakeTimers();

    // Stub window location hostname
    delete (window as any).location;
    (window as any).location = new URL('https://algo.monster/problems/two_sum');

    orchestrator = new AlgoRecallOrchestrator();
  });

  afterEach(() => {
    jest.useRealTimers();
    if (orchestrator && orchestrator.domObserver) {
      orchestrator.domObserver.disconnect();
    }
    document.body.innerHTML = '';
  });

  it('initializes components and verifies domain whitelisting during init()', async () => {
    const getSpy = jest.spyOn(chrome.storage.local, 'get').mockImplementation((keys: any, callback: any) => {
      callback({
        whitelistedWebsites: [{ domain: 'algo.monster' }],
        fsrsCards: [],
        theme: 'dark'
      });
    });

    await orchestrator.init();
    expect(getSpy).toHaveBeenCalled();
    expect(orchestrator.state.currentTheme).toBe('dark');
  });

  it('exits init early if host domain is not whitelisted', async () => {
    delete (window as any).location;
    (window as any).location = new URL('https://unsupported-domain.com/test');

    const trackerCreateSpy = jest.spyOn(orchestrator.tracker, 'createUI');

    jest.spyOn(chrome.storage.local, 'get').mockImplementation((keys: any, callback: any) => {
      callback({
        whitelistedWebsites: [{ domain: 'algo.monster' }]
      });
    });

    await orchestrator.init();
    expect(trackerCreateSpy).not.toHaveBeenCalled();
  });

  it('handles storage changes dynamically (theme, cards, params)', () => {
    orchestrator.handleStorageChanged({
      theme: { newValue: 'light' },
      fsrsCards: { newValue: [{ id: 'card-1' }] }
    }, 'local');

    expect(orchestrator.state.currentTheme).toBe('light');
    expect(orchestrator.state.cards.length).toBe(1);
  });

  it('handles incoming runtime messages (show_custom_notification)', () => {
    const notifierSpy = jest.spyOn(orchestrator.notifier, 'showPageNotification').mockImplementation(() => {});
    const sendResponse = jest.fn();

    orchestrator.handleMessage({
      action: 'show_custom_notification',
      title: 'Alarm',
      message: 'Time to review',
      type: 'review',
      count: 2
    }, {} as any, sendResponse);

    expect(notifierSpy).toHaveBeenCalledWith('Alarm', 'Time to review', 'review', 2);
    expect(sendResponse).toHaveBeenCalledWith({ success: true });
  });

  it('applies light/dark theme CSS classes to widgets', () => {
    const launcher = document.createElement('div');
    launcher.id = 'algo-fsrs-launcher';
    document.body.appendChild(launcher);

    orchestrator.state.currentTheme = 'light';
    orchestrator.applyThemeClass();

    expect(launcher.classList.contains('light-theme')).toBe(true);

    orchestrator.state.currentTheme = 'dark';
    orchestrator.applyThemeClass();
    expect(launcher.classList.contains('light-theme')).toBe(false);
  });

  it('handles malformed non-array whitelistedWebsites in init() without throwing', async () => {
    const trackerCreateSpy = jest.spyOn(orchestrator.tracker, 'createUI').mockImplementation(() => {});
    const highlighterCreateSpy = jest.spyOn(orchestrator.highlighter, 'createHighlighterUI').mockImplementation(() => {});

    jest.spyOn(chrome.storage.local, 'get').mockImplementation((_keys: any, callback: any) => {
      callback({
        whitelistedWebsites: { bad: true } as any,
        fsrsCards: []
      });
    });

    await expect(orchestrator.init()).resolves.toBeUndefined();
    expect(trackerCreateSpy).toHaveBeenCalled();
    expect(highlighterCreateSpy).toHaveBeenCalled();
  });

  it('destroy() disconnects domObserver and removes document, window, and chrome listeners', async () => {
    const docRemoveSpy = jest.spyOn(document, 'removeEventListener');
    const winRemoveSpy = jest.spyOn(window, 'removeEventListener');
    const storageRemoveSpy = jest.spyOn(chrome.storage.onChanged, 'removeListener');
    const runtimeRemoveSpy = jest.spyOn(chrome.runtime.onMessage, 'removeListener');

    jest.spyOn(chrome.storage.local, 'get').mockImplementation((_keys: any, callback: any) => {
      callback({
        whitelistedWebsites: [{ domain: 'algo.monster' }],
        fsrsCards: []
      });
    });

    await orchestrator.init();
    const disconnectSpy = jest.spyOn(orchestrator.domObserver!, 'disconnect');

    orchestrator.destroy();

    expect(disconnectSpy).toHaveBeenCalled();
    expect(orchestrator.domObserver).toBeNull();
    expect(docRemoveSpy).toHaveBeenCalledWith('click', expect.any(Function));
    expect(winRemoveSpy).toHaveBeenCalledWith('popstate', expect.any(Function));
    expect(storageRemoveSpy).toHaveBeenCalledWith(expect.any(Function));
    expect(runtimeRemoveSpy).toHaveBeenCalledWith(expect.any(Function));
  });

  it('calls destroy() when current domain is un-whitelisted via handleStorageChanged', async () => {
    jest.spyOn(chrome.storage.local, 'get').mockImplementation((_keys: any, callback: any) => {
      callback({
        whitelistedWebsites: [{ domain: 'algo.monster' }],
        fsrsCards: []
      });
    });

    await orchestrator.init();
    const destroySpy = jest.spyOn(orchestrator, 'destroy');

    orchestrator.handleStorageChanged({
      whitelistedWebsites: { newValue: [{ domain: 'leetcode.com' }] }
    }, 'local');

    expect(destroySpy).toHaveBeenCalledTimes(1);
  });
});
