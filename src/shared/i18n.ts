import type {
  CapturedConsoleError,
  CapturedNetworkError,
  FailureCode,
  Flow,
  FlowRunResult,
  Locale,
  RecordedStep,
} from './types';

export interface UiStrings {
  // Header & global controls
  appName: string;
  languageSwitcherLabel: string;
  themeToggleLabel: string;
  themeSystem: string;
  themeLight: string;
  themeDark: string;

  // Main screen states & empty / restricted notices
  restrictedPageTitle: string;
  restrictedPageBody: string;
  emptyStateTitle: string;
  emptyStateBody: string;
  noActiveTab: string;

  // Main screen actions & summary
  recordNewFlow: string;
  runGuard: string;
  runGuardLabel: string;
  runGuardLabelSingle: string;
  stopRun: string;
  runningStatus: string;
  passedStatus: string;
  failedStatus: string;
  notRunStatus: string;
  allPassedSummary: string;
  failedSummary: string;

  // Flow card & step list actions
  runSingleFlow: string;
  renameFlow: string;
  deleteFlow: string;
  showSteps: string;
  hideSteps: string;
  deleteStep: string;
  stepUnit: string;
  stepUnitSingular: string;
  flowUnit: string;
  flowUnitSingular: string;
  save: string;
  cancel: string;
  confirm: string;

  // Recording screen (Side Panel)
  recordingTitle: string;
  flowNameLabel: string;
  flowNamePlaceholder: string;
  recordingHint: string;
  recordingNoSteps: string;
  externalOriginNotice: string;

  // On-page Shadow DOM floating pill
  pillRecording: string;
  pillCheckText: string;
  pillCheckTextActive: string;
  pillSave: string;
  pillCancel: string;

  // Failure card & technical details
  stuckAtStep: string;
  stuckAtPageLoad: string;
  copyFixPrompt: string;
  copiedFixPrompt: string;
  viewTechnicalDetails: string;
  technicalDetailsTitle: string;
  technicalTargetLabel: string;
  technicalUrlLabel: string;
  technicalExpectedLabel: string;
  technicalActualLabel: string;
  technicalNetworkLabel: string;
  technicalConsoleLabel: string;
  noTechnicalDetails: string;
}

export interface FailureDiagnosis {
  headline: string;
  reasons: string[];
}

const PASSWORD_UI_MASK = '••••••••';
const PASSWORD_PROMPT_REDACTED = '[REDACTED]';

