/**
 * @file Preact Accessible Toggle Switch Component
 * @module features/common/ui/components/Toggle
 * @context Shared Preact UI Component (Options Pages, Popup, Settings Modals)
 * @description Standardized, accessible switch toggle replacing repetitive imperative toggle boilerplate.
 * Renders an accessible checkbox switch accompanied by primary labels and secondary descriptions.
 */

import { h, JSX } from 'preact';

/**
 * Props for the Toggle component.
 */
export interface ToggleProps {
    /** Optional HTML ID attribute for input-label binding */
    id?: string;
    /** Current checked state of the switch */
    checked: boolean;
    /** Callback invoked with the new boolean state when toggled */
    onChange: (checked: boolean) => void;
    /** Primary descriptive text label displayed next to the toggle */
    label?: string;
    /** Optional secondary subtitle or help text explaining the toggle's function */
    description?: string;
    /** Whether the toggle is disabled and non-interactive */
    disabled?: boolean;
    /** Optional additional CSS class names for styling customization */
    className?: string;
    /** Optional accessible label when no visible label prop is provided */
    ariaLabel?: string;
}

/**
 * Reusable accessible toggle switch component for settings and preference toggles.
 *
 * @param props - Component properties defining value, callback, labels, and state.
 * @returns JSX rendered toggle switch row element.
 */
export function Toggle({
    id,
    checked,
    onChange,
    label,
    description,
    disabled = false,
    className = '',
    ariaLabel
}: ToggleProps): JSX.Element {
    const handleChange = (e: Event) => {
        const target = e.target as HTMLInputElement;
        onChange(target.checked);
    };

    const descriptionId = id && description ? `${id}-description` : undefined;

    return (
        <div
            className={`toggle-control-group ${className}`.trim()}
            style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '12px',
                minHeight: 'var(--control-height-md, 36px)',
                width: '100%',
                opacity: disabled ? 0.55 : 1
            }}
        >
            {label && (
                <div className="toggle-text-label" style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                    <label
                        htmlFor={id}
                        style={{
                            cursor: disabled ? 'not-allowed' : 'pointer',
                            fontWeight: 500,
                            fontSize: '13.5px',
                            lineHeight: '1.35',
                            color: 'var(--md-text-high, inherit)'
                        }}
                    >
                        {label}
                    </label>
                    {description && (
                        <span
                            id={descriptionId}
                            className="toggle-description"
                            style={{
                                fontSize: '12px',
                                lineHeight: '1.4',
                                color: 'var(--md-text-low, inherit)',
                                opacity: 0.85
                            }}
                        >
                            {description}
                        </span>
                    )}
                </div>
            )}
            <label className="switch" style={{ position: 'relative', display: 'inline-block', width: '44px', height: '24px', flexShrink: 0 }}>
                <input
                    type="checkbox"
                    id={id}
                    role="switch"
                    checked={checked}
                    aria-checked={checked ? 'true' : 'false'}
                    aria-disabled={disabled ? 'true' : undefined}
                    aria-label={!label ? ariaLabel : undefined}
                    aria-describedby={descriptionId}
                    onChange={handleChange}
                    disabled={disabled}
                    style={{ opacity: 0, width: 0, height: 0 }}
                />
                <span
                    className="slider round"
                    style={{
                        cursor: disabled ? 'not-allowed' : 'pointer'
                    }}
                />
            </label>
        </div>
    );
}

