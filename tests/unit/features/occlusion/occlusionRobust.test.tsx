/**
 * @file tests/unit/features/occlusion/occlusionRobust.test.tsx
 * @description Robust, high-signal unit tests for the Active-Recall 2D Occlusion Box:
 * geometry/clamping utilities, Preact component interactions & error containment,
 * Shadow DOM controller lifecycle, and popup #occlusion-btn integration.
 */

import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import {
    clampNumber,
    clampOcclusionRect,
    computeResizedRect,
    normalizeOcclusionSettings,
    ResizeHandle
} from '../../../../features/occlusion/occlusionUtils';
import { OcclusionBox } from '../../../../features/occlusion/OcclusionBox';
import { OcclusionController, OCCLUSION_HOST_ID } from '../../../../features/occlusion/occlusionController';
import {
    DEFAULT_OCCLUSION_SETTINGS,
    OCCLUSION_MAX_OPACITY,
    OCCLUSION_MIN_HEIGHT,
    OCCLUSION_MIN_OPACITY,
    OCCLUSION_MIN_WIDTH,
    OCCLUSION_PRESET_COLORS
} from '../../../../features/common/constants';
import { BentoCommandCenter, PopupApp } from '../../../../features/dashboard/popup/popup';
import { MessageType } from '../../../../types/domain';

function dispatchPointer(
    target: EventTarget,
    type: string,
    opts: { button?: number; clientX?: number; clientY?: number; pointerId?: number } = {}
): void {
    const evt = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        button: opts.button ?? 0,
        clientX: opts.clientX ?? 0,
        clientY: opts.clientY ?? 0
    });
    Object.defineProperty(evt, 'pointerId', { value: opts.pointerId ?? 1, configurable: true });
    target.dispatchEvent(evt);
}