const UI_STRINGS: Record<Locale, UiStrings> = {
  vi: {
    appName: 'VibeGuard',
    languageSwitcherLabel: 'Chuyển ngôn ngữ',
    themeToggleLabel: 'Đổi giao diện sáng/tối',
    themeSystem: 'Hệ thống',
    themeLight: 'Sáng',
    themeDark: 'Tối',

    restrictedPageTitle: 'Không hỗ trợ trang trình duyệt này',
    restrictedPageBody:
      'Hãy mở tab ứng dụng web của bạn (ví dụ localhost hoặc link preview) để quay và chạy luồng kiểm tra.',
    emptyStateTitle: 'Chưa có luồng kiểm tra nào',
    emptyStateBody:
      'Quay 3–5 luồng quan trọng (đăng nhập, thanh toán...) để kiểm tra nhanh sau mỗi lần AI sửa code.',
    noActiveTab: 'Chưa phát hiện tab web đang mở.',

    recordNewFlow: 'Quay luồng mới',
    runGuard: 'Run Guard',
    runGuardLabel: 'Run Guard ({n} luồng)',
    runGuardLabelSingle: 'Run Guard (1 luồng)',
    stopRun: 'Dừng',
    runningStatus: 'Đang chạy...',
    passedStatus: 'Đạt',
    failedStatus: 'Lỗi',
    notRunStatus: 'Chưa chạy',
    allPassedSummary: 'Tất cả {n} luồng đều ổn!',
    failedSummary: '{failed}/{total} luồng gặp lỗi',

    runSingleFlow: 'Chạy luồng này',
    renameFlow: 'Đổi tên',
    deleteFlow: 'Xóa luồng',
    showSteps: 'Xem các bước',
    hideSteps: 'Ẩn các bước',
    deleteStep: 'Xóa bước',
    stepUnit: 'bước',
    stepUnitSingular: 'bước',
    flowUnit: 'luồng',
    flowUnitSingular: 'luồng',
    save: 'Lưu',
    cancel: 'Hủy',
    confirm: 'Xác nhận',

    recordingTitle: 'Đang quay luồng',
    flowNameLabel: 'Tên luồng',
    flowNamePlaceholder: 'Ví dụ: Đăng nhập, Thanh toán...',
    recordingHint: 'Thao tác bình thường trên trang web. Từng bước sẽ hiện ngay bên dưới.',
    recordingNoSteps: 'Chưa có bước nào. Hãy bấm hoặc nhập trên trang web...',
    externalOriginNotice:
      'Đã rời khỏi domain {origin} — v1 chỉ ghi các bước trong cùng domain. Bạn có thể lưu các bước vừa ghi.',

    pillRecording: 'Đang quay',
    pillCheckText: '✓ Kiểm tra chữ',
    pillCheckTextActive: 'Chọn chữ cần kiểm tra (Esc để hủy)',
    pillSave: 'Lưu',
    pillCancel: 'Hủy',

    stuckAtStep: 'Kẹt ở Bước {k}',
    stuckAtPageLoad: 'Lỗi khi mở trang',
    copyFixPrompt: 'Copy Fix Prompt',
    copiedFixPrompt: '✓ Đã copy!',
    viewTechnicalDetails: 'Xem lỗi kỹ thuật ({n})',
    technicalDetailsTitle: 'Chi tiết kỹ thuật',
    technicalTargetLabel: 'Phần tử mục tiêu',
    technicalUrlLabel: 'Đường dẫn',
    technicalExpectedLabel: 'Mong đợi',
    technicalActualLabel: 'Thực tế',
    technicalNetworkLabel: 'Lỗi mạng / API',
    technicalConsoleLabel: 'Lỗi Console / Runtime',
    noTechnicalDetails: 'Không có thêm chi tiết kỹ thuật.',
  },
  en: {
    appName: 'VibeGuard',
    languageSwitcherLabel: 'Switch language',
    themeToggleLabel: 'Toggle light/dark theme',
    themeSystem: 'System',
    themeLight: 'Light',
    themeDark: 'Dark',

    restrictedPageTitle: 'Browser page not supported',
    restrictedPageBody:
      'Open your web app tab (such as localhost or a preview URL) to record and run guard flows.',
    emptyStateTitle: 'No flows recorded yet',
    emptyStateBody:
      'Record 3–5 core flows (login, checkout, CRUD...) to catch regressions after every AI edit.',
    noActiveTab: 'No active web tab detected.',

    recordNewFlow: 'Record new flow',
    runGuard: 'Run Guard',
    runGuardLabel: 'Run Guard ({n} flows)',
    runGuardLabelSingle: 'Run Guard (1 flow)',
    stopRun: 'Stop',
    runningStatus: 'Running...',
    passedStatus: 'Passed',
    failedStatus: 'Failed',
    notRunStatus: 'Not run',
    allPassedSummary: 'All {n} flows passed!',
    failedSummary: '{failed}/{total} flows failed',

    runSingleFlow: 'Run this flow',
    renameFlow: 'Rename',
    deleteFlow: 'Delete flow',
    showSteps: 'Show steps',
    hideSteps: 'Hide steps',
    deleteStep: 'Remove step',
    stepUnit: 'steps',
    stepUnitSingular: 'step',
    flowUnit: 'flows',
    flowUnitSingular: 'flow',
    save: 'Save',
    cancel: 'Cancel',
    confirm: 'Confirm',

    recordingTitle: 'Recording flow',
    flowNameLabel: 'Flow name',
    flowNamePlaceholder: 'e.g. Login, Checkout...',
    recordingHint: 'Use your app normally. Each recorded step appears below in real time.',
    recordingNoSteps: 'No steps yet. Click or type on the page to start...',
    externalOriginNotice:
      'Left domain {origin} — v1 only records steps within the same origin. You can save the steps recorded so far.',

    pillRecording: 'Recording',
    pillCheckText: '✓ Check text',
    pillCheckTextActive: 'Pick text to verify (Esc to cancel)',
    pillSave: 'Save',
    pillCancel: 'Cancel',

    stuckAtStep: 'Failed at Step {k}',
    stuckAtPageLoad: 'Failed on page load',
    copyFixPrompt: 'Copy Fix Prompt',
    copiedFixPrompt: '✓ Copied!',
    viewTechnicalDetails: 'View technical details ({n})',
    technicalDetailsTitle: 'Technical details',
    technicalTargetLabel: 'Target element',
    technicalUrlLabel: 'URL',
    technicalExpectedLabel: 'Expected',
    technicalActualLabel: 'Actual',
    technicalNetworkLabel: 'Network / API errors',
    technicalConsoleLabel: 'Console / Runtime errors',
    noTechnicalDetails: 'No additional technical details.',
  },
  zh: {
    appName: 'VibeGuard',
    languageSwitcherLabel: '切换语言',
    themeToggleLabel: '切换明暗主题',
    themeSystem: '跟随系统',
    themeLight: '浅色',
    themeDark: '深色',

    restrictedPageTitle: '不支持当前浏览器页面',
    restrictedPageBody:
      '请打开你的 Web 应用标签页（如 localhost 或预览链接）以录制并运行回归检查。',
    emptyStateTitle: '尚未录制任何流程',
    emptyStateBody:
      '录制 3–5 个核心流程（登录、结账等），每次 AI 修改代码后一键排查回归问题。',
    noActiveTab: '未检测到可用的网页标签页。',

    recordNewFlow: '录制新流程',
    runGuard: '运行 Guard',
    runGuardLabel: '运行 Guard ({n} 个流程)',
    runGuardLabelSingle: '运行 Guard (1 个流程)',
    stopRun: '停止',
    runningStatus: '运行中...',
    passedStatus: '通过',
    failedStatus: '失败',
    notRunStatus: '未运行',
    allPassedSummary: '全部 {n} 个流程均已通过！',
    failedSummary: '{failed}/{total} 个流程失败',

    runSingleFlow: '运行此流程',
    renameFlow: '重命名',
    deleteFlow: '删除流程',
    showSteps: '查看步骤',
    hideSteps: '隐藏步骤',
    deleteStep: '删除步骤',
    stepUnit: '步',
    stepUnitSingular: '步',
    flowUnit: '个流程',
    flowUnitSingular: '个流程',
    save: '保存',
    cancel: '取消',
    confirm: '确认',

    recordingTitle: '正在录制流程',
    flowNameLabel: '流程名称',
    flowNamePlaceholder: '例如：登录、结账...',
    recordingHint: '像平时一样操作网页，每一步都会实时显示在下方。',
    recordingNoSteps: '暂无步骤，请在页面上点击或输入...',
    externalOriginNotice:
      '已离开域名 {origin} — v1 仅录制同源页面内的步骤，你可以保存目前已录制的步骤。',

    pillRecording: '录制中',
    pillCheckText: '✓ 检查文本',
    pillCheckTextActive: '请选择要验证的文本（按 Esc 取消）',
    pillSave: '保存',
    pillCancel: '取消',

    stuckAtStep: '卡在第 {k} 步',
    stuckAtPageLoad: '页面加载失败',
    copyFixPrompt: '复制修复提示词',
    copiedFixPrompt: '✓ 已复制！',
    viewTechnicalDetails: '查看技术详情 ({n})',
    technicalDetailsTitle: '技术详情',
    technicalTargetLabel: '目标元素',
    technicalUrlLabel: '页面地址',
    technicalExpectedLabel: '预期',
    technicalActualLabel: '实际',
    technicalNetworkLabel: '网络 / API 错误',
    technicalConsoleLabel: '控制台 / 运行时错误',
    noTechnicalDetails: '没有更多技术详情。',
  },
};

