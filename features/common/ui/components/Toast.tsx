/**
 * @file Declarative Toast Notification Component (Preact)
 * @module features/common/ui/components/Toast
 * @description Listens for 'algorecall-toast' custom events or controlled props
 * to display animated status toast notifications declaratively.
 */

import { h, JSX } from 'preact';
import { useState, useEffect, useRef } from 'preact/hooks';

export type ToastVariant = 'default' | 'success' | 'warning' | 'danger';

export interface ToastProps {
    id?: string;
    message?: string;
    isVisible?: boolean;
    durationMs?: number;
    className?: string;
    variant?: ToastVariant;
}

export function Toast({
    id = 'status-toast',
    message: propMessage,
    isVisible: propVisible,
    durationMs = 2500,
    className = 'toast',
    variant: propVariant = 'default'
}: ToastProps): JSX.Element {
    const [message, setMessage] = useState<string>(propMessage || '');
    const [visible, setVisible] = useState<boolean>(propVisible || false);
    const [variant, setVariant] = useState<ToastVariant>(propVariant);
    const hideTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const durationRef = useRef(durationMs);
    durationRef.current = durationMs;

    useEffect(() => {
        setVariant(propVariant);
    }, [propVariant]);

    useEffect(() => {
        if (propMessage !== undefined) {
            setMessage(propMessage);
        }
    }, [propMessage]);

    useEffect(() => {
        if (propVisible !== undefined) {
            setVisible(propVisible);
            if (propVisible && durationMs > 0) {
                if (hideTimeoutRef.current) clearTimeout(hideTimeoutRef.current);
                hideTimeoutRef.current = setTimeout(() => {
                    setVisible(false);
                    hideTimeoutRef.current = null;
                }, durationMs);
            } else if (!propVisible && hideTimeoutRef.current) {
                clearTimeout(hideTimeoutRef.current);
                hideTimeoutRef.current = null;
            }
        }
    }, [propVisible, durationMs]);

    useEffect(() => {
        const handleToast = (event: Event) => {
            const customEvent = event as CustomEvent<{ message: string; durationMs?: number; variant?: ToastVariant }>;
            if (customEvent.detail && typeof customEvent.detail.message === 'string') {
                const text = customEvent.detail.message;
                setMessage(text);
                setVariant(customEvent.detail.variant ?? 'default');
                setVisible(true);

                if (hideTimeoutRef.current) clearTimeout(hideTimeoutRef.current);
                const dur = customEvent.detail.durationMs ?? durationRef.current;
                hideTimeoutRef.current = setTimeout(() => {
                    setVisible(false);
                    hideTimeoutRef.current = null;
                }, dur);
            }
        };

        if (typeof window !== 'undefined') {
            window.addEventListener('algorecall-toast', handleToast);
        }

        return () => {
            if (typeof window !== 'undefined') {
                window.removeEventListener('algorecall-toast', handleToast);
            }
            if (hideTimeoutRef.current) {
                clearTimeout(hideTimeoutRef.current);
                hideTimeoutRef.current = null;
            }
        };
    }, []);

    const variantClass = variant !== 'default' ? ` toast--${variant}` : '';

    return (
        <div
            id={id}
            className={`${className}${variantClass}${visible ? ' show' : ''}`}
            role="status"
            aria-live="polite"
            aria-atomic="true"
        >
            {message}
        </div>
    );
}
