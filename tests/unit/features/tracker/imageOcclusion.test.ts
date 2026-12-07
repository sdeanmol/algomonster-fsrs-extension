/**
 * @file tests/unit/features/tracker/imageOcclusion.test.ts
 * @description Unit tests for normalized image occlusion mask clamping, validation,
 * data URL MIME/size checks, and payload sanitization.
 */

import { describe, it, expect } from '@jest/globals';
import {
    clampPercentage,
    normalizeMask,
    isValidMask,
    validateImageDataUrl,
    sanitizeImageOcclusionData,
    estimateDataUrlBytes
} from '../../../../features/tracker/utils/imageOcclusion';

const SAMPLE_PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('imageOcclusion utilities', () => {
    describe('clampPercentage', () => {
        it('clamps out-of-range and non-finite numbers to [0, 100]', () => {
            expect(clampPercentage(-15)).toBe(0);
            expect(clampPercentage(125.456)).toBe(100);
            expect(clampPercentage(42.345)).toBe(42.35);
            expect(clampPercentage(NaN)).toBe(0);
            expect(clampPercentage(Infinity)).toBe(0);
        });
    });

    describe('normalizeMask', () => {
        it('normalizes negative widths/heights from reverse drags', () => {
            const mask = normalizeMask({ id: 'm1', x: 60, y: 70, w: -25, h: -30 });
            expect(mask).toEqual({ id: 'm1', x: 35, y: 40, w: 25, h: 30 });
        });

        it('clamps masks that overflow [0, 100] boundaries', () => {
            const overflowRight = normalizeMask({ id: 'm2', x: 85, y: 90, w: 30, h: 25 });
            expect(overflowRight).toEqual({ id: 'm2', x: 85, y: 90, w: 15, h: 10 });

            const overflowLeft = normalizeMask({ id: 'm3', x: -10, y: -5, w: 30, h: 20 });
            expect(overflowLeft).toEqual({ id: 'm3', x: 0, y: 0, w: 20, h: 15 });
        });
    });

    describe('isValidMask', () => {
        it('enforces minimum size and valid bounds', () => {
            expect(isValidMask({ id: 'ok', x: 10, y: 10, w: 20, h: 15 })).toBe(true);
            expect(isValidMask({ id: 'tiny', x: 10, y: 10, w: 0.5, h: 15 })).toBe(false);
            expect(isValidMask({ id: 'oob', x: 95, y: 10, w: 10, h: 10 })).toBe(false);
        });
    });

    describe('validateImageDataUrl & estimateDataUrlBytes', () => {
        it('accepts valid raster data URLs within size limit', () => {
            const res = validateImageDataUrl(SAMPLE_PNG_DATA_URL);
            expect(res.valid).toBe(true);
            expect(res.byteSize).toBeGreaterThan(0);
            expect(estimateDataUrlBytes(SAMPLE_PNG_DATA_URL)).toBe(res.byteSize);
        });

        it('rejects empty, SVG, or non-data URLs and oversized payloads', () => {
            expect(validateImageDataUrl('').valid).toBe(false);
            expect(validateImageDataUrl('https://evil.example/img.png').valid).toBe(false);
            expect(validateImageDataUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=').valid).toBe(false);
            expect(validateImageDataUrl(SAMPLE_PNG_DATA_URL, 10).valid).toBe(false);
        });
    });

    describe('sanitizeImageOcclusionData', () => {
        it('filters invalid masks and rejects invalid image URLs', () => {
            expect(sanitizeImageOcclusionData(null)).toBeUndefined();
            expect(sanitizeImageOcclusionData({ imageDataUrl: 'javascript:alert(1)', masks: [] })).toBeUndefined();

            const sanitized = sanitizeImageOcclusionData({
                imageDataUrl: SAMPLE_PNG_DATA_URL,
                masks: [
                    { id: 'valid', x: 10, y: 20, w: 30, h: 40 },
                    { id: 'too-small', x: 10, y: 20, w: 0.2, h: 0.2 }
                ]
            });

            expect(sanitized).toBeDefined();
            expect(sanitized?.masks).toHaveLength(1);
            expect(sanitized?.masks[0].id).toBe('valid');
        });
    });
});
