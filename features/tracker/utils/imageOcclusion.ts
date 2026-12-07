/**
 * @file features/tracker/utils/imageOcclusion.ts
 * @description Utilities for normalized `[x%, y%, w%, h%]` image occlusion masks,
 * coordinate clamping, data URL validation, and CSP-safe image compression.
 */

/**
 * A single rectangular occlusion mask in normalized percentage coordinates `[0, 100]`.
 */
export interface ImageOcclusionMask {
    /** Unique mask identifier. */
    id: string;
    /** Left edge percentage `[0, 100]`. */
    x: number;
    /** Top edge percentage `[0, 100]`. */
    y: number;
    /** Width percentage `[0, 100 - x]`. */
    w: number;
    /** Height percentage `[0, 100 - y]`. */
    h: number;
    /** Optional short label for the occluded region. */
    label?: string;
}

/**
 * Card-embedded image occlusion payload stored on a card or draft.
 */
export interface ImageOcclusionData {
    /** Compressed WebP/PNG/JPEG base64 data URL. */
    imageDataUrl: string;
    /** Normalized percentage occlusion masks overlaid on the image. */
    masks: ImageOcclusionMask[];
}

export const MIN_MASK_SIZE_PCT = 1;
export const MAX_IMAGE_DATA_URL_BYTES = 2 * 1024 * 1024; // 2 MB
export const DEFAULT_MAX_IMAGE_DIMENSION = 1280;
export const DEFAULT_IMAGE_QUALITY = 0.82;

const ALLOWED_IMAGE_MIME_PREFIXES = [
    'data:image/webp;base64,',
    'data:image/png;base64,',
    'data:image/jpeg;base64,',
    'data:image/gif;base64,'
];

/**
 * Clamps a numeric coordinate/dimension to `[0, 100]`, rounding to 2 decimal places.
 * Non-finite inputs (`NaN`, `Infinity`) normalize to `0`.
 */
export function clampPercentage(value: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        return 0;
    }
    const clamped = Math.max(0, Math.min(100, value));
    return Math.round(clamped * 100) / 100;
}

/**
 * Generates a deterministic-friendly unique mask ID.
 */
