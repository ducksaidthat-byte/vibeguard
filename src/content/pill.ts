import { getUiStrings } from '../shared/i18n';
import type { Locale, ThemeMode } from '../shared/types';

export const PILL_HOST_ID = 'vibeguard-pill-host' as const;

export interface FloatingPillOptions {
  stepCount: number;
  locale: Locale;
  theme: ThemeMode;
  pickerActive?: boolean;
  onTogglePicker: () => void;
  onSave: () => void;
  onCancel: () => void;
}

export interface FloatingPillUpdate {
  stepCount?: number;
  locale?: Locale;
  theme?: ThemeMode;
  pickerActive?: boolean;
}

interface PillState {
  stepCount: number;
  locale: Locale;
  theme: ThemeMode;
  pickerActive: boolean;
}

const PILL_STYLES = `
:host {
  all: initial;
  position: fixed;
  left: 50%;
  bottom: 20px;
  transform: translateX(-50%);
  z-index: 2147483647;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, "Helvetica Neue", Arial, sans-serif;
  line-height: 1;
  -webkit-font-smoothing: antialiased;
  pointer-events: auto;
}

.vg-pill {
  --vg-bg: #FFFFFF;
  --vg-border: #E5E7EB;
  --vg-text: #111827;
  --vg-muted: #6B7280;
  --vg-hover: #F3F4F6;
  --vg-btn-border: #E5E7EB;
  --vg-primary-bg: #111827;
  --vg-primary-text: #FFFFFF;
  --vg-primary-hover: #1F2937;
  --vg-accent: #F97316;
  --vg-accent-red: #EF4444;
  --vg-accent-bg: rgba(249, 115, 22, 0.12);
  --vg-shadow: 0 4px 16px rgba(0, 0, 0, 0.08);

  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px 6px 12px;
  background: var(--vg-bg);
  color: var(--vg-text);
  border: 1px solid var(--vg-border);
  border-radius: 999px;
  box-shadow: var(--vg-shadow);
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  user-select: none;
  box-sizing: border-box;
}

.vg-pill[data-theme="dark"] {
  --vg-bg: #161922;
  --vg-border: #262A36;
  --vg-text: #F3F4F6;
  --vg-muted: #9CA3AF;
  --vg-hover: #222634;
  --vg-btn-border: #2D3241;
  --vg-primary-bg: #F3F4F6;
  --vg-primary-text: #0F1115;
  --vg-primary-hover: #E5E7EB;
  --vg-accent-bg: rgba(249, 115, 22, 0.18);
  --vg-shadow: 0 4px 16px rgba(0, 0, 0, 0.28);
}

@media (prefers-color-scheme: dark) {
  .vg-pill[data-theme="system"] {
    --vg-bg: #161922;
    --vg-border: #262A36;
    --vg-text: #F3F4F6;
    --vg-muted: #9CA3AF;
    --vg-hover: #222634;
    --vg-btn-border: #2D3241;
    --vg-primary-bg: #F3F4F6;
    --vg-primary-text: #0F1115;
    --vg-primary-hover: #E5E7EB;
    --vg-accent-bg: rgba(249, 115, 22, 0.18);
    --vg-shadow: 0 4px 16px rgba(0, 0, 0, 0.28);
  }
}

.vg-status {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  color: var(--vg-text);
  padding-right: 2px;
}

.vg-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: var(--vg-accent-red);
  box-shadow: 0 0 0 0 rgba(249, 115, 22, 0.65);
  animation: vg-pulse 1.5s cubic-bezier(0.4, 0, 0.6, 1) infinite;
  flex-shrink: 0;
}

@keyframes vg-pulse {
  0%, 100% {
    background: #EF4444;
    box-shadow: 0 0 0 0 rgba(249, 115, 22, 0.6);
  }
  50% {
    background: #F97316;
    box-shadow: 0 0 0 5px rgba(249, 115, 22, 0);
  }
}

.vg-status-text {
  font-size: 12px;
  font-weight: 500;
  color: var(--vg-text);
}

.vg-divider {
  width: 1px;
  height: 16px;
  background: var(--vg-border);
  flex-shrink: 0;
}

.vg-btn {
  all: unset;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 26px;
  padding: 0 10px;
  border-radius: 999px;
  border: 1px solid var(--vg-btn-border);
  background: transparent;
  color: var(--vg-text);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
  box-sizing: border-box;
}

.vg-btn:hover {
  background: var(--vg-hover);
}

.vg-btn-picker[data-active="true"] {
  border-color: var(--vg-accent);
  background: var(--vg-accent-bg);
  color: var(--vg-accent);
}

.vg-btn-save {
  border-color: transparent;
  background: var(--vg-primary-bg);
  color: var(--vg-primary-text);
  padding: 0 12px;
}

.vg-btn-save:hover {
  background: var(--vg-primary-hover);
}

.vg-btn-cancel {
  width: 26px;
  padding: 0;
  font-size: 15px;
  line-height: 1;
  color: var(--vg-muted);
  border-color: transparent;
}

.vg-btn-cancel:hover {
  background: var(--vg-hover);
  color: var(--vg-text);
}
`;

