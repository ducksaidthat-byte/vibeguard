import type { LocatorBundle } from './types';

const MAX_TEXT_LENGTH = 80;
const MAX_CSS_PATH_DEPTH = 8;

const SKIP_TEXT_TAGS = new Set(['script', 'style', 'noscript', 'template']);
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
const BUTTON_INPUT_TYPES = new Set(['button', 'submit', 'reset']);
const FORM_CONTROL_TAGS = new Set(['input', 'textarea', 'select']);
const DISABLEABLE_TAGS = new Set(['button', 'input', 'select', 'textarea']);
const TEST_ID_ATTRS = ['data-testid', 'data-test', 'data-cy'] as const;

const ORIGINAL_GET_BOUNDING_CLIENT_RECT =
  typeof Element !== 'undefined' ? Element.prototype.getBoundingClientRect : undefined;

const UUID_REGEX = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const REACT_USE_ID_REGEX = /:[rR][0-9a-zA-Z]+:|«[rR][0-9a-zA-Z]+»|^:[a-zA-Z0-9_-]+:$|^_r_[0-9a-zA-Z]+_/;
const PURE_NUMERIC_REGEX = /^\d+$/;
const LONG_DIGIT_RUN_REGEX = /\d{6,}/;
const LONG_NUMERIC_SUFFIX_REGEX = /(?:^|[-_])\d{5,}$/;
const HEX_WITH_DIGIT_AND_LETTER_6 = /^(?=.*\d)(?=.*[a-f])[0-9a-f]{6,}$/i;
const HEX_WITH_DIGIT_AND_LETTER_8 = /^(?=.*\d)(?=.*[a-f])[0-9a-f]{8,}$/i;
const ALNUM_8 = /^[0-9a-zA-Z]{8,}$/;

function countAlphaDigitTransitions(segment: string): number {
  let transitions = 0;
  let prevKind: 'digit' | 'letter' | null = null;
  for (let i = 0; i < segment.length; i++) {
    const code = segment.charCodeAt(i);
    const kind: 'digit' | 'letter' | null =
      code >= 48 && code <= 57
        ? 'digit'
        : (code >= 65 && code <= 90) || (code >= 97 && code <= 122)
          ? 'letter'
          : null;
    if (kind && prevKind && kind !== prevKind) {
      transitions++;
    }
    if (kind) {
      prevKind = kind;
    }
  }
  return transitions;
}

function isRandomAlnumSegment(segment: string, isMultiSegment: boolean): boolean {
  if (!ALNUM_8.test(segment)) {
    return false;
  }
  const digitCount = (segment.match(/\d/g) ?? []).length;
  const letterCount = (segment.match(/[a-zA-Z]/g) ?? []).length;
  if (digitCount < 2 || letterCount < 2) {
    return false;
  }
  const hasUpper = /[A-Z]/.test(segment);
  const hasLower = /[a-z]/.test(segment);
  const transitions = countAlphaDigitTransitions(segment);

  if (isMultiSegment) {
    return (hasUpper && hasLower) || transitions >= 3;
  }
  return (hasUpper && hasLower && transitions >= 2) || transitions >= 4;
}

export function isDynamicId(id: string): boolean {
  const trimmed = id.trim();
  if (!trimmed) {
    return true;
  }
  if (REACT_USE_ID_REGEX.test(trimmed)) {
    return true;
  }
  if (UUID_REGEX.test(trimmed)) {
    return true;
  }
  if (PURE_NUMERIC_REGEX.test(trimmed)) {
    return true;
  }
  if (LONG_DIGIT_RUN_REGEX.test(trimmed) || LONG_NUMERIC_SUFFIX_REGEX.test(trimmed)) {
    return true;
  }
  if (HEX_WITH_DIGIT_AND_LETTER_8.test(trimmed)) {
    return true;
  }

  const segments = trimmed.split(/[-_]+/).filter(Boolean);
  if (segments.length >= 2) {
    for (const seg of segments) {
      if (HEX_WITH_DIGIT_AND_LETTER_6.test(seg)) {
        return true;
      }
      if (isRandomAlnumSegment(seg, true)) {
        return true;
      }
    }
  } else if (segments.length === 1 && isRandomAlnumSegment(segments[0], false)) {
    return true;
  }

  return false;
}

