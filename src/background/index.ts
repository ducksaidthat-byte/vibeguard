import type {
  BackgroundToContentMessage,
  ContentToBackgroundMessage,
  SidePanelToBackgroundMessage,
  UserPreferences,
} from '../shared/types';
import { DEFAULT_PREFERENCES, STORAGE_KEYS } from '../shared/storage';
import {
  BackgroundRunner,
  type ChromeAdapter,
  type DynamicScriptSpec,
} from './runner';

type IncomingRuntimeMessage = SidePanelToBackgroundMessage | ContentToBackgroundMessage;

const SIDE_PANEL_MESSAGE_TYPES = new Set<SidePanelToBackgroundMessage['type']>([
  'START_RECORD',
  'SAVE_RECORD',
  'CANCEL_RECORD',
  'REMOVE_DRAFT_STEP',
  'RENAME_DRAFT',
  'RUN_FLOW',
  'RUN_ALL_FLOWS',
  'ABORT_RUN',
]);

const CONTENT_MESSAGE_TYPES = new Set<ContentToBackgroundMessage['type']>([
  'STEP_RECORDED',
  'STEP_UPDATED',
  'RECORD_SAVE',
  'RECORD_CANCEL',
  'PAGE_HOOK_EVENT',
  'CONTENT_READY',
]);

function isIncomingMessage(value: unknown): value is IncomingRuntimeMessage {
  return (
    typeof value === 'object' &&
    value !== null &&
    'type' in value &&
    typeof (value as { type?: unknown }).type === 'string'
  );
}

const chromeAdapter: ChromeAdapter = {
  async getTab(tabId: number) {
    try {
      const tab = await chrome.tabs.get(tabId);
      return {
        id: tab.id,
        url: tab.url,
        status: tab.status,
      };
    } catch {
      return null;
    }
  },

  async navigateTab(tabId: number, url: string) {
    await chrome.tabs.update(tabId, { url });
  },

  async reloadTab(tabId: number) {
    await chrome.tabs.reload(tabId);
  },

  async sendTabMessage<T = unknown>(tabId: number, msg: BackgroundToContentMessage): Promise<T> {
    return (await chrome.tabs.sendMessage(tabId, msg)) as T;
  },

  async registerContentScripts(scripts: DynamicScriptSpec[]) {
    await chrome.scripting.registerContentScripts(
      scripts.map((script) => ({
        id: script.id,
        matches: script.matches,
        js: script.js,
        runAt: script.runAt,
        world: script.world,
        persistAcrossSessions: script.persistAcrossSessions ?? false,
      })),
    );
  },

  async unregisterContentScripts(ids: string[]) {
    await chrome.scripting.unregisterContentScripts({ ids });
  },

  async executeScript(tabId: number, files: string[], world: 'MAIN' | 'ISOLATED') {
    await chrome.scripting.executeScript({
      target: { tabId },
      files,
      world,
    });
  },
};

const runner = new BackgroundRunner(chromeAdapter);
void runner.hydrateFromSession();

// Clicking the extension toolbar icon opens the Side Panel directly.
chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {
  // Ignore on Chromium builds where setPanelBehavior is unavailable.
});

chrome.runtime.onMessage.addListener((rawMessage, sender, sendResponse) => {
  if (!isIncomingMessage(rawMessage)) {
    return false;
  }

  if (SIDE_PANEL_MESSAGE_TYPES.has(rawMessage.type as SidePanelToBackgroundMessage['type'])) {
    const msg = rawMessage as SidePanelToBackgroundMessage;

    if (msg.type === 'RUN_FLOW') {
      void runner.runFlows(msg.tabId, [msg.flowId]).catch((err) => {
        console.error('[VibeGuard] RUN_FLOW failed:', err);
      });
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'RUN_ALL_FLOWS') {
      void runner.runFlows(msg.tabId, msg.flowIds).catch((err) => {
        console.error('[VibeGuard] RUN_ALL_FLOWS failed:', err);
      });
      sendResponse({ ok: true });
      return false;
    }

    (async () => {
      switch (msg.type) {
        case 'START_RECORD': {
          const session = await runner.startRecording(msg.tabId);
          return { ok: true, session };
        }
        case 'SAVE_RECORD': {
          const flow = await runner.saveRecording(msg.name);
          return { ok: true, flow };
        }
        case 'CANCEL_RECORD': {
          await runner.cancelRecording();
          return { ok: true };
        }
        case 'REMOVE_DRAFT_STEP': {
          await runner.removeDraftStep(msg.stepId);
          return { ok: true };
        }
        case 'RENAME_DRAFT': {
          await runner.renameDraft(msg.name);
          return { ok: true };
        }
        case 'ABORT_RUN': {
          await runner.abortRun();
          return { ok: true };
        }
      }
    })()
      .then((result) => sendResponse(result))
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        sendResponse({ ok: false, error: message });
      });

    return true;
  }

  if (CONTENT_MESSAGE_TYPES.has(rawMessage.type as ContentToBackgroundMessage['type'])) {
    const tabId = sender.tab?.id;
    if (typeof tabId !== 'number') {
      sendResponse({ ok: false, error: 'Missing sender tab id' });
      return false;
    }

    const msg = rawMessage as ContentToBackgroundMessage;
    runner
      .handleContentMessage(tabId, msg)
      .then(() => sendResponse({ ok: true }))
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        sendResponse({ ok: false, error: message });
      });

    return true;
  }

  return false;
});

chrome.webRequest.onCompleted.addListener(
  (details) => {
    runner.handleWebRequestCompleted({
      tabId: details.tabId,
      url: details.url,
      method: details.method,
      statusCode: details.statusCode,
      timeStamp: details.timeStamp,
      type: details.type,
    });
  },
  { urls: ['<all_urls>'] },
);

chrome.webRequest.onErrorOccurred.addListener(
  (details) => {
    runner.handleWebRequestError({
      tabId: details.tabId,
      url: details.url,
      method: details.method,
      error: details.error,
      timeStamp: details.timeStamp,
      type: details.type,
    });
  },
  { urls: ['<all_urls>'] },
);

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  void runner.handleTabUpdated(tabId, changeInfo, tab.url);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void runner.handleTabRemoved(tabId);
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local') {
    return;
  }
  const prefChange = changes[STORAGE_KEYS.PREFERENCES];
  if (!prefChange?.newValue) {
    return;
  }
  const nextPrefs: UserPreferences = {
    ...DEFAULT_PREFERENCES,
    ...(prefChange.newValue as Partial<UserPreferences>),
  };
  void runner.syncPreferencesToPill(nextPrefs.locale, nextPrefs.theme);
});
