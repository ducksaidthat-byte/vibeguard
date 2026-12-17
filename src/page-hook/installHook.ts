import {
  PAGE_HOOK_SOURCE,
  type CapturedNetworkError,
  type PageHookMessage,
} from '../shared/types';

export const HOOK_FLAG = '__VIBEGUARD_HOOK_INSTALLED__' as const;
export const MAX_SNIPPET_LENGTH = 500;

interface ErrorLike {
  name?: string;
  message?: string;
  stack?: string;
}

interface XhrRequestMeta {
  method: string;
  url: string;
}

function isErrorLike(value: unknown): value is ErrorLike {
  if (value instanceof Error) {
    return true;
  }
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.name === 'string' &&
    typeof candidate.message === 'string' &&
    typeof candidate.stack === 'string'
  );
}

function truncateSnippet(text: string): string {
  if (text.length <= MAX_SNIPPET_LENGTH) {
    return text;
  }
  return text.slice(0, MAX_SNIPPET_LENGTH);
}

function safeJsonStringify(value: object): string {
  const seen = new WeakSet<object>();
  try {
    const serialized = JSON.stringify(value, (_key, current: unknown) => {
      if (typeof current === 'bigint') {
        return current.toString();
      }
      if (isErrorLike(current)) {
        return {
          name: current.name ?? 'Error',
          message: current.message ?? '',
        };
      }
      if (typeof current === 'object' && current !== null) {
        if (seen.has(current)) {
          return '[Circular]';
        }
        seen.add(current);
      }
      return current;
    });
    if (typeof serialized === 'string') {
      return serialized;
    }
  } catch {
    // Fall through to safe string fallback
  }

  try {
    return String(value);
  } catch {
    return Object.prototype.toString.call(value);
  }
}

function serializeValue(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  if (value === null) {
    return 'null';
  }
  if (
    value === undefined ||
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'bigint' ||
    typeof value === 'symbol'
  ) {
    return String(value);
  }
  if (isErrorLike(value)) {
    const name = value.name || 'Error';
    const message = value.message || '';
    return message ? `${name}: ${message}` : name;
  }
  if (typeof value === 'function') {
    return value.name ? `[Function: ${value.name}]` : '[Function]';
  }
  if (typeof value === 'object') {
    return safeJsonStringify(value);
  }
  return String(value);
}

function serializeConsoleArgs(args: unknown[]): { message: string; stack?: string } {
  const parts: string[] = [];
  let stack: string | undefined;

  for (const arg of args) {
    if (!stack && isErrorLike(arg) && typeof arg.stack === 'string' && arg.stack.length > 0) {
      stack = arg.stack;
    }
    parts.push(serializeValue(arg));
  }

  return stack ? { message: parts.join(' '), stack } : { message: parts.join(' ') };
}

function extractErrorText(err: unknown): string {
  if (isErrorLike(err)) {
    return err.message || err.name || 'Network request failed';
  }
  if (typeof err === 'string' && err.length > 0) {
    return err;
  }
  const serialized = serializeValue(err);
  return serialized || 'Network request failed';
}

function resolveUrl(rawUrl: string, win: Window): string {
  if (!rawUrl) {
    return '';
  }
  try {
    const base = win.location?.href;
    if (base && base !== 'about:blank') {
      return new URL(rawUrl, base).href;
    }
    return new URL(rawUrl).href;
  } catch {
    return rawUrl;
  }
}

function extractFetchRequestInfo(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  win: Window,
): { method: string; url: string } {
  let rawUrl = '';
  let inputMethod: string | undefined;

  if (typeof input === 'string') {
    rawUrl = input;
  } else if (input instanceof URL) {
    rawUrl = input.href;
  } else if (typeof input === 'object' && input !== null) {
    const reqLike = input as { url?: unknown; href?: unknown; method?: unknown };
    if (typeof reqLike.url === 'string') {
      rawUrl = reqLike.url;
    } else if (typeof reqLike.href === 'string') {
      rawUrl = reqLike.href;
    }
    if (typeof reqLike.method === 'string') {
      inputMethod = reqLike.method;
    }
  }

  const method = (init?.method || inputMethod || 'GET').toUpperCase();
  const url = resolveUrl(rawUrl, win);
  return { method, url };
}

function isFetchAborted(
  err: unknown,
  input: RequestInfo | URL,
  init: RequestInit | undefined,
): boolean {
  if (init?.signal?.aborted) {
    return true;
  }
  if (typeof Request !== 'undefined' && input instanceof Request && input.signal?.aborted) {
    return true;
  }
  if (typeof input === 'object' && input !== null) {
    const reqSignal = (input as { signal?: AbortSignal | null }).signal;
    if (reqSignal?.aborted) {
      return true;
    }
  }
  if (
    typeof err === 'object' &&
    err !== null &&
    (err as { name?: unknown }).name === 'AbortError'
  ) {
    return true;
  }
  return false;
}

