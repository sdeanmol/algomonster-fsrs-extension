/**
 * @file features/tracker/components/ImageOcclusionEditor.tsx
 * @description Pure Preact component for uploading/pasting diagram images and
 * drawing/deleting normalized `[x%, y%, w%, h%]` occlusion mask rectangles.
 */

import { h, VNode } from 'preact';
import { useState, useRef } from 'preact/hooks';
import {
    ImageOcclusionData,
    ImageOcclusionMask,
    compressImageFileToDataUrl,
    normalizeMask,
    isValidMask
} from '../utils/imageOcclusion';

export interface ImageOcclusionEditorProps {
    /** Current image occlusion payload (`imageDataUrl` + `masks`). */
    value?: ImageOcclusionData | null;
    /** Called whenever the image or mask list changes (or `undefined` when removed). */
    onChange: (next: ImageOcclusionData | undefined) => void;
    /** Disables editing controls when true. */
    disabled?: boolean;
    /** Optional CSS class name for the wrapper. */
    className?: string;
}

interface DragState {
    startX: number;
    startY: number;
    currentX: number;
    currentY: number;
}

/**
 * Converts pointer client coordinates to percentage `[0, 100]` relative to `el`.
 */
function getRelativePercent(el: HTMLElement, clientX: number, clientY: number): { x: number; y: number } {
    const rect = el.getBoundingClientRect();
    const width = rect.width > 0 ? rect.width : 100;
    const height = rect.height > 0 ? rect.height : 100;
    const x = ((clientX - rect.left) / width) * 100;
    const y = ((clientY - rect.top) / height) * 100;
    return { x, y };
}

/**
 * Pure Preact component for editing card-embedded image occlusion masks.
 */
