import { beforeEach, describe, expect, it } from 'vitest';
import type { Flow, SessionState } from '../../src/shared/types';
import {
  DEFAULT_PREFERENCES,
  DEFAULT_SESSION_STATE,
  STORAGE_KEYS,
  deleteFlow,
  getFlows,
  getPreferences,
  getSessionState,
  resetSessionState,
  saveFlow,
  savePreferences,
  setSessionState,
  updateFlow,
} from '../../src/shared/storage';

type StorageBacking = Record<string, unknown>;

function createMemoryStorageArea(store: StorageBacking) {
  return {
    async get(keys?: string | string[] | Record<string, unknown> | null) {
      if (keys === undefined || keys === null) {
        return structuredClone(store);
      }
      if (typeof keys === 'string') {
        return keys in store ? { [keys]: structuredClone(store[keys]) } : {};
      }
      if (Array.isArray(keys)) {
        const result: Record<string, unknown> = {};
        for (const k of keys) {
          if (k in store) {
            result[k] = structuredClone(store[k]);
          }
        }
        return result;
      }
      const result: Record<string, unknown> = {};
      for (const [k, defaultVal] of Object.entries(keys)) {
        result[k] = k in store ? structuredClone(store[k]) : defaultVal;
      }
      return result;
    },
    async set(items: Record<string, unknown>) {
      for (const [k, v] of Object.entries(items)) {
        store[k] = structuredClone(v);
      }
    },
    async remove(keys: string | string[]) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) {
        delete store[k];
      }
    },
    async clear() {
      for (const k of Object.keys(store)) {
        delete store[k];
      }
    },
  };
}

function makeFlow(overrides: Partial<Flow> = {}): Flow {
  return {
    id: overrides.id ?? 'flow-1',
    origin: overrides.origin ?? 'http://localhost:3000',
    name: overrides.name ?? 'Login flow',
    startUrl: overrides.startUrl ?? 'http://localhost:3000/login',
    steps: overrides.steps ?? [
      {
        id: 'step-1',
        type: 'click',
        targetName: 'Sign in',
        locator: {
          text: 'Sign in',
          tagName: 'button',
          cssPath: 'button:nth-of-type(1)',
        },
      },
    ],
    baselineErrors: overrides.baselineErrors ?? [],
    createdAt: overrides.createdAt ?? 1000,
    updatedAt: overrides.updatedAt ?? 1000,
    lastRun: overrides.lastRun,
  };
}

