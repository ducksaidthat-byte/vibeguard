import { afterEach, describe, expect, it, vi } from 'vitest';
import { FloatingPillController, PILL_HOST_ID, isEventFromPill } from '../../src/content/pill';
import { getUiStrings } from '../../src/shared/i18n';

describe('FloatingPillController', () => {
  let controller: FloatingPillController | null = null;

  afterEach(() => {
    controller?.unmount();
    controller = null;
    document.getElementById(PILL_HOST_ID)?.remove();
  });

  it('mounts inside an open Shadow DOM root with z-index 2147483647 and localized step count', () => {
    controller = new FloatingPillController();
    controller.mount({
      stepCount: 3,
      locale: 'vi',
      theme: 'light',
      onTogglePicker: vi.fn(),
      onSave: vi.fn(),
      onCancel: vi.fn(),
    });

    const host = document.getElementById(PILL_HOST_ID);
    expect(host).not.toBeNull();
    expect(host?.parentElement).toBe(document.documentElement);
    expect(host?.shadowRoot).not.toBeNull();
    expect(host?.shadowRoot?.mode).toBe('open');

    const styleText = host?.shadowRoot?.querySelector('style')?.textContent ?? '';
    expect(styleText).toContain('2147483647');
    expect(styleText).toContain('999px');
    expect(host?.style.zIndex).toBe('2147483647');

    const viStrings = getUiStrings('vi');
    const text = host?.shadowRoot?.textContent ?? '';
    expect(text).toContain(viStrings.pillRecording);
    expect(text).toContain(`3 ${viStrings.stepUnit}`);
    expect(text).toContain(viStrings.pillCheckText);
    expect(text).toContain(viStrings.pillSave);
  });

  it('switches pill copy immediately between vi, en, and zh and toggles picker highlight state', () => {
    controller = new FloatingPillController();
    controller.mount({
      stepCount: 1,
      locale: 'vi',
      theme: 'system',
      pickerActive: false,
      onTogglePicker: vi.fn(),
      onSave: vi.fn(),
      onCancel: vi.fn(),
    });

    const host = document.getElementById(PILL_HOST_ID)!;
    const shadow = host.shadowRoot!;

    // Switch to EN with 1 step (singular) and dark theme + picker active
    controller.update({
      stepCount: 1,
      locale: 'en',
      theme: 'dark',
      pickerActive: true,
    });

    const enStrings = getUiStrings('en');
    const pillRoot = shadow.querySelector('[data-vg-pill]') as HTMLElement | null;
    expect(pillRoot?.getAttribute('data-theme')).toBe('dark');
    expect(shadow.textContent).toContain(enStrings.pillRecording);
    expect(shadow.textContent).toContain(`1 ${enStrings.stepUnitSingular}`);
    expect(shadow.textContent).toContain(enStrings.pillSave);

    const pickerBtn = shadow.querySelector('[data-vg-action="picker"]') as HTMLButtonElement | null;
    expect(pickerBtn).not.toBeNull();
    expect(pickerBtn?.getAttribute('aria-pressed')).toBe('true');
    expect(pickerBtn?.dataset.active).toBe('true');
    expect(pickerBtn?.textContent).toContain(enStrings.pillCheckTextActive);

    // Switch to ZH with 4 steps and picker inactive
    controller.update({
      stepCount: 4,
      locale: 'zh',
      theme: 'light',
      pickerActive: false,
    });

    const zhStrings = getUiStrings('zh');
    expect(pillRoot?.getAttribute('data-theme')).toBe('light');
    expect(shadow.textContent).toContain(zhStrings.pillRecording);
    expect(shadow.textContent).toContain(`4 ${zhStrings.stepUnit}`);
    expect(shadow.textContent).toContain(zhStrings.pillSave);
    expect(pickerBtn?.getAttribute('aria-pressed')).toBe('false');
    expect(pickerBtn?.dataset.active).toBe('false');
    expect(pickerBtn?.textContent).toContain(zhStrings.pillCheckText);
  });

  it('triggers onTogglePicker, onSave, and onCancel callbacks and detects pill-originated events', () => {
    const onTogglePicker = vi.fn();
    const onSave = vi.fn();
    const onCancel = vi.fn();

    controller = new FloatingPillController();
    controller.mount({
      stepCount: 2,
      locale: 'en',
      theme: 'light',
      onTogglePicker,
      onSave,
      onCancel,
    });

    const host = document.getElementById(PILL_HOST_ID)!;
    const shadow = host.shadowRoot!;

    const pickerBtn = shadow.querySelector('[data-vg-action="picker"]') as HTMLButtonElement;
    const saveBtn = shadow.querySelector('[data-vg-action="save"]') as HTMLButtonElement;
    const cancelBtn = shadow.querySelector('[data-vg-action="cancel"]') as HTMLButtonElement;

    const observedFromDocument: boolean[] = [];
    const docClickSpy = (ev: Event) => {
      observedFromDocument.push(controller!.isEventFromPill(ev));
      expect(isEventFromPill(ev)).toBe(true);
    };
    document.addEventListener('click', docClickSpy, true);

    pickerBtn.click();
    saveBtn.click();
    cancelBtn.click();

    document.removeEventListener('click', docClickSpy, true);

    expect(onTogglePicker).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(observedFromDocument).toEqual([true, true, true]);

    // External page element event should NOT be flagged as from pill
    const pageButton = document.createElement('button');
    pageButton.textContent = 'Checkout';
    document.body.appendChild(pageButton);

    let externalFlag: boolean | null = null;
    const extListener = (ev: Event) => {
      externalFlag = controller!.isEventFromPill(ev);
    };
    document.addEventListener('click', extListener, true);
    pageButton.click();
    document.removeEventListener('click', extListener, true);
    pageButton.remove();

    expect(externalFlag).toBe(false);

    // Unmount cleans up host element
    controller.unmount();
    expect(document.getElementById(PILL_HOST_ID)).toBeNull();
  });
});
