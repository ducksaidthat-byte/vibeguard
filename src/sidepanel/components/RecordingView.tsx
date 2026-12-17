import { useEffect, useRef, useState } from 'react';
import { describeStep, getUiStrings } from '../../shared/i18n';
import type { DraftRecording, Locale } from '../../shared/types';

export interface RecordingViewProps {
  draft: DraftRecording;
  locale: Locale;
  onRenameDraft: (name: string) => void;
  onRemoveStep: (stepId: string) => void;
  onSave: (name: string) => void;
  onCancel: () => void;
}

function formatHost(urlOrOrigin: string): string {
  try {
    return new URL(urlOrOrigin).host || urlOrOrigin;
  } catch {
    return urlOrOrigin;
  }
}

const RENAME_DEBOUNCE_MS = 250;

export function RecordingView({
  draft,
  locale,
  onRenameDraft,
  onRemoveStep,
  onSave,
  onCancel,
}: RecordingViewProps) {
  const ui = getUiStrings(locale);
  const [name, setName] = useState(draft.name);
  const isFocusedRef = useRef(false);
  const latestNameRef = useRef<string>(draft.name);
  const lastSentNameRef = useRef<string>(draft.name);
  const sentNamesRef = useRef<Set<string>>(new Set([draft.name]));
  const debounceTimerRef = useRef<number | null>(null);

  const clearDebounce = () => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  };

  const flushRename = (value: string) => {
    clearDebounce();
    if (value !== lastSentNameRef.current) {
      lastSentNameRef.current = value;
      sentNamesRef.current.add(value);
      onRenameDraft(value);
    }
  };

  useEffect(() => {
    if (draft.name === lastSentNameRef.current) {
      sentNamesRef.current.clear();
      sentNamesRef.current.add(draft.name);
      return;
    }
    if (!isFocusedRef.current && !sentNamesRef.current.has(draft.name)) {
      setName(draft.name);
      latestNameRef.current = draft.name;
      lastSentNameRef.current = draft.name;
      sentNamesRef.current.clear();
      sentNamesRef.current.add(draft.name);
    }
  }, [draft.name]);

  useEffect(() => {
    return () => {
      clearDebounce();
    };
  }, []);

  const stepCountText =
    draft.steps.length === 1
      ? `1 ${ui.stepUnitSingular}`
      : `${draft.steps.length} ${ui.stepUnit}`;

  const handleNameChange = (nextValue: string) => {
    setName(nextValue);
    latestNameRef.current = nextValue;
    clearDebounce();
    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      flushRename(latestNameRef.current);
    }, RENAME_DEBOUNCE_MS);
  };

  const handleNameBlur = () => {
    isFocusedRef.current = false;
    flushRename(latestNameRef.current);
  };

  const handleSave = () => {
    clearDebounce();
    const finalName = latestNameRef.current.trim() || draft.name;
    lastSentNameRef.current = finalName;
    onSave(finalName);
  };

  const handleCancel = () => {
    clearDebounce();
    onCancel();
  };

  return (
    <>
      <main className="vg-main">
        <div className="vg-recording-view">
          <div className="vg-recording-banner">
            <span className="vg-recording-status">
              <span className="vg-record-dot" aria-hidden="true" />
              <span>{ui.recordingTitle}</span>
            </span>
            <span className="vg-recording-count">{stepCountText}</span>
          </div>

          <div className="vg-field">
            <label className="vg-field-label" htmlFor="vg-draft-name-input">
              {ui.flowNameLabel}
            </label>
            <input
              id="vg-draft-name-input"
              type="text"
              className="vg-input"
              value={name}
              placeholder={ui.flowNamePlaceholder}
              onFocus={() => {
                isFocusedRef.current = true;
              }}
              onBlur={handleNameBlur}
              onChange={(e) => handleNameChange(e.target.value)}
            />
          </div>

          {draft.externalOriginBlocked && (
            <div className="vg-warning-banner" role="alert">
              {ui.externalOriginNotice.replace('{origin}', formatHost(draft.origin))}
            </div>
          )}

          {draft.steps.length === 0 ? (
            <div className="vg-recording-empty">
              <p className="vg-recording-hint">{ui.recordingNoSteps}</p>
            </div>
          ) : (
            <>
              <p className="vg-recording-hint">{ui.recordingHint}</p>
              <ol className="vg-step-list">
                {draft.steps.map((step, index) => (
                  <li key={step.id} className="vg-step-item">
                    <span className="vg-step-index">{index + 1}.</span>
                    <span className="vg-step-desc">{describeStep(step, locale)}</span>
                    <button
                      type="button"
                      className="vg-step-remove"
                      aria-label={`${ui.deleteStep} ${index + 1}`}
                      title={ui.deleteStep}
                      onClick={() => onRemoveStep(step.id)}
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ol>
            </>
          )}
        </div>
      </main>

      <footer className="vg-footer vg-footer--row">
        <button type="button" className="vg-btn vg-btn--secondary" onClick={handleCancel}>
          {ui.cancel}
        </button>
        <button type="button" className="vg-btn vg-btn--primary" onClick={handleSave}>
          {ui.save}
        </button>
      </footer>
    </>
  );
}
