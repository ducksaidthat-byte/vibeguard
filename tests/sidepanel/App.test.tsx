import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import type {
  Flow,
  FlowRunResult,
  RecordedStep,
  SessionState,
  UserPreferences,
} from '../../src/shared/types';
import {
  DEFAULT_PREFERENCES,
  DEFAULT_SESSION_STATE,
  STORAGE_KEYS,
} from '../../src/shared/storage';
import { App } from '../../src/sidepanel/App';

type StorageAreaName = 'local' | 'session';
type StorageChangeMap = Record<string, { oldValue?: unknown; newValue?: unknown }>;
type StorageChangedListener = (changes: StorageChangeMap, areaName: string) => void;
type TabActivatedListener = (activeInfo: { tabId: number; windowId: number }) => void;
type TabUpdatedListener = (
  tabId: number,
  changeInfo: { status?: string; url?: string },
  tab: chrome.tabs.Tab,
) => void;

interface MockChromeEnv {
  localStore: Record<string, unknown>;
  sessionStore: Record<string, unknown>;
  tabs: Map<number, chrome.tabs.Tab>;
  activeTabId: number;
  sendMessageMock: ReturnType<typeof vi.fn>;
  setLocal: (items: Record<string, unknown>) => void;
  setSession: (session: SessionState) => void;
  activateTab: (tab: chrome.tabs.Tab) => void;
  updateTabUrl: (tabId: number, url: string) => void;
}

function makeTab(overrides: Partial<chrome.tabs.Tab> = {}): chrome.tabs.Tab {
  return {
    id: 101,
    index: 0,
    pinned: false,
    highlighted: true,
    windowId: 1,
    active: true,
    incognito: false,
    selected: true,
    discarded: false,
    autoDiscardable: true,
    groupId: -1,
    frozen: false,
    lastAccessed: 1000,
    url: 'http://localhost:3000/dashboard',
    ...overrides,
  };
}

