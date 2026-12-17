import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocatorBundle } from '../../src/shared/types';
import {
  buildStableCssPath,
  extractLocatorBundle,
  extractTargetName,
  isDynamicId,
  isElementDisabled,
  isElementVisible,
  resolveLocator,
} from '../../src/shared/locator';

function mockRect(
  el: Element,
  rect: Partial<DOMRect> = { width: 120, height: 36, top: 10, left: 10, right: 130, bottom: 46 }
): void {
  const fullRect: DOMRect = {
    x: rect.left ?? 0,
    y: rect.top ?? 0,
    width: rect.width ?? 0,
    height: rect.height ?? 0,
    top: rect.top ?? 0,
    left: rect.left ?? 0,
    right: rect.right ?? (rect.left ?? 0) + (rect.width ?? 0),
    bottom: rect.bottom ?? (rect.top ?? 0) + (rect.height ?? 0),
    toJSON() {
      return this;
    },
  };
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(fullRect);
}

describe('locator engine', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('flags Radix (:r1:), UUID, purely numeric, and hash-suffixed IDs as dynamic while keeping semantic IDs like "checkout-btn"', () => {
    // Dynamic IDs -> true
    expect(isDynamicId(':r0:')).toBe(true);
    expect(isDynamicId(':r1:')).toBe(true);
    expect(isDynamicId(':r1a:')).toBe(true);
    expect(isDynamicId(':R2k:')).toBe(true);
    expect(isDynamicId('radix-:r0:')).toBe(true);
    expect(isDynamicId('radix-:r12:-trigger')).toBe(true);
    expect(isDynamicId('550e8400-e29b-41d4-a716-446655440000')).toBe(true);
    expect(isDynamicId('input-550e8400-e29b-41d4-a716-446655440000')).toBe(true);
    expect(isDynamicId('12345')).toBe(true);
    expect(isDynamicId('0')).toBe(true);
    expect(isDynamicId('btn-a1b2c3d4')).toBe(true);
    expect(isDynamicId('field_9f8e7d')).toBe(true);
    expect(isDynamicId('input-x7K9mP2q')).toBe(true);
    expect(isDynamicId('item-k9x2m7p4')).toBe(true);
    expect(isDynamicId('mui-123456')).toBe(true);
    expect(isDynamicId('a1b2c3d4e5f6')).toBe(true);
    expect(isDynamicId('')).toBe(true);
    expect(isDynamicId('   ')).toBe(true);

    // Semantic IDs -> false
    expect(isDynamicId('checkout-btn')).toBe(false);
    expect(isDynamicId('email-input')).toBe(false);
    expect(isDynamicId('login-form')).toBe(false);
    expect(isDynamicId('submit_button')).toBe(false);
    expect(isDynamicId('step-2')).toBe(false);
    expect(isDynamicId('address-line-2')).toBe(false);
    expect(isDynamicId('userEmail')).toBe(false);
    expect(isDynamicId('oauth2-login')).toBe(false);
    expect(isDynamicId('feedback-form')).toBe(false);
  });

  it('extracts LocatorBundle with associated <label for="..."> and skips Tailwind/hashed classes in cssPath', () => {
    document.body.innerHTML = `
      <main id="checkout-section" class="flex flex-col gap-4 p-6 bg-[#FAFAFA] Checkout_wrapper__a9f3e2">
        <form class="space-y-4 sm:grid-cols-2 Form_card__8kL2mP">
          <div id=":r0:" class="relative w-full">
            <label for=":r1a:">  Email   Address  </label>
            <input
              id=":r1a:"
              name="email"
              type="email"
              placeholder="you@example.com"
              class="w-full px-3 py-2 border rounded-lg hover:border-gray-400 Input_field__9f8e7d"
            />
          </div>
          <label class="flex items-center gap-2">
            Country
            <select name="country" class="px-2 py-1 Select_box__1a2b3c">
              <option value="vn">Vietnam</option>
              <option value="us">United States</option>
            </select>
          </label>
        </form>
      </main>
    `;

    const emailInput = document.querySelector('input[name="email"]')!;
    const bundle = extractLocatorBundle(emailInput);

    expect(bundle.labelText).toBe('Email Address');
    expect(bundle.placeholder).toBe('you@example.com');
    expect(bundle.name).toBe('email');
    expect(bundle.role).toBe('textbox');
    expect(bundle.tagName).toBe('input');
    // Dynamic Radix ID must be omitted
    expect(bundle.stableId).toBeUndefined();

    // cssPath must not contain Tailwind classes, CSS-module hashes, or dynamic IDs
    const cssPath = buildStableCssPath(emailInput);
    expect(bundle.cssPath).toBe(cssPath);
    expect(cssPath).not.toMatch(/w-full|px-3|py-2|rounded-lg|hover:|Input_field|Checkout_wrapper|Form_card|:r0:|:r1a:/);
    expect(document.querySelector(cssPath)).toBe(emailInput);

    // Wrapping <label> should exclude nested <select> option texts
    const countrySelect = document.querySelector('select[name="country"]')!;
    const selectBundle = extractLocatorBundle(countrySelect);
    expect(selectBundle.labelText).toBe('Country');
    expect(extractTargetName(countrySelect)).toBe('Country');
  });

  it('extracts concise human-readable target names with strict priority and 80-char truncation', () => {
    document.body.innerHTML = `
      <button id="b1" aria-label="  Close   Dialog  ">×</button>
      <label for="i1">Full Name</label>
      <input id="i1" placeholder="Jane Doe" name="fullName" />
      <input id="i2" placeholder="Search items..." name="q" />
      <button id="b2">   Place   Order   Now   </button>
      <input id="i3" name="coupon_code" />
      <button id="b3"><svg aria-hidden="true"><path /></svg></button>
      <button id="b4">${'Very long button text '.repeat(8)}</button>
    `;

    expect(extractTargetName(document.getElementById('b1')!)).toBe('Close Dialog');
    expect(extractTargetName(document.getElementById('i1')!)).toBe('Full Name');
    expect(extractTargetName(document.getElementById('i2')!)).toBe('Search items...');
    expect(extractTargetName(document.getElementById('b2')!)).toBe('Place Order Now');
    expect(extractTargetName(document.getElementById('i3')!)).toBe('coupon_code');
    expect(extractTargetName(document.getElementById('b3')!)).toBe('button');

    const longName = extractTargetName(document.getElementById('b4')!);
    expect(longName.length).toBeLessThanOrEqual(80);
    expect(longName.startsWith('Very long button text')).toBe(true);
  });

  it('resolves elements in strict priority order (testId > ariaLabel > form label/placeholder/name > role+text > stableId > cssPath)', () => {
    document.body.innerHTML = `
      <div id="container">
        <button data-testid="primary-cta" id="el-testid">Wrong Text</button>
        <button aria-label="Pay now" id="el-aria">Other</button>
        <label for="el-label">Card Number</label>
        <input id="el-label" />
        <input placeholder="MM/YY" id="el-placeholder" />
        <input name="cvc_field" id="el-name" />
        <button id="el-role-text">Complete Purchase</button>
        <button id="checkout-btn">Stable Button</button>
        <section>
          <span>First</span>
          <span>Target Span</span>
        </section>
      </div>
    `;

    const fullBundle: LocatorBundle = {
      testId: 'primary-cta',
      ariaLabel: 'Pay now',
      labelText: 'Card Number',
      placeholder: 'MM/YY',
      name: 'cvc_field',
      role: 'button',
      text: 'Complete Purchase',
      stableId: 'checkout-btn',
      tagName: 'span',
      cssPath: 'div#container > section > span:nth-of-type(2)',
    };

    // Priority 1: testId
    const r1 = resolveLocator(fullBundle);
    expect(r1.element).toBe(document.getElementById('el-testid'));
    expect(r1.matchedStrategy).toBe('testId');

    // Priority 2: ariaLabel (when testId absent/missing)
    const r2 = resolveLocator({ ...fullBundle, testId: 'missing-testid' });
    expect(r2.element).toBe(document.getElementById('el-aria'));
    expect(r2.matchedStrategy).toBe('ariaLabel');

    // Priority 3a: labelText
    const r3a = resolveLocator({ ...fullBundle, testId: undefined, ariaLabel: 'Missing' });
    expect(r3a.element).toBe(document.getElementById('el-label'));
    expect(r3a.matchedStrategy).toBe('labelText');

    // Priority 3b: placeholder
    const r3b = resolveLocator({
      ...fullBundle,
      testId: undefined,
      ariaLabel: undefined,
      labelText: 'Missing Label',
    });
    expect(r3b.element).toBe(document.getElementById('el-placeholder'));
    expect(r3b.matchedStrategy).toBe('placeholder');

    // Priority 3c: name
    const r3c = resolveLocator({
      ...fullBundle,
      testId: undefined,
      ariaLabel: undefined,
      labelText: undefined,
      placeholder: 'Missing',
    });
    expect(r3c.element).toBe(document.getElementById('el-name'));
    expect(r3c.matchedStrategy).toBe('name');

    // Priority 4: role+text
    const r4 = resolveLocator({
      ...fullBundle,
      testId: undefined,
      ariaLabel: undefined,
      labelText: undefined,
      placeholder: undefined,
      name: 'missing',
    });
    expect(r4.element).toBe(document.getElementById('el-role-text'));
    expect(r4.matchedStrategy).toBe('role+text');

    // Priority 5: stableId
    const r5 = resolveLocator({
      ...fullBundle,
      testId: undefined,
      ariaLabel: undefined,
      labelText: undefined,
      placeholder: undefined,
      name: undefined,
      role: 'button',
      text: 'Nonexistent Text',
    });
    expect(r5.element).toBe(document.getElementById('checkout-btn'));
    expect(r5.matchedStrategy).toBe('stableId');

    // Priority 6: cssPath
    const r6 = resolveLocator({
      ...fullBundle,
      testId: undefined,
      ariaLabel: undefined,
      labelText: undefined,
      placeholder: undefined,
      name: undefined,
      role: undefined,
      text: undefined,
      stableId: 'missing-id',
    });
    expect(r6.element).toBe(document.querySelector('div#container > section > span:nth-of-type(2)'));
    expect(r6.matchedStrategy).toBe('cssPath');
  });

  it('survives CSS class / wrapper DOM refactoring when visible button text or aria-label stays intact', () => {
    // Original DOM during recording
    document.body.innerHTML = `
      <div class="old-layout p-4">
        <button class="btn-primary bg-blue-500 text-white">Thanh toán</button>
        <a href="/settings" aria-label="Open Settings" class="nav-link">⚙</a>
      </div>
    `;

    const origBtn = document.querySelector('button')!;
    const origLink = document.querySelector('a')!;
    const btnBundle = extractLocatorBundle(origBtn);
    const linkBundle = extractLocatorBundle(origLink);

    // Refactored DOM: nested wrappers changed, classes rewritten, button turned into role="button"
    document.body.innerHTML = `
      <section class="new-shell grid">
        <article class="card shadow-none">
          <div class="footer-actions">
            <div role="button" tabindex="0" class="v2-cta bg-emerald-600">
              <span>Thanh toán</span>
            </div>
            <button aria-label="Open Settings" class="icon-btn">Settings</button>
          </div>
        </article>
      </section>
    `;

    const resolvedBtn = resolveLocator(btnBundle);
    expect(resolvedBtn.element).toBe(document.querySelector('[role="button"]'));
    expect(resolvedBtn.matchedStrategy).toBe('role+text');

    const resolvedLink = resolveLocator(linkBundle);
    expect(resolvedLink.element).toBe(document.querySelector('button[aria-label="Open Settings"]'));
    expect(resolvedLink.matchedStrategy).toBe('ariaLabel');
  });

  it('disambiguates multiple matching roles/tags using secondary text/placeholder signals and ignores hidden duplicates', () => {
    document.body.innerHTML = `
      <div style="display: none">
        <button data-testid="save-btn">Save Changes</button>
      </div>
      <div hidden>
        <button role="button">Confirm</button>
      </div>
      <button id="zero-size-btn">Confirm</button>
      <button id="visible-confirm-btn">Confirm</button>

      <button data-testid="save-btn" id="visible-save-btn">Save Changes</button>

      <input aria-label="Search" placeholder="Search users" id="search-users" />
      <input aria-label="Search" placeholder="Search orders" id="search-orders" />

      <div data-testid="dup-action" role="button">Cancel</div>
      <button data-testid="dup-action" id="dup-confirm">Proceed</button>
    `;

    const zeroSizeBtn = document.getElementById('zero-size-btn')!;
    const visibleConfirmBtn = document.getElementById('visible-confirm-btn')!;
    mockRect(zeroSizeBtn, { width: 0, height: 0 });
    mockRect(visibleConfirmBtn, { width: 110, height: 36 });

    // Visibility checks explicitly verified for mocked visible, mocked zero-size, display:none, and ancestor hidden
    expect(isElementVisible(visibleConfirmBtn)).toBe(true);
    expect(isElementVisible(zeroSizeBtn)).toBe(false);
    expect(isElementVisible(document.querySelector('[style="display: none"] button')!)).toBe(false);
    expect(isElementVisible(document.querySelector('[hidden] button')!)).toBe(false);

    // Ignores display:none duplicate and resolves visible button
    const saveRes = resolveLocator({
      testId: 'save-btn',
      text: 'Save Changes',
      tagName: 'button',
      cssPath: 'button',
    });
    expect(saveRes.element).toBe(document.getElementById('visible-save-btn'));
    expect(saveRes.matchedStrategy).toBe('testId');

    // Ignores [hidden] ancestor AND mocked 0x0 zero-size duplicate, picking mocked visible element
    const confirmRes = resolveLocator({
      role: 'button',
      text: 'Confirm',
      tagName: 'button',
      cssPath: 'button',
    });
    expect(confirmRes.element).toBe(visibleConfirmBtn);
    expect(confirmRes.matchedStrategy).toBe('role+text');

    // Disambiguates multiple matching aria-label inputs via secondary placeholder signal
    const searchRes = resolveLocator({
      ariaLabel: 'Search',
      placeholder: 'Search orders',
      tagName: 'input',
      cssPath: 'input',
    });
    expect(searchRes.element).toBe(document.getElementById('search-orders'));
    expect(searchRes.matchedStrategy).toBe('ariaLabel');

    // Disambiguates multiple matching testIds via secondary text + tagName signals
    const dupRes = resolveLocator({
      testId: 'dup-action',
      text: 'Proceed',
      tagName: 'button',
      cssPath: 'button',
    });
    expect(dupRes.element).toBe(document.getElementById('dup-confirm'));
    expect(dupRes.matchedStrategy).toBe('testId');
  });

  it('detects disabled and aria-disabled="true" elements accurately and checks opacity/visibility', () => {
    document.body.innerHTML = `
      <button id="enabled-btn">Active</button>
      <button id="disabled-attr" disabled>Disabled Attr</button>
      <button id="disabled-prop">Disabled Prop</button>
      <div id="aria-disabled-true" role="button" aria-disabled="true">Aria Disabled</div>
      <div id="aria-disabled-false" role="button" aria-disabled="false">Aria Enabled</div>
      <button id="vis-hidden" style="visibility: hidden">Vis Hidden</button>
      <button id="opacity-zero" style="opacity: 0">Opacity Zero</button>
      <div style="opacity: 0"><button id="ancestor-opacity-zero">Child</button></div>
    `;

    const disabledProp = document.getElementById('disabled-prop') as HTMLButtonElement;
    disabledProp.disabled = true;

    expect(isElementDisabled(document.getElementById('enabled-btn')!)).toBe(false);
    expect(isElementDisabled(document.getElementById('disabled-attr')!)).toBe(true);
    expect(isElementDisabled(disabledProp)).toBe(true);
    expect(isElementDisabled(document.getElementById('aria-disabled-true')!)).toBe(true);
    expect(isElementDisabled(document.getElementById('aria-disabled-false')!)).toBe(false);

    expect(isElementVisible(document.getElementById('enabled-btn')!)).toBe(true);
    expect(isElementVisible(document.getElementById('vis-hidden')!)).toBe(false);
    expect(isElementVisible(document.getElementById('opacity-zero')!)).toBe(false);
    expect(isElementVisible(document.getElementById('ancestor-opacity-zero')!)).toBe(false);
  });

  it('handles special characters in attributes, IDs, and malformed cssPath safely without throwing', () => {
    document.body.innerHTML = `
      <button data-testid='cta:"pay"[0]\\now' id="pay.btn[0]">Pay $50</button>
      <input name="items[0].email" placeholder='Enter "work" email' />
    `;

    const btn = document.querySelector('button')!;
    const input = document.querySelector('input')!;

    const btnBundle = extractLocatorBundle(btn);
    expect(btnBundle.testId).toBe('cta:"pay"[0]\\now');
    expect(resolveLocator(btnBundle).element).toBe(btn);

    // Fallback to stableId with dots/brackets
    expect(
      resolveLocator({
        ...btnBundle,
        testId: undefined,
        role: undefined,
        text: undefined,
      }).element
    ).toBe(btn);

    const inputBundle = extractLocatorBundle(input);
    expect(resolveLocator(inputBundle).element).toBe(input);

    // Malformed cssPath never throws
    expect(() =>
      resolveLocator({
        tagName: 'div',
        cssPath: 'div[[[invalid:selector:::"',
      })
    ).not.toThrow();
    expect(
      resolveLocator({
        tagName: 'div',
        cssPath: 'div[[[invalid:selector:::"',
      })
    ).toEqual({ element: null, matchedStrategy: null });
  });

  it('supports data-test/data-cy, scoped root queries, repeated-row tie-breaking, and fieldset disabled state', () => {
    document.body.innerHTML = `
      <div id="scope-a">
        <button data-test="submit-order">Submit A</button>
      </div>
      <div id="scope-b">
        <button data-cy="submit-order">Submit B</button>
      </div>
      <button aria-label="Close" style="display: none">Hidden</button>
      <button aria-label="  Close  " id="visible-close">Visible</button>
      <div>Billing</div>
      <button role="tab" id="billing-tab">Billing</button>
      <table>
        <tbody>
          <tr><td>Row 1</td><td><button>Delete</button></td></tr>
          <tr><td>Row 2</td><td><button id="row2-delete">Delete</button></td></tr>
        </tbody>
      </table>
      <fieldset disabled>
        <legend><button id="legend-btn">Legend Action</button></legend>
        <button id="fieldset-btn">Blocked</button>
      </fieldset>
    `;

    // data-test & data-cy scoped by custom root
    const scopeB = document.getElementById('scope-b')!;
    const cyRes = resolveLocator(
      { testId: 'submit-order', tagName: 'button', cssPath: 'button' },
      scopeB
    );
    expect(cyRes.element).toBe(scopeB.querySelector('button'));
    expect(cyRes.matchedStrategy).toBe('testId');

    // Hidden exact aria-label does not block visible whitespace-normalized aria-label
    const closeRes = resolveLocator({ ariaLabel: 'Close', tagName: 'button', cssPath: 'button' });
    expect(closeRes.element).toBe(document.getElementById('visible-close'));
    expect(closeRes.matchedStrategy).toBe('ariaLabel');

    // Explicit role="tab" matches tab button rather than plain <div> with same text
    const tabRes = resolveLocator({ role: 'tab', text: 'Billing', tagName: 'div', cssPath: 'div' });
    expect(tabRes.element).toBe(document.getElementById('billing-tab'));
    expect(tabRes.matchedStrategy).toBe('role+text');

    // Identical repeated "Delete" buttons disambiguated via cssPath tie-breaker
    const row2Btn = document.getElementById('row2-delete')!;
    const row2Bundle = extractLocatorBundle(row2Btn);
    row2Bundle.stableId = undefined; // force role+text multi-match
    const row2Res = resolveLocator(row2Bundle);
    expect(row2Res.element).toBe(row2Btn);
    expect(row2Res.matchedStrategy).toBe('role+text');

    // Fieldset disabled detection
    expect(isElementDisabled(document.getElementById('fieldset-btn')!)).toBe(true);
    expect(isElementDisabled(document.getElementById('legend-btn')!)).toBe(false);
  });
});
