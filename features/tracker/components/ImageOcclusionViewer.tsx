/**
 * @file features/tracker/components/ImageOcclusionViewer.tsx
 * @description Pure Preact component for reviewing card-embedded diagrams with
 * interactive click-to-reveal normalized `[x%, y%, w%, h%]` occlusion masks.
 */

import { h, VNode } from 'preact';
import { useState, useEffect } from 'preact/hooks';
import { ImageOcclusionData, ImageOcclusionMask } from '../utils/imageOcclusion';

export interface ImageOcclusionViewerProps {
    /** Image occlusion payload (`imageDataUrl` + `masks`). */
    data: ImageOcclusionData;
    /** When true, forces all masks to be revealed (e.g., card answer revealed). */
    revealedAll?: boolean;
    /** Whether to show the Reveal/Hide All control bar. Defaults to `true`. */
    showControls?: boolean;
    /** Optional CSS class name for the outer wrapper. */
    className?: string;
    /** Optional callback when a mask's reveal state is toggled. */
    onMaskToggle?: (maskId: string, isRevealed: boolean) => void;
}

/**
 * Pure Preact component rendering an occluded diagram with click-to-reveal masks.
 */
export function ImageOcclusionViewer({
    data,
    revealedAll = false,
    showControls = true,
    className = '',
    onMaskToggle
}: ImageOcclusionViewerProps): VNode | null {
    const [revealedIds, setRevealedIds] = useState<string[]>([]);

    const masks: ImageOcclusionMask[] = Array.isArray(data?.masks) ? data.masks : [];

    // Reset per-mask reveals if the underlying image changes
    useEffect(() => {
        setRevealedIds([]);
    }, [data?.imageDataUrl]);

    if (!data?.imageDataUrl) {
        return null;
    }

    const toggleMask = (maskId: string) => {
        const currentlyRevealed = revealedAll || revealedIds.includes(maskId);
        const nextRevealed = !currentlyRevealed;
        setRevealedIds((prev) =>
            nextRevealed
                ? (prev.includes(maskId) ? prev : [...prev, maskId])
                : prev.filter((id) => id !== maskId)
        );
        onMaskToggle?.(maskId, nextRevealed);
    };

    const allIndividuallyRevealed = masks.length > 0 && masks.every((m) => revealedIds.includes(m.id));
    const areAllRevealed = revealedAll || allIndividuallyRevealed;

    const handleToggleAll = () => {
        if (areAllRevealed) {
            setRevealedIds([]);
        } else {
            setRevealedIds(masks.map((m) => m.id));
        }
    };

    return (
        <div className={`image-occlusion-viewer ${className}`.trim()}>
            {showControls && masks.length > 0 ? (
                <div className="occlusion-viewer-controls">
                    <span className="occlusion-viewer-hint">
                        Click any mask to reveal ({masks.length} {masks.length === 1 ? 'mask' : 'masks'})
                    </span>
                    <button
                        type="button"
                        className="btn btn-secondary btn-sm occlusion-reveal-all-btn"
                        disabled={revealedAll}
                        onClick={handleToggleAll}
                    >
                        {areAllRevealed ? 'Hide All Masks' : 'Reveal All Masks'}
                    </button>
                </div>
            ) : null}

            <div className="occlusion-viewer-stage">
                <img
                    src={data.imageDataUrl}
                    alt="Diagram with interactive occlusion masks"
                    className="occlusion-viewer-image"
                    draggable={false}
                />
                {masks.map((mask, idx) => {
                    const isMaskRevealed = revealedAll || revealedIds.includes(mask.id);
                    return (
                        <button
                            key={mask.id}
                            type="button"
                            className={`occlusion-viewer-mask ${isMaskRevealed ? 'occlusion-mask-revealed' : 'occlusion-mask-hidden'}`}
                            data-mask-id={mask.id}
                            data-revealed={String(isMaskRevealed)}
                            aria-pressed={isMaskRevealed}
                            aria-label={`Occlusion mask ${idx + 1}: ${isMaskRevealed ? 'revealed' : 'hidden'}`}
                            style={{
                                left: `${mask.x}%`,
                                top: `${mask.y}%`,
                                width: `${mask.w}%`,
                                height: `${mask.h}%`
                            }}
                            onClick={() => toggleMask(mask.id)}
                        >
                            {!isMaskRevealed ? (
                                <span className="occlusion-mask-label">
                                    {mask.label || `#${idx + 1}`}
                                </span>
                            ) : null}
                        </button>
                    );
                })}
            </div>
        </div>
    );
}