describe('occlusionUtils — boundary, NaN/Infinity, and normalization edge cases', () => {
    it('clampNumber handles finite, non-finite, inverted bounds, and negative ranges', () => {
        expect(clampNumber(5, 0, 10)).toBe(5);
        expect(clampNumber(-5, 0, 10)).toBe(0);
        expect(clampNumber(25, 0, 10)).toBe(10);
        expect(clampNumber(NaN, 3, 10)).toBe(3);
        expect(clampNumber(Infinity, 3, 10)).toBe(3);
        expect(clampNumber(-Infinity, 3, 10)).toBe(3);
        expect(clampNumber(5, 10, 2)).toBe(10);
        expect(clampNumber(-3, -10, -5)).toBe(-5);
        expect(clampNumber(7, 4, 4)).toBe(4);
    });

    it('normalizeOcclusionSettings rejects non-object inputs and falls back to defaults', () => {
        expect(normalizeOcclusionSettings(undefined)).toEqual(DEFAULT_OCCLUSION_SETTINGS);
        expect(normalizeOcclusionSettings(42)).toEqual(DEFAULT_OCCLUSION_SETTINGS);
        expect(normalizeOcclusionSettings('invalid')).toEqual(DEFAULT_OCCLUSION_SETTINGS);
        expect(normalizeOcclusionSettings([])).toEqual(DEFAULT_OCCLUSION_SETTINGS);
    });

    it('normalizeOcclusionSettings validates 3-char and 6-char hex colors and rejects malformed colors', () => {
        expect(normalizeOcclusionSettings({ color: '  #AbC  ' }).color).toBe('#AbC');
        expect(normalizeOcclusionSettings({ color: '#1a2B3c' }).color).toBe('#1a2B3c');
        expect(normalizeOcclusionSettings({ color: '#12' }).color).toBe(DEFAULT_OCCLUSION_SETTINGS.color);
        expect(normalizeOcclusionSettings({ color: '#12345' }).color).toBe(DEFAULT_OCCLUSION_SETTINGS.color);
        expect(normalizeOcclusionSettings({ color: '#gggggg' }).color).toBe(DEFAULT_OCCLUSION_SETTINGS.color);
        expect(normalizeOcclusionSettings({ color: 'rgb(0,0,0)' }).color).toBe(DEFAULT_OCCLUSION_SETTINGS.color);
        expect(normalizeOcclusionSettings({ color: 12345 }).color).toBe(DEFAULT_OCCLUSION_SETTINGS.color);
    });

    it('normalizeOcclusionSettings clamps and rounds opacity, coordinates, and dimensions', () => {
        const normalized = normalizeOcclusionSettings({
            enabled: 'yes',
            color: '#112233',
            opacity: 0.3333,
            x: -15.6,
            y: 44.6,
            width: 10.2,
            height: 200.7
        });
        expect(normalized).toEqual({
            enabled: DEFAULT_OCCLUSION_SETTINGS.enabled,
            color: '#112233',
            opacity: 0.33,
            x: 0,
            y: 45,
            width: OCCLUSION_MIN_WIDTH,
            height: 201
        });

        expect(normalizeOcclusionSettings({ opacity: 5 }).opacity).toBe(OCCLUSION_MAX_OPACITY);
        expect(normalizeOcclusionSettings({ opacity: -2 }).opacity).toBe(OCCLUSION_MIN_OPACITY);
        expect(normalizeOcclusionSettings({ opacity: NaN }).opacity).toBe(OCCLUSION_MIN_OPACITY);
        expect(normalizeOcclusionSettings({ x: Infinity, y: -Infinity, width: NaN, height: Infinity })).toEqual({
            ...DEFAULT_OCCLUSION_SETTINGS,
            x: DEFAULT_OCCLUSION_SETTINGS.x,
            y: DEFAULT_OCCLUSION_SETTINGS.y,
            width: DEFAULT_OCCLUSION_SETTINGS.width,
            height: DEFAULT_OCCLUSION_SETTINGS.height
        });
    });

    it('clampOcclusionRect falls back to 1280x720 on non-finite viewport and enforces min dimensions', () => {
        const res = clampOcclusionRect(
            { x: 1500, y: 900, width: 300, height: 200 },
            { width: NaN, height: Infinity }
        );
        expect(res).toEqual({ x: 980, y: 520, width: 300, height: 200 });

        const tinyVp = clampOcclusionRect(
            { x: 50, y: 50, width: 500, height: 500 },
            { width: 80, height: 40 }
        );
        expect(tinyVp).toEqual({
            x: 0,
            y: 0,
            width: OCCLUSION_MIN_WIDTH,
            height: OCCLUSION_MIN_HEIGHT
        });
    });

    it('computeResizedRect handles all 8 resize handles accurately with clamping', () => {
        const start = { x: 200, y: 200, width: 300, height: 200 };
        const vp = { width: 1000, height: 800 };

        expect(computeResizedRect(start, 'n', 0, -50, vp)).toEqual({ x: 200, y: 150, width: 300, height: 250 });
        expect(computeResizedRect(start, 's', 0, 50, vp)).toEqual({ x: 200, y: 200, width: 300, height: 250 });
        expect(computeResizedRect(start, 'w', -50, 0, vp)).toEqual({ x: 150, y: 200, width: 350, height: 200 });
        expect(computeResizedRect(start, 'e', 50, 0, vp)).toEqual({ x: 200, y: 200, width: 350, height: 200 });
        expect(computeResizedRect(start, 'ne', 40, -30, vp)).toEqual({ x: 200, y: 170, width: 340, height: 230 });
        expect(computeResizedRect(start, 'nw', -40, -30, vp)).toEqual({ x: 160, y: 170, width: 340, height: 230 });
        expect(computeResizedRect(start, 'se', 40, 30, vp)).toEqual({ x: 200, y: 200, width: 340, height: 230 });
        expect(computeResizedRect(start, 'sw', -40, 30, vp)).toEqual({ x: 160, y: 200, width: 340, height: 230 });
    });

    it('computeResizedRect clamps north/west expansion to 0 and south/east shrink to min size', () => {
        const start = { x: 50, y: 40, width: 200, height: 150 };
        const vp = { width: 1000, height: 800 };

        const nwClamped = computeResizedRect(start, 'nw', -200, -200, vp);
        expect(nwClamped).toEqual({ x: 0, y: 0, width: 250, height: 190 });

        const seShrunk = computeResizedRect(start, 'se', -500, -500, vp);
        expect(seShrunk).toEqual({
            x: 50,
            y: 40,
            width: OCCLUSION_MIN_WIDTH,
            height: OCCLUSION_MIN_HEIGHT
        });
    });
});

