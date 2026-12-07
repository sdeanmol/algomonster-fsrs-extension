/**
 * @file tests/unit/features/tracker/cardTypesComponents.test.tsx
 * @description Component tests for ClozeRenderer, ImageOcclusionEditor,
 * and ImageOcclusionViewer using real Preact rendering and DOM events.
 */

import { h, render, options } from 'preact';
import { act } from 'preact/test-utils';
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { ClozeRenderer } from '../../../../features/tracker/components/ClozeRenderer';

describe('MF-09 Preact Card Type Components', () => {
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
});
