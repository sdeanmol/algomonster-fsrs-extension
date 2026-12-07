import { h, render } from 'preact';
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import {
    TrackerCardReviewView,
    TrackerApp,
    Tracker
} from '../../../../features/tracker/tracker';
import { BackupManager } from '../../../../features/common/data/backupManager';
import { Card, State, Rating } from '../../../../types/domain';
import { getStudyDayKey } from '../../../../features/tracker/utils/reviewUndo';

const makeCard = (overrides: Partial<Card> = {}): Card => ({
    id: 'card-1',
    problemTitle: 'Two Sum',
    problemUrl: 'https://leetcode.com/problems/two-sum/',
    approach: 'Use a hash map for complement lookup.',
    tags: ['tag-array'],
    due: Date.now() - 10_000,
    stability: 5,
    difficulty: 4,
    elapsed_days: 1,
    scheduled_days: 5,
    learning_steps: 0,
    reps: 2,
    lapses: 0,
    state: State.Review,
    last_review: Date.now() - 86_400_000,
    historyLog: [
        { rating: Rating.Good, date: Date.now() - 86_400_000, state: State.Review }
    ],
    ...overrides
});

describe('Tracker Group A Integration (MF-09, MF-10, MF-11)', () => {
    let container: HTMLElement;
    let storageData: Record<string, any>;

    beforeEach(() => {
        container = document.createElement('div');
        document.body.appendChild(container);
        storageData = {
            fsrsCards: [],
            fsrsActivity: {},
            approachDrafts: {},
            tagRegistry: [{ id: 'tag-array', name: 'Array' }]
        };

        (global as any).chrome = {
            runtime: {
                id: 'test-ext-id',
                lastError: null,
                sendMessage: jest.fn((_msg: unknown, cb?: () => void) => cb?.())
            },
            storage: {
                local: {
                    get: jest.fn((keys: string | string[] | null, cb?: (res: Record<string, any>) => void) => {
                        const out: Record<string, any> = {};
                        if (Array.isArray(keys)) {
                            for (const k of keys) {
                                if (k in storageData) out[k] = storageData[k];
                            }
                        } else if (typeof keys === 'string') {
                            if (keys in storageData) out[keys] = storageData[keys];
                        } else {
                            Object.assign(out, storageData);
                        }
                        if (typeof cb === 'function') {
                            cb(out);
                            return undefined;
                        }
                        return Promise.resolve(out);
                    }),
                    set: jest.fn((items: Record<string, any>, cb?: () => void) => {
                        Object.assign(storageData, items);
                        if (typeof cb === 'function') {
                            cb();
                            return undefined;
                        }
                        return Promise.resolve();
                    }),
                    remove: jest.fn(async () => {})
                }
            }
        };
    });

    afterEach(() => {
        render(null, container);
        container.remove();
        jest.clearAllMocks();
    });

    describe('MF-09: Card Types in TrackerCardReviewView & Card Creation', () => {
        it('renders ClozeRenderer masked pre-reveal and highlighted post-reveal', () => {
            const clozeCard = makeCard({
                cardType: 'cloze',
                clozeIndex: 1,
                approach: 'Use {{c1::monotonic stack::data structure}} in `{{c1::O(n)}}` time.'
            });
            const onShowAnswer = jest.fn();

            render(
                <TrackerCardReviewView
                    card={clozeCard}
                    index={1}
                    total={1}
                    isAnswerShown={false}
                    onShowAnswer={onShowAnswer}
                />,
                container
            );

            const masked = container.querySelector('.cloze-masked');
            expect(masked).toBeTruthy();
            expect(masked?.textContent).toBe('[data structure]');
            expect(container.querySelector('.cloze-code-inline')?.textContent).toBe('`{{c1::O(n)}}`');

            (masked as HTMLElement).click();
            expect(onShowAnswer).toHaveBeenCalledTimes(1);

            render(
                <TrackerCardReviewView
                    card={clozeCard}
                    index={1}
                    total={1}
                    isAnswerShown={true}
                    onShowAnswer={onShowAnswer}
                />,
                container
            );

            const revealed = container.querySelector('.cloze-revealed');
            expect(revealed).toBeTruthy();
            expect(revealed?.textContent).toBe('monotonic stack');
        });

        it('allows selecting cardType in TrackerApp and persists it on card creation', () => {
            const tracker = new Tracker();
            const mockReviewCard = jest.fn((c: Card) => ({ ...c, due: Date.now() + 86_400_000, reps: 1 }));
            (window as any).AlgoRecall = {
                state: {
                    cards: [],
                    tagRegistry: [{ id: 'tag-array', name: 'Array' }],
                    topicWeights: {},
                    scheduler: {
                        createCard: jest.fn((title: string, url: string, _t: string, approach: string, tags: string[]) =>
                            makeCard({ id: '', problemTitle: title, problemUrl: url, approach, tags, reps: 0, state: State.New })
                        ),
                        reviewCard: mockReviewCard
                    } as any,
                    extensionSettings: {}
                }
            };

            render(<TrackerApp tracker={tracker} />, container);

            const select = container.querySelector('#fsrs-card-type-select') as HTMLSelectElement;
            expect(select).toBeTruthy();
            expect(select.value).toBe('basic');

            select.value = 'cloze';
            select.dispatchEvent(new Event('change', { bubbles: true }));
            expect(tracker.currentCardType).toBe('cloze');

            tracker.currentApproachText = 'Use {{c1::binary search}}.';
            if (tracker.approachInputRef?.current) {
                tracker.approachInputRef.current.value = tracker.currentApproachText;
            }
            tracker.handleRatingBarClick(3);

            expect(tracker.state.cards.length).toBe(1);
            expect(tracker.state.cards[0].cardType).toBe('cloze');
        });
    });

    describe('MF-11: ImageOcclusionViewer in TrackerCardReviewView', () => {
        it('renders interactive masks pre-reveal and reveals all on isAnswerShown=true', () => {
            const occludedCard = makeCard({
                imageOcclusions: {
                    imageDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
                    masks: [
                        { id: 'm1', x: 10, y: 20, w: 30, h: 15, label: 'Root' },
                        { id: 'm2', x: 50, y: 60, w: 20, h: 15, label: 'Leaf' }
                    ]
                }
            });

            render(
                <TrackerCardReviewView
                    card={occludedCard}
                    index={1}
                    total={1}
                    isAnswerShown={false}
                />,
                container
            );

            const masks = container.querySelectorAll('.occlusion-viewer-mask');
            expect(masks.length).toBe(2);
            expect(masks[0].getAttribute('data-revealed')).toBe('false');

            // Clicking single mask toggles it
            (masks[0] as HTMLButtonElement).click();
            expect(container.querySelectorAll('.occlusion-viewer-mask')[0].getAttribute('data-revealed')).toBe('true');
            expect(container.querySelectorAll('.occlusion-viewer-mask')[1].getAttribute('data-revealed')).toBe('false');

            // Revealing card reveals all masks
            render(
                <TrackerCardReviewView
                    card={occludedCard}
                    index={1}
                    total={1}
                    isAnswerShown={true}
                />,
                container
            );

            const afterMasks = container.querySelectorAll('.occlusion-viewer-mask');
            expect(afterMasks[0].getAttribute('data-revealed')).toBe('true');
            expect(afterMasks[1].getAttribute('data-revealed')).toBe('true');
        });
    });

    describe('MF-10: Review Undo (Z), Quick-Edit (E), Focus Guards, and Queue Caps/Burying', () => {
        it('undoes last rating on KeyZ even when isRatingDebounced is true and restores card + activity', () => {
            const initialDue = Date.now() - 60_000;
            const card = makeCard({
                id: 'undo-card-1',
                due: initialDue,
                stability: 4.5,
                reps: 2,
                historyLog: [{ rating: Rating.Good, date: Date.now() - 86_400_000, state: State.Review }]
            });
            const todayKey = getStudyDayKey(Date.now(), 4);
            storageData.fsrsCards = [card];
            storageData.fsrsActivity = { [todayKey]: 1 };

            const tracker = new Tracker();
            (window as any).AlgoRecall = {
                state: {
                    cards: [card],
                    tagRegistry: [{ id: 'tag-array', name: 'Array' }],
                    topicWeights: {},
                    scheduler: {
                        reviewCard: (c: Card, rating: number, _w: unknown, now: number) => ({
                            ...c,
                            due: now + 86_400_000,
                            stability: 12.0,
                            reps: c.reps + 1,
                            historyLog: [...(c.historyLog || []), { rating, date: now, state: State.Review }]
                        })
                    } as any,
                    extensionSettings: { dayRolloverHour: 4 }
                }
            };

            render(<TrackerApp tracker={tracker} />, container);
            tracker._startReviewSession();

            // Reveal answer and rate Good (Digit3)
            window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true }));
            window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit3', bubbles: true }));

            expect(tracker.state.cards[0].stability).toBe(12.0);
            expect(tracker.state.cards[0].reps).toBe(3);
            expect(tracker.state.cards[0].historyLog?.length).toBe(2);
            expect(storageData.fsrsActivity[todayKey]).toBe(2);

            // Simulate active debounce and press KeyZ immediately
            tracker.isRatingDebounced = true;
            // Re-enter review view with another card or directly test KeyZ while in review
            // Note: since only 1 card was due, showCard() exited review; let's test with 2 due cards for KeyZ in-session
            expect(tracker.undoLastReview()).toBe(true);
            expect(tracker.state.cards[0].due).toBe(initialDue);
            expect(tracker.state.cards[0].stability).toBe(4.5);
            expect(tracker.state.cards[0].reps).toBe(2);
            expect(tracker.state.cards[0].historyLog?.length).toBe(1);
            expect(storageData.fsrsActivity[todayKey]).toBe(1);
        });

        it('handles KeyZ and KeyE in _reviewKeyHandler while ignoring typing elements (input/textarea/monaco/ace/contenteditable)', () => {
            const card1 = makeCard({ id: 'c1', problemTitle: 'Card 1', due: Date.now() - 20_000 });
            const card2 = makeCard({ id: 'c2', problemTitle: 'Card 2', due: Date.now() - 10_000 });
            storageData.fsrsCards = [card1, card2];

            const tracker = new Tracker();
            (window as any).AlgoRecall = {
                state: {
                    cards: [card1, card2],
                    tagRegistry: [{ id: 'tag-array', name: 'Array' }],
                    topicWeights: {},
                    scheduler: {
                        reviewCard: (c: Card, rating: number, _w: unknown, now: number) => ({
                            ...c,
                            due: now + 86_400_000,
                            reps: c.reps + 1,
                            historyLog: [...(c.historyLog || []), { rating, date: now, state: State.Review }]
                        })
                    } as any,
                    extensionSettings: { dayRolloverHour: 4 }
                }
            };

            render(<TrackerApp tracker={tracker} />, container);
            tracker._startReviewSession();

            // Reveal & rate card1
            window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true }));
            window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit3', bubbles: true }));
            expect(tracker.state.cards.find(c => c.id === 'c1')?.reps).toBe(3);

            // KeyZ inside .monaco-editor should be ignored
            const monacoDiv = document.createElement('div');
            monacoDiv.className = 'monaco-editor';
            const monacoInner = document.createElement('div');
            monacoDiv.appendChild(monacoInner);
            document.body.appendChild(monacoDiv);
            monacoInner.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyZ', bubbles: true }));
            expect(tracker.state.cards.find(c => c.id === 'c1')?.reps).toBe(3);
            monacoDiv.remove();

            // KeyE inside .ace_editor should be ignored
            const aceDiv = document.createElement('div');
            aceDiv.className = 'ace_editor';
            document.body.appendChild(aceDiv);
            aceDiv.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE', bubbles: true }));
            expect((chrome.runtime.sendMessage as jest.Mock).mock.calls.length).toBe(0);
            aceDiv.remove();

            // KeyZ on window while isRatingDebounced=true should undo card1
            tracker.isRatingDebounced = true;
            window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyZ', bubbles: true }));
            expect(tracker.state.cards.find(c => c.id === 'c1')?.reps).toBe(2);

            // KeyE on window opens fullscreen editor for active reviewCard
            window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE', bubbles: true }));
            expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
                expect.objectContaining({
                    action: 'open_fullscreen_editor',
                    cardId: 'c1'
                }),
                expect.any(Function)
            );
        });

        it('restores 1-based reviewIndex and progress indicator accurately on KeyZ undo and subsequent re-rating', () => {
            const card1 = makeCard({ id: 'idx-1', problemTitle: 'Card 1', due: Date.now() - 20_000 });
            const card2 = makeCard({ id: 'idx-2', problemTitle: 'Card 2', due: Date.now() - 10_000 });
            storageData.fsrsCards = [card1, card2];

            const tracker = new Tracker();
            (window as any).AlgoRecall = {
                state: {
                    cards: [card1, card2],
                    tagRegistry: [{ id: 'tag-array', name: 'Array' }],
                    topicWeights: {},
                    scheduler: {
                        reviewCard: (c: Card, rating: number, _w: unknown, now: number) => ({
                            ...c,
                            due: now + 86_400_000,
                            reps: c.reps + 1,
                            historyLog: [...(c.historyLog || []), { rating, date: now, state: State.Review }]
                        })
                    } as any,
                    extensionSettings: { dayRolloverHour: 4 }
                }
            };

            render(<TrackerApp tracker={tracker} />, container);
            tracker._startReviewSession();

            expect(tracker.reviewIndex).toBe(1);
            expect(container.querySelector('.fsrs-progress-text')?.textContent).toBe('1 of 2');

            // Rate Card 1 -> advances to Card 2 (2 of 2)
            window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true }));
            window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit3', bubbles: true }));
            expect(tracker.reviewIndex).toBe(2);
            expect(container.querySelector('.fsrs-progress-text')?.textContent).toBe('2 of 2');

            // Undo Card 1 via KeyZ -> must return to Card 1 at 1 of 2 (not 2 of 2)
            window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyZ', bubbles: true }));
            expect(tracker.reviewIndex).toBe(1);
            expect(container.querySelector('.fsrs-progress-text')?.textContent).toBe('1 of 2');
            expect(container.querySelector('.fsrs-review-header h4')?.textContent).toBe('Card 1');

            // Re-rate Card 1 -> advances to Card 2 at 2 of 2 (not 3 of 2)
            window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true }));
            window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit3', bubbles: true }));
            expect(tracker.reviewIndex).toBe(2);
            expect(container.querySelector('.fsrs-progress-text')?.textContent).toBe('2 of 2');
        });

        it('returns false gracefully when undoLastReview is called with empty stack', () => {
            const tracker = new Tracker();
            (window as any).AlgoRecall = {
                state: {
                    cards: [],
                    tagRegistry: [],
                    topicWeights: {},
                    scheduler: {} as any,
                    extensionSettings: {}
                }
            };
            expect(tracker.undoLastReview()).toBe(false);
        });

        it('applies burySiblings and dailyNewLimit/dailyReviewLimit in Tracker.getDueCards()', () => {
            const now = Date.now();
            const siblingA = makeCard({
                id: 'sib-a',
                problemUrl: 'https://leetcode.com/problems/two-sum/',
                due: now - 5000,
                state: State.Review
            });
            const siblingB = makeCard({
                id: 'sib-b',
                problemUrl: 'https://leetcode.com/problems/two-sum/description/',
                due: now - 4000,
                state: State.Review
            });
            const newCard1 = makeCard({
                id: 'new-1',
                problemUrl: 'https://leetcode.com/problems/three-sum/',
                due: now - 3000,
                state: State.New,
                reps: 0,
                historyLog: []
            });
            const newCard2 = makeCard({
                id: 'new-2',
                problemUrl: 'https://leetcode.com/problems/four-sum/',
                due: now - 2000,
                state: State.New,
                reps: 0,
                historyLog: []
            });

            const tracker = new Tracker();
            (window as any).AlgoRecall = {
                state: {
                    cards: [siblingA, siblingB, newCard1, newCard2],
                    tagRegistry: [],
                    topicWeights: {},
                    scheduler: {} as any,
                    extensionSettings: {
                        burySiblings: true,
                        dailyNewLimit: 1,
                        dailyReviewLimit: 1,
                        dayRolloverHour: 4
                    }
                }
            };

            const queue = tracker.getDueCards();
            const ids = queue.map(c => c.id);
            expect(ids).toContain('sib-a');
            expect(ids).not.toContain('sib-b'); // buried sibling
            expect(ids).toContain('new-1');
            expect(ids).not.toContain('new-2'); // capped by dailyNewLimit=1
        });
    });

    describe('BackupManager round-trip with cardType, imageOcclusions, and Group A settings', () => {
        it('exports and imports cardType, clozeIndex, imageOcclusions, and rollover/cap settings losslessly', async () => {
            const clozeCard = makeCard({
                id: 'bk-cloze',
                cardType: 'cloze',
                clozeIndex: 2,
                approach: 'Use {{c1::DFS}} or {{c2::BFS}}.'
            });
            const occludedCard = makeCard({
                id: 'bk-occ',
                cardType: 'basic',
                imageOcclusions: {
                    imageDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
                    masks: [{ id: 'm1', x: 12, y: 24, w: 30, h: 15, label: 'Node' }]
                }
            });
            const groupASettings = {
                dayRolloverHour: 5,
                dailyNewLimit: 15,
                dailyReviewLimit: 120,
                burySiblings: true
            };

            const storageSetMock = jest.fn<(...args: any[]) => Promise<void>>(async () => {});
            (global as any).chrome = {
                downloads: { download: jest.fn((_opts: unknown, cb?: () => void) => cb?.()) },
                runtime: {},
                storage: {
                    local: {
                        get: jest.fn(async () => ({
                            fsrsCards: [clozeCard, occludedCard],
                            theme: 'dark',
                            extensionSettings: groupASettings
                        })),
                        set: storageSetMock,
                        remove: jest.fn(async () => {})
                    }
                }
            };

            const { ReadableStream: NodeReadableStream } = require('stream/web');
            const origReadableStream = (global as any).ReadableStream;
            const origNodePipeThrough = NodeReadableStream.prototype.pipeThrough;
            (global as any).ReadableStream = NodeReadableStream;
            const chunks: Uint8Array[] = [];
            NodeReadableStream.prototype.pipeThrough = function () { return this; };
            (global as any).CompressionStream = class {};
            (global as any).Response = class {
                constructor(public stream: ReadableStream<Uint8Array>) {}
                async blob() {
                    const reader = this.stream.getReader();
                    while (true) {
                        const { value, done } = await reader.read();
                        if (done) break;
                        if (value) chunks.push(value);
                    }
                    return new (global as any).Blob(['mock compressed data']);
                }
            };
            (global as any).URL = { createObjectURL: jest.fn(() => 'blob:test'), revokeObjectURL: jest.fn() };
            (global as any).Blob = class {
                parts: unknown[];
                constructor(parts: unknown[]) { this.parts = parts; }
            };

            try {
                await BackupManager.exportBackup();
                const totalLen = chunks.reduce((n, c) => n + c.length, 0);
                const merged = new Uint8Array(totalLen);
                let offset = 0;
                for (const c of chunks) {
                    merged.set(c, offset);
                    offset += c.length;
                }
                const capturedText = new TextDecoder().decode(merged);
                const encodedExport = new TextEncoder().encode(capturedText);
                const fakeFile = {
                    slice: (start = 0, end = encodedExport.length) => ({
                        arrayBuffer: async () => encodedExport.slice(start, end).buffer
                    }),
                    stream: () => new NodeReadableStream({
                        start(controller: ReadableStreamDefaultController<Uint8Array>) {
                            controller.enqueue(encodedExport);
                            controller.close();
                        }
                    })
                } as unknown as File;

                const onStatus = jest.fn();
                await BackupManager.importBackup(fakeFile, onStatus);
                expect(onStatus).toHaveBeenCalledWith('Backup restored successfully!');
                expect(storageSetMock).toHaveBeenCalledWith(expect.objectContaining({
                    fsrsCards: expect.arrayContaining([
                        expect.objectContaining({
                            id: 'bk-cloze',
                            cardType: 'cloze',
                            clozeIndex: 2
                        }),
                        expect.objectContaining({
                            id: 'bk-occ',
                            imageOcclusions: occludedCard.imageOcclusions
                        })
                    ]),
                    extensionSettings: expect.objectContaining(groupASettings)
                }));
            } finally {
                (global as any).ReadableStream = origReadableStream;
                NodeReadableStream.prototype.pipeThrough = origNodePipeThrough;
            }
        });
    });

    describe('Existing card Card Type lock, Practice launch, and per-type review UX', () => {
        it('locks Card Type selector for existing saved cards and launches Practice in Review Mode', () => {
            const existing = makeCard({
                id: 'existing-1',
                problemTitle: 'Binary Search',
                problemUrl: 'https://algo.monster/problems/binary_search',
                cardType: 'cloze',
                approach: 'Set {{c1::right = mid - 1}} to shrink the range.'
            });
            storageData.fsrsCards = [existing];
            const tracker = new Tracker();
            (window as any).AlgoRecall = {
                state: {
                    cards: [existing],
                    tagRegistry: [],
                    topicWeights: {},
                    extensionSettings: { dayRolloverHour: 4 }
                }
            };
            tracker.activeCardId = existing.id;
            tracker.currentCardType = 'cloze';
            tracker.currentApproachText = existing.approach || '';

            render(<TrackerApp tracker={tracker} />, container);
            tracker._appControls?.setExistingCardId(existing.id);
            tracker._appControls?.setApproachText(existing.approach || '');
            tracker._appControls?.setApproachMode('preview');
            tracker._appControls?.setCardType('cloze');

            const select = container.querySelector('#fsrs-card-type-select') as HTMLSelectElement;
            expect(select).not.toBeNull();
            expect(select.disabled).toBe(true);
            expect(container.querySelector('.fsrs-card-type-locked')).toBeNull();
            expect(container.querySelector('.fsrs-card-type-hint')?.textContent).toContain('masked as [...]');

            const preview = container.querySelector('#fsrs-approach-preview');
            expect(preview?.querySelector('.fsrs-cloze-preview-box')).not.toBeNull();
            expect(preview?.textContent).toContain('[...]');
            expect(preview?.textContent).not.toContain('{{c1::');

            // Clicking Practice launches Review Mode for this card even if due is in the future
            const practiceBtn = container.querySelector('#fsrs-practice-card-btn') as HTMLButtonElement;
            expect(practiceBtn).not.toBeNull();
            practiceBtn.click();
            // Simulate async chrome.storage.onChanged -> refreshWidgetState() triggered by saveDraft()
            tracker.refreshWidgetState();
            expect(container.querySelector('.fsrs-cloze-stage')).not.toBeNull();
            expect(container.querySelector('.cloze-masked')).not.toBeNull();
        });

        it('hides Recall Attempt for Cloze cards with blanks', () => {
            const clozeCard = makeCard({ cardType: 'cloze', approach: 'Use {{c1::two pointers}}.' });
            render(
                <TrackerCardReviewView
                    card={clozeCard}
                    index={1}
                    total={1}
                    isAnswerShown={false}
                    requireGeneration={true}
                />,
                container
            );
            expect(container.querySelector('#fsrs-recall-attempt')).toBeNull();
        });
    });
});