function createMockChromeEnv(initial?: {
  activeTab?: chrome.tabs.Tab;
  currentWindowId?: number;
  omitWindowsApi?: boolean;
  flows?: Flow[];
  prefs?: UserPreferences;
  session?: SessionState;
}): MockChromeEnv {
  const localStore: Record<string, unknown> = {};
  const sessionStore: Record<string, unknown> = {};

  if (initial?.flows) {
    localStore[STORAGE_KEYS.FLOWS] = structuredClone(initial.flows);
  }
  if (initial?.prefs) {
    localStore[STORAGE_KEYS.PREFERENCES] = structuredClone(initial.prefs);
  }
  if (initial?.session) {
    sessionStore[STORAGE_KEYS.SESSION] = structuredClone(initial.session);
  }

  const storageListeners = new Set<StorageChangedListener>();
  const tabActivatedListeners = new Set<TabActivatedListener>();
  const tabUpdatedListeners = new Set<TabUpdatedListener>();

  const defaultTab: chrome.tabs.Tab = initial?.activeTab ?? makeTab();

  const tabs = new Map<number, chrome.tabs.Tab>();
  if (defaultTab.id !== undefined) {
    tabs.set(defaultTab.id, defaultTab);
  }
  let activeTabId = defaultTab.id ?? 101;

  const emitStorageChange = (areaName: StorageAreaName, changes: StorageChangeMap) => {
    for (const listener of storageListeners) {
      listener(changes, areaName);
    }
  };

  const makeArea = (store: Record<string, unknown>, areaName: StorageAreaName) => ({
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
      const changes: StorageChangeMap = {};
      for (const [k, v] of Object.entries(items)) {
        const oldValue = k in store ? structuredClone(store[k]) : undefined;
        const newValue = structuredClone(v);
        store[k] = newValue;
        changes[k] = { oldValue, newValue };
      }
      emitStorageChange(areaName, changes);
    },
    async remove(keys: string | string[]) {
      const list = Array.isArray(keys) ? keys : [keys];
      const changes: StorageChangeMap = {};
      for (const k of list) {
        if (k in store) {
          changes[k] = { oldValue: structuredClone(store[k]), newValue: undefined };
          delete store[k];
        }
      }
      emitStorageChange(areaName, changes);
    },
  });

  const sendMessageMock = vi.fn().mockResolvedValue({ ok: true });
  const panelWindowId = initial?.currentWindowId ?? defaultTab.windowId;

  (globalThis as unknown as { chrome: unknown }).chrome = {
    storage: {
      local: makeArea(localStore, 'local'),
      session: makeArea(sessionStore, 'session'),
      onChanged: {
        addListener: (fn: StorageChangedListener) => storageListeners.add(fn),
        removeListener: (fn: StorageChangedListener) => storageListeners.delete(fn),
      },
    },
    ...(initial?.omitWindowsApi
      ? {}
      : {
          windows: {
            getCurrent: vi.fn(async () => ({ id: panelWindowId })),
          },
        }),
    tabs: {
      query: vi.fn(async () => {
        const tab = tabs.get(activeTabId);
        return tab ? [tab] : [];
      }),
      get: vi.fn(async (tabId: number) => tabs.get(tabId)),
      onActivated: {
        addListener: (fn: TabActivatedListener) => tabActivatedListeners.add(fn),
        removeListener: (fn: TabActivatedListener) => tabActivatedListeners.delete(fn),
      },
      onUpdated: {
        addListener: (fn: TabUpdatedListener) => tabUpdatedListeners.add(fn),
        removeListener: (fn: TabUpdatedListener) => tabUpdatedListeners.delete(fn),
      },
    },
    runtime: {
      sendMessage: sendMessageMock,
    },
  };

  return {
    localStore,
    sessionStore,
    tabs,
    activeTabId,
    sendMessageMock,
    setLocal(items: Record<string, unknown>) {
      const changes: StorageChangeMap = {};
      for (const [k, v] of Object.entries(items)) {
        const oldValue = k in localStore ? structuredClone(localStore[k]) : undefined;
        const newValue = structuredClone(v);
        localStore[k] = newValue;
        changes[k] = { oldValue, newValue };
      }
      act(() => {
        emitStorageChange('local', changes);
      });
    },
    setSession(session: SessionState) {
      const oldValue =
        STORAGE_KEYS.SESSION in sessionStore
          ? structuredClone(sessionStore[STORAGE_KEYS.SESSION])
          : undefined;
      const newValue = structuredClone(session);
      sessionStore[STORAGE_KEYS.SESSION] = newValue;
      act(() => {
        emitStorageChange('session', {
          [STORAGE_KEYS.SESSION]: { oldValue, newValue },
        });
      });
    },
    activateTab(tab: chrome.tabs.Tab) {
      if (tab.id !== undefined) {
        tabs.set(tab.id, tab);
        activeTabId = tab.id;
        act(() => {
          for (const listener of tabActivatedListeners) {
            listener({ tabId: tab.id!, windowId: tab.windowId });
          }
        });
      }
    },
    updateTabUrl(tabId: number, url: string) {
      const existing = tabs.get(tabId);
      if (!existing) return;
      const updated: chrome.tabs.Tab = { ...existing, url };
      tabs.set(tabId, updated);
      act(() => {
        for (const listener of tabUpdatedListeners) {
          listener(tabId, { url }, updated);
        }
      });
    },
  };
}

