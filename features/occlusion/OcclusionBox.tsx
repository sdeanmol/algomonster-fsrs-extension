/**
 * @file Active-Recall 2D Occlusion Box Preact Component
 * @module features/occlusion/OcclusionBox
 * @description Renders a draggable, resizable, colorable, and opacity-adjustable
 * 2D occlusion overlay inside an isolated Shadow DOM container to support active
 * recall over digital reading material.
 */

import { h, VNode } from 'preact';
import { useState, useEffect, useRef, useCallback } from 'preact/hooks';
import { Logger } from '@common/logger';
import { OcclusionBoxSettings } from '../../types/domain';
import {
    OCCLUSION_MAX_OPACITY,
    OCCLUSION_MIN_OPACITY,
    OCCLUSION_PRESET_COLORS
} from '@common/constants';
import {
    clampOcclusionRect,
    computeResizedRect,
    OcclusionRect,
    ResizeHandle,
    ViewportSize
} from './occlusionUtils';

export interface OcclusionBoxProps {
    /** Current persisted occlusion box configuration */
    settings: OcclusionBoxSettings;
    /** Called when settings change and should be persisted */
    onCommit: (next: OcclusionBoxSettings) => void;
    /** Called when the user closes/dismisses the occlusion box */
    onClose: () => void;
}

const RESIZE_HANDLES: readonly { dir: ResizeHandle; label: string }[] = [
    { dir: 'n', label: 'Resize top edge' },
    { dir: 's', label: 'Resize bottom edge' },
    { dir: 'e', label: 'Resize right edge' },
    { dir: 'w', label: 'Resize left edge' },
    { dir: 'ne', label: 'Resize top-right corner' },
    { dir: 'nw', label: 'Resize top-left corner' },
    { dir: 'se', label: 'Resize bottom-right corner' },
    { dir: 'sw', label: 'Resize bottom-left corner' }
];

function getViewportSize(): ViewportSize {
    if (typeof window === 'undefined') {
        return { width: 1280, height: 720 };
    }
    return {
        width: window.innerWidth || document.documentElement?.clientWidth || 1280,
        height: window.innerHeight || document.documentElement?.clientHeight || 720
    };
}

function safeSetPointerCapture(el: Element | null, pointerId: number): void {
    try {
        if (el && typeof (el as HTMLElement).setPointerCapture === 'function') {
            (el as HTMLElement).setPointerCapture(pointerId);
        }
    } catch {
        // Ignore in synthetic/test environments without active pointer IDs
    }
}

function safeReleasePointerCapture(el: Element | null, pointerId: number): void {
    try {
        if (el && typeof (el as HTMLElement).releasePointerCapture === 'function') {
            if (typeof (el as HTMLElement).hasPointerCapture !== 'function' || (el as HTMLElement).hasPointerCapture(pointerId)) {
                (el as HTMLElement).releasePointerCapture(pointerId);
            }
        }
    } catch {
        // Ignore
    }
}