function escapeCssIdentifier(value: string): string {
  if (typeof globalThis.CSS !== 'undefined' && typeof globalThis.CSS.escape === 'function') {
    return globalThis.CSS.escape(value);
  }
  const str = String(value);
  const length = str.length;
  let result = '';
  const firstCodeUnit = length > 0 ? str.charCodeAt(0) : -1;

  for (let i = 0; i < length; i++) {
    const codeUnit = str.charCodeAt(i);
    if (codeUnit === 0x0000) {
      result += '\uFFFD';
      continue;
    }
    if (
      (codeUnit >= 0x0001 && codeUnit <= 0x001f) ||
      codeUnit === 0x007f ||
      (i === 0 && codeUnit >= 0x0030 && codeUnit <= 0x0039) ||
      (i === 1 && codeUnit >= 0x0030 && codeUnit <= 0x0039 && firstCodeUnit === 0x002d)
    ) {
      result += `\\${codeUnit.toString(16)} `;
      continue;
    }
    if (i === 0 && length === 1 && codeUnit === 0x002d) {
      result += `\\${str.charAt(i)}`;
      continue;
    }
    if (
      codeUnit >= 0x0080 ||
      codeUnit === 0x002d ||
      codeUnit === 0x005f ||
      (codeUnit >= 0x0030 && codeUnit <= 0x0039) ||
      (codeUnit >= 0x0041 && codeUnit <= 0x005a) ||
      (codeUnit >= 0x0061 && codeUnit <= 0x007a)
    ) {
      result += str.charAt(i);
      continue;
    }
    result += `\\${str.charAt(i)}`;
  }

  return result;
}

function escapeCssAttrValue(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\a ')
    .replace(/\r/g, '\\d ')
    .replace(/\f/g, '\\c ')
    .replace(/\0/g, '\uFFFD');
}

function safeQuerySelectorAll(root: Document | ParentNode, selector: string): Element[] {
  if (!selector) {
    return [];
  }
  try {
    return Array.from(root.querySelectorAll(selector));
  } catch {
    return [];
  }
}

