import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getUiStrings } from '../shared/i18n';
import {
  DEFAULT_PREFERENCES,
  DEFAULT_SESSION_STATE,
  STORAGE_KEYS,
  deleteFlow,
  getFlows,
  getPreferences,
  getSessionState,
  savePreferences,
  updateFlow,
} from '../shared/storage';
import type {
  ActiveRunState,
  Flow,
  FlowRunResult,
  Locale,
  SessionState,
  SidePanelToBackgroundMessage,
  ThemeMode,
  UserPreferences,
} from '../shared/types';
import { FlowCard, type FlowCardRunState } from './components/FlowCard';
import { Header } from './components/Header';
import { RecordingView } from './components/RecordingView';

interface ActiveTabInfo {
  id: number | null;
  url: string | null;
}

export function isRestrictedUrl(url?: string | null): boolean {
  if (!url) return true;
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

export function extractOrigin(url?: string | null): string | null {
  if (!url || isRestrictedUrl(url)) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

export function formatOriginHost(originOrUrl: string): string {
  try {
    return new URL(originOrUrl).host || originOrUrl;
  } catch {
    return originOrUrl;
  }
}

function getRestrictedPillLabel(url?: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return url.startsWith(`${parsed.protocol}//`) ? `${parsed.protocol}//` : parsed.protocol;
    }
    return parsed.hostname;
  } catch {
    return null;
  }
}

function sendBackgroundMessage(message: SidePanelToBackgroundMessage): void {
  try {
    const promise = chrome.runtime?.sendMessage?.(message);
    if (promise && typeof promise.catch === 'function') {
      promise.catch(() => {
        // Service worker may be waking up or tab closed
      });
    }
  } catch {
    // Ignore runtime disconnect errors
  }
}

