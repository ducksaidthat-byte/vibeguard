import { extractLocatorBundle, extractTargetName } from '../shared/locator';
import type { RecordedStep } from '../shared/types';
import { isEventFromPill } from './pill';

const INTERACTIVE_SELECTOR =
  'button, a, [role="button"], [role="link"], [role="tab"], [role="menuitem"], input, select, textarea, label';

const SENSITIVE_FIELD_RE = /password|passwd|secret/i;

const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'submit',
  'reset',
  'checkbox',
  'radio',
  'file',
  'image',
  'hidden',
]);

const PICKER_OVERLAY_ID = 'vibeguard-picker-overlay';
const MAX_VERIFY_TEXT_LENGTH = 160;
const LABEL_CLICK_DEDUP_MS = 50;

export interface DomRecorderCallbacks {
  flowOrigin?: string;
  navCheckDelayMs?: number;
  onStepRecorded: (step: RecordedStep) => void;
  onStepUpdated?: (stepId: string, patch: Partial<RecordedStep>) => void;
  onPickerModeChange?: (active: boolean) => void;
  shouldIgnoreEvent?: (event: Event) => boolean;
}

interface PendingInputState {
  element: HTMLInputElement | HTMLTextAreaElement;
  value: string;
  isSensitive: boolean;
}

interface PendingNavWatch {
  stepId: string;
  beforePathname: string;
  quickTimer: ReturnType<typeof setTimeout> | null;
  settleTimer: ReturnType<typeof setTimeout> | null;
}

let stepIdCounter = 0;

function generateStepId(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  stepIdCounter += 1;
  return `vg-step-${Date.now()}-${stepIdCounter}`;
}

function isHtmlElement(node: Element | null | undefined): node is HTMLElement {
  if (!node || node.nodeType !== 1) {
    return false;
  }
  return (
    (typeof HTMLElement !== 'undefined' && node instanceof HTMLElement) ||
    typeof (node as HTMLElement).focus === 'function'
  );
}

function resolveLabelControl(label: Element): HTMLElement | null {
  const forId = label.getAttribute('for')?.trim();
  if (forId) {
    const rootNode = typeof label.getRootNode === 'function' ? label.getRootNode() : label.ownerDocument;
    if (rootNode && 'getElementById' in rootNode && typeof rootNode.getElementById === 'function') {
      const byId = (rootNode as Document).getElementById(forId);
      if (isHtmlElement(byId)) {
        return byId;
      }
    }
    const doc = label.ownerDocument;
    if (doc) {
      const byId = doc.getElementById(forId);
      if (isHtmlElement(byId)) {
        return byId;
      }
    }
  }

  const labelEl = label as HTMLLabelElement;
  if (isHtmlElement(labelEl.control)) {
    return labelEl.control;
  }

  const nestedControl = label.querySelector('input, select, textarea, button');
  if (isHtmlElement(nestedControl)) {
    return nestedControl;
  }

  return null;
}

export function findInteractiveTarget(el: Element): HTMLElement {
  const matched = typeof el.closest === 'function' ? el.closest(INTERACTIVE_SELECTOR) : null;
  if (matched) {
    if (matched.tagName.toLowerCase() === 'label') {
      const resolvedControl = resolveLabelControl(matched);
      if (resolvedControl) {
        return resolvedControl;
      }
    }
    if (isHtmlElement(matched)) {
      return matched;
    }
  }

  // Fallback: climb from SVG/non-HTML nodes to nearest HTMLElement
  let current: Element | null = el;
  while (current) {
    if (isHtmlElement(current)) {
      return current;
    }
    current = current.parentElement;
  }

  return el as unknown as HTMLElement;
}

export function isSensitiveInput(el: Element): boolean {
  const tag = el.tagName.toLowerCase();
  const role = (el.getAttribute('role') ?? '').trim().toLowerCase();
  const isInputControl = tag === 'input' || tag === 'textarea' || role === 'textbox';
  if (!isInputControl) {
    return false;
  }

  const attrType = (el.getAttribute('type') ?? '').trim().toLowerCase();
  const propType =
    tag === 'input' ? ((el as HTMLInputElement).type ?? '').trim().toLowerCase() : '';
  if (attrType === 'password' || propType === 'password') {
    return true;
  }

  const autocomplete = el.getAttribute('autocomplete') ?? '';
  if (SENSITIVE_FIELD_RE.test(autocomplete)) {
    return true;
  }

  const name = el.getAttribute('name') ?? '';
  if (SENSITIVE_FIELD_RE.test(name)) {
    return true;
  }

  return false;
}

