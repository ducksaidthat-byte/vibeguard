# VibeGuard

A local Chrome extension that catches regressions in web apps without writing test code.

Record a few core flows (login, checkout, CRUD) by clicking through your app. After making changes, hit **Run Guard** to replay them. If a step breaks, VibeGuard pinpoints what failed in plain language—along with captured API and console errors—and lets you copy a ready-to-paste fix prompt.

## Features

- **Record by clicking** — Floating on-page pill records clicks, form inputs, route transitions, and optional visible-text checks.
- **One-click regression check** — Replays all saved flows for the current site, surviving SPA navigation and full page reloads.
- **Plain-language failure reports** — Captures broken UI targets, HTTP 4xx/5xx responses, and console/runtime errors while filtering out noise like `/favicon.ico` and React dev warnings.
- **Copy Fix Prompt** — Packages reproduction steps, failing API responses, and console stack traces into a single clipboard prompt (passwords are masked in UI and redacted as `[REDACTED]` in prompts).
- **100% local** — No account, no backend, no API keys, and no Chrome debugger warning banner.
- **Multilingual UI** — Instant switching between English, Vietnamese (`VI`), and Chinese (`中文`), with light and dark themes.

## Install (Load Unpacked)

1. Install dependencies and build:
   ```bash
   npm install
   npm run build
   ```
2. Open `chrome://extensions` in Chrome and enable **Developer mode**.
3. Click **Load unpacked** and select the `dist/` folder.
4. Open your local or preview web app and click the **VibeGuard** toolbar icon to open the Side Panel.

## Development

```bash
npm test          # Run unit & component tests
npm run typecheck # Run TypeScript check
npm run build     # Build Manifest V3 extension into dist/
```

## License

MIT