function findFirstFailedFlowId(
  flowIds: string[],
  results: Record<string, FlowRunResult>,
  flows: Flow[],
): string | null {
  for (const id of flowIds) {
    if (results[id]?.status === 'fail') {
      return id;
    }
    const flow = flows.find((f) => f.id === id);
    if (flow?.lastRun?.status === 'fail') {
      return id;
    }
  }
  return null;
}

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTabInfo>({ id: null, url: null });
  const [tabLoaded, setTabLoaded] = useState(false);
  const [stateLoaded, setStateLoaded] = useState(false);
  const [allFlows, setAllFlows] = useState<Flow[]>([]);
  const [preferences, setPreferences] = useState<UserPreferences>(DEFAULT_PREFERENCES);
  const [session, setSession] = useState<SessionState>(DEFAULT_SESSION_STATE);
  const [expandedFailureFlowId, setExpandedFailureFlowId] = useState<string | null>(null);
  const [systemDark, setSystemDark] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  });

  const activeTabIdRef = useRef<number | null>(null);
  const panelWindowIdRef = useRef<number | null>(null);
  const allFlowsRef = useRef<Flow[]>([]);
  const prevOriginRef = useRef<string | null>(null);
  const prevSessionRef = useRef<SessionState>(DEFAULT_SESSION_STATE);
  const pendingAutoExpandFlowIdsRef = useRef<string[] | null>(null);

  activeTabIdRef.current = activeTab.id;
  allFlowsRef.current = allFlows;

  const resolvedTheme: 'light' | 'dark' =
    preferences.theme === 'system' ? (systemDark ? 'dark' : 'light') : preferences.theme;

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', resolvedTheme);
  }, [resolvedTheme]);

  // Listen to OS color-scheme changes
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    setSystemDark(mq.matches);
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', handleChange);
      return () => mq.removeEventListener('change', handleChange);
    }
    return undefined;
  }, []);

  // Load initial data + subscribe to chrome.tabs and chrome.storage
  useEffect(() => {
    let mounted = true;

    const queryActiveTab = async () => {
      try {
        const [currentWindow, tabs] = await Promise.all([
          Promise.resolve(chrome.windows?.getCurrent?.()).catch(() => undefined),
          Promise.resolve(chrome.tabs?.query?.({ active: true, currentWindow: true })).catch(
            () => undefined,
          ),
        ]);
        if (!mounted) return;
        const current = tabs?.[0];
        if (currentWindow?.id !== undefined) {
          panelWindowIdRef.current = currentWindow.id;
        } else if (panelWindowIdRef.current === null && current?.windowId !== undefined) {
          panelWindowIdRef.current = current.windowId;
        }
        setActiveTab({
          id: current?.id ?? null,
          url: current?.url ?? null,
        });
      } catch {
        if (mounted) {
          setActiveTab({ id: null, url: null });
        }
      } finally {
        if (mounted) {
          setTabLoaded(true);
        }
      }
    };

    const loadInitialState = async () => {
      try {
        const [flows, prefs, sess] = await Promise.all([
          getFlows(),
          getPreferences(),
          getSessionState(),
        ]);
        if (!mounted) return;
        setAllFlows(flows);
        setPreferences(prefs);
        setSession(sess);
        prevSessionRef.current = sess;
        if (sess.run?.expandedFailureFlowId) {
          setExpandedFailureFlowId(sess.run.expandedFailureFlowId);
        }
      } catch {
        // Fallback to defaults if storage unavailable
      } finally {
        if (mounted) {
          setStateLoaded(true);
        }
      }
    };

    void queryActiveTab();
    void loadInitialState();

    const handleTabActivated = async (activeInfo: { tabId: number; windowId?: number }) => {
      if (
        panelWindowIdRef.current !== null &&
        activeInfo.windowId !== undefined &&
        activeInfo.windowId !== panelWindowIdRef.current
      ) {
        return;
      }
      try {
        const tab = await chrome.tabs?.get?.(activeInfo.tabId);
        if (!mounted) return;
        if (
          panelWindowIdRef.current !== null &&
          tab?.windowId !== undefined &&
          tab.windowId !== panelWindowIdRef.current
        ) {
          return;
        }
        setActiveTab({
          id: tab?.id ?? activeInfo.tabId,
          url: tab?.url ?? null,
        });
      } catch {
        void queryActiveTab();
      }
    };

    const handleTabUpdated = (
      tabId: number,
      changeInfo: { status?: string; url?: string },
      tab: chrome.tabs.Tab,
    ) => {
      if (!mounted) return;
      if (
        panelWindowIdRef.current !== null &&
        tab?.windowId !== undefined &&
        tab.windowId !== panelWindowIdRef.current
      ) {
        return;
      }
      if (tabId === activeTabIdRef.current && (changeInfo.url || tab?.url)) {
        setActiveTab({
          id: tabId,
          url: changeInfo.url ?? tab?.url ?? null,
        });
      }
    };

    const handleStorageChanged = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string,
    ) => {
      if (!mounted) return;
      if (areaName === 'local') {
        if (STORAGE_KEYS.FLOWS in changes) {
          const next = changes[STORAGE_KEYS.FLOWS].newValue;
          setAllFlows(Array.isArray(next) ? (next as Flow[]) : []);
        }
        if (STORAGE_KEYS.PREFERENCES in changes) {
          const next = changes[STORAGE_KEYS.PREFERENCES].newValue as
            | Partial<UserPreferences>
            | undefined;
          setPreferences({ ...DEFAULT_PREFERENCES, ...(next ?? {}) });
        }
      } else if (areaName === 'session') {
        if (STORAGE_KEYS.SESSION in changes) {
          const next = changes[STORAGE_KEYS.SESSION].newValue as
            | Partial<SessionState>
            | undefined;
          setSession({ ...DEFAULT_SESSION_STATE, ...(next ?? {}) });
        }
      }
    };

    chrome.tabs?.onActivated?.addListener(handleTabActivated);
    chrome.tabs?.onUpdated?.addListener(handleTabUpdated);
    chrome.storage?.onChanged?.addListener(handleStorageChanged);

    return () => {
      mounted = false;
      chrome.tabs?.onActivated?.removeListener(handleTabActivated);
      chrome.tabs?.onUpdated?.removeListener(handleTabUpdated);
      chrome.storage?.onChanged?.removeListener(handleStorageChanged);
    };
  }, []);

  const activeOrigin = useMemo(() => extractOrigin(activeTab.url), [activeTab.url]);
  const activeHost = useMemo(
    () => (activeOrigin ? formatOriginHost(activeOrigin) : null),
    [activeOrigin],
  );
  const isRestricted = tabLoaded && (activeTab.url !== null ? isRestrictedUrl(activeTab.url) : true);
  const restrictedPillLabel = useMemo(
    () => getRestrictedPillLabel(activeTab.url),
    [activeTab.url],
  );

  // Reset accordion expansion only when switching from one loaded origin to a different origin
  useEffect(() => {
    if (prevOriginRef.current !== null && prevOriginRef.current !== activeOrigin) {
      setExpandedFailureFlowId(null);
      pendingAutoExpandFlowIdsRef.current = null;
    }
    if (activeOrigin !== null) {
      prevOriginRef.current = activeOrigin;
    }
  }, [activeOrigin]);

  // Accordion auto-expand tracking across session transitions
  useEffect(() => {
    const prev = prevSessionRef.current;
    prevSessionRef.current = session;

    // 1. Direct session.run.expandedFailureFlowId signal (only when newly set or changed)
    const nextRunExpanded = session.run?.expandedFailureFlowId ?? null;
    const prevRunExpanded = prev.run?.expandedFailureFlowId ?? null;
    if (nextRunExpanded && nextRunExpanded !== prevRunExpanded) {
      setExpandedFailureFlowId(nextRunExpanded);
      pendingAutoExpandFlowIdsRef.current = null;
      return;
    }

    // 2. Starting a new run collapses stale failure cards
    if (prev.mode !== 'running' && session.mode === 'running') {
      setExpandedFailureFlowId(null);
      pendingAutoExpandFlowIdsRef.current = null;
      return;
    }

    // 3. Batch or single run transitioning from running -> idle: auto-expand first failure
    if (prev.mode === 'running' && session.mode === 'idle') {
      const prevRun: ActiveRunState | null = prev.run;
      if (prevRun) {
        const firstFailed =
          prevRun.expandedFailureFlowId ??
          findFirstFailedFlowId(prevRun.flowIds, prevRun.results, allFlowsRef.current);
        if (firstFailed) {
          setExpandedFailureFlowId((current) => current ?? firstFailed);
          pendingAutoExpandFlowIdsRef.current = null;
        } else {
          // Storage update for vg_flows may arrive right after vg_session resets to idle
          pendingAutoExpandFlowIdsRef.current = [...prevRun.flowIds];
        }
      }
    }
  }, [session]);

  // Complete pending auto-expand if vg_flows arrived right after session transitioned to idle
  useEffect(() => {
    const pendingIds = pendingAutoExpandFlowIdsRef.current;
    if (pendingIds && pendingIds.length > 0) {
      const firstFailed = findFirstFailedFlowId(pendingIds, {}, allFlows);
      if (firstFailed) {
        setExpandedFailureFlowId((current) => current ?? firstFailed);
        pendingAutoExpandFlowIdsRef.current = null;
      }
    }
  }, [allFlows]);

  const originFlows = useMemo(() => {
    if (!activeOrigin) return [];
    return allFlows.filter((flow) => flow.origin === activeOrigin);
  }, [allFlows, activeOrigin]);

  // Clear expandedFailureFlowId if the flow was deleted or subsequently passed
  useEffect(() => {
    if (!tabLoaded || !stateLoaded) return;
    if (!expandedFailureFlowId) return;
    if (session.mode === 'running') return;
    if (pendingAutoExpandFlowIdsRef.current) return;
    const target = originFlows.find((f) => f.id === expandedFailureFlowId);
    if (!target || target.lastRun?.status !== 'fail') {
      setExpandedFailureFlowId(null);
    }
  }, [tabLoaded, stateLoaded, expandedFailureFlowId, originFlows, session.mode]);

  const handleLocaleChange = useCallback(async (locale: Locale) => {
    setPreferences((prev) => ({ ...prev, locale }));
    await savePreferences({ locale });
  }, []);

  const handleThemeToggle = useCallback(async () => {
    let nextTheme: ThemeMode;
    if (preferences.theme === 'system') {
      nextTheme = resolvedTheme === 'dark' ? 'light' : 'dark';
    } else if (preferences.theme === 'dark') {
      nextTheme = systemDark ? 'system' : 'light';
    } else {
      nextTheme = systemDark ? 'dark' : 'system';
    }
    setPreferences((prev) => ({ ...prev, theme: nextTheme }));
    await savePreferences({ theme: nextTheme });
  }, [preferences.theme, resolvedTheme, systemDark]);

  const handleStartRecord = useCallback(() => {
    if (activeTab.id === null) return;
    sendBackgroundMessage({ type: 'START_RECORD', tabId: activeTab.id });
  }, [activeTab.id]);

  const handleRunAll = useCallback(() => {
    if (activeTab.id === null || originFlows.length === 0) return;
    setExpandedFailureFlowId(null);
    sendBackgroundMessage({
      type: 'RUN_ALL_FLOWS',
      tabId: activeTab.id,
      flowIds: originFlows.map((f) => f.id),
    });
  }, [activeTab.id, originFlows]);

  const handleAbortRun = useCallback(() => {
    sendBackgroundMessage({ type: 'ABORT_RUN' });
  }, []);

  const handleRunSingle = useCallback(
    (flowId: string) => {
      if (activeTab.id === null) return;
      setExpandedFailureFlowId(null);
      sendBackgroundMessage({ type: 'RUN_FLOW', tabId: activeTab.id, flowId });
    },
    [activeTab.id],
  );

  const handleToggleFailureExpand = useCallback((flowId: string) => {
    setExpandedFailureFlowId((prev) => (prev === flowId ? null : flowId));
  }, []);

  const handleRenameFlow = useCallback(async (flowId: string, newName: string) => {
    const updated = await updateFlow(flowId, (flow) => ({
      ...flow,
      name: newName,
      updatedAt: Date.now(),
    }));
    if (updated) {
      setAllFlows((prev) => prev.map((f) => (f.id === flowId ? updated : f)));
    }
  }, []);

  const handleDeleteFlow = useCallback(async (flowId: string) => {
    await deleteFlow(flowId);
    setAllFlows((prev) => prev.filter((f) => f.id !== flowId));
    setExpandedFailureFlowId((prev) => (prev === flowId ? null : prev));
  }, []);

  const handleDeleteStep = useCallback(async (flowId: string, stepId: string) => {
    const updated = await updateFlow(flowId, (flow) => ({
      ...flow,
      steps: flow.steps.filter((s) => s.id !== stepId),
      updatedAt: Date.now(),
    }));
    if (updated) {
      setAllFlows((prev) => prev.map((f) => (f.id === flowId ? updated : f)));
    }
  }, []);

  const ui = getUiStrings(preferences.locale);
  const isRecording = session.mode === 'recording' && session.draft !== null;
  const isRunning = session.mode === 'running';

  const getFlowPresentation = (
    flow: Flow,
  ): { runState: FlowCardRunState; effectiveResult?: FlowRunResult } => {
    if (isRunning && session.run && session.run.flowIds.includes(flow.id)) {
      const liveResult = session.run.results[flow.id];
      if (liveResult) {
        return { runState: liveResult.status, effectiveResult: liveResult };
      }
      const currentFlowId = session.run.flowIds[session.run.currentFlowIndex];
      if (currentFlowId === flow.id) {
        return { runState: 'running', effectiveResult: undefined };
      }
      return { runState: 'pending', effectiveResult: undefined };
    }

    if (flow.lastRun) {
      return { runState: flow.lastRun.status, effectiveResult: flow.lastRun };
    }
    return { runState: 'idle', effectiveResult: undefined };
  };

  const runGuardButtonLabel =
    originFlows.length === 1
      ? ui.runGuardLabelSingle
      : originFlows.length > 1
        ? ui.runGuardLabel.replace('{n}', String(originFlows.length))
        : ui.runGuard;

  // Compute summary bar for idle state when flows have run results
  const summaryInfo = useMemo(() => {
    if (isRunning || originFlows.length === 0) return null;
    const ranFlows = originFlows.filter((f) => f.lastRun !== undefined);
    if (ranFlows.length === 0) return null;
    const failedCount = ranFlows.filter((f) => f.lastRun?.status === 'fail').length;
    if (failedCount > 0) {
      return {
        kind: 'fail' as const,
        text: ui.failedSummary
          .replace('{failed}', String(failedCount))
          .replace('{total}', String(originFlows.length)),
      };
    }
    if (ranFlows.length === originFlows.length) {
      return {
        kind: 'pass' as const,
        text: ui.allPassedSummary.replace('{n}', String(originFlows.length)),
      };
    }
    return null;
  }, [isRunning, originFlows, ui]);

  return (
    <div className="vg-app" data-theme={resolvedTheme}>
      <Header
        originHost={
          isRecording && session.draft ? formatOriginHost(session.draft.origin) : activeHost
        }
        restrictedLabel={restrictedPillLabel}
        isRestricted={!isRecording && isRestricted}
        locale={preferences.locale}
        theme={preferences.theme}
        resolvedTheme={resolvedTheme}
        onLocaleChange={(loc) => void handleLocaleChange(loc)}
        onThemeToggle={() => void handleThemeToggle()}
      />

      {isRecording && session.draft ? (
        <RecordingView
          draft={session.draft}
          locale={preferences.locale}
          onRenameDraft={(name) => sendBackgroundMessage({ type: 'RENAME_DRAFT', name })}
          onRemoveStep={(stepId) => sendBackgroundMessage({ type: 'REMOVE_DRAFT_STEP', stepId })}
          onSave={(name) => sendBackgroundMessage({ type: 'SAVE_RECORD', name })}
          onCancel={() => sendBackgroundMessage({ type: 'CANCEL_RECORD' })}
        />
      ) : isRestricted ? (
        <main className="vg-main">
          <section className="vg-notice-card" aria-live="polite">
            <h2 className="vg-notice-title">
              {activeTab.url ? ui.restrictedPageTitle : ui.noActiveTab}
            </h2>
            <p className="vg-notice-body">{ui.restrictedPageBody}</p>
          </section>
        </main>
      ) : (
        <>
          <main className="vg-main">
            {summaryInfo && (
              <div className={`vg-summary-bar vg-summary-bar--${summaryInfo.kind}`}>
                <span>{summaryInfo.kind === 'pass' ? '✓' : '!'}</span>
                <span>{summaryInfo.text}</span>
              </div>
            )}

            {originFlows.length === 0 ? (
              <section className="vg-notice-card">
                <h2 className="vg-notice-title">{ui.emptyStateTitle}</h2>
                <p className="vg-notice-body">{ui.emptyStateBody}</p>
              </section>
            ) : (
              <div className="vg-flow-list">
                {originFlows.map((flow) => {
                  const { runState, effectiveResult } = getFlowPresentation(flow);
                  return (
                    <FlowCard
                      key={flow.id}
                      flow={flow}
                      locale={preferences.locale}
                      runState={runState}
                      effectiveResult={effectiveResult}
                      isExpandedFailure={expandedFailureFlowId === flow.id}
                      isBusy={isRunning}
                      onToggleFailureExpand={handleToggleFailureExpand}
                      onRunSingle={handleRunSingle}
                      onRename={handleRenameFlow}
                      onDeleteFlow={handleDeleteFlow}
                      onDeleteStep={handleDeleteStep}
                    />
                  );
                })}
              </div>
            )}
          </main>

          <footer className="vg-footer">
            <button
              type="button"
              className="vg-btn vg-btn--secondary"
              disabled={isRunning || activeTab.id === null}
              onClick={handleStartRecord}
            >
              + {ui.recordNewFlow}
            </button>

            {isRunning ? (
              <button
                type="button"
                className="vg-btn vg-btn--stop"
                onClick={handleAbortRun}
              >
                ■ {ui.stopRun}
              </button>
            ) : (
              <button
                type="button"
                className="vg-btn vg-btn--primary"
                disabled={originFlows.length === 0 || activeTab.id === null}
                onClick={handleRunAll}
              >
                ▶ {runGuardButtonLabel}
              </button>
            )}
          </footer>
        </>
      )}
    </div>
  );
}
