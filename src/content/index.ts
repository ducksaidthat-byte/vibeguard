import {
  PAGE_HOOK_SOURCE,
  type BackgroundToContentMessage,
  type ContentToBackgroundMessage,
  type Locale,
  type PageHookMessage,
  type StepExecutionResult,
  type ThemeMode,
} from '../shared/types';
import { FloatingPillController } from './pill';
import { DomRecorder } from './recorder';
import { executeStep, waitForSettle } from './replayer';

export const CONTENT_INSTALLED_FLAG = '__VIBEGUARD_CONTENT_INSTALLED__' as const;

declare global {
  interface Window {
    __VIBEGUARD_CONTENT_INSTALLED__?: boolean;
  }
}

function isPageHookMessage(data: unknown): data is PageHookMessage {
  if (!data || typeof data !== 'object') {
    return false;
  }
  const candidate = data as Record<string, unknown>;
  if (candidate.source !== PAGE_HOOK_SOURCE) {
    return false;
  }
  return (
    candidate.type === 'inflight_count' ||
    candidate.type === 'console_error' ||
    candidate.type === 'network_error'
  );
}

function safeSendMessage(message: ContentToBackgroundMessage): void {
  try {
    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
      return;
    }
    const maybePromise = chrome.runtime.sendMessage(message) as unknown;
    if (
      maybePromise &&
      typeof (maybePromise as Promise<unknown>).catch === 'function'
    ) {
      void (maybePromise as Promise<unknown>).catch(() => {
        // Ignore errors when background worker or tab is unloading
      });
    }
  } catch {
    // Ignore runtime sendMessage errors when extension context is invalidated
  }
}

export function installContentScript(): { uninstall: () => void } {
  if (typeof window === 'undefined' || window[CONTENT_INSTALLED_FLAG]) {
    return { uninstall: () => {} };
  }
  window[CONTENT_INSTALLED_FLAG] = true;

  const pill = new FloatingPillController();
  const recorder = new DomRecorder();

  let inFlightCount = 0;
  let recordingActive = false;
  let currentStepCount = 0;
  let currentLocale: Locale = 'vi';
  let currentTheme: ThemeMode = 'system';
  let currentPickerActive = false;

  const mountPill = (): void => {
    pill.mount({
      stepCount: currentStepCount,
      locale: currentLocale,
      theme: currentTheme,
      pickerActive: currentPickerActive,
      onTogglePicker: () => {
        const next = !currentPickerActive;
        currentPickerActive = next;
        recorder.setPickerMode(next);
        pill.update({ pickerActive: next });
      },
      onSave: () => {
        recorder.flushPendingInput();
        safeSendMessage({ type: 'RECORD_SAVE' });
      },
      onCancel: () => {
        recorder.stop();
        pill.unmount();
        recordingActive = false;
        currentPickerActive = false;
        safeSendMessage({ type: 'RECORD_CANCEL' });
      },
    });
  };

  // Bridge MAIN-world page-hook messages via window.postMessage
  const onWindowMessage = (event: MessageEvent): void => {
    if (event.source !== window || !isPageHookMessage(event.data)) {
      return;
    }

    const msg = event.data;
    if (msg.type === 'inflight_count') {
      const nextCount = Number(msg.count);
      inFlightCount = Number.isFinite(nextCount) ? Math.max(0, nextCount) : 0;
      return;
    }

    if (msg.type === 'console_error' || msg.type === 'network_error') {
      safeSendMessage({
        type: 'PAGE_HOOK_EVENT',
        event: msg,
      });
    }
  };

  window.addEventListener('message', onWindowMessage);

  // Handle commands from Background Service Worker
  const onRuntimeMessage = (
    message: BackgroundToContentMessage,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (response?: unknown) => void
  ): boolean => {
    if (!message || typeof message !== 'object' || !('type' in message)) {
      return false;
    }

    switch (message.type) {
      case 'PING': {
        sendResponse({ ok: true, url: window.location.href });
        return false;
      }

      case 'START_RECORDING': {
        currentStepCount = message.stepCount;
        currentLocale = message.locale;
        currentTheme = message.theme;

        // Idempotent when already recording on the same document: preserve pendingInput & pickerMode
        if (recordingActive && recorder.isRecording()) {
          if (pill.isMounted()) {
            pill.update({
              stepCount: currentStepCount,
              locale: currentLocale,
              theme: currentTheme,
              pickerActive: currentPickerActive,
            });
          } else {
            mountPill();
          }
          sendResponse({ ok: true });
          return false;
        }

        recordingActive = true;
        currentPickerActive = false;

        recorder.start({
          flowOrigin: message.origin,
          onStepRecorded: (step) => {
            currentStepCount += 1;
            pill.update({ stepCount: currentStepCount });
            safeSendMessage({
              type: 'STEP_RECORDED',
              step,
            });
          },
          onStepUpdated: (stepId, patch) => {
            safeSendMessage({
              type: 'STEP_UPDATED',
              stepId,
              patch,
            });
          },
          onPickerModeChange: (active) => {
            currentPickerActive = active;
            pill.update({ pickerActive: active });
          },
        });

        mountPill();

        sendResponse({ ok: true });
        return false;
      }

      case 'UPDATE_RECORDING_UI': {
        currentStepCount = message.stepCount;
        currentLocale = message.locale;
        currentTheme = message.theme;

        if (typeof message.pickerActive === 'boolean') {
          currentPickerActive = message.pickerActive;
          if (recordingActive) {
            recorder.setPickerMode(message.pickerActive);
          }
        }

        if (recordingActive) {
          pill.update({
            stepCount: currentStepCount,
            locale: currentLocale,
            theme: currentTheme,
            pickerActive: currentPickerActive,
          });
        }

        sendResponse({ ok: true });
        return false;
      }

      case 'STOP_RECORDING': {
        const flushedStep = message.flush ? recorder.flushPendingInput() : null;
        recorder.stop();
        pill.unmount();
        recordingActive = false;
        currentPickerActive = false;

        sendResponse({ ok: true, flushedStep });
        return false;
      }

      case 'EXECUTE_STEP': {
        void executeStep(message.step, {
          flowOrigin: message.flowOrigin,
          timeoutMs: message.timeoutMs,
          settleMinMs: message.settleMinMs,
          settleMaxMs: message.settleMaxMs,
          getInFlightCount: () => inFlightCount,
        })
          .then((result) => {
            sendResponse(result);
          })
          .catch(() => {
            const fallback: StepExecutionResult = {
              ok: false,
              failureCode: 'ELEMENT_NOT_FOUND',
              actualUrl: window.location.href,
            };
            sendResponse(fallback);
          });
        return true;
      }

      case 'CHECK_SETTLE': {
        void waitForSettle({
          minMs: message.minMs,
          maxMs: message.maxMs,
          getInFlightCount: () => inFlightCount,
        })
          .then(() => {
            sendResponse({ ok: true, url: window.location.href });
          })
          .catch(() => {
            sendResponse({ ok: true, url: window.location.href });
          });
        return true;
      }
    }
  };

  if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener(onRuntimeMessage);
  }

  safeSendMessage({
    type: 'CONTENT_READY',
    url: window.location.href,
  });

  const uninstall = (): void => {
    window.removeEventListener('message', onWindowMessage);
    if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage?.removeListener) {
      chrome.runtime.onMessage.removeListener(onRuntimeMessage);
    }
    recorder.stop();
    pill.unmount();
    recordingActive = false;
    currentPickerActive = false;
    delete window[CONTENT_INSTALLED_FLAG];
  };

  return { uninstall };
}

installContentScript();
