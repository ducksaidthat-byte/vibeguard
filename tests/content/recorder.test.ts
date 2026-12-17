import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CONTENT_INSTALLED_FLAG,
  installContentScript,
} from '../../src/content/index';
import { FloatingPillController, PILL_HOST_ID } from '../../src/content/pill';
import {
  DomRecorder,
  findInteractiveTarget,
  isSensitiveInput,
} from '../../src/content/recorder';
import { getUiStrings } from '../../src/shared/i18n';
import type {
  BackgroundToContentMessage,
  ContentToBackgroundMessage,
  RecordedStep,
} from '../../src/shared/types';

describe('DomRecorder', () => {
  let recorder: DomRecorder;
  let pill: FloatingPillController | null = null;

  beforeEach(() => {
    document.body.innerHTML = '';
    recorder = new DomRecorder();
    window.history.replaceState({}, '', '/');
  });

  afterEach(() => {
    recorder.stop();
    pill?.unmount();
    pill = null;
    document.getElementById(PILL_HOST_ID)?.remove();
    document.body.innerHTML = '';
  });

  it('normalizes clicks on nested <svg>/<path>/<span> up to parent <button> or <a> and resolves <label for>', () => {
    document.body.innerHTML = `
      <button type="button" aria-label="Checkout">
        <span class="icon-wrap">
          <svg viewBox="0 0 24 24"><path d="M0 0h24v24H0z"></path></svg>
        </span>
        <span class="btn-label">Pay now</span>
      </button>
      <a href="/pricing" id="pricing-link">
        <span class="link-inner">View Pricing</span>
      </a>
      <label for="agree-box"><span>I accept terms</span></label>
      <input id="agree-box" type="checkbox" />
    `;

    const svgPath = document.querySelector('button svg path')!;
    const button = document.querySelector('button')!;
    const linkSpan = document.querySelector('#pricing-link .link-inner')!;
    const link = document.querySelector('#pricing-link')!;
    link.addEventListener('click', (ev) => ev.preventDefault());
    const labelSpan = document.querySelector('label span')!;
    const checkbox = document.querySelector('#agree-box')!;

    expect(findInteractiveTarget(svgPath)).toBe(button);
    expect(findInteractiveTarget(linkSpan)).toBe(link);
    expect(findInteractiveTarget(labelSpan)).toBe(checkbox);

    const recorded: RecordedStep[] = [];
    recorder.start({
      onStepRecorded: (step) => recorded.push(step),
    });

    svgPath.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    linkSpan.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

    expect(recorded).toHaveLength(2);
    expect(recorded[0].type).toBe('click');
    expect(recorded[0].locator.tagName).toBe('button');
    expect(recorded[0].targetName).toBe('Checkout');

    expect(recorded[1].type).toBe('click');
    expect(recorded[1].locator.tagName).toBe('a');
    expect(recorded[1].targetName).toBe('View Pricing');
  });

  it('coalesces sequential typing into one fill step flushed on blur, click, or Enter', () => {
    document.body.innerHTML = `
      <form>
        <label for="email-field">Email</label>
        <input id="email-field" type="email" name="email" />
        <label for="search-field">Search</label>
        <input id="search-field" type="text" name="q" />
        <button id="submit-btn" type="button">Continue</button>
      </form>
    `;

    const emailInput = document.getElementById('email-field') as HTMLInputElement;
    const searchInput = document.getElementById('search-field') as HTMLInputElement;
    const submitBtn = document.getElementById('submit-btn') as HTMLButtonElement;

    const recorded: RecordedStep[] = [];
    recorder.start({
      onStepRecorded: (step) => recorded.push(step),
    });

    // Sequential typing in email -> not emitted until blur
    emailInput.value = 'a';
    emailInput.dispatchEvent(new Event('input', { bubbles: true }));
    emailInput.value = 'alice@';
    emailInput.dispatchEvent(new Event('input', { bubbles: true }));
    emailInput.value = 'alice@example.com';
    emailInput.dispatchEvent(new Event('input', { bubbles: true }));

    expect(recorded).toHaveLength(0);

    // Flush via blur
    emailInput.dispatchEvent(new FocusEvent('blur', { bubbles: false }));
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({
      type: 'fill',
      targetName: 'Email',
      value: 'alice@example.com',
      isSensitive: false,
    });

    // Type into search and flush via clicking another button
    searchInput.value = 'sho';
    searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    searchInput.value = 'shoes';
    searchInput.dispatchEvent(new Event('input', { bubbles: true }));

    submitBtn.click();

    expect(recorded).toHaveLength(3);
    expect(recorded[1]).toMatchObject({
      type: 'fill',
      targetName: 'Search',
      value: 'shoes',
    });
    expect(recorded[2]).toMatchObject({
      type: 'click',
      targetName: 'Continue',
    });

    // Type again and flush via pressing Enter
    searchInput.value = 'boots';
    searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    searchInput.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    );

    expect(recorded).toHaveLength(5);
    expect(recorded[3]).toMatchObject({
      type: 'fill',
      targetName: 'Search',
      value: 'boots',
    });
    expect(recorded[4]).toMatchObject({
      type: 'pressEnter',
      targetName: 'Search',
    });

    // Explicit flushPendingInput() captures unblurred typing
    emailInput.value = 'bob@example.com';
    emailInput.dispatchEvent(new Event('input', { bubbles: true }));
    const flushed = recorder.flushPendingInput();
    expect(flushed).not.toBeNull();
    expect(flushed?.value).toBe('bob@example.com');
    expect(recorded).toHaveLength(6);
    expect(recorder.flushPendingInput()).toBeNull();
  });

  it('marks input[type="password"] and autocomplete="current-password" steps as isSensitive: true', () => {
    document.body.innerHTML = `
      <input id="pw1" type="password" placeholder="Password" />
      <input id="pw2" type="text" autocomplete="current-password" placeholder="Passcode" />
      <input id="pw3" type="text" name="api_secret_key" placeholder="API Secret" />
      <input id="normal" type="text" name="username" placeholder="Username" />
    `;

    const pw1 = document.getElementById('pw1') as HTMLInputElement;
    const pw2 = document.getElementById('pw2') as HTMLInputElement;
    const pw3 = document.getElementById('pw3') as HTMLInputElement;
    const normal = document.getElementById('normal') as HTMLInputElement;

    expect(isSensitiveInput(pw1)).toBe(true);
    expect(isSensitiveInput(pw2)).toBe(true);
    expect(isSensitiveInput(pw3)).toBe(true);
    expect(isSensitiveInput(normal)).toBe(false);

    const recorded: RecordedStep[] = [];
    recorder.start({
      onStepRecorded: (step) => recorded.push(step),
    });

    pw1.value = 'SuperSecret123!';
    pw1.dispatchEvent(new Event('input', { bubbles: true }));
    pw1.dispatchEvent(new FocusEvent('blur', { bubbles: false }));

    pw2.value = 'AnotherSecret!';
    pw2.dispatchEvent(new Event('input', { bubbles: true }));
    pw2.dispatchEvent(new FocusEvent('blur', { bubbles: false }));

    normal.value = 'alice';
    normal.dispatchEvent(new Event('input', { bubbles: true }));
    normal.dispatchEvent(new FocusEvent('blur', { bubbles: false }));

    expect(recorded).toHaveLength(3);
    expect(recorded[0].isSensitive).toBe(true);
    expect(recorded[0].value).toBe('SuperSecret123!');
    expect(recorded[1].isSensitive).toBe(true);
    expect(recorded[2].isSensitive).toBe(false);
  });

  it('captures verifyText assertion in picker mode and exits picker automatically (or on Escape without stopping recording)', () => {
    document.body.innerHTML = `
      <div id="banner">Order confirmed successfully!</div>
      <button id="after-btn" type="button">Back home</button>
    `;

    const banner = document.getElementById('banner') as HTMLDivElement;
    const afterBtn = document.getElementById('after-btn') as HTMLButtonElement;
    const bannerClickSpy = vi.fn();
    banner.addEventListener('click', bannerClickSpy);

    const recorded: RecordedStep[] = [];
    const pickerStates: boolean[] = [];

    recorder.start({
      onStepRecorded: (step) => recorded.push(step),
      onPickerModeChange: (active) => pickerStates.push(active),
    });

    // Enter picker mode and cancel with Escape -> recording must continue!
    recorder.setPickerMode(true);
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    );
    expect(pickerStates).toContain(false);

    // Re-enter picker mode and click banner -> captures verifyText, suppresses host click, exits picker
    recorder.setPickerMode(true);
    banner.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

    expect(bannerClickSpy).not.toHaveBeenCalled();
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({
      type: 'verifyText',
      value: 'Order confirmed successfully!',
    });
    expect(pickerStates[pickerStates.length - 1]).toBe(false);

    // Recording is still active after picker exits
    afterBtn.click();
    expect(recorded).toHaveLength(2);
    expect(recorded[1]).toMatchObject({
      type: 'click',
      targetName: 'Back home',
    });
  });

  it('records expectedPathnameAfter when a click causes an SPA pushState pathname transition', async () => {
    window.history.replaceState({}, '', '/login');
    document.body.innerHTML = `<button id="login-btn" type="button">Sign in</button>`;

    const loginBtn = document.getElementById('login-btn') as HTMLButtonElement;
    loginBtn.addEventListener('click', () => {
      window.history.pushState({}, '', '/dashboard/overview');
    });

    const recorded: RecordedStep[] = [];
    const updates: Array<{ stepId: string; patch: Partial<RecordedStep> }> = [];

    recorder.start({
      flowOrigin: window.location.origin,
      navCheckDelayMs: 30,
      onStepRecorded: (step) => recorded.push(step),
      onStepUpdated: (stepId, patch) => updates.push({ stepId, patch }),
    });

    loginBtn.click();
    expect(recorded).toHaveLength(1);

    await new Promise((resolve) => setTimeout(resolve, 60));

    expect(updates).toHaveLength(1);
    expect(updates[0]).toEqual({
      stepId: recorded[0].id,
      patch: { expectedPathnameAfter: '/dashboard/overview' },
    });
  });

  it('ignores all clicks originating inside the VibeGuard Shadow DOM pill host', () => {
    pill = new FloatingPillController();
    const onSave = vi.fn();
    pill.mount({
      stepCount: 0,
      locale: 'en',
      theme: 'light',
      onTogglePicker: vi.fn(),
      onSave,
      onCancel: vi.fn(),
    });

    const recorded: RecordedStep[] = [];
    recorder.start({
      onStepRecorded: (step) => recorded.push(step),
    });

    const host = document.getElementById(PILL_HOST_ID)!;
    const saveBtn = host.shadowRoot!.querySelector('[data-vg-action="save"]') as HTMLButtonElement;
    const pickerBtn = host.shadowRoot!.querySelector(
      '[data-vg-action="picker"]'
    ) as HTMLButtonElement;

    pickerBtn.click();
    saveBtn.click();

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(recorded).toHaveLength(0);
  });

  it('records select changes, handles wrapping labels, and mounts/removes picker hover overlay', () => {
    document.body.innerHTML = `
      <label id="wrap-label">
        <span>Remember me</span>
        <input id="remember-me" type="checkbox" />
      </label>
      <label for="plan-select">Plan</label>
      <select id="plan-select" name="plan">
        <option value="free">Free</option>
        <option value="pro">Pro</option>
      </select>
      <div id="hover-target">Welcome back</div>
    `;

    const wrapSpan = document.querySelector('#wrap-label span')!;
    const checkbox = document.getElementById('remember-me')!;
    const select = document.getElementById('plan-select') as HTMLSelectElement;
    const hoverTarget = document.getElementById('hover-target') as HTMLDivElement;

    expect(findInteractiveTarget(wrapSpan)).toBe(checkbox);

    const recorded: RecordedStep[] = [];
    recorder.start({
      onStepRecorded: (step) => recorded.push(step),
    });

    select.value = 'pro';
    select.dispatchEvent(new Event('change', { bubbles: true }));

    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({
      type: 'select',
      targetName: 'Plan',
      value: 'pro',
    });

    // Picker overlay lifecycle
    vi.spyOn(hoverTarget, 'getBoundingClientRect').mockReturnValue({
      x: 10,
      y: 20,
      top: 20,
      left: 10,
      width: 120,
      height: 30,
      right: 130,
      bottom: 50,
      toJSON: () => ({}),
    });

    recorder.setPickerMode(true);
    hoverTarget.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
    const overlay = document.getElementById('vibeguard-picker-overlay') as HTMLDivElement | null;
    expect(overlay).not.toBeNull();
    expect(overlay?.style.display).toBe('block');
    expect(overlay?.style.width).toBe('120px');

    recorder.setPickerMode(false);
    expect(document.getElementById('vibeguard-picker-overlay')).toBeNull();
  });

  it('records exactly ONE click step when clicking wrapping label text or nested checkbox directly', () => {
    document.body.innerHTML = `
      <label id="accept-label"><input id="accept-checkbox" type="checkbox" /> <span>Accept</span></label>
    `;

    const label = document.getElementById('accept-label') as HTMLLabelElement;
    const labelTextSpan = label.querySelector('span') as HTMLSpanElement;
    const checkbox = document.getElementById('accept-checkbox') as HTMLInputElement;
    const nativeCheckboxClickSpy = vi.fn();
    checkbox.addEventListener('click', nativeCheckboxClickSpy);

    const recorded: RecordedStep[] = [];
    recorder.start({
      onStepRecorded: (step) => recorded.push(step),
    });

    // 1. Clicking label text triggers native follow-up click on nested checkbox -> must record only 1 step
    labelTextSpan.click();
    expect(nativeCheckboxClickSpy).toHaveBeenCalledTimes(1);
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({
      type: 'click',
      targetName: 'Accept',
    });

    // 2. Clicking the label element directly also records only 1 step
    recorded.length = 0;
    label.click();
    expect(nativeCheckboxClickSpy).toHaveBeenCalledTimes(2);
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({
      type: 'click',
      targetName: 'Accept',
    });

    // 3. Clicking the checkbox directly records exactly 1 step
    recorded.length = 0;
    checkbox.click();
    expect(nativeCheckboxClickSpy).toHaveBeenCalledTimes(3);
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({
      type: 'click',
      targetName: 'Accept',
    });
  });

  it('keeps START_RECORDING idempotent on the same document (preserving pendingInput and pickerMode) and emits CONTENT_READY', () => {
    document.body.innerHTML = `<input id="draft-input" type="text" placeholder="Username" />`;
    const draftInput = document.getElementById('draft-input') as HTMLInputElement;

    type RuntimeListener = (
      message: BackgroundToContentMessage,
      sender: chrome.runtime.MessageSender,
      sendResponse: (response?: unknown) => void
    ) => boolean;

    const sentMessages: ContentToBackgroundMessage[] = [];
    const listeners: RuntimeListener[] = [];

    const originalChrome = (globalThis as { chrome?: unknown }).chrome;
    (globalThis as { chrome?: unknown }).chrome = {
      runtime: {
        sendMessage: vi.fn((msg: ContentToBackgroundMessage) => {
          sentMessages.push(msg);
          return Promise.resolve();
        }),
        onMessage: {
          addListener: vi.fn((fn: RuntimeListener) => {
            listeners.push(fn);
          }),
          removeListener: vi.fn((fn: RuntimeListener) => {
            const idx = listeners.indexOf(fn);
            if (idx >= 0) listeners.splice(idx, 1);
          }),
        },
      },
    };

    delete window[CONTENT_INSTALLED_FLAG];
    const handle = installContentScript();

    try {
      // CONTENT_READY emitted immediately upon script installation
      expect(sentMessages).toContainEqual({
        type: 'CONTENT_READY',
        url: window.location.href,
      });

      const dispatchFromBackground = (msg: BackgroundToContentMessage): unknown => {
        let response: unknown;
        for (const listener of listeners) {
          listener(msg, {} as chrome.runtime.MessageSender, (res) => {
            response = res;
          });
        }
        return response;
      };

      // Initial START_RECORDING
      expect(
        dispatchFromBackground({
          type: 'START_RECORDING',
          origin: window.location.origin,
          stepCount: 1,
          locale: 'vi',
          theme: 'light',
        })
      ).toEqual({ ok: true });

      // User starts typing (unblurred pending input) and enables picker mode
      draftInput.value = 'alice_dev';
      draftInput.dispatchEvent(new Event('input', { bubbles: true }));

      const host = document.getElementById(PILL_HOST_ID)!;
      const pickerBtn = host.shadowRoot!.querySelector(
        '[data-vg-action="picker"]'
      ) as HTMLButtonElement;
      pickerBtn.click();
      expect(pickerBtn.dataset.active).toBe('true');

      // Duplicate START_RECORDING arrives while already recording on the same document
      expect(
        dispatchFromBackground({
          type: 'START_RECORDING',
          origin: window.location.origin,
          stepCount: 2,
          locale: 'en',
          theme: 'dark',
        })
      ).toEqual({ ok: true });

      // Floating pill updates copy/theme/count while PRESERVING pickerActive
      const enStrings = getUiStrings('en');
      const pillEl = host.shadowRoot!.querySelector('[data-vg-pill]') as HTMLElement;
      expect(pillEl.getAttribute('data-theme')).toBe('dark');
      expect(host.shadowRoot!.textContent).toContain(`${enStrings.pillRecording} · 2 ${enStrings.stepUnit}`);
      expect(pickerBtn.dataset.active).toBe('true');
      expect(pickerBtn.textContent).toContain(enStrings.pillCheckTextActive);

      // STOP_RECORDING with flush: true still flushes the preserved pendingInput
      const stopResp = dispatchFromBackground({
        type: 'STOP_RECORDING',
        flush: true,
      }) as { ok: boolean; flushedStep: RecordedStep | null };

      expect(stopResp.ok).toBe(true);
      expect(stopResp.flushedStep).not.toBeNull();
      expect(stopResp.flushedStep).toMatchObject({
        type: 'fill',
        targetName: 'Username',
        value: 'alice_dev',
      });
    } finally {
      handle.uninstall();
      (globalThis as { chrome?: unknown }).chrome = originalChrome;
    }
  });
});