function isTextLikeInput(el: Element): el is HTMLInputElement | HTMLTextAreaElement {
  const tag = el.tagName.toLowerCase();
  if (tag === 'textarea') {
    return true;
  }
  if (tag === 'input') {
    const type = (el.getAttribute('type') ?? (el as HTMLInputElement).type ?? 'text')
      .trim()
      .toLowerCase();
    return !NON_TEXT_INPUT_TYPES.has(type);
  }
  return false;
}

function normalizeVerifyText(raw: string | null | undefined): string {
  if (!raw) {
    return '';
  }
  const collapsed = raw.replace(/\s+/g, ' ').trim();
  if (!collapsed) {
    return '';
  }
  if (collapsed.length <= MAX_VERIFY_TEXT_LENGTH) {
    return collapsed;
  }
  return collapsed.slice(0, MAX_VERIFY_TEXT_LENGTH).trimEnd();
}

function extractElementVerifyText(el: Element): { target: Element; text: string } | null {
  let current: Element | null = el;
  while (current && current !== document.body && current !== document.documentElement) {
    const htmlEl = current as HTMLElement;
    const raw =
      typeof htmlEl.innerText === 'string' && htmlEl.innerText.trim().length > 0
        ? htmlEl.innerText
        : current.textContent;
    const text = normalizeVerifyText(raw);
    if (text) {
      return { target: current, text };
    }
    current = current.parentElement;
  }
  return null;
}

export class DomRecorder {
  private active = false;
  private pickerMode = false;
  private callbacks: DomRecorderCallbacks | null = null;
  private flowOrigin = '';
  private navCheckDelayMs = 250;

  private pendingInput: PendingInputState | null = null;
  private lastFlushed: { element: Element; value: string } | null = null;
  private lastLabelActivation: { control: Element; timestamp: number } | null = null;
  private pendingNav: PendingNavWatch | null = null;

  private pickerOverlay: HTMLDivElement | null = null;
  private savedCursor: string | null = null;

  public start(callbacks: DomRecorderCallbacks): void {
    this.stop();

    this.callbacks = callbacks;
    this.flowOrigin = callbacks.flowOrigin ?? window.location.origin;
    this.navCheckDelayMs = callbacks.navCheckDelayMs ?? 250;
    this.active = true;
    this.pickerMode = false;
    this.pendingInput = null;
    this.lastFlushed = null;
    this.lastLabelActivation = null;

    document.addEventListener('click', this.onClick, true);
    document.addEventListener('mousedown', this.onMouseDown, true);
    document.addEventListener('mousemove', this.onMouseMove, true);
    document.addEventListener('input', this.onInput, true);
    document.addEventListener('change', this.onChange, true);
    document.addEventListener('blur', this.onBlur, true);
    document.addEventListener('keydown', this.onKeyDown, true);
    window.addEventListener('popstate', this.onRouteEvent);
    window.addEventListener('hashchange', this.onRouteEvent);
  }

  public stop(): void {
    if (!this.active) {
      return;
    }

    this.clearPendingNavWatch();
    this.teardownPickerVisuals();

    document.removeEventListener('click', this.onClick, true);
    document.removeEventListener('mousedown', this.onMouseDown, true);
    document.removeEventListener('mousemove', this.onMouseMove, true);
    document.removeEventListener('input', this.onInput, true);
    document.removeEventListener('change', this.onChange, true);
    document.removeEventListener('blur', this.onBlur, true);
    document.removeEventListener('keydown', this.onKeyDown, true);
    window.removeEventListener('popstate', this.onRouteEvent);
    window.removeEventListener('hashchange', this.onRouteEvent);

    this.active = false;
    this.pickerMode = false;
    this.pendingInput = null;
    this.lastFlushed = null;
    this.lastLabelActivation = null;
    this.callbacks = null;
  }

  public isRecording(): boolean {
    return this.active;
  }

  public isPickerMode(): boolean {
    return this.pickerMode;
  }

  public setPickerMode(active: boolean): void {
    if (!this.active) {
      return;
    }
    this.pickerMode = active;
    if (active) {
      this.setupPickerVisuals();
    } else {
      this.teardownPickerVisuals();
    }
  }

  public flushPendingInput(): RecordedStep | null {
    if (!this.pendingInput) {
      return null;
    }

    const { element, value, isSensitive } = this.pendingInput;
    this.pendingInput = null;
    this.lastFlushed = { element, value };

    const step: RecordedStep = {
      id: generateStepId(),
      type: 'fill',
      targetName: extractTargetName(element),
      locator: extractLocatorBundle(element),
      value,
      isSensitive,
    };

    this.callbacks?.onStepRecorded(step);
    return step;
  }