function isNodeInsidePillHost(node: unknown): boolean {
  if (!node || typeof node !== 'object') {
    return false;
  }

  if (typeof Element !== 'undefined' && node instanceof Element) {
    if (node.id === PILL_HOST_ID || node.hasAttribute('data-vibeguard-ui')) {
      return true;
    }
    if (typeof node.closest === 'function' && node.closest(`#${PILL_HOST_ID}`) !== null) {
      return true;
    }
  }

  if (typeof ShadowRoot !== 'undefined' && node instanceof ShadowRoot) {
    if (node.host?.id === PILL_HOST_ID) {
      return true;
    }
  }

  if (typeof Node !== 'undefined' && node instanceof Node && typeof node.getRootNode === 'function') {
    const root = node.getRootNode();
    if (typeof ShadowRoot !== 'undefined' && root instanceof ShadowRoot && root.host?.id === PILL_HOST_ID) {
      return true;
    }
  }

  return false;
}

export function isEventFromPill(event: Event): boolean {
  if (typeof event.composedPath === 'function') {
    const path = event.composedPath();
    for (const item of path) {
      if (isNodeInsidePillHost(item)) {
        return true;
      }
    }
  }

  if (isNodeInsidePillHost(event.target)) {
    return true;
  }

  return false;
}

export class FloatingPillController {
  private host: HTMLDivElement | null = null;
  private shadowRoot: ShadowRoot | null = null;
  private pillEl: HTMLDivElement | null = null;
  private statusTextEl: HTMLSpanElement | null = null;
  private pickerBtn: HTMLButtonElement | null = null;
  private saveBtn: HTMLButtonElement | null = null;
  private cancelBtn: HTMLButtonElement | null = null;

  private callbacks: Pick<FloatingPillOptions, 'onTogglePicker' | 'onSave' | 'onCancel'> | null =
    null;

  private state: PillState = {
    stepCount: 0,
    locale: 'vi',
    theme: 'system',
    pickerActive: false,
  };