function normalizeText(value: string | null | undefined, maxLength = MAX_TEXT_LENGTH): string {
  if (!value) {
    return '';
  }
  const collapsed = value.replace(/\s+/g, ' ').trim();
  if (!collapsed) {
    return '';
  }
  if (collapsed.length <= maxLength) {
    return collapsed;
  }
  return collapsed.slice(0, maxLength).trimEnd();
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

function getComputedStyleSafe(el: Element): CSSStyleDeclaration | null {
  try {
    const view = el.ownerDocument?.defaultView ?? (typeof window !== 'undefined' ? window : null);
    return view ? view.getComputedStyle(el) : null;
  } catch {
    return null;
  }
}

function collectVisibleText(node: Node, excludeEl?: Element, skipNestedControls = false): string {
  if (excludeEl && node === excludeEl) {
    return '';
  }
  if (node.nodeType === 3) {
    return node.nodeValue ?? '';
  }
  if (node.nodeType !== 1) {
    return '';
  }

  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  if (SKIP_TEXT_TAGS.has(tag)) {
    return '';
  }
  if (skipNestedControls && FORM_CONTROL_TAGS.has(tag)) {
    return '';
  }
  if (el.getAttribute('aria-hidden') === 'true' || el.hasAttribute('hidden')) {
    return '';
  }
  const inlineStyle = (el as HTMLElement).style;
  if (inlineStyle?.display === 'none' || inlineStyle?.visibility === 'hidden') {
    return '';
  }

  const parts: string[] = [];
  for (const child of Array.from(el.childNodes)) {
    parts.push(collectVisibleText(child, excludeEl, skipNestedControls));
  }
  const joined = parts.join('');
  if (BLOCK_TEXT_TAGS.has(tag)) {
    return ` ${joined} `;
  }
  return joined;
}

function getVisibleText(el: Element): string {
  const tag = el.tagName.toLowerCase();
  if (tag === 'input') {
    const type = (el.getAttribute('type') ?? 'text').toLowerCase();
    if (BUTTON_INPUT_TYPES.has(type)) {
      const value = el.getAttribute('value') ?? (el as HTMLInputElement).value;
      return normalizeText(value);
    }
    return '';
  }
  if (tag === 'textarea' || tag === 'select') {
    return '';
  }
  return normalizeText(collectVisibleText(el));
}

function getLabelTextFromLabelElement(label: Element, excludeControl?: Element): string {
  return normalizeText(collectVisibleText(label, excludeControl, true));
}

function getQueryRoot(el: Element): Document | ParentNode | null {
  const rootNode = typeof el.getRootNode === 'function' ? el.getRootNode() : el.ownerDocument;
  if (rootNode && 'querySelectorAll' in rootNode) {
    return rootNode as Document | ParentNode;
  }
  return el.ownerDocument ?? null;
}

function getAssociatedLabelText(el: Element): string {
  const queryRoot = getQueryRoot(el);

  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy && queryRoot) {
    const ids = labelledBy.trim().split(/\s+/).filter(Boolean);
    const labelParts: string[] = [];
    for (const refId of ids) {
      const matches = safeQuerySelectorAll(queryRoot, `[id="${escapeCssAttrValue(refId)}"]`);
      for (const refEl of matches) {
        const text = normalizeText(collectVisibleText(refEl));
        if (text) {
          labelParts.push(text);
        }
      }
    }
    const combined = normalizeText(labelParts.join(' '));
    if (combined) {
      return combined;
    }
  }

  const id = el.getAttribute('id')?.trim();
  if (id && queryRoot) {
    const labels = safeQuerySelectorAll(queryRoot, `label[for="${escapeCssAttrValue(id)}"]`);
    if (labels.length > 0) {
      const text = normalizeText(
        labels.map((label) => getLabelTextFromLabelElement(label, el)).join(' ')
      );
      if (text) {
        return text;
      }
    }
  }

  const wrappingLabel = el.closest('label');
  if (wrappingLabel && wrappingLabel !== el) {
    const text = getLabelTextFromLabelElement(wrappingLabel, el);
    if (text) {
      return text;
    }
  }

  return '';
}

function getTestId(el: Element): string | undefined {
  for (const attr of TEST_ID_ATTRS) {
    const value = el.getAttribute(attr)?.trim();
    if (value) {
      return value;
    }
  }
  return undefined;
}

function getImplicitRoleFromTag(tag: string, inputType?: string): string | undefined {
  switch (tag) {
    case 'button':
      return 'button';
    case 'a':
      return 'link';
    case 'textarea':
      return 'textbox';
    case 'select':
      return 'combobox';
    case 'input': {
      const normalizedType = (inputType ?? 'text').toLowerCase();
      if (BUTTON_INPUT_TYPES.has(normalizedType)) {
        return 'button';
      }
      if (normalizedType === 'checkbox') {
        return 'checkbox';
      }
      if (normalizedType === 'radio') {
        return 'radio';
      }
      if (normalizedType === 'search') {
        return 'searchbox';
      }
      return 'textbox';
    }
    default:
      return undefined;
  }
}

function getElementRole(el: Element): string | undefined {
  const explicitRole = el.getAttribute('role')?.trim().toLowerCase();
  if (explicitRole) {
    return explicitRole;
  }
  const tag = el.tagName.toLowerCase();
  const type = tag === 'input' ? (el.getAttribute('type') ?? 'text') : undefined;
  return getImplicitRoleFromTag(tag, type);
}

function getNthOfTypeInfo(el: Element): { index: number; total: number } {
  const parent = el.parentElement;
  if (!parent) {
    return { index: 1, total: 1 };
  }
  const tag = el.tagName.toLowerCase();
  let index = 0;
  let total = 0;
  for (const child of Array.from(parent.children)) {
    if (child.tagName.toLowerCase() === tag) {
      total++;
      if (child === el) {
        index = total;
      }
    }
  }
  return { index: index || 1, total: total || 1 };
}