export function ImageOcclusionEditor({
    value,
    onChange,
    disabled = false,
    className = ''
}: ImageOcclusionEditorProps): VNode {
    const [dragState, setDragState] = useState<DragState | null>(null);
    const [errorMsg, setErrorMsg] = useState<string | null>(null);
    const [isProcessing, setIsProcessing] = useState<boolean>(false);
    const stageRef = useRef<HTMLDivElement | null>(null);

    const imageDataUrl = value?.imageDataUrl || '';
    const masks: ImageOcclusionMask[] = Array.isArray(value?.masks) ? value.masks : [];

    const handleImageBlob = async (blob: Blob) => {
        if (disabled) return;
        setErrorMsg(null);
        if (blob.type && !['image/webp', 'image/png', 'image/jpeg', 'image/gif'].includes(blob.type.toLowerCase())) {
            setErrorMsg('Unsupported image format. Please use WebP, PNG, JPEG, or GIF.');
            return;
        }
        setIsProcessing(true);
        try {
            const dataUrl = await compressImageFileToDataUrl(blob);
            onChange({ imageDataUrl: dataUrl, masks: [] });
        } catch (err) {
            const msg = err instanceof Error ? err.message : 'Failed to load image.';
            setErrorMsg(msg);
        } finally {
            setIsProcessing(false);
        }
    };

    const handleFileChange = (e: Event) => {
        const input = e.target as HTMLInputElement;
        const file = input.files?.[0];
        if (file) {
            void handleImageBlob(file);
        }
        input.value = '';
    };

    const handlePaste = (e: ClipboardEvent) => {
        if (disabled) return;
        const items = e.clipboardData?.items;
        if (items) {
            for (let i = 0; i < items.length; i++) {
                if (items[i].type.startsWith('image/')) {
                    const blob = items[i].getAsFile();
                    if (blob) {
                        e.preventDefault();
                        void handleImageBlob(blob);
                        return;
                    }
                }
            }
        }
        const files = e.clipboardData?.files;
        if (files && files.length > 0 && files[0].type.startsWith('image/')) {
            e.preventDefault();
            void handleImageBlob(files[0]);
        }
    };

    const handlePointerDown = (e: PointerEvent) => {
        if (disabled || !imageDataUrl || !stageRef.current) return;
        if (e.button !== undefined && e.button !== 0) return;
        const pt = getRelativePercent(stageRef.current, e.clientX, e.clientY);
        setDragState({
            startX: pt.x,
            startY: pt.y,
            currentX: pt.x,
            currentY: pt.y
        });
    };

    const handlePointerMove = (e: PointerEvent) => {
        if (!dragState || !stageRef.current) return;
        const pt = getRelativePercent(stageRef.current, e.clientX, e.clientY);
        setDragState((prev) => (prev ? { ...prev, currentX: pt.x, currentY: pt.y } : null));
    };

    const handlePointerUp = () => {
        if (!dragState || !imageDataUrl) {
            setDragState(null);
            return;
        }
        const candidate = normalizeMask({
            x: dragState.startX,
            y: dragState.startY,
            w: dragState.currentX - dragState.startX,
            h: dragState.currentY - dragState.startY
        });
        setDragState(null);

        if (isValidMask(candidate)) {
            onChange({
                imageDataUrl,
                masks: [...masks, candidate]
            });
        }
    };

    const handleDeleteMask = (maskId: string) => {
        if (disabled || !imageDataUrl) return;
        onChange({
            imageDataUrl,
            masks: masks.filter((m) => m.id !== maskId)
        });
    };

    const handleClearMasks = () => {
        if (disabled || !imageDataUrl) return;
        onChange({ imageDataUrl, masks: [] });
    };

    const handleRemoveImage = () => {
        if (disabled) return;
        setErrorMsg(null);
        setDragState(null);
        onChange(undefined);
    };

    const draftPreview = dragState
        ? normalizeMask({
              id: '__draft__',
              x: dragState.startX,
              y: dragState.startY,
              w: dragState.currentX - dragState.startX,
              h: dragState.currentY - dragState.startY
          })
        : null;

    return (
        <div
            className={`image-occlusion-editor ${className}`.trim()}
            onPaste={handlePaste}
            tabIndex={0}
        >
            <div className="occlusion-editor-toolbar">
                <label className="btn btn-secondary btn-sm occlusion-upload-label">
                    {imageDataUrl ? 'Replace Diagram' : 'Upload Diagram'}
                    <input
                        type="file"
                        className="occlusion-file-input"
                        accept="image/png,image/jpeg,image/webp,image/gif"
                        aria-label="Upload diagram image"
                        disabled={disabled || isProcessing}
                        onChange={handleFileChange}
                    />
                </label>

                {imageDataUrl ? (
                    <span className="occlusion-mask-count" data-testid="occlusion-mask-count">
                        {masks.length} {masks.length === 1 ? 'mask' : 'masks'}
                    </span>
                ) : (
                    <span className="occlusion-paste-hint">
                        Upload or paste (Ctrl/Cmd+V) a diagram image, then drag to draw masks.
                    </span>
                )}

                {imageDataUrl && masks.length > 0 ? (
                    <button
                        type="button"
                        className="btn btn-secondary btn-sm occlusion-clear-btn"
                        disabled={disabled}
                        onClick={handleClearMasks}
                    >
                        Clear Masks
                    </button>
                ) : null}

                {imageDataUrl ? (
                    <button
                        type="button"
                        className="btn btn-secondary btn-sm occlusion-remove-img-btn"
                        disabled={disabled}
                        onClick={handleRemoveImage}
                    >
                        Remove Image
                    </button>
                ) : null}
            </div>

            {errorMsg ? (
                <div className="occlusion-error-banner" role="alert">
                    {errorMsg}
                </div>
            ) : null}

            {isProcessing ? (
                <div className="occlusion-processing-status" role="status">
                    Processing image...
                </div>
            ) : null}

            {imageDataUrl ? (
                <div
                    ref={stageRef}
                    className="occlusion-canvas-stage"
                    data-testid="occlusion-canvas-stage"
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                >
                    <img
                        src={imageDataUrl}
                        alt="Diagram with occlusion masks"
                        className="occlusion-stage-image"
                        draggable={false}
                    />

                    {masks.map((mask, idx) => (
                        <div
                            key={mask.id}
                            className="occlusion-editor-mask"
                            data-mask-id={mask.id}
                            style={{
                                left: `${mask.x}%`,
                                top: `${mask.y}%`,
                                width: `${mask.w}%`,
                                height: `${mask.h}%`
                            }}
                        >
                            <span className="occlusion-mask-badge">{idx + 1}</span>
                            <button
                                type="button"
                                className="occlusion-mask-delete"
                                aria-label={`Delete mask ${idx + 1}`}
                                disabled={disabled}
                                onPointerDown={(e) => e.stopPropagation()}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    handleDeleteMask(mask.id);
                                }}
                            >
                                ×
                            </button>
                        </div>
                    ))}

                    {draftPreview && draftPreview.w > 0 && draftPreview.h > 0 ? (
                        <div
                            className="occlusion-editor-mask occlusion-draft-mask"
                            style={{
                                left: `${draftPreview.x}%`,
                                top: `${draftPreview.y}%`,
                                width: `${draftPreview.w}%`,
                                height: `${draftPreview.h}%`
                            }}
                        />
                    ) : null}
                </div>
            ) : null}
        </div>
    );
}
