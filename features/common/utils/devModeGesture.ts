import { BROWSER_CONFIG } from '../browserConfig';

export const DEV_MODE_GESTURE_CLICKS = 7;
export const DEV_MODE_GESTURE_WINDOW_MS = 3000;

/**
 * Returns true when Developer Mode UI should be visible:
 * - Always true in Webpack development builds (`--mode development`) without any gesture.
 * - In production builds, true only after the user unlocks it via the secret gesture.
 */
export function isDeveloperModeAvailable(developerModeUnlocked?: boolean): boolean {
    return BROWSER_CONFIG.isDevBuild || Boolean(developerModeUnlocked);
}

/**
 * Creates a click-sequence handler that unlocks or locks Developer Mode in production
 * when the user clicks the target brand element 7 times within 3 seconds.
 */
export function createDevModeGestureTracker(options: {
    isUnlocked: () => boolean;
    onToggle: (nextUnlocked: boolean) => void;
    onHint?: (remainingClicks: number) => void;
    now?: () => number;
}): () => void {
    let clickCount = 0;
    let firstClickTime = 0;
    const getNow = options.now || (() => Date.now());

    return () => {
        if (BROWSER_CONFIG.isDevBuild) return;

        const currentTime = getNow();
        if (clickCount === 0 || currentTime - firstClickTime > DEV_MODE_GESTURE_WINDOW_MS) {
            clickCount = 1;
            firstClickTime = currentTime;
            return;
        }

        clickCount += 1;
        const remaining = DEV_MODE_GESTURE_CLICKS - clickCount;

        if (remaining > 0) {
            if (!options.isUnlocked() && remaining <= 2) {
                options.onHint?.(remaining);
            }
            return;
        }

        clickCount = 0;
        firstClickTime = 0;
        options.onToggle(!options.isUnlocked());
    };
}