export function buildStableCssPath(el: Element): string {
  const segments: string[] = [];
  let current: Element | null = el;
  let depth = 0;

  while (current && depth < MAX_CSS_PATH_DEPTH) {
    const tag = current.tagName.toLowerCase();
    if (tag === 'html') {
      break;
    }
    if (tag === 'body') {
      segments.push('body');
      break;
    }

    if (depth > 0) {
      const ancId = current.getAttribute('id')?.trim();
      if (ancId && !isDynamicId(ancId)) {
        const doc = current.ownerDocument;
        const isUnique =
          !doc ||
          safeQuerySelectorAll(doc, `[id="${escapeCssAttrValue(ancId)}"]`).length <= 1;
        if (isUnique) {
          segments.push(`${tag}#${escapeCssIdentifier(ancId)}`);
          break;
        }
      }
    }

    let segment = tag;
    if (depth === 0) {
      const nameAttr = current.getAttribute('name')?.trim();
      if (nameAttr && !isDynamicId(nameAttr)) {
        segment += `[name="${escapeCssAttrValue(nameAttr)}"]`;
      }
      if (tag === 'input' || tag === 'button') {
        const typeAttr = current.getAttribute('type')?.trim().toLowerCase();
        if (typeAttr) {
          segment += `[type="${escapeCssAttrValue(typeAttr)}"]`;
        }
      }
    }

    const explicitRole = current.getAttribute('role')?.trim().toLowerCase();
    if (explicitRole) {
      segment += `[role="${escapeCssAttrValue(explicitRole)}"]`;
    }

    const { index, total } = getNthOfTypeInfo(current);
    if (total > 1) {
      segment += `:nth-of-type(${index})`;
    }

    segments.push(segment);
    current = current.parentElement;
    depth++;
  }

  return segments.reverse().join(' > ');
}

export function extractTargetName(el: Element): string {
  const ariaLabel = normalizeText(el.getAttribute('aria-label'));
  if (ariaLabel) {
    return ariaLabel;
  }

  const labelText = getAssociatedLabelText(el);
  if (labelText) {
    return labelText;
  }

  const placeholder = normalizeText(el.getAttribute('placeholder'));
  if (placeholder) {
    return placeholder;
  }

  const visibleText = getVisibleText(el);
  if (visibleText) {
    return visibleText;
  }

  const name = normalizeText(el.getAttribute('name'));
  if (name) {
    return name;
  }

  const titleOrAlt = normalizeText(el.getAttribute('title') ?? el.getAttribute('alt'));
  if (titleOrAlt) {
    return titleOrAlt;
  }

  return el.tagName.toLowerCase();
}

export function extractLocatorBundle(el: Element): LocatorBundle {
  const tagName = el.tagName.toLowerCase();
  const bundle: LocatorBundle = {
    tagName,
    cssPath: buildStableCssPath(el),
  };

  const testId = getTestId(el);
  if (testId) {
    bundle.testId = testId;
  }

  const ariaLabel = normalizeText(el.getAttribute('aria-label'));
  if (ariaLabel) {
    bundle.ariaLabel = ariaLabel;
  }

  const role = getElementRole(el);
  if (role) {
    bundle.role = role;
  }

  const text = getVisibleText(el);
  if (text) {
    bundle.text = text;
  }

  const labelText = getAssociatedLabelText(el);
  if (labelText) {
    bundle.labelText = labelText;
  }

  const placeholder = normalizeText(el.getAttribute('placeholder'));
  if (placeholder) {
    bundle.placeholder = placeholder;
  }

  const name = el.getAttribute('name')?.trim();
  if (name) {
    bundle.name = name;
  }

  const id = el.getAttribute('id')?.trim();
  if (id && !isDynamicId(id)) {
    bundle.stableId = id;
  }

  return bundle;
}

function isJsdomEnvironment(): boolean {
  return typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent);
}

function isGetBoundingClientRectMocked(el: Element): boolean {
  const fn = el.getBoundingClientRect as unknown as { mock?: unknown };
  if (Object.prototype.hasOwnProperty.call(el, 'getBoundingClientRect')) {
    return true;
  }
  if (typeof fn?.mock !== 'undefined') {
    return true;
  }
  if (
    ORIGINAL_GET_BOUNDING_CLIENT_RECT &&
    el.getBoundingClientRect !== ORIGINAL_GET_BOUNDING_CLIENT_RECT
  ) {
    return true;
  }
  return false;
}

