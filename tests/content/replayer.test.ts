import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  executeStep,
  setControlledInputValue,
  waitForSettle,
} from '../../src/content/replayer';
import { extractLocatorBundle } from '../../src/shared/locator';
import type { RecordedStep } from '../../src/shared/types';

function makeStep(overrides: Partial<RecordedStep> & Pick<RecordedStep, 'type' | 'locator'>): RecordedStep {
  return {
    id: overrides.id ?? 'step-1',
    type: overrides.type,
    targetName: overrides.targetName ?? 'Target',
    locator: overrides.locator,
    value: overrides.value,
    isSensitive: overrides.isSensitive,
    expectedPathnameAfter: overrides.expectedPathnameAfter,
  };
}

describe('replayer', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    window.history.replaceState({}, '', '/');
  });

  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('updates React-like controlled inputs via native HTMLInputElement value setter and fires bubbling input + change events', async () => {
    document.body.innerHTML = `
      <form id="login-form">
        <label for="email">Email</label>
        <input id="email" type="email" value="" />
      </form>
    `;

    const input = document.getElementById('email') as HTMLInputElement;
    const nativeDescriptor = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value'
    )!;
    const nativeSetterSpy = vi.spyOn(HTMLInputElement.prototype, 'value', 'set');

    // Simulate React overriding the instance `value` property descriptor to track changes
    let trackedValue = '';
    Object.defineProperty(input, 'value', {
      configurable: true,
      get() {
        return nativeDescriptor.get!.call(this);
      },
      set(next: string) {
        trackedValue = next;
        nativeDescriptor.set!.call(this, next);
      },
    });

    const eventsFired: string[] = [];
    let reactObservedValue: string | null = null;
    document.getElementById('login-form')!.addEventListener('input', (ev) => {
      eventsFired.push('input');
      const currentVal = (ev.target as HTMLInputElement).value;
      // React only triggers onChange if native DOM value differs from its tracked value
      if (currentVal !== trackedValue) {
        reactObservedValue = currentVal;
        trackedValue = currentVal;
      }
    });
    document.getElementById('login-form')!.addEventListener('change', () => {
      eventsFired.push('change');
    });

    setControlledInputValue(input, 'dev@vibeguard.app');

    expect(nativeSetterSpy).toHaveBeenCalledWith('dev@vibeguard.app');
    expect(input.value).toBe('dev@vibeguard.app');
    expect(reactObservedValue).toBe('dev@vibeguard.app');
    expect(eventsFired).toEqual(['input', 'change']);
    nativeSetterSpy.mockRestore();

    // Also verify via executeStep('fill')
    const step = makeStep({
      type: 'fill',
      targetName: 'Email',
      locator: extractLocatorBundle(input),
      value: 'next@vibeguard.app',
    });

    const result = await executeStep(step, {
      timeoutMs: 300,
      settleMinMs: 0,
      settleMaxMs: 50,
    });

    expect(result.ok).toBe(true);
    expect(input.value).toBe('next@vibeguard.app');
  });

  it('polls until dynamically mounted button appears within timeoutMs and clicks it', async () => {
    const clicked = vi.fn();
    const step = makeStep({
      type: 'click',
      targetName: 'Confirm order',
      locator: {
        testId: 'confirm-btn',
        role: 'button',
        text: 'Confirm order',
        tagName: 'button',
        cssPath: 'button',
      },
    });

    setTimeout(() => {
      const btn = document.createElement('button');
      btn.setAttribute('data-testid', 'confirm-btn');
      btn.textContent = 'Confirm order';
      btn.addEventListener('click', clicked);
      document.body.appendChild(btn);
    }, 60);

    const result = await executeStep(step, {
      timeoutMs: 500,
      settleMinMs: 0,
      settleMaxMs: 50,
    });

    expect(result.ok).toBe(true);
    expect(result.matchedStrategy).toBe('testId');
    expect(clicked).toHaveBeenCalledTimes(1);
  });

  it('returns ELEMENT_NOT_FOUND when target never appears and ELEMENT_DISABLED when button is disabled', async () => {
    const missingStep = makeStep({
      type: 'click',
      targetName: 'Ghost button',
      locator: {
        testId: 'does-not-exist',
        tagName: 'button',
        cssPath: 'button#ghost',
      },
    });

    const missingResult = await executeStep(missingStep, {
      timeoutMs: 120,
      settleMinMs: 0,
      settleMaxMs: 50,
    });

    expect(missingResult.ok).toBe(false);
    expect(missingResult.failureCode).toBe('ELEMENT_NOT_FOUND');

    document.body.innerHTML = `<button data-testid="pay-btn" disabled>Pay now</button>`;
    const payBtn = document.querySelector('[data-testid="pay-btn"]') as HTMLButtonElement;
    const disabledStep = makeStep({
      type: 'click',
      targetName: 'Pay now',
      locator: extractLocatorBundle(payBtn),
    });

    const disabledResult = await executeStep(disabledStep, {
      timeoutMs: 150,
      settleMinMs: 0,
      settleMaxMs: 50,
    });

    expect(disabledResult.ok).toBe(false);
    expect(disabledResult.failureCode).toBe('ELEMENT_DISABLED');
  });

  it('verifies visible text for verifyText steps and fails with ASSERTION_TEXT_MISSING when absent', async () => {
    document.body.innerHTML = `
      <div id="hidden-msg" style="display: none;">Order placed</div>
      <div id="visible-area">Loading...</div>
    `;

    const verifyStep = makeStep({
      type: 'verifyText',
      targetName: 'Order placed',
      locator: {
        tagName: 'div',
        cssPath: 'div#status',
      },
      value: 'Order placed',
    });

    // Hidden text must NOT pass
    const failResult = await executeStep(verifyStep, {
      timeoutMs: 120,
      settleMinMs: 0,
      settleMaxMs: 50,
    });
    expect(failResult.ok).toBe(false);
    expect(failResult.failureCode).toBe('ASSERTION_TEXT_MISSING');

    // Dynamically revealed visible text passes
    setTimeout(() => {
      document.getElementById('visible-area')!.textContent = 'Success: Order placed!';
    }, 50);

    const passResult = await executeStep(verifyStep, {
      timeoutMs: 500,
      settleMinMs: 0,
      settleMaxMs: 50,
    });
    expect(passResult.ok).toBe(true);
  });

  it('checks expectedPathnameAfter (with :id normalization) and fails with UNEXPECTED_URL on mismatch', async () => {
    window.history.replaceState({}, '', '/checkout');
    document.body.innerHTML = `<button data-testid="order-btn">Place order</button>`;
    const btn = document.querySelector('[data-testid="order-btn"]') as HTMLButtonElement;

    // 1. Matching pathname with different numeric ID succeeds via :id normalization
    btn.addEventListener(
      'click',
      () => {
        window.history.pushState({}, '', '/orders/99999');
      },
      { once: true }
    );

    const passStep = makeStep({
      type: 'click',
      targetName: 'Place order',
      locator: extractLocatorBundle(btn),
      expectedPathnameAfter: '/orders/12345',
    });

    const passResult = await executeStep(passStep, {
      timeoutMs: 300,
      settleMinMs: 0,
      settleMaxMs: 50,
      flowOrigin: window.location.origin,
    });
    expect(passResult.ok).toBe(true);

    // 2. Staying on wrong pathname fails with UNEXPECTED_URL
    window.history.replaceState({}, '', '/checkout');
    const failStep = makeStep({
      type: 'click',
      targetName: 'Place order',
      locator: extractLocatorBundle(btn),
      expectedPathnameAfter: '/orders/12345',
    });

    const failResult = await executeStep(failStep, {
      timeoutMs: 120,
      settleMinMs: 0,
      settleMaxMs: 50,
      flowOrigin: window.location.origin,
    });
    expect(failResult.ok).toBe(false);
    expect(failResult.failureCode).toBe('UNEXPECTED_URL');
    expect(failResult.expectedPathname).toBe('/orders/12345');
  });

  it('waits past settleMinMs up to settleMaxMs while inFlightRequests > 0', async () => {
    let inFlight = 1;
    setTimeout(() => {
      inFlight = 0;
    }, 160);

    const start1 = Date.now();
    await waitForSettle({
      minMs: 60,
      maxMs: 400,
      getInFlightCount: () => inFlight,
    });
    const elapsed1 = Date.now() - start1;

    expect(elapsed1).toBeGreaterThanOrEqual(140);
    expect(elapsed1).toBeLessThan(350);

    // Caps at maxMs if requests never finish
    const start2 = Date.now();
    await waitForSettle({
      minMs: 50,
      maxMs: 150,
      getInFlightCount: () => 2,
    });
    const elapsed2 = Date.now() - start2;

    expect(elapsed2).toBeGreaterThanOrEqual(130);
    expect(elapsed2).toBeLessThan(300);
  });

  it('supports textarea controlled fill, select, pressEnter, and detects EXTERNAL_ORIGIN_REDIRECT', async () => {
    document.body.innerHTML = `
      <form id="feedback-form">
        <textarea id="notes" placeholder="Notes"></textarea>
        <select id="tier" name="tier">
          <option value="free">Free</option>
          <option value="team">Team</option>
        </select>
        <input id="query" type="text" placeholder="Search" />
      </form>
    `;

    const notes = document.getElementById('notes') as HTMLTextAreaElement;
    const tier = document.getElementById('tier') as HTMLSelectElement;
    const query = document.getElementById('query') as HTMLInputElement;

    const events: string[] = [];
    notes.addEventListener('input', () => events.push('textarea:input'));
    notes.addEventListener('change', () => events.push('textarea:change'));
    tier.addEventListener('change', () => events.push(`select:${tier.value}`));
    query.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        events.push('input:enter');
      }
    });

    setControlledInputValue(notes, 'Great app');
    expect(notes.value).toBe('Great app');

    const selectRes = await executeStep(
      makeStep({
        type: 'select',
        targetName: 'tier',
        locator: extractLocatorBundle(tier),
        value: 'team',
      }),
      { timeoutMs: 200, settleMinMs: 0, settleMaxMs: 20 }
    );
    expect(selectRes.ok).toBe(true);
    expect(tier.value).toBe('team');

    const enterRes = await executeStep(
      makeStep({
        type: 'pressEnter',
        targetName: 'Search',
        locator: extractLocatorBundle(query),
      }),
      { timeoutMs: 200, settleMinMs: 0, settleMaxMs: 20 }
    );
    expect(enterRes.ok).toBe(true);
    expect(events).toEqual([
      'textarea:input',
      'textarea:change',
      'select:team',
      'input:enter',
    ]);

    // External origin redirect check
    const originRes = await executeStep(
      makeStep({
        type: 'click',
        targetName: 'Search',
        locator: extractLocatorBundle(query),
      }),
      {
        timeoutMs: 200,
        settleMinMs: 0,
        settleMaxMs: 20,
        flowOrigin: 'https://different-origin.example.com',
      }
    );
    expect(originRes.ok).toBe(false);
    expect(originRes.failureCode).toBe('EXTERNAL_ORIGIN_REDIRECT');
  });

  it('matches verifyText cleanly across inline HTML tags without inserting extra spaces', async () => {
    document.body.innerHTML = `
      <p id="greeting">Welcome, <strong>Alice</strong>!</p>
      <p id="total">Total: <span>$49</span>.99</p>
      <p id="order"><span>Order</span> <span>confirmed</span></p>
    `;

    const greetingRes = await executeStep(
      makeStep({
        type: 'verifyText',
        targetName: 'Welcome, Alice!',
        locator: { tagName: 'p', cssPath: 'p#greeting' },
        value: 'Welcome, Alice!',
      }),
      { timeoutMs: 200, settleMinMs: 0, settleMaxMs: 20 }
    );
    expect(greetingRes.ok).toBe(true);

    const totalRes = await executeStep(
      makeStep({
        type: 'verifyText',
        targetName: 'Total: $49.99',
        locator: { tagName: 'p', cssPath: 'p#total' },
        value: 'Total: $49.99',
      }),
      { timeoutMs: 200, settleMinMs: 0, settleMaxMs: 20 }
    );
    expect(totalRes.ok).toBe(true);

    const orderRes = await executeStep(
      makeStep({
        type: 'verifyText',
        targetName: 'Order confirmed',
        locator: { tagName: 'p', cssPath: 'p#order' },
        value: 'Order confirmed',
      }),
      { timeoutMs: 200, settleMinMs: 0, settleMaxMs: 20 }
    );
    expect(orderRes.ok).toBe(true);
  });
});