export function getUiStrings(locale: Locale): UiStrings {
  return UI_STRINGS[locale];
}

function getFallbackTargetLabel(locale: Locale): string {
  switch (locale) {
    case 'vi':
      return 'phần tử này';
    case 'zh':
      return '该元素';
    case 'en':
    default:
      return 'this element';
  }
}

function getStepTargetLabel(step: RecordedStep, locale: Locale): string {
  const trimmed = step.targetName.trim();
  if (trimmed) {
    return trimmed;
  }
  return getFallbackTargetLabel(locale);
}

function formatStepDescription(
  step: RecordedStep,
  locale: Locale,
  sensitiveReplacement: string
): string {
  const target = getStepTargetLabel(step, locale);
  const rawValue = step.isSensitive ? sensitiveReplacement : (step.value ?? '');

  switch (step.type) {
    case 'click':
      if (locale === 'vi') return `Bấm "${target}"`;
      if (locale === 'zh') return `点击“${target}”`;
      return `Click "${target}"`;

    case 'fill':
      if (rawValue.length > 0) {
        if (locale === 'vi') {
          return step.isSensitive
            ? `Nhập ${rawValue} vào "${target}"`
            : `Nhập "${rawValue}" vào "${target}"`;
        }
        if (locale === 'zh') {
          return step.isSensitive
            ? `在“${target}”中输入 ${rawValue}`
            : `在“${target}”中输入“${rawValue}”`;
        }
        return step.isSensitive
          ? `Type ${rawValue} into "${target}"`
          : `Type "${rawValue}" into "${target}"`;
      }
      if (locale === 'vi') return `Xóa nội dung ô "${target}"`;
      if (locale === 'zh') return `清空“${target}”`;
      return `Clear "${target}"`;

    case 'select':
      if (rawValue.length > 0) {
        if (locale === 'vi') return `Chọn "${rawValue}" ở "${target}"`;
        if (locale === 'zh') return `在“${target}”中选择“${rawValue}”`;
        return `Select "${rawValue}" in "${target}"`;
      }
      if (locale === 'vi') return `Chọn mục ở "${target}"`;
      if (locale === 'zh') return `在“${target}”中选择选项`;
      return `Select an option in "${target}"`;

    case 'pressEnter':
      if (locale === 'vi') return `Nhấn Enter ở "${target}"`;
      if (locale === 'zh') return `在“${target}”中按回车键`;
      return `Press Enter on "${target}"`;

    case 'verifyText': {
      const expected = rawValue.length > 0 ? rawValue : target;
      if (locale === 'vi') return `Kiểm tra có chữ "${expected}"`;
      if (locale === 'zh') return `检查页面显示“${expected}”`;
      return `Verify text "${expected}" is visible`;
    }
  }
}

