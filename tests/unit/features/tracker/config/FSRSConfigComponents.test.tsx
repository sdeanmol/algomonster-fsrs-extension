/**
 * @file tests/unit/features/tracker/config/FSRSConfigComponents.test.tsx
 * @description Unit tests for FSRS configuration Preact sub-components.
 */

import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

jest.mock('@open-spaced-repetition/binding-wasm32-wasip1', () => ({
  FSRSBindingReview: jest.fn(),
  FSRSBindingItem: jest.fn(),
  computeParameters: jest.fn()
}));

import FsrsOptimizer from '../../../../../features/tracker/scheduler/fsrsOptimizer';
import FsrsOptimizerFast from '../../../../../features/tracker/scheduler/fsrsOptimizerFast';
import {
    WeightInputCard,
    WeightsInputsGrid,
    TagProfilesList,
    ModeToggle,
    PresetChips,
    FSRSConfigApp,
    FSRSConfigManager
} from '../../../../../features/tracker/config/fsrsConfig';

describe('FSRS Config Preact Components', () => {
    let container: HTMLDivElement;

    beforeEach(() => {
        container = document.createElement('div');
        document.body.appendChild(container);
    });

    afterEach(() => {
        render(null, container);
        container.remove();
        jest.restoreAllMocks();
    });

    describe('WeightInputCard', () => {
        it('renders weight index, tooltip info, and numeric input', () => {
            const onChange = jest.fn();
            render(
                <WeightInputCard
                    index={3}
                    value={5.8}
                    detail={{
                        title: 'Initial Stability (Easy)',
                        purpose: 'Initial interval for easy ratings',
                        significance: 'Gives effortless cards larger gap'
                    }}
                    onChange={onChange}
                />,
                container
            );

            expect(container.querySelector('.weight-index')?.textContent).toBe('w3');
            expect(container.querySelector('.weight-tooltip-title')?.textContent).toBe('Initial Stability (Easy)');

            const input = container.querySelector('#weight-input-3') as HTMLInputElement;
            expect(input).not.toBeNull();
            expect(input.value).toBe('5.8');

            input.value = '6.2';
            input.dispatchEvent(new Event('input', { bubbles: true }));
            expect(onChange).toHaveBeenCalledWith(3, 6.2);
        });
    });

    describe('WeightsInputsGrid', () => {
        it('renders all 17 weight inputs', () => {
            const weights = Array(17).fill(1.0);
            render(
                <WeightsInputsGrid
                    weights={weights}
                    defaultWeights={weights}
                    helpDetails={[]}
                />,
                container
            );

            const inputs = container.querySelectorAll('.weight-num-input');
            expect(inputs.length).toBe(17);
        });
    });

    describe('TagProfilesList', () => {
        it('renders empty message when no profiles exist', () => {
            render(<TagProfilesList topicWeights={{}} onDeleteProfile={jest.fn()} />, container);

            expect(container.textContent).toContain('No custom profiles saved yet');
        });

        it('renders tag badges, weights list, and handles delete button click', () => {
            const onDeleteProfile = jest.fn();
            const profiles = {
                dp: [0.4, 0.6, 2.4, 5.8, 4.93, 0.94, 0.86, 0.01, 1.49, 0.14, 0.94, 2.18, 0.05, 0.34, 1.26, 0.29, 2.61]
            };

            render(<TagProfilesList topicWeights={profiles} onDeleteProfile={onDeleteProfile} />, container);

            const badge = container.querySelector('.profile-tag-badge');
            expect(badge?.textContent).toBe('dp');

            const deleteBtn = container.querySelector('.delete-profile-btn') as HTMLElement;
            expect(deleteBtn).not.toBeNull();
            deleteBtn.click();
            expect(onDeleteProfile).toHaveBeenCalledWith('dp');
        });
    });

    describe('ModeToggle', () => {
        it('renders simple and advanced buttons and emits selection', () => {
            const onSelectMode = jest.fn();
            render(<ModeToggle currentMode="simple" onSelectMode={onSelectMode} />, container);

            const simpleBtn = container.querySelector('#mode-simple-btn') as HTMLElement;
            const advancedBtn = container.querySelector('#mode-advanced-btn') as HTMLElement;

            expect(simpleBtn.classList.contains('active')).toBe(true);
            expect(advancedBtn.classList.contains('active')).toBe(false);

            advancedBtn.click();
            expect(onSelectMode).toHaveBeenCalledWith('advanced');
        });
    });

    describe('PresetChips', () => {
        it('renders retention presets and highlights active preset', () => {
            const onSelectRetention = jest.fn();
            render(<PresetChips currentRetention={0.90} onSelectRetention={onSelectRetention} />, container);

            const chips = container.querySelectorAll('.preset-chip');
            expect(chips.length).toBe(4);

            // Optimal (90%) should be active
            const optimalChip = container.querySelector('[data-retention="0.9"]') as HTMLElement;
            expect(optimalChip?.classList.contains('active')).toBe(true);

            // Click intensive preset
            const intensiveChip = container.querySelector('[data-retention="0.95"]') as HTMLElement;
            intensiveChip.click();
            expect(onSelectRetention).toHaveBeenCalledWith(0.95);
        });
    });

    describe('FSRSConfigApp Root Component', () => {
        it('renders full FSRSConfigApp tree with mode toggle, sliders, inputs, and actions', () => {
            const manager = new FSRSConfigManager();
            render(<FSRSConfigApp manager={manager} />, container);

            expect(container.querySelector('.algorecall-brand-name')?.textContent).toBe('AlgoRecall');
            expect(container.querySelector('#page-title')?.textContent).toBe('FSRS Customizer');
            expect(container.querySelector('#reset-all-btn')).not.toBeNull();
            expect(container.querySelector('#back-to-popup-btn')).not.toBeNull();
            expect(container.querySelector('#retention-slider')).not.toBeNull();
            expect(container.querySelector('#decay-input')).not.toBeNull();
            expect(container.querySelector('#factor-input')).not.toBeNull();
            expect(container.querySelector('#opt-progress-section')).not.toBeNull();
            expect(container.querySelector('#weights-inputs-container')).not.toBeNull();
            expect(container.querySelector('#active-tag-profiles-list')).not.toBeNull();
            expect(container.querySelector('#status-toast')).not.toBeNull();
        });

        it('GAP-016: preserves original tag case in fsrsTopicWeights when saving tag profile', () => {
            (chrome.storage.local.get as any).mockImplementation((_keys: any, cb: (res: any) => void) => {
                cb({ fsrsTopicWeights: { 'dynamic programming': Array(17).fill(0.1) } });
            });
            (chrome.storage.local.set as any).mockImplementation((_data: any, cb?: () => void) => {
                if (cb) cb();
            });

            const manager = new FSRSConfigManager();
            act(() => { render(<FSRSConfigApp manager={manager} />, container); });

            // Call the manager API directly (bypasses jsdom async Preact state issues with native events)
            const newWeights = Array(17).fill(0.25);
            act(() => {
                manager.onAddTagProfile?.('Dynamic Programming', newWeights);
            });

            expect(chrome.storage.local.set).toHaveBeenCalledWith(
                { fsrsTopicWeights: { 'Dynamic Programming': newWeights } },
                expect.any(Function)
            );
        });

        it('GAP-028: saveParamsToStorage merges existing fsrsGlobalParams metadata (version, timestamp)', () => {
            (chrome.storage.local.get as any).mockImplementation((keys: any, cb: (res: any) => void) => {
                if (Array.isArray(keys) && keys.includes('fsrsGlobalParams')) {
                    cb({
                        fsrsGlobalParams: {
                            version: 'personalized',
                            timestamp: 1700000000000,
                            w: Array(17).fill(0.4),
                            decay: -0.5,
                            factor: 19 / 81,
                            requestRetention: 0.9
                        }
                    });
                } else {
                    cb({});
                }
            });
            (chrome.storage.local.set as any).mockImplementation((_data: any, cb?: () => void) => {
                if (cb) cb();
            });

            const manager = new FSRSConfigManager();
            act(() => { render(<FSRSConfigApp manager={manager} />, container); });

            // Switch to advanced mode so the save button is visible
            const advancedBtn = container.querySelector('#mode-advanced-btn') as HTMLButtonElement;
            act(() => { advancedBtn?.click(); });

            const saveBtn = container.querySelector('#save-global-btn') as HTMLButtonElement;
            act(() => { saveBtn.click(); });

            expect(chrome.storage.local.set).toHaveBeenCalledWith(
                expect.objectContaining({
                    fsrsGlobalParams: expect.objectContaining({
                        version: 'personalized',
                        timestamp: 1700000000000
                    })
                }),
                expect.any(Function)
            );
        });

        it('shows training spinner and is-training classes during WASM training and removes them on completion', async () => {
            (chrome.storage.local.get as any).mockImplementation((_keys: any, cb: (res: any) => void) => {
                cb({ fsrsCards: [] });
            });
            (chrome.storage.local.set as any).mockImplementation((_data: any, cb?: () => void) => {
                if (cb) cb();
            });

            let resolveTrain!: (weights: number[]) => void;
            const trainPromise = new Promise<number[]>((resolve) => {
                resolveTrain = resolve;
            });
            jest.spyOn(FsrsOptimizer.prototype, 'trainWeights').mockReturnValue(trainPromise);

            const manager = new FSRSConfigManager();
            act(() => { render(<FSRSConfigApp manager={manager} />, container); });

            const btn = container.querySelector('#btn-auto-train') as HTMLButtonElement;
            const progressFill = container.querySelector('#opt-progress-fill') as HTMLElement;
            expect(btn).not.toBeNull();
            expect(btn.querySelector('.opt-train-spinner')).toBeNull();
            expect(btn.classList.contains('is-training')).toBe(false);
            expect(progressFill.classList.contains('is-training')).toBe(false);

            act(() => {
                btn.click();
            });
            // Flush storage.local.get microtask
            await act(async () => {
                await Promise.resolve();
            });

            expect(btn.disabled).toBe(true);
            expect(btn.getAttribute('aria-busy')).toBe('true');
            expect(btn.classList.contains('is-training')).toBe(true);
            expect(btn.querySelector('.opt-train-spinner')).not.toBeNull();
            expect(progressFill.classList.contains('is-training')).toBe(true);
            expect(btn.textContent).toContain('Training...');

            await act(async () => {
                resolveTrain(Array(21).fill(0.5));
                await trainPromise;
            });

            expect(btn.disabled).toBe(false);
            expect(btn.classList.contains('is-training')).toBe(false);
            expect(btn.querySelector('.opt-train-spinner')).toBeNull();
            expect(progressFill.classList.contains('is-training')).toBe(false);
            expect(btn.textContent).toContain('Auto Train Weights');
        });

        it('removes training spinner and is-training classes after Fast JS optimizer fallback finishes', async () => {
            (chrome.storage.local.get as any).mockImplementation((_keys: any, cb: (res: any) => void) => {
                cb({ fsrsCards: [] });
            });
            (chrome.storage.local.set as any).mockImplementation((_data: any, cb?: () => void) => {
                if (cb) cb();
            });

            jest.spyOn(FsrsOptimizer.prototype, 'trainWeights').mockRejectedValue(new Error('WASM NotEnoughData'));
            let resolveFast!: (weights: number[]) => void;
            const fastPromise = new Promise<number[]>((resolve) => {
                resolveFast = resolve;
            });
            jest.spyOn(FsrsOptimizerFast.prototype, 'trainWeights').mockReturnValue(fastPromise);

            const manager = new FSRSConfigManager();
            act(() => { render(<FSRSConfigApp manager={manager} />, container); });

            const btn = container.querySelector('#btn-auto-train') as HTMLButtonElement;
            const progressFill = container.querySelector('#opt-progress-fill') as HTMLElement;

            act(() => {
                btn.click();
            });
            await act(async () => {
                await Promise.resolve();
                await Promise.resolve();
            });

            expect(btn.classList.contains('is-training')).toBe(true);
            expect(btn.querySelector('.opt-train-spinner')).not.toBeNull();
            expect(progressFill.classList.contains('is-training')).toBe(true);

            await act(async () => {
                resolveFast(Array(21).fill(0.4));
                await fastPromise;
            });

            expect(btn.disabled).toBe(false);
            expect(btn.classList.contains('is-training')).toBe(false);
            expect(btn.querySelector('.opt-train-spinner')).toBeNull();
            expect(progressFill.classList.contains('is-training')).toBe(false);
            expect(btn.textContent).toContain('Auto Train Weights');
        });
    });
});
