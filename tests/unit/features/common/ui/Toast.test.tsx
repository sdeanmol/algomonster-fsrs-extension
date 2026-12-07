/**
 * @file tests/unit/features/common/ui/Toast.test.tsx
 * @description Unit tests for the declarative Toast component and its variants.
 */

import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { Toast } from '../../../../../features/common/ui/components/Toast';

describe('Toast component', () => {
    let container: HTMLDivElement;

    beforeEach(() => {
        jest.useFakeTimers();
        container = document.createElement('div');
        document.body.appendChild(container);
    });

    afterEach(() => {
        render(null, container);
        container.remove();
        jest.useRealTimers();
    });

    it('renders default and semantic variant classes via props', () => {
        act(() => {
            render(<Toast message="Saved" isVisible={true} variant="success" />, container);
        });
        const toastEl = container.querySelector('#status-toast') as HTMLElement;
        expect(toastEl).not.toBeNull();
        expect(toastEl.className).toContain('toast--success');
        expect(toastEl.className).toContain('show');
        expect(toastEl.textContent).toBe('Saved');

        act(() => {
            render(<Toast message="Warn" isVisible={true} variant="warning" />, container);
        });
        expect(toastEl.className).toContain('toast--warning');

        act(() => {
            render(<Toast message="Error" isVisible={true} variant="danger" />, container);
        });
        expect(toastEl.className).toContain('toast--danger');
    });

    it('updates message, variant, and auto-hides on algorecall-toast custom event', () => {
        act(() => {
            render(<Toast durationMs={1000} />, container);
        });
        const toastEl = container.querySelector('#status-toast') as HTMLElement;
        expect(toastEl.className).not.toContain('show');

        act(() => {
            window.dispatchEvent(new CustomEvent('algorecall-toast', {
                detail: { message: 'Backup complete', variant: 'success', durationMs: 500 }
            }));
        });

        expect(toastEl.textContent).toBe('Backup complete');
        expect(toastEl.className).toContain('toast--success');
        expect(toastEl.className).toContain('show');

        act(() => {
            jest.advanceTimersByTime(500);
        });
        expect(toastEl.className).not.toContain('show');
    });
});
