import { pathnamesMatch } from '../shared/errors';
import { isElementDisabled, isElementVisible, resolveLocator } from '../shared/locator';
import type { LocatorBundle, RecordedStep, StepExecutionResult } from '../shared/types';
import { PILL_HOST_ID } from './pill';

const DEFAULT_TIMEOUT_MS = 5000;
const DEFAULT_POLL_INTERVAL_MS = 150;
const DEFAULT_SETTLE_MIN_MS = 600;
const DEFAULT_SETTLE_MAX_MS = 3000;
const SETTLE_POLL_INTERVAL_MS = 50;
const URL_POLL_INTERVAL_MS = 100;

const SKIP_VISIBLE_TEXT_TAGS = new Set(['script', 'style', 'noscript', 'template']);
const BLOCK_TEXT_TAGS = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'br',
  'dd',
  'div',
  'dl',
  'dt',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'form',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'li',
  'main',
  'nav',
  'ol',
  'p',
  'pre',
  'section',
  'table',
  'td',
  'th',
  'tr',
  'ul',
]);

export interface WaitForSettleOptions {
  minMs?: number;
  maxMs?: number;
  getInFlightCount?: () => number;
  pollIntervalMs?: number;
}

export interface ExecuteStepOptions {
  timeoutMs?: number;
  settleMinMs?: number;
  settleMaxMs?: number;
  getInFlightCount?: () => number;
  flowOrigin?: string;
  root?: Document | ParentNode;
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function safeScrollIntoView(el: HTMLElement): void {
  try {
    if (typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' as ScrollBehavior });
    }
  } catch {
    try {
      el.scrollIntoView?.({ block: 'center' });
    } catch {
      // jsdom or detached element fallback
    }
  }
}

export function setControlledInputValue(
  el: HTMLInputElement | HTMLTextAreaElement,
  value: string
): void {
  const isTextArea = el.tagName.toLowerCase() === 'textarea';
  const view = el.ownerDocument?.defaultView;
  const proto = isTextArea
    ? (view?.HTMLTextAreaElement ?? HTMLTextAreaElement).prototype
    : (view?.HTMLInputElement ?? HTMLInputElement).prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');

  if (descriptor && typeof descriptor.set === 'function') {
    descriptor.set.call(el, value);
  } else {
    el.value = value;
  }

  el.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
  el.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
}

function setControlledSelectValue(selectEl: HTMLSelectElement, value: string): void {
  const options = Array.from(selectEl.options);
  let targetValue = value;

  const hasExactValue = options.some((opt) => opt.value === value);
  if (!hasExactValue) {
    const normalizedTarget = normalizeWhitespace(value).toLowerCase();
    const byText = options.find(
      (opt) => normalizeWhitespace(opt.textContent ?? '').toLowerCase() === normalizedTarget
    );
    if (byText) {
      targetValue = byText.value;
    }
  }

  const view = selectEl.ownerDocument?.defaultView;
  const proto = (view?.HTMLSelectElement ?? HTMLSelectElement).prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  if (descriptor && typeof descriptor.set === 'function') {
    descriptor.set.call(selectEl, targetValue);
  } else {
    selectEl.value = targetValue;
  }

  selectEl.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
  selectEl.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
}

export async function waitForSettle(opts: WaitForSettleOptions = {}): Promise<void> {
  const minMs = Math.max(0, opts.minMs ?? DEFAULT_SETTLE_MIN_MS);
  const maxMs = Math.max(minMs, opts.maxMs ?? DEFAULT_SETTLE_MAX_MS);
  const pollIntervalMs = Math.max(10, opts.pollIntervalMs ?? SETTLE_POLL_INTERVAL_MS);

  const startedAt = Date.now();
  if (minMs > 0) {
    await sleep(minMs);
  }

  if (!opts.getInFlightCount) {
    return;
  }

  while (opts.getInFlightCount() > 0) {
    const elapsed = Date.now() - startedAt;
    const remaining = maxMs - elapsed;
    if (remaining <= 0) {
      break;
    }
    await sleep(Math.min(pollIntervalMs, remaining));
  }
}

function pollWithObserver<T>(
  check: () => T | null,
  timeoutMs: number,
  root: Document | ParentNode
): Promise<T | null> {
  const immediate = check();
  if (immediate !== null) {
    return Promise.resolve(immediate);
  }

  if (timeoutMs <= 0) {
    return Promise.resolve(null);
  }

  return new Promise<T | null>((resolve) => {
    let finished = false;
    let observer: MutationObserver | null = null;
    let intervalId: ReturnType<typeof setInterval> | null = null;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    const finish = (value: T | null): void => {
      if (finished) {
        return;
      }
      finished = true;
      observer?.disconnect();
      if (intervalId !== null) {
        clearInterval(intervalId);
      }
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
      }
      resolve(value);
    };

    const runCheck = (): void => {
      try {
        const result = check();
        if (result !== null) {
          finish(result);
        }
      } catch {
        // Keep polling on transient DOM errors
      }
    };

    const observeTarget =
      root instanceof Document ? root.documentElement ?? root.body : root;

    if (typeof MutationObserver !== 'undefined' && observeTarget instanceof Node) {
      observer = new MutationObserver(() => {
        runCheck();
      });
      try {
        observer.observe(observeTarget, {
          childList: true,
          subtree: true,
          attributes: true,
          characterData: true,
        });
      } catch {
        // Fallback to interval polling only
      }
    }

    intervalId = setInterval(runCheck, DEFAULT_POLL_INTERVAL_MS);
    timeoutId = setTimeout(() => {
      runCheck();
      finish(null);
    }, timeoutMs);
  });
}

