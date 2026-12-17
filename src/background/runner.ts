import type {
  ActiveRunState,
  BackgroundToContentMessage,
  CapturedConsoleError,
  CapturedNetworkError,
  ContentToBackgroundMessage,
  ErrorBaselineEntry,
  FailureCode,
  Flow,
  FlowRunResult,
  Locale,
  RecordedStep,
  SessionMode,
  SessionState,
  StepExecutionResult,
  ThemeMode,
} from '../shared/types';
import {
  getFlows,
  getPreferences,
  getSessionState,
  resetSessionState,
  saveFlow,
  setSessionState,
  updateFlow,
} from '../shared/storage';
import {
  evaluateInitialLoadErrors,
  evaluateStepErrors,
  isReactDevWarning,
  makeConsoleSignature,
  makeNetworkSignature,
  pathnamesMatch,
  shouldIgnoreNetworkUrl,
} from '../shared/errors';

export const PAGE_HOOK_SCRIPT_ID = 'vg-page-hook';
export const CONTENT_SCRIPT_ID = 'vg-content';

export interface DynamicScriptSpec {
  id: string;
  matches: string[];
  js: string[];
  runAt: 'document_start' | 'document_idle' | 'document_end';
  world: 'MAIN' | 'ISOLATED';
  persistAcrossSessions?: boolean;
}

export interface TabInfo {
  id?: number;
  url?: string;
  status?: string;
}

export interface ChromeAdapter {
  getTab(tabId: number): Promise<TabInfo | null>;
  navigateTab(tabId: number, url: string): Promise<void>;
  reloadTab(tabId: number): Promise<void>;
  sendTabMessage<T = unknown>(tabId: number, msg: BackgroundToContentMessage): Promise<T>;
  registerContentScripts(scripts: DynamicScriptSpec[]): Promise<void>;
  unregisterContentScripts(ids: string[]): Promise<void>;
  executeScript(tabId: number, files: string[], world: 'MAIN' | 'ISOLATED'): Promise<void>;
  now?: () => number;
  generateId?: () => string;
  sleep?: (ms: number) => Promise<void>;
}

export interface BackgroundRunnerOptions {
  pingTimeoutMs?: number;
  pingIntervalMs?: number;
  navigationTimeoutMs?: number;
  settleMinMs?: number;
  settleMaxMs?: number;
  stepTimeoutMs?: number;
}

interface ResolvedRunnerOptions {
  pingTimeoutMs: number;
  pingIntervalMs: number;
  navigationTimeoutMs: number;
  settleMinMs: number;
  settleMaxMs: number;
  stepTimeoutMs: number;
}

interface TabCompleteResult {
  completed: boolean;
  timedOut: boolean;
  aborted: boolean;
  url?: string;
}

