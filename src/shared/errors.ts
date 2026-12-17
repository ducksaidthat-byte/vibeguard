import type {
  CapturedConsoleError,
  CapturedNetworkError,
  ErrorBaselineEntry,
  FailureCode,
} from './types';

export interface ErrorEvaluationResult {
  failureCode: FailureCode | null;
  relevantNetwork: CapturedNetworkError[];
  relevantConsole: CapturedConsoleError[];
}

const NUMERIC_SEGMENT_RE = /^\d+$/;
const UUID_SEGMENT_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX_ID_SEGMENT_RE = /^[0-9a-f]{24}$/i;

const REACT_DEV_WARNING_PATTERNS: RegExp[] = [
  /^Warning:/i,
  /^Hydration failed because/i,
  /^There was an error while hydrating/i,
  /^A tree hydrated but/i,
  /Text content does not match server-rendered HTML/i,
  /Did not expect server HTML to contain/i,
  /hydration\s+(?:warning|mismatch)/i,
];

const MAX_CONSOLE_SIGNATURE_LENGTH = 120;
const IGNORED_NETWORK_ERROR_TEXT_RE = /net::ERR_(?:ABORTED|BLOCKED_BY_CLIENT)/i;

export function normalizePathname(pathname: string): string {
  const trimmed = pathname.trim();
  if (!trimmed) {
    return '/';
  }

  // Strip query string and hash if accidentally included
  const withoutQueryOrHash = trimmed.split(/[?#]/, 1)[0] ?? '';
  if (!withoutQueryOrHash) {
    return '/';
  }

  const withLeadingSlash = withoutQueryOrHash.startsWith('/')
    ? withoutQueryOrHash
    : `/${withoutQueryOrHash}`;

  const collapsed = withLeadingSlash.replace(/\/+/g, '/');
  const withoutTrailingSlash =
    collapsed.length > 1 ? collapsed.replace(/\/+$/, '') : collapsed;

  if (withoutTrailingSlash === '/' || withoutTrailingSlash === '') {
    return '/';
  }

  const segments = withoutTrailingSlash.split('/').map((segment, index) => {
    if (index === 0 || !segment) {
      return segment;
    }
    if (
      NUMERIC_SEGMENT_RE.test(segment) ||
      UUID_SEGMENT_RE.test(segment) ||
      HEX_ID_SEGMENT_RE.test(segment)
    ) {
      return ':id';
    }
    return segment;
  });

  return segments.join('/') || '/';
}

export function pathnamesMatch(
  expectedPathname: string,
  actualPathname: string
): boolean {
  return normalizePathname(expectedPathname) === normalizePathname(actualPathname);
}

export function shouldIgnoreNetworkUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) {
    return false;
  }

  if (trimmed.toLowerCase().startsWith('chrome-extension://')) {
    return true;
  }

  try {
    const parsed = new URL(trimmed, 'http://localhost');
    const lowerPath = parsed.pathname.toLowerCase();
    if (lowerPath === '/favicon.ico' || lowerPath.endsWith('/favicon.ico')) {
      return true;
    }
  } catch {
    const clean = trimmed.split(/[?#]/, 1)[0]?.toLowerCase() ?? '';
    if (clean === '/favicon.ico' || clean.endsWith('/favicon.ico')) {
      return true;
    }
  }

  return false;
}

export function isReactDevWarning(message: string): boolean {
  const trimmed = message.trim();
  if (!trimmed) {
    return false;
  }
  return REACT_DEV_WARNING_PATTERNS.some((pattern) => pattern.test(trimmed));
}

function extractUrlPathname(url: string, baseOrigin = 'http://localhost'): string {
  const trimmed = url.trim();
  if (!trimmed) {
    return '/';
  }
  try {
    const parsed = new URL(trimmed, baseOrigin || 'http://localhost');
    return parsed.pathname;
  } catch {
    return trimmed;
  }
}

export function makeNetworkSignature(
  err: Pick<CapturedNetworkError, 'method' | 'url' | 'status'>
): string {
  const method = (err.method || 'GET').trim().toUpperCase();
  const normalizedPath = normalizePathname(extractUrlPathname(err.url));
  return `${method} ${normalizedPath} ${err.status}`;
}

export function makeConsoleSignature(
  err: Pick<CapturedConsoleError, 'message'>
): string {
  return err.message
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, MAX_CONSOLE_SIGNATURE_LENGTH);
}

function isUncaughtException(err: CapturedConsoleError): boolean {
  return err.source === 'window.onerror' || err.source === 'unhandledrejection';
}

function isIgnoredNetworkErrorText(errorText: string | undefined): boolean {
  if (!errorText) {
    return false;
  }
  return IGNORED_NETWORK_ERROR_TEXT_RE.test(errorText);
}

function normalizeOrigin(origin: string): string {
  const trimmed = origin.trim();
  if (!trimmed) {
    return '';
  }
  try {
    return new URL(trimmed).origin;
  } catch {
    return trimmed.replace(/\/+$/, '');
  }
}

function isCrossOriginApiResourceType(resourceType: string | undefined): boolean {
  if (!resourceType || !resourceType.trim()) {
    return true;
  }
  const normalized = resourceType.trim().toLowerCase();
  return normalized === 'xmlhttprequest' || normalized === 'fetch';
}

export function isRelevantNetworkError(
  err: CapturedNetworkError,
  flowOrigin: string
): boolean {
  if (shouldIgnoreNetworkUrl(err.url)) {
    return false;
  }
  if (isIgnoredNetworkErrorText(err.errorText)) {
    return false;
  }
  if (err.status !== 0 && err.status < 400) {
    return false;
  }

  const normalizedFlowOrigin = normalizeOrigin(flowOrigin);
  try {
    const parsedUrl = new URL(
      err.url.trim(),
      normalizedFlowOrigin || 'http://localhost'
    );
    if (normalizedFlowOrigin && parsedUrl.origin === normalizedFlowOrigin) {
      return true;
    }
  } catch {
    // Fall back to API resource-type check if URL cannot be parsed
  }

  return isCrossOriginApiResourceType(err.resourceType);
}

export function evaluateInitialLoadErrors(
  networkErrors: CapturedNetworkError[],
  consoleErrors: CapturedConsoleError[],
  flowOrigin: string
): ErrorEvaluationResult {
  const relevantNetwork = networkErrors.filter((err) => {
    if (!isRelevantNetworkError(err, flowOrigin)) {
      return false;
    }
    return err.status === 0 || err.status >= 500;
  });

  const relevantConsole = consoleErrors.filter((err) => isUncaughtException(err));

  let failureCode: FailureCode | null = null;
  if (relevantNetwork.length > 0) {
    failureCode = 'NETWORK_ERROR';
  } else if (relevantConsole.length > 0) {
    failureCode = 'CONSOLE_ERROR';
  }

  return {
    failureCode,
    relevantNetwork,
    relevantConsole,
  };
}

export function evaluateStepErrors(
  networkErrors: CapturedNetworkError[],
  consoleErrors: CapturedConsoleError[],
  baseline: ErrorBaselineEntry[],
  flowOrigin: string
): ErrorEvaluationResult {
  const baseOrigin = flowOrigin || 'http://localhost';
  const baselineNetwork = new Set(
    baseline.filter((entry) => entry.kind === 'network').map((entry) => entry.signature)
  );
  const baselineConsole = new Set(
    baseline.filter((entry) => entry.kind === 'console').map((entry) => entry.signature)
  );

  const relevantNetwork = networkErrors.filter((err) => {
    if (!isRelevantNetworkError(err, flowOrigin)) {
      return false;
    }
    if (err.status === 0 || err.status >= 500) {
      return true;
    }
    if (err.status >= 400 && err.status < 500) {
      const normalizedUrl = extractUrlPathname(err.url, baseOrigin);
      const signature = makeNetworkSignature({
        method: err.method,
        url: normalizedUrl,
        status: err.status,
      });
      return !baselineNetwork.has(signature);
    }
    return false;
  });

  const relevantConsole = consoleErrors.filter((err) => {
    if (isUncaughtException(err)) {
      return true;
    }
    if (isReactDevWarning(err.message)) {
      return false;
    }
    return !baselineConsole.has(makeConsoleSignature(err));
  });

  let failureCode: FailureCode | null = null;
  if (relevantNetwork.length > 0) {
    failureCode = 'NETWORK_ERROR';
  } else if (relevantConsole.length > 0) {
    failureCode = 'CONSOLE_ERROR';
  }

  return {
    failureCode,
    relevantNetwork,
    relevantConsole,
  };
}
