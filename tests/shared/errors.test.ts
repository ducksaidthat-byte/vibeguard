import { describe, expect, it } from 'vitest';
import type {
  CapturedConsoleError,
  CapturedNetworkError,
  ErrorBaselineEntry,
} from '../../src/shared/types';
import {
  evaluateInitialLoadErrors,
  evaluateStepErrors,
  isReactDevWarning,
  isRelevantNetworkError,
  makeConsoleSignature,
  makeNetworkSignature,
  normalizePathname,
  pathnamesMatch,
  shouldIgnoreNetworkUrl,
} from '../../src/shared/errors';

const FLOW_ORIGIN = 'http://localhost:3000';

function makeNetErr(overrides: Partial<CapturedNetworkError> = {}): CapturedNetworkError {
  return {
    method: overrides.method ?? 'GET',
    url: overrides.url ?? 'http://localhost:3000/api/items',
    status: overrides.status ?? 500,
    resourceType: overrides.resourceType,
    errorText: overrides.errorText,
    responseSnippet: overrides.responseSnippet,
    timestamp: overrides.timestamp ?? 1000,
  };
}

function makeConsoleErr(overrides: Partial<CapturedConsoleError> = {}): CapturedConsoleError {
  return {
    source: overrides.source ?? 'console.error',
    message: overrides.message ?? 'Something went wrong',
    stack: overrides.stack,
    timestamp: overrides.timestamp ?? 1000,
  };
}