function isSubtreeHidden(el: Element): boolean {
  const tag = el.tagName.toLowerCase();
  if (SKIP_VISIBLE_TEXT_TAGS.has(tag)) {
    return true;
  }
  if (el.id === PILL_HOST_ID || el.hasAttribute('data-vibeguard-ui')) {
    return true;
  }
  if (el.hasAttribute('hidden') || (el as HTMLElement).hidden === true) {
    return true;
  }
  if (tag === 'input' && (el.getAttribute('type') ?? '').toLowerCase() === 'hidden') {
    return true;
  }

  const inlineStyle = (el as HTMLElement).style;
  const view = el.ownerDocument?.defaultView ?? window;
  let computed: CSSStyleDeclaration | null = null;
  try {
    computed = view ? view.getComputedStyle(el) : null;
  } catch {
    computed = null;
  }

  const display = computed?.display || inlineStyle?.display || '';
  if (display === 'none') {
    return true;
  }
  const visibility = computed?.visibility || inlineStyle?.visibility || '';
  if (visibility === 'hidden' || visibility === 'collapse') {
    return true;
  }
  const opacity = computed?.opacity || inlineStyle?.opacity || '';
  if (opacity !== '' && !Number.isNaN(Number(opacity)) && Number(opacity) === 0) {
    return true;
  }

  return false;
}

function isTextParentVisible(parent: Element | null): boolean {
  if (!parent) {
    return true;
  }
  const view = parent.ownerDocument?.defaultView ?? window;
  try {
    if (view?.getComputedStyle(parent)?.display === 'contents') {
      return true;
    }
  } catch {
    // ignore
  }
  return isElementVisible(parent);
}

function collectVisibleDomText(node: Node): string {
  if (node.nodeType === 3) {
    const raw = node.nodeValue ?? '';
    if (!raw) {
      return '';
    }
    if (!isTextParentVisible(node.parentElement)) {
      return '';
    }
    return raw.trim() ? raw : ' ';
  }
  if (node.nodeType !== 1) {
    return '';
  }

  const el = node as Element;
  if (isSubtreeHidden(el)) {
    return '';
  }

  const parts: string[] = [];
  for (const child of Array.from(el.childNodes)) {
    parts.push(collectVisibleDomText(child));
  }
  const joined = parts.join('');
  if (BLOCK_TEXT_TAGS.has(el.tagName.toLowerCase())) {
    return ` ${joined} `;
  }
  return joined;
}

