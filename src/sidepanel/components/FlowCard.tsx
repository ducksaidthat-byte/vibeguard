import { useEffect, useRef, useState } from 'react';
import { describeStep, diagnoseFailure, generateFixPrompt, getUiStrings } from '../../shared/i18n';
import type { Flow, FlowRunResult, Locale, RecordedStep } from '../../shared/types';

export type FlowCardRunState = 'idle' | 'pending' | 'running' | 'pass' | 'fail';

export interface FlowCardProps {
  flow: Flow;
  locale: Locale;
  runState: FlowCardRunState;
  effectiveResult?: FlowRunResult;
  isExpandedFailure: boolean;
  isBusy: boolean;
  onToggleFailureExpand: (flowId: string) => void;
  onRunSingle: (flowId: string) => void;
  onRename: (flowId: string, newName: string) => Promise<void> | void;
  onDeleteFlow: (flowId: string) => Promise<void> | void;
  onDeleteStep: (flowId: string, stepId: string) => Promise<void> | void;
}

function getMoreActionsLabel(locale: Locale): string {
  if (locale === 'vi') return 'Tùy chọn khác';
  if (locale === 'zh') return '更多操作';
  return 'More actions';
}

function formatLocatorDetails(step: RecordedStep): string {
  const { locator } = step;
  const parts: string[] = [`tag: <${locator.tagName}>`];
  if (locator.testId) parts.push(`data-testid: "${locator.testId}"`);
  if (locator.ariaLabel) parts.push(`aria-label: "${locator.ariaLabel}"`);
  if (locator.role) parts.push(`role: "${locator.role}"`);
  if (locator.labelText) parts.push(`label: "${locator.labelText}"`);
  if (locator.placeholder) parts.push(`placeholder: "${locator.placeholder}"`);
  if (locator.name) parts.push(`name: "${locator.name}"`);
  if (locator.stableId) parts.push(`id: "#${locator.stableId}"`);
  if (locator.text) parts.push(`text: "${locator.text}"`);
  if (locator.cssPath) parts.push(`css: ${locator.cssPath}`);
  return parts.join('\n');
}