describe('errors', () => {
  it('normalizes numeric, UUID, and hex path segments to :id and matches equivalent paths', () => {
    expect(normalizePathname('/')).toBe('/');
    expect(normalizePathname('')).toBe('/');
    expect(normalizePathname('/dashboard/')).toBe('/dashboard');
    expect(normalizePathname('/orders/4821')).toBe('/orders/:id');
    expect(normalizePathname('/orders/4821/items/99/')).toBe('/orders/:id/items/:id');
    expect(
      normalizePathname('/users/550e8400-e29b-41d4-a716-446655440000/profile')
    ).toBe('/users/:id/profile');
    expect(normalizePathname('/docs/507f1f77bcf86cd799439011')).toBe('/docs/:id');
    expect(normalizePathname('/api/v1/orders/4821?tab=summary#top')).toBe('/api/v1/orders/:id');

    expect(pathnamesMatch('/orders/123', '/orders/999/')).toBe(true);
    expect(
      pathnamesMatch(
        '/users/550e8400-e29b-41d4-a716-446655440000/settings',
        '/users/123e4567-e89b-12d3-a456-426614174000/settings/'
      )
    ).toBe(true);
    expect(
      pathnamesMatch('/items/507f1f77bcf86cd799439011', '/items/65a1b2c3d4e5f60718293a4b')
    ).toBe(true);
    expect(pathnamesMatch('/dashboard', '/login')).toBe(false);
    expect(pathnamesMatch('/orders/123/edit', '/orders/123')).toBe(false);
  });

  it('ignores /favicon.ico and chrome-extension:// network errors', () => {
    expect(shouldIgnoreNetworkUrl('http://localhost:3000/favicon.ico')).toBe(true);
    expect(shouldIgnoreNetworkUrl('https://preview.app/favicon.ico?v=2')).toBe(true);
    expect(shouldIgnoreNetworkUrl('/favicon.ico')).toBe(true);
    expect(shouldIgnoreNetworkUrl('chrome-extension://abcdefghijklmnop/injected.js')).toBe(true);
    expect(shouldIgnoreNetworkUrl('CHROME-EXTENSION://xyz/script.js')).toBe(true);

    expect(shouldIgnoreNetworkUrl('http://localhost:3000/api/checkout')).toBe(false);
    expect(shouldIgnoreNetworkUrl('https://xyz.supabase.co/rest/v1/orders')).toBe(false);
  });

  it('ignores React dev Warning: messages from console.error', () => {
    expect(
      isReactDevWarning('Warning: Each child in a list should have a unique "key" prop.')
    ).toBe(true);
    expect(isReactDevWarning('  warning: validateDOMNesting(...): <p> cannot appear as a descendant')).toBe(
      true
    );
    expect(
      isReactDevWarning(
        'Hydration failed because the server rendered HTML did not match the client.'
      )
    ).toBe(true);
    expect(
      isReactDevWarning(
        'A tree hydrated but some attributes of the server rendered HTML did not match the client properties.'
      )
    ).toBe(true);
    expect(
      isReactDevWarning('Text content does not match server-rendered HTML.')
    ).toBe(true);

    expect(isReactDevWarning('TypeError: Cannot read properties of undefined (reading "id")')).toBe(
      false
    );
    expect(isReactDevWarning('Checkout submission failed')).toBe(false);
  });

  it('generates deterministic network and console baseline signatures', () => {
    expect(
      makeNetworkSignature({
        method: 'get',
        url: 'http://localhost:3000/api/me',
        status: 401,
      })
    ).toBe('GET /api/me 401');

    expect(
      makeNetworkSignature({
        method: 'POST',
        url: 'http://localhost:3000/api/orders/4821/?retry=1',
        status: 422,
      })
    ).toBe('POST /api/orders/:id 422');

    const longMsg = '   Failed   to   sync\n  cart  ' + 'x'.repeat(200);
    const sig = makeConsoleSignature({ message: longMsg });
    expect(sig.length).toBe(120);
    expect(sig.startsWith('Failed to sync cart x')).toBe(true);
  });

  it('on initial startUrl load: ignores pre-step 401 and console.error, but fails on 500, status 0 network fail, or window.onerror', () => {
    // Pre-step 401, favicon 404, React warning, and regular console.error are ignored on initial load
    const clean = evaluateInitialLoadErrors(
      [
        makeNetErr({ method: 'GET', url: 'http://localhost:3000/api/me', status: 401 }),
        makeNetErr({ method: 'GET', url: 'http://localhost:3000/favicon.ico', status: 404 }),
        makeNetErr({ method: 'GET', url: 'chrome-extension://abc/x.js', status: 500 }),
      ],
      [
        makeConsoleErr({ source: 'console.error', message: 'Pre-auth session missing' }),
        makeConsoleErr({ source: 'console.error', message: 'Warning: React dev warning' }),
      ],
      FLOW_ORIGIN
    );
    expect(clean.failureCode).toBeNull();
    expect(clean.relevantNetwork).toEqual([]);
    expect(clean.relevantConsole).toEqual([]);

    // HTTP 500 fails immediately on initial load
    const server500 = makeNetErr({
      method: 'GET',
      url: 'http://localhost:3000/api/bootstrap',
      status: 500,
    });
    const res500 = evaluateInitialLoadErrors(
      [makeNetErr({ url: 'http://localhost:3000/api/me', status: 401 }), server500],
      [],
      FLOW_ORIGIN
    );
    expect(res500.failureCode).toBe('NETWORK_ERROR');
    expect(res500.relevantNetwork).toEqual([server500]);

    // Status 0 network failure fails immediately on initial load
    const connFail = makeNetErr({
      method: 'GET',
      url: 'http://localhost:3000/api/bootstrap',
      status: 0,
      errorText: 'net::ERR_CONNECTION_REFUSED',
    });
    const resConn = evaluateInitialLoadErrors([connFail], [], FLOW_ORIGIN);
    expect(resConn.failureCode).toBe('NETWORK_ERROR');
    expect(resConn.relevantNetwork).toEqual([connFail]);

    // Uncaught window.onerror and unhandledrejection fail immediately on initial load
    const runtimeErr = makeConsoleErr({
      source: 'window.onerror',
      message: 'Uncaught ReferenceError: initApp is not defined',
    });
    const resRuntime = evaluateInitialLoadErrors([], [runtimeErr], FLOW_ORIGIN);
    expect(resRuntime.failureCode).toBe('CONSOLE_ERROR');
    expect(resRuntime.relevantConsole).toEqual([runtimeErr]);

    const rejectionErr = makeConsoleErr({
      source: 'unhandledrejection',
      message: 'Unhandled promise rejection: Cannot read properties of null',
    });
    const resRejection = evaluateInitialLoadErrors([], [rejectionErr], FLOW_ORIGIN);
    expect(resRejection.failureCode).toBe('CONSOLE_ERROR');
    expect(resRejection.relevantConsole).toEqual([rejectionErr]);
  });

  it('on steps 1..N: ignores 4xx and console.error present in baseline, but fails on NEW 4xx, ANY 5xx, status 0, or uncaught exception', () => {
    const baseline: ErrorBaselineEntry[] = [
      { kind: 'network', signature: 'GET /api/me 401' },
      { kind: 'network', signature: 'GET /api/orders/:id 404' },
      { kind: 'console', signature: 'Legacy analytics warning' },
      // Even if a 500 somehow existed in baseline, 5xx must ALWAYS fail
      { kind: 'network', signature: 'POST /api/always-fail 500' },
    ];

    // Baseline 4xx, normalized baseline 4xx, ignored URLs, React warning, and baseline console.error -> pass
    const ignored = evaluateStepErrors(
      [
        makeNetErr({ method: 'GET', url: 'http://localhost:3000/api/me', status: 401 }),
        makeNetErr({ method: 'GET', url: 'http://localhost:3000/api/orders/9912', status: 404 }),
        makeNetErr({ method: 'GET', url: 'http://localhost:3000/favicon.ico', status: 404 }),
        makeNetErr({ method: 'GET', url: 'chrome-extension://xyz/test.js', status: 500 }),
      ],
      [
        makeConsoleErr({ source: 'console.error', message: '  Legacy   analytics warning  ' }),
        makeConsoleErr({
          source: 'console.error',
          message: 'Warning: Each child in a list should have a unique "key" prop.',
        }),
      ],
      baseline,
      FLOW_ORIGIN
    );
    expect(ignored.failureCode).toBeNull();
    expect(ignored.relevantNetwork).toEqual([]);
    expect(ignored.relevantConsole).toEqual([]);

    // NEW 4xx fails
    const new400 = makeNetErr({
      method: 'POST',
      url: 'http://localhost:3000/api/checkout',
      status: 400,
    });
    const resNew400 = evaluateStepErrors([new400], [], baseline, FLOW_ORIGIN);
    expect(resNew400.failureCode).toBe('NETWORK_ERROR');
    expect(resNew400.relevantNetwork).toEqual([new400]);

    // ANY 5xx fails (even if matching baseline signature)
    const any500 = makeNetErr({
      method: 'POST',
      url: 'http://localhost:3000/api/always-fail',
      status: 500,
    });
    const resAny500 = evaluateStepErrors([any500], [], baseline, FLOW_ORIGIN);
    expect(resAny500.failureCode).toBe('NETWORK_ERROR');
    expect(resAny500.relevantNetwork).toEqual([any500]);

    // Status 0 fails
    const statusZero = makeNetErr({
      method: 'POST',
      url: 'http://localhost:3000/api/checkout',
      status: 0,
      errorText: 'Failed to fetch',
    });
    const resZero = evaluateStepErrors([statusZero], [], baseline, FLOW_ORIGIN);
    expect(resZero.failureCode).toBe('NETWORK_ERROR');
    expect(resZero.relevantNetwork).toEqual([statusZero]);

    // Uncaught exception fails
    const uncaught = makeConsoleErr({
      source: 'window.onerror',
      message: 'TypeError: cart.total is not a function',
    });
    const resUncaught = evaluateStepErrors([], [uncaught], baseline, FLOW_ORIGIN);
    expect(resUncaught.failureCode).toBe('CONSOLE_ERROR');
    expect(resUncaught.relevantConsole).toEqual([uncaught]);

    // NEW non-warning console.error fails
    const newConsole = makeConsoleErr({
      source: 'console.error',
      message: 'Failed to compute shipping fee',
    });
    const resNewConsole = evaluateStepErrors([], [newConsole], baseline, FLOW_ORIGIN);
    expect(resNewConsole.failureCode).toBe('CONSOLE_ERROR');
    expect(resNewConsole.relevantConsole).toEqual([newConsole]);
  });

  it('captures external BaaS fetch/XHR 4xx/5xx (e.g. supabase.co) as relevant API failures', () => {
    const supabase401 = makeNetErr({
      method: 'POST',
      url: 'https://demo-project.supabase.co/rest/v1/orders',
      status: 401,
      responseSnippet: '{"message":"JWT expired"}',
    });
    const supabase500 = makeNetErr({
      method: 'POST',
      url: 'https://demo-project.supabase.co/functions/v1/checkout',
      status: 500,
      responseSnippet: '{"error":"Internal error"}',
    });

    const stepRes = evaluateStepErrors([supabase401], [], [], FLOW_ORIGIN);
    expect(stepRes.failureCode).toBe('NETWORK_ERROR');
    expect(stepRes.relevantNetwork).toEqual([supabase401]);

    const initRes = evaluateInitialLoadErrors([supabase500], [], FLOW_ORIGIN);
    expect(initRes.failureCode).toBe('NETWORK_ERROR');
    expect(initRes.relevantNetwork).toEqual([supabase500]);
  });

  it('returns NETWORK_ERROR over CONSOLE_ERROR when both occur on the same step', () => {
    const netErr = makeNetErr({
      method: 'POST',
      url: 'http://localhost:3000/api/checkout',
      status: 500,
    });
    const conErr = makeConsoleErr({
      source: 'window.onerror',
      message: 'TypeError: Cannot read properties of undefined',
    });

    const res = evaluateStepErrors([netErr], [conErr], [], FLOW_ORIGIN);
    expect(res.failureCode).toBe('NETWORK_ERROR');
    expect(res.relevantNetwork).toEqual([netErr]);
    expect(res.relevantConsole).toEqual([conErr]);
  });

  it('ignores third-party non-API resources (image/font/ping/etc.) and ERR_ABORTED/ERR_BLOCKED_BY_CLIENT while keeping external API and same-origin errors', () => {
    const thirdPartyNoise: CapturedNetworkError[] = [
      makeNetErr({
        url: 'https://cdn.example.com/avatar.png',
        status: 404,
        resourceType: 'image',
      }),
      makeNetErr({
        url: 'https://fonts.gstatic.com/s/inter/v13/inter.woff2',
        status: 404,
        resourceType: 'font',
      }),
      makeNetErr({
        url: 'https://analytics.example.com/collect',
        status: 500,
        resourceType: 'ping',
      }),
      makeNetErr({
        url: 'https://cdn.example.com/widget.css',
        status: 503,
        resourceType: 'stylesheet',
      }),
      makeNetErr({
        url: 'https://tracker.example.com/pixel.js',
        status: 0,
        resourceType: 'script',
        errorText: 'net::ERR_BLOCKED_BY_CLIENT',
      }),
      makeNetErr({
        url: 'https://telemetry.example.com/beacon',
        status: 400,
        resourceType: 'beacon',
      }),
      makeNetErr({
        url: 'https://reports.example.com/csp',
        status: 500,
        resourceType: 'csp_report',
      }),
      makeNetErr({
        url: 'http://localhost:3000/api/search',
        status: 0,
        resourceType: 'xmlhttprequest',
        errorText: 'net::ERR_ABORTED',
      }),
      makeNetErr({
        url: 'http://localhost:3000/api/analytics',
        status: 0,
        resourceType: 'xmlhttprequest',
        errorText: 'net::ERR_BLOCKED_BY_CLIENT',
      }),
    ];

    for (const err of thirdPartyNoise) {
      expect(isRelevantNetworkError(err, FLOW_ORIGIN), `${err.url} (${err.resourceType})`).toBe(
        false
      );
    }

    const initClean = evaluateInitialLoadErrors(thirdPartyNoise, [], FLOW_ORIGIN);
    expect(initClean.failureCode).toBeNull();
    expect(initClean.relevantNetwork).toEqual([]);

    const stepClean = evaluateStepErrors(thirdPartyNoise, [], [], FLOW_ORIGIN);
    expect(stepClean.failureCode).toBeNull();
    expect(stepClean.relevantNetwork).toEqual([]);

    // External BaaS xmlhttprequest/fetch (and undefined resourceType from page-hook) still fail
    const supabaseXhr401 = makeNetErr({
      method: 'POST',
      url: 'https://demo.supabase.co/rest/v1/orders',
      status: 401,
      resourceType: 'xmlhttprequest',
    });
    const supabaseFetch500 = makeNetErr({
      method: 'POST',
      url: 'https://demo.supabase.co/functions/v1/checkout',
      status: 500,
      resourceType: 'fetch',
    });
    const supabaseHook500 = makeNetErr({
      method: 'POST',
      url: 'https://demo.supabase.co/rest/v1/cart',
      status: 500,
    });

    // Same-origin non-API resource errors (e.g. broken local bundle script/image) still fail
    const sameOriginScript500 = makeNetErr({
      url: 'http://localhost:3000/assets/app.js',
      status: 500,
      resourceType: 'script',
    });
    const sameOriginImage404 = makeNetErr({
      url: 'http://localhost:3000/images/logo.png',
      status: 404,
      resourceType: 'image',
    });

    expect(isRelevantNetworkError(supabaseXhr401, FLOW_ORIGIN)).toBe(true);
    expect(isRelevantNetworkError(supabaseFetch500, FLOW_ORIGIN)).toBe(true);
    expect(isRelevantNetworkError(supabaseHook500, FLOW_ORIGIN)).toBe(true);
    expect(isRelevantNetworkError(sameOriginScript500, FLOW_ORIGIN)).toBe(true);
    expect(isRelevantNetworkError(sameOriginImage404, FLOW_ORIGIN)).toBe(true);

    const stepApiFail = evaluateStepErrors(
      [...thirdPartyNoise, supabaseXhr401, sameOriginImage404],
      [],
      [],
      FLOW_ORIGIN
    );
    expect(stepApiFail.failureCode).toBe('NETWORK_ERROR');
    expect(stepApiFail.relevantNetwork).toEqual([supabaseXhr401, sameOriginImage404]);

    const initApiFail = evaluateInitialLoadErrors(
      [...thirdPartyNoise, supabaseFetch500, sameOriginScript500],
      [],
      FLOW_ORIGIN
    );
    expect(initApiFail.failureCode).toBe('NETWORK_ERROR');
    expect(initApiFail.relevantNetwork).toEqual([supabaseFetch500, sameOriginScript500]);
  });
});
