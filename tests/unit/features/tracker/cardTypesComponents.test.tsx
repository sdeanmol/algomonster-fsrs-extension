/**
 * @file tests/unit/features/tracker/cardTypesComponents.test.tsx
 * @description Component tests for ClozeRenderer, TypeAnswerInput, ImageOcclusionEditor,
 * and ImageOcclusionViewer using real Preact rendering and DOM events.
 */

import { h, render, options } from 'preact';
import { act } from 'preact/test-utils';
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { ClozeRenderer } from '../../../../features/tracker/components/ClozeRenderer';
import { TypeAnswerInput } from '../../../../features/tracker/components/TypeAnswerInput';
import { ImageOcclusionEditor } from '../../../../features/tracker/components/ImageOcclusionEditor';
import { ImageOcclusionViewer } from '../../../../features/tracker/components/ImageOcclusionViewer';

const SAMPLE_PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function flushPromises(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0));
}

describe('MF-09 & MF-11 Preact Card Type Components', () => {
    let container: HTMLDivElement;
    let origRaf: typeof options.requestAnimationFrame;

    beforeEach(() => {
        origRaf = options.requestAnimationFrame;
        options.requestAnimationFrame = (cb: () => void) => cb();
        container = document.createElement('div');
        document.body.appendChild(container);
    });

    afterEach(() => {
        options.requestAnimationFrame = origRaf;
        render(null, container);
        container.remove();
        jest.restoreAllMocks();
    });

    describe('ClozeRenderer', () => {
        it('masks active cloze tokens before reveal and highlights them after reveal', () => {
            const text = 'Use {{c1::two pointers::technique}} and {{c2::O(1)}} space.';

            render(<ClozeRenderer text={text} activeIndex={1} revealed={false} />, container);
            const masked = container.querySelector('[data-cloze-state="masked"]');
            expect(masked).not.toBeNull();
            expect(masked?.textContent).toBe('[technique]');
            expect(container.querySelector('[data-cloze-state="inactive"]')?.textContent).toBe('O(1)');
            expect(container.textContent).not.toContain('two pointers');

            render(<ClozeRenderer text={text} activeIndex={1} revealed={true} />, container);
            const revealed = container.querySelector('[data-cloze-state="revealed"]');
            expect(revealed).not.toBeNull();
            expect(revealed?.textContent).toBe('two pointers');
        });

        it('preserves fenced code blocks and inline code without parsing cloze inside', () => {
            const text = 'Hint {{c1::DP}}\n```js\nconst s = "{{c1::ignored}}";\n```';
            render(<ClozeRenderer text={text} activeIndex={1} revealed={false} />, container);

            const maskedTokens = container.querySelectorAll('[data-cloze-state="masked"]');
            expect(maskedTokens).toHaveLength(1);
            expect(container.querySelector('pre.cloze-code-block')?.textContent).toContain('{{c1::ignored}}');
        });

        it('handles empty text gracefully and supports click-to-reveal', () => {
            render(<ClozeRenderer text="" revealed={false} />, container);
            expect(container.querySelector('[data-empty="true"]')).not.toBeNull();

            const onRevealClick = jest.fn();
            render(<ClozeRenderer text="{{c1::heap}}" revealed={false} onRevealClick={onRevealClick} />, container);
            const masked = container.querySelector('[data-cloze-state="masked"]') as HTMLElement;
            masked.click();
            expect(onRevealClick).toHaveBeenCalledTimes(1);
        });
    });

    describe('TypeAnswerInput', () => {
        it('evaluates typed answer on Enter and displays word-level diff', () => {
            const onSubmit = jest.fn();
            render(
                <TypeAnswerInput
                    expectedAnswer="monotonic stack"
                    onSubmit={onSubmit}
                />,
                container
            );

            const input = container.querySelector('.type-answer-input') as HTMLInputElement;
            act(() => {
                input.value = 'monotonic queue';
                input.dispatchEvent(new Event('input', { bubbles: true }));
            });
            act(() => {
                input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
            });

            expect(onSubmit).toHaveBeenCalledTimes(1);
            const diff = container.querySelector('.type-answer-diff');
            expect(diff).not.toBeNull();
            expect(diff?.textContent).toContain('50% Match');
            expect(container.querySelector('.diff-match')?.textContent).toBe('monotonic');
            expect(container.querySelector('.diff-extra')?.textContent).toBe('queue');
            expect(container.querySelector('.diff-missing')?.textContent).toBe('stack');
        });

        it('shows Exact Match when input matches expected answer', () => {
            render(<TypeAnswerInput expectedAnswer="binary search" />, container);
            const input = container.querySelector('.type-answer-input') as HTMLInputElement;
            act(() => {
                input.value = 'binary search';
                input.dispatchEvent(new Event('input', { bubbles: true }));
            });
            act(() => {
                (container.querySelector('.type-answer-check-btn') as HTMLButtonElement).click();
            });

            expect(container.querySelector('.type-answer-score-badge')?.textContent).toBe('Exact Match');
        });
    });

    describe('ImageOcclusionEditor', () => {
        it('draws normalized mask rectangles and deletes a mask', () => {
            const onChange = jest.fn();
            render(
                <ImageOcclusionEditor
                    value={{ imageDataUrl: SAMPLE_PNG_DATA_URL, masks: [] }}
                    onChange={onChange}
                />,
                container
            );

            const stage = container.querySelector('[data-testid="occlusion-canvas-stage"]') as HTMLElement;
            jest.spyOn(stage, 'getBoundingClientRect').mockReturnValue({
                left: 0,
                top: 0,
                width: 200,
                height: 100,
                right: 200,
                bottom: 100,
                x: 0,
                y: 0,
                toJSON: () => ({})
            });

            act(() => {
                stage.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 20, clientY: 10, button: 0 }));
            });
            act(() => {
                stage.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 100, clientY: 60 }));
            });
            act(() => {
                stage.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 100, clientY: 60 }));
            });

            expect(onChange).toHaveBeenCalledTimes(1);
            const updated = onChange.mock.calls[0][0] as { imageDataUrl: string; masks: any[] };
            expect(updated.masks).toHaveLength(1);
            expect(updated.masks[0]).toMatchObject({ x: 10, y: 10, w: 40, h: 50 });

            // Re-render with the new mask and delete it
            render(<ImageOcclusionEditor value={updated} onChange={onChange} />, container);
            const deleteBtn = container.querySelector('.occlusion-mask-delete') as HTMLButtonElement;
            deleteBtn.click();
            expect(onChange).toHaveBeenCalledTimes(2);
            expect((onChange.mock.calls[1][0] as any).masks).toEqual([]);
        });

        it('displays an error banner when an invalid image file is uploaded', async () => {
            const onChange = jest.fn();
            render(<ImageOcclusionEditor value={null} onChange={onChange} />, container);

            const fileInput = container.querySelector('.occlusion-file-input') as HTMLInputElement;
            const badBlob = new Blob(['<svg></svg>'], { type: 'image/svg+xml' });
            Object.defineProperty(fileInput, 'files', { value: [badBlob], configurable: true });
            await act(async () => {
                fileInput.dispatchEvent(new Event('change', { bubbles: true }));
                await flushPromises();
            });

            const alert = container.querySelector('[role="alert"]');
            expect(alert).not.toBeNull();
            expect(alert?.textContent).toContain('Unsupported image format');
        });
    });

    describe('ImageOcclusionViewer', () => {
        it('toggles individual mask reveal state on click and supports Reveal All', () => {
            const onMaskToggle = jest.fn();
            render(
                <ImageOcclusionViewer
                    data={{
                        imageDataUrl: SAMPLE_PNG_DATA_URL,
                        masks: [
                            { id: 'm1', x: 10, y: 10, w: 20, h: 20, label: 'Node A' },
                            { id: 'm2', x: 50, y: 50, w: 25, h: 25 }
                        ]
                    }}
                    onMaskToggle={onMaskToggle}
                />,
                container
            );

            const mask1 = container.querySelector('[data-mask-id="m1"]') as HTMLButtonElement;
            expect(mask1.getAttribute('data-revealed')).toBe('false');
            expect(mask1.textContent).toContain('Node A');

            act(() => {
                mask1.click();
            });
            expect(onMaskToggle).toHaveBeenCalledWith('m1', true);
            expect(mask1.getAttribute('data-revealed')).toBe('true');

            const revealAllBtn = container.querySelector('.occlusion-reveal-all-btn') as HTMLButtonElement;
            act(() => {
                revealAllBtn.click();
            });
            const mask2 = container.querySelector('[data-mask-id="m2"]') as HTMLButtonElement;
            expect(mask2.getAttribute('data-revealed')).toBe('true');
        });
    });
});