export function FlowCard({
  flow,
  locale,
  runState,
  effectiveResult,
  isExpandedFailure,
  isBusy,
  onToggleFailureExpand,
  onRunSingle,
  onRename,
  onDeleteFlow,
  onDeleteStep,
}: FlowCardProps) {
  const ui = getUiStrings(locale);
  const [menuOpen, setMenuOpen] = useState(false);
  const [showSteps, setShowSteps] = useState(false);
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState(flow.name);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setRenameDraft(flow.name);
  }, [flow.name]);

  useEffect(() => {
    setCopied(false);
  }, [flow.id, locale, effectiveResult?.ranAt]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const stepCountText =
    flow.steps.length === 1
      ? `1 ${ui.stepUnitSingular}`
      : `${flow.steps.length} ${ui.stepUnit}`;

  const statusLabel =
    runState === 'pass'
      ? ui.passedStatus
      : runState === 'fail'
        ? ui.failedStatus
        : runState === 'running'
          ? ui.runningStatus
          : ui.notRunStatus;

  const isFailed = runState === 'fail' && effectiveResult?.status === 'fail';
  const showFailurePanel = isFailed && isExpandedFailure;

  const handleRowTrigger = () => {
    if (isFailed) {
      onToggleFailureExpand(flow.id);
    } else {
      setShowSteps((prev) => !prev);
    }
  };

  const handleStartRename = () => {
    setRenameDraft(flow.name);
    setMenuOpen(false);
    setIsRenaming(true);
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = renameDraft.trim();
    setIsRenaming(false);
    if (trimmed && trimmed !== flow.name) {
      await onRename(flow.id, trimmed);
    }
  };

  const handleCopyFixPrompt = async () => {
    if (!effectiveResult) return;
    const prompt = generateFixPrompt(flow, effectiveResult, locale);
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 2000);
    } catch {
      // Clipboard API unavailable in restricted context
    }
  };

  const diagnosis =
    showFailurePanel && effectiveResult ? diagnoseFailure(flow, effectiveResult, locale) : null;

  const failedStep =
    showFailurePanel &&
    effectiveResult &&
    typeof effectiveResult.failedStepIndex === 'number' &&
    effectiveResult.failedStepIndex >= 0
      ? flow.steps[effectiveResult.failedStepIndex]
      : undefined;

  const technicalErrorCount = effectiveResult
    ? effectiveResult.networkErrors.length + effectiveResult.consoleErrors.length
    : 0;
  const technicalBadgeCount = technicalErrorCount > 0 ? technicalErrorCount : 1;

  const hasUrlTechnical = Boolean(
    effectiveResult && (effectiveResult.expectedPathname || effectiveResult.actualUrl),
  );
  const hasAnyTechnical = Boolean(
    failedStep ||
      hasUrlTechnical ||
      (effectiveResult &&
        (effectiveResult.networkErrors.length > 0 || effectiveResult.consoleErrors.length > 0)),
  );

  return (
    <article
      className={`vg-flow-card ${showFailurePanel ? 'vg-flow-card--fail-expanded' : ''}`}
      data-testid={`flow-card-${flow.id}`}
    >
      <div className="vg-flow-row">
        {isRenaming ? (
          <form className="vg-rename-form" onSubmit={handleRenameSubmit}>
            <input
              type="text"
              className="vg-input"
              value={renameDraft}
              aria-label={ui.flowNameLabel}
              autoFocus
              onChange={(e) => setRenameDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setRenameDraft(flow.name);
                  setIsRenaming(false);
                }
              }}
            />
            <button type="submit" className="vg-rename-action vg-rename-action--save">
              {ui.save}
            </button>
            <button
              type="button"
              className="vg-rename-action"
              onClick={() => {
                setRenameDraft(flow.name);
                setIsRenaming(false);
              }}
            >
              {ui.cancel}
            </button>
          </form>
        ) : (
          <>
            <button
              type="button"
              className="vg-flow-trigger vg-flow-trigger--interactive"
              aria-expanded={isFailed ? showFailurePanel : showSteps}
              onClick={handleRowTrigger}
            >
              <span
                className={`vg-status-dot vg-status-dot--${runState}`}
                data-status={runState}
                aria-label={statusLabel}
                title={statusLabel}
              />
              <span className="vg-flow-meta">
                <span className="vg-flow-name">{flow.name}</span>
                <span className="vg-flow-count">{stepCountText}</span>
              </span>
            </button>

            <div className="vg-flow-actions">
              <button
                type="button"
                className="vg-icon-btn"
                aria-label={ui.runSingleFlow}
                title={ui.runSingleFlow}
                disabled={isBusy}
                onClick={() => onRunSingle(flow.id)}
              >
                ▶
              </button>
              <button
                type="button"
                className="vg-icon-btn"
                aria-label={getMoreActionsLabel(locale)}
                title={getMoreActionsLabel(locale)}
                aria-expanded={menuOpen}
                disabled={isBusy}
                onClick={() => setMenuOpen((prev) => !prev)}
              >
                ⋯
              </button>
            </div>
          </>
        )}
      </div>

      {menuOpen && !isRenaming && (
        <div className="vg-overflow-menu">
          <button
            type="button"
            className="vg-overflow-btn"
            onClick={() => {
              setShowSteps((prev) => !prev);
              setMenuOpen(false);
            }}
          >
            {showSteps ? ui.hideSteps : ui.showSteps}
          </button>
          <button type="button" className="vg-overflow-btn" onClick={handleStartRename}>
            {ui.renameFlow}
          </button>
          <button
            type="button"
            className="vg-overflow-btn vg-overflow-btn--danger"
            onClick={() => {
              setMenuOpen(false);
              void onDeleteFlow(flow.id);
            }}
          >
            {ui.deleteFlow}
          </button>
        </div>
      )}

      {showSteps && (
        <div className="vg-steps-panel">
          <ol className="vg-step-list">
            {flow.steps.map((step, index) => (
              <li key={step.id} className="vg-step-item">
                <span className="vg-step-index">{index + 1}.</span>
                <span className="vg-step-desc">{describeStep(step, locale)}</span>
                <button
                  type="button"
                  className="vg-step-remove"
                  aria-label={`${ui.deleteStep} ${index + 1}`}
                  title={ui.deleteStep}
                  disabled={isBusy}
                  onClick={() => onDeleteStep(flow.id, step.id)}
                >
                  ×
                </button>
              </li>
            ))}
          </ol>
        </div>
      )}

      {showFailurePanel && effectiveResult && diagnosis && (
        <div className="vg-failure-panel">
          <p className="vg-failure-headline">❌ {diagnosis.headline}</p>

          <ul className="vg-failure-reasons">
            {diagnosis.reasons.map((reason, idx) => (
              <li key={idx} className="vg-failure-reason">
                {reason}
              </li>
            ))}
          </ul>

          <button
            type="button"
            className={`vg-copy-prompt-btn ${copied ? 'vg-copy-prompt-btn--copied' : ''}`}
            onClick={() => void handleCopyFixPrompt()}
          >
            {copied ? ui.copiedFixPrompt : `📋 ${ui.copyFixPrompt}`}
          </button>

          <details className="vg-tech-details">
            <summary className="vg-tech-summary">
              {ui.viewTechnicalDetails.replace('{n}', String(technicalBadgeCount))}
            </summary>

            <div className="vg-tech-body">
              {!hasAnyTechnical && <span>{ui.noTechnicalDetails}</span>}

              {failedStep && (
                <div className="vg-tech-section">
                  <span className="vg-tech-label">{ui.technicalTargetLabel}</span>
                  <pre className="vg-tech-code">
                    {`${failedStep.targetName}\n${formatLocatorDetails(failedStep)}`}
                  </pre>
                </div>
              )}

              {hasUrlTechnical && (
                <div className="vg-tech-section">
                  <span className="vg-tech-label">{ui.technicalUrlLabel}</span>
                  <pre className="vg-tech-code">
                    {[
                      effectiveResult.expectedPathname
                        ? `${ui.technicalExpectedLabel}: ${effectiveResult.expectedPathname}`
                        : null,
                      effectiveResult.actualUrl
                        ? `${ui.technicalActualLabel}: ${effectiveResult.actualUrl}`
                        : null,
                    ]
                      .filter(Boolean)
                      .join('\n')}
                  </pre>
                </div>
              )}

              {effectiveResult.networkErrors.length > 0 && (
                <div className="vg-tech-section">
                  <span className="vg-tech-label">{ui.technicalNetworkLabel}</span>
                  {effectiveResult.networkErrors.map((err, idx) => (
                    <pre key={idx} className="vg-tech-code">
                      {`${err.method.toUpperCase()} ${err.url} -> ${
                        err.status === 0 ? err.errorText || 'NETWORK_ERROR' : `HTTP ${err.status}`
                      }${err.responseSnippet ? `\n${err.responseSnippet}` : ''}`}
                    </pre>
                  ))}
                </div>
              )}

              {effectiveResult.consoleErrors.length > 0 && (
                <div className="vg-tech-section">
                  <span className="vg-tech-label">{ui.technicalConsoleLabel}</span>
                  {effectiveResult.consoleErrors.map((err, idx) => (
                    <pre key={idx} className="vg-tech-code">
                      {`[${err.source}] ${err.message}${err.stack ? `\n${err.stack}` : ''}`}
                    </pre>
                  ))}
                </div>
              )}
            </div>
          </details>
        </div>
      )}
    </article>
  );
}
