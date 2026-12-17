import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PAGE_HOOK_SOURCE, type PageHookMessage } from '../../src/shared/types';
import {
  HOOK_FLAG,
  MAX_SNIPPET_LENGTH,
  installPageHook,
} from '../../src/page-hook/installHook';

/**
 * Minimal EventTarget-based XMLHttpRequest fake so tests can deterministically
 * control async lifecycle, status, responseText, and consumer handlers without
 * relying on real sockets in jsdom.
 */
class FakeXMLHttpRequest extends EventTarget {
  static instances: FakeXMLHttpRequest[] = [];

  method = '';
  url = '';
  status = 0;
  responseText = '';
  responseURL = '';
  responseType: XMLHttpRequestResponseType = '';
  response: unknown = null;
  readyState = 0;

  onload: ((this: XMLHttpRequest, ev: ProgressEvent) => unknown) | null = null;
  onreadystatechange: ((this: XMLHttpRequest, ev: Event) => unknown) | null = null;

  constructor() {
    super();
    FakeXMLHttpRequest.instances.push(this);
  }

  open(method: string, url: string | URL): void {
    this.method = method;
    this.url = typeof url === 'string' ? url : url.href;
    this.readyState = 1;
  }

  send(_body?: Document | XMLHttpRequestBodyInit | null): void {
    this.readyState = 2;
  }

  complete(opts: { status: number; responseText?: string; responseURL?: string }): void {
    this.status = opts.status;
    this.responseText = opts.responseText ?? '';
    this.responseURL = opts.responseURL ?? '';
    this.readyState = 4;

    const readyEvt = new Event('readystatechange');
    if (this.onreadystatechange) {
      this.onreadystatechange.call(this as unknown as XMLHttpRequest, readyEvt);
    }
    this.dispatchEvent(readyEvt);

    if (opts.status === 0) {
      this.dispatchEvent(new Event('error'));
    } else {
      const loadEvt = new Event('load') as ProgressEvent;
      if (this.onload) {
        this.onload.call(this as unknown as XMLHttpRequest, loadEvt);
      }
      this.dispatchEvent(loadEvt);
    }

    this.dispatchEvent(new Event('loadend'));
  }
}