export function isElementVisible(el: Element): boolean {
  const tag = el.tagName.toLowerCase();
  if (tag === 'input' && (el.getAttribute('type') ?? '').toLowerCase() === 'hidden') {
    return false;
  }

  const elStyle = getComputedStyleSafe(el);
  const elVisibility = elStyle?.visibility || (el as HTMLElement).style?.visibility || '';
  if (elVisibility === 'hidden' || elVisibility === 'collapse') {
    return false;
  }

  let current: Element | null = el;
  while (current) {
    if (current.hasAttribute('hidden') || (current as HTMLElement).hidden === true) {
      return false;
    }

    const style = current === el ? elStyle : getComputedStyleSafe(current);
    const inlineStyle = (current as HTMLElement).style;

    const display = style?.display || inlineStyle?.display || '';
    if (display === 'none') {
      return false;
    }

    const opacity = style?.opacity || inlineStyle?.opacity || '';
    if (opacity !== '' && !Number.isNaN(Number(opacity)) && Number(opacity) === 0) {
      return false;
    }

    if (current !== el && elVisibility !== 'visible') {
      const ancVisibility = style?.visibility || inlineStyle?.visibility || '';
      if (ancVisibility === 'hidden' || ancVisibility === 'collapse') {
        return false;
      }
    }

    current = current.parentElement;
  }

  const rect = el.getBoundingClientRect();
  if (rect.width > 0 && rect.height > 0) {
    return true;
  }

  // Zero-size rect handling: strict in browsers and whenever explicitly mocked/styled;
  // allow unmocked jsdom elements whose default stub returns 0x0.
  if (!isJsdomEnvironment()) {
    return false;
  }
  if (isGetBoundingClientRectMocked(el)) {
    return false;
  }

  const width = elStyle?.width || (el as HTMLElement).style?.width || '';
  const height = elStyle?.height || (el as HTMLElement).style?.height || '';
  if ((width === '0px' || width === '0') && (height === '0px' || height === '0')) {
    return false;
  }

  return true;
}

export function isElementDisabled(el: Element): boolean {
  if (el.hasAttribute('disabled')) {
    return true;
  }
  if ('disabled' in el && Boolean((el as HTMLButtonElement).disabled)) {
    return true;
  }
  if (el.getAttribute('aria-disabled')?.trim().toLowerCase() === 'true') {
    return true;
  }
  if (DISABLEABLE_TAGS.has(el.tagName.toLowerCase())) {
    const disabledFieldset = el.closest('fieldset[disabled]');
    if (disabledFieldset) {
      const firstLegend = Array.from(disabledFieldset.children).find(
        (child) => child.tagName.toLowerCase() === 'legend'
      );
      if (!firstLegend || !firstLegend.contains(el)) {
        return true;
      }
    }
  }
  return false;
}

function getRoleCandidatesSelector(role: string): string {
  const escapedRole = escapeCssAttrValue(role);
  const selectors = [`[role="${escapedRole}"]`];

  switch (role) {
    case 'button':
      selectors.push('button', 'input[type="button"]', 'input[type="submit"]', 'input[type="reset"]');
      break;
    case 'link':
      selectors.push('a');
      break;
    case 'textbox':
      selectors.push('input', 'textarea');
      break;
    case 'searchbox':
      selectors.push('input[type="search"]');
      break;
    case 'combobox':
      selectors.push('select');
      break;
    case 'checkbox':
      selectors.push('input[type="checkbox"]');
      break;
    case 'radio':
      selectors.push('input[type="radio"]');
      break;
    default:
      break;
  }

  return selectors.join(', ');
}

