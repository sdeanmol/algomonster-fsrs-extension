import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { ErrorBoundary } from '../../../../../features/common/ui/components/ErrorBoundary';
import { Logger } from '../../../../../features/common/logger';

function Boom({ shouldThrow = true }: { shouldThrow?: boolean }) {
    if (shouldThrow) {
        throw new Error('Widget exploded');
    }
    return <div class="ok-child">Healthy content</div>;
}

describe('ErrorBoundary', () => {
    let container: HTMLElement;

    beforeEach(() => {
        container = document.createElement('div');
        document.body.appendChild(container);
    });

    afterEach(() => {
        render(null, container);
        container.remove();
        jest.restoreAllMocks();
    });

    it('renders children normally when no error is thrown', () => {
        render(
            <ErrorBoundary name="TestRoot">
                <Boom shouldThrow={false} />
            </ErrorBoundary>,
            container
        );
        expect(container.querySelector('.ok-child')?.textContent).toBe('Healthy content');
        expect(container.querySelector('.algo-error-boundary')).toBeNull();
    });

    it('contains render error in compact host-page widget mode without throwing', () => {
        const logSpy = jest.spyOn(Logger, 'error').mockImplementation(() => {});

        expect(() => {
            act(() => {
                render(
                    <ErrorBoundary name="TrackerApp" compact fallbackTitle="Widget Error">
                        <Boom />
                    </ErrorBoundary>,
                    container
                );
            });
        }).not.toThrow();

        const alert = container.querySelector('.algo-error-boundary--compact');
        expect(alert).not.toBeNull();
        expect(alert?.getAttribute('role')).toBe('alert');
        expect(alert?.textContent).toContain('Widget Error');
        expect(alert?.textContent).toContain('Widget exploded');
        expect(logSpy).toHaveBeenCalledWith(
            'TrackerApp',
            expect.stringContaining('Widget exploded'),
            expect.any(Object)
        );
    });

    it('contains render error in full-page extension mode without throwing', () => {
        const logSpy = jest.spyOn(Logger, 'error').mockImplementation(() => {});

        expect(() => {
            act(() => {
                render(
                    <ErrorBoundary name="PopupApp">
                        <Boom />
                    </ErrorBoundary>,
                    container
                );
            });
        }).not.toThrow();

        const card = container.querySelector('.error-card.algo-error-boundary');
        expect(card).not.toBeNull();
        expect(card?.getAttribute('role')).toBe('alert');
        expect(card?.textContent).toContain('Something went wrong');
        expect(card?.textContent).toContain('Widget exploded');
        expect(logSpy).toHaveBeenCalledTimes(1);
    });

    it('resets error state when resetKey changes', () => {
        jest.spyOn(Logger, 'error').mockImplementation(() => {});

        act(() => {
            render(
                <ErrorBoundary name="TabRoot" resetKey="tab-1">
                    <Boom shouldThrow={true} />
                </ErrorBoundary>,
                container
            );
        });
        expect(container.querySelector('.algo-error-boundary')).not.toBeNull();

        act(() => {
            render(
                <ErrorBoundary name="TabRoot" resetKey="tab-2">
                    <Boom shouldThrow={false} />
                </ErrorBoundary>,
                container
            );
        });
        expect(container.querySelector('.algo-error-boundary')).toBeNull();
        expect(container.querySelector('.ok-child')?.textContent).toBe('Healthy content');
    });

    it('never throws even when Logger.error and onError throw', () => {
        jest.spyOn(Logger, 'error').mockImplementation(() => {
            throw new Error('Logger failed');
        });
        const throwingOnError = jest.fn(() => {
            throw new Error('onError failed');
        });

        expect(() => {
            act(() => {
                render(
                    <ErrorBoundary name="HostWidget" compact onError={throwingOnError}>
                        <Boom />
                    </ErrorBoundary>,
                    container
                );
            });
        }).not.toThrow();

        expect(container.querySelector('.algo-error-boundary--compact')).not.toBeNull();
    });
});