  public mount(opts: FloatingPillOptions): void {
    this.unmount();
    document.getElementById(PILL_HOST_ID)?.remove();

    this.state = {
      stepCount: opts.stepCount,
      locale: opts.locale,
      theme: opts.theme,
      pickerActive: Boolean(opts.pickerActive),
    };
    this.callbacks = {
      onTogglePicker: opts.onTogglePicker,
      onSave: opts.onSave,
      onCancel: opts.onCancel,
    };

    const host = document.createElement('div');
    host.id = PILL_HOST_ID;
    host.setAttribute('data-vibeguard-ui', 'true');
    host.style.position = 'fixed';
    host.style.left = '50%';
    host.style.bottom = '20px';
    host.style.transform = 'translateX(-50%)';
    host.style.zIndex = '2147483647';
    host.style.margin = '0';
    host.style.padding = '0';
    host.style.border = '0';
    host.style.background = 'transparent';

    const shadow = host.attachShadow({ mode: 'open' });

    const styleEl = document.createElement('style');
    styleEl.textContent = PILL_STYLES;
    shadow.appendChild(styleEl);

    const pillEl = document.createElement('div');
    pillEl.className = 'vg-pill';
    pillEl.setAttribute('data-vg-pill', 'true');
    pillEl.setAttribute('role', 'region');
    pillEl.setAttribute('aria-label', 'VibeGuard Recorder');

    const statusWrap = document.createElement('div');
    statusWrap.className = 'vg-status';

    const dotEl = document.createElement('span');
    dotEl.className = 'vg-dot';
    dotEl.setAttribute('aria-hidden', 'true');

    const statusTextEl = document.createElement('span');
    statusTextEl.className = 'vg-status-text';
    statusTextEl.setAttribute('data-vg-status', 'true');

    statusWrap.appendChild(dotEl);
    statusWrap.appendChild(statusTextEl);

    const divider = document.createElement('span');
    divider.className = 'vg-divider';
    divider.setAttribute('aria-hidden', 'true');

    const pickerBtn = document.createElement('button');
    pickerBtn.type = 'button';
    pickerBtn.className = 'vg-btn vg-btn-picker';
    pickerBtn.setAttribute('data-vg-action', 'picker');

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'vg-btn vg-btn-save';
    saveBtn.setAttribute('data-vg-action', 'save');

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'vg-btn vg-btn-cancel';
    cancelBtn.setAttribute('data-vg-action', 'cancel');
    cancelBtn.textContent = '×';

    const stopMouseDown = (ev: Event): void => {
      ev.preventDefault();
      ev.stopPropagation();
    };

    pickerBtn.addEventListener('mousedown', stopMouseDown);
    saveBtn.addEventListener('mousedown', stopMouseDown);
    cancelBtn.addEventListener('mousedown', stopMouseDown);

    pickerBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.callbacks?.onTogglePicker();
    });

    saveBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.callbacks?.onSave();
    });

    cancelBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.callbacks?.onCancel();
    });

    // Prevent clicks on pill body from leaking into host app handlers
    for (const evtName of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'click'] as const) {
      pillEl.addEventListener(evtName, (ev) => {
        ev.stopPropagation();
      });
    }

    pillEl.appendChild(statusWrap);
    pillEl.appendChild(divider);
    pillEl.appendChild(pickerBtn);
    pillEl.appendChild(saveBtn);
    pillEl.appendChild(cancelBtn);
    shadow.appendChild(pillEl);

    document.documentElement.appendChild(host);

    this.host = host;
    this.shadowRoot = shadow;
    this.pillEl = pillEl;
    this.statusTextEl = statusTextEl;
    this.pickerBtn = pickerBtn;
    this.saveBtn = saveBtn;
    this.cancelBtn = cancelBtn;

    this.render();
  }

  public update(patch: FloatingPillUpdate): void {
    if (typeof patch.stepCount === 'number') {
      this.state.stepCount = patch.stepCount;
    }
    if (patch.locale !== undefined) {
      this.state.locale = patch.locale;
    }
    if (patch.theme !== undefined) {
      this.state.theme = patch.theme;
    }
    if (typeof patch.pickerActive === 'boolean') {
      this.state.pickerActive = patch.pickerActive;
    }

    if (this.host) {
      this.render();
    }
  }

  public unmount(): void {
    if (this.host) {
      this.host.remove();
    }
    this.host = null;
    this.shadowRoot = null;
    this.pillEl = null;
    this.statusTextEl = null;
    this.pickerBtn = null;
    this.saveBtn = null;
    this.cancelBtn = null;
    this.callbacks = null;
  }

  public isEventFromPill(event: Event): boolean {
    if (this.host && typeof event.composedPath === 'function') {
      const path = event.composedPath();
      if (path.includes(this.host) || (this.shadowRoot && path.includes(this.shadowRoot))) {
        return true;
      }
    }
    if (this.host && event.target === this.host) {
      return true;
    }
    return isEventFromPill(event);
  }

  public isMounted(): boolean {
    return this.host !== null && this.host.isConnected;
  }

  private render(): void {
    if (!this.pillEl || !this.statusTextEl || !this.pickerBtn || !this.saveBtn || !this.cancelBtn) {
      return;
    }

    const strings = getUiStrings(this.state.locale);
    const stepUnit =
      this.state.stepCount === 1 ? strings.stepUnitSingular : strings.stepUnit;

    this.pillEl.setAttribute('data-theme', this.state.theme);
    this.statusTextEl.textContent = `${strings.pillRecording} · ${this.state.stepCount} ${stepUnit}`;

    this.pickerBtn.textContent = this.state.pickerActive
      ? strings.pillCheckTextActive
      : strings.pillCheckText;
    this.pickerBtn.setAttribute('aria-pressed', this.state.pickerActive ? 'true' : 'false');
    this.pickerBtn.dataset.active = this.state.pickerActive ? 'true' : 'false';

    this.saveBtn.textContent = strings.pillSave;
    this.cancelBtn.setAttribute('aria-label', strings.pillCancel);
    this.cancelBtn.setAttribute('title', strings.pillCancel);
  }
}
