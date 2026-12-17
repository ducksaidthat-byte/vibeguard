import { describe, expect, it } from 'vitest';
import type {
  FailureCode,
  Flow,
  FlowRunResult,
  Locale,
  RecordedStep,
} from '../../src/shared/types';
import {
  describeStep,
  diagnoseFailure,
  generateFixPrompt,
  getUiStrings,
} from '../../src/shared/i18n';

const LOCALES: Locale[] = ['vi', 'en', 'zh'];

const ALL_FAILURE_CODES: FailureCode[] = [
  'ELEMENT_NOT_FOUND',
  'ELEMENT_DISABLED',
  'ASSERTION_TEXT_MISSING',
  'UNEXPECTED_URL',
  'EXTERNAL_ORIGIN_REDIRECT',
  'NETWORK_ERROR',
  'CONSOLE_ERROR',
  'PAGE_LOAD_FAILED',
];

const RAW_CSS_SELECTOR = 'div#root > main > section:nth-of-type(2) > button.btn-primary:nth-of-type(1)';

function makeStep(overrides: Partial<RecordedStep> = {}): RecordedStep {
  return {
    id: overrides.id ?? 'step-1',
    type: overrides.type ?? 'click',
    targetName: overrides.targetName ?? 'Checkout',
    locator: overrides.locator ?? {
      testId: 'checkout-submit',
      tagName: 'button',
      cssPath: RAW_CSS_SELECTOR,
    },
    value: overrides.value,
    isSensitive: overrides.isSensitive,
    expectedPathnameAfter: overrides.expectedPathnameAfter,
  };
}

function makeFlow(overrides: Partial<Flow> = {}): Flow {
  return {
    id: overrides.id ?? 'flow-checkout',
    origin: overrides.origin ?? 'http://localhost:3000',
    name: overrides.name ?? 'Checkout Flow',
    startUrl: overrides.startUrl ?? 'http://localhost:3000/login',
    steps: overrides.steps ?? [
      makeStep({
        id: 's1',
        type: 'fill',
        targetName: 'Email',
        value: 'founder@example.com',
        locator: {
          name: 'email',
          tagName: 'input',
          cssPath: 'form > input:nth-of-type(1)',
        },
      }),
      makeStep({
        id: 's2',
        type: 'fill',
        targetName: 'Password',
        value: 'MyUltraSecret!Pass99',
        isSensitive: true,
        locator: {
          name: 'password',
          tagName: 'input',
          cssPath: 'form > input:nth-of-type(2)',
        },
      }),
      makeStep({
        id: 's3',
        type: 'click',
        targetName: 'Place Order',
        expectedPathnameAfter: '/orders/confirmation',
        locator: {
          testId: 'place-order-btn',
          tagName: 'button',
          cssPath: RAW_CSS_SELECTOR,
        },
      }),
      makeStep({
        id: 's4',
        type: 'verifyText',
        targetName: 'Order Confirmed',
        value: 'Order Confirmed',
        locator: {
          tagName: 'h1',
          cssPath: 'main > h1:nth-of-type(1)',
        },
      }),
    ],
    baselineErrors: overrides.baselineErrors ?? [],
    createdAt: overrides.createdAt ?? 1000,
    updatedAt: overrides.updatedAt ?? 1000,
    lastRun: overrides.lastRun,
  };
}