async function flushAsync(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('MAIN world page hook', () => {
  let originalFetch: typeof window.fetch;
  let originalXHR: typeof window.XMLHttpRequest;
  let originalConsoleError: typeof console.error;
  let postMessageSpy: ReturnType<typeof vi.spyOn>;
  let postedMessages: PageHookMessage[];
  let uninstallFn: (() => void) | null = null;

  beforeEach(() => {
    FakeXMLHttpRequest.instances = [];
    originalFetch = window.fetch;
    originalXHR = window.XMLHttpRequest;
    originalConsoleError = window.console.error;
    postedMessages = [];

    window.XMLHttpRequest = FakeXMLHttpRequest as unknown as typeof XMLHttpRequest;
    postMessageSpy = vi.spyOn(window, 'postMessage').mockImplementation((message: unknown) => {
      if (
        message &&
        typeof message === 'object' &&
        (message as { source?: unknown }).source === PAGE_HOOK_SOURCE
      ) {
        postedMessages.push(message as PageHookMessage);
      }
    });
  });

  afterEach(() => {
    if (uninstallFn) {
      uninstallFn();
      uninstallFn = null;
    }
    delete (window as unknown as Record<string, unknown>)[HOOK_FLAG];
    window.fetch = originalFetch;
    window.XMLHttpRequest = originalXHR;
    window.console.error = originalConsoleError;
    postMessageSpy.mockRestore();
  });

  it('is idempotent when installed twice on the same window (never double-emits errors)', () => {
    const consoleSpy = vi.fn().mockReturnValue('orig-ret');
    const fetchSpy = vi.fn().mockResolvedValue(new Response('ok', { status: 200 }));
    window.console.error = consoleSpy;
    window.fetch = fetchSpy as unknown as typeof window.fetch;
    const origXhrOpen = window.XMLHttpRequest.prototype.open;
    const origXhrSend = window.XMLHttpRequest.prototype.send;

    const first = installPageHook(window);
    uninstallFn = first.uninstall;
    expect((window as unknown as Record<string, unknown>)[HOOK_FLAG]).toBe(true);

    // Second install must be a no-op and its uninstall must not tear down the first install
    const second = installPageHook(window);
    second.uninstall();
    expect((window as unknown as Record<string, unknown>)[HOOK_FLAG]).toBe(true);

    window.console.error('Boom once');

    const consoleEvents = postedMessages.filter((m) => m.type === 'console_error');
    expect(consoleEvents).toHaveLength(1);
    expect(consoleSpy).toHaveBeenCalledTimes(1);

    // First uninstall restores all wrapped originals and clears HOOK_FLAG
    first.uninstall();
    uninstallFn = null;
    expect((window as unknown as Record<string, unknown>)[HOOK_FLAG]).toBeUndefined();
    expect(window.console.error).toBe(consoleSpy);
    expect(window.fetch).toBe(fetchSpy);
    expect(window.XMLHttpRequest.prototype.open).toBe(origXhrOpen);
    expect(window.XMLHttpRequest.prototype.send).toBe(origXhrSend);

    postedMessages.length = 0;
    window.console.error('After uninstall');
    window.dispatchEvent(new ErrorEvent('error', { message: 'after uninstall' }));
    expect(postedMessages).toHaveLength(0);
    expect(consoleSpy).toHaveBeenCalledTimes(2);

    // Re-installing after uninstall works cleanly
    const reinstalled = installPageHook(window);
    uninstallFn = reinstalled.uninstall;
    window.console.error('After reinstall');
    expect(postedMessages.filter((m) => m.type === 'console_error')).toHaveLength(1);
  });

  it('captures console.error, window error events, and unhandledrejection without swallowing originals', () => {
    const origReturn = Symbol('console-ret');
    const origConsole = vi.fn().mockReturnValue(origReturn);
    window.console.error = origConsole;

    const hostErrorListener = vi.fn();
    const hostRejectionListener = vi.fn();
    window.addEventListener('error', hostErrorListener);
    window.addEventListener('unhandledrejection', hostRejectionListener);

    try {
      const handle = installPageHook(window);
      uninstallFn = handle.uninstall;

      // 1. console.error with Error + circular object
      const circular: Record<string, unknown> = { step: 'checkout' };
      circular.self = circular;
      const errObj = new TypeError('Cannot read checkout total');

      const ret = window.console.error('Checkout failed:', errObj, circular);
      expect(ret).toBe(origReturn);
      expect(origConsole).toHaveBeenCalledTimes(1);
      expect(origConsole).toHaveBeenCalledWith('Checkout failed:', errObj, circular);

      // 2. window error event
      const runtimeErr = new ReferenceError('cartTotal is not defined');
      const errorEvent = new ErrorEvent('error', {
        message: 'Uncaught ReferenceError: cartTotal is not defined',
        error: runtimeErr,
        cancelable: true,
      });
      window.dispatchEvent(errorEvent);
      expect(hostErrorListener).toHaveBeenCalledTimes(1);
      expect(errorEvent.defaultPrevented).toBe(false);

      // 3. unhandledrejection event (Event fallback for jsdom without PromiseRejectionEvent)
      const rejectionErr = new Error('Async payment crashed');
      const rejectionEvent = Object.assign(new Event('unhandledrejection', { cancelable: true }), {
        reason: rejectionErr,
        promise: Promise.resolve(),
      });
      window.dispatchEvent(rejectionEvent);
      expect(hostRejectionListener).toHaveBeenCalledTimes(1);
      expect(rejectionEvent.defaultPrevented).toBe(false);

      const consoleMsgs = postedMessages.filter(
        (m): m is Extract<PageHookMessage, { type: 'console_error' }> =>
          m.type === 'console_error',
      );
      expect(consoleMsgs).toHaveLength(3);

      expect(consoleMsgs[0].error.source).toBe('console.error');
      expect(consoleMsgs[0].error.message).toContain('Checkout failed:');
      expect(consoleMsgs[0].error.message).toContain('Cannot read checkout total');
      expect(consoleMsgs[0].error.message).toContain('[Circular]');
      expect(consoleMsgs[0].error.stack).toContain('Cannot read checkout total');

      expect(consoleMsgs[1].error.source).toBe('window.onerror');
      expect(consoleMsgs[1].error.message).toContain('cartTotal is not defined');
      expect(consoleMsgs[1].error.stack).toContain('cartTotal is not defined');

      expect(consoleMsgs[2].error.source).toBe('unhandledrejection');
      expect(consoleMsgs[2].error.message).toContain('Async payment crashed');
      expect(consoleMsgs[2].error.stack).toContain('Async payment crashed');
    } finally {
      window.removeEventListener('error', hostErrorListener);
      window.removeEventListener('unhandledrejection', hostRejectionListener);
    }
  });

  it('captures failed fetch (>=400) body snippet truncated to 500 chars via response.clone() while allowing host app to still call response.json() cleanly', async () => {
    const longDetail = 'X'.repeat(800);
    const payload = { error: 'Internal Server Error', detail: longDetail };
    const rawBody = JSON.stringify(payload);
    expect(rawBody.length).toBeGreaterThan(MAX_SNIPPET_LENGTH);

    const mockFetch = vi.fn().mockImplementation((input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/ok')) {
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      }
      return Promise.resolve(
        new Response(rawBody, {
          status: 500,
          headers: { 'content-type': 'application/json' },
        }),
      );
    });
    window.fetch = mockFetch as unknown as typeof window.fetch;

    const handle = installPageHook(window);
    uninstallFn = handle.uninstall;

    // 200 OK response should not emit network_error and host reads json cleanly
    const okRes = await window.fetch('/api/ok');
    expect(await okRes.json()).toEqual({ ok: true });

    // 500 error response: host app must still read response.json() without throwing
    const failRes = await window.fetch('/api/checkout', { method: 'post' });
    expect(failRes.status).toBe(500);
    expect(failRes.bodyUsed).toBe(false);

    const hostParsed = await failRes.json();
    expect(hostParsed).toEqual(payload);

    await flushAsync();

    const networkErrors = postedMessages.filter(
      (m): m is Extract<PageHookMessage, { type: 'network_error' }> =>
        m.type === 'network_error',
    );
    expect(networkErrors).toHaveLength(1);
    expect(networkErrors[0].error.method).toBe('POST');
    expect(networkErrors[0].error.status).toBe(500);
    expect(networkErrors[0].error.url).toContain('/api/checkout');
    expect(networkErrors[0].error.responseSnippet).toBe(rawBody.slice(0, MAX_SNIPPET_LENGTH));
    expect(networkErrors[0].error.responseSnippet?.length).toBe(MAX_SNIPPET_LENGTH);
  });

  it('captures rejected fetch (network failure) with status 0 and rethrows the original error to the host app', async () => {
    const networkFailure = new TypeError('Failed to fetch');
    window.fetch = vi.fn().mockRejectedValue(networkFailure) as unknown as typeof window.fetch;

    const handle = installPageHook(window);
    uninstallFn = handle.uninstall;

    await expect(
      window.fetch('https://api.example.com/v1/orders', { method: 'DELETE' }),
    ).rejects.toBe(networkFailure);

    const networkErrors = postedMessages.filter(
      (m): m is Extract<PageHookMessage, { type: 'network_error' }> =>
        m.type === 'network_error',
    );
    expect(networkErrors).toHaveLength(1);
    expect(networkErrors[0].error.method).toBe('DELETE');
    expect(networkErrors[0].error.url).toBe('https://api.example.com/v1/orders');
    expect(networkErrors[0].error.status).toBe(0);
    expect(networkErrors[0].error.errorText).toContain('Failed to fetch');
  });

  it('ignores aborted fetch requests (AbortController.abort) while decrementing inFlight to 0 and rethrowing original error', async () => {
    const abortMockFetch = vi.fn().mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const signal =
        init?.signal ??
        (typeof input === 'object' && input !== null && 'signal' in input
          ? (input as Request).signal
          : undefined);
      return new Promise<Response>((_resolve, reject) => {
        if (!signal) {
          reject(new Error('missing signal'));
          return;
        }
        const onAbort = () => {
          const reason =
            signal.reason !== undefined
              ? signal.reason
              : new DOMException('The operation was aborted.', 'AbortError');
          reject(reason);
        };
        if (signal.aborted) {
          onAbort();
        } else {
          signal.addEventListener('abort', onAbort, { once: true });
        }
      });
    });
    window.fetch = abortMockFetch as unknown as typeof window.fetch;

    const handle = installPageHook(window);
    uninstallFn = handle.uninstall;

    // 1. Standard AbortController.abort() with init.signal (DOMException AbortError)
    const controller1 = new AbortController();
    const abortErr1 = new DOMException('Aborted by unmount', 'AbortError');
    const p1 = window.fetch('/api/search?q=1', { signal: controller1.signal });
    controller1.abort(abortErr1);
    await expect(p1).rejects.toBe(abortErr1);

    // 2. AbortController.abort() with custom non-AbortError reason on init.signal
    const controller2 = new AbortController();
    const customReason = new Error('route-changed');
    const p2 = window.fetch('/api/search?q=2', { signal: controller2.signal });
    controller2.abort(customReason);
    await expect(p2).rejects.toBe(customReason);

    // 3. AbortController.abort() attached to a Request instance
    const controller3 = new AbortController();
    const req = new Request('http://localhost/api/search?q=3');
    Object.defineProperty(req, 'signal', { value: controller3.signal, configurable: true });
    const abortErr3 = new DOMException('Request aborted', 'AbortError');
    const p3 = window.fetch(req);
    controller3.abort(abortErr3);
    await expect(p3).rejects.toBe(abortErr3);

    // 4. Rejecting with an AbortError even when no signal was passed
    const standaloneAbortErr = new DOMException('Operation aborted', 'AbortError');
    abortMockFetch.mockRejectedValueOnce(standaloneAbortErr);
    await expect(window.fetch('/api/search?q=4')).rejects.toBe(standaloneAbortErr);

    const networkErrors = postedMessages.filter((m) => m.type === 'network_error');
    expect(networkErrors).toHaveLength(0);

    const inFlightCounts = postedMessages
      .filter(
        (m): m is Extract<PageHookMessage, { type: 'inflight_count' }> =>
          m.type === 'inflight_count',
      )
      .map((m) => m.count);
    expect(inFlightCounts).toEqual([1, 0, 1, 0, 1, 0, 1, 0]);
  });

  it('tracks inFlightRequests count accurately across concurrent fetch and XHR calls and emits inflight_count updates', async () => {
    let resolveFetch1!: (res: Response) => void;
    let rejectFetch2!: (err: Error) => void;

    const fetch1Promise = new Promise<Response>((resolve) => {
      resolveFetch1 = resolve;
    });
    const fetch2Promise = new Promise<Response>((_, reject) => {
      rejectFetch2 = reject;
    });

    const mockFetch = vi
      .fn()
      .mockReturnValueOnce(fetch1Promise)
      .mockReturnValueOnce(fetch2Promise);
    window.fetch = mockFetch as unknown as typeof window.fetch;

    const handle = installPageHook(window);
    uninstallFn = handle.uninstall;

    const p1 = window.fetch('/api/one');
    const xhr = new window.XMLHttpRequest();
    xhr.open('GET', '/api/two');
    xhr.send();
    const p2 = window.fetch('/api/three').catch(() => null);

    // 3 in flight: fetch1, xhr, fetch2
    resolveFetch1(new Response('ok', { status: 200 }));
    await p1;

    // Complete XHR
    (xhr as unknown as FakeXMLHttpRequest).complete({ status: 200, responseText: 'done' });

    // Reject fetch2
    rejectFetch2(new Error('offline'));
    await p2;

    const counts = postedMessages
      .filter(
        (m): m is Extract<PageHookMessage, { type: 'inflight_count' }> =>
          m.type === 'inflight_count',
      )
      .map((m) => m.count);

    expect(counts).toEqual([1, 2, 3, 2, 1, 0]);
  });

  it('captures XMLHttpRequest status >= 400 responseText snippet truncated to 500 chars and status 0 failures without overwriting consumer handlers', () => {
    const handle = installPageHook(window);
    uninstallFn = handle.uninstall;

    // 1. Failing XHR (502) with consumer onload + onreadystatechange
    const longErrBody = 'ERR_BODY_' + 'Z'.repeat(700);
    const xhrFail = new window.XMLHttpRequest();
    const consumerOnLoad = vi.fn();
    const consumerOnReadyStateChange = vi.fn();
    xhrFail.onload = consumerOnLoad;
    xhrFail.onreadystatechange = consumerOnReadyStateChange;
    xhrFail.open('put', '/api/profile');
    xhrFail.send('{"name":"Test"}');

    (xhrFail as unknown as FakeXMLHttpRequest).complete({
      status: 502,
      responseText: longErrBody,
      responseURL: 'http://localhost:3000/api/profile',
    });

    expect(consumerOnLoad).toHaveBeenCalledTimes(1);
    expect(consumerOnReadyStateChange).toHaveBeenCalledTimes(1);

    // 2. Network-failed XHR (status 0)
    const xhrNetErr = new window.XMLHttpRequest();
    xhrNetErr.open('POST', '/api/unreachable');
    xhrNetErr.send();
    (xhrNetErr as unknown as FakeXMLHttpRequest).complete({ status: 0 });

    // 3. Successful XHR (200) must not emit network_error
    const xhrOk = new window.XMLHttpRequest();
    xhrOk.open('GET', '/api/health');
    xhrOk.send();
    (xhrOk as unknown as FakeXMLHttpRequest).complete({ status: 200, responseText: '{"ok":true}' });

    const networkErrors = postedMessages.filter(
      (m): m is Extract<PageHookMessage, { type: 'network_error' }> =>
        m.type === 'network_error',
    );
    expect(networkErrors).toHaveLength(2);

    expect(networkErrors[0].error.method).toBe('PUT');
    expect(networkErrors[0].error.url).toBe('http://localhost:3000/api/profile');
    expect(networkErrors[0].error.status).toBe(502);
    expect(networkErrors[0].error.responseSnippet).toBe(
      longErrBody.slice(0, MAX_SNIPPET_LENGTH),
    );
    expect(networkErrors[0].error.responseSnippet?.length).toBe(MAX_SNIPPET_LENGTH);

    expect(networkErrors[1].error.method).toBe('POST');
    expect(networkErrors[1].error.url).toContain('/api/unreachable');
    expect(networkErrors[1].error.status).toBe(0);
    expect(networkErrors[1].error.errorText).toBeTruthy();
  });
});