export function OcclusionBox({ settings, onCommit, onClose }: OcclusionBoxProps): VNode {
    const [rect, setRect] = useState<OcclusionRect>(() =>
        clampOcclusionRect(
            { x: settings.x, y: settings.y, width: settings.width, height: settings.height },
            getViewportSize()
        )
    );
    const [isDragging, setIsDragging] = useState(false);
    const [activeResize, setActiveResize] = useState<ResizeHandle | null>(null);
    const [announcement, setAnnouncement] = useState('');

    const rectRef = useRef<OcclusionRect>(rect);
    rectRef.current = rect;

    const settingsRef = useRef<OcclusionBoxSettings>(settings);
    settingsRef.current = settings;

    const dragStateRef = useRef<{
        pointerId: number;
        offsetX: number;
        offsetY: number;
        target: HTMLElement | null;
    } | null>(null);

    const resizeStateRef = useRef<{
        pointerId: number;
        handle: ResizeHandle;
        startX: number;
        startY: number;
        startRect: OcclusionRect;
        target: HTMLElement | null;
    } | null>(null);

    const announcementTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const announce = useCallback((msg: string) => {
        setAnnouncement(msg);
        if (announcementTimerRef.current) {
            clearTimeout(announcementTimerRef.current);
        }
        announcementTimerRef.current = setTimeout(() => {
            setAnnouncement('');
            announcementTimerRef.current = null;
        }, 1000);
    }, []);

    // Sync incoming settings prop when not actively dragging or resizing
    useEffect(() => {
        if (dragStateRef.current || resizeStateRef.current) return;
        const clamped = clampOcclusionRect(
            { x: settings.x, y: settings.y, width: settings.width, height: settings.height },
            getViewportSize()
        );
        setRect(clamped);
    }, [settings.x, settings.y, settings.width, settings.height]);

    // Re-clamp on viewport resize so box never gets lost off-screen
    useEffect(() => {
        if (typeof window === 'undefined') return;
        const handleWindowResize = () => {
            try {
                setRect((prev) => clampOcclusionRect(prev, getViewportSize()));
            } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                Logger.warn('OcclusionBox', `Ignored viewport resize error: ${msg}`);
            }
        };
        window.addEventListener('resize', handleWindowResize);
        return () => {
            try {
                window.removeEventListener('resize', handleWindowResize);
            } catch {
                // Ignore teardown error
            }
            if (announcementTimerRef.current) {
                clearTimeout(announcementTimerRef.current);
            }
        };
    }, []);

    const commitRect = useCallback((nextRect: OcclusionRect) => {
        try {
            const cur = settingsRef.current;
            onCommit({
                ...cur,
                x: nextRect.x,
                y: nextRect.y,
                width: nextRect.width,
                height: nextRect.height
            });
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            Logger.warn('OcclusionBox', `Failed to commit occlusion rect: ${msg}`);
        }
    }, [onCommit]);

    // Drag handlers
    const startDrag = useCallback((e: PointerEvent, allowSurface: boolean) => {
        try {
            if (e.button !== 0) return;
            const targetEl = e.target as HTMLElement | null;
            if (allowSurface && targetEl) {
                const interactive = targetEl.closest('button, input, select, textarea, a, [data-resize-handle]');
                if (interactive) return;
            }
            e.preventDefault();
            const currentRect = rectRef.current;
            const captureTarget = (e.currentTarget as HTMLElement | null) || targetEl;
            dragStateRef.current = {
                pointerId: e.pointerId,
                offsetX: e.clientX - currentRect.x,
                offsetY: e.clientY - currentRect.y,
                target: captureTarget
            };
            safeSetPointerCapture(captureTarget, e.pointerId);
            setIsDragging(true);
        } catch (err) {
            dragStateRef.current = null;
            setIsDragging(false);
            const msg = err instanceof Error ? err.message : String(err);
            Logger.warn('OcclusionBox', `Error in startDrag: ${msg}`);
        }
    }, []);

    const handleDragMove = useCallback((e: PointerEvent) => {
        try {
            const state = dragStateRef.current;
            if (!state || state.pointerId !== e.pointerId) return;
            const nextRect = clampOcclusionRect(
                {
                    ...rectRef.current,
                    x: e.clientX - state.offsetX,
                    y: e.clientY - state.offsetY
                },
                getViewportSize()
            );
            rectRef.current = nextRect;
            setRect(nextRect);
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            Logger.warn('OcclusionBox', `Error in handleDragMove: ${msg}`);
        }
    }, []);

    const endDrag = useCallback((e?: PointerEvent) => {
        try {
            const state = dragStateRef.current;
            if (!state) return;
            if (e && state.pointerId !== e.pointerId) return;
            safeReleasePointerCapture(state.target, state.pointerId);
            dragStateRef.current = null;
            setIsDragging(false);
            commitRect(rectRef.current);
        } catch (err) {
            dragStateRef.current = null;
            setIsDragging(false);
            const msg = err instanceof Error ? err.message : String(err);
            Logger.warn('OcclusionBox', `Error in endDrag: ${msg}`);
        }
    }, [commitRect]);

    // Resize handlers
    const startResize = useCallback((handle: ResizeHandle, e: PointerEvent) => {
        try {
            if (e.button !== 0) return;
            e.preventDefault();
            e.stopPropagation();
            const captureTarget = e.currentTarget as HTMLElement | null;
            resizeStateRef.current = {
                pointerId: e.pointerId,
                handle,
                startX: e.clientX,
                startY: e.clientY,
                startRect: { ...rectRef.current },
                target: captureTarget
            };
            safeSetPointerCapture(captureTarget, e.pointerId);
            setActiveResize(handle);
        } catch (err) {
            resizeStateRef.current = null;
            setActiveResize(null);
            const msg = err instanceof Error ? err.message : String(err);
            Logger.warn('OcclusionBox', `Error in startResize: ${msg}`);
        }
    }, []);

    const handleResizeMove = useCallback((e: PointerEvent) => {
        try {
            const state = resizeStateRef.current;
            if (!state || state.pointerId !== e.pointerId) return;
            const dx = e.clientX - state.startX;
            const dy = e.clientY - state.startY;
            const nextRect = computeResizedRect(state.startRect, state.handle, dx, dy, getViewportSize());
            rectRef.current = nextRect;
            setRect(nextRect);
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            Logger.warn('OcclusionBox', `Error in handleResizeMove: ${msg}`);
        }
    }, []);

    const endResize = useCallback((e?: PointerEvent) => {
        try {
            const state = resizeStateRef.current;
            if (!state) return;
            if (e && state.pointerId !== e.pointerId) return;
            safeReleasePointerCapture(state.target, state.pointerId);
            resizeStateRef.current = null;
            setActiveResize(null);
            commitRect(rectRef.current);
        } catch (err) {
            resizeStateRef.current = null;
            setActiveResize(null);
            const msg = err instanceof Error ? err.message : String(err);
            Logger.warn('OcclusionBox', `Error in endResize: ${msg}`);
        }
    }, [commitRect]);

    // Keyboard movement on drag handle & Escape to dismiss
    const handleHandleKeyDown = useCallback((e: KeyboardEvent) => {
        try {
            const step = e.shiftKey ? 40 : 15;
            let dx = 0;
            let dy = 0;
            let label = '';

            switch (e.key) {
                case 'ArrowLeft':
                    dx = -step;
                    label = 'moved left';
                    break;
                case 'ArrowRight':
                    dx = step;
                    label = 'moved right';
                    break;
                case 'ArrowUp':
                    dy = -step;
                    label = 'moved up';
                    break;
                case 'ArrowDown':
                    dy = step;
                    label = 'moved down';
                    break;
                case 'Escape':
                    e.preventDefault();
                    onClose();
                    return;
                default:
                    return;
            }

            e.preventDefault();
            const nextRect = clampOcclusionRect(
                {
                    ...rectRef.current,
                    x: rectRef.current.x + dx,
                    y: rectRef.current.y + dy
                },
                getViewportSize()
            );
            rectRef.current = nextRect;
            setRect(nextRect);
            commitRect(nextRect);
            announce(`Occlusion box ${label}`);
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            Logger.warn('OcclusionBox', `Error in handleHandleKeyDown: ${msg}`);
        }
    }, [announce, commitRect, onClose]);

    const handleBoxKeyDown = useCallback((e: KeyboardEvent) => {
        try {
            if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
            }
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            Logger.warn('OcclusionBox', `Error in handleBoxKeyDown: ${msg}`);
        }
    }, [onClose]);

    const handleColorChange = useCallback((color: string) => {
        try {
            onCommit({
                ...settingsRef.current,
                ...rectRef.current,
                color
            });
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            Logger.warn('OcclusionBox', `Error in handleColorChange: ${msg}`);
        }
    }, [onCommit]);

    const handleOpacityChange = useCallback((opacity: number) => {
        try {
            const clamped = Math.round(Math.min(OCCLUSION_MAX_OPACITY, Math.max(OCCLUSION_MIN_OPACITY, opacity)) * 100) / 100;
            onCommit({
                ...settingsRef.current,
                ...rectRef.current,
                opacity: clamped
            });
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            Logger.warn('OcclusionBox', `Error in handleOpacityChange: ${msg}`);
        }
    }, [onCommit]);

    const handleSafeClose = useCallback(() => {
        try {
            onClose();
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            Logger.warn('OcclusionBox', `Error in handleSafeClose: ${msg}`);
        }
    }, [onClose]);

    const isPeekMode = settings.opacity <= 0.45;
    const opacityPercent = Math.round(settings.opacity * 100);

    return (
        <div
            id="algo-occlusion-box"
            className={`algo-occlusion-box${isDragging ? ' is-dragging' : ''}${activeResize ? ' is-resizing' : ''}`}
            role="region"
            aria-label="Active-recall occlusion box"
            style={{
                left: `${rect.x}px`,
                top: `${rect.y}px`,
                width: `${rect.width}px`,
                height: `${rect.height}px`
            }}
            onKeyDown={handleBoxKeyDown}
            onPointerDown={(e) => startDrag(e, true)}
            onPointerMove={handleDragMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onLostPointerCapture={endDrag}
        >
            {/* Occlusion fill surface with independent opacity so controls remain legible */}
            <div
                className="algo-occlusion-fill"
                style={{
                    backgroundColor: settings.color,
                    opacity: String(settings.opacity)
                }}
                aria-hidden="true"
            />

            {/* Compact top toolbar */}
            <div className="algo-occlusion-toolbar" role="toolbar" {...({ focusgroup: 'toolbar wrap' } as Record<string, string>)} aria-label="Occlusion box controls">
                <button
                    type="button"
                    className={`algo-occlusion-drag-handle${isDragging ? ' dragging' : ''}`}
                    aria-label="Move occlusion box. Use arrow keys to move."
                    title="Drag to move (or focus and use arrow keys)"
                    onPointerDown={(e) => {
                        e.stopPropagation();
                        startDrag(e, false);
                    }}
                    onPointerMove={handleDragMove}
                    onPointerUp={endDrag}
                    onPointerCancel={endDrag}
                    onLostPointerCapture={endDrag}
                    onKeyDown={handleHandleKeyDown}
                >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                        <circle cx="9" cy="6" r="2" />
                        <circle cx="15" cy="6" r="2" />
                        <circle cx="9" cy="12" r="2" />
                        <circle cx="15" cy="12" r="2" />
                        <circle cx="9" cy="18" r="2" />
                        <circle cx="15" cy="18" r="2" />
                    </svg>
                </button>

                <span className="algo-occlusion-divider" role="separator" aria-orientation="vertical" />

                <div className="algo-occlusion-colors" role="group" aria-label="Occlusion fill color">
                    {OCCLUSION_PRESET_COLORS.map((preset) => {
                        const isSelected = settings.color.toLowerCase() === preset.toLowerCase();
                        return (
                            <button
                                key={preset}
                                type="button"
                                className={`algo-occlusion-swatch${isSelected ? ' is-selected' : ''}`}
                                style={{ backgroundColor: preset }}
                                aria-label={`Set occlusion color to ${preset}`}
                                aria-pressed={isSelected}
                                title={preset}
                                onClick={() => handleColorChange(preset)}
                            />
                        );
                    })}
                    <input
                        type="color"
                        className="algo-occlusion-color-input"
                        aria-label="Custom occlusion fill color"
                        title="Custom color"
                        value={settings.color}
                        onInput={(e) => handleColorChange((e.currentTarget as HTMLInputElement).value)}
                        onChange={(e) => handleColorChange((e.currentTarget as HTMLInputElement).value)}
                    />
                </div>

                <span className="algo-occlusion-divider" role="separator" aria-orientation="vertical" />

                <div className="algo-occlusion-opacity-group" role="group" aria-label="Occlusion opacity controls">
                    <button
                        type="button"
                        className={`algo-occlusion-peek-btn${isPeekMode ? ' is-active' : ''}`}
                        aria-pressed={isPeekMode}
                        aria-label={isPeekMode ? 'Set solid opacity (100%)' : 'Peek through occlusion (30%)'}
                        title={isPeekMode ? 'Switch to Solid (100%)' : 'Quick Peek (30%)'}
                        onClick={() => handleOpacityChange(isPeekMode ? 1 : 0.3)}
                    >
                        {isPeekMode ? 'Solid' : 'Peek'}
                    </button>
                    <input
                        type="range"
                        className="algo-occlusion-opacity-slider"
                        min={OCCLUSION_MIN_OPACITY}
                        max={OCCLUSION_MAX_OPACITY}
                        step="0.05"
                        value={settings.opacity}
                        aria-label="Occlusion opacity"
                        aria-valuetext={`${opacityPercent}%`}
                        onInput={(e) => handleOpacityChange(parseFloat((e.currentTarget as HTMLInputElement).value))}
                        onChange={(e) => handleOpacityChange(parseFloat((e.currentTarget as HTMLInputElement).value))}
                    />
                    <span className="algo-occlusion-opacity-value" aria-hidden="true">
                        {opacityPercent}%
                    </span>
                </div>

                <button
                    type="button"
                    className="algo-occlusion-close-btn"
                    aria-label="Close occlusion box"
                    title="Close occlusion box (Esc)"
                    onClick={handleSafeClose}
                >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <line x1="18" y1="6" x2="6" y2="18" />
                        <line x1="6" y1="6" x2="18" y2="18" />
                    </svg>
                </button>
            </div>

            {/* 8-way edge and corner resize handles */}
            {RESIZE_HANDLES.map(({ dir, label }) => (
                <div
                    key={dir}
                    data-resize-handle={dir}
                    className={`algo-occlusion-resize algo-occlusion-resize-${dir}`}
                    role="separator"
                    aria-label={label}
                    onPointerDown={(e) => startResize(dir, e)}
                    onPointerMove={handleResizeMove}
                    onPointerUp={endResize}
                    onPointerCancel={endResize}
                    onLostPointerCapture={endResize}
                />
            ))}

            <div className="visually-hidden" aria-live="polite">
                {announcement}
            </div>
        </div>
    );
}
