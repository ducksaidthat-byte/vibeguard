import { getUiStrings } from '../../shared/i18n';
import type { Locale, ThemeMode } from '../../shared/types';

export interface HeaderProps {
  originHost: string | null;
  restrictedLabel: string | null;
  isRestricted: boolean;
  locale: Locale;
  theme: ThemeMode;
  resolvedTheme: 'light' | 'dark';
  onLocaleChange: (locale: Locale) => void;
  onThemeToggle: () => void;
}

const LOCALES: ReadonlyArray<{ value: Locale; label: string }> = [
  { value: 'vi', label: 'VI' },
  { value: 'en', label: 'EN' },
  { value: 'zh', label: '中文' },
];

function ThemeIcon({
  theme,
  resolvedTheme,
}: {
  theme: ThemeMode;
  resolvedTheme: 'light' | 'dark';
}) {
  if (theme === 'system') {
    return (
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="2" y="3" width="20" height="14" rx="2" />
        <path d="M8 21h8" />
        <path d="M12 17v4" />
      </svg>
    );
  }

  if (resolvedTheme === 'dark') {
    return (
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
      </svg>
    );
  }

  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2" />
      <path d="M12 20v2" />
      <path d="m4.93 4.93 1.41 1.41" />
      <path d="m17.66 17.66 1.41 1.41" />
      <path d="M2 12h2" />
      <path d="M20 12h2" />
      <path d="m6.34 17.66-1.41 1.41" />
      <path d="m19.07 4.93-1.41 1.41" />
    </svg>
  );
}

export function Header({
  originHost,
  restrictedLabel,
  isRestricted,
  locale,
  theme,
  resolvedTheme,
  onLocaleChange,
  onThemeToggle,
}: HeaderProps) {
  const ui = getUiStrings(locale);
  const themeModeLabel =
    theme === 'system' ? ui.themeSystem : theme === 'dark' ? ui.themeDark : ui.themeLight;

  return (
    <header className="vg-header">
      <div className="vg-header-top">
        <div className="vg-brand">
          <span className="vg-brand-icon" aria-hidden="true">
            🛡️
          </span>
          <span>{ui.appName}</span>
        </div>

        <div className="vg-header-controls">
          <div className="vg-locale-group" role="group" aria-label={ui.languageSwitcherLabel}>
            {LOCALES.map((item) => (
              <button
                key={item.value}
                type="button"
                className="vg-locale-btn"
                aria-pressed={locale === item.value}
                onClick={() => onLocaleChange(item.value)}
              >
                {item.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="vg-theme-btn"
            aria-label={ui.themeToggleLabel}
            title={`${ui.themeToggleLabel} (${themeModeLabel})`}
            onClick={onThemeToggle}
          >
            <ThemeIcon theme={theme} resolvedTheme={resolvedTheme} />
          </button>
        </div>
      </div>

      <div className="vg-header-origin-row">
        {originHost && !isRestricted ? (
          <div className="vg-origin-pill" title={originHost}>
            <span className="vg-origin-dot" aria-hidden="true" />
            <span className="vg-origin-text">{originHost}</span>
          </div>
        ) : (
          <div className="vg-origin-pill vg-origin-pill--restricted">
            <span className="vg-origin-dot" aria-hidden="true" />
            <span className="vg-origin-text">{restrictedLabel ?? '—'}</span>
          </div>
        )}
      </div>
    </header>
  );
}
