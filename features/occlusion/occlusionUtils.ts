/**
 * @file Geometry, Clamping, and Normalization Utilities for the Active-Recall Occlusion Box
 * @module features/occlusion/occlusionUtils
 */

import { OcclusionBoxSettings } from '../../types/domain';
import {
    DEFAULT_OCCLUSION_SETTINGS,
    OCCLUSION_MAX_OPACITY,
    OCCLUSION_MIN_HEIGHT,
    OCCLUSION_MIN_OPACITY,
    OCCLUSION_MIN_WIDTH
} from '@common/constants';

export type ResizeHandle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export interface OcclusionRect {
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface ViewportSize {
    width: number;
    height: number;
}

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/**
 * Clamps a numeric value to `[min, max]`.
 */
export function clampNumber(value: number, min: number, max: number): number {
    if (!Number.isFinite(value)) return min;
    if (max < min) return min;
    return Math.min(max, Math.max(min, value));
}

/**
 * Normalizes an arbitrary occlusion settings object (e.g. from storage or backup)
 * into a valid `OcclusionBoxSettings` with safe bounds and defaults.
 */
export function normalizeOcclusionSettings(raw: unknown): OcclusionBoxSettings {
    const obj = (typeof raw === 'object' && raw !== null && !Array.isArray(raw))
        ? (raw as Record<string, unknown>)
        : {};

    const enabled = typeof obj.enabled === 'boolean'
        ? obj.enabled
        : DEFAULT_OCCLUSION_SETTINGS.enabled;

    const rawColor = typeof obj.color === 'string' ? obj.color.trim() : '';
    const color = HEX_COLOR_RE.test(rawColor) ? rawColor : DEFAULT_OCCLUSION_SETTINGS.color;

    const rawOpacity = typeof obj.opacity === 'number' ? obj.opacity : DEFAULT_OCCLUSION_SETTINGS.opacity;
    const opacity = Math.round(clampNumber(rawOpacity, OCCLUSION_MIN_OPACITY, OCCLUSION_MAX_OPACITY) * 100) / 100;

    const rawWidth = typeof obj.width === 'number' && Number.isFinite(obj.width)
        ? obj.width
        : DEFAULT_OCCLUSION_SETTINGS.width;
    const width = Math.max(OCCLUSION_MIN_WIDTH, Math.round(rawWidth));

    const rawHeight = typeof obj.height === 'number' && Number.isFinite(obj.height)
        ? obj.height
        : DEFAULT_OCCLUSION_SETTINGS.height;
    const height = Math.max(OCCLUSION_MIN_HEIGHT, Math.round(rawHeight));

    const rawX = typeof obj.x === 'number' && Number.isFinite(obj.x) ? obj.x : DEFAULT_OCCLUSION_SETTINGS.x;
    const rawY = typeof obj.y === 'number' && Number.isFinite(obj.y) ? obj.y : DEFAULT_OCCLUSION_SETTINGS.y;

    return {
        enabled,
        color,
        opacity,
        x: Math.max(0, Math.round(rawX)),
        y: Math.max(0, Math.round(rawY)),
        width,
        height
    };
}

/**
 * Clamps a rectangle's dimensions and position so it remains completely within the viewport
 * and respects minimum dimensions (unless the viewport itself is smaller).
 */
export function clampOcclusionRect(rect: OcclusionRect, viewport: ViewportSize): OcclusionRect {
    const vpWidth = Math.max(OCCLUSION_MIN_WIDTH, Number.isFinite(viewport.width) ? viewport.width : 1280);
    const vpHeight = Math.max(OCCLUSION_MIN_HEIGHT, Number.isFinite(viewport.height) ? viewport.height : 720);

    const width = Math.round(clampNumber(rect.width, OCCLUSION_MIN_WIDTH, vpWidth));
    const height = Math.round(clampNumber(rect.height, OCCLUSION_MIN_HEIGHT, vpHeight));

    const maxX = Math.max(0, vpWidth - width);
    const maxY = Math.max(0, vpHeight - height);

    const x = Math.round(clampNumber(rect.x, 0, maxX));
    const y = Math.round(clampNumber(rect.y, 0, maxY));

    return { x, y, width, height };
}

/**
 * Computes the next clamped rectangle during a resize drag from the given handle.
 */
export function computeResizedRect(
    startRect: OcclusionRect,
    handle: ResizeHandle,
    dx: number,
    dy: number,
    viewport: ViewportSize
): OcclusionRect {
    const vpWidth = Math.max(OCCLUSION_MIN_WIDTH, Number.isFinite(viewport.width) ? viewport.width : 1280);
    const vpHeight = Math.max(OCCLUSION_MIN_HEIGHT, Number.isFinite(viewport.height) ? viewport.height : 720);

    let left = startRect.x;
    let top = startRect.y;
    let right = startRect.x + startRect.width;
    let bottom = startRect.y + startRect.height;

    if (handle.includes('e')) {
        right = clampNumber(right + dx, left + OCCLUSION_MIN_WIDTH, vpWidth);
    }
    if (handle.includes('w')) {
        left = clampNumber(left + dx, 0, right - OCCLUSION_MIN_WIDTH);
    }
    if (handle.includes('s')) {
        bottom = clampNumber(bottom + dy, top + OCCLUSION_MIN_HEIGHT, vpHeight);
    }
    if (handle.includes('n')) {
        top = clampNumber(top + dy, 0, bottom - OCCLUSION_MIN_HEIGHT);
    }

    return clampOcclusionRect(
        {
            x: left,
            y: top,
            width: right - left,
            height: bottom - top
        },
        { width: vpWidth, height: vpHeight }
    );
}