interface TabCompleteWaiter {
  tabId: number;
  resolve: (result: TabCompleteResult) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface StepNavigationTracker {
  started: boolean;
  completed: boolean;
  url?: string;
}

interface StopRecordingResponse {
  ok?: boolean;
  flushedStep?: RecordedStep | null;
}

interface PingOrSettleResponse {
  ok?: boolean;
  url?: string;
}

const DEFAULT_OPTIONS: ResolvedRunnerOptions = {
  pingTimeoutMs: 5000,
  pingIntervalMs: 120,
  navigationTimeoutMs: 15000,
  settleMinMs: 600,
  settleMaxMs: 3000,
  stepTimeoutMs: 5000,
};

const IGNORED_WEBREQUEST_ERRORS = new Set([
  'net::ERR_ABORTED',
  'net::ERR_BLOCKED_BY_CLIENT',
]);

export function isBrowserErrorPageUrl(url?: string): boolean {
  if (!url) {
    return false;
  }
  const lower = url.trim().toLowerCase();
  return (
    lower.startsWith('chrome-error://') ||
    lower.startsWith('about:neterror') ||
    lower.startsWith('edge-error://')
  );
}

export function isRestrictedUrl(url?: string): boolean {
  if (!url) {
    return true;
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return true;
    }
    if (
      parsed.hostname === 'chromewebstore.google.com' ||
      (parsed.hostname === 'chrome.google.com' && parsed.pathname.startsWith('/webstore'))
    ) {
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

export function parseHttpOrigin(url?: string): string | null {
  if (!url) {
    return null;
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

function extractObservedOrigin(url?: string): string | null {
  if (!url) {
    return null;
  }
  try {
    const parsed = new URL(url);
    if (parsed.origin && parsed.origin !== 'null') {
      return parsed.origin;
    }
    return parsed.protocol.replace(/:$/, '') || null;
  } catch {
    return null;
  }
}

function extractUrlPathname(url?: string): string | null {
  if (!url) {
    return null;
  }
  try {
    return new URL(url).pathname;
  } catch {
    return null;
  }
}

function isSameDocumentDifferentHash(currentUrl?: string, targetUrl?: string): boolean {
  if (!currentUrl || !targetUrl || currentUrl === targetUrl) {
    return false;
  }
  try {
    const a = new URL(currentUrl);
    const b = new URL(targetUrl);
    return (
      a.origin === b.origin &&
      a.pathname === b.pathname &&
      a.search === b.search &&
      a.hash !== b.hash
    );
  } catch {
    return false;
  }
}

function isApiResourceType(resourceType?: string): boolean {
  return !resourceType || resourceType === 'xmlhttprequest' || resourceType === 'fetch';
}

function isRelevantNetworkForOrigin(
  url: string,
  resourceType: string | undefined,
  flowOrigin: string | null,
): boolean {
  if (shouldIgnoreNetworkUrl(url)) {
    return false;
  }
  const normalizedUrl = normalizeErrorUrl(url, flowOrigin);
  if (!flowOrigin) {
    return isApiResourceType(resourceType);
  }
  const requestOrigin = parseHttpOrigin(normalizedUrl);
  if (requestOrigin === flowOrigin) {
    return true;
  }
  return isApiResourceType(resourceType);
}

function normalizeErrorUrl(url: string, baseOrigin?: string | null): string {
  const trimmed = url.trim();
  if (!trimmed) {
    return '';
  }
  try {
    return new URL(trimmed, baseOrigin || undefined).href;
  } catch {
    return trimmed;
  }
}

function isRecordedStep(value: unknown): value is RecordedStep {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const candidate = value as Partial<RecordedStep>;
  return (
    typeof candidate.id === 'string' &&
    typeof candidate.type === 'string' &&
    typeof candidate.targetName === 'string' &&
    typeof candidate.locator === 'object' &&
    candidate.locator !== null
  );
}

function addBaselineEntryUnique(
  list: ErrorBaselineEntry[],
  entry: ErrorBaselineEntry,
): ErrorBaselineEntry[] {
  if (list.some((item) => item.kind === entry.kind && item.signature === entry.signature)) {
    return list;
  }
  return [...list, entry];
}

function defaultGenerateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `vg-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export class BackgroundRunner {
  private readonly adapter: ChromeAdapter;
  private readonly options: ResolvedRunnerOptions;

  private activeTabId: number | null = null;
  private activeMode: SessionMode = 'idle';
  private registeredOrigin: string | null = null;
  private currentFlowOrigin: string | null = null;
  private lastRecordingPathname: string | null = null;

  private stepNetworkErrors: CapturedNetworkError[] = [];
  private stepConsoleErrors: CapturedConsoleError[] = [];
  private pendingRecordingBaseline: ErrorBaselineEntry[] = [];

  private sessionMutationQueue: Promise<void> = Promise.resolve();
  private hydrationPromise: Promise<void> | null = null;
  private hydrated = false;
  private stateEpoch = 0;
  private scriptLifecycleEpoch = 0;

  private runGeneration = 0;
  private runAbortPromise: Promise<void> | null = null;
  private triggerRunAbort: (() => void) | null = null;

  private tabCompleteWaiters: Set<TabCompleteWaiter> = new Set();
  private stepNavigationTracker: StepNavigationTracker | null = null;

  constructor(adapter: ChromeAdapter, options: BackgroundRunnerOptions = {}) {
    this.adapter = adapter;
    this.options = {
      ...DEFAULT_OPTIONS,
      ...options,
    };
  }

  private now(): number {
    return this.adapter.now ? this.adapter.now() : Date.now();
  }

  private generateId(): string {
    return this.adapter.generateId ? this.adapter.generateId() : defaultGenerateId();
  }

  private sleep(ms: number): Promise<void> {
    if (this.adapter.sleep) {
      return this.adapter.sleep(ms);
    }
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private enqueueSessionWork<T>(work: () => Promise<T>): Promise<T> {
    const result = this.sessionMutationQueue.then(work, work);
    this.sessionMutationQueue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private async flushSessionQueue(): Promise<void> {
    await this.sessionMutationQueue;
  }

  private isRunActive(runToken: number): boolean {
    return this.runGeneration === runToken;
  }

  private clearErrorBuffers(): void {
    this.stepNetworkErrors = [];
    this.stepConsoleErrors = [];
  }

  private resetRuntimeState(): void {
    this.activeTabId = null;
    this.activeMode = 'idle';
    this.currentFlowOrigin = null;
    this.lastRecordingPathname = null;
    this.stepNavigationTracker = null;
    this.pendingRecordingBaseline = [];
    this.clearErrorBuffers();
    this.cancelAllTabWaiters();
  }

  private cancelActiveRunSignal(): void {
    this.runGeneration += 1;
    this.scriptLifecycleEpoch += 1;
    if (this.triggerRunAbort) {
      const trigger = this.triggerRunAbort;
      this.triggerRunAbort = null;
      this.runAbortPromise = null;
      trigger();
    }
    this.cancelAllTabWaiters();
  }

  private cancelAllTabWaiters(): void {
    for (const waiter of this.tabCompleteWaiters) {
      clearTimeout(waiter.timer);
      waiter.resolve({ completed: false, timedOut: false, aborted: true });
    }
    this.tabCompleteWaiters.clear();
  }

  private raceWithAbort<T>(
    promise: Promise<T>,
    runToken: number,
  ): Promise<
    | { aborted: true }
    | { aborted: false; ok: true; value: T }
    | { aborted: false; ok: false; error: unknown }
  > {
    if (!this.isRunActive(runToken) || !this.runAbortPromise) {
      promise.catch(() => {});
      return Promise.resolve({ aborted: true });
    }

    const wrapped = promise.then(
      (value) => ({ aborted: false as const, ok: true as const, value }),
      (error: unknown) => ({ aborted: false as const, ok: false as const, error }),
    );
    const aborted = this.runAbortPromise.then(() => ({ aborted: true as const }));
    return Promise.race([wrapped, aborted]);
  }

  private waitForTabComplete(tabId: number, runToken: number): Promise<TabCompleteResult> {
    if (!this.isRunActive(runToken)) {
      return Promise.resolve({ completed: false, timedOut: false, aborted: true });
    }

    return new Promise<TabCompleteResult>((resolve) => {
      const waiter: TabCompleteWaiter = {
        tabId,
        resolve: (result) => {
          this.tabCompleteWaiters.delete(waiter);
          resolve(result);
        },
        timer: setTimeout(() => {
          this.tabCompleteWaiters.delete(waiter);
          resolve({ completed: false, timedOut: true, aborted: false });
        }, this.options.navigationTimeoutMs),
      };
      this.tabCompleteWaiters.add(waiter);
    });
  }

  private async registerScriptsForOrigin(
    origin: string,
    tabId: number,
    injectImmediately: boolean,
    runToken?: number,
  ): Promise<boolean> {
    await this.unregisterDynamicScripts();
    if (runToken !== undefined && !this.isRunActive(runToken)) {
      return false;
    }

    const myEpoch = ++this.scriptLifecycleEpoch;
    const matchPattern = `${origin}/*`;
    const scripts: DynamicScriptSpec[] = [
      {
        id: PAGE_HOOK_SCRIPT_ID,
        matches: [matchPattern],
        js: ['page-hook.js'],
        runAt: 'document_start',
        world: 'MAIN',
        persistAcrossSessions: false,
      },
      {
        id: CONTENT_SCRIPT_ID,
        matches: [matchPattern],
        js: ['content.js'],
        runAt: 'document_idle',
        world: 'ISOLATED',
        persistAcrossSessions: false,
      },
    ];

    await this.adapter.registerContentScripts(scripts);

    // If abortRun / handleTabRemoved / unregister happened while registration was in-flight,
    // immediately unregister so scripts never leak in idle state.
    if (
      this.scriptLifecycleEpoch !== myEpoch ||
      (runToken !== undefined && !this.isRunActive(runToken))
    ) {
      await this.unregisterDynamicScripts();
      return false;
    }

    this.registeredOrigin = origin;

    if (injectImmediately) {
      try {
        await this.adapter.executeScript(tabId, ['page-hook.js'], 'MAIN');
        await this.adapter.executeScript(tabId, ['content.js'], 'ISOLATED');
      } catch (err) {
        await this.unregisterDynamicScripts();
        throw err;
      }

      if (
        this.scriptLifecycleEpoch !== myEpoch ||
        (runToken !== undefined && !this.isRunActive(runToken))
      ) {
        await this.unregisterDynamicScripts();
        return false;
      }
    }

    return true;
  }

  private async unregisterDynamicScripts(): Promise<void> {
    this.scriptLifecycleEpoch += 1;
    this.registeredOrigin = null;
    try {
      await this.adapter.unregisterContentScripts([PAGE_HOOK_SCRIPT_ID, CONTENT_SCRIPT_ID]);
    } catch {
      // Ignore if scripts were already unregistered or not registered yet.
    }
  }

  private async safeSendTabMessage<T = unknown>(
    tabId: number,
    msg: BackgroundToContentMessage,
  ): Promise<T | null> {
    try {
      return await this.adapter.sendTabMessage<T>(tabId, msg);
    } catch {
      return null;
    }
  }

  private async waitForContentReady(tabId: number, runToken: number): Promise<boolean> {
    const maxAttempts = Math.max(
      2,
      Math.ceil(this.options.pingTimeoutMs / Math.max(1, this.options.pingIntervalMs)),
    );
    const fallbackAttempt = Math.max(1, Math.floor(maxAttempts / 2));
    let triedFallbackInject = false;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      if (!this.isRunActive(runToken)) {
        return false;
      }

      const pingOutcome = await this.raceWithAbort(
        this.adapter.sendTabMessage<PingOrSettleResponse>(tabId, { type: 'PING' }),
        runToken,
      );

      if (pingOutcome.aborted) {
        return false;
      }
      if (pingOutcome.ok && pingOutcome.value) {
        return true;
      }

      if (!triedFallbackInject && attempt + 1 >= fallbackAttempt) {
        triedFallbackInject = true;
        const tab = await this.adapter.getTab(tabId).catch(() => null);
        if (
          this.isRunActive(runToken) &&
          tab?.url &&
          this.currentFlowOrigin &&
          parseHttpOrigin(tab.url) === this.currentFlowOrigin
        ) {
          try {
            await this.adapter.executeScript(tabId, ['page-hook.js'], 'MAIN');
            await this.adapter.executeScript(tabId, ['content.js'], 'ISOLATED');
          } catch {
            // Continue retrying ping until timeout.
          }
        }
      }

      const sleepOutcome = await this.raceWithAbort(
        this.sleep(this.options.pingIntervalMs),
        runToken,
      );
      if (sleepOutcome.aborted) {
        return false;
      }
    }

    return false;
  }

  private async resolveLiveTabUrlAfterSettleFailure(
    tabId: number,
    fallbackUrl: string,
    flowOrigin: string,
    runToken: number,
  ): Promise<string | null> {
    let liveTab = await this.adapter.getTab(tabId);
    if (!this.isRunActive(runToken)) {
      return null;
    }
    const immediateUrl = liveTab?.url ?? fallbackUrl;
    if (isBrowserErrorPageUrl(immediateUrl) || parseHttpOrigin(immediateUrl) !== flowOrigin) {
      return immediateUrl;
    }
    if (liveTab?.status === 'loading') {
      const waited = await this.waitForTabComplete(tabId, runToken);
      if (waited.aborted || !this.isRunActive(runToken)) {
        return null;
      }
      liveTab = await this.adapter.getTab(tabId);
      if (!this.isRunActive(runToken)) {
        return null;
      }
      return waited.url ?? liveTab?.url ?? immediateUrl;
    }
    return immediateUrl;
  }

  private recordRunNetworkError(incoming: CapturedNetworkError): void {
    if (
      incoming.errorText &&
      IGNORED_WEBREQUEST_ERRORS.has(incoming.errorText)
    ) {
      return;
    }
    if (!isRelevantNetworkForOrigin(incoming.url, incoming.resourceType, this.currentFlowOrigin)) {
      return;
    }

    const method = (incoming.method || 'GET').trim().toUpperCase();
    const resolvedUrl = normalizeErrorUrl(incoming.url, this.currentFlowOrigin);

    for (let i = this.stepNetworkErrors.length - 1; i >= 0; i -= 1) {
      const existing = this.stepNetworkErrors[i];
      const existingUrl = normalizeErrorUrl(existing.url, this.currentFlowOrigin);
      if (
        existing.method.toUpperCase() === method &&
        existingUrl === resolvedUrl &&
        existing.status === incoming.status
      ) {
        const canMerge =
          !existing.responseSnippet ||
          !incoming.responseSnippet ||
          (incoming.status === 0 && Math.abs(existing.timestamp - incoming.timestamp) <= 1000);

        if (canMerge) {
          this.stepNetworkErrors[i] = {
            ...existing,
            method,
            url: resolvedUrl || existing.url,
            resourceType: existing.resourceType ?? incoming.resourceType,
            responseSnippet: existing.responseSnippet || incoming.responseSnippet,
            errorText: existing.errorText || incoming.errorText,
          };
          return;
        }
      }
    }

    this.stepNetworkErrors.push({
      ...incoming,
      method,
      url: resolvedUrl || incoming.url,
    });
  }

  private recordRunConsoleError(incoming: CapturedConsoleError): void {
    this.stepConsoleErrors.push({ ...incoming });
  }

  private captureRecordingBaselineEntry(entry: ErrorBaselineEntry): void {
    this.pendingRecordingBaseline = addBaselineEntryUnique(this.pendingRecordingBaseline, entry);

    void this.enqueueSessionWork(async () => {
      const session = await getSessionState();
      if (
        session.mode !== 'recording' ||
        !session.draft ||
        session.draft.externalOriginBlocked
      ) {
        return;
      }

      const nextBaseline = addBaselineEntryUnique(session.draft.baselineErrors, entry);
      if (nextBaseline === session.draft.baselineErrors) {
        return;
      }

      await setSessionState({
        ...session,
        draft: {
          ...session.draft,
          baselineErrors: nextBaseline,
        },
      });
    });
  }

  ensureHydrated(): Promise<void> {
    if (this.hydrated) {
      return Promise.resolve();
    }
    if (!this.hydrationPromise) {
      this.hydrationPromise = this.performHydration();
    }
    return this.hydrationPromise;
  }

  private async performHydration(): Promise<void> {
    const startEpoch = this.stateEpoch;
    try {
      const session = await getSessionState();
      if (this.stateEpoch !== startEpoch) {
        return;
      }

      if (session.mode === 'running') {
        // Cold-start found an orphaned 'running' session with no live runFlows() loop.
        await this.unregisterDynamicScripts();
        if (this.stateEpoch !== startEpoch) {
          return;
        }
        await resetSessionState();
        if (this.stateEpoch !== startEpoch) {
          return;
        }
        this.resetRuntimeState();
        return;
      }

      if (session.mode === 'recording' && session.draft) {
        this.activeTabId = session.tabId;
        this.activeMode = 'recording';
        this.currentFlowOrigin = session.draft.origin;
        this.registeredOrigin = session.draft.origin;
        this.pendingRecordingBaseline = [...session.draft.baselineErrors];
        const lastStepPathname = [...session.draft.steps]
          .reverse()
          .find((s) => Boolean(s.expectedPathnameAfter))?.expectedPathnameAfter;
        this.lastRecordingPathname =
          lastStepPathname ?? extractUrlPathname(session.draft.startUrl);
        return;
      }

      this.activeTabId = null;
      this.activeMode = 'idle';
      this.currentFlowOrigin = null;
    } finally {
      this.hydrated = true;
    }
  }

  async hydrateFromSession(): Promise<void> {
    await this.ensureHydrated();
  }

  async startRecording(tabId: number): Promise<SessionState> {
    await this.ensureHydrated();

    const tab = await this.adapter.getTab(tabId);
    if (!tab?.url || isRestrictedUrl(tab.url)) {
      throw new Error('Cannot record on a restricted or unavailable browser page.');
    }

    const origin = parseHttpOrigin(tab.url);
    if (!origin) {
      throw new Error('Cannot record on a page without a valid HTTP(S) origin.');
    }

    const currentSession = await getSessionState();
    if (currentSession.mode === 'running') {
      await this.abortRun();
    } else if (currentSession.mode === 'recording') {
      await this.cancelRecording();
    }

    const startEpoch = ++this.stateEpoch;
    this.clearErrorBuffers();
    this.pendingRecordingBaseline = [];
    this.activeTabId = tabId;
    this.activeMode = 'recording';
    this.currentFlowOrigin = origin;
    this.lastRecordingPathname = extractUrlPathname(tab.url);

    try {
      const registered = await this.registerScriptsForOrigin(origin, tabId, true);
      if (!registered || this.stateEpoch !== startEpoch) {
        await this.unregisterDynamicScripts();
        return await getSessionState();
      }

      const existingFlows = await getFlows(origin);
      const prefs = await getPreferences();

      if (this.stateEpoch !== startEpoch) {
        await this.unregisterDynamicScripts();
        return await getSessionState();
      }

      const nextState: SessionState = {
        mode: 'recording',
        tabId,
        draft: {
          origin,
          startUrl: tab.url,
          name: `Flow ${existingFlows.length + 1}`,
          steps: [],
          baselineErrors: [],
        },
        run: null,
      };

      await setSessionState(nextState);

      const startMsg: BackgroundToContentMessage = {
        type: 'START_RECORDING',
        origin,
        stepCount: 0,
        locale: prefs.locale,
        theme: prefs.theme,
      };

      const sent = await this.safeSendTabMessage(tabId, startMsg);
      if (sent === null && this.stateEpoch === startEpoch) {
        await this.sleep(this.options.pingIntervalMs);
        if (this.stateEpoch === startEpoch) {
          await this.safeSendTabMessage(tabId, startMsg);
        }
      }

      return nextState;
    } catch (err) {
      await this.unregisterDynamicScripts();
      await resetSessionState();
      this.resetRuntimeState();
      throw err;
    }
  }

  async handleContentMessage(tabId: number, msg: ContentToBackgroundMessage): Promise<void> {
    await this.ensureHydrated();

    if (msg.type === 'RECORD_SAVE') {
      const session = await getSessionState();
      if (session.mode === 'recording' && session.tabId === tabId) {
        await this.saveRecording(msg.name);
      }
      return;
    }

    if (msg.type === 'RECORD_CANCEL') {
      const session = await getSessionState();
      if (session.mode === 'recording' && session.tabId === tabId) {
        await this.cancelRecording();
      }
      return;
    }

    if (msg.type === 'CONTENT_READY') {
      const session = await getSessionState();
      if (
        session.mode === 'recording' &&
        session.tabId === tabId &&
        session.draft &&
        !session.draft.externalOriginBlocked &&
        parseHttpOrigin(msg.url) === session.draft.origin
      ) {
        const prefs = await getPreferences();
        await this.safeSendTabMessage(tabId, {
          type: 'START_RECORDING',
          origin: session.draft.origin,
          stepCount: session.draft.steps.length,
          locale: prefs.locale,
          theme: prefs.theme,
        });
      }
      return;
    }

    if (msg.type === 'PAGE_HOOK_EVENT') {
      if (msg.event.type === 'inflight_count') {
        return;
      }

      if (this.activeMode === 'running' && this.activeTabId === tabId) {
        if (msg.event.type === 'network_error') {
          this.recordRunNetworkError(msg.event.error);
        } else if (msg.event.type === 'console_error') {
          this.recordRunConsoleError(msg.event.error);
        }
        return;
      }

      await this.enqueueSessionWork(async () => {
        const session = await getSessionState();
        if (session.tabId !== tabId) {
          return;
        }

        if (session.mode === 'running') {
          if (msg.event.type === 'network_error') {
            this.recordRunNetworkError(msg.event.error);
          } else if (msg.event.type === 'console_error') {
            this.recordRunConsoleError(msg.event.error);
          }
          return;
        }

        if (
          session.mode !== 'recording' ||
          !session.draft ||
          session.draft.externalOriginBlocked
        ) {
          return;
        }

        let entry: ErrorBaselineEntry | null = null;
        if (msg.event.type === 'network_error') {
          const err = msg.event.error;
          if (
            err.status >= 400 &&
            err.status < 500 &&
            isRelevantNetworkForOrigin(err.url, err.resourceType, session.draft.origin)
          ) {
            entry = { kind: 'network', signature: makeNetworkSignature(err) };
          }
        } else if (msg.event.type === 'console_error') {
          const err = msg.event.error;
          if (err.source === 'console.error' && !isReactDevWarning(err.message)) {
            entry = { kind: 'console', signature: makeConsoleSignature(err) };
          }
        }

        if (!entry) {
          return;
        }

        this.pendingRecordingBaseline = addBaselineEntryUnique(
          this.pendingRecordingBaseline,
          entry,
        );
        const nextBaseline = addBaselineEntryUnique(session.draft.baselineErrors, entry);
        if (nextBaseline === session.draft.baselineErrors) {
          return;
        }

        await setSessionState({
          ...session,
          draft: {
            ...session.draft,
            baselineErrors: nextBaseline,
          },
        });
      });
      return;
    }

    if (msg.type === 'STEP_RECORDED') {
      await this.enqueueSessionWork(async () => {
        const session = await getSessionState();
        if (
          session.mode !== 'recording' ||
          session.tabId !== tabId ||
          !session.draft ||
          session.draft.externalOriginBlocked
        ) {
          return;
        }

        const exists = session.draft.steps.some((step) => step.id === msg.step.id);
        const nextSteps = exists
          ? session.draft.steps.map((step) => (step.id === msg.step.id ? msg.step : step))
          : [...session.draft.steps, msg.step];

        await setSessionState({
          ...session,
          draft: {
            ...session.draft,
            steps: nextSteps,
          },
        });

        const prefs = await getPreferences();
        await this.safeSendTabMessage(tabId, {
          type: 'UPDATE_RECORDING_UI',
          stepCount: nextSteps.length,
          locale: prefs.locale,
          theme: prefs.theme,
        });
      });
      return;
    }

    if (msg.type === 'STEP_UPDATED') {
      await this.enqueueSessionWork(async () => {
        const session = await getSessionState();
        if (
          session.mode !== 'recording' ||
          session.tabId !== tabId ||
          !session.draft ||
          session.draft.externalOriginBlocked
        ) {
          return;
        }

        const idx = session.draft.steps.findIndex((step) => step.id === msg.stepId);
        if (idx < 0) {
          return;
        }

        if (msg.patch.expectedPathnameAfter) {
          this.lastRecordingPathname = msg.patch.expectedPathnameAfter;
        }

        const nextSteps = session.draft.steps.map((step, i) =>
          i === idx ? { ...step, ...msg.patch } : step,
        );

        await setSessionState({
          ...session,
          draft: {
            ...session.draft,
            steps: nextSteps,
          },
        });
      });
    }
  }

  async saveRecording(customName?: string): Promise<Flow | null> {
    await this.ensureHydrated();
    await this.flushSessionQueue();
    const initialSession = await getSessionState();
    if (
      initialSession.mode !== 'recording' ||
      !initialSession.draft ||
      initialSession.tabId === null
    ) {
      return null;
    }

    const tabId = initialSession.tabId;
    const stopResp = await this.safeSendTabMessage<StopRecordingResponse>(tabId, {
      type: 'STOP_RECORDING',
      flush: true,
    });
    const flushedStep = isRecordedStep(stopResp?.flushedStep) ? stopResp.flushedStep : null;

    await this.flushSessionQueue();

    return this.enqueueSessionWork(async () => {
      const latestSession = await getSessionState();
      if (latestSession.mode !== 'recording' || !latestSession.draft) {
        return null;
      }

      this.stateEpoch += 1;
      const draft = latestSession.draft;
      let steps = [...draft.steps];
      if (
        flushedStep &&
        !draft.externalOriginBlocked &&
        !steps.some((step) => step.id === flushedStep.id)
      ) {
        steps = [...steps, flushedStep];
      }

      let baselineErrors = [...draft.baselineErrors];
      for (const pending of this.pendingRecordingBaseline) {
        baselineErrors = addBaselineEntryUnique(baselineErrors, pending);
      }

      const resolvedName =
        (customName ?? draft.name).trim() || draft.name.trim() || 'Untitled Flow';
      const timestamp = this.now();

      const flow: Flow = {
        id: this.generateId(),
        origin: draft.origin,
        name: resolvedName,
        startUrl: draft.startUrl,
        steps,
        baselineErrors,
        createdAt: timestamp,
        updatedAt: timestamp,
      };

      await saveFlow(flow);
      await this.unregisterDynamicScripts();
      await resetSessionState();
      this.resetRuntimeState();

      return flow;
    });
  }

  async cancelRecording(): Promise<void> {
    await this.ensureHydrated();
    await this.flushSessionQueue();
    const initialSession = await getSessionState();
    if (initialSession.mode === 'recording' && initialSession.tabId !== null) {
      await this.safeSendTabMessage(initialSession.tabId, {
        type: 'STOP_RECORDING',
        flush: false,
      });
    }

    await this.enqueueSessionWork(async () => {
      this.stateEpoch += 1;
      await this.unregisterDynamicScripts();
      await resetSessionState();
      this.resetRuntimeState();
    });
  }

  async removeDraftStep(stepId: string): Promise<void> {
    await this.ensureHydrated();
    await this.enqueueSessionWork(async () => {
      const session = await getSessionState();
      if (session.mode !== 'recording' || !session.draft) {
        return;
      }

      const nextSteps = session.draft.steps.filter((step) => step.id !== stepId);
      await setSessionState({
        ...session,
        draft: {
          ...session.draft,
          steps: nextSteps,
        },
      });

      if (session.tabId !== null && !session.draft.externalOriginBlocked) {
        const prefs = await getPreferences();
        await this.safeSendTabMessage(session.tabId, {
          type: 'UPDATE_RECORDING_UI',
          stepCount: nextSteps.length,
          locale: prefs.locale,
          theme: prefs.theme,
        });
      }
    });
  }

  async renameDraft(name: string): Promise<void> {
    await this.ensureHydrated();
    await this.enqueueSessionWork(async () => {
      const session = await getSessionState();
      if (session.mode !== 'recording' || !session.draft) {
        return;
      }

      await setSessionState({
        ...session,
        draft: {
          ...session.draft,
          name,
        },
      });
    });
  }

  async syncPreferencesToPill(locale: Locale, theme: ThemeMode): Promise<void> {
    await this.ensureHydrated();
    const session = await getSessionState();
    if (
      session.mode !== 'recording' ||
      !session.draft ||
      session.tabId === null ||
      session.draft.externalOriginBlocked
    ) {
      return;
    }

    await this.safeSendTabMessage(session.tabId, {
      type: 'UPDATE_RECORDING_UI',
      stepCount: session.draft.steps.length,
      locale,
      theme,
    });
  }

  async runFlows(tabId: number, flowIds: string[]): Promise<void> {
    await this.ensureHydrated();
    if (flowIds.length === 0) {
      return;
    }

    const currentSession = await getSessionState();
    if (currentSession.mode === 'recording') {
      await this.cancelRecording();
    } else if (currentSession.mode === 'running') {
      await this.abortRun();
    }

    const allFlows = await getFlows();
    const flowMap = new Map(allFlows.map((flow) => [flow.id, flow]));
    const flowsToRun = flowIds
      .map((id) => flowMap.get(id))
      .filter((flow): flow is Flow => flow !== undefined);

    if (flowsToRun.length === 0) {
      return;
    }

    this.stateEpoch += 1;
    const runToken = ++this.runGeneration;
    this.runAbortPromise = new Promise<void>((resolve) => {
      this.triggerRunAbort = resolve;
    });

    this.activeTabId = tabId;
    this.activeMode = 'running';
    this.clearErrorBuffers();

    const runState: ActiveRunState = {
      flowIds: flowsToRun.map((flow) => flow.id),
      currentFlowIndex: 0,
      currentStepIndex: -1,
      results: {},
      expandedFailureFlowId: null,
    };

    await setSessionState({
      mode: 'running',
      tabId,
      draft: null,
      run: { ...runState, results: {} },
    });

    try {
      for (let flowIndex = 0; flowIndex < flowsToRun.length; flowIndex += 1) {
        if (!this.isRunActive(runToken)) {
          return;
        }

        const flow = flowsToRun[flowIndex];
        runState.currentFlowIndex = flowIndex;
        runState.currentStepIndex = -1;

        await setSessionState({
          mode: 'running',
          tabId,
          draft: null,
          run: { ...runState, results: { ...runState.results } },
        });

        const result = await this.executeSingleFlow(tabId, flow, runState, runToken);
        if (!result || !this.isRunActive(runToken)) {
          return;
        }

        runState.results[flow.id] = result;
        if (result.status === 'fail' && runState.expandedFailureFlowId === null) {
          runState.expandedFailureFlowId = flow.id;
        }

        await updateFlow(flow.id, (existing) => ({
          ...existing,
          lastRun: result,
        }));

        if (!this.isRunActive(runToken)) {
          return;
        }

        await setSessionState({
          mode: 'running',
          tabId,
          draft: null,
          run: { ...runState, results: { ...runState.results } },
        });
      }
    } finally {
      if (this.isRunActive(runToken)) {
        await this.unregisterDynamicScripts();
        const finalRunState: ActiveRunState = {
          ...runState,
          currentStepIndex: -1,
          results: { ...runState.results },
        };
        await setSessionState({
          mode: 'idle',
          tabId: null,
          draft: null,
          run: finalRunState,
        });
        this.triggerRunAbort = null;
        this.runAbortPromise = null;
        this.resetRuntimeState();
      }
    }
  }

  private async executeSingleFlow(
    tabId: number,
    flow: Flow,
    runState: ActiveRunState,
    runToken: number,
  ): Promise<FlowRunResult | null> {
    const startedAt = this.now();
    this.currentFlowOrigin = flow.origin;
    this.clearErrorBuffers();

    if (this.registeredOrigin !== flow.origin) {
      const registered = await this.registerScriptsForOrigin(
        flow.origin,
        tabId,
        false,
        runToken,
      );
      if (!registered || !this.isRunActive(runToken)) {
        return null;
      }
    }

    const currentTab = await this.adapter.getTab(tabId);
    if (!this.isRunActive(runToken)) {
      return null;
    }

    let navPromise: Promise<TabCompleteResult>;
    try {
      if (currentTab?.url === flow.startUrl) {
        navPromise = this.waitForTabComplete(tabId, runToken);
        await this.adapter.reloadTab(tabId);
      } else if (isSameDocumentDifferentHash(currentTab?.url, flow.startUrl)) {
        // Updating only #hash in Chrome is a same-document nav and does not fire status:'complete'.
        // Update hash first, then trigger a clean reload so waitForTabComplete resolves cleanly.
        await this.adapter.navigateTab(tabId, flow.startUrl);
        if (!this.isRunActive(runToken)) {
          return null;
        }
        navPromise = this.waitForTabComplete(tabId, runToken);
        await this.adapter.reloadTab(tabId);
      } else {
        navPromise = this.waitForTabComplete(tabId, runToken);
        await this.adapter.navigateTab(tabId, flow.startUrl);
      }
    } catch {
      this.cancelAllTabWaiters();
      if (!this.isRunActive(runToken)) {
        return null;
      }
      return {
        status: 'fail',
        ranAt: this.now(),
        durationMs: Math.max(0, this.now() - startedAt),
        failedStepIndex: -1,
        failureCode: 'PAGE_LOAD_FAILED',
        actualUrl: currentTab?.url ?? flow.startUrl,
        consoleErrors: [...this.stepConsoleErrors],
        networkErrors: [...this.stepNetworkErrors],
      };
    }

    const navResult = await navPromise;
    if (navResult.aborted || !this.isRunActive(runToken)) {
      return null;
    }

    const tabAfterNav = await this.adapter.getTab(tabId);
    if (!this.isRunActive(runToken)) {
      return null;
    }
    const loadedUrl = navResult.url ?? tabAfterNav?.url ?? flow.startUrl;

    if (navResult.timedOut || isBrowserErrorPageUrl(loadedUrl)) {
      const initialEval = evaluateInitialLoadErrors(
        this.stepNetworkErrors,
        this.stepConsoleErrors,
        flow.origin,
      );
      return {
        status: 'fail',
        ranAt: this.now(),
        durationMs: Math.max(0, this.now() - startedAt),
        failedStepIndex: -1,
        failureCode: initialEval.failureCode ?? 'PAGE_LOAD_FAILED',
        actualUrl: loadedUrl,
        consoleErrors: initialEval.relevantConsole,
        networkErrors: initialEval.relevantNetwork,
      };
    }

    if (parseHttpOrigin(loadedUrl) !== flow.origin) {
      return {
        status: 'fail',
        ranAt: this.now(),
        durationMs: Math.max(0, this.now() - startedAt),
        failedStepIndex: -1,
        failureCode: 'EXTERNAL_ORIGIN_REDIRECT',
        actualUrl: loadedUrl,
        consoleErrors: [],
        networkErrors: [],
      };
    }

    const ready = await this.waitForContentReady(tabId, runToken);
    if (!this.isRunActive(runToken)) {
      return null;
    }
    if (!ready) {
      const latestTab = await this.adapter.getTab(tabId).catch(() => null);
      const actualUrl = latestTab?.url ?? loadedUrl;
      const initialEval = evaluateInitialLoadErrors(
        this.stepNetworkErrors,
        this.stepConsoleErrors,
        flow.origin,
      );
      if (!isBrowserErrorPageUrl(actualUrl) && parseHttpOrigin(actualUrl) !== flow.origin) {
        return {
          status: 'fail',
          ranAt: this.now(),
          durationMs: Math.max(0, this.now() - startedAt),
          failedStepIndex: -1,
          failureCode: 'EXTERNAL_ORIGIN_REDIRECT',
          actualUrl,
          consoleErrors: initialEval.relevantConsole,
          networkErrors: initialEval.relevantNetwork,
        };
      }
      return {
        status: 'fail',
        ranAt: this.now(),
        durationMs: Math.max(0, this.now() - startedAt),
        failedStepIndex: -1,
        failureCode: initialEval.failureCode ?? 'PAGE_LOAD_FAILED',
        actualUrl,
        consoleErrors: initialEval.relevantConsole,
        networkErrors: initialEval.relevantNetwork,
      };
    }

    const settleOutcome = await this.raceWithAbort(
      this.adapter.sendTabMessage<PingOrSettleResponse>(tabId, {
        type: 'CHECK_SETTLE',
        minMs: this.options.settleMinMs,
        maxMs: this.options.settleMaxMs,
      }),
      runToken,
    );
    if (settleOutcome.aborted || !this.isRunActive(runToken)) {
      return null;
    }

    let lastActualUrl: string;
    if (settleOutcome.ok && settleOutcome.value?.url) {
      lastActualUrl = settleOutcome.value.url;
    } else {
      const resolvedUrl = await this.resolveLiveTabUrlAfterSettleFailure(
        tabId,
        loadedUrl,
        flow.origin,
        runToken,
      );
      if (resolvedUrl === null || !this.isRunActive(runToken)) {
        return null;
      }
      lastActualUrl = resolvedUrl;
    }

    if (isBrowserErrorPageUrl(lastActualUrl)) {
      const initialEval = evaluateInitialLoadErrors(
        this.stepNetworkErrors,
        this.stepConsoleErrors,
        flow.origin,
      );
      return {
        status: 'fail',
        ranAt: this.now(),
        durationMs: Math.max(0, this.now() - startedAt),
        failedStepIndex: -1,
        failureCode: initialEval.failureCode ?? 'PAGE_LOAD_FAILED',
        actualUrl: lastActualUrl,
        consoleErrors: initialEval.relevantConsole,
        networkErrors: initialEval.relevantNetwork,
      };
    }

    if (parseHttpOrigin(lastActualUrl) !== flow.origin) {
      return {
        status: 'fail',
        ranAt: this.now(),
        durationMs: Math.max(0, this.now() - startedAt),
        failedStepIndex: -1,
        failureCode: 'EXTERNAL_ORIGIN_REDIRECT',
        actualUrl: lastActualUrl,
        consoleErrors: [],
        networkErrors: [],
      };
    }

    const initialEval = evaluateInitialLoadErrors(
      this.stepNetworkErrors,
      this.stepConsoleErrors,
      flow.origin,
    );
    if (initialEval.failureCode !== null) {
      return {
        status: 'fail',
        ranAt: this.now(),
        durationMs: Math.max(0, this.now() - startedAt),
        failedStepIndex: -1,
        failureCode: initialEval.failureCode,
        actualUrl: lastActualUrl,
        consoleErrors: initialEval.relevantConsole,
        networkErrors: initialEval.relevantNetwork,
      };
    }

    // Discard pre-step 4xx / console.error so they do not pollute Step 0
    this.clearErrorBuffers();

    for (let stepIndex = 0; stepIndex < flow.steps.length; stepIndex += 1) {
      if (!this.isRunActive(runToken)) {
        return null;
      }

      const step = flow.steps[stepIndex];
      runState.currentStepIndex = stepIndex;
      await setSessionState({
        mode: 'running',
        tabId,
        draft: null,
        run: { ...runState, results: { ...runState.results } },
      });

      this.clearErrorBuffers();
      this.stepNavigationTracker = { started: false, completed: false };

      const stepMsg: BackgroundToContentMessage = {
        type: 'EXECUTE_STEP',
        step,
        flowOrigin: flow.origin,
        timeoutMs: this.options.stepTimeoutMs,
        settleMinMs: this.options.settleMinMs,
        settleMaxMs: this.options.settleMaxMs,
      };

      const stepOutcome = await this.raceWithAbort(
        this.adapter.sendTabMessage<StepExecutionResult>(tabId, stepMsg),
        runToken,
      );

      if (stepOutcome.aborted || !this.isRunActive(runToken)) {
        this.stepNavigationTracker = null;
        return null;
      }

      if (stepOutcome.ok) {
        const execResult = stepOutcome.value;
        this.stepNavigationTracker = null;
        lastActualUrl = execResult.actualUrl || lastActualUrl;

        const errorEval = evaluateStepErrors(
          this.stepNetworkErrors,
          this.stepConsoleErrors,
          flow.baselineErrors,
          flow.origin,
        );

        if (isBrowserErrorPageUrl(lastActualUrl)) {
          return {
            status: 'fail',
            ranAt: this.now(),
            durationMs: Math.max(0, this.now() - startedAt),
            failedStepIndex: stepIndex,
            failureCode: errorEval.failureCode ?? 'PAGE_LOAD_FAILED',
            actualUrl: lastActualUrl,
            expectedPathname: step.expectedPathnameAfter,
            consoleErrors: errorEval.relevantConsole,
            networkErrors: errorEval.relevantNetwork,
          };
        }

        const actualOrigin = parseHttpOrigin(lastActualUrl);
        if (actualOrigin !== null && actualOrigin !== flow.origin) {
          return {
            status: 'fail',
            ranAt: this.now(),
            durationMs: Math.max(0, this.now() - startedAt),
            failedStepIndex: stepIndex,
            failureCode: 'EXTERNAL_ORIGIN_REDIRECT',
            actualUrl: lastActualUrl,
            expectedPathname: step.expectedPathnameAfter,
            consoleErrors: errorEval.relevantConsole,
            networkErrors: errorEval.relevantNetwork,
          };
        }

        if (!execResult.ok) {
          return {
            status: 'fail',
            ranAt: this.now(),
            durationMs: Math.max(0, this.now() - startedAt),
            failedStepIndex: stepIndex,
            failureCode: execResult.failureCode ?? errorEval.failureCode ?? 'ELEMENT_NOT_FOUND',
            actualUrl: lastActualUrl,
            expectedPathname: execResult.expectedPathname ?? step.expectedPathnameAfter,
            consoleErrors: errorEval.relevantConsole,
            networkErrors: errorEval.relevantNetwork,
          };
        }

        if (errorEval.failureCode !== null) {
          return {
            status: 'fail',
            ranAt: this.now(),
            durationMs: Math.max(0, this.now() - startedAt),
            failedStepIndex: stepIndex,
            failureCode: errorEval.failureCode,
            actualUrl: lastActualUrl,
            consoleErrors: errorEval.relevantConsole,
            networkErrors: errorEval.relevantNetwork,
          };
        }

        continue;
      }

      // EXECUTE_STEP rejected (typically messaging disconnect caused by full page navigation)
      const tracker = this.stepNavigationTracker;
      let postNavResult: TabCompleteResult;
      if (tracker?.completed) {
        postNavResult = {
          completed: true,
          timedOut: false,
          aborted: false,
          url: tracker.url,
        };
      } else {
        postNavResult = await this.waitForTabComplete(tabId, runToken);
      }
      this.stepNavigationTracker = null;

      if (postNavResult.aborted || !this.isRunActive(runToken)) {
        return null;
      }

      const tabNow = await this.adapter.getTab(tabId);
      if (!this.isRunActive(runToken)) {
        return null;
      }

      const postNavUrl = postNavResult.url ?? tabNow?.url ?? lastActualUrl;
      lastActualUrl = postNavUrl;

      if (postNavResult.timedOut || isBrowserErrorPageUrl(postNavUrl)) {
        const errorEval = evaluateStepErrors(
          this.stepNetworkErrors,
          this.stepConsoleErrors,
          flow.baselineErrors,
          flow.origin,
        );
        return {
          status: 'fail',
          ranAt: this.now(),
          durationMs: Math.max(0, this.now() - startedAt),
          failedStepIndex: stepIndex,
          failureCode: errorEval.failureCode ?? 'PAGE_LOAD_FAILED',
          actualUrl: postNavUrl,
          expectedPathname: step.expectedPathnameAfter,
          consoleErrors: errorEval.relevantConsole,
          networkErrors: errorEval.relevantNetwork,
        };
      }

      // Single-origin guard
      if (parseHttpOrigin(postNavUrl) !== flow.origin) {
        const errorEval = evaluateStepErrors(
          this.stepNetworkErrors,
          this.stepConsoleErrors,
          flow.baselineErrors,
          flow.origin,
        );
        return {
          status: 'fail',
          ranAt: this.now(),
          durationMs: Math.max(0, this.now() - startedAt),
          failedStepIndex: stepIndex,
          failureCode: 'EXTERNAL_ORIGIN_REDIRECT',
          actualUrl: postNavUrl,
          expectedPathname: step.expectedPathnameAfter,
          consoleErrors: errorEval.relevantConsole,
          networkErrors: errorEval.relevantNetwork,
        };
      }

      // Wait for content script readiness + settle after full page reload
      const reloadedReady = await this.waitForContentReady(tabId, runToken);
      if (!this.isRunActive(runToken)) {
        return null;
      }

      if (reloadedReady) {
        const postSettle = await this.raceWithAbort(
          this.adapter.sendTabMessage<PingOrSettleResponse>(tabId, {
            type: 'CHECK_SETTLE',
            minMs: this.options.settleMinMs,
            maxMs: this.options.settleMaxMs,
          }),
          runToken,
        );
        if (postSettle.aborted || !this.isRunActive(runToken)) {
          return null;
        }
        if (postSettle.ok && postSettle.value?.url) {
          lastActualUrl = postSettle.value.url;
        } else {
          const resolvedUrl = await this.resolveLiveTabUrlAfterSettleFailure(
            tabId,
            lastActualUrl,
            flow.origin,
            runToken,
          );
          if (resolvedUrl === null || !this.isRunActive(runToken)) {
            return null;
          }
          lastActualUrl = resolvedUrl;
        }
      }

      const postReloadErrors = evaluateStepErrors(
        this.stepNetworkErrors,
        this.stepConsoleErrors,
        flow.baselineErrors,
        flow.origin,
      );

      if (isBrowserErrorPageUrl(lastActualUrl)) {
        return {
          status: 'fail',
          ranAt: this.now(),
          durationMs: Math.max(0, this.now() - startedAt),
          failedStepIndex: stepIndex,
          failureCode: postReloadErrors.failureCode ?? 'PAGE_LOAD_FAILED',
          actualUrl: lastActualUrl,
          expectedPathname: step.expectedPathnameAfter,
          consoleErrors: postReloadErrors.relevantConsole,
          networkErrors: postReloadErrors.relevantNetwork,
        };
      }

      // Re-check origin in case a client-side redirect happened during settle
      if (parseHttpOrigin(lastActualUrl) !== flow.origin) {
        return {
          status: 'fail',
          ranAt: this.now(),
          durationMs: Math.max(0, this.now() - startedAt),
          failedStepIndex: stepIndex,
          failureCode: 'EXTERNAL_ORIGIN_REDIRECT',
          actualUrl: lastActualUrl,
          expectedPathname: step.expectedPathnameAfter,
          consoleErrors: postReloadErrors.relevantConsole,
          networkErrors: postReloadErrors.relevantNetwork,
        };
      }

      if (step.expectedPathnameAfter) {
        const actualPathname = extractUrlPathname(lastActualUrl) ?? lastActualUrl;
        if (!pathnamesMatch(step.expectedPathnameAfter, actualPathname)) {
          return {
            status: 'fail',
            ranAt: this.now(),
            durationMs: Math.max(0, this.now() - startedAt),
            failedStepIndex: stepIndex,
            failureCode: 'UNEXPECTED_URL',
            actualUrl: lastActualUrl,
            expectedPathname: step.expectedPathnameAfter,
            consoleErrors: postReloadErrors.relevantConsole,
            networkErrors: postReloadErrors.relevantNetwork,
          };
        }
      }

      if (!reloadedReady) {
        return {
          status: 'fail',
          ranAt: this.now(),
          durationMs: Math.max(0, this.now() - startedAt),
          failedStepIndex: stepIndex,
          failureCode: postReloadErrors.failureCode ?? 'PAGE_LOAD_FAILED',
          actualUrl: lastActualUrl,
          consoleErrors: postReloadErrors.relevantConsole,
          networkErrors: postReloadErrors.relevantNetwork,
        };
      }

      if (postReloadErrors.failureCode !== null) {
        return {
          status: 'fail',
          ranAt: this.now(),
          durationMs: Math.max(0, this.now() - startedAt),
          failedStepIndex: stepIndex,
          failureCode: postReloadErrors.failureCode,
          actualUrl: lastActualUrl,
          consoleErrors: postReloadErrors.relevantConsole,
          networkErrors: postReloadErrors.relevantNetwork,
        };
      }
    }

    return {
      status: 'pass',
      ranAt: this.now(),
      durationMs: Math.max(0, this.now() - startedAt),
      actualUrl: lastActualUrl,
      consoleErrors: [],
      networkErrors: [],
    };
  }

  async abortRun(): Promise<void> {
    await this.ensureHydrated();
    this.stateEpoch += 1;
    this.cancelActiveRunSignal();
    await this.unregisterDynamicScripts();
    await resetSessionState();
    this.resetRuntimeState();
  }

  handleWebRequestCompleted(details: {
    tabId: number;
    url: string;
    method: string;
    statusCode: number;
    timeStamp: number;
    type?: string;
  }): void {
    if (details.tabId < 0 || details.statusCode < 400 || shouldIgnoreNetworkUrl(details.url)) {
      return;
    }

    if (!this.hydrated) {
      if (details.statusCode < 500) {
        void this.ensureHydrated().then(() => {
          if (this.activeMode === 'recording' && this.activeTabId === details.tabId) {
            this.handleWebRequestCompleted(details);
          }
        });
      }
      return;
    }

    if (details.tabId !== this.activeTabId) {
      return;
    }

    if (this.activeMode === 'running') {
      this.recordRunNetworkError({
        method: details.method,
        url: details.url,
        status: details.statusCode,
        resourceType: details.type,
        timestamp: details.timeStamp,
      });
      return;
    }

    if (
      this.activeMode === 'recording' &&
      details.statusCode < 500 &&
      isRelevantNetworkForOrigin(details.url, details.type, this.currentFlowOrigin)
    ) {
      const signature = makeNetworkSignature({
        method: details.method,
        url: details.url,
        status: details.statusCode,
      });
      this.captureRecordingBaselineEntry({ kind: 'network', signature });
    }
  }

  handleWebRequestError(details: {
    tabId: number;
    url: string;
    method: string;
    error: string;
    timeStamp: number;
    type?: string;
  }): void {
    if (details.tabId < 0 || details.tabId !== this.activeTabId) {
      return;
    }
    if (IGNORED_WEBREQUEST_ERRORS.has(details.error) || shouldIgnoreNetworkUrl(details.url)) {
      return;
    }

    if (this.activeMode === 'running') {
      this.recordRunNetworkError({
        method: details.method,
        url: details.url,
        status: 0,
        resourceType: details.type,
        errorText: details.error,
        timestamp: details.timeStamp,
      });
    }
  }

  async handleTabUpdated(
    tabId: number,
    changeInfo: { status?: string; url?: string },
    tabUrl?: string,
  ): Promise<void> {
    await this.ensureHydrated();
    const resolvedUrl = changeInfo.url ?? tabUrl;

    if (this.activeMode === 'running' && this.activeTabId === tabId) {
      if (this.stepNavigationTracker) {
        if (changeInfo.status === 'loading' || changeInfo.url) {
          this.stepNavigationTracker.started = true;
        }
        if (resolvedUrl) {
          this.stepNavigationTracker.url = resolvedUrl;
        }
        if (changeInfo.status === 'complete') {
          this.stepNavigationTracker.completed = true;
        }
      }

      if (changeInfo.status === 'complete') {
        for (const waiter of Array.from(this.tabCompleteWaiters)) {
          if (waiter.tabId === tabId) {
            clearTimeout(waiter.timer);
            waiter.resolve({
              completed: true,
              timedOut: false,
              aborted: false,
              url: resolvedUrl,
            });
          }
        }
      }
      return;
    }

    // Recording mode checks (reads chrome.storage.session for SW wakeup safety)
    await this.enqueueSessionWork(async () => {
      const session = await getSessionState();
      if (session.mode !== 'recording' || session.tabId !== tabId || !session.draft) {
        return;
      }

      if (resolvedUrl) {
        const observedOrigin = extractObservedOrigin(resolvedUrl);
        if (observedOrigin && observedOrigin !== session.draft.origin) {
          if (session.draft.externalOriginBlocked !== observedOrigin) {
            await setSessionState({
              ...session,
              draft: {
                ...session.draft,
                externalOriginBlocked: observedOrigin,
              },
            });
          }
          await this.safeSendTabMessage(tabId, {
            type: 'STOP_RECORDING',
            flush: false,
          });
          return;
        }
      }

      if (session.draft.externalOriginBlocked) {
        return;
      }

      let currentDraft = session.draft;
      const checkUrl =
        resolvedUrl ??
        (changeInfo.status === 'complete' ? (await this.adapter.getTab(tabId))?.url : undefined);

      if (checkUrl) {
        if (parseHttpOrigin(checkUrl) !== currentDraft.origin) {
          const observedOrigin = extractObservedOrigin(checkUrl);
          if (observedOrigin) {
            await setSessionState({
              ...session,
              draft: {
                ...currentDraft,
                externalOriginBlocked: observedOrigin,
              },
            });
          }
          return;
        }

        // Track same-origin full-page pathname transitions and patch expectedPathnameAfter
        // on the last recorded step if not already set.
        const nextPathname = extractUrlPathname(checkUrl);
        const previousPathname =
          this.lastRecordingPathname ?? extractUrlPathname(currentDraft.startUrl);
        if (
          nextPathname &&
          previousPathname &&
          !pathnamesMatch(previousPathname, nextPathname)
        ) {
          this.lastRecordingPathname = nextPathname;
          if (currentDraft.steps.length > 0) {
            const lastIndex = currentDraft.steps.length - 1;
            const lastStep = currentDraft.steps[lastIndex];
            if (!lastStep.expectedPathnameAfter) {
              const nextSteps = currentDraft.steps.map((step, i) =>
                i === lastIndex ? { ...step, expectedPathnameAfter: nextPathname } : step,
              );
              currentDraft = {
                ...currentDraft,
                steps: nextSteps,
              };
              await setSessionState({
                ...session,
                draft: currentDraft,
              });
            }
          }
        }
      }

      if (changeInfo.status === 'complete') {
        const prefs = await getPreferences();
        const reattachMsg: BackgroundToContentMessage = {
          type: 'START_RECORDING',
          origin: currentDraft.origin,
          stepCount: currentDraft.steps.length,
          locale: prefs.locale,
          theme: prefs.theme,
        };
        const sent = await this.safeSendTabMessage(tabId, reattachMsg);
        if (sent === null) {
          await this.sleep(this.options.pingIntervalMs);
          await this.safeSendTabMessage(tabId, reattachMsg);
        }
      }
    });
  }

  async handleTabRemoved(tabId: number): Promise<void> {
    await this.ensureHydrated();
    const session = await getSessionState();
    const isActiveTab = session.tabId === tabId || this.activeTabId === tabId;
    if (!isActiveTab) {
      return;
    }

    this.stateEpoch += 1;
    this.cancelActiveRunSignal();
    await this.unregisterDynamicScripts();
    await resetSessionState();
    this.resetRuntimeState();
  }
}

export type { FailureCode };