function hasVisibleExpectedText(
  expectedText: string,
  root: Document | ParentNode,
  locator?: LocatorBundle
): { matched: boolean; matchedStrategy: string | null } {
  const normalizedExpected = normalizeWhitespace(expectedText);
  if (!normalizedExpected) {
    return { matched: true, matchedStrategy: 'empty' };
  }

  // First try scoped locator if available
  if (locator) {
    const resolved = resolveLocator(locator, root);
    if (resolved.element && isElementVisible(resolved.element)) {
      const scopedText = normalizeWhitespace(collectVisibleDomText(resolved.element));
      if (scopedText.includes(normalizedExpected)) {
        return { matched: true, matchedStrategy: resolved.matchedStrategy };
      }
    }
  }

  // Then check visible page text across body/root
  const container: Node | null =
    root instanceof Document ? root.body ?? root.documentElement : root;
  if (!container) {
    return { matched: false, matchedStrategy: null };
  }

  const pageText = normalizeWhitespace(collectVisibleDomText(container));
  if (pageText.includes(normalizedExpected)) {
    return { matched: true, matchedStrategy: 'bodyText' };
  }

  return { matched: false, matchedStrategy: null };
}

function waitForExpectedPathname(
  expectedPathname: string,
  timeoutMs: number,
  flowOrigin?: string
): Promise<{ ok: boolean; externalRedirect: boolean }> {
  const check = (): { ok: boolean; externalRedirect: boolean } | null => {
    if (flowOrigin && window.location.origin !== flowOrigin) {
      return { ok: false, externalRedirect: true };
    }
    if (pathnamesMatch(expectedPathname, window.location.pathname)) {
      return { ok: true, externalRedirect: false };
    }
    return null;
  };

  const immediate = check();
  if (immediate) {
    return Promise.resolve(immediate);
  }

  if (timeoutMs <= 0) {
    return Promise.resolve({ ok: false, externalRedirect: false });
  }

  return new Promise((resolve) => {
    let finished = false;
    let intervalId: ReturnType<typeof setInterval> | null = null;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    const finish = (outcome: { ok: boolean; externalRedirect: boolean }): void => {
      if (finished) {
        return;
      }
      finished = true;
      window.removeEventListener('popstate', runCheck);
      window.removeEventListener('hashchange', runCheck);
      if (intervalId !== null) {
        clearInterval(intervalId);
      }
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
      }
      resolve(outcome);
    };

    const runCheck = (): void => {
      const outcome = check();
      if (outcome) {
        finish(outcome);
      }
    };

    window.addEventListener('popstate', runCheck);
    window.addEventListener('hashchange', runCheck);
    intervalId = setInterval(runCheck, URL_POLL_INTERVAL_MS);
    timeoutId = setTimeout(() => {
      const lastCheck = check();
      finish(lastCheck ?? { ok: false, externalRedirect: false });
    }, timeoutMs);
  });
}

function dispatchPressEnter(el: HTMLElement): void {
  el.focus?.();
  const keyInit: KeyboardEventInit = {
    key: 'Enter',
    code: 'Enter',
    keyCode: 13,
    which: 13,
    bubbles: true,
    cancelable: true,
  };
  const keydownEvent = new KeyboardEvent('keydown', keyInit);
  el.dispatchEvent(keydownEvent);
  el.dispatchEvent(new KeyboardEvent('keypress', keyInit));
  el.dispatchEvent(new KeyboardEvent('keyup', keyInit));

  if (!keydownEvent.defaultPrevented && el instanceof HTMLInputElement && el.form) {
    try {
      if (typeof el.form.requestSubmit === 'function') {
        el.form.requestSubmit();
      } else {
        el.form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      }
    } catch {
      try {
        el.form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      } catch {
        // Ignore form submit errors in synthetic environments
      }
    }
  }
}