describe('i18n, diagnosis, and Fix Prompt generator', () => {
  it('provides complete non-empty UI strings for vi, en, and zh with identical key sets', () => {
    const vi = getUiStrings('vi');
    const en = getUiStrings('en');
    const zh = getUiStrings('zh');

    const viKeys = Object.keys(vi).sort();
    const enKeys = Object.keys(en).sort();
    const zhKeys = Object.keys(zh).sort();

    expect(viKeys.length).toBeGreaterThan(20);
    expect(enKeys).toEqual(viKeys);
    expect(zhKeys).toEqual(viKeys);

    for (const dict of [vi, en, zh]) {
      for (const [key, value] of Object.entries(dict)) {
        expect(typeof value, `Expected ${key} to be string`).toBe('string');
        expect(value.trim().length, `Expected ${key} to be non-empty`).toBeGreaterThan(0);
      }
    }

    // Spec-mandated pill check-text labels
    expect(vi.pillCheckText).toBe('✓ Kiểm tra chữ');
    expect(en.pillCheckText).toBe('✓ Check text');
    expect(zh.pillCheckText).toBe('✓ 检查文本');

    // Distinct locale copy for core actions
    expect(vi.recordNewFlow).not.toBe(en.recordNewFlow);
    expect(en.recordNewFlow).not.toBe(zh.recordNewFlow);
    expect(vi.pillSave).toBe('Lưu');
    expect(en.pillSave).toBe('Save');
    expect(zh.pillSave).toBe('保存');
  });

  it('describes all 5 step types in vi, en, and zh and masks sensitive values as ••••••••', () => {
    const steps: RecordedStep[] = [
      makeStep({ type: 'click', targetName: 'Submit' }),
      makeStep({ type: 'fill', targetName: 'Email', value: 'user@demo.dev' }),
      makeStep({ type: 'fill', targetName: 'Search', value: '' }),
      makeStep({
        type: 'fill',
        targetName: 'Password',
        value: 'TopSecret123!',
        isSensitive: true,
      }),
      makeStep({ type: 'select', targetName: 'Plan', value: 'Pro' }),
      makeStep({ type: 'pressEnter', targetName: 'Search box' }),
      makeStep({ type: 'verifyText', targetName: 'Heading', value: 'Payment succeeded' }),
    ];

    for (const locale of LOCALES) {
      const clickDesc = describeStep(steps[0], locale);
      expect(clickDesc).toContain('Submit');
      expect(clickDesc).not.toContain(RAW_CSS_SELECTOR);

      const fillDesc = describeStep(steps[1], locale);
      expect(fillDesc).toContain('Email');
      expect(fillDesc).toContain('user@demo.dev');

      const clearDesc = describeStep(steps[2], locale);
      expect(clearDesc).toContain('Search');
      expect(clearDesc.trim().length).toBeGreaterThan(0);

      const passwordDesc = describeStep(steps[3], locale);
      expect(passwordDesc).toContain('Password');
      expect(passwordDesc).toContain('••••••••');
      expect(passwordDesc).not.toContain('TopSecret123!');

      const selectDesc = describeStep(steps[4], locale);
      expect(selectDesc).toContain('Plan');
      expect(selectDesc).toContain('Pro');

      const enterDesc = describeStep(steps[5], locale);
      expect(enterDesc).toContain('Search box');

      const verifyDesc = describeStep(steps[6], locale);
      expect(verifyDesc).toContain('Payment succeeded');
    }

    // Ensure locales produce distinct localized wording
    expect(describeStep(steps[0], 'vi')).not.toBe(describeStep(steps[0], 'en'));
    expect(describeStep(steps[0], 'en')).not.toBe(describeStep(steps[0], 'zh'));
  });

  it('diagnoses all 8 FailureCodes (including EXTERNAL_ORIGIN_REDIRECT and failedStepIndex === -1) in vi, en, and zh without raw CSS selectors', () => {
    const flow = makeFlow();

    for (const locale of LOCALES) {
      for (const failureCode of ALL_FAILURE_CODES) {
        const isPageLoad = failureCode === 'PAGE_LOAD_FAILED';
        const result: FlowRunResult = {
          status: 'fail',
          ranAt: 2000,
          durationMs: 1200,
          failedStepIndex: isPageLoad ? -1 : 2,
          failureCode,
          actualUrl:
            failureCode === 'EXTERNAL_ORIGIN_REDIRECT'
              ? 'https://accounts.google.com/o/oauth2/auth'
              : 'http://localhost:3000/cart',
          expectedPathname: '/orders/confirmation',
          networkErrors:
            failureCode === 'NETWORK_ERROR'
              ? [
                  {
                    method: 'POST',
                    url: 'http://localhost:3000/api/checkout',
                    status: 500,
                    responseSnippet: '{"error":"DB offline"}',
                    timestamp: 1500,
                  },
                ]
              : [],
          consoleErrors:
            failureCode === 'CONSOLE_ERROR'
              ? [
                  {
                    source: 'window.onerror',
                    message: 'TypeError: Cannot read properties of undefined (reading "total")',
                    stack: 'at checkout.tsx:42:11',
                    timestamp: 1600,
                  },
                ]
              : [],
        };

        const diag = diagnoseFailure(flow, result, locale);
        expect(diag.headline.trim().length, `${locale}/${failureCode} headline`).toBeGreaterThan(0);
        expect(diag.headline).toContain(flow.name);
        expect(diag.reasons.length, `${locale}/${failureCode} reasons count`).toBeGreaterThanOrEqual(
          1
        );
        expect(diag.reasons.length, `${locale}/${failureCode} reasons max`).toBeLessThanOrEqual(3);

        const combined = [diag.headline, ...diag.reasons].join('\n');
        expect(combined).not.toContain(RAW_CSS_SELECTOR);
        expect(combined).not.toContain('nth-of-type');
        expect(combined).not.toContain('place-order-btn');
        expect(combined).not.toContain('MyUltraSecret!Pass99');

        if (failureCode === 'EXTERNAL_ORIGIN_REDIRECT') {
          expect(combined).toContain('accounts.google.com');
        }
        if (failureCode === 'NETWORK_ERROR') {
          expect(combined).toContain('/api/checkout');
          expect(combined).toContain('500');
        }
      }

      // Explicit failedStepIndex === -1 with NETWORK_ERROR and CONSOLE_ERROR on initial load
      const initNetDiag = diagnoseFailure(
        flow,
        {
          status: 'fail',
          ranAt: 2000,
          durationMs: 500,
          failedStepIndex: -1,
          failureCode: 'NETWORK_ERROR',
          actualUrl: 'http://localhost:3000/login',
          networkErrors: [
            {
              method: 'GET',
              url: 'http://localhost:3000/api/config',
              status: 503,
              timestamp: 1100,
            },
          ],
          consoleErrors: [],
        },
        locale
      );
      expect(initNetDiag.headline).toContain(flow.name);
      expect(initNetDiag.reasons.length).toBeGreaterThanOrEqual(1);
      expect(initNetDiag.reasons.length).toBeLessThanOrEqual(3);
      expect(initNetDiag.reasons.join(' ')).toContain('503');

      const initConsoleDiag = diagnoseFailure(
        flow,
        {
          status: 'fail',
          ranAt: 2000,
          durationMs: 500,
          failedStepIndex: -1,
          failureCode: 'CONSOLE_ERROR',
          actualUrl: 'http://localhost:3000/login',
          networkErrors: [],
          consoleErrors: [
            {
              source: 'window.onerror',
              message: 'ReferenceError: bootApp is not defined',
              timestamp: 1100,
            },
          ],
        },
        locale
      );
      expect(initConsoleDiag.reasons.length).toBeGreaterThanOrEqual(1);
      expect(initConsoleDiag.reasons.join(' ')).toContain('bootApp is not defined');
    }
  });

  it('generates structured Fix Prompt preserving verbatim API URL/500/body and console stack trace', () => {
    const flow = makeFlow();
    const apiUrl = 'https://demo-proj.supabase.co/rest/v1/orders?select=*';
    const responseBody = '{"code":"42P01","message":"relation \\"orders\\" does not exist"}';
    const stackTrace =
      'TypeError: Cannot read properties of null (reading "orderId")\n    at handleCheckout (Checkout.tsx:88:21)\n    at onClick (Button.tsx:14:9)';

    const result: FlowRunResult = {
      status: 'fail',
      ranAt: 5000,
      durationMs: 2400,
      failedStepIndex: 2,
      failureCode: 'NETWORK_ERROR',
      actualUrl: 'http://localhost:3000/checkout',
      expectedPathname: '/orders/confirmation',
      networkErrors: [
        {
          method: 'POST',
          url: apiUrl,
          status: 500,
          responseSnippet: responseBody,
          timestamp: 4500,
        },
      ],
      consoleErrors: [
        {
          source: 'unhandledrejection',
          message: 'TypeError: Cannot read properties of null (reading "orderId")',
          stack: stackTrace,
          timestamp: 4600,
        },
      ],
    };

    for (const locale of LOCALES) {
      const prompt = generateFixPrompt(flow, result, locale);

      // Flow metadata & verbatim URLs / errors / stack trace
      expect(prompt).toContain(flow.name);
      expect(prompt).toContain(flow.startUrl);
      expect(prompt).toContain(apiUrl);
      expect(prompt).toContain('POST');
      expect(prompt).toContain('500');
      expect(prompt).toContain(responseBody);
      expect(prompt).toContain('TypeError: Cannot read properties of null (reading "orderId")');
      expect(prompt).toContain('at handleCheckout (Checkout.tsx:88:21)');

      // Numbered repro steps up to failed step (1..3), NOT step 4 after failure
      expect(prompt).toContain('1.');
      expect(prompt).toContain('2.');
      expect(prompt).toContain('3.');
      expect(prompt).not.toContain('4. ');
    }

    // Distinct locale prose
    const promptVi = generateFixPrompt(flow, result, 'vi');
    const promptEn = generateFixPrompt(flow, result, 'en');
    const promptZh = generateFixPrompt(flow, result, 'zh');
    expect(promptVi).not.toBe(promptEn);
    expect(promptEn).not.toBe(promptZh);

    // Also handles initial page-load failure (failedStepIndex === -1) cleanly
    const initPrompt = generateFixPrompt(
      flow,
      {
        status: 'fail',
        ranAt: 5000,
        durationMs: 800,
        failedStepIndex: -1,
        failureCode: 'PAGE_LOAD_FAILED',
        actualUrl: 'http://localhost:3000/login',
        networkErrors: [],
        consoleErrors: [],
      },
      'en'
    );
    expect(initPrompt).toContain(flow.startUrl);
    expect(initPrompt).toContain(flow.name);
  });

  it('redacts password values as [REDACTED] in Fix Prompt across vi, en, and zh with zero plaintext leakage', () => {
    const secretA = 'MyUltraSecret!Pass99';
    const secretB = 'SecondSecret#2026';
    const flow = makeFlow({
      steps: [
        makeStep({
          id: 's1',
          type: 'fill',
          targetName: 'Email',
          value: 'dev@vibeguard.app',
        }),
        makeStep({
          id: 's2',
          type: 'fill',
          targetName: 'Password',
          value: secretA,
          isSensitive: true,
        }),
        makeStep({
          id: 's3',
          type: 'fill',
          targetName: 'Confirm Password',
          value: secretB,
          isSensitive: true,
        }),
      ],
    });

    const result: FlowRunResult = {
      status: 'fail',
      ranAt: 6000,
      durationMs: 1100,
      failedStepIndex: 2,
      failureCode: 'ELEMENT_DISABLED',
      actualUrl: 'http://localhost:3000/signup',
      networkErrors: [],
      consoleErrors: [],
    };

    for (const locale of LOCALES) {
      const prompt = generateFixPrompt(flow, result, locale);
      expect(prompt, `Expected [REDACTED] in ${locale}`).toContain('[REDACTED]');
      expect(prompt, `Leaked secretA in ${locale}`).not.toContain(secretA);
      expect(prompt, `Leaked secretB in ${locale}`).not.toContain(secretB);
      expect(prompt, `Leaked partial secret in ${locale}`).not.toContain('UltraSecret');
      expect(prompt, `Leaked partial secret in ${locale}`).not.toContain('SecondSecret');
      expect(prompt, `Should use [REDACTED] rather than UI bullet mask in ${locale}`).not.toContain(
        '••••••••'
      );
      // Non-sensitive values remain intact for reproduction
      expect(prompt).toContain('dev@vibeguard.app');
    }
  });
});
