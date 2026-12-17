import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  BackgroundToContentMessage,
  Flow,
  RecordedStep,
  StepExecutionResult,
} from '../../src/shared/types';
import { PAGE_HOOK_SOURCE } from '../../src/shared/types';
import {
  DEFAULT_SESSION_STATE,
  STORAGE_KEYS,
  getFlows,
  getSessionState,
  saveFlow,
  savePreferences,
  setSessionState,
} from '../../src/shared/storage';
import {
  BackgroundRunner,
  CONTENT_SCRIPT_ID,
  PAGE_HOOK_SCRIPT_ID,
  type ChromeAdapter,
  type DynamicScriptSpec,
} from '../../src/background/runner';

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

function makeStep(overrides: Partial<RecordedStep> = {}): RecordedStep {
  return {
    id: overrides.id ?? 'step-1',
    type: overrides.type ?? 'click',
    targetName: overrides.targetName ?? 'Submit',
    locator: overrides.locator ?? {
      text: 'Submit',
      tagName: 'button',
      cssPath: 'button:nth-of-type(1)',
    },
    value: overrides.value,
    isSensitive: overrides.isSensitive,
    expectedPathnameAfter: overrides.expectedPathnameAfter,
  };
}

function makeFlow(overrides: Partial<Flow> = {}): Flow {
  return {
    id: overrides.id ?? 'flow-1',
    origin: overrides.origin ?? 'http://localhost:3000',
    name: overrides.name ?? 'Login Flow',
    startUrl: overrides.startUrl ?? 'http://localhost:3000/login',
    steps: overrides.steps ?? [makeStep()],
    baselineErrors: overrides.baselineErrors ?? [],
    createdAt: overrides.createdAt ?? 1000,
    updatedAt: overrides.updatedAt ?? 1000,
    lastRun: overrides.lastRun,
  };
}

interface MockHarness {
  adapter: ChromeAdapter;
  runner: BackgroundRunner;
  tabs: Map<number, { id: number; url: string; status: string }>;
  registeredScripts: Map<string, DynamicScriptSpec>;
  executedScripts: Array<{ tabId: number; files: string[]; world: 'MAIN' | 'ISOLATED' }>;
  sentMessages: Array<{ tabId: number; msg: BackgroundToContentMessage }>;
  registerSpy: ReturnType<typeof vi.fn>;
  unregisterSpy: ReturnType<typeof vi.fn>;
  executeScriptSpy: ReturnType<typeof vi.fn>;
  navigateSpy: ReturnType<typeof vi.fn>;
  reloadSpy: ReturnType<typeof vi.fn>;
  sendMessageHandler: (
    tabId: number,
    msg: BackgroundToContentMessage,
  ) => Promise<unknown> | unknown;
  autoCompleteNavigation: boolean;
}

function createHarness(initialTabs: Array<{ id: number; url: string }> = []): MockHarness {
  const tabs = new Map<number, { id: number; url: string; status: string }>();
  for (const t of initialTabs) {
    tabs.set(t.id, { id: t.id, url: t.url, status: 'complete' });
  }

  const registeredScripts = new Map<string, DynamicScriptSpec>();
  const executedScripts: Array<{ tabId: number; files: string[]; world: 'MAIN' | 'ISOLATED' }> = [];
  const sentMessages: Array<{ tabId: number; msg: BackgroundToContentMessage }> = [];

  let nowValue = 10_000;
  let idCounter = 1;

  const harness: MockHarness = {
    adapter: null as unknown as ChromeAdapter,
    runner: null as unknown as BackgroundRunner,
    tabs,
    registeredScripts,
    executedScripts,
    sentMessages,
    registerSpy: vi.fn(),
    unregisterSpy: vi.fn(),
    executeScriptSpy: vi.fn(),
    navigateSpy: vi.fn(),
    reloadSpy: vi.fn(),
    autoCompleteNavigation: true,
    sendMessageHandler: (_tabId, msg) => {
      if (msg.type === 'PING') {
        const tab = tabs.get(_tabId);
        return { ok: true, url: tab?.url ?? '' };
      }
      if (msg.type === 'CHECK_SETTLE') {
        const tab = tabs.get(_tabId);
        return { ok: true, url: tab?.url ?? '' };
      }
      if (msg.type === 'STOP_RECORDING') {
        return { ok: true, flushedStep: null };
      }
      if (msg.type === 'EXECUTE_STEP') {
        const tab = tabs.get(_tabId);
        return {
          ok: true,
          actualUrl: tab?.url ?? '',
          matchedStrategy: 'text',
        } satisfies StepExecutionResult;
      }
      return { ok: true };
    },
  };

  const adapter: ChromeAdapter = {
    async getTab(tabId) {
      const tab = tabs.get(tabId);
      return tab ? { ...tab } : null;
    },
    async navigateTab(tabId, url) {
      harness.navigateSpy(tabId, url);
      const tab = tabs.get(tabId);
      if (tab) {
        tab.url = url;
        tab.status = 'loading';
      } else {
        tabs.set(tabId, { id: tabId, url, status: 'loading' });
      }
      if (harness.autoCompleteNavigation) {
        queueMicrotask(() => {
          const current = tabs.get(tabId);
          if (current) {
            current.status = 'complete';
            void harness.runner.handleTabUpdated(tabId, { status: 'complete', url }, url);
          }
        });
      }
    },
    async reloadTab(tabId) {
      harness.reloadSpy(tabId);
      const tab = tabs.get(tabId);
      if (tab) {
        tab.status = 'loading';
        if (harness.autoCompleteNavigation) {
          const currentUrl = tab.url;
          queueMicrotask(() => {
            tab.status = 'complete';
            void harness.runner.handleTabUpdated(
              tabId,
              { status: 'complete' },
              currentUrl,
            );
          });
        }
      }
    },
    async sendTabMessage<T = unknown>(tabId: number, msg: BackgroundToContentMessage): Promise<T> {
      sentMessages.push({ tabId, msg });
      return (await harness.sendMessageHandler(tabId, msg)) as T;
    },
    async registerContentScripts(scripts) {
      harness.registerSpy(scripts);
      for (const s of scripts) {
        if (registeredScripts.has(s.id)) {
          throw new Error(`Duplicate script ID '${s.id}'`);
        }
        registeredScripts.set(s.id, s);
      }
    },
    async unregisterContentScripts(ids) {
      harness.unregisterSpy(ids);
      for (const id of ids) {
        registeredScripts.delete(id);
      }
    },
    async executeScript(tabId, files, world) {
      harness.executeScriptSpy(tabId, files, world);
      executedScripts.push({ tabId, files, world });
    },
    now: () => {
      nowValue += 25;
      return nowValue;
    },
    generateId: () => `vg-id-${idCounter++}`,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 5))),
  };

  harness.adapter = adapter;
  harness.runner = new BackgroundRunner(adapter, {
    pingTimeoutMs: 150,
    pingIntervalMs: 5,
    navigationTimeoutMs: 250,
    settleMinMs: 600,
    settleMaxMs: 3000,
    stepTimeoutMs: 5000,
  });

  return harness;
}

