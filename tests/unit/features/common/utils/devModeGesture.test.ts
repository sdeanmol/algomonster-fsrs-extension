import { describe, it, expect, jest, afterEach } from '@jest/globals';
import { BROWSER_CONFIG } from '@common/browserConfig';
import {
    createDevModeGestureTracker,
    DEV_MODE_GESTURE_CLICKS,
    DEV_MODE_GESTURE_WINDOW_MS,
    isDeveloperModeAvailable
} from '@common/utils/devModeGesture';

describe('devModeGesture', () => {
    const originalIsDevBuild = BROWSER_CONFIG.isDevBuild;

    afterEach(() => {
        (BROWSER_CONFIG as { isDevBuild: boolean }).isDevBuild = originalIsDevBuild;
    });

    describe('isDeveloperModeAvailable', () => {
        it('returns true in development builds without any unlock gesture', () => {
            (BROWSER_CONFIG as { isDevBuild: boolean }).isDevBuild = true;
            expect(isDeveloperModeAvailable(false)).toBe(true);
            expect(isDeveloperModeAvailable(undefined)).toBe(true);
        });

        it('returns false in production builds by default and true only when unlocked', () => {
            (BROWSER_CONFIG as { isDevBuild: boolean }).isDevBuild = false;
            expect(isDeveloperModeAvailable(false)).toBe(false);
            expect(isDeveloperModeAvailable(undefined)).toBe(false);
            expect(isDeveloperModeAvailable(true)).toBe(true);
        });
    });

    describe('createDevModeGestureTracker', () => {
        it('unlocks developer mode after 7 clicks within 3 seconds in production', () => {
            (BROWSER_CONFIG as { isDevBuild: boolean }).isDevBuild = false;
            let now = 1000;
            let unlocked = false;
            const hints: number[] = [];
            const onToggle = jest.fn((next: boolean) => {
                unlocked = next;
            });

            const handler = createDevModeGestureTracker({
                isUnlocked: () => unlocked,
                onHint: (remaining) => hints.push(remaining),
                onToggle,
                now: () => now
            });

            for (let i = 0; i < DEV_MODE_GESTURE_CLICKS - 1; i++) {
                now += 100;
                handler();
            }
            expect(onToggle).not.toHaveBeenCalled();
            expect(hints).toEqual([2, 1]);

            now += 100;
            handler();
            expect(onToggle).toHaveBeenCalledWith(true);
            expect(unlocked).toBe(true);

            // Performing the 7-click gesture again hides developer mode
            for (let i = 0; i < DEV_MODE_GESTURE_CLICKS; i++) {
                now += 100;
                handler();
            }
            expect(onToggle).toHaveBeenLastCalledWith(false);
            expect(unlocked).toBe(false);
        });

        it('resets click sequence if time window expires', () => {
            (BROWSER_CONFIG as { isDevBuild: boolean }).isDevBuild = false;
            let now = 1000;
            const onToggle = jest.fn();

            const handler = createDevModeGestureTracker({
                isUnlocked: () => false,
                onToggle,
                now: () => now
            });

            for (let i = 0; i < 5; i++) {
                now += 100;
                handler();
            }

            // Expire the 3-second window
            now += DEV_MODE_GESTURE_WINDOW_MS + 50;
            handler();
            handler();
            expect(onToggle).not.toHaveBeenCalled();
        });

        it('is a no-op in development builds', () => {
            (BROWSER_CONFIG as { isDevBuild: boolean }).isDevBuild = true;
            const onToggle = jest.fn();
            const handler = createDevModeGestureTracker({
                isUnlocked: () => false,
                onToggle
            });

            for (let i = 0; i < DEV_MODE_GESTURE_CLICKS; i++) {
                handler();
            }
            expect(onToggle).not.toHaveBeenCalled();
        });
    });
});
