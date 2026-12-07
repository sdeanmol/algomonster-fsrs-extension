/** @jsx h */
import { h, render } from 'preact';
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import {
    DeveloperPanel,
    FullExtensionSettings,
    SettingsApp
} from '../../../../features/common/settings/settings';
import { calculateStreaks } from '../../../../features/dashboard/popup/stats';
import { getStudyDayKey } from '../../../../features/tracker/utils/reviewUndo';

describe('MF-10 Settings Rollover, Limits & Sibling Burying UI + Stats Rollover', () => {
    let container: HTMLDivElement;

    beforeEach(() => {
        container = document.createElement('div');
        document.body.appendChild(container);
    });

    afterEach(() => {
        render(null, container);
        container.remove();
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    it('renders default rollover, sibling burying, and daily limit controls and triggers onUpdate', () => {
        const onUpdate = jest.fn<(updates: Partial<FullExtensionSettings>) => void>();

        render(
            <DeveloperPanel
                isActive={true}
                settings={{}}
                onUpdate={onUpdate}
            />,
            container
        );

        const buryToggle = container.querySelector('#toggle-bury-siblings') as HTMLInputElement;
        const rolloverSelect = container.querySelector('#select-day-rollover-hour') as HTMLSelectElement;
        const newLimitInput = container.querySelector('#input-daily-new-limit') as HTMLInputElement;
        const reviewLimitInput = container.querySelector('#input-daily-review-limit') as HTMLInputElement;

        expect(buryToggle).not.toBeNull();
        expect(buryToggle.checked).toBe(false);
        expect(rolloverSelect.value).toBe('4');
        expect(newLimitInput.value).toBe('');
        expect(reviewLimitInput.value).toBe('');

        buryToggle.checked = true;
        buryToggle.dispatchEvent(new Event('change', { bubbles: true }));
        expect(onUpdate).toHaveBeenCalledWith({ burySiblings: true });

        rolloverSelect.value = '6';
        rolloverSelect.dispatchEvent(new Event('change', { bubbles: true }));
        expect(onUpdate).toHaveBeenCalledWith({ dayRolloverHour: 6 });

        newLimitInput.value = '15';
        newLimitInput.dispatchEvent(new Event('input', { bubbles: true }));
        expect(onUpdate).toHaveBeenCalledWith({ dailyNewLimit: 15 });

        reviewLimitInput.value = '80';
        reviewLimitInput.dispatchEvent(new Event('input', { bubbles: true }));
        expect(onUpdate).toHaveBeenCalledWith({ dailyReviewLimit: 80 });

        newLimitInput.value = '';
        newLimitInput.dispatchEvent(new Event('input', { bubbles: true }));
        expect(onUpdate).toHaveBeenCalledWith({ dailyNewLimit: null });
    });

    it('persists rollover, sibling burying, and daily limits to mocked chrome.storage.local via SettingsApp', async () => {
        const setMock = jest.fn((_items: unknown, cb?: () => void) => {
            if (typeof cb === 'function') cb();
            return Promise.resolve();
        });

        (global as unknown as { chrome: unknown }).chrome = {
            storage: {
                local: {
                    get: jest.fn((_keys: unknown, cb?: (data: unknown) => void) => {
                        const data = {
                            extensionSettings: {
                                dayRolloverHour: 4,
                                burySiblings: false
                            },
                            notificationSettings: {},
                            fsrsCards: [],
                            debugLogs: []
                        };
                        if (typeof cb === 'function') cb(data);
                        return Promise.resolve(data);
                    }),
                    set: setMock
                },
                onChanged: {
                    addListener: jest.fn(),
                    removeListener: jest.fn()
                }
            },
            runtime: {
                sendMessage: jest.fn(),
                lastError: null
            }
        };

        render(<SettingsApp />, container);
        await new Promise((r) => setTimeout(r, 20));

        const buryToggle = container.querySelector('#toggle-bury-siblings') as HTMLInputElement;
        const rolloverSelect = container.querySelector('#select-day-rollover-hour') as HTMLSelectElement;
        const newLimitInput = container.querySelector('#input-daily-new-limit') as HTMLInputElement;

        buryToggle.checked = true;
        buryToggle.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 10));

        rolloverSelect.value = '5';
        rolloverSelect.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 10));

        newLimitInput.value = '12';
        newLimitInput.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 10));

        expect(setMock).toHaveBeenCalledWith(
            expect.objectContaining({
                extensionSettings: expect.objectContaining({
                    burySiblings: true,
                    dayRolloverHour: 5,
                    dailyNewLimit: 12
                })
            })
        );
    });

    it('uses 4 AM rollover in stats calculateStreaks so 03:59 AM still counts yesterday study day', () => {
        jest.useFakeTimers();
        jest.setSystemTime(new Date(2026, 11, 7, 3, 59, 0, 0));

        expect(getStudyDayKey(Date.now(), 4)).toBe('2026-12-06');

        const activity: Record<string, number> = {
            '2026-12-05': 3,
            '2026-12-06': 2
        };

        const streaks = calculateStreaks(activity, 4);
        expect(streaks.current).toBe(2);
        expect(streaks.longest).toBe(2);
    });
});