describe('OcclusionBox component — interactions, accessibility, and error containment', () => {
    let container: HTMLElement;

    beforeEach(() => {
        jest.useFakeTimers();
        container = document.createElement('div');
        document.body.appendChild(container);
        Object.defineProperty(window, 'innerWidth', { value: 1000, configurable: true });
        Object.defineProperty(window, 'innerHeight', { value: 700, configurable: true });
    });

    afterEach(() => {
        render(null, container);
        container.remove();
        jest.useRealTimers();
        jest.clearAllMocks();
    });

    it('clamps out-of-bounds initial geometry to viewport on mount', () => {
        render(
            <OcclusionBox
                settings={{ ...DEFAULT_OCCLUSION_SETTINGS, enabled: true, x: 950, y: 650, width: 300, height: 200 }}
                onCommit={jest.fn()}
                onClose={jest.fn()}
            />,
            container
        );

        const box = container.querySelector('#algo-occlusion-box') as HTMLElement;
        expect(box.style.left).toBe('700px');
        expect(box.style.top).toBe('500px');
    });

    it('renders all 8 resize handles and all preset color swatches', () => {
        render(
            <OcclusionBox
                settings={{ ...DEFAULT_OCCLUSION_SETTINGS, enabled: true }}
                onCommit={jest.fn()}
                onClose={jest.fn()}
            />,
            container
        );

        const handles = container.querySelectorAll('[data-resize-handle]');
        expect(handles.length).toBe(8);
        const dirs = Array.from(handles).map((el) => el.getAttribute('data-resize-handle'));
        expect(dirs).toEqual(['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']);

        const swatches = container.querySelectorAll('.algo-occlusion-swatch');
        expect(swatches.length).toBe(OCCLUSION_PRESET_COLORS.length);
    });

    it('re-clamps geometry on window resize and cleans up listener on unmount', () => {
        const removeSpy = jest.spyOn(window, 'removeEventListener');
        act(() => {
            render(
                <OcclusionBox
                    settings={{ ...DEFAULT_OCCLUSION_SETTINGS, enabled: true, x: 700, y: 500, width: 300, height: 200 }}
                    onCommit={jest.fn()}
                    onClose={jest.fn()}
                />,
                container
            );
        });

        Object.defineProperty(window, 'innerWidth', { value: 800, configurable: true });
        Object.defineProperty(window, 'innerHeight', { value: 600, configurable: true });

        act(() => {
            window.dispatchEvent(new Event('resize'));
        });

        const box = container.querySelector('#algo-occlusion-box') as HTMLElement;
        expect(box.style.left).toBe('500px');
        expect(box.style.top).toBe('400px');

        act(() => {
            render(null, container);
        });
        expect(removeSpy).toHaveBeenCalledWith('resize', expect.any(Function));
        removeSpy.mockRestore();
    });

    it('ignores non-primary mouse buttons (button !== 0) for drag and resize', () => {
        const onCommit = jest.fn();
        render(
            <OcclusionBox
                settings={{ ...DEFAULT_OCCLUSION_SETTINGS, enabled: true, x: 100, y: 100, width: 300, height: 200 }}
                onCommit={onCommit}
                onClose={jest.fn()}
            />,
            container
        );

        const handle = container.querySelector('.algo-occlusion-drag-handle') as HTMLElement;
        act(() => {
            dispatchPointer(handle, 'pointerdown', { button: 2, clientX: 110, clientY: 110, pointerId: 1 });
            dispatchPointer(handle, 'pointermove', { clientX: 250, clientY: 250, pointerId: 1 });
            dispatchPointer(handle, 'pointerup', { clientX: 250, clientY: 250, pointerId: 1 });
        });
        expect(onCommit).not.toHaveBeenCalled();

        const se = container.querySelector('[data-resize-handle="se"]') as HTMLElement;
        act(() => {
            dispatchPointer(se, 'pointerdown', { button: 2, clientX: 400, clientY: 300, pointerId: 2 });
            dispatchPointer(se, 'pointermove', { clientX: 500, clientY: 400, pointerId: 2 });
            dispatchPointer(se, 'pointerup', { clientX: 500, clientY: 400, pointerId: 2 });
        });
        expect(onCommit).not.toHaveBeenCalled();
    });

    it('allows dragging from box surface but ignores pointerdown on interactive controls', () => {
        const onCommit = jest.fn();
        render(
            <OcclusionBox
                settings={{ ...DEFAULT_OCCLUSION_SETTINGS, enabled: true, x: 100, y: 100, width: 300, height: 200 }}
                onCommit={onCommit}
                onClose={jest.fn()}
            />,
            container
        );

        const box = container.querySelector('#algo-occlusion-box') as HTMLElement;
        const peekBtn = container.querySelector('.algo-occlusion-peek-btn') as HTMLElement;

        // Clicking pointerdown on peek button should NOT start box drag
        act(() => {
            dispatchPointer(peekBtn, 'pointerdown', { button: 0, clientX: 150, clientY: 120, pointerId: 1 });
        });
        expect(box.classList.contains('is-dragging')).toBe(false);

        // Dragging on the box surface itself SHOULD start drag
        act(() => {
            dispatchPointer(box, 'pointerdown', { button: 0, clientX: 200, clientY: 200, pointerId: 3 });
        });
        expect(box.classList.contains('is-dragging')).toBe(true);

        act(() => {
            dispatchPointer(box, 'pointermove', { clientX: 260, clientY: 240, pointerId: 3 });
            dispatchPointer(box, 'pointerup', { clientX: 260, clientY: 240, pointerId: 3 });
        });
        expect(box.classList.contains('is-dragging')).toBe(false);
        expect(onCommit).toHaveBeenCalledWith(expect.objectContaining({ x: 160, y: 140 }));
    });

    it('ignores mismatched pointerId during drag and resize, and ends cleanly on pointercancel', () => {
        const onCommit = jest.fn();
        render(
            <OcclusionBox
                settings={{ ...DEFAULT_OCCLUSION_SETTINGS, enabled: true, x: 100, y: 100, width: 300, height: 200 }}
                onCommit={onCommit}
                onClose={jest.fn()}
            />,
            container
        );

        const box = container.querySelector('#algo-occlusion-box') as HTMLElement;
        const handle = container.querySelector('.algo-occlusion-drag-handle') as HTMLElement;

        act(() => {
            dispatchPointer(handle, 'pointerdown', { button: 0, clientX: 110, clientY: 110, pointerId: 10 });
            dispatchPointer(handle, 'pointermove', { clientX: 500, clientY: 500, pointerId: 99 });
            dispatchPointer(handle, 'pointerup', { clientX: 500, clientY: 500, pointerId: 99 });
        });

        expect(box.classList.contains('is-dragging')).toBe(true);
        expect(onCommit).not.toHaveBeenCalled();

        act(() => {
            dispatchPointer(handle, 'pointermove', { clientX: 150, clientY: 130, pointerId: 10 });
            dispatchPointer(handle, 'pointercancel', { clientX: 150, clientY: 130, pointerId: 10 });
        });

        expect(box.classList.contains('is-dragging')).toBe(false);
        expect(onCommit).toHaveBeenCalledWith(expect.objectContaining({ x: 140, y: 120 }));
    });

    it('resizes from all 8 handles and sets is-resizing class during active resize', () => {
        const handles: ResizeHandle[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
        for (const dir of handles) {
            const onCommit = jest.fn();
            render(
                <OcclusionBox
                    settings={{ ...DEFAULT_OCCLUSION_SETTINGS, enabled: true, x: 200, y: 200, width: 300, height: 200 }}
                    onCommit={onCommit}
                    onClose={jest.fn()}
                />,
                container
            );

            const box = container.querySelector('#algo-occlusion-box') as HTMLElement;
            const handleEl = container.querySelector(`[data-resize-handle="${dir}"]`) as HTMLElement;

            act(() => {
                dispatchPointer(handleEl, 'pointerdown', { button: 0, clientX: 200, clientY: 200, pointerId: 5 });
            });
            expect(box.classList.contains('is-resizing')).toBe(true);

            act(() => {
                dispatchPointer(handleEl, 'pointermove', { clientX: 220, clientY: 215, pointerId: 5 });
                dispatchPointer(handleEl, 'pointerup', { clientX: 220, clientY: 215, pointerId: 5 });
            });
            expect(box.classList.contains('is-resizing')).toBe(false);
            expect(onCommit).toHaveBeenCalledTimes(1);
            render(null, container);
        }
    });

    it('moves via arrow keys (15px normal, 40px with Shift), announces, and clears announcement after 1s', () => {
        const onCommit = jest.fn();
        act(() => {
            render(
                <OcclusionBox
                    settings={{ ...DEFAULT_OCCLUSION_SETTINGS, enabled: true, x: 100, y: 100, width: 300, height: 200 }}
                    onCommit={onCommit}
                    onClose={jest.fn()}
                />,
                container
            );
        });

        const handle = container.querySelector('.algo-occlusion-drag-handle') as HTMLElement;
        const liveRegion = container.querySelector('[aria-live="polite"]') as HTMLElement;

        act(() => {
            handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
        });
        expect(onCommit).toHaveBeenLastCalledWith(expect.objectContaining({ x: 115, y: 100 }));
        expect(liveRegion.textContent).toBe('Occlusion box moved right');

        act(() => {
            handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', shiftKey: true, bubbles: true, cancelable: true }));
        });
        expect(onCommit).toHaveBeenLastCalledWith(expect.objectContaining({ x: 115, y: 140 }));
        expect(liveRegion.textContent).toBe('Occlusion box moved down');

        act(() => {
            handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
            handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
        });
        expect(onCommit).toHaveBeenLastCalledWith(expect.objectContaining({ x: 100, y: 125 }));

        act(() => {
            jest.advanceTimersByTime(1000);
        });
        expect(liveRegion.textContent).toBe('');
    });

    it('closes on Escape key from either drag handle or box container, and ignores unrelated keys', () => {
        const onClose = jest.fn();
        const onCommit = jest.fn();
        act(() => {
            render(
                <OcclusionBox
                    settings={{ ...DEFAULT_OCCLUSION_SETTINGS, enabled: true }}
                    onCommit={onCommit}
                    onClose={onClose}
                />,
                container
            );
        });

        const box = container.querySelector('#algo-occlusion-box') as HTMLElement;
        const handle = container.querySelector('.algo-occlusion-drag-handle') as HTMLElement;

        act(() => {
            handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        });
        expect(onClose).not.toHaveBeenCalled();
        expect(onCommit).not.toHaveBeenCalled();

        // Escape on drag handle calls onClose in handleHandleKeyDown and bubbles to handleBoxKeyDown
        act(() => {
            handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        });
        expect(onClose).toHaveBeenCalled();
        const countAfterHandle = onClose.mock.calls.length;

        act(() => {
            box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        });
        expect(onClose).toHaveBeenCalledTimes(countAfterHandle + 1);
    });

    it('handles color swatch selection, custom color input, opacity slider clamping, and Peek threshold at 0.45', () => {
        const onCommit = jest.fn();
        render(
            <OcclusionBox
                settings={{ ...DEFAULT_OCCLUSION_SETTINGS, enabled: true, color: '#0f172a', opacity: 0.45 }}
                onCommit={onCommit}
                onClose={jest.fn()}
            />,
            container
        );

        const peekBtn = container.querySelector('.algo-occlusion-peek-btn') as HTMLButtonElement;
        expect(peekBtn.getAttribute('aria-pressed')).toBe('true');
        expect(peekBtn.textContent).toBe('Solid');

        // Re-render at 0.46 -> Solid mode ('Peek')
        render(
            <OcclusionBox
                settings={{ ...DEFAULT_OCCLUSION_SETTINGS, enabled: true, color: '#0f172a', opacity: 0.46 }}
                onCommit={onCommit}
                onClose={jest.fn()}
            />,
            container
        );
        expect(peekBtn.getAttribute('aria-pressed')).toBe('false');
        expect(peekBtn.textContent).toBe('Peek');

        const secondSwatch = container.querySelectorAll('.algo-occlusion-swatch')[1] as HTMLButtonElement;
        act(() => {
            secondSwatch.click();
        });
        expect(onCommit).toHaveBeenLastCalledWith(expect.objectContaining({ color: OCCLUSION_PRESET_COLORS[1] }));

        const colorInput = container.querySelector('.algo-occlusion-color-input') as HTMLInputElement;
        act(() => {
            colorInput.value = '#ff5500';
            colorInput.dispatchEvent(new Event('input', { bubbles: true }));
        });
        expect(onCommit).toHaveBeenLastCalledWith(expect.objectContaining({ color: '#ff5500' }));

        const slider = container.querySelector('.algo-occlusion-opacity-slider') as HTMLInputElement;
        expect(slider.getAttribute('aria-valuetext')).toBe('46%');
        act(() => {
            slider.value = '0.75';
            slider.dispatchEvent(new Event('input', { bubbles: true }));
        });
        expect(onCommit).toHaveBeenLastCalledWith(expect.objectContaining({ opacity: 0.75 }));
    });

    it('contains errors thrown by onCommit or onClose without crashing the component', () => {
        const throwingCommit = jest.fn(() => { throw new Error('Commit failed'); });
        const throwingClose = jest.fn(() => { throw new Error('Close failed'); });

        render(
            <OcclusionBox
                settings={{ ...DEFAULT_OCCLUSION_SETTINGS, enabled: true }}
                onCommit={throwingCommit}
                onClose={throwingClose}
            />,
            container
        );

        const closeBtn = container.querySelector('.algo-occlusion-close-btn') as HTMLButtonElement;
        const swatch = container.querySelector('.algo-occlusion-swatch') as HTMLButtonElement;

        expect(() => {
            act(() => {
                swatch.click();
                closeBtn.click();
            });
        }).not.toThrow();

        expect(throwingCommit).toHaveBeenCalled();
        expect(throwingClose).toHaveBeenCalled();
    });

    it('handles lostpointercapture and ignores incoming settings prop updates while dragging', () => {
        const onCommit = jest.fn();
        act(() => {
            render(
                <OcclusionBox
                    settings={{ ...DEFAULT_OCCLUSION_SETTINGS, enabled: true, x: 100, y: 100, width: 300, height: 200 }}
                    onCommit={onCommit}
                    onClose={jest.fn()}
                />,
                container
            );
        });

        const box = container.querySelector('#algo-occlusion-box') as HTMLElement;
        const handle = container.querySelector('.algo-occlusion-drag-handle') as HTMLElement;

        act(() => {
            dispatchPointer(handle, 'pointerdown', { button: 0, clientX: 110, clientY: 110, pointerId: 7 });
            dispatchPointer(handle, 'pointermove', { clientX: 160, clientY: 150, pointerId: 7 });
        });

        // External prop update during active drag must not snap rect back
        act(() => {
            render(
                <OcclusionBox
                    settings={{ ...DEFAULT_OCCLUSION_SETTINGS, enabled: true, x: 20, y: 20, width: 300, height: 200 }}
                    onCommit={onCommit}
                    onClose={jest.fn()}
                />,
                container
            );
        });
        expect(box.style.left).toBe('150px');
        expect(box.style.top).toBe('140px');

        act(() => {
            dispatchPointer(handle, 'lostpointercapture', { clientX: 160, clientY: 150, pointerId: 7 });
        });
        expect(box.classList.contains('is-dragging')).toBe(false);
        expect(onCommit).toHaveBeenCalledWith(expect.objectContaining({ x: 150, y: 140 }));
    });

    it('handles setPointerCapture/releasePointerCapture throwing in synthetic environments', () => {
        const onCommit = jest.fn();
        act(() => {
            render(
                <OcclusionBox
                    settings={{ ...DEFAULT_OCCLUSION_SETTINGS, enabled: true, x: 100, y: 100, width: 300, height: 200 }}
                    onCommit={onCommit}
                    onClose={jest.fn()}
                />,
                container
            );
        });

        const handle = container.querySelector('.algo-occlusion-drag-handle') as HTMLElement;
        (handle as any).setPointerCapture = () => { throw new Error('Invalid pointerId'); };
        (handle as any).hasPointerCapture = () => true;
        (handle as any).releasePointerCapture = () => { throw new Error('Release failed'); };

        expect(() => {
            act(() => {
                dispatchPointer(handle, 'pointerdown', { button: 0, clientX: 100, clientY: 100, pointerId: 8 });
                dispatchPointer(handle, 'pointermove', { clientX: 130, clientY: 120, pointerId: 8 });
                dispatchPointer(handle, 'pointerup', { clientX: 130, clientY: 120, pointerId: 8 });
            });
        }).not.toThrow();

        expect(onCommit).toHaveBeenCalledWith(expect.objectContaining({ x: 130, y: 120 }));
    });

    it('clamps opacity slider out-of-range values to [OCCLUSION_MIN_OPACITY, OCCLUSION_MAX_OPACITY]', () => {
        const onCommit = jest.fn();
        act(() => {
            render(
                <OcclusionBox
                    settings={{ ...DEFAULT_OCCLUSION_SETTINGS, enabled: true, opacity: 0.5 }}
                    onCommit={onCommit}
                    onClose={jest.fn()}
                />,
                container
            );
        });

        const slider = container.querySelector('.algo-occlusion-opacity-slider') as HTMLInputElement;
        act(() => {
            Object.defineProperty(slider, 'value', { value: '0.01', writable: true, configurable: true });
            slider.dispatchEvent(new Event('input', { bubbles: true }));
        });
        expect(onCommit).toHaveBeenLastCalledWith(expect.objectContaining({ opacity: OCCLUSION_MIN_OPACITY }));

        act(() => {
            Object.defineProperty(slider, 'value', { value: '1.5', writable: true, configurable: true });
            slider.dispatchEvent(new Event('input', { bubbles: true }));
        });
        expect(onCommit).toHaveBeenLastCalledWith(expect.objectContaining({ opacity: OCCLUSION_MAX_OPACITY }));
    });

    it('toggles Peek button between 0.3 (Peek) and 1 (Solid)', () => {
        const onCommit = jest.fn();
        act(() => {
            render(
                <OcclusionBox
                    settings={{ ...DEFAULT_OCCLUSION_SETTINGS, enabled: true, opacity: 0.9 }}
                    onCommit={onCommit}
                    onClose={jest.fn()}
                />,
                container
            );
        });

        const peekBtn = container.querySelector('.algo-occlusion-peek-btn') as HTMLButtonElement;
        act(() => { peekBtn.click(); });
        expect(onCommit).toHaveBeenLastCalledWith(expect.objectContaining({ opacity: 0.3 }));

        act(() => {
            render(
                <OcclusionBox
                    settings={{ ...DEFAULT_OCCLUSION_SETTINGS, enabled: true, opacity: 0.3 }}
                    onCommit={onCommit}
                    onClose={jest.fn()}
                />,
                container
            );
        });
        act(() => { peekBtn.click(); });
        expect(onCommit).toHaveBeenLastCalledWith(expect.objectContaining({ opacity: 1 }));
    });

    it('computeResizedRect falls back to 1280x720 when viewport dimensions are non-finite', () => {
        const resized = computeResizedRect(
            { x: 100, y: 100, width: 300, height: 200 },
            'se',
            2000,
            2000,
            { width: NaN, height: Infinity }
        );
        expect(resized).toEqual({ x: 100, y: 100, width: 1180, height: 620 });
    });

    it('normalizeOcclusionSettings preserves valid boolean enabled: true and rounds float dims', () => {
        const res = normalizeOcclusionSettings({
            enabled: true,
            width: 249.6,
            height: 150.4,
            x: 10.6,
            y: 20.4
        });
        expect(res.enabled).toBe(true);
        expect(res.width).toBe(250);
        expect(res.height).toBe(150);
        expect(res.x).toBe(11);
        expect(res.y).toBe(20);
    });
});

describe('OcclusionController — Shadow DOM lifecycle & storage persistence', () => {
    let controller: OcclusionController;

    beforeEach(() => {
        document.body.innerHTML = '';
        Object.defineProperty(window, 'innerWidth', { value: 1200, configurable: true });
        Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
        (global as any).chrome = {
            runtime: { id: 'test-ext-id' },
            storage: {
                local: {
                    get: jest.fn((_k: any, cb?: any) => { if (cb) cb({}); return Promise.resolve({}); }),
                    set: jest.fn((_d: any, cb?: any) => { if (cb) cb(); return Promise.resolve(); })
                }
            }
        };
        controller = new OcclusionController();
    });

    afterEach(() => {
        controller.destroy();
        document.body.innerHTML = '';
        jest.clearAllMocks();
    });

    it('starts disabled and getSettings returns a defensive copy', () => {
        expect(controller.isEnabled()).toBe(false);
        const copy = controller.getSettings();
        copy.enabled = true;
        copy.width = 9999;
        expect(controller.isEnabled()).toBe(false);
        expect(controller.getSettings().width).toBe(DEFAULT_OCCLUSION_SETTINGS.width);
    });

    it('mounts open Shadow DOM host with scoped styles when enabled and unmounts when disabled', () => {
        controller.applySettings({ enabled: true, color: '#38bdf8', opacity: 0.8, x: 50, y: 60, width: 320, height: 180 });
        expect(controller.isEnabled()).toBe(true);

        const host = document.getElementById(OCCLUSION_HOST_ID);
        expect(host).not.toBeNull();
        expect(host?.shadowRoot).not.toBeNull();
        expect(host?.shadowRoot?.querySelector('style')?.textContent).toContain('.algo-occlusion-box');
        expect(host?.shadowRoot?.querySelector('#algo-occlusion-box')).not.toBeNull();

        controller.applySettings({ enabled: false });
        expect(controller.isEnabled()).toBe(false);
        expect(document.getElementById(OCCLUSION_HOST_ID)).toBeNull();
    });

    it('re-attaches host if removed from document.body externally', () => {
        controller.toggle(true);
        const host = document.getElementById(OCCLUSION_HOST_ID)!;
        host.remove();
        expect(document.getElementById(OCCLUSION_HOST_ID)).toBeNull();

        // Applying updated settings re-creates/attaches host cleanly
        controller.applySettings({ enabled: true, x: 120, y: 120 });
        expect(document.getElementById(OCCLUSION_HOST_ID)).not.toBeNull();
        expect(document.getElementById(OCCLUSION_HOST_ID)?.shadowRoot?.querySelector('#algo-occlusion-box')).not.toBeNull();
    });

    it('toggle(forceEnabled) is idempotent and persists normalized settings to chrome.storage.local', () => {
        expect(controller.toggle(true)).toBe(true);
        expect(controller.toggle(true)).toBe(true);
        expect(chrome.storage.local.set).toHaveBeenCalledWith({
            occlusionSettings: expect.objectContaining({ enabled: true })
        });

        expect(controller.toggle()).toBe(false);
        expect(document.getElementById(OCCLUSION_HOST_ID)).toBeNull();
        expect(chrome.storage.local.set).toHaveBeenLastCalledWith({
            occlusionSettings: expect.objectContaining({ enabled: false })
        });
    });

    it('OcclusionController handles invalid applySettings and missing document.body without throwing', () => {
        expect(() => controller.applySettings('corrupt-string')).not.toThrow();
        expect(controller.isEnabled()).toBe(false);
        expect(() => controller.unmount()).not.toThrow();
    });

    it('OcclusionController updates existing Shadow DOM box in place when already mounted', () => {
        act(() => {
            controller.applySettings({ enabled: true, x: 40, y: 40, width: 250, height: 150 });
        });
        const host1 = document.getElementById(OCCLUSION_HOST_ID);
        act(() => {
            controller.applySettings({ enabled: true, x: 140, y: 160, width: 320, height: 220, color: '#0ea5e9' });
        });
        const host2 = document.getElementById(OCCLUSION_HOST_ID);

        expect(host2).toBe(host1);
        const box = host2?.shadowRoot?.querySelector('#algo-occlusion-box') as HTMLElement;
        expect(box.style.left).toBe('140px');
        expect(box.style.width).toBe('320px');
    });

    it('closing from inside Shadow DOM OcclusionBox unmounts host and persists enabled: false', () => {
        controller.toggle(true);
        const host = document.getElementById(OCCLUSION_HOST_ID)!;
        const closeBtn = host.shadowRoot?.querySelector('.algo-occlusion-close-btn') as HTMLButtonElement;
        expect(closeBtn).not.toBeNull();

        act(() => {
            closeBtn.click();
        });

        expect(controller.isEnabled()).toBe(false);
        expect(document.getElementById(OCCLUSION_HOST_ID)).toBeNull();
        expect(chrome.storage.local.set).toHaveBeenLastCalledWith({
            occlusionSettings: expect.objectContaining({ enabled: false })
        });
    });
});

describe('Popup #occlusion-btn next to #pomodoro-btn', () => {
    let container: HTMLElement;

    beforeEach(() => {
        container = document.createElement('div');
        document.body.appendChild(container);
    });

    afterEach(() => {
        render(null, container);
        container.remove();
        jest.clearAllMocks();
    });

    it('renders #occlusion-btn adjacent to #pomodoro-btn in BentoCommandCenter with Off/On states', () => {
        const onToggleOcclusion = jest.fn();
        render(
            <BentoCommandCenter
                onOpenPomodoro={jest.fn()}
                onToggleOcclusion={onToggleOcclusion}
                occlusionEnabled={false}
            />,
            container
        );

        const pomodoroBtn = container.querySelector('#pomodoro-btn') as HTMLButtonElement;
        const occlusionBtn = container.querySelector('#occlusion-btn') as HTMLButtonElement;
        expect(pomodoroBtn).not.toBeNull();
        expect(occlusionBtn).not.toBeNull();
        expect(pomodoroBtn.nextElementSibling).toBe(occlusionBtn);
        expect(occlusionBtn.getAttribute('aria-pressed')).toBe('false');
        expect(occlusionBtn.classList.contains('is-active')).toBe(false);
        expect(occlusionBtn.querySelector('.tile-status-badge')?.textContent).toBe('Off');

        act(() => {
            occlusionBtn.click();
        });
        expect(onToggleOcclusion).toHaveBeenCalledTimes(1);

        render(
            <BentoCommandCenter
                onOpenPomodoro={jest.fn()}
                onToggleOcclusion={onToggleOcclusion}
                occlusionEnabled={true}
            />,
            container
        );
        expect(occlusionBtn.getAttribute('aria-pressed')).toBe('true');
        expect(occlusionBtn.classList.contains('is-active')).toBe(true);
        expect(occlusionBtn.querySelector('.tile-status-badge')?.textContent).toBe('On');
    });

    it('PopupApp loads occlusionSettings from storage and toggles via storage + TOGGLE_OCCLUSION_BOX message', async () => {
        const sendMessageMock = jest.fn((_tabId: number, _msg: any, cb?: any) => { if (cb) cb({ success: true }); });
        const storageSetMock = jest.fn(async (_data: any) => {});
        (global as any).chrome = {
            runtime: { id: 'ext-1', lastError: null, onMessage: { addListener: jest.fn(), removeListener: jest.fn() } },
            tabs: {
                query: jest.fn((_q: any, cb: any) => cb([{ id: 42 }])),
                sendMessage: sendMessageMock
            },
            storage: {
                local: {
                    get: jest.fn((_keys: any, cb?: any) => {
                        const payload = {
                            fsrsCards: [],
                            fsrsActivity: {},
                            occlusionSettings: { ...DEFAULT_OCCLUSION_SETTINGS, enabled: true }
                        };
                        if (cb) cb(payload);
                        return Promise.resolve(payload);
                    }),
                    set: storageSetMock
                },
                onChanged: { addListener: jest.fn(), removeListener: jest.fn() }
            },
            permissions: { contains: jest.fn((_p: any, cb: any) => cb(true)) }
        };

        await act(async () => {
            render(<PopupApp />, container);
        });
        await act(async () => {
            await new Promise((r) => setTimeout(r, 20));
        });

        const occlusionBtn = container.querySelector('#occlusion-btn') as HTMLButtonElement;
        expect(occlusionBtn).not.toBeNull();
        expect(occlusionBtn.getAttribute('aria-pressed')).toBe('true');

        await act(async () => {
            occlusionBtn.click();
            await Promise.resolve();
        });

        expect(storageSetMock).toHaveBeenCalledWith({
            occlusionSettings: expect.objectContaining({ enabled: false })
        });
        expect(sendMessageMock).toHaveBeenCalledWith(
            42,
            { action: MessageType.TOGGLE_OCCLUSION_BOX, enabled: false },
            expect.any(Function)
        );
    });

    it('PopupApp handles chrome.storage.local.set failure during occlusion toggle without throwing', async () => {
        (global as any).chrome = {
            runtime: { id: 'ext-1', lastError: null, onMessage: { addListener: jest.fn(), removeListener: jest.fn() } },
            tabs: { query: jest.fn(), sendMessage: jest.fn() },
            storage: {
                local: {
                    get: jest.fn((_keys: any, cb?: any) => {
                        const payload = { fsrsCards: [], fsrsActivity: {} };
                        if (cb) cb(payload);
                        return Promise.resolve(payload);
                    }),
                    set: jest.fn(async () => { throw new Error('Quota exceeded'); })
                },
                onChanged: { addListener: jest.fn(), removeListener: jest.fn() }
            },
            permissions: { contains: jest.fn((_p: any, cb: any) => cb(true)) }
        };

        await act(async () => {
            render(<PopupApp />, container);
        });
        await act(async () => {
            await new Promise((r) => setTimeout(r, 20));
        });

        const occlusionBtn = container.querySelector('#occlusion-btn') as HTMLButtonElement;
        await expect(act(async () => {
            occlusionBtn.click();
            await new Promise((r) => setTimeout(r, 10));
        })).resolves.not.toThrow();
    });
});
