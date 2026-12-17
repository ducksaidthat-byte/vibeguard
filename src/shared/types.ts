export const PAGE_HOOK_SOURCE = 'vibeguard-page-hook' as const;

export type Locale = 'vi' | 'en' | 'zh';
export type ThemeMode = 'system' | 'light' | 'dark';

export interface LocatorBundle {
  testId?: string;
  ariaLabel?: string;
  role?: string;
  text?: string;
  labelText?: string;
  placeholder?: string;
  name?: string;
  stableId?: string;
  tagName: string;
  cssPath: string;
}

export type StepType = 'click' | 'fill' | 'select' | 'pressEnter' | 'verifyText';

export interface RecordedStep {
  id: string;
  type: StepType;
  targetName: string;
  locator: LocatorBundle;
  value?: string;
  isSensitive?: boolean;
  expectedPathnameAfter?: string;
}

export interface ErrorBaselineEntry {
  kind: 'network' | 'console';
  signature: string;
}

export interface CapturedNetworkError {
  method: string;
  url: string;
  status: number;
  resourceType?: string;
  errorText?: string;
  responseSnippet?: string;
  timestamp: number;
}

export interface CapturedConsoleError {
  source: 'console.error' | 'window.onerror' | 'unhandledrejection';
  message: string;
  stack?: string;
  timestamp: number;
}

export type FailureCode =
  | 'ELEMENT_NOT_FOUND'
  | 'ELEMENT_DISABLED'
  | 'ASSERTION_TEXT_MISSING'
  | 'UNEXPECTED_URL'
  | 'EXTERNAL_ORIGIN_REDIRECT'
  | 'NETWORK_ERROR'
  | 'CONSOLE_ERROR'
  | 'PAGE_LOAD_FAILED';

export interface FlowRunResult {
  status: 'pass' | 'fail';
  ranAt: number;
  durationMs: number;
  failedStepIndex?: number;
  failureCode?: FailureCode;
  actualUrl?: string;
  expectedPathname?: string;
  consoleErrors: CapturedConsoleError[];
  networkErrors: CapturedNetworkError[];
}

export interface Flow {
  id: string;
  origin: string;
  name: string;
  startUrl: string;
  steps: RecordedStep[];
  baselineErrors: ErrorBaselineEntry[];
  createdAt: number;
  updatedAt: number;
  lastRun?: FlowRunResult;
}

export interface UserPreferences {
  locale: Locale;
  theme: ThemeMode;
}

export type SessionMode = 'idle' | 'recording' | 'running';

export interface DraftRecording {
  origin: string;
  startUrl: string;
  name: string;
  steps: RecordedStep[];
  baselineErrors: ErrorBaselineEntry[];
  externalOriginBlocked?: string;
}

export interface ActiveRunState {
  flowIds: string[];
  currentFlowIndex: number;
  currentStepIndex: number;
  results: Record<string, FlowRunResult>;
  expandedFailureFlowId: string | null;
}

export interface SessionState {
  mode: SessionMode;
  tabId: number | null;
  draft: DraftRecording | null;
  run: ActiveRunState | null;
}

export interface StepExecutionResult {
  ok: boolean;
  failureCode?: FailureCode;
  actualUrl: string;
  expectedPathname?: string;
  matchedStrategy?: string;
}

export type PageHookMessage =
  | {
      source: typeof PAGE_HOOK_SOURCE;
      type: 'console_error';
      error: CapturedConsoleError;
    }
  | {
      source: typeof PAGE_HOOK_SOURCE;
      type: 'network_error';
      error: CapturedNetworkError;
    }
  | {
      source: typeof PAGE_HOOK_SOURCE;
      type: 'inflight_count';
      count: number;
    };

export type ContentToBackgroundMessage =
  | {
      type: 'STEP_RECORDED';
      step: RecordedStep;
    }
  | {
      type: 'STEP_UPDATED';
      stepId: string;
      patch: Partial<RecordedStep>;
    }
  | {
      type: 'RECORD_SAVE';
      name?: string;
    }
  | {
      type: 'RECORD_CANCEL';
    }
  | {
      type: 'PAGE_HOOK_EVENT';
      event: PageHookMessage;
    }
  | {
      type: 'CONTENT_READY';
      url: string;
    };

export type BackgroundToContentMessage =
  | {
      type: 'PING';
    }
  | {
      type: 'START_RECORDING';
      origin: string;
      stepCount: number;
      locale: Locale;
      theme: ThemeMode;
    }
  | {
      type: 'STOP_RECORDING';
      flush?: boolean;
    }
  | {
      type: 'UPDATE_RECORDING_UI';
      stepCount: number;
      locale: Locale;
      theme: ThemeMode;
      pickerActive?: boolean;
    }
  | {
      type: 'EXECUTE_STEP';
      step: RecordedStep;
      flowOrigin: string;
      timeoutMs?: number;
      settleMinMs?: number;
      settleMaxMs?: number;
    }
  | {
      type: 'CHECK_SETTLE';
      minMs?: number;
      maxMs?: number;
    };

export type SidePanelToBackgroundMessage =
  | {
      type: 'START_RECORD';
      tabId: number;
    }
  | {
      type: 'SAVE_RECORD';
      name?: string;
    }
  | {
      type: 'CANCEL_RECORD';
    }
  | {
      type: 'REMOVE_DRAFT_STEP';
      stepId: string;
    }
  | {
      type: 'RENAME_DRAFT';
      name: string;
    }
  | {
      type: 'RUN_FLOW';
      tabId: number;
      flowId: string;
    }
  | {
      type: 'RUN_ALL_FLOWS';
      tabId: number;
      flowIds: string[];
    }
  | {
      type: 'ABORT_RUN';
    };
