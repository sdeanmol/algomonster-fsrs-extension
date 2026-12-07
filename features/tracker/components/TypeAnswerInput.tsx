/**
 * @file features/tracker/components/TypeAnswerInput.tsx
 * @description Pure Preact component for Type-the-Answer active recall cards.
 * Captures user input, runs normalized diff scoring on Enter or button submit,
 * and displays word-level match/missing/extra feedback.
 */

import { h, VNode } from 'preact';
import { useState, useEffect } from 'preact/hooks';
import { scoreTypeAnswer, TypeAnswerResult } from '../utils/clozeParser';

export interface TypeAnswerInputProps {
    /** Expected target invariant or answer text. */
    expectedAnswer: string;
    /** Optional controlled input value. */
    value?: string;
    /** Input placeholder text. */
    placeholder?: string;
    /** Disables input and submission when true. */
    disabled?: boolean;
    /** Whether the card answer has already been revealed externally. */
    revealed?: boolean;
    /** Optional CSS class name for the wrapper. */
    className?: string;
    /** Callback invoked on input change. */
    onChange?: (value: string) => void;
    /** Callback invoked when the user submits via Enter or the Check button. */
    onSubmit?: (result: TypeAnswerResult, userInput: string) => void;
}

/**
 * Pure Preact component for Type-the-Answer recall and diff comparison.
 */
export function TypeAnswerInput({
    expectedAnswer,
    value,
    placeholder = 'Type the core invariant or answer, then press Enter...',
    disabled = false,
    revealed = false,
    className = '',
    onChange,
    onSubmit
}: TypeAnswerInputProps): VNode {
    const [internalValue, setInternalValue] = useState<string>(value ?? '');
    const [submittedResult, setSubmittedResult] = useState<TypeAnswerResult | null>(null);

    const currentValue = value !== undefined ? value : internalValue;

    // Reset previous submission feedback when expected answer changes (e.g. next card)
    useEffect(() => {
        setSubmittedResult(null);
        if (value === undefined) {
            setInternalValue('');
        }
    }, [expectedAnswer]);

    const handleInput = (nextVal: string) => {
        if (value === undefined) {
            setInternalValue(nextVal);
        }
        onChange?.(nextVal);
    };

    const handleCheck = () => {
        if (disabled) return;
        const result = scoreTypeAnswer(currentValue, expectedAnswer);
        setSubmittedResult(result);
        onSubmit?.(result, currentValue);
    };

    const activeResult = submittedResult ?? (revealed && currentValue.trim().length > 0
        ? scoreTypeAnswer(currentValue, expectedAnswer)
        : null);

    const matchLabel = activeResult
        ? activeResult.isExactMatch
            ? 'Exact Match'
            : activeResult.isNormalizedMatch
                ? 'Correct (Normalized)'
                : `${Math.round(activeResult.score * 100)}% Match`
        : '';

    const statusClass = activeResult
        ? activeResult.isNormalizedMatch
            ? 'type-answer-pass'
            : activeResult.score >= 0.5
                ? 'type-answer-partial'
                : 'type-answer-miss'
        : '';

    return (
        <div className={`type-answer-container ${className}`.trim()}>
            <div className="type-answer-input-row">
                <input
                    type="text"
                    className="type-answer-input"
                    aria-label="Type your answer"
                    placeholder={placeholder}
                    value={currentValue}
                    disabled={disabled}
                    onInput={(e) => handleInput((e.target as HTMLInputElement).value)}
                    onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.key === 'Enter') {
                            e.preventDefault();
                            handleCheck();
                        }
                    }}
                />
                <button
                    type="button"
                    className="btn btn-secondary btn-sm type-answer-check-btn"
                    disabled={disabled}
                    onClick={handleCheck}
                >
                    Check
                </button>
            </div>

            {activeResult ? (
                <div
                    className={`type-answer-diff ${statusClass}`}
                    role="status"
                    aria-live="polite"
                >
                    <div className="type-answer-diff-header">
                        <span className="type-answer-score-badge">{matchLabel}</span>
                    </div>
                    <div className="type-answer-diff-tokens">
                        {activeResult.tokens.map((token, idx) => (
                            <span
                                key={idx}
                                className={`diff-token diff-${token.status}`}
                                data-diff-status={token.status}
                            >
                                {token.text}
                            </span>
                        ))}
                    </div>
                    {!activeResult.isNormalizedMatch && expectedAnswer ? (
                        <div className="type-answer-expected">
                            <strong>Expected:</strong> <span>{expectedAnswer}</span>
                        </div>
                    ) : null}
                </div>
            ) : null}
        </div>
    );
}
