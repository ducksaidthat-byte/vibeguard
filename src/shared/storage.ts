import type { Flow, SessionState, UserPreferences } from './types';

export const STORAGE_KEYS = {
  FLOWS: 'vg_flows',
  PREFERENCES: 'vg_prefs',
  SESSION: 'vg_session',
} as const;

export const DEFAULT_PREFERENCES: UserPreferences = {
  locale: 'vi',
  theme: 'system',
};

export const DEFAULT_SESSION_STATE: SessionState = {
  mode: 'idle',
  tabId: null,
  draft: null,
  run: null,
};

async function readAllFlows(): Promise<Flow[]> {
  const result = await chrome.storage.local.get(STORAGE_KEYS.FLOWS);
  const raw = result[STORAGE_KEYS.FLOWS];
  return Array.isArray(raw) ? (raw as Flow[]) : [];
}

export async function getFlows(origin?: string): Promise<Flow[]> {
  const flows = await readAllFlows();
  if (origin === undefined) {
    return [...flows];
  }
  return flows.filter((flow) => flow.origin === origin);
}

export async function saveFlow(flow: Flow): Promise<void> {
  const flows = await readAllFlows();
  const existingIndex = flows.findIndex((item) => item.id === flow.id);
  const nextFlows =
    existingIndex >= 0
      ? flows.map((item, idx) => (idx === existingIndex ? { ...flow } : item))
      : [...flows, { ...flow }];

  await chrome.storage.local.set({ [STORAGE_KEYS.FLOWS]: nextFlows });
}

export async function updateFlow(
  flowId: string,
  updater: (flow: Flow) => Flow,
): Promise<Flow | null> {
  const flows = await readAllFlows();
  const existingIndex = flows.findIndex((item) => item.id === flowId);
  if (existingIndex < 0) {
    return null;
  }

  const updated = updater(flows[existingIndex]);
  const nextFlows = flows.map((item, idx) => (idx === existingIndex ? updated : item));
  await chrome.storage.local.set({ [STORAGE_KEYS.FLOWS]: nextFlows });
  return updated;
}

export async function deleteFlow(flowId: string): Promise<void> {
  const flows = await readAllFlows();
  const nextFlows = flows.filter((flow) => flow.id !== flowId);
  await chrome.storage.local.set({ [STORAGE_KEYS.FLOWS]: nextFlows });
}

export async function getPreferences(): Promise<UserPreferences> {
  const result = await chrome.storage.local.get(STORAGE_KEYS.PREFERENCES);
  const stored = result[STORAGE_KEYS.PREFERENCES] as Partial<UserPreferences> | undefined;
  return {
    ...DEFAULT_PREFERENCES,
    ...(stored ?? {}),
  };
}

export async function savePreferences(
  patch: Partial<UserPreferences>,
): Promise<UserPreferences> {
  const current = await getPreferences();
  const next: UserPreferences = {
    ...current,
    ...patch,
  };
  await chrome.storage.local.set({ [STORAGE_KEYS.PREFERENCES]: next });
  return next;
}

export async function getSessionState(): Promise<SessionState> {
  const result = await chrome.storage.session.get(STORAGE_KEYS.SESSION);
  const stored = result[STORAGE_KEYS.SESSION] as Partial<SessionState> | undefined;
  return {
    ...DEFAULT_SESSION_STATE,
    ...(stored ?? {}),
  };
}

export async function setSessionState(state: SessionState): Promise<void> {
  await chrome.storage.session.set({ [STORAGE_KEYS.SESSION]: state });
}

export async function resetSessionState(): Promise<SessionState> {
  const reset: SessionState = { ...DEFAULT_SESSION_STATE };
  await setSessionState(reset);
  return reset;
}