function readXhrSnippet(xhr: XMLHttpRequest): string | undefined {
  try {
    if (!xhr.responseType || xhr.responseType === 'text') {
      return truncateSnippet(xhr.responseText || '');
    }
    if (xhr.responseType === 'json' && xhr.response !== null && xhr.response !== undefined) {
      return truncateSnippet(serializeValue(xhr.response));
    }
  } catch {
    // Accessing responseText on non-text responseTypes throws InvalidStateError
  }
  return undefined;
}

export function installPageHook(win: Window): { uninstall: () => void } {
  const flagTarget = win as unknown as Record<string, unknown>;
  if (flagTarget[HOOK_FLAG]) {
    return { uninstall: () => {} };
  }
  flagTarget[HOOK_FLAG] = true;

  let uninstalled = false;
  let inFlight = 0;

  const post = (message: PageHookMessage): void => {
    if (uninstalled) {
      return;
    }
    try {
      win.postMessage(message, '*');
    } catch {
      // Never disturb host page if postMessage fails
    }
  };

  const emitInFlight = (): void => {
    post({
      source: PAGE_HOOK_SOURCE,
      type: 'inflight_count',
      count: inFlight,
    });
  };

  const incrementInFlight = (): void => {
    inFlight += 1;
    emitInFlight();
  };

  const decrementInFlight = (): void => {
    inFlight = Math.max(0, inFlight - 1);
    emitInFlight();
  };

  const emitNetworkError = (error: CapturedNetworkError): void => {
    post({
      source: PAGE_HOOK_SOURCE,
      type: 'network_error',
      error,
    });
  };

  // 1. Wrap console.error (read-only: preserves original call & return value)
  const targetConsole = (win as unknown as { console?: Console }).console;
  const originalConsoleError =
    targetConsole && typeof targetConsole.error === 'function'
      ? targetConsole.error
      : null;

  if (targetConsole && originalConsoleError) {
    targetConsole.error = function (this: Console, ...args: unknown[]): void {
      try {
        const { message, stack } = serializeConsoleArgs(args);
        post({
          source: PAGE_HOOK_SOURCE,
          type: 'console_error',
          error: {
            source: 'console.error',
            message,
            ...(stack ? { stack } : {}),
            timestamp: Date.now(),
          },
        });
      } catch {
        // Strictly read-only: never interfere with host app
      }
      return originalConsoleError.apply(this, args);
    };
  }

  // 2. Listen to uncaught window errors (without preventing default)
  const onWindowError = (event: ErrorEvent): void => {
    try {
      const err: unknown = event.error;
      let message = event.message || '';
      let stack: string | undefined;

      if (isErrorLike(err)) {
        if (!message) {
          message = serializeValue(err);
        }
        if (typeof err.stack === 'string' && err.stack.length > 0) {
          stack = err.stack;
        }
      } else if (!message && err !== undefined && err !== null) {
        message = serializeValue(err);
      }

      post({
        source: PAGE_HOOK_SOURCE,
        type: 'console_error',
        error: {
          source: 'window.onerror',
          message: message || 'Uncaught error',
          ...(stack ? { stack } : {}),
          timestamp: Date.now(),
        },
      });
    } catch {
      // Strictly read-only
    }
  };

  // 3. Listen to unhandled promise rejections (without preventing default)
  const onUnhandledRejection = (event: PromiseRejectionEvent): void => {
    try {
      const reason: unknown = event.reason;
      let message: string;
      let stack: string | undefined;

      if (isErrorLike(reason)) {
        message = serializeValue(reason);
        if (typeof reason.stack === 'string' && reason.stack.length > 0) {
          stack = reason.stack;
        }
      } else if (reason !== undefined && reason !== null) {
        message = serializeValue(reason);
      } else {
        message = 'Unhandled promise rejection';
      }

      post({
        source: PAGE_HOOK_SOURCE,
        type: 'console_error',
        error: {
          source: 'unhandledrejection',
          message,
          ...(stack ? { stack } : {}),
          timestamp: Date.now(),
        },
      });
    } catch {
      // Strictly read-only
    }
  };

  win.addEventListener('error', onWindowError);
  win.addEventListener('unhandledrejection', onUnhandledRejection);

  // 4. Wrap window.fetch (strictly read-only via response.clone())
  const originalFetch = typeof win.fetch === 'function' ? win.fetch : null;
  if (originalFetch) {
    win.fetch = function (input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
      const { method, url } = extractFetchRequestInfo(input, init, win);
      incrementInFlight();

      let fetchPromise: Promise<Response>;
      try {
        fetchPromise = originalFetch.call(win, input, init);
      } catch (syncErr: unknown) {
        decrementInFlight();
        if (!isFetchAborted(syncErr, input, init)) {
          emitNetworkError({
            method,
            url,
            status: 0,
            errorText: extractErrorText(syncErr),
            timestamp: Date.now(),
          });
        }
        throw syncErr;
      }

      return fetchPromise.then(
        (response) => {
          decrementInFlight();
          try {
            if (response && !response.ok && response.status >= 400) {
              const finalUrl = response.url || url;
              const status = response.status;
              const timestamp = Date.now();
              // Clone synchronously BEFORE returning untouched response to host app
              const snippetPromise =
                typeof response.clone === 'function'
                  ? response
                      .clone()
                      .text()
                      .catch(() => '')
                  : Promise.resolve('');

              void snippetPromise.then((bodyText) => {
                emitNetworkError({
                  method,
                  url: finalUrl,
                  status,
                  responseSnippet: truncateSnippet(bodyText),
                  timestamp,
                });
              });
            }
          } catch {
            // Never alter or disrupt the returned Response
          }
          return response;
        },
        (err: unknown) => {
          decrementInFlight();
          if (!isFetchAborted(err, input, init)) {
            emitNetworkError({
              method,
              url,
              status: 0,
              errorText: extractErrorText(err),
              timestamp: Date.now(),
            });
          }
          throw err;
        },
      );
    };
  }

  // 5. Wrap XMLHttpRequest.prototype.open and send (read-only via addEventListener)
  const XHR = (win as unknown as { XMLHttpRequest?: typeof XMLHttpRequest }).XMLHttpRequest;
  const xhrProto = XHR?.prototype;
  const originalXhrOpen =
    xhrProto && typeof xhrProto.open === 'function' ? xhrProto.open : null;
  const originalXhrSend =
    xhrProto && typeof xhrProto.send === 'function' ? xhrProto.send : null;
  const xhrMetaMap = new WeakMap<XMLHttpRequest, XhrRequestMeta>();

  if (xhrProto && originalXhrOpen && originalXhrSend) {
    xhrProto.open = function (
      this: XMLHttpRequest,
      method: string,
      url: string | URL,
      ...rest: unknown[]
    ): void {
      try {
        const rawUrl = typeof url === 'string' ? url : url instanceof URL ? url.href : String(url);
        xhrMetaMap.set(this, {
          method: String(method || 'GET').toUpperCase(),
          url: resolveUrl(rawUrl, win),
        });
      } catch {
        // Strictly read-only
      }
      return originalXhrOpen.apply(
        this,
        [method, url, ...rest] as Parameters<typeof originalXhrOpen>,
      );
    };

    xhrProto.send = function (
      this: XMLHttpRequest,
      ...args: Parameters<typeof originalXhrSend>
    ): void {
      const xhr = this;
      const meta = xhrMetaMap.get(xhr) ?? { method: 'GET', url: '' };
      let settled = false;
      let wasAborted = false;
      let hadTimeout = false;

      const cleanup = (): void => {
        try {
          xhr.removeEventListener('loadend', onLoadEnd);
          xhr.removeEventListener('abort', onAbort);
          xhr.removeEventListener('timeout', onTimeout);
        } catch {
          // Ignore cleanup errors
        }
      };

      const settle = (): void => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        decrementInFlight();
      };

      const onAbort = (): void => {
        wasAborted = true;
      };

      const onTimeout = (): void => {
        hadTimeout = true;
      };

      const onLoadEnd = (): void => {
        settle();
        if (wasAborted) {
          return;
        }
        try {
          const status = xhr.status;
          if (status === 0 || status >= 400) {
            const finalUrl = xhr.responseURL || meta.url;
            const snippet = readXhrSnippet(xhr);
            if (status === 0) {
              emitNetworkError({
                method: meta.method,
                url: finalUrl,
                status: 0,
                errorText: hadTimeout ? 'XMLHttpRequest timeout' : 'XMLHttpRequest network error',
                ...(snippet ? { responseSnippet: snippet } : {}),
                timestamp: Date.now(),
              });
            } else {
              emitNetworkError({
                method: meta.method,
                url: finalUrl,
                status,
                responseSnippet: snippet ?? '',
                timestamp: Date.now(),
              });
            }
          }
        } catch {
          // Strictly read-only
        }
      };

      try {
        xhr.addEventListener('abort', onAbort);
        xhr.addEventListener('timeout', onTimeout);
        xhr.addEventListener('loadend', onLoadEnd);
      } catch {
        // Ignore if listener registration fails
      }

      incrementInFlight();
      try {
        return originalXhrSend.apply(xhr, args);
      } catch (syncErr: unknown) {
        settle();
        throw syncErr;
      }
    };
  }

  const uninstall = (): void => {
    if (uninstalled) {
      return;
    }
    uninstalled = true;

    if (targetConsole && originalConsoleError) {
      targetConsole.error = originalConsoleError;
    }
    win.removeEventListener('error', onWindowError);
    win.removeEventListener('unhandledrejection', onUnhandledRejection);

    if (originalFetch) {
      win.fetch = originalFetch;
    }
    if (xhrProto && originalXhrOpen && originalXhrSend) {
      xhrProto.open = originalXhrOpen;
      xhrProto.send = originalXhrSend;
    }

    delete flagTarget[HOOK_FLAG];
  };

  return { uninstall };
}