  private shouldIgnore(event: Event): boolean {
    if (isEventFromPill(event)) {
      return true;
    }
    if (this.callbacks?.shouldIgnoreEvent?.(event)) {
      return true;
    }
    return false;
  }

  private setupPickerVisuals(): void {
    if (!this.pickerOverlay) {
      const overlay = document.createElement('div');
      overlay.id = PICKER_OVERLAY_ID;
      overlay.setAttribute('data-vibeguard-ui', 'true');
      overlay.style.position = 'fixed';
      overlay.style.pointerEvents = 'none';
      overlay.style.zIndex = '2147483646';
      overlay.style.border = '2px solid #F97316';
      overlay.style.background = 'rgba(249, 115, 22, 0.1)';
      overlay.style.borderRadius = '4px';
      overlay.style.boxSizing = 'border-box';
      overlay.style.display = 'none';
      document.documentElement.appendChild(overlay);
      this.pickerOverlay = overlay;
    }

    if (this.savedCursor === null) {
      this.savedCursor = document.documentElement.style.cursor;
      document.documentElement.style.cursor = 'crosshair';
    }
  }

  private teardownPickerVisuals(): void {
    if (this.pickerOverlay) {
      this.pickerOverlay.remove();
      this.pickerOverlay = null;
    }
    if (this.savedCursor !== null) {
      document.documentElement.style.cursor = this.savedCursor;
      this.savedCursor = null;
    }
  }