function makeStep(overrides: Partial<RecordedStep> = {}): RecordedStep {
  return {
    id: overrides.id ?? 'step-1',
    type: overrides.type ?? 'click',
    targetName: overrides.targetName ?? 'Submit',
    locator: overrides.locator ?? {
      testId: 'submit-btn',
      tagName: 'button',
      cssPath: 'div#root > form > button.btn-primary:nth-of-type(1)',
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
    steps: overrides.steps ?? [
      makeStep({
        id: 's1',
        type: 'fill',
        targetName: 'Email',
        value: 'founder@vibe.dev',
        locator: { name: 'email', tagName: 'input', cssPath: 'form > input:nth-of-type(1)' },
      }),
      makeStep({
        id: 's2',
        type: 'fill',
        targetName: 'Password',
        value: 'SuperSecretPass!42',
        isSensitive: true,
        locator: { name: 'password', tagName: 'input', cssPath: 'form > input:nth-of-type(2)' },
      }),
      makeStep({
        id: 's3',
        type: 'click',
        targetName: 'Sign In',
        locator: {
          testId: 'sign-in-btn',
          tagName: 'button',
          cssPath: 'div#app > form > button:nth-of-type(1)',
        },
      }),
    ],
    baselineErrors: overrides.baselineErrors ?? [],
    createdAt: overrides.createdAt ?? 1000,
    updatedAt: overrides.updatedAt ?? 1000,
    lastRun: overrides.lastRun,
  };
}

describe('Side Panel App', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders Main Screen scoped to active tab origin with empty state and switches instantly between VI / EN / 中文', async () => {
    const user = userEvent.setup();
    const otherOriginFlow = makeFlow({
      id: 'flow-other',
      origin: 'http://localhost:5173',
      startUrl: 'http://localhost:5173/',
      name: 'Other App Flow',
    });

    const env = createMockChromeEnv({
      flows: [otherOriginFlow],
      prefs: DEFAULT_PREFERENCES,
      session: DEFAULT_SESSION_STATE,
    });

    render(<App />);

    // Scoped to localhost:3000 -> shows empty state and hides localhost:5173 flow
    expect(await screen.findByText('localhost:3000')).toBeInTheDocument();
    expect(screen.getByText('Chưa có luồng kiểm tra nào')).toBeInTheDocument();
    expect(screen.queryByText('Other App Flow')).not.toBeInTheDocument();

    // Run Guard disabled when 0 flows; Record new flow enabled
    const runBtnVi = screen.getByRole('button', { name: /Run Guard/i });
    expect(runBtnVi).toBeDisabled();

    // Switch to English
    await user.click(screen.getByRole('button', { name: 'EN' }));
    expect(await screen.findByText('No flows recorded yet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Record new flow/i })).toBeInTheDocument();

    // Switch to Chinese
    await user.click(screen.getByRole('button', { name: '中文' }));
    expect(await screen.findByText('尚未录制任何流程')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /录制新流程/i })).toBeInTheDocument();

    // Clicking Record sends START_RECORD with active tab id
    await user.click(screen.getByRole('button', { name: /录制新流程/i }));
    expect(env.sendMessageMock).toHaveBeenCalledWith({
      type: 'START_RECORD',
      tabId: 101,
    });

    // Switching browser tab to localhost:5173 reveals the scoped flow immediately
    env.activateTab(
      makeTab({
        id: 202,
        index: 1,
        url: 'http://localhost:5173/home',
      }),
    );

    expect(await screen.findByText('localhost:5173')).toBeInTheDocument();
    expect(screen.getByText('Other App Flow')).toBeInTheDocument();
  });

  it('shows restricted-page notice when active tab is chrome://extensions', async () => {
    createMockChromeEnv({
      activeTab: makeTab({
        id: 105,
        url: 'chrome://extensions',
      }),
      prefs: { locale: 'en', theme: 'light' },
    });

    render(<App />);

    expect(await screen.findByText('Browser page not supported')).toBeInTheDocument();
    expect(
      screen.getByText(/Open your web app tab/i),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Record new flow/i })).not.toBeInTheDocument();
  });

  it('renders RecordingView with live human-readable steps, step undo ×, external-origin warning, and Save/Cancel', async () => {
    const user = userEvent.setup();
    const env = createMockChromeEnv({
      prefs: { locale: 'en', theme: 'dark' },
      session: {
        mode: 'recording',
        tabId: 101,
        run: null,
        draft: {
          origin: 'http://localhost:3000',
          startUrl: 'http://localhost:3000/login',
          name: 'Auth Flow',
          baselineErrors: [],
          externalOriginBlocked: 'https://accounts.google.com/o/oauth2/auth',
          steps: [
            makeStep({
              id: 'draft-1',
              type: 'fill',
              targetName: 'Password',
              value: 'HiddenPass99!',
              isSensitive: true,
            }),
            makeStep({
              id: 'draft-2',
              type: 'click',
              targetName: 'Continue with Google',
            }),
          ],
        },
      },
    });

    render(<App />);

    // Recording header & masked step descriptions
    expect(await screen.findByText('Recording flow')).toBeInTheDocument();
    expect(screen.getByText(/Type •••••••• into "Password"/)).toBeInTheDocument();
    expect(screen.queryByText(/HiddenPass99!/)).not.toBeInTheDocument();
    expect(screen.getByText(/Click "Continue with Google"/)).toBeInTheDocument();

    // External origin warning banner
    expect(screen.getByRole('alert')).toHaveTextContent(/Left domain localhost:3000/i);

    // Undo second step
    const removeButtons = screen.getAllByRole('button', { name: /Remove step/i });
    expect(removeButtons).toHaveLength(2);
    await user.click(removeButtons[1]);
    expect(env.sendMessageMock).toHaveBeenCalledWith({
      type: 'REMOVE_DRAFT_STEP',
      stepId: 'draft-2',
    });

    // Edit draft name and click Save
    const nameInput = screen.getByLabelText('Flow name');
    await user.clear(nameInput);
    await user.type(nameInput, 'Login Happy Path');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(env.sendMessageMock).toHaveBeenCalledWith({
      type: 'SAVE_RECORD',
      name: 'Login Happy Path',
    });

    // Click Cancel
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(env.sendMessageMock).toHaveBeenCalledWith({
      type: 'CANCEL_RECORD',
    });
  });

  it('auto-expands only the first failed flow in accordion mode after Run Guard, switches accordion on clicking another failed flow, and keeps technical details collapsed by default', async () => {
    const user = userEvent.setup();

    const failResult1: FlowRunResult = {
      status: 'fail',
      ranAt: 2000,
      durationMs: 1200,
      failedStepIndex: 2,
      failureCode: 'NETWORK_ERROR',
      actualUrl: 'http://localhost:3000/checkout',
      expectedPathname: '/orders/success',
      networkErrors: [
        {
          method: 'POST',
          url: 'http://localhost:3000/api/checkout',
          status: 500,
          responseSnippet: '{"error":"DB connection lost"}',
          timestamp: 1900,
        },
      ],
      consoleErrors: [
        {
          source: 'window.onerror',
          message: 'TypeError: Cannot read properties of null',
          stack: 'at Checkout.tsx:42:11',
          timestamp: 1950,
        },
      ],
    };

    const failResult2: FlowRunResult = {
      status: 'fail',
      ranAt: 3000,
      durationMs: 900,
      failedStepIndex: 0,
      failureCode: 'ELEMENT_NOT_FOUND',
      actualUrl: 'http://localhost:3000/settings',
      networkErrors: [],
      consoleErrors: [],
    };

    const flowPass = makeFlow({
      id: 'flow-pass',
      name: 'Landing Check',
      steps: [makeStep({ id: 'p1', type: 'click', targetName: 'Get Started' })],
    });
    const flowFail1 = makeFlow({
      id: 'flow-fail-1',
      name: 'Checkout Flow',
    });
    const flowFail2 = makeFlow({
      id: 'flow-fail-2',
      name: 'Settings Flow',
      steps: [makeStep({ id: 'f2-1', type: 'click', targetName: 'Save Profile' })],
    });

    const env = createMockChromeEnv({
      flows: [flowPass, flowFail1, flowFail2],
      prefs: { locale: 'en', theme: 'light' },
      session: {
        mode: 'running',
        tabId: 101,
        draft: null,
        run: {
          flowIds: ['flow-pass', 'flow-fail-1', 'flow-fail-2'],
          currentFlowIndex: 1,
          currentStepIndex: 2,
          results: {
            'flow-pass': {
              status: 'pass',
              ranAt: 1500,
              durationMs: 400,
              consoleErrors: [],
              networkErrors: [],
            },
          },
          expandedFailureFlowId: null,
        },
      },
    });

    render(<App />);

    // While running, Stop button is shown
    expect(await screen.findByRole('button', { name: /Stop/i })).toBeInTheDocument();

    // Persist final results & transition session running -> idle
    env.setLocal({
      [STORAGE_KEYS.FLOWS]: [
        {
          ...flowPass,
          lastRun: {
            status: 'pass',
            ranAt: 1500,
            durationMs: 400,
            consoleErrors: [],
            networkErrors: [],
          },
        },
        { ...flowFail1, lastRun: failResult1 },
        { ...flowFail2, lastRun: failResult2 },
      ],
    });
    env.setSession({
      mode: 'idle',
      tabId: null,
      draft: null,
      run: null,
    });

    // First failed flow auto-expands, second failed flow stays collapsed
    expect(await screen.findByText(/Checkout Flow · Failed at Step 3/)).toBeInTheDocument();
    expect(screen.getByText(/API POST \/api\/checkout returned error 500/)).toBeInTheDocument();
    expect(screen.queryByText(/Settings Flow · Failed at Step 1/)).not.toBeInTheDocument();

    // Raw CSS selector is NOT visible on surface; technical details <details> is collapsed by default
    const detailsEl = document.querySelector('details');
    expect(detailsEl).not.toBeNull();
    expect(detailsEl).not.toHaveAttribute('open');
    expect(screen.getByText(/View technical details \(2\)/)).toBeInTheDocument();

    // Expanding technical details reveals stack trace, response snippet, and locator
    await user.click(screen.getByText(/View technical details \(2\)/));
    expect(detailsEl).toHaveAttribute('open');
    expect(screen.getByText(/DB connection lost/)).toBeInTheDocument();
    expect(screen.getByText(/at Checkout\.tsx:42:11/)).toBeInTheDocument();

    // Clicking second failed flow switches accordion (only one failure card expanded at a time)
    await user.click(screen.getByRole('button', { name: /Settings Flow/i }));
    expect(await screen.findByText(/Settings Flow · Failed at Step 1/)).toBeInTheDocument();
    expect(screen.getByText(/Could not find "Save Profile" on the page/)).toBeInTheDocument();
    expect(screen.queryByText(/Checkout Flow · Failed at Step 3/)).not.toBeInTheDocument();
  });

  it('copies localized Fix Prompt (with [REDACTED] passwords) to clipboard on clicking Copy Fix Prompt and shows copied feedback', async () => {
    const user = userEvent.setup();
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: writeTextMock },
      configurable: true,
    });

    const failedFlow = makeFlow({
      id: 'flow-login-fail',
      name: 'Login Flow',
      lastRun: {
        status: 'fail',
        ranAt: 5000,
        durationMs: 1100,
        failedStepIndex: 2,
        failureCode: 'NETWORK_ERROR',
        actualUrl: 'http://localhost:3000/login',
        networkErrors: [
          {
            method: 'POST',
            url: 'http://localhost:3000/api/auth/login',
            status: 500,
            responseSnippet: 'Internal Server Error',
            timestamp: 4900,
          },
        ],
        consoleErrors: [],
      },
    });

    createMockChromeEnv({
      flows: [failedFlow],
      prefs: { locale: 'en', theme: 'light' },
      session: {
        mode: 'idle',
        tabId: null,
        draft: null,
        run: {
          flowIds: ['flow-login-fail'],
          currentFlowIndex: 0,
          currentStepIndex: 2,
          results: {},
          expandedFailureFlowId: 'flow-login-fail',
        },
      },
    });

    render(<App />);

    const copyBtn = await screen.findByRole('button', { name: /Copy Fix Prompt/i });
    await user.click(copyBtn);

    expect(writeTextMock).toHaveBeenCalledTimes(1);
    const copiedText = writeTextMock.mock.calls[0][0] as string;
    expect(copiedText).toContain('Login Flow');
    expect(copiedText).toContain('[REDACTED]');
    expect(copiedText).not.toContain('SuperSecretPass!42');
    expect(copiedText).toContain('POST http://localhost:3000/api/auth/login');
    expect(copiedText).toContain('500');

    expect(await screen.findByText(/✓ Copied!/)).toBeInTheDocument();
  });

  it('supports renaming a flow, deleting a flow, and deleting an individual step', async () => {
    const user = userEvent.setup();
    const flowA = makeFlow({
      id: 'flow-a',
      name: 'Signup Flow',
      steps: [
        makeStep({ id: 'sa-1', type: 'fill', targetName: 'Email', value: 'test@demo.dev' }),
        makeStep({ id: 'sa-2', type: 'click', targetName: 'Create Account' }),
      ],
    });
    const flowB = makeFlow({
      id: 'flow-b',
      name: 'Delete Me Flow',
      steps: [makeStep({ id: 'sb-1', type: 'click', targetName: 'Open Modal' })],
    });

    const env = createMockChromeEnv({
      flows: [flowA, flowB],
      prefs: { locale: 'en', theme: 'light' },
      session: DEFAULT_SESSION_STATE,
    });

    render(<App />);

    expect(await screen.findByText('Signup Flow')).toBeInTheDocument();
    expect(screen.getByText('Delete Me Flow')).toBeInTheDocument();

    // 1. Delete an individual step from flowA
    const flowACard = screen.getByTestId('flow-card-flow-a');
    await user.click(within(flowACard).getByRole('button', { name: /More actions/i }));
    await user.click(within(flowACard).getByRole('button', { name: 'Show steps' }));
    expect(within(flowACard).getByText(/Click "Create Account"/)).toBeInTheDocument();

    const stepDeleteBtns = within(flowACard).getAllByRole('button', { name: /Remove step/i });
    expect(stepDeleteBtns).toHaveLength(2);
    await user.click(stepDeleteBtns[1]);

    await waitFor(() => {
      expect(within(flowACard).queryByText(/Click "Create Account"/)).not.toBeInTheDocument();
    });
    expect(within(flowACard).getByText('1 step')).toBeInTheDocument();

    // 2. Rename flowA inline
    await user.click(within(flowACard).getByRole('button', { name: /More actions/i }));
    await user.click(within(flowACard).getByRole('button', { name: 'Rename' }));
    const renameInput = within(flowACard).getByRole('textbox');
    await user.clear(renameInput);
    await user.type(renameInput, 'Onboarding Flow{Enter}');

    expect(await within(flowACard).findByText('Onboarding Flow')).toBeInTheDocument();

    // 3. Delete flowB
    const flowBCard = screen.getByTestId('flow-card-flow-b');
    await user.click(within(flowBCard).getByRole('button', { name: /More actions/i }));
    await user.click(within(flowBCard).getByRole('button', { name: 'Delete flow' }));

    await waitFor(() => {
      expect(screen.queryByText('Delete Me Flow')).not.toBeInTheDocument();
    });

    // Verify storage reflects all 3 edits
    const storedFlows = env.localStore[STORAGE_KEYS.FLOWS] as Flow[];
    expect(storedFlows).toHaveLength(1);
    expect(storedFlows[0].name).toBe('Onboarding Flow');
    expect(storedFlows[0].steps.map((s) => s.id)).toEqual(['sa-1']);
  });

  it('sends RUN_FLOW, RUN_ALL_FLOWS, and ABORT_RUN, clears stale dots during runs, handles restricted URLs on update, and toggles theme', async () => {
    const user = userEvent.setup();
    const flow1 = makeFlow({
      id: 'f1',
      name: 'Flow One',
      lastRun: {
        status: 'pass',
        ranAt: 1000,
        durationMs: 200,
        consoleErrors: [],
        networkErrors: [],
      },
    });
    const flow2 = makeFlow({
      id: 'f2',
      name: 'Flow Two',
      lastRun: {
        status: 'fail',
        ranAt: 1000,
        durationMs: 300,
        failedStepIndex: 0,
        failureCode: 'ELEMENT_NOT_FOUND',
        consoleErrors: [],
        networkErrors: [],
      },
    });

    const env = createMockChromeEnv({
      flows: [flow1, flow2],
      prefs: { locale: 'en', theme: 'system' },
      session: DEFAULT_SESSION_STATE,
    });

    render(<App />);

    // Theme starts resolved to light (matchMedia matches: false) and toggles to dark -> light -> system
    expect(await screen.findByText('Flow One')).toBeInTheDocument();
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    const themeBtn = screen.getByRole('button', { name: /Toggle light\/dark theme/i });
    await user.click(themeBtn);
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect((env.localStore[STORAGE_KEYS.PREFERENCES] as UserPreferences).theme).toBe('dark');

    await user.click(themeBtn);
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect((env.localStore[STORAGE_KEYS.PREFERENCES] as UserPreferences).theme).toBe('light');

    // Single-flow ▶ button sends RUN_FLOW
    const card1 = screen.getByTestId('flow-card-f1');
    await user.click(within(card1).getByRole('button', { name: 'Run this flow' }));
    expect(env.sendMessageMock).toHaveBeenCalledWith({
      type: 'RUN_FLOW',
      tabId: 101,
      flowId: 'f1',
    });

    // Run Guard (2 flows) sends RUN_ALL_FLOWS
    await user.click(screen.getByRole('button', { name: /Run Guard \(2 flows\)/i }));
    expect(env.sendMessageMock).toHaveBeenCalledWith({
      type: 'RUN_ALL_FLOWS',
      tabId: 101,
      flowIds: ['f1', 'f2'],
    });

    // While running, stale dots on queued flows are cleared (f1 running, f2 pending)
    env.setSession({
      mode: 'running',
      tabId: 101,
      draft: null,
      run: {
        flowIds: ['f1', 'f2'],
        currentFlowIndex: 0,
        currentStepIndex: 0,
        results: {},
        expandedFailureFlowId: null,
      },
    });

    expect(within(card1).getByTitle('Running...')).toHaveAttribute('data-status', 'running');
    const card2 = screen.getByTestId('flow-card-f2');
    expect(within(card2).getByTitle('Not run')).toHaveAttribute('data-status', 'pending');

    // Clicking Stop sends ABORT_RUN
    await user.click(screen.getByRole('button', { name: /Stop/i }));
    expect(env.sendMessageMock).toHaveBeenCalledWith({ type: 'ABORT_RUN' });

    // Navigating active tab to Chrome Web Store or edge:// triggers restricted notice
    env.setSession(DEFAULT_SESSION_STATE);
    env.updateTabUrl(101, 'https://chromewebstore.google.com/detail/vibeguard/abc');
    expect(await screen.findByText('Browser page not supported')).toBeInTheDocument();

    env.updateTabUrl(101, 'edge://settings');
    expect(screen.getByText('Browser page not supported')).toBeInTheDocument();

    env.updateTabUrl(101, 'about:blank');
    expect(screen.getByText('Browser page not supported')).toBeInTheDocument();
  });

  it('ignores chrome.tabs.onActivated and onUpdated events from other Chrome windows', async () => {
    const flowWin1 = makeFlow({
      id: 'flow-win1',
      origin: 'http://localhost:3000',
      name: 'Window 1 Flow',
    });
    const flowWin2 = makeFlow({
      id: 'flow-win2',
      origin: 'http://localhost:4000',
      startUrl: 'http://localhost:4000/',
      name: 'Window 2 Flow',
    });

    const env = createMockChromeEnv({
      activeTab: makeTab({ id: 101, windowId: 1, url: 'http://localhost:3000/app' }),
      currentWindowId: 1,
      flows: [flowWin1, flowWin2],
      prefs: { locale: 'en', theme: 'light' },
      session: DEFAULT_SESSION_STATE,
    });

    render(<App />);

    expect(await screen.findByText('localhost:3000')).toBeInTheDocument();
    expect(screen.getByText('Window 1 Flow')).toBeInTheDocument();

    // Activating a tab in windowId 2 must NOT hijack this Side Panel's origin or flows
    env.activateTab(
      makeTab({
        id: 202,
        windowId: 2,
        url: 'http://localhost:4000/other',
      }),
    );

    expect(screen.getByText('localhost:3000')).toBeInTheDocument();
    expect(screen.getByText('Window 1 Flow')).toBeInTheDocument();
    expect(screen.queryByText('Window 2 Flow')).not.toBeInTheDocument();

    // Updating a tab in windowId 2 must also be ignored
    env.updateTabUrl(202, 'chrome://extensions');
    expect(screen.getByText('localhost:3000')).toBeInTheDocument();
    expect(screen.queryByText('Browser page not supported')).not.toBeInTheDocument();

    // Switching tabs in the SAME window (windowId 1) still updates origin immediately
    env.activateTab(
      makeTab({
        id: 102,
        windowId: 1,
        url: 'http://localhost:4000/same-window',
      }),
    );

    expect(await screen.findByText('localhost:4000')).toBeInTheDocument();
    expect(screen.getByText('Window 2 Flow')).toBeInTheDocument();
  });

  it('prevents stale session draft.name echoes from clobbering rapid typing in RecordingView and debounces/flushes RENAME_DRAFT', async () => {
    const user = userEvent.setup();
    const initialSession: SessionState = {
      mode: 'recording',
      tabId: 101,
      run: null,
      draft: {
        origin: 'http://localhost:3000',
        startUrl: 'http://localhost:3000/checkout',
        name: 'Flow 1',
        baselineErrors: [],
        steps: [makeStep({ id: 'd1', type: 'click', targetName: 'Pay' })],
      },
    };

    const env = createMockChromeEnv({
      prefs: { locale: 'en', theme: 'light' },
      session: initialSession,
    });

    render(<App />);

    const nameInput = await screen.findByLabelText('Flow name');
    await user.clear(nameInput);
    await user.type(nameInput, 'Checkout');

    // Simulate stale async session storage echoes arriving mid-typing while input stays focused
    env.setSession({
      ...initialSession,
      draft: { ...initialSession.draft!, name: 'Che' },
    });

    await user.type(nameInput, ' Happy Path');

    env.setSession({
      ...initialSession,
      draft: { ...initialSession.draft!, name: 'Check' },
    });

    // Input value must remain intact with zero characters overwritten
    expect(nameInput).toHaveValue('Checkout Happy Path');

    // Blur flushes RENAME_DRAFT with the latest complete value
    await user.tab();
    const renameCalls = env.sendMessageMock.mock.calls.filter(
      (call) => (call[0] as { type?: string })?.type === 'RENAME_DRAFT',
    );
    expect(renameCalls.length).toBeGreaterThanOrEqual(1);
    expect(renameCalls.length).toBeLessThan(5);
    expect(renameCalls[renameCalls.length - 1][0]).toEqual({
      type: 'RENAME_DRAFT',
      name: 'Checkout Happy Path',
    });

    // Clicking Save sends exact full name
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(env.sendMessageMock).toHaveBeenCalledWith({
      type: 'SAVE_RECORD',
      name: 'Checkout Happy Path',
    });
  });
});