export async function executeStep(
  step: RecordedStep,
  opts: ExecuteStepOptions = {}
): Promise<StepExecutionResult> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const settleMinMs = opts.settleMinMs ?? DEFAULT_SETTLE_MIN_MS;
  const settleMaxMs = opts.settleMaxMs ?? DEFAULT_SETTLE_MAX_MS;
  const root = opts.root ?? document;
  const flowOrigin = opts.flowOrigin;

  const checkOriginRedirect = (matchedStrategy?: string): StepExecutionResult | null => {
    if (flowOrigin && window.location.origin !== flowOrigin) {
      return {
        ok: false,
        failureCode: 'EXTERNAL_ORIGIN_REDIRECT',
        actualUrl: window.location.href,
        ...(matchedStrategy ? { matchedStrategy } : {}),
      };
    }
    return null;
  };

  // Pre-check origin before interacting
  const preRedirect = checkOriginRedirect();
  if (preRedirect) {
    return preRedirect;
  }

  // Handle verifyText assertion step
  if (step.type === 'verifyText') {
    const expectedText = (step.value ?? step.targetName ?? '').trim();
    const matched = await pollWithObserver<{ matchedStrategy: string | null }>(
      () => {
        const res = hasVisibleExpectedText(expectedText, root, step.locator);
        return res.matched ? { matchedStrategy: res.matchedStrategy } : null;
      },
      timeoutMs,
      root
    );

    const postRedirect = checkOriginRedirect(matched?.matchedStrategy ?? undefined);
    if (postRedirect) {
      return postRedirect;
    }

    if (!matched) {
      return {
        ok: false,
        failureCode: 'ASSERTION_TEXT_MISSING',
        actualUrl: window.location.href,
      };
    }

    return {
      ok: true,
      actualUrl: window.location.href,
      ...(matched.matchedStrategy ? { matchedStrategy: matched.matchedStrategy } : {}),
    };
  }

  // Poll for target element up to timeoutMs
  const resolved = await pollWithObserver<{
    element: HTMLElement;
    matchedStrategy: string | null;
  }>(
    () => {
      const attempt = resolveLocator(step.locator, root);
      if (attempt.element) {
        return {
          element: attempt.element,
          matchedStrategy: attempt.matchedStrategy,
        };
      }
      return null;
    },
    timeoutMs,
    root
  );

  if (!resolved) {
    return {
      ok: false,
      failureCode: 'ELEMENT_NOT_FOUND',
      actualUrl: window.location.href,
    };
  }

  const { element, matchedStrategy } = resolved;

  if (isElementDisabled(element)) {
    return {
      ok: false,
      failureCode: 'ELEMENT_DISABLED',
      actualUrl: window.location.href,
      ...(matchedStrategy ? { matchedStrategy } : {}),
    };
  }

  safeScrollIntoView(element);

  switch (step.type) {
    case 'click': {
      element.focus?.();
      element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
      element.click();
      break;
    }

    case 'fill': {
      element.focus?.();
      const val = step.value ?? '';
      if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
        setControlledInputValue(element, val);
      } else if (element.isContentEditable) {
        element.textContent = val;
        element.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
      }
      break;
    }

    case 'select': {
      element.focus?.();
      if (element instanceof HTMLSelectElement) {
        setControlledSelectValue(element, step.value ?? '');
      }
      break;
    }

    case 'pressEnter': {
      dispatchPressEnter(element);
      break;
    }
  }

  // Post-step settle wait (minimum settleMinMs, extending up to settleMaxMs while requests are in flight)
  await waitForSettle({
    minMs: settleMinMs,
    maxMs: settleMaxMs,
    getInFlightCount: opts.getInFlightCount,
  });

  // Check if step navigated off-origin
  const postRedirect = checkOriginRedirect(matchedStrategy ?? undefined);
  if (postRedirect) {
    return postRedirect;
  }

  // Verify expectedPathnameAfter if recorded
  if (step.expectedPathnameAfter) {
    const navOutcome = await waitForExpectedPathname(
      step.expectedPathnameAfter,
      timeoutMs,
      flowOrigin
    );

    if (navOutcome.externalRedirect) {
      return {
        ok: false,
        failureCode: 'EXTERNAL_ORIGIN_REDIRECT',
        actualUrl: window.location.href,
        ...(matchedStrategy ? { matchedStrategy } : {}),
      };
    }

    if (!navOutcome.ok) {
      return {
        ok: false,
        failureCode: 'UNEXPECTED_URL',
        actualUrl: window.location.href,
        expectedPathname: step.expectedPathnameAfter,
        ...(matchedStrategy ? { matchedStrategy } : {}),
      };
    }
  }

  return {
    ok: true,
    actualUrl: window.location.href,
    ...(matchedStrategy ? { matchedStrategy } : {}),
  };
}