  private updatePickerHighlight(target: Element): void {
    if (!this.pickerOverlay) {
      return;
    }
    const rect = target.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      this.pickerOverlay.style.display = 'none';
      return;
    }
    this.pickerOverlay.style.display = 'block';
    this.pickerOverlay.style.top = `${rect.top}px`;
    this.pickerOverlay.style.left = `${rect.left}px`;
    this.pickerOverlay.style.width = `${rect.width}px`;
    this.pickerOverlay.style.height = `${rect.height}px`;
  }

  private clearPendingNavWatch(): void {
    if (!this.pendingNav) {
      return;
    }
    if (this.pendingNav.quickTimer !== null) {
      clearTimeout(this.pendingNav.quickTimer);
    }
    if (this.pendingNav.settleTimer !== null) {
      clearTimeout(this.pendingNav.settleTimer);
    }
    this.pendingNav = null;
  }

  private checkPendingNavigation(finalize: boolean): void {
    const watch = this.pendingNav;
    if (!watch) {
      return;
    }

    const currentOrigin = window.location.origin;
    const currentPathname = window.location.pathname;

    if (currentOrigin === this.flowOrigin && currentPathname !== watch.beforePathname) {
      this.clearPendingNavWatch();
      this.callbacks?.onStepUpdated?.(watch.stepId, {
        expectedPathnameAfter: currentPathname,
      });
      return;
    }

    if (finalize) {
      this.clearPendingNavWatch();
    }
  }

  private watchNavigationForStep(stepId: string, beforePathname: string): void {
    // Check if an earlier step already caused a route change before replacing it
    this.checkPendingNavigation(true);

    const watch: PendingNavWatch = {
      stepId,
      beforePathname,
      quickTimer: setTimeout(() => {
        this.checkPendingNavigation(false);
      }, 0),
      settleTimer: setTimeout(() => {
        this.checkPendingNavigation(true);
      }, this.navCheckDelayMs),
    };

    this.pendingNav = watch;
  }

  private exitPickerMode(): void {
    if (!this.pickerMode) {
      return;
    }
    this.setPickerMode(false);
    this.callbacks?.onPickerModeChange?.(false);
  }

  private readonly onRouteEvent = (): void => {
    if (!this.active) {
      return;
    }
    this.checkPendingNavigation(false);
  };

  private readonly onMouseDown = (event: MouseEvent): void => {
    if (!this.active || !this.pickerMode) {
      return;
    }
    if (this.shouldIgnore(event)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  private readonly onMouseMove = (event: MouseEvent): void => {
    if (!this.active || !this.pickerMode) {
      return;
    }
    if (this.shouldIgnore(event)) {
      if (this.pickerOverlay) {
        this.pickerOverlay.style.display = 'none';
      }
      return;
    }
    const target = event.target;
    if (target instanceof Element) {
      this.updatePickerHighlight(target);
    }
  };

  private readonly onClick = (event: MouseEvent): void => {
    if (!this.active) {
      return;
    }
    if (this.shouldIgnore(event)) {
      return;
    }

    const rawTarget = event.target;
    if (!(rawTarget instanceof Element)) {
      return;
    }

    // Picker mode: capture visible text assertion and exit picker without firing host click
    if (this.pickerMode) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();

      this.flushPendingInput();

      const extracted = extractElementVerifyText(rawTarget);
      if (extracted) {
        const step: RecordedStep = {
          id: generateStepId(),
          type: 'verifyText',
          targetName: extracted.text.slice(0, 80),
          locator: extractLocatorBundle(extracted.target),
          value: extracted.text,
        };
        this.callbacks?.onStepRecorded(step);
      }

      this.exitPickerMode();
      return;
    }

    const target = findInteractiveTarget(rawTarget);

    // Deduplicate browser-synthesized control click immediately following a <label> click
    const now = Date.now();
    if (
      this.lastLabelActivation &&
      this.lastLabelActivation.control === target &&
      now - this.lastLabelActivation.timestamp <= LABEL_CLICK_DEDUP_MS &&
      rawTarget === target
    ) {
      this.lastLabelActivation = null;
      return;
    }

    const clickedLabel = rawTarget.closest('label');
    if (clickedLabel && rawTarget !== target) {
      this.lastLabelActivation = { control: target, timestamp: now };
    } else {
      this.lastLabelActivation = null;
    }

    // Flush any pending typing on a different control before processing this click
    if (this.pendingInput && this.pendingInput.element !== target) {
      this.flushPendingInput();
    }

    // Clicking a text input or <select> just focuses/opens it; the fill/select event records it
    if (isTextLikeInput(target) || target.tagName.toLowerCase() === 'select') {
      return;
    }

    const beforePathname = window.location.pathname;
    const step: RecordedStep = {
      id: generateStepId(),
      type: 'click',
      targetName: extractTargetName(target),
      locator: extractLocatorBundle(target),
    };

    this.callbacks?.onStepRecorded(step);
    this.watchNavigationForStep(step.id, beforePathname);
  };

  private readonly onInput = (event: Event): void => {
    if (!this.active || this.pickerMode) {
      return;
    }
    if (this.shouldIgnore(event)) {
      return;
    }

    const target = event.target;
    if (!(target instanceof Element) || !isTextLikeInput(target)) {
      return;
    }

    if (this.pendingInput && this.pendingInput.element !== target) {
      this.flushPendingInput();
    }

    this.pendingInput = {
      element: target,
      value: target.value,
      isSensitive: isSensitiveInput(target),
    };
  };

  private readonly onChange = (event: Event): void => {
    if (!this.active || this.pickerMode) {
      return;
    }
    if (this.shouldIgnore(event)) {
      return;
    }

    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }

    if (target.tagName.toLowerCase() === 'select') {
      this.flushPendingInput();
      const selectEl = target as HTMLSelectElement;
      const step: RecordedStep = {
        id: generateStepId(),
        type: 'select',
        targetName: extractTargetName(selectEl),
        locator: extractLocatorBundle(selectEl),
        value: selectEl.value,
      };
      this.callbacks?.onStepRecorded(step);
      return;
    }

    if (isTextLikeInput(target)) {
      if (this.pendingInput && this.pendingInput.element === target) {
        this.pendingInput.value = target.value;
        this.flushPendingInput();
      } else if (
        !this.lastFlushed ||
        this.lastFlushed.element !== target ||
        this.lastFlushed.value !== target.value
      ) {
        this.pendingInput = {
          element: target,
          value: target.value,
          isSensitive: isSensitiveInput(target),
        };
        this.flushPendingInput();
      }
    }
  };

  private readonly onBlur = (event: FocusEvent): void => {
    if (!this.active || this.pickerMode) {
      return;
    }
    if (this.shouldIgnore(event)) {
      return;
    }

    const target = event.target;
    if (this.pendingInput && target === this.pendingInput.element) {
      this.flushPendingInput();
    }
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (!this.active) {
      return;
    }
    if (this.shouldIgnore(event)) {
      return;
    }

    if (event.key === 'Escape' && this.pickerMode) {
      event.preventDefault();
      event.stopPropagation();
      this.exitPickerMode();
      return;
    }

    if (this.pickerMode) {
      return;
    }

    if (event.key === 'Enter') {
      const target = event.target;
      if (!(target instanceof Element)) {
        return;
      }

      const tag = target.tagName.toLowerCase();
      const isFormInput =
        isTextLikeInput(target) ||
        tag === 'select' ||
        (target as HTMLElement).isContentEditable === true;

      if (!isFormInput) {
        return;
      }

      this.flushPendingInput();

      const beforePathname = window.location.pathname;
      const step: RecordedStep = {
        id: generateStepId(),
        type: 'pressEnter',
        targetName: extractTargetName(target),
        locator: extractLocatorBundle(target),
      };

      this.callbacks?.onStepRecorded(step);
      this.watchNavigationForStep(step.id, beforePathname);
    }
  };
}