function scoreCandidate(el: HTMLElement, bundle: LocatorBundle): number {
  let score = 0;

  if (bundle.testId && getTestId(el) === bundle.testId) {
    score += 10;
  }
  if (bundle.ariaLabel) {
    const elAria = normalizeText(el.getAttribute('aria-label'));
    if (elAria === normalizeText(bundle.ariaLabel)) {
      score += 8;
    }
  }
  if (bundle.labelText) {
    const elLabel = getAssociatedLabelText(el);
    if (elLabel === normalizeText(bundle.labelText)) {
      score += 6;
    }
  }
  if (bundle.placeholder) {
    const elPlaceholder = normalizeText(el.getAttribute('placeholder'));
    if (elPlaceholder === normalizeText(bundle.placeholder)) {
      score += 6;
    }
  }
  if (bundle.name && el.getAttribute('name')?.trim() === bundle.name) {
    score += 6;
  }
  if (bundle.text) {
    const expectedText = normalizeText(bundle.text);
    const actualText = getVisibleText(el);
    if (actualText === expectedText) {
      score += 6;
    } else if (actualText.toLowerCase() === expectedText.toLowerCase()) {
      score += 3;
    }
  }
  if (bundle.stableId && !isDynamicId(bundle.stableId) && el.getAttribute('id')?.trim() === bundle.stableId) {
    score += 4;
  }
  if (bundle.role && getElementRole(el) === bundle.role.toLowerCase()) {
    score += 3;
  }
  if (bundle.tagName && el.tagName.toLowerCase() === bundle.tagName.toLowerCase()) {
    score += 2;
  }

  return score;
}

function pickBestVisibleCandidate(
  rawCandidates: Element[],
  bundle: LocatorBundle,
  root: Document | ParentNode
): HTMLElement | null {
  const seen = new Set<HTMLElement>();
  const visible: HTMLElement[] = [];

  for (const candidate of rawCandidates) {
    if (isHtmlElement(candidate) && !seen.has(candidate) && isElementVisible(candidate)) {
      seen.add(candidate);
      visible.push(candidate);
    }
  }

  if (visible.length === 0) {
    return null;
  }
  if (visible.length === 1) {
    return visible[0];
  }

  const scored = visible.map((el) => ({ el, score: scoreCandidate(el, bundle) }));
  const maxScore = Math.max(...scored.map((item) => item.score));
  const topCandidates = scored.filter((item) => item.score === maxScore).map((item) => item.el);

  if (topCandidates.length === 1) {
    return topCandidates[0];
  }

  // Tie-break identical multi-matches with cssPath if it uniquely distinguishes one
  if (bundle.cssPath) {
    const cssMatches = new Set(safeQuerySelectorAll(root, bundle.cssPath));
    const cssMatched = topCandidates.filter((el) => cssMatches.has(el));
    if (cssMatched.length === 1) {
      return cssMatched[0];
    }
  }

  const enabled = topCandidates.find((el) => !isElementDisabled(el));
  return enabled ?? topCandidates[0];
}

function findByLabelText(labelText: string, root: Document | ParentNode): Element[] {
  const expected = normalizeText(labelText);
  if (!expected) {
    return [];
  }

  const results: Element[] = [];
  const labels = safeQuerySelectorAll(root, 'label');
  for (const label of labels) {
    const text = getLabelTextFromLabelElement(label);
    if (text === expected) {
      const forAttr = label.getAttribute('for')?.trim();
      if (forAttr) {
        results.push(...safeQuerySelectorAll(root, `[id="${escapeCssAttrValue(forAttr)}"]`));
      } else {
        const nested = safeQuerySelectorAll(
          label,
          'input, textarea, select, [role="textbox"], [role="combobox"], [role="checkbox"], [role="radio"]'
        );
        results.push(...nested);
      }
    }
  }

  const ariaLabelledElements = safeQuerySelectorAll(root, '[aria-labelledby]');
  for (const el of ariaLabelledElements) {
    if (getAssociatedLabelText(el) === expected) {
      results.push(el);
    }
  }

  return results;
}

