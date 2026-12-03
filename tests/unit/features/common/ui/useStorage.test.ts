import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { useStorage } from '../../../../../features/common/ui/hooks/useStorage';

describe('useStorage Preact Hook', () => {
    let container: HTMLElement;
    let store: Record<string, any>;
    let listeners: Array<(changes: Record<string, chrome.storage.StorageChange>, areaName: string) => void>;

    beforeEach(() => {
        container = document.createElement('div');
        document.body.appendChild(container);
        store = { testKey: 'initialValue', counterKey: 0 };
        listeners = [];

        (global.chrome.storage.local.get as jest.Mock).mockImplementation((keys: any, cb?: any) => {
            const res: Record<string, any> = {};
            const keyList = Array.isArray(keys) ? keys : [keys];
            for (const k of keyList) {
                if (k in store) res[k] = store[k];
            }
            if (cb) cb(res);
            return Promise.resolve(res);
        });
        (global.chrome.storage.local.set as jest.Mock).mockImplementation((data: any, cb?: any) => {
            return new Promise<void>((resolve) => {
                setTimeout(() => {
                    const changes: Record<string, chrome.storage.StorageChange> = {};
                    for (const [k, v] of Object.entries(data)) {
                        changes[k] = { oldValue: store[k], newValue: v };
                        store[k] = v;
                    }
                    if (cb) cb();
                    listeners.forEach((fn) => fn(changes, 'local'));
                    resolve();
                }, 0);
            });
        });
        (global.chrome.storage.onChanged.addListener as jest.Mock).mockImplementation((fn: any) => {
            listeners.push(fn);
        });
        (global.chrome.storage.onChanged.removeListener as jest.Mock).mockImplementation((fn: any) => {
            listeners = listeners.filter((l) => l !== fn);
        });
    });

    afterEach(() => {
        render(null, container);
        container.remove();
        jest.clearAllMocks();
    });

    it('defines the hook function', () => {
        expect(typeof useStorage).toBe('function');
    });

    it('falls back to defaultValue when storage key is deleted (newValue is undefined)', async () => {
        let latestValue: string | undefined;
        function TestComp() {
            const [val] = useStorage<string>('testKey', 'fallbackDefault');
            latestValue = val;
            return h('div', null, val);
        }

        await act(async () => {
            render(h(TestComp, null), container);
        });
        expect(latestValue).toBe('initialValue');

        await act(async () => {
            delete store.testKey;
            listeners.forEach((fn) => fn({ testKey: { oldValue: 'initialValue', newValue: undefined } }, 'local'));
        });

        expect(latestValue).toBe('fallbackDefault');
        expect(container.textContent).toBe('fallbackDefault');
    });

    it('serializes concurrent updateValue calls so no updates are lost', async () => {
        let updateFn!: (val: number | ((prev: number) => number)) => Promise<void>;
        let latestCount = -1;

        function CounterComp() {
            const [count, setCount] = useStorage<number>('counterKey', 0);
            latestCount = count;
            updateFn = setCount;
            return h('span', null, count);
        }

        await act(async () => {
            render(h(CounterComp, null), container);
        });
        expect(latestCount).toBe(0);

        await act(async () => {
            const p1 = updateFn((prev) => prev + 1);
            const p2 = updateFn((prev) => prev + 1);
            await Promise.all([p1, p2]);
        });

        expect(store.counterKey).toBe(2);
        expect(latestCount).toBe(2);
    });
});