describe('BackgroundRunner', () => {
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

  it('registers dynamic MAIN-world and isolated content scripts strictly on flow.origin on startRecording and unregisters on save/cancel', async () => {
    const h = createHarness([{ id: 7, url: 'http://localhost:3000/checkout' }]);
    await savePreferences({ locale: 'en', theme: 'dark' });

    const session = await h.runner.startRecording(7);
    expect(session.mode).toBe('recording');
    expect(session.tabId).toBe(7);
    expect(session.draft?.origin).toBe('http://localhost:3000');
    expect(session.draft?.startUrl).toBe('http://localhost:3000/checkout');

    // Dynamic scripts registered strictly for origin/*
    expect(h.registeredScripts.get(PAGE_HOOK_SCRIPT_ID)).toMatchObject({
      id: PAGE_HOOK_SCRIPT_ID,
      world: 'MAIN',
      runAt: 'document_start',
      js: ['page-hook.js'],
      matches: ['http://localhost:3000/*'],
    });
    expect(h.registeredScripts.get(CONTENT_SCRIPT_ID)).toMatchObject({
      id: CONTENT_SCRIPT_ID,
      world: 'ISOLATED',
      runAt: 'document_idle',
      js: ['content.js'],
      matches: ['http://localhost:3000/*'],
    });

    // Immediate executeScript on already-loaded tab
    expect(h.executedScripts).toEqual([
      { tabId: 7, files: ['page-hook.js'], world: 'MAIN' },
      { tabId: 7, files: ['content.js'], world: 'ISOLATED' },
    ]);

    // START_RECORDING sent with prefs
    expect(h.sentMessages).toContainEqual({
      tabId: 7,
      msg: {
        type: 'START_RECORDING',
        origin: 'http://localhost:3000',
        stepCount: 0,
        locale: 'en',
        theme: 'dark',
      },
    });

    // Record step, rename draft, sync preferences to pill, remove step, and test flush on save
    const step1 = makeStep({ id: 's1', targetName: 'Email', type: 'fill', value: 'a@b.com' });
    const step2 = makeStep({ id: 's2', targetName: 'Accidental' });
    const flushedStep = makeStep({
      id: 's3',
      type: 'fill',
      targetName: 'Coupon',
      value: 'SAVE10',
    });

    await h.runner.handleContentMessage(7, { type: 'STEP_RECORDED', step: step1 });
    await h.runner.handleContentMessage(7, { type: 'STEP_RECORDED', step: step2 });
    await h.runner.removeDraftStep('s2');
    await h.runner.renameDraft('Checkout Flow');
    await h.runner.syncPreferencesToPill('zh', 'light');

    expect(h.sentMessages).toContainEqual({
      tabId: 7,
      msg: {
        type: 'UPDATE_RECORDING_UI',
        stepCount: 1,
        locale: 'zh',
        theme: 'light',
      },
    });

    // Full page reload on same origin during recording should re-send START_RECORDING
    await h.runner.handleTabUpdated(7, { status: 'complete' }, 'http://localhost:3000/checkout/step-2');
    expect(
      h.sentMessages.filter((m) => m.msg.type === 'START_RECORDING').length,
    ).toBe(2);

    // Content script returns an unblurred flushedStep on STOP_RECORDING(flush: true)
    h.sendMessageHandler = (_tabId, msg) => {
      if (msg.type === 'STOP_RECORDING' && msg.flush) {
        return { ok: true, flushedStep };
      }
      return { ok: true };
    };

    const saved = await h.runner.saveRecording();
    expect(saved).not.toBeNull();
    expect(saved?.name).toBe('Checkout Flow');
    expect(saved?.steps.map((s) => s.id)).toEqual(['s1', 's3']);
    expect(h.registeredScripts.size).toBe(0);
    expect(await getSessionState()).toEqual(DEFAULT_SESSION_STATE);
    expect((await getFlows('http://localhost:3000')).map((f) => f.id)).toEqual([saved!.id]);

    // Start recording again and verify cancelRecording unregisters and resets without saving
    await h.runner.startRecording(7);
    expect(h.registeredScripts.size).toBe(2);
    await h.runner.cancelRecording();
    expect(h.registeredScripts.size).toBe(0);
    expect(await getSessionState()).toEqual(DEFAULT_SESSION_STATE);
    expect((await getFlows('http://localhost:3000')).length).toBe(1);
  });

  it('records baseline 4xx/console.error signatures during recording and saves them on the Flow', async () => {
    const h = createHarness([{ id: 12, url: 'http://localhost:3000/login' }]);
    await h.runner.startRecording(12);

    // 401 from webRequest (should be captured)
    h.runner.handleWebRequestCompleted({
      tabId: 12,
      url: 'http://localhost:3000/api/users/4821/profile',
      method: 'GET',
      statusCode: 401,
      timeStamp: 1000,
    });
    // Duplicate normalized 401 from MAIN hook (should deduplicate)
    await h.runner.handleContentMessage(12, {
      type: 'PAGE_HOOK_EVENT',
      event: {
        source: PAGE_HOOK_SOURCE,
        type: 'network_error',
        error: {
          method: 'GET',
          url: 'http://localhost:3000/api/users/9999/profile',
          status: 401,
          timestamp: 1005,
        },
      },
    });
    // Ignored favicon 404 & 500 server error (neither belongs in 4xx baseline)
    h.runner.handleWebRequestCompleted({
      tabId: 12,
      url: 'http://localhost:3000/favicon.ico',
      method: 'GET',
      statusCode: 404,
      timeStamp: 1010,
    });
    h.runner.handleWebRequestCompleted({
      tabId: 12,
      url: 'http://localhost:3000/api/boom',
      method: 'POST',
      statusCode: 500,
      timeStamp: 1015,
    });
    // Non-warning console.error (captured) + duplicate + React Warning (ignored) + uncaught (ignored)
    await h.runner.handleContentMessage(12, {
      type: 'PAGE_HOOK_EVENT',
      event: {
        source: PAGE_HOOK_SOURCE,
        type: 'console_error',
        error: {
          source: 'console.error',
          message: 'Legacy analytics key missing',
          timestamp: 1020,
        },
      },
    });
    await h.runner.handleContentMessage(12, {
      type: 'PAGE_HOOK_EVENT',
      event: {
        source: PAGE_HOOK_SOURCE,
        type: 'console_error',
        error: {
          source: 'console.error',
          message: '  Legacy analytics   key missing ',
          timestamp: 1021,
        },
      },
    });
    await h.runner.handleContentMessage(12, {
      type: 'PAGE_HOOK_EVENT',
      event: {
        source: PAGE_HOOK_SOURCE,
        type: 'console_error',
        error: {
          source: 'console.error',
          message: 'Warning: Each child in a list should have a unique "key" prop.',
          timestamp: 1022,
        },
      },
    });
    await h.runner.handleContentMessage(12, {
      type: 'PAGE_HOOK_EVENT',
      event: {
        source: PAGE_HOOK_SOURCE,
        type: 'console_error',
        error: {
          source: 'window.onerror',
          message: 'Uncaught ReferenceError: foo is not defined',
          timestamp: 1023,
        },
      },
    });

    const saved = await h.runner.saveRecording('Login Baseline');
    expect(saved?.baselineErrors).toEqual([
      { kind: 'network', signature: 'GET /api/users/:id/profile 401' },
      { kind: 'console', signature: 'Legacy analytics key missing' },
    ]);
  });

  it('stops recording with externalOriginBlocked notice when active tab navigates off draftFlow.origin', async () => {
    const h = createHarness([{ id: 3, url: 'http://localhost:3000/login' }]);
    await h.runner.startRecording(3);

    const step1 = makeStep({ id: 's1', targetName: 'Sign in with Google' });
    await h.runner.handleContentMessage(3, { type: 'STEP_RECORDED', step: step1 });

    // Tab navigates off-origin to hosted OAuth
    await h.runner.handleTabUpdated(
      3,
      { status: 'loading', url: 'https://accounts.google.com/o/oauth2/auth' },
      'https://accounts.google.com/o/oauth2/auth',
    );

    const midSession = await getSessionState();
    expect(midSession.mode).toBe('recording');
    expect(midSession.draft?.externalOriginBlocked).toBe('https://accounts.google.com');

    // Subsequent step messages after off-origin navigation must be ignored
    const strayStep = makeStep({ id: 's2', targetName: 'Google Next' });
    await h.runner.handleContentMessage(3, { type: 'STEP_RECORDED', step: strayStep });

    const saved = await h.runner.saveRecording();
    expect(saved?.steps.map((s) => s.id)).toEqual(['s1']);
  });

  it('reloads startUrl, waits for readiness + settle, evaluates initial-load health (ignoring pre-step 401, failing on 500), and runs steps sequentially', async () => {
    const flow = makeFlow({
      id: 'f-init',
      startUrl: 'http://localhost:3000/login',
      steps: [
        makeStep({ id: 's1', targetName: 'Email', type: 'fill', value: 'user@example.com' }),
        makeStep({ id: 's2', targetName: 'Sign in', type: 'click' }),
      ],
    });
    await saveFlow(flow);

    // Case A: Already on startUrl -> reloads, pre-step 401 & console.error are ignored, steps 1 & 2 pass
    const h1 = createHarness([{ id: 5, url: 'http://localhost:3000/login' }]);
    const order: string[] = [];
    h1.sendMessageHandler = (tabId, msg) => {
      order.push(msg.type === 'EXECUTE_STEP' ? `STEP:${msg.step.id}` : msg.type);
      if (msg.type === 'CHECK_SETTLE') {
        // Simulate pre-auth 401 and mount console.error during initial load settle
        h1.runner.handleWebRequestCompleted({
          tabId,
          url: 'http://localhost:3000/api/me',
          method: 'GET',
          statusCode: 401,
          timeStamp: 100,
        });
        void h1.runner.handleContentMessage(tabId, {
          type: 'PAGE_HOOK_EVENT',
          event: {
            source: PAGE_HOOK_SOURCE,
            type: 'console_error',
            error: { source: 'console.error', message: 'Mount warning', timestamp: 101 },
          },
        });
        return { ok: true, url: 'http://localhost:3000/login' };
      }
      if (msg.type === 'PING') {
        return { ok: true, url: 'http://localhost:3000/login' };
      }
      if (msg.type === 'EXECUTE_STEP') {
        return { ok: true, actualUrl: 'http://localhost:3000/login' } satisfies StepExecutionResult;
      }
      return { ok: true };
    };

    await h1.runner.runFlows(5, ['f-init']);

    expect(h1.reloadSpy).toHaveBeenCalledWith(5);
    expect(h1.navigateSpy).not.toHaveBeenCalled();
    expect(order).toEqual(['PING', 'CHECK_SETTLE', 'STEP:s1', 'STEP:s2']);

    const [updatedPass] = await getFlows('http://localhost:3000');
    expect(updatedPass.lastRun?.status).toBe('pass');
    expect(h1.registeredScripts.size).toBe(0);

    // Case B: Initial load emits HTTP 500 -> fails immediately with failedStepIndex: -1 before Step 0
    const h2 = createHarness([{ id: 6, url: 'http://localhost:3000/other' }]);
    const executedStepsOnFail: string[] = [];
    h2.sendMessageHandler = (tabId, msg) => {
      if (msg.type === 'PING') {
        return { ok: true, url: 'http://localhost:3000/login' };
      }
      if (msg.type === 'CHECK_SETTLE') {
        h2.runner.handleWebRequestCompleted({
          tabId,
          url: 'http://localhost:3000/api/bootstrap',
          method: 'GET',
          statusCode: 500,
          timeStamp: 200,
        });
        return { ok: true, url: 'http://localhost:3000/login' };
      }
      if (msg.type === 'EXECUTE_STEP') {
        executedStepsOnFail.push(msg.step.id);
        return { ok: true, actualUrl: 'http://localhost:3000/login' } satisfies StepExecutionResult;
      }
      return { ok: true };
    };

    await h2.runner.runFlows(6, ['f-init']);

    expect(h2.navigateSpy).toHaveBeenCalledWith(6, 'http://localhost:3000/login');
    expect(executedStepsOnFail).toEqual([]);
    const [updatedFail] = await getFlows('http://localhost:3000');
    expect(updatedFail.lastRun?.status).toBe('fail');
    expect(updatedFail.lastRun?.failedStepIndex).toBe(-1);
    expect(updatedFail.lastRun?.failureCode).toBe('NETWORK_ERROR');
    expect(updatedFail.lastRun?.networkErrors).toHaveLength(1);
    expect(updatedFail.lastRun?.networkErrors[0].status).toBe(500);
  });

  it('continues running remaining flows in Run Guard after Flow 1 fails, clearing stale dots and expanding first failure flow id', async () => {
    const stalePass = {
      status: 'pass' as const,
      ranAt: 500,
      durationMs: 100,
      consoleErrors: [],
      networkErrors: [],
    };
    await saveFlow(
      makeFlow({
        id: 'flow-1',
        name: 'Checkout',
        startUrl: 'http://localhost:3000/checkout',
        steps: [makeStep({ id: 'f1-s1', targetName: 'Pay' })],
        lastRun: stalePass,
      }),
    );
    await saveFlow(
      makeFlow({
        id: 'flow-2',
        name: 'Profile',
        startUrl: 'http://localhost:3000/profile',
        steps: [makeStep({ id: 'f2-s1', targetName: 'Save Profile' })],
        lastRun: stalePass,
      }),
    );
    await saveFlow(
      makeFlow({
        id: 'flow-3',
        name: 'Settings',
        startUrl: 'http://localhost:3000/settings',
        steps: [makeStep({ id: 'f3-s1', targetName: 'Broken Toggle' })],
        lastRun: stalePass,
      }),
    );

    const h = createHarness([{ id: 9, url: 'http://localhost:3000/' }]);
    let observedInitialResultsKeys: string[] | null = null;
    const ranStepIds: string[] = [];

    h.sendMessageHandler = async (_tabId, msg) => {
      if (msg.type === 'PING' && observedInitialResultsKeys === null) {
        const active = await getSessionState();
        observedInitialResultsKeys = Object.keys(active.run?.results ?? {});
        return { ok: true, url: h.tabs.get(9)?.url ?? '' };
      }
      if (msg.type === 'PING' || msg.type === 'CHECK_SETTLE') {
        return { ok: true, url: h.tabs.get(9)?.url ?? '' };
      }
      if (msg.type === 'EXECUTE_STEP') {
        ranStepIds.push(msg.step.id);
        if (msg.step.id === 'f1-s1') {
          return {
            ok: false,
            failureCode: 'ELEMENT_NOT_FOUND',
            actualUrl: 'http://localhost:3000/checkout',
          } satisfies StepExecutionResult;
        }
        if (msg.step.id === 'f3-s1') {
          return {
            ok: false,
            failureCode: 'ELEMENT_DISABLED',
            actualUrl: 'http://localhost:3000/settings',
          } satisfies StepExecutionResult;
        }
        return {
          ok: true,
          actualUrl: h.tabs.get(9)?.url ?? '',
        } satisfies StepExecutionResult;
      }
      return { ok: true };
    };

    await h.runner.runFlows(9, ['flow-1', 'flow-2', 'flow-3']);

    // Stale results were cleared at batch start
    expect(observedInitialResultsKeys).toEqual([]);
    // All 3 flows ran sequentially without fail-fast
    expect(ranStepIds).toEqual(['f1-s1', 'f2-s1', 'f3-s1']);

    const flows = await getFlows('http://localhost:3000');
    const byId = Object.fromEntries(flows.map((f) => [f.id, f]));
    expect(byId['flow-1'].lastRun?.status).toBe('fail');
    expect(byId['flow-1'].lastRun?.failureCode).toBe('ELEMENT_NOT_FOUND');
    expect(byId['flow-2'].lastRun?.status).toBe('pass');
    expect(byId['flow-3'].lastRun?.status).toBe('fail');
    expect(byId['flow-3'].lastRun?.failureCode).toBe('ELEMENT_DISABLED');

    // First failed flow ID is expanded (NOT overwritten by flow-3) and session returns to idle
    const finalSession = await getSessionState();
    expect(finalSession.mode).toBe('idle');
    expect(finalSession.run?.expandedFailureFlowId).toBe('flow-1');
    expect(h.registeredScripts.size).toBe(0);
  });

  it('fails replay step with EXTERNAL_ORIGIN_REDIRECT if tab leaves flow.origin mid-flow', async () => {
    await saveFlow(
      makeFlow({
        id: 'flow-ext',
        origin: 'http://localhost:3000',
        startUrl: 'http://localhost:3000/login',
        steps: [
          makeStep({
            id: 'ext-1',
            targetName: 'Continue',
            expectedPathnameAfter: '/dashboard',
          }),
          makeStep({ id: 'ext-2', targetName: 'Should not run' }),
        ],
      }),
    );

    const h = createHarness([{ id: 15, url: 'http://localhost:3000/login' }]);
    const ranSteps: string[] = [];

    h.sendMessageHandler = (tabId, msg) => {
      if (msg.type === 'PING' || msg.type === 'CHECK_SETTLE') {
        return { ok: true, url: h.tabs.get(tabId)?.url ?? '' };
      }
      if (msg.type === 'EXECUTE_STEP') {
        ranSteps.push(msg.step.id);
        // Simulate click causing top-level redirect to external domain (disconnecting content script)
        const externalUrl = 'https://checkout.stripe.com/pay/cs_test_123';
        h.tabs.set(tabId, { id: tabId, url: externalUrl, status: 'complete' });
        queueMicrotask(() => {
          void h.runner.handleTabUpdated(
            tabId,
            { status: 'complete', url: externalUrl },
            externalUrl,
          );
        });
        return Promise.reject(
          new Error('The message port closed before a response was received.'),
        );
      }
      return { ok: true };
    };

    await h.runner.runFlows(15, ['flow-ext']);

    expect(ranSteps).toEqual(['ext-1']);
    const [flow] = await getFlows('http://localhost:3000');
    expect(flow.lastRun?.status).toBe('fail');
    expect(flow.lastRun?.failedStepIndex).toBe(0);
    expect(flow.lastRun?.failureCode).toBe('EXTERNAL_ORIGIN_REDIRECT');
    expect(flow.lastRun?.actualUrl).toBe('https://checkout.stripe.com/pay/cs_test_123');
  });

  it('merges chrome.webRequest 500 with MAIN-world responseSnippet by method+url and attributes to active step', async () => {
    await saveFlow(
      makeFlow({
        id: 'flow-net',
        startUrl: 'http://localhost:3000/checkout',
        steps: [
          makeStep({ id: 's1', targetName: 'Address', type: 'fill', value: '123 Main' }),
          makeStep({ id: 's2', targetName: 'Place order', type: 'click' }),
        ],
      }),
    );

    const h = createHarness([{ id: 20, url: 'http://localhost:3000/checkout' }]);
    h.sendMessageHandler = async (tabId, msg) => {
      if (msg.type === 'PING' || msg.type === 'CHECK_SETTLE') {
        return { ok: true, url: 'http://localhost:3000/checkout' };
      }
      if (msg.type === 'EXECUTE_STEP') {
        if (msg.step.id === 's2') {
          // Benign aborted request should be ignored
          h.runner.handleWebRequestError({
            tabId,
            url: 'http://localhost:3000/api/poll',
            method: 'GET',
            error: 'net::ERR_ABORTED',
            timeStamp: 1990,
          });
          // webRequest captures HTTP 500 first
          h.runner.handleWebRequestCompleted({
            tabId,
            url: 'http://localhost:3000/api/checkout',
            method: 'POST',
            statusCode: 500,
            timeStamp: 2000,
          });
          // MAIN-world hook delivers response body snippet for same request (even as relative URL)
          await h.runner.handleContentMessage(tabId, {
            type: 'PAGE_HOOK_EVENT',
            event: {
              source: PAGE_HOOK_SOURCE,
              type: 'network_error',
              error: {
                method: 'post',
                url: '/api/checkout',
                status: 500,
                responseSnippet: '{"error":"Stripe key missing"}',
                timestamp: 2004,
              },
            },
          });
        }
        return { ok: true, actualUrl: 'http://localhost:3000/checkout' } satisfies StepExecutionResult;
      }
      return { ok: true };
    };

    await h.runner.runFlows(20, ['flow-net']);

    const [flow] = await getFlows('http://localhost:3000');
    expect(flow.lastRun?.status).toBe('fail');
    expect(flow.lastRun?.failedStepIndex).toBe(1);
    expect(flow.lastRun?.failureCode).toBe('NETWORK_ERROR');
    // Merged into exactly 1 enriched entry (not duplicated)
    expect(flow.lastRun?.networkErrors).toHaveLength(1);
    expect(flow.lastRun?.networkErrors[0]).toMatchObject({
      method: 'POST',
      url: 'http://localhost:3000/api/checkout',
      status: 500,
      responseSnippet: '{"error":"Stripe key missing"}',
    });
  });

  it('survives full page reload triggered by a step and resumes at step k+1', async () => {
    await saveFlow(
      makeFlow({
        id: 'flow-reload',
        startUrl: 'http://localhost:3000/orders',
        steps: [
          makeStep({
            id: 's1',
            targetName: 'Create Order',
            expectedPathnameAfter: '/orders/101',
          }),
          makeStep({
            id: 's2',
            type: 'verifyText',
            targetName: 'Order Confirmed',
            value: 'Order Confirmed',
          }),
        ],
      }),
    );

    const h = createHarness([{ id: 30, url: 'http://localhost:3000/orders' }]);
    const executedSteps: string[] = [];
    let pingCount = 0;

    h.sendMessageHandler = (tabId, msg) => {
      if (msg.type === 'PING') {
        pingCount += 1;
        // Simulate content script not ready on the very first ping after reload, then ready
        if (pingCount === 2) {
          return Promise.reject(new Error('Receiving end does not exist.'));
        }
        return { ok: true, url: h.tabs.get(tabId)?.url ?? '' };
      }
      if (msg.type === 'CHECK_SETTLE') {
        return { ok: true, url: h.tabs.get(tabId)?.url ?? '' };
      }
      if (msg.type === 'EXECUTE_STEP') {
        executedSteps.push(msg.step.id);
        if (msg.step.id === 's1') {
          // Click submits HTML form causing full page reload to /orders/9876 (matches /orders/101 via :id)
          const nextUrl = 'http://localhost:3000/orders/9876';
          h.tabs.set(tabId, { id: tabId, url: nextUrl, status: 'loading' });
          queueMicrotask(() => {
            h.tabs.set(tabId, { id: tabId, url: nextUrl, status: 'complete' });
            void h.runner.handleTabUpdated(
              tabId,
              { status: 'complete', url: nextUrl },
              nextUrl,
            );
          });
          return Promise.reject(
            new Error(
              'A listener indicated an asynchronous response by returning true, but the message channel closed before a response was received',
            ),
          );
        }
        return {
          ok: true,
          actualUrl: 'http://localhost:3000/orders/9876',
        } satisfies StepExecutionResult;
      }
      return { ok: true };
    };

    await h.runner.runFlows(30, ['flow-reload']);

    expect(executedSteps).toEqual(['s1', 's2']);
    const [flow] = await getFlows('http://localhost:3000');
    expect(flow.lastRun?.status).toBe('pass');
    expect(flow.lastRun?.actualUrl).toBe('http://localhost:3000/orders/9876');
  });

  it('resets chrome.storage.session to idle and unregisters dynamic scripts when active tab is closed or run is aborted', async () => {
    // Subcase 1: Active tab closed mid-recording
    const hRec = createHarness([{ id: 40, url: 'http://localhost:3000/app' }]);
    await hRec.runner.startRecording(40);
    expect(hRec.registeredScripts.size).toBe(2);

    // Closing an unrelated tab must NOT interrupt recording
    await hRec.runner.handleTabRemoved(999);
    expect((await getSessionState()).mode).toBe('recording');
    expect(hRec.registeredScripts.size).toBe(2);

    // Closing the active tab resets session to idle and unregisters dynamic scripts
    await hRec.runner.handleTabRemoved(40);
    expect(await getSessionState()).toEqual(DEFAULT_SESSION_STATE);
    expect(sessionStore[STORAGE_KEYS.SESSION]).toEqual(DEFAULT_SESSION_STATE);
    expect(hRec.registeredScripts.size).toBe(0);

    // Subcase 2: Active tab closed mid-run
    await saveFlow(
      makeFlow({
        id: 'flow-hang',
        startUrl: 'http://localhost:3000/app',
        steps: [makeStep({ id: 'hang-1' })],
      }),
    );

    const hClose = createHarness([{ id: 41, url: 'http://localhost:3000/app' }]);
    hClose.autoCompleteNavigation = false; // Navigation stays pending until tab closes
    const runClosedPromise = hClose.runner.runFlows(41, ['flow-hang']);

    // Wait a tick so runFlows registers scripts and enters navigation wait
    await new Promise((r) => setTimeout(r, 15));
    expect(hClose.registeredScripts.size).toBe(2);
    expect((await getSessionState()).mode).toBe('running');

    await hClose.runner.handleTabRemoved(41);
    await runClosedPromise;

    expect(await getSessionState()).toEqual(DEFAULT_SESSION_STATE);
    expect(hClose.registeredScripts.size).toBe(0);

    // Subcase 3: Run aborted mid-step via abortRun()
    const hAbort = createHarness([{ id: 42, url: 'http://localhost:3000/app' }]);
    let resolveStep!: (res: StepExecutionResult) => void;
    hAbort.sendMessageHandler = (_tabId, msg) => {
      if (msg.type === 'PING' || msg.type === 'CHECK_SETTLE') {
        return { ok: true, url: 'http://localhost:3000/app' };
      }
      if (msg.type === 'EXECUTE_STEP') {
        return new Promise<StepExecutionResult>((resolve) => {
          resolveStep = resolve;
        });
      }
      return { ok: true };
    };

    const runAbortPromise = hAbort.runner.runFlows(42, ['flow-hang']);
    await new Promise((r) => setTimeout(r, 20));
    expect((await getSessionState()).mode).toBe('running');
    expect(hAbort.registeredScripts.size).toBe(2);

    await hAbort.runner.abortRun();
    // Even if the in-flight step promise later resolves, runner must stay idle
    resolveStep?.({ ok: true, actualUrl: 'http://localhost:3000/app' });
    await runAbortPromise;

    expect(await getSessionState()).toEqual(DEFAULT_SESSION_STATE);
    expect(hAbort.registeredScripts.size).toBe(0);
  });

  it('rejects restricted browser pages, patches steps via STEP_UPDATED, and handles pill RECORD_SAVE without duplicating flushed steps', async () => {
    const hRestricted = createHarness([
      { id: 50, url: 'chrome://extensions' },
      { id: 51, url: 'https://chromewebstore.google.com/detail/example' },
    ]);
    await expect(hRestricted.runner.startRecording(50)).rejects.toThrow(/restricted/i);
    await expect(hRestricted.runner.startRecording(51)).rejects.toThrow(/restricted/i);
    expect(hRestricted.registeredScripts.size).toBe(0);
    expect(await getSessionState()).toEqual(DEFAULT_SESSION_STATE);

    const h = createHarness([{ id: 52, url: 'http://localhost:3000/login' }]);
    await h.runner.startRecording(52);

    const step = makeStep({ id: 'pill-s1', targetName: 'Sign in' });
    await h.runner.handleContentMessage(52, { type: 'STEP_RECORDED', step });
    await h.runner.handleContentMessage(52, {
      type: 'STEP_UPDATED',
      stepId: 'pill-s1',
      patch: { expectedPathnameAfter: '/dashboard' },
    });

    // Simulate pill clicking Save: STOP_RECORDING also returns the same step id -> must not duplicate
    h.sendMessageHandler = (_tabId, msg) => {
      if (msg.type === 'STOP_RECORDING') {
        return { ok: true, flushedStep: step };
      }
      return { ok: true };
    };

    await h.runner.handleContentMessage(52, { type: 'RECORD_SAVE', name: 'Pill Saved Flow' });

    const flows = await getFlows('http://localhost:3000');
    expect(flows).toHaveLength(1);
    expect(flows[0].name).toBe('Pill Saved Flow');
    expect(flows[0].steps).toHaveLength(1);
    expect(flows[0].steps[0].expectedPathnameAfter).toBe('/dashboard');
    expect(h.registeredScripts.size).toBe(0);
    expect(await getSessionState()).toEqual(DEFAULT_SESSION_STATE);
  });

  it('fails full-page reload step with UNEXPECTED_URL on pathname mismatch and merges reverse-order MAIN hook + webRequest errors', async () => {
    await saveFlow(
      makeFlow({
        id: 'flow-mismatch',
        startUrl: 'http://localhost:3000/login',
        steps: [
          makeStep({
            id: 'm1',
            targetName: 'Sign in',
            expectedPathnameAfter: '/dashboard',
          }),
        ],
      }),
    );

    const h = createHarness([{ id: 60, url: 'http://localhost:3000/login' }]);
    h.sendMessageHandler = async (tabId, msg) => {
      if (msg.type === 'PING') {
        return { ok: true, url: h.tabs.get(tabId)?.url ?? '' };
      }
      if (msg.type === 'CHECK_SETTLE') {
        // On post-reload settle, MAIN hook arrives BEFORE webRequest for same 500
        if (h.tabs.get(tabId)?.url === 'http://localhost:3000/error') {
          await h.runner.handleContentMessage(tabId, {
            type: 'PAGE_HOOK_EVENT',
            event: {
              source: PAGE_HOOK_SOURCE,
              type: 'network_error',
              error: {
                method: 'POST',
                url: '/api/login',
                status: 500,
                responseSnippet: 'Auth DB unreachable',
                timestamp: 5000,
              },
            },
          });
          h.runner.handleWebRequestCompleted({
            tabId,
            url: 'http://localhost:3000/api/login',
            method: 'POST',
            statusCode: 500,
            timeStamp: 5002,
          });
        }
        return { ok: true, url: h.tabs.get(tabId)?.url ?? '' };
      }
      if (msg.type === 'EXECUTE_STEP') {
        const errorUrl = 'http://localhost:3000/error';
        h.tabs.set(tabId, { id: tabId, url: errorUrl, status: 'complete' });
        // Complete navigation BEFORE the sendMessage promise rejects (tests pre-rejection tracker)
        await h.runner.handleTabUpdated(tabId, { status: 'complete', url: errorUrl }, errorUrl);
        throw new Error('The message port closed before a response was received.');
      }
      return { ok: true };
    };

    await h.runner.runFlows(60, ['flow-mismatch']);

    const [flow] = await getFlows('http://localhost:3000');
    expect(flow.lastRun?.status).toBe('fail');
    expect(flow.lastRun?.failedStepIndex).toBe(0);
    expect(flow.lastRun?.failureCode).toBe('UNEXPECTED_URL');
    expect(flow.lastRun?.expectedPathname).toBe('/dashboard');
    expect(flow.lastRun?.actualUrl).toBe('http://localhost:3000/error');
    expect(flow.lastRun?.networkErrors).toHaveLength(1);
    expect(flow.lastRun?.networkErrors[0]).toMatchObject({
      method: 'POST',
      url: 'http://localhost:3000/api/login',
      status: 500,
      responseSnippet: 'Auth DB unreachable',
    });
  });

  it('handles MV3 SW cold-start hydration: resets orphaned running state, preserves recording wakeup, and prevents stale overwrites', async () => {
    // Subcase A: Cold boot finds orphaned mode:'running' -> resets to idle & unregisters scripts
    await setSessionState({
      mode: 'running',
      tabId: 70,
      draft: null,
      run: {
        flowIds: ['f-orphan'],
        currentFlowIndex: 0,
        currentStepIndex: 0,
        results: {},
        expandedFailureFlowId: null,
      },
    });
    const hOrphan = createHarness([{ id: 70, url: 'http://localhost:3000/app' }]);
    hOrphan.registeredScripts.set(PAGE_HOOK_SCRIPT_ID, {
      id: PAGE_HOOK_SCRIPT_ID,
      matches: ['http://localhost:3000/*'],
      js: ['page-hook.js'],
      runAt: 'document_start',
      world: 'MAIN',
    });
    hOrphan.registeredScripts.set(CONTENT_SCRIPT_ID, {
      id: CONTENT_SCRIPT_ID,
      matches: ['http://localhost:3000/*'],
      js: ['content.js'],
      runAt: 'document_idle',
      world: 'ISOLATED',
    });

    await hOrphan.runner.hydrateFromSession();
    expect(await getSessionState()).toEqual(DEFAULT_SESSION_STATE);
    expect(hOrphan.registeredScripts.size).toBe(0);

    // Subcase B: Cold boot while mode:'recording' restores context even for tick-0 webRequest
    await setSessionState({
      mode: 'recording',
      tabId: 71,
      draft: {
        origin: 'http://localhost:3000',
        startUrl: 'http://localhost:3000/login',
        name: 'Survived SW Sleep',
        steps: [makeStep({ id: 'wake-s1', targetName: 'Email' })],
        baselineErrors: [],
      },
      run: null,
    });
    const hWake = createHarness([{ id: 71, url: 'http://localhost:3000/login' }]);
    // Fire webRequest BEFORE awaiting hydrateFromSession()
    hWake.runner.handleWebRequestCompleted({
      tabId: 71,
      url: 'http://localhost:3000/api/me',
      method: 'GET',
      statusCode: 401,
      timeStamp: 3000,
      type: 'xmlhttprequest',
    });

    const saved = await hWake.runner.saveRecording();
    expect(saved?.name).toBe('Survived SW Sleep');
    expect(saved?.baselineErrors).toEqual([
      { kind: 'network', signature: 'GET /api/me 401' },
    ]);

    // Subcase C: Unawaited hydrateFromSession() racing with startRecording() never clobbers recording state
    await setSessionState(DEFAULT_SESSION_STATE);
    const hRace = createHarness([{ id: 72, url: 'http://localhost:3000/checkout' }]);
    const hydratePromise = hRace.runner.hydrateFromSession();
    const startPromise = hRace.runner.startRecording(72);
    const [, started] = await Promise.all([hydratePromise, startPromise]);

    expect(started.mode).toBe('recording');
    expect((await getSessionState()).mode).toBe('recording');
    // Subsequent webRequest on tab 72 must still be recognized as active recording tab
    hRace.runner.handleWebRequestCompleted({
      tabId: 72,
      url: 'http://localhost:3000/api/cart',
      method: 'GET',
      statusCode: 404,
      timeStamp: 3100,
      type: 'xmlhttprequest',
    });
    const raceFlow = await hRace.runner.saveRecording();
    expect(raceFlow?.baselineErrors).toEqual([
      { kind: 'network', signature: 'GET /api/cart 404' },
    ]);
  });

  it('prevents dynamic script leaks on mid-registration abort and executeScript failures in startRecording', async () => {
    // Subcase A: abortRun() called while registerContentScripts is still pending
    await saveFlow(
      makeFlow({
        id: 'flow-mid-reg',
        startUrl: 'http://localhost:3000/app',
        steps: [makeStep({ id: 'mr-1' })],
      }),
    );

    const hMid = createHarness([{ id: 75, url: 'http://localhost:3000/app' }]);
    let finishRegistration!: () => void;
    const origRegister = hMid.adapter.registerContentScripts.bind(hMid.adapter);
    hMid.adapter.registerContentScripts = async (scripts) => {
      await new Promise<void>((resolve) => {
        finishRegistration = resolve;
      });
      await origRegister(scripts);
    };

    const runPromise = hMid.runner.runFlows(75, ['flow-mid-reg']);
    await new Promise((r) => setTimeout(r, 15));

    const abortPromise = hMid.runner.abortRun();
    // Registration completes AFTER abortRun() already ran unregisterDynamicScripts
    finishRegistration();
    await Promise.all([runPromise, abortPromise]);

    expect(hMid.registeredScripts.size).toBe(0);
    expect(await getSessionState()).toEqual(DEFAULT_SESSION_STATE);

    // Subcase B: executeScript throws inside startRecording -> rolls back scripts and session to idle
    const hFail = createHarness([{ id: 76, url: 'http://localhost:3000/app' }]);
    hFail.adapter.executeScript = async () => {
      throw new Error('Cannot access contents of url');
    };

    await expect(hFail.runner.startRecording(76)).rejects.toThrow(
      'Cannot access contents of url',
    );
    expect(hFail.registeredScripts.size).toBe(0);
    expect(await getSessionState()).toEqual(DEFAULT_SESSION_STATE);
  });

  it('filters webRequest by resource type & ignores ERR_BLOCKED_BY_CLIENT while keeping external API failures', async () => {
    // Recording baseline ignores third-party image/font/ping 404s, keeps external XHR 401
    const hRec = createHarness([{ id: 80, url: 'http://localhost:3000/app' }]);
    await hRec.runner.startRecording(80);
    hRec.runner.handleWebRequestCompleted({
      tabId: 80,
      url: 'https://cdn.thirdparty.com/avatar.png',
      method: 'GET',
      statusCode: 404,
      timeStamp: 100,
      type: 'image',
    });
    hRec.runner.handleWebRequestCompleted({
      tabId: 80,
      url: 'https://analytics.thirdparty.com/collect',
      method: 'POST',
      statusCode: 400,
      timeStamp: 101,
      type: 'ping',
    });
    hRec.runner.handleWebRequestCompleted({
      tabId: 80,
      url: 'https://proj.supabase.co/rest/v1/session',
      method: 'GET',
      statusCode: 401,
      timeStamp: 102,
      type: 'xmlhttprequest',
    });
    const saved = await hRec.runner.saveRecording('Filter Flow');
    expect(saved?.baselineErrors).toEqual([
      { kind: 'network', signature: 'GET /rest/v1/session 401' },
    ]);

    // Replay ignores ERR_BLOCKED_BY_CLIENT & third-party image/font 404/500
    await saveFlow(
      makeFlow({
        id: 'flow-filter-pass',
        startUrl: 'http://localhost:3000/app',
        steps: [makeStep({ id: 'fp-1', targetName: 'Load Feed' })],
      }),
    );
    const hPass = createHarness([{ id: 81, url: 'http://localhost:3000/app' }]);
    hPass.sendMessageHandler = (tabId, msg) => {
      if (msg.type === 'PING' || msg.type === 'CHECK_SETTLE') {
        return { ok: true, url: 'http://localhost:3000/app' };
      }
      if (msg.type === 'EXECUTE_STEP') {
        hPass.runner.handleWebRequestError({
          tabId,
          url: 'https://ads.example.com/pixel.js',
          method: 'GET',
          error: 'net::ERR_BLOCKED_BY_CLIENT',
          timeStamp: 200,
          type: 'script',
        });
        hPass.runner.handleWebRequestCompleted({
          tabId,
          url: 'https://cdn.example.com/broken-avatar.png',
          method: 'GET',
          statusCode: 500,
          timeStamp: 201,
          type: 'image',
        });
        hPass.runner.handleWebRequestCompleted({
          tabId,
          url: 'https://fonts.example.com/inter.woff2',
          method: 'GET',
          statusCode: 404,
          timeStamp: 202,
          type: 'font',
        });
        return { ok: true, actualUrl: 'http://localhost:3000/app' } satisfies StepExecutionResult;
      }
      return { ok: true };
    };
    await hPass.runner.runFlows(81, ['flow-filter-pass']);
    const [passFlow] = (await getFlows('http://localhost:3000')).filter(
      (f) => f.id === 'flow-filter-pass',
    );
    expect(passFlow.lastRun?.status).toBe('pass');

    // Replay STILL fails on cross-origin xmlhttprequest (BaaS API) 500 with resourceType preserved
    await saveFlow(
      makeFlow({
        id: 'flow-baas-fail',
        startUrl: 'http://localhost:3000/app',
        steps: [makeStep({ id: 'bf-1', targetName: 'Create Order' })],
      }),
    );
    const hFail = createHarness([{ id: 82, url: 'http://localhost:3000/app' }]);
    hFail.sendMessageHandler = (tabId, msg) => {
      if (msg.type === 'PING' || msg.type === 'CHECK_SETTLE') {
        return { ok: true, url: 'http://localhost:3000/app' };
      }
      if (msg.type === 'EXECUTE_STEP') {
        hFail.runner.handleWebRequestCompleted({
          tabId,
          url: 'https://proj.supabase.co/rest/v1/orders',
          method: 'POST',
          statusCode: 500,
          timeStamp: 300,
          type: 'xmlhttprequest',
        });
        return { ok: true, actualUrl: 'http://localhost:3000/app' } satisfies StepExecutionResult;
      }
      return { ok: true };
    };
    await hFail.runner.runFlows(82, ['flow-baas-fail']);
    const [failFlow] = (await getFlows('http://localhost:3000')).filter(
      (f) => f.id === 'flow-baas-fail',
    );
    expect(failFlow.lastRun?.status).toBe('fail');
    expect(failFlow.lastRun?.failureCode).toBe('NETWORK_ERROR');
    expect(failFlow.lastRun?.networkErrors[0]).toMatchObject({
      url: 'https://proj.supabase.co/rest/v1/orders',
      status: 500,
      resourceType: 'xmlhttprequest',
    });
  });

  it('re-attaches recording UI on CONTENT_READY and patches expectedPathnameAfter on full-page recording navigation', async () => {
    const h = createHarness([{ id: 85, url: 'http://localhost:3000/login' }]);
    await savePreferences({ locale: 'vi', theme: 'dark' });
    await h.runner.startRecording(85);

    const step1 = makeStep({ id: 'nav-s1', targetName: 'Đăng nhập' });
    await h.runner.handleContentMessage(85, { type: 'STEP_RECORDED', step: step1 });

    // Same-origin full-page navigation from /login -> /dashboard
    await h.runner.handleTabUpdated(
      85,
      { status: 'loading', url: 'http://localhost:3000/dashboard' },
      'http://localhost:3000/dashboard',
    );

    const midSession = await getSessionState();
    expect(midSession.draft?.steps[0].expectedPathnameAfter).toBe('/dashboard');

    // Content script loads at document_idle and sends CONTENT_READY -> Background immediately sends START_RECORDING
    const beforeReadyCount = h.sentMessages.filter(
      (m) => m.msg.type === 'START_RECORDING',
    ).length;
    await h.runner.handleContentMessage(85, {
      type: 'CONTENT_READY',
      url: 'http://localhost:3000/dashboard',
    });

    const startMsgs = h.sentMessages.filter((m) => m.msg.type === 'START_RECORDING');
    expect(startMsgs.length).toBe(beforeReadyCount + 1);
    expect(startMsgs[startMsgs.length - 1]).toEqual({
      tabId: 85,
      msg: {
        type: 'START_RECORDING',
        origin: 'http://localhost:3000',
        stepCount: 1,
        locale: 'vi',
        theme: 'dark',
      },
    });

    const saved = await h.runner.saveRecording('Full Reload Recording');
    expect(saved?.steps[0].expectedPathnameAfter).toBe('/dashboard');
  });

  it('reports chrome-error:// pages as NETWORK_ERROR or PAGE_LOAD_FAILED instead of EXTERNAL_ORIGIN_REDIRECT', async () => {
    await saveFlow(
      makeFlow({
        id: 'flow-down',
        startUrl: 'http://localhost:3000/login',
        steps: [makeStep({ id: 'd1', targetName: 'Submit' })],
      }),
    );

    // Subcase A: Local server down (net::ERR_CONNECTION_REFUSED + chrome-error://chromewebdata/)
    const hDownNet = createHarness([{ id: 90, url: 'http://localhost:3000/other' }]);
    hDownNet.autoCompleteNavigation = false;
    hDownNet.adapter.navigateTab = async (tabId, url) => {
      hDownNet.navigateSpy(tabId, url);
      queueMicrotask(() => {
        hDownNet.runner.handleWebRequestError({
          tabId,
          url,
          method: 'GET',
          error: 'net::ERR_CONNECTION_REFUSED',
          timeStamp: 1000,
          type: 'main_frame',
        });
        const errorPageUrl = 'chrome-error://chromewebdata/';
        hDownNet.tabs.set(tabId, { id: tabId, url: errorPageUrl, status: 'complete' });
        void hDownNet.runner.handleTabUpdated(
          tabId,
          { status: 'complete', url: errorPageUrl },
          errorPageUrl,
        );
      });
    };

    await hDownNet.runner.runFlows(90, ['flow-down']);
    const [resNet] = await getFlows('http://localhost:3000');
    expect(resNet.lastRun?.status).toBe('fail');
    expect(resNet.lastRun?.failedStepIndex).toBe(-1);
    expect(resNet.lastRun?.failureCode).toBe('NETWORK_ERROR');
    expect(resNet.lastRun?.networkErrors[0]?.errorText).toBe('net::ERR_CONNECTION_REFUSED');

    // Subcase B: chrome-error:// page with no captured webRequest error -> PAGE_LOAD_FAILED
    const hDownPage = createHarness([{ id: 91, url: 'http://localhost:3000/other' }]);
    hDownPage.autoCompleteNavigation = false;
    hDownPage.adapter.navigateTab = async (tabId, url) => {
      hDownPage.navigateSpy(tabId, url);
      queueMicrotask(() => {
        const errorPageUrl = 'chrome-error://chromewebdata/';
        hDownPage.tabs.set(tabId, { id: tabId, url: errorPageUrl, status: 'complete' });
        void hDownPage.runner.handleTabUpdated(
          tabId,
          { status: 'complete', url: errorPageUrl },
          errorPageUrl,
        );
      });
    };

    await hDownPage.runner.runFlows(91, ['flow-down']);
    const [resPage] = await getFlows('http://localhost:3000');
    expect(resPage.lastRun?.status).toBe('fail');
    expect(resPage.lastRun?.failedStepIndex).toBe(-1);
    expect(resPage.lastRun?.failureCode).toBe('PAGE_LOAD_FAILED');
  });

  it('reloads hash-router startUrls without hanging and detects off-origin redirect during CHECK_SETTLE', async () => {
    // Subcase A: Hash-only startUrl change updates hash + calls reloadTab so it never hangs waiting for navigateTab complete
    await saveFlow(
      makeFlow({
        id: 'flow-hash',
        startUrl: 'http://localhost:3000/#/login',
        steps: [makeStep({ id: 'h1', targetName: 'Sign in' })],
      }),
    );

    const hHash = createHarness([{ id: 95, url: 'http://localhost:3000/#/dashboard' }]);
    const origNav = hHash.adapter.navigateTab.bind(hHash.adapter);
    hHash.adapter.navigateTab = async (tabId, url) => {
      hHash.navigateSpy(tabId, url);
      // Simulate Chrome hash-only update NOT firing status:'complete'
      const tab = hHash.tabs.get(tabId);
      if (tab) {
        tab.url = url;
        return;
      }
      await origNav(tabId, url);
    };

    await hHash.runner.runFlows(95, ['flow-hash']);
    expect(hHash.navigateSpy).toHaveBeenCalledWith(95, 'http://localhost:3000/#/login');
    expect(hHash.reloadSpy).toHaveBeenCalledWith(95);
    const [hashFlow] = (await getFlows('http://localhost:3000')).filter(
      (f) => f.id === 'flow-hash',
    );
    expect(hashFlow.lastRun?.status).toBe('pass');

    // Subcase B: Off-origin client redirect disconnects CHECK_SETTLE -> re-reads live tab URL
    await saveFlow(
      makeFlow({
        id: 'flow-settle-redir',
        startUrl: 'http://localhost:3000/app',
        steps: [makeStep({ id: 'sr1', targetName: 'Continue' })],
      }),
    );
    const hRedir = createHarness([{ id: 96, url: 'http://localhost:3000/other' }]);
    hRedir.sendMessageHandler = (tabId, msg) => {
      if (msg.type === 'PING') {
        return { ok: true, url: 'http://localhost:3000/app' };
      }
      if (msg.type === 'CHECK_SETTLE') {
        hRedir.tabs.set(tabId, {
          id: tabId,
          url: 'https://accounts.google.com/signin',
          status: 'complete',
        });
        return Promise.reject(
          new Error('The message port closed before a response was received.'),
        );
      }
      return { ok: true };
    };

    await hRedir.runner.runFlows(96, ['flow-settle-redir']);
    const [redirFlow] = (await getFlows('http://localhost:3000')).filter(
      (f) => f.id === 'flow-settle-redir',
    );
    expect(redirFlow.lastRun?.status).toBe('fail');
    expect(redirFlow.lastRun?.failedStepIndex).toBe(-1);
    expect(redirFlow.lastRun?.failureCode).toBe('EXTERNAL_ORIGIN_REDIRECT');
    expect(redirFlow.lastRun?.actualUrl).toBe('https://accounts.google.com/signin');
  });
});