function findByRoleAndText(
  bundle: LocatorBundle,
  root: Document | ParentNode
): Element[] {
  const expectedText = normalizeText(bundle.text);
  if (!expectedText) {
    return [];
  }

  const effectiveRole =
    bundle.role?.trim().toLowerCase() ?? getImplicitRoleFromTag(bundle.tagName.toLowerCase());

  const selector = effectiveRole
    ? getRoleCandidatesSelector(effectiveRole)
    : escapeCssIdentifier(bundle.tagName.toLowerCase());

  const pool = safeQuerySelectorAll(root, selector);
  const exactMatches: Element[] = [];
  const caseInsensitiveMatches: Element[] = [];
  const expectedLower = expectedText.toLowerCase();

  for (const el of pool) {
    const actualText = getVisibleText(el);
    if (!actualText) {
      continue;
    }
    if (actualText === expectedText) {
      exactMatches.push(el);
    } else if (actualText.toLowerCase() === expectedLower) {
      caseInsensitiveMatches.push(el);
    }
  }

  return exactMatches.length > 0 ? exactMatches : caseInsensitiveMatches;
}

export function resolveLocator(
  bundle: LocatorBundle,
  root: Document | ParentNode = document
): { element: HTMLElement | null; matchedStrategy: string | null } {
  // Priority 1: Explicit test attributes (data-testid, data-test, data-cy)
  if (bundle.testId) {
    const escaped = escapeCssAttrValue(bundle.testId);
    const selector = TEST_ID_ATTRS.map((attr) => `[${attr}="${escaped}"]`).join(', ');
    const matched = pickBestVisibleCandidate(safeQuerySelectorAll(root, selector), bundle, root);
    if (matched) {
      return { element: matched, matchedStrategy: 'testId' };
    }
  }

  // Priority 2: Accessibility label (aria-label)
  if (bundle.ariaLabel) {
    const expected = normalizeText(bundle.ariaLabel);
    const candidates = safeQuerySelectorAll(root, '[aria-label]').filter(
      (el) => normalizeText(el.getAttribute('aria-label')) === expected
    );
    const matched = pickBestVisibleCandidate(candidates, bundle, root);
    if (matched) {
      return { element: matched, matchedStrategy: 'ariaLabel' };
    }
  }

  // Priority 3a: Associated form label text
  if (bundle.labelText) {
    const matched = pickBestVisibleCandidate(findByLabelText(bundle.labelText, root), bundle, root);
    if (matched) {
      return { element: matched, matchedStrategy: 'labelText' };
    }
  }

  // Priority 3b: Input placeholder
  if (bundle.placeholder) {
    const expected = normalizeText(bundle.placeholder);
    const candidates = safeQuerySelectorAll(root, '[placeholder]').filter(
      (el) => normalizeText(el.getAttribute('placeholder')) === expected
    );
    const matched = pickBestVisibleCandidate(candidates, bundle, root);
    if (matched) {
      return { element: matched, matchedStrategy: 'placeholder' };
    }
  }

  // Priority 3c: Form field name
  if (bundle.name) {
    const escaped = escapeCssAttrValue(bundle.name);
    const matched = pickBestVisibleCandidate(
      safeQuerySelectorAll(root, `[name="${escaped}"]`),
      bundle,
      root
    );
    if (matched) {
      return { element: matched, matchedStrategy: 'name' };
    }
  }

  // Priority 4: Role + normalized visible text
  if (bundle.text) {
    const matched = pickBestVisibleCandidate(findByRoleAndText(bundle, root), bundle, root);
    if (matched) {
      return { element: matched, matchedStrategy: 'role+text' };
    }
  }

  // Priority 5: Stable ID (never dynamic)
  if (bundle.stableId && !isDynamicId(bundle.stableId)) {
    const escaped = escapeCssAttrValue(bundle.stableId);
    const matched = pickBestVisibleCandidate(
      safeQuerySelectorAll(root, `[id="${escaped}"]`),
      bundle,
      root
    );
    if (matched) {
      return { element: matched, matchedStrategy: 'stableId' };
    }
  }

  // Priority 6: Fallback structural CSS path
  if (bundle.cssPath) {
    const matched = pickBestVisibleCandidate(
      safeQuerySelectorAll(root, bundle.cssPath),
      bundle,
      root
    );
    if (matched) {
      return { element: matched, matchedStrategy: 'cssPath' };
    }
  }

  return { element: null, matchedStrategy: null };
}