describe('storage', () => {
  let localStore: StorageBacking;
  let sessionStore: StorageBacking;

  beforeEach(() => {
    localStore = {};
    sessionStore = {};

    (globalThis as unknown as { chrome: unknown }).chrome = {
      storage: {
        local: createMemoryStorageArea(localStore),
        session: createMemoryStorageArea(sessionStore),
      },
    };
  });

  it('saves and filters flows strictly by origin while preserving others', async () => {
    const flowA1 = makeFlow({ id: 'a1', origin: 'http://localhost:3000', name: 'Checkout' });
    const flowB1 = makeFlow({
      id: 'b1',
      origin: 'http://localhost:5173',
      startUrl: 'http://localhost:5173/app',
      name: 'Create post',
    });
    const flowA2 = makeFlow({ id: 'a2', origin: 'http://localhost:3000', name: 'Login' });

    await saveFlow(flowA1);
    await saveFlow(flowB1);
    await saveFlow(flowA2);

    const allFlows = await getFlows();
    expect(allFlows.map((f) => f.id)).toEqual(['a1', 'b1', 'a2']);

    const origin3000 = await getFlows('http://localhost:3000');
    expect(origin3000.map((f) => f.id)).toEqual(['a1', 'a2']);

    const origin5173 = await getFlows('http://localhost:5173');
    expect(origin5173.map((f) => f.id)).toEqual(['b1']);

    // Origin filter must be strict (protocol + host + port)
    expect(await getFlows('https://localhost:3000')).toEqual([]);

    // Re-saving an existing id updates in place without duplicating
    await saveFlow({ ...flowA1, name: 'Checkout v2', updatedAt: 2000 });
    const afterUpsert = await getFlows('http://localhost:3000');
    expect(afterUpsert.map((f) => ({ id: f.id, name: f.name }))).toEqual([
      { id: 'a1', name: 'Checkout v2' },
      { id: 'a2', name: 'Login' },
    ]);
    expect((await getFlows('http://localhost:5173')).map((f) => f.id)).toEqual(['b1']);
  });

  it('updates a flow immutably and deletes by id', async () => {
    const original = makeFlow({ id: 'flow-edit', name: 'Initial Name', updatedAt: 1000 });
    const untouched = makeFlow({ id: 'flow-keep', name: 'Keep Me', updatedAt: 1000 });

    await saveFlow(original);
    await saveFlow(untouched);

    const missing = await updateFlow('non-existent', (f) => ({ ...f, name: 'Nope' }));
    expect(missing).toBeNull();

    const updated = await updateFlow('flow-edit', (f) => ({
      ...f,
      name: 'Renamed Flow',
      updatedAt: 2500,
    }));

    expect(updated).not.toBeNull();
    expect(updated?.name).toBe('Renamed Flow');
    expect(updated?.updatedAt).toBe(2500);
    // Original object passed to saveFlow must remain unmutated
    expect(original.name).toBe('Initial Name');

    const storedAfterUpdate = await getFlows();
    expect(storedAfterUpdate.find((f) => f.id === 'flow-edit')?.name).toBe('Renamed Flow');
    expect(storedAfterUpdate.find((f) => f.id === 'flow-keep')?.name).toBe('Keep Me');

    await deleteFlow('flow-edit');
    const storedAfterDelete = await getFlows();
    expect(storedAfterDelete.map((f) => f.id)).toEqual(['flow-keep']);
  });

  it('returns default preferences (locale: "vi", theme: "system") and merges partial updates', async () => {
    const defaults = await getPreferences();
    expect(defaults).toEqual(DEFAULT_PREFERENCES);
    expect(defaults).toEqual({ locale: 'vi', theme: 'system' });

    const afterLocale = await savePreferences({ locale: 'en' });
    expect(afterLocale).toEqual({ locale: 'en', theme: 'system' });
    expect(await getPreferences()).toEqual({ locale: 'en', theme: 'system' });

    const afterTheme = await savePreferences({ theme: 'dark' });
    expect(afterTheme).toEqual({ locale: 'en', theme: 'dark' });
    expect(localStore[STORAGE_KEYS.PREFERENCES]).toEqual({ locale: 'en', theme: 'dark' });

    const afterZh = await savePreferences({ locale: 'zh' });
    expect(afterZh).toEqual({ locale: 'zh', theme: 'dark' });
  });

  it('persists and resets SessionState in chrome.storage.session', async () => {
    const initial = await getSessionState();
    expect(initial).toEqual(DEFAULT_SESSION_STATE);
    expect(initial).toEqual({
      mode: 'idle',
      tabId: null,
      draft: null,
      run: null,
    });

    const recordingState: SessionState = {
      mode: 'recording',
      tabId: 42,
      draft: {
        origin: 'http://localhost:3000',
        startUrl: 'http://localhost:3000/checkout',
        name: 'Checkout',
        steps: [],
        baselineErrors: [{ kind: 'network', signature: 'GET /api/me 401' }],
      },
      run: null,
    };

    await setSessionState(recordingState);
    expect(sessionStore[STORAGE_KEYS.SESSION]).toEqual(recordingState);
    expect(await getSessionState()).toEqual(recordingState);

    const reset = await resetSessionState();
    expect(reset).toEqual(DEFAULT_SESSION_STATE);
    expect(await getSessionState()).toEqual(DEFAULT_SESSION_STATE);
    expect(sessionStore[STORAGE_KEYS.SESSION]).toEqual(DEFAULT_SESSION_STATE);
  });
});