export function describeStep(step: RecordedStep, locale: Locale): string {
  return formatStepDescription(step, locale, PASSWORD_UI_MASK);
}

function extractUrlDisplay(url: string | undefined, flowOrigin: string): string {
  if (!url) {
    return '/';
  }
  try {
    const parsed = new URL(url, flowOrigin || 'http://localhost');
    if (flowOrigin && parsed.origin === flowOrigin) {
      return parsed.pathname || '/';
    }
    return `${parsed.host}${parsed.pathname}`;
  } catch {
    return url;
  }
}

function extractPathnameSafe(url: string | undefined, flowOrigin: string): string {
  if (!url) {
    return '/';
  }
  try {
    return new URL(url, flowOrigin || 'http://localhost').pathname || '/';
  } catch {
    return url;
  }
}

function extractOriginSafe(url: string | undefined): string {
  if (!url) {
    return 'unknown';
  }
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function summarizeConsoleMessage(message: string): string {
  const firstLine = (message.split(/\r?\n/, 1)[0] ?? '').trim().replace(/\s+/g, ' ');
  if (firstLine.length <= 100) {
    return firstLine;
  }
  return `${firstLine.slice(0, 97)}...`;
}

function formatNetworkReason(
  err: CapturedNetworkError,
  flowOrigin: string,
  locale: Locale
): string {
  const method = (err.method || 'GET').toUpperCase();
  const pathDisplay = extractUrlDisplay(err.url, flowOrigin);

  if (err.status === 0) {
    if (locale === 'vi') return `Không kết nối được tới ${method} ${pathDisplay}`;
    if (locale === 'zh') return `无法连接到 ${method} ${pathDisplay}`;
    return `Could not connect to ${method} ${pathDisplay}`;
  }

  if (locale === 'vi') return `API ${method} ${pathDisplay} báo lỗi ${err.status}`;
  if (locale === 'zh') return `接口 ${method} ${pathDisplay} 返回错误 ${err.status}`;
  return `API ${method} ${pathDisplay} returned error ${err.status}`;
}

function formatConsoleReason(err: CapturedConsoleError, locale: Locale): string {
  const shortMsg = summarizeConsoleMessage(err.message);
  const isUncaught = err.source === 'window.onerror' || err.source === 'unhandledrejection';

  if (isUncaught) {
    if (locale === 'vi') return `Trang gặp lỗi JavaScript: ${shortMsg}`;
    if (locale === 'zh') return `页面发生脚本错误：${shortMsg}`;
    return `Page hit a JavaScript error: ${shortMsg}`;
  }

  if (locale === 'vi') return `Ứng dụng báo lỗi mới: ${shortMsg}`;
  if (locale === 'zh') return `应用出现新错误：${shortMsg}`;
  return `App logged a new error: ${shortMsg}`;
}

function buildFailureHeadline(
  flow: Flow,
  result: FlowRunResult,
  locale: Locale
): string {
  const ui = UI_STRINGS[locale];
  const idx = result.failedStepIndex;

  if (idx === -1 || result.failureCode === 'PAGE_LOAD_FAILED') {
    return `${flow.name} · ${ui.stuckAtPageLoad}`;
  }
  if (typeof idx === 'number' && idx >= 0) {
    return `${flow.name} · ${ui.stuckAtStep.replace('{k}', String(idx + 1))}`;
  }
  return `${flow.name} · ${ui.failedStatus}`;
}

export function diagnoseFailure(
  flow: Flow,
  result: FlowRunResult,
  locale: Locale
): FailureDiagnosis {
  const headline = buildFailureHeadline(flow, result, locale);
  const reasons: string[] = [];

  const idx = result.failedStepIndex;
  const isPageLoad = idx === -1;
  const step = typeof idx === 'number' && idx >= 0 ? flow.steps[idx] : undefined;
  const target = step ? getStepTargetLabel(step, locale) : getFallbackTargetLabel(locale);
  const code: FailureCode | undefined = result.failureCode;

  const pushUnique = (line: string) => {
    if (line && !reasons.includes(line) && reasons.length < 3) {
      reasons.push(line);
    }
  };

  switch (code) {
    case 'PAGE_LOAD_FAILED': {
      const displayUrl = extractUrlDisplay(flow.startUrl, '');
      if (locale === 'vi') {
        pushUnique(
          `Không thể mở trang bắt đầu (${displayUrl}). Hãy kiểm tra server local đã chạy chưa.`
        );
      } else if (locale === 'zh') {
        pushUnique(`无法加载起始页面（${displayUrl}），请确认本地应用服务正在运行。`);
      } else {
        pushUnique(
          `Could not load the starting page (${displayUrl}). Make sure your app server is running.`
        );
      }
      break;
    }

    case 'ELEMENT_NOT_FOUND': {
      if (locale === 'vi') {
        pushUnique(`Không tìm thấy "${target}" trên trang.`);
      } else if (locale === 'zh') {
        pushUnique(`在页面上找不到“${target}”。`);
      } else {
        pushUnique(`Could not find "${target}" on the page.`);
      }
      break;
    }

    case 'ELEMENT_DISABLED': {
      if (locale === 'vi') {
        pushUnique(`Không thể thao tác với "${target}" vì đang bị vô hiệu hóa.`);
      } else if (locale === 'zh') {
        pushUnique(`无法操作“${target}”，因为它处于禁用状态。`);
      } else {
        pushUnique(`Cannot interact with "${target}" because it is disabled.`);
      }
      break;
    }

    case 'ASSERTION_TEXT_MISSING': {
      const expectedText = step?.isSensitive
        ? PASSWORD_UI_MASK
        : step?.value?.trim() || target;
      if (locale === 'vi') {
        pushUnique(`Không thấy nội dung mong đợi "${expectedText}" hiển thị trên trang.`);
      } else if (locale === 'zh') {
        pushUnique(`页面上未出现预期文本“${expectedText}”。`);
      } else {
        pushUnique(`Expected text "${expectedText}" did not appear on the page.`);
      }
      break;
    }

    case 'UNEXPECTED_URL': {
      const expected = result.expectedPathname || step?.expectedPathnameAfter || '/';
      const actual = extractPathnameSafe(result.actualUrl, flow.origin);
      if (locale === 'vi') {
        pushUnique(`Trang không chuyển đến ${expected} như mong đợi (đang ở ${actual}).`);
      } else if (locale === 'zh') {
        pushUnique(`页面未按预期跳转到 ${expected}（当前位于 ${actual}）。`);
      } else {
        pushUnique(`Page did not navigate to ${expected} as expected (still on ${actual}).`);
      }
      break;
    }

    case 'EXTERNAL_ORIGIN_REDIRECT': {
      const host = extractOriginSafe(result.actualUrl);
      if (locale === 'vi') {
        pushUnique(
          `Trang đã chuyển sang domain bên ngoài (${host}). VibeGuard v1 chỉ hỗ trợ luồng trong cùng domain.`
        );
      } else if (locale === 'zh') {
        pushUnique(`页面跳转到外部域名（${host}），VibeGuard v1 仅支持同源流程。`);
      } else {
        pushUnique(
          `Page redirected to an external domain (${host}). VibeGuard v1 only supports single-origin flows.`
        );
      }
      break;
    }

    case 'NETWORK_ERROR': {
      if (isPageLoad) {
        if (locale === 'vi') pushUnique('Trang gặp lỗi mạng ngay khi mở.');
        else if (locale === 'zh') pushUnique('页面加载时发生网络错误。');
        else pushUnique('The page hit a network error while loading.');
      } else if (step) {
        const stepDesc = describeStep(step, locale);
        if (locale === 'vi') pushUnique(`Lỗi xảy ra sau thao tác: ${stepDesc}.`);
        else if (locale === 'zh') pushUnique(`执行以下操作后发生错误：${stepDesc}。`);
        else pushUnique(`Failed after step: ${stepDesc}.`);
      }

      if (result.networkErrors.length > 0) {
        pushUnique(formatNetworkReason(result.networkErrors[0], flow.origin, locale));
      } else if (reasons.length === 0) {
        if (locale === 'vi') pushUnique('Một yêu cầu mạng đã thất bại.');
        else if (locale === 'zh') pushUnique('有网络请求执行失败。');
        else pushUnique('A network request failed.');
      }
      break;
    }

    case 'CONSOLE_ERROR': {
      if (isPageLoad) {
        if (locale === 'vi') pushUnique('Trang gặp lỗi JavaScript ngay khi mở.');
        else if (locale === 'zh') pushUnique('页面加载时发生 JavaScript 错误。');
        else pushUnique('The page hit a JavaScript error on load.');
      } else if (step) {
        const stepDesc = describeStep(step, locale);
        if (locale === 'vi') pushUnique(`Lỗi xảy ra sau thao tác: ${stepDesc}.`);
        else if (locale === 'zh') pushUnique(`执行以下操作后发生错误：${stepDesc}。`);
        else pushUnique(`Failed after step: ${stepDesc}.`);
      }

      if (result.consoleErrors.length > 0) {
        pushUnique(formatConsoleReason(result.consoleErrors[0], locale));
      } else if (reasons.length === 0) {
        if (locale === 'vi') pushUnique('Xuất hiện lỗi JavaScript mới trên trang.');
        else if (locale === 'zh') pushUnique('页面出现新的 JavaScript 错误。');
        else pushUnique('A new JavaScript error occurred on the page.');
      }
      break;
    }

    default: {
      if (locale === 'vi') pushUnique('Luồng không thể hoàn tất như khi đã quay.');
      else if (locale === 'zh') pushUnique('流程未能按录制时的预期完成。');
      else pushUnique('The flow could not complete as recorded.');
      break;
    }
  }

  // Append concise supporting API/console evidence if room remains (max 3 reasons total)
  if (result.networkErrors.length > 0 && reasons.length < 3) {
    pushUnique(formatNetworkReason(result.networkErrors[0], flow.origin, locale));
  }
  if (result.consoleErrors.length > 0 && reasons.length < 3) {
    pushUnique(formatConsoleReason(result.consoleErrors[0], locale));
  }

  return { headline, reasons };
}

function buildExpectedVsActualLines(
  flow: Flow,
  result: FlowRunResult,
  step: RecordedStep | undefined,
  locale: Locale
): string[] {
  const lines: string[] = [];
  const target = step ? getStepTargetLabel(step, locale) : getFallbackTargetLabel(locale);

  switch (result.failureCode) {
    case 'PAGE_LOAD_FAILED':
      if (locale === 'vi') {
        lines.push(`- Mong đợi: Trang ${flow.startUrl} tải thành công.`);
        lines.push(`- Thực tế: Không thể tải trang bắt đầu.`);
      } else if (locale === 'zh') {
        lines.push(`- 预期：成功加载页面 ${flow.startUrl}。`);
        lines.push(`- 实际：起始页面加载失败。`);
      } else {
        lines.push(`- Expected: ${flow.startUrl} loads cleanly.`);
        lines.push(`- Actual: Failed to load the starting page.`);
      }
      break;

    case 'ELEMENT_NOT_FOUND':
      if (locale === 'vi') {
        lines.push(`- Mong đợi: Phần tử "${target}" hiển thị trên trang để tương tác.`);
        lines.push(
          `- Thực tế: Không tìm thấy "${target}" sau khi chờ (URL hiện tại: ${result.actualUrl ?? flow.startUrl}).`
        );
      } else if (locale === 'zh') {
        lines.push(`- 预期：页面上显示可交互的“${target}”。`);
        lines.push(
          `- 实际：等待超时后仍未找到“${target}”（当前 URL：${result.actualUrl ?? flow.startUrl}）。`
        );
      } else {
        lines.push(`- Expected: "${target}" is visible and ready for interaction.`);
        lines.push(
          `- Actual: Could not find "${target}" on the page (current URL: ${result.actualUrl ?? flow.startUrl}).`
        );
      }
      break;

    case 'ELEMENT_DISABLED':
      if (locale === 'vi') {
        lines.push(`- Mong đợi: Phần tử "${target}" ở trạng thái sẵn sàng (enabled).`);
        lines.push(`- Thực tế: "${target}" bị vô hiệu hóa (disabled).`);
      } else if (locale === 'zh') {
        lines.push(`- 预期：“${target}”处于可用（enabled）状态。`);
        lines.push(`- 实际：“${target}”处于禁用（disabled）状态。`);
      } else {
        lines.push(`- Expected: "${target}" is enabled and interactive.`);
        lines.push(`- Actual: "${target}" was disabled.`);
      }
      break;

    case 'ASSERTION_TEXT_MISSING': {
      const expectedText = step?.isSensitive
        ? PASSWORD_PROMPT_REDACTED
        : step?.value?.trim() || target;
      if (locale === 'vi') {
        lines.push(`- Mong đợi: Trang hiển thị nội dung "${expectedText}".`);
        lines.push(
          `- Thực tế: Không thấy "${expectedText}" xuất hiện (URL hiện tại: ${result.actualUrl ?? flow.startUrl}).`
        );
      } else if (locale === 'zh') {
        lines.push(`- 预期：页面显示文本“${expectedText}”。`);
        lines.push(
          `- 实际：页面上未出现“${expectedText}”（当前 URL：${result.actualUrl ?? flow.startUrl}）。`
        );
      } else {
        lines.push(`- Expected: Text "${expectedText}" becomes visible on the page.`);
        lines.push(
          `- Actual: "${expectedText}" did not appear (current URL: ${result.actualUrl ?? flow.startUrl}).`
        );
      }
      break;
    }

    case 'UNEXPECTED_URL': {
      const expectedPath = result.expectedPathname || step?.expectedPathnameAfter || '/';
      const actualUrl = result.actualUrl ?? flow.startUrl;
      if (locale === 'vi') {
        lines.push(`- Mong đợi: Điều hướng tới đường dẫn ${expectedPath}.`);
        lines.push(`- Thực tế: Trang đang ở ${actualUrl}.`);
      } else if (locale === 'zh') {
        lines.push(`- 预期：页面跳转到路径 ${expectedPath}。`);
        lines.push(`- 实际：当前页面停留在 ${actualUrl}。`);
      } else {
        lines.push(`- Expected: Navigate to pathname ${expectedPath}.`);
        lines.push(`- Actual: Browser remained at ${actualUrl}.`);
      }
      break;
    }

    case 'EXTERNAL_ORIGIN_REDIRECT': {
      const actualUrl = result.actualUrl ?? 'unknown';
      if (locale === 'vi') {
        lines.push(`- Mong đợi: Trang giữ nguyên trong origin ${flow.origin}.`);
        lines.push(`- Thực tế: Đã chuyển hướng ra ngoài tới ${actualUrl}.`);
      } else if (locale === 'zh') {
        lines.push(`- 预期：页面保持在同源 ${flow.origin} 内。`);
        lines.push(`- 实际：页面跳转到外部地址 ${actualUrl}。`);
      } else {
        lines.push(`- Expected: Stay within origin ${flow.origin}.`);
        lines.push(`- Actual: Redirected externally to ${actualUrl}.`);
      }
      break;
    }

    case 'NETWORK_ERROR':
      if (locale === 'vi') {
        lines.push('- Mong đợi: Tất cả yêu cầu API/mạng thành công không có lỗi mới.');
        lines.push(
          `- Thực tế: Phát hiện ${result.networkErrors.length || 1} yêu cầu mạng thất bại (URL hiện tại: ${result.actualUrl ?? flow.startUrl}).`
        );
      } else if (locale === 'zh') {
        lines.push('- 预期：所有 API / 网络请求均正常成功。');
        lines.push(
          `- 实际：捕获到 ${result.networkErrors.length || 1} 个失败的网络请求（当前 URL：${result.actualUrl ?? flow.startUrl}）。`
        );
      } else {
        lines.push('- Expected: All API/network requests succeed without errors.');
        lines.push(
          `- Actual: Captured ${result.networkErrors.length || 1} failing network request(s) (current URL: ${result.actualUrl ?? flow.startUrl}).`
        );
      }
      break;

    case 'CONSOLE_ERROR':
      if (locale === 'vi') {
        lines.push('- Mong đợi: Không có lỗi runtime hoặc console.error mới.');
        lines.push(
          `- Thực tế: Phát hiện ${result.consoleErrors.length || 1} lỗi Console/Runtime (URL hiện tại: ${result.actualUrl ?? flow.startUrl}).`
        );
      } else if (locale === 'zh') {
        lines.push('- 预期：无新的运行时异常或控制台错误。');
        lines.push(
          `- 实际：捕获到 ${result.consoleErrors.length || 1} 个控制台/运行时错误（当前 URL：${result.actualUrl ?? flow.startUrl}）。`
        );
      } else {
        lines.push('- Expected: No uncaught runtime exceptions or new console errors.');
        lines.push(
          `- Actual: Captured ${result.consoleErrors.length || 1} console/runtime error(s) (current URL: ${result.actualUrl ?? flow.startUrl}).`
        );
      }
      break;

    default:
      if (locale === 'vi') {
        lines.push(`- Thực tế: Luồng thất bại tại ${result.actualUrl ?? flow.startUrl}.`);
      } else if (locale === 'zh') {
        lines.push(`- 实际：流程在 ${result.actualUrl ?? flow.startUrl} 处失败。`);
      } else {
        lines.push(`- Actual: Flow failed at ${result.actualUrl ?? flow.startUrl}.`);
      }
      break;
  }

  return lines;
}

export function generateFixPrompt(
  flow: Flow,
  result: FlowRunResult,
  locale: Locale
): string {
  const idx = result.failedStepIndex;
  const isPageLoad = idx === -1 || result.failureCode === 'PAGE_LOAD_FAILED';
  const failedStep =
    typeof idx === 'number' && idx >= 0 ? flow.steps[idx] : undefined;

  const sections: string[] = [];

  // 1. One-line summary header
  if (locale === 'vi') {
    const location = isPageLoad
      ? 'ngay khi mở trang bắt đầu'
      : typeof idx === 'number' && idx >= 0
        ? `tại Bước ${idx + 1}`
        : 'trong quá trình chạy';
    sections.push(
      `Luồng kiểm tra "${flow.name}" trên ${flow.startUrl} vừa bị lỗi regression ${location}.`
    );
  } else if (locale === 'zh') {
    const location = isPageLoad
      ? '在加载起始页面时'
      : typeof idx === 'number' && idx >= 0
        ? `在第 ${idx + 1} 步`
        : '在执行过程中';
    sections.push(
      `回归测试流程“${flow.name}”（${flow.startUrl}）${location}失败。`
    );
  } else {
    const location = isPageLoad
      ? 'on initial page load'
      : typeof idx === 'number' && idx >= 0
        ? `at Step ${idx + 1}`
        : 'during replay';
    sections.push(
      `Regression detected in flow "${flow.name}" on ${flow.startUrl} (${location}).`
    );
  }

  // 2. Reproduction steps up to the failing step (strictly redacting sensitive values)
  const reproHeader =
    locale === 'vi'
      ? '## Các bước tái hiện'
      : locale === 'zh'
        ? '## 复现步骤'
        : '## Reproduction Steps';

  const reproLines: string[] = [reproHeader];
  if (isPageLoad) {
    if (locale === 'vi') {
      reproLines.push(`1. Mở ${flow.startUrl} (lỗi xảy ra trước Bước 1)`);
    } else if (locale === 'zh') {
      reproLines.push(`1. 打开 ${flow.startUrl}（在第 1 步开始前即发生错误）`);
    } else {
      reproLines.push(`1. Open ${flow.startUrl} (failed before Step 1)`);
    }
  } else {
    const endIndex =
      typeof idx === 'number' && idx >= 0
        ? Math.min(idx, flow.steps.length - 1)
        : flow.steps.length - 1;
    for (let i = 0; i <= endIndex; i += 1) {
      const s = flow.steps[i];
      const stepText = formatStepDescription(s, locale, PASSWORD_PROMPT_REDACTED);
      const isFailedMarker =
        i === idx
          ? locale === 'vi'
            ? '  <-- LỖI TẠI ĐÂY'
            : locale === 'zh'
              ? '  <-- 在此失败'
              : '  <-- FAILED HERE'
          : '';
      reproLines.push(`${i + 1}. ${stepText}${isFailedMarker}`);
    }
  }
  sections.push(reproLines.join('\n'));

  // 3. Expected vs Actual
  const expectedHeader =
    locale === 'vi'
      ? '## Mong đợi vs. Thực tế'
      : locale === 'zh'
        ? '## 预期与实际结果'
        : '## Expected vs. Actual';
  const expectedLines = [
    expectedHeader,
    ...buildExpectedVsActualLines(flow, result, failedStep, locale),
  ];
  if (result.failureCode) {
    expectedLines.push(`- Failure code: ${result.failureCode}`);
  }
  sections.push(expectedLines.join('\n'));

  // 4. Verbatim failing network requests
  if (result.networkErrors.length > 0) {
    const netHeader =
      locale === 'vi'
        ? '## Lỗi API / Mạng ghi nhận được'
        : locale === 'zh'
          ? '## 捕获到的 API / 网络错误'
          : '## Failing Network / API Requests';
    const netLines: string[] = [netHeader];
    for (const err of result.networkErrors) {
      const method = (err.method || 'GET').toUpperCase();
      const statusPart =
        err.status === 0
          ? `NETWORK_ERROR${err.errorText ? ` (${err.errorText})` : ''}`
          : `HTTP ${err.status}`;
      netLines.push(`- ${method} ${err.url} -> ${statusPart}`);
      if (err.responseSnippet) {
        netLines.push(`  Response: ${err.responseSnippet}`);
      }
    }
    sections.push(netLines.join('\n'));
  }

  // 5. Verbatim console / runtime errors + stack trace
  if (result.consoleErrors.length > 0) {
    const conHeader =
      locale === 'vi'
        ? '## Lỗi Console / Runtime ghi nhận được'
        : locale === 'zh'
          ? '## 捕获到的控制台 / 运行时错误'
          : '## Console / Runtime Errors';
    const conLines: string[] = [conHeader];
    for (const err of result.consoleErrors) {
      conLines.push(`- [${err.source}] ${err.message}`);
      if (err.stack) {
        const stackLines = err.stack
          .split(/\r?\n/)
          .slice(0, 10)
          .map((line) => `  ${line}`);
        conLines.push(stackLines.join('\n'));
      }
    }
    sections.push(conLines.join('\n'));
  }

  // 6. Explicit instruction to diagnose & fix without breaking prior steps
  if (locale === 'vi') {
    sections.push(
      '## Yêu cầu\nHãy xác định nguyên nhân gốc rễ và sửa lỗi regression trên mà không làm hỏng các bước trước đó trong luồng này.'
    );
  } else if (locale === 'zh') {
    sections.push(
      '## 修复要求\n请定位根本原因并修复此回归问题，同时确保不破坏该流程中之前已通过的步骤。'
    );
  } else {
    sections.push(
      '## Request\nPlease diagnose the root cause and fix this regression without breaking any of the earlier steps in this flow.'
    );
  }

  return sections.join('\n\n');
}