export function createMaskId(): string {
    return `mask-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Normalizes and clamps a mask rectangle to `[0, 100]` bounds.
 * Supports negative `w` or `h` (e.g., from right-to-left or bottom-to-top drags).
 */
export function normalizeMask(
    raw: Partial<ImageOcclusionMask> & { x: number; y: number; w: number; h: number }
): ImageOcclusionMask {
    const rawX = typeof raw.x === 'number' && Number.isFinite(raw.x) ? raw.x : 0;
    const rawY = typeof raw.y === 'number' && Number.isFinite(raw.y) ? raw.y : 0;
    const rawW = typeof raw.w === 'number' && Number.isFinite(raw.w) ? raw.w : 0;
    const rawH = typeof raw.h === 'number' && Number.isFinite(raw.h) ? raw.h : 0;

    const left = rawW < 0 ? rawX + rawW : rawX;
    const top = rawH < 0 ? rawY + rawH : rawY;
    const width = Math.abs(rawW);
    const height = Math.abs(rawH);

    // Clamp left/top first, then clamp width/height so x + w <= 100 and y + h <= 100.
    // If left < 0, trim the portion outside [0, 100].
    const x = clampPercentage(left);
    const y = clampPercentage(top);

    const overflowLeft = left < 0 ? Math.abs(left) : 0;
    const overflowTop = top < 0 ? Math.abs(top) : 0;

    const adjustedW = Math.max(0, width - overflowLeft);
    const adjustedH = Math.max(0, height - overflowTop);

    const w = clampPercentage(Math.min(adjustedW, 100 - x));
    const h = clampPercentage(Math.min(adjustedH, 100 - y));

    const result: ImageOcclusionMask = {
        id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : createMaskId(),
        x,
        y,
        w,
        h
    };

    if (typeof raw.label === 'string' && raw.label.trim()) {
        result.label = raw.label.trim();
    }

    return result;
}

/**
 * Returns true if a normalized mask meets minimum size and bounds constraints.
 */
export function isValidMask(mask: ImageOcclusionMask, minSizePct: number = MIN_MASK_SIZE_PCT): boolean {
    if (!mask || typeof mask !== 'object') return false;
    const { x, y, w, h } = mask;
    if (![x, y, w, h].every((v) => typeof v === 'number' && Number.isFinite(v))) {
        return false;
    }
    if (x < 0 || x > 100 || y < 0 || y > 100) return false;
    if (w < minSizePct || h < minSizePct) return false;
    if (x + w > 100.01 || y + h > 100.01) return false;
    return true;
}

/**
 * Estimates decoded binary byte size of a base64 data URL.
 */
export function estimateDataUrlBytes(dataUrl: string): number {
    if (typeof dataUrl !== 'string') return 0;
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) return 0;
    const base64 = dataUrl.slice(commaIdx + 1).trim();
    if (!base64) return 0;
    const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
    return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

/**
 * Validates that an image data URL uses an allowed raster MIME type (MV3 CSP-safe, no SVG/scripts)
 * and does not exceed `maxBytes`.
 */
export function validateImageDataUrl(
    dataUrl: string,
    maxBytes: number = MAX_IMAGE_DATA_URL_BYTES
): { valid: boolean; error?: string; byteSize: number } {
    if (typeof dataUrl !== 'string' || dataUrl.trim().length === 0) {
        return { valid: false, error: 'Image data URL is empty.', byteSize: 0 };
    }

    const trimmed = dataUrl.trim();
    const hasAllowedPrefix = ALLOWED_IMAGE_MIME_PREFIXES.some((prefix) =>
        trimmed.toLowerCase().startsWith(prefix)
    );
    if (!hasAllowedPrefix) {
        return {
            valid: false,
            error: 'Unsupported image format. Please use WebP, PNG, JPEG, or GIF.',
            byteSize: 0
        };
    }

    const byteSize = estimateDataUrlBytes(trimmed);
    if (byteSize === 0) {
        return { valid: false, error: 'Image payload is empty.', byteSize: 0 };
    }
    if (byteSize > maxBytes) {
        const mb = (maxBytes / (1024 * 1024)).toFixed(1);
        return {
            valid: false,
            error: `Image exceeds maximum size of ${mb} MB.`,
            byteSize
        };
    }

    return { valid: true, byteSize };
}

/**
 * Reads a `Blob`/`File` as a data URL using `FileReader`.
 */
export function readBlobAsDataUrl(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        if (typeof FileReader === 'undefined') {
            reject(new Error('FileReader is unavailable in this environment.'));
            return;
        }
        const reader = new FileReader();
        reader.onload = () => {
            if (typeof reader.result === 'string') {
                resolve(reader.result);
            } else {
                reject(new Error('Failed to read image as data URL.'));
            }
        };
        reader.onerror = () => {
            reject(reader.error || new Error('Failed to read image file.'));
        };
        reader.readAsDataURL(blob);
    });
}

/**
 * Compresses/resizes an image `Blob` into a WebP (or PNG fallback) data URL when
 * `OffscreenCanvas` and `createImageBitmap` are available, otherwise reads and validates directly.
 */
export async function compressImageFileToDataUrl(
    file: Blob,
    options?: {
        maxDimension?: number;
        quality?: number;
        maxBytes?: number;
    }
): Promise<string> {
    const maxDimension = options?.maxDimension ?? DEFAULT_MAX_IMAGE_DIMENSION;
    const quality = options?.quality ?? DEFAULT_IMAGE_QUALITY;
    const maxBytes = options?.maxBytes ?? MAX_IMAGE_DATA_URL_BYTES;

    if (
        typeof OffscreenCanvas !== 'undefined' &&
        typeof createImageBitmap === 'function'
    ) {
        try {
            const bitmap = await createImageBitmap(file);
            let targetW = bitmap.width;
            let targetH = bitmap.height;

            if (targetW > maxDimension || targetH > maxDimension) {
                const scale = Math.min(maxDimension / targetW, maxDimension / targetH);
                targetW = Math.max(1, Math.round(targetW * scale));
                targetH = Math.max(1, Math.round(targetH * scale));
            }

            const canvas = new OffscreenCanvas(targetW, targetH);
            const ctx = canvas.getContext('2d');
            if (ctx) {
                ctx.drawImage(bitmap, 0, 0, targetW, targetH);
                bitmap.close?.();
                const webpBlob = await canvas.convertToBlob({ type: 'image/webp', quality });
                const dataUrl = await readBlobAsDataUrl(webpBlob);
                const check = validateImageDataUrl(dataUrl, maxBytes);
                if (!check.valid) {
                    throw new Error(check.error || 'Compressed image failed validation.');
                }
                return dataUrl;
            }
            bitmap.close?.();
        } catch {
            // Fall through to direct FileReader path
        }
    }

    const rawDataUrl = await readBlobAsDataUrl(file);
    const check = validateImageDataUrl(rawDataUrl, maxBytes);
    if (!check.valid) {
        throw new Error(check.error || 'Image failed validation.');
    }
    return rawDataUrl;
}

/**
 * Normalizes an `ImageOcclusionData` object, filtering out invalid masks.
 */
export function sanitizeImageOcclusionData(data: ImageOcclusionData | null | undefined): ImageOcclusionData | undefined {
    if (!data || typeof data.imageDataUrl !== 'string') return undefined;
    const check = validateImageDataUrl(data.imageDataUrl);
    if (!check.valid) return undefined;
    const masks = Array.isArray(data.masks)
        ? data.masks.map((m) => normalizeMask(m)).filter((m) => isValidMask(m))
        : [];
    return {
        imageDataUrl: data.imageDataUrl.trim(),
        masks
    };
}
