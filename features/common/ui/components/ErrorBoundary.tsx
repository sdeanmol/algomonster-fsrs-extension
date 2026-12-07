/**
 * @file features/common/ui/components/ErrorBoundary.tsx
 * @description Reusable Preact ErrorBoundary for host-page widgets and extension pages.
 * Contains render/lifecycle exceptions so they never propagate to the host page or
 * leave extension pages blank.
 */

import { h, Component, ComponentChildren } from 'preact';
import { Logger } from '@common/logger';

export interface ErrorBoundaryProps {
    /** Subsystem or root name used in error logs. */
    name?: string;
    /** Heading shown in the fallback UI. */
    fallbackTitle?: string;
    /** Changing this key resets any caught error state. */
    resetKey?: unknown;
    /** Use a compact inline fallback suited for host-page widgets/toasts. */
    compact?: boolean;
    /** Optional custom fallback renderer. */
    fallback?: (errorMessage: string, reset: () => void) => ComponentChildren;
    /** Optional hook invoked after logging the caught error. */
    onError?: (error: unknown, errorInfo: unknown) => void;
    children?: ComponentChildren;
}

export interface ErrorBoundaryState {
    hasError: boolean;
    errorMessage: string;
}

/**
 * Reusable Preact error boundary with safe logging, optional resetKey,
 * and compact vs. full-page fallback UIs.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
    constructor(props: ErrorBoundaryProps) {
        super(props);
        this.state = { hasError: false, errorMessage: '' };
    }

    static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
        const errorMessage = error instanceof Error ? error.message : String(error ?? 'Unknown error');
        return { hasError: true, errorMessage };
    }

    componentDidCatch(error: unknown, errorInfo?: unknown): void {
        try {
            const context = this.props.name || 'ErrorBoundary';
            const errorMessage = error instanceof Error ? error.message : String(error ?? 'Unknown error');
            Logger.error(context, `Render error caught by ErrorBoundary: ${errorMessage}`, {
                err: error,
                errorInfo
            });
            if (typeof this.props.onError === 'function') {
                this.props.onError(error, errorInfo);
            }
        } catch {
            // Never allow error-boundary logging to throw or propagate to host page
        }
    }

    componentDidUpdate(prevProps: ErrorBoundaryProps): void {
        if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
            this.setState({ hasError: false, errorMessage: '' });
        }
    }

    private handleReset = (): void => {
        this.setState({ hasError: false, errorMessage: '' });
    };

    private handleReload = (): void => {
        try {
            if (typeof window !== 'undefined' && window.location && typeof window.location.reload === 'function') {
                window.location.reload();
            }
        } catch {
            // Ignore reload failures
        }
    };

    render(): ComponentChildren {
        if (this.state.hasError) {
            if (typeof this.props.fallback === 'function') {
                try {
                    return this.props.fallback(this.state.errorMessage, this.handleReset);
                } catch {
                    // Fall through to built-in fallback
                }
            }

            const title = this.props.fallbackTitle || 'Something went wrong';

            if (this.props.compact) {
                return (
                    <div
                        class="algo-error-boundary algo-error-boundary--compact"
                        role="alert"
                        style={{
                            padding: '10px 12px',
                            borderRadius: 'var(--radius-sm, 8px)',
                            background: 'var(--md-danger-container, rgba(127, 29, 29, 0.92))',
                            border: '1px solid var(--md-danger-border, rgba(248, 113, 113, 0.45))',
                            color: 'var(--md-on-danger-container, #fecaca)',
                            fontFamily: 'var(--font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif)',
                            fontSize: '12px',
                            lineHeight: '1.4'
                        }}
                    >
                        <div style={{ fontWeight: 600, marginBottom: '4px' }}>{title}</div>
                        <div style={{ opacity: 0.85, marginBottom: '8px', wordBreak: 'break-word' }}>
                            {this.state.errorMessage}
                        </div>
                        <button
                            type="button"
                            onClick={this.handleReset}
                            style={{
                                minHeight: '28px',
                                padding: '5px 12px',
                                borderRadius: 'var(--radius-pill, 9999px)',
                                border: '1px solid var(--md-danger-border, rgba(242, 139, 130, 0.35))',
                                background: 'var(--md-danger, #d93025)',
                                color: 'var(--md-on-primary, #fff)',
                                fontSize: 'var(--text-sm, 12px)',
                                fontWeight: 600,
                                cursor: 'pointer'
                            }}
                        >
                            Retry
                        </button>
                    </div>
                );
            }

            return (
                <div
                    class="error-card algo-error-boundary p-6 bg-red-900/20 border border-red-500/30 rounded-xl text-red-300"
                    role="alert"
                    style={{
                        padding: '20px',
                        borderRadius: 'var(--radius-md, 12px)',
                        background: 'var(--md-danger-container, rgba(127, 29, 29, 0.25))',
                        border: '1px solid var(--md-danger-border, rgba(239, 68, 68, 0.35))',
                        color: 'var(--md-on-danger-container, #fca5a5)',
                        margin: '16px auto',
                        maxWidth: '520px',
                        fontFamily: 'var(--font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif)',
                        boxShadow: 'var(--shadow-1, none)'
                    }}
                >
                    <h4 class="font-bold text-lg mb-2" style={{ margin: '0 0 8px 0', fontSize: '15px', fontWeight: 700 }}>
                        {title}
                    </h4>
                    <p class="text-sm opacity-80 mb-4" style={{ margin: '0 0 14px 0', fontSize: '13px', opacity: 0.88, wordBreak: 'break-word', lineHeight: '1.45' }}>
                        {this.state.errorMessage}
                    </p>
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                        <button
                            type="button"
                            class="px-4 py-2 bg-red-600/40 hover:bg-red-600/60 text-white text-xs font-semibold rounded-lg transition-colors"
                            onClick={this.handleReset}
                            style={{
                                minHeight: 'var(--control-height-md, 36px)',
                                padding: '7px 14px',
                                borderRadius: 'var(--radius-pill, 9999px)',
                                border: '1px solid var(--md-danger-border, rgba(242, 139, 130, 0.35))',
                                background: 'var(--md-surface-2, rgba(220, 38, 38, 0.25))',
                                color: 'var(--md-on-danger-container, #fff)',
                                fontSize: 'var(--text-sm, 12px)',
                                fontWeight: 600,
                                cursor: 'pointer'
                            }}
                        >
                            Try Again
                        </button>
                        <button
                            type="button"
                            class="px-4 py-2 bg-red-600/40 hover:bg-red-600/60 text-white text-xs font-semibold rounded-lg transition-colors"
                            onClick={this.handleReload}
                            style={{
                                minHeight: 'var(--control-height-md, 36px)',
                                padding: '7px 14px',
                                borderRadius: 'var(--radius-pill, 9999px)',
                                border: '1px solid var(--md-danger-border, rgba(242, 139, 130, 0.35))',
                                background: 'var(--md-danger, #d93025)',
                                color: 'var(--md-on-primary, #fff)',
                                fontSize: 'var(--text-sm, 12px)',
                                fontWeight: 600,
                                cursor: 'pointer'
                            }}
                        >
                            Reload Page
                        </button>
                    </div>
                </div>
            );
        }

        return this.props.children;
    }
}

export default ErrorBoundary;
