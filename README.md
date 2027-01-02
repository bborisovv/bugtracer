# BugTracer

BugTracer is a Manifest V3 Chrome extension for capturing bug report context locally, with zero runtime dependencies and no build step. It collects console errors, failed REST/GraphQL requests and annotated screenshots into a redacted report without sending data outside the browser. No account required.

Install from the [Chrome Web Store](https://chromewebstore.google.com/detail/bugtracer/mpbbdhhjpehlhaofeoadladodegppbeg).

<p align="center">
  <img src="docs/bugtracer-overview.png" alt="BugTracer overview showing the popup and screenshot editor" width="840" />
</p>

## What It Does

- **Site-specific consent:** Requests access only when you click **Enable on this site**, rather than asking for `<all_urls>` at install. Capture starts immediately without reloading the page.
- **Local tab buffers:** Stores up to 50 console/runtime errors (including failed resource loads) and 50 failed `fetch`/XHR requests per tab in `chrome.storage.session`. That includes network failures, HTTP `>= 400` responses and GraphQL `200 OK` responses with an `errors` array. Buffers clear on reload or tab close.
- **Redacts before saving:** Masks sensitive headers (keeping `Bearer`/`Basic` prefixes), URL credentials, sensitive query params, nested JSON secrets, inline `key=value` values, PEM keys and common token prefixes (JWT, AWS, GitHub, Stripe, Slack, Google, OpenAI/Anthropic) before anything hits session storage.
- **Quick exports:** Copies deduplicated `(×N)` reports in **Markdown** (GitHub, Linear, Jira Cloud) or **Jira Wiki** (`h3.`, `{code}`), collapses HTML error pages to a single line and copies redacted `curl` commands per request.
- **Built-in screenshot editor:** Clicking **Screenshot** opens the captured tab in a local canvas editor (`src/editor/editor.html`) with arrow, rectangle, pixelate and text tools, undo/redo/clear, keyboard shortcuts, clipboard copy and PNG download.

<details>
<summary>Sample Redacted Output (Markdown + cURL)</summary>

````markdown
## Bug Report

### Environment
- **URL**: http://localhost:8080/demo/test-page.html
- **Viewport**: 1854x961
- **Timestamp**: 2026-12-19T19:55:37.412Z

### Console Errors (2 total, 1 unique)
```text
[2026-12-19T19:55:24.905Z] unhandledrejection (×2)
Error: Background sync failed (api_key=[REDACTED])
  at syncOrders (demo.js:12:5)
  at retryQueue (demo.js:48:9)
  at flushAll (demo.js:83:3)
    at Object.btn-reject (http://localhost:8080/demo/test-page.html:538:24)
```

### Failed Network Requests (2)
- **GET** `http://localhost:8080/demo/mock-graphql-error.json?token=[REDACTED]` — **200 GraphQL Error** (5ms)
- **POST** `http://localhost:8080/__xhr-missing?access_token=[REDACTED]` — **501 Not Implemented** (4ms)
````

```bash
curl -X 'GET' \
  -H 'Authorization: Bearer [REDACTED]' \
  'http://127.0.0.1:1/unreachable?api_key=[REDACTED]'
```

</details>

## Screenshots

<p align="center">
  <img src="docs/popup-themes.png" alt="BugTracer popup in light theme (Console tab) and dark theme (Network tab)" width="760" />
</p>

<p align="center">
  <img src="docs/screenshot-editor.png" alt="BugTracer screenshot editor with pixelation, rectangle, arrow and text annotations" width="760" />
</p>

## Layout

Native ES modules throughout (only `@playwright/test` is in `devDependencies` for E2E tests):

- `src/content/page-hook.js`: `MAIN`-world hook injected at `document_start` to intercept console errors, exceptions, `fetch` and `XMLHttpRequest`.
- `src/content/content.js`: `ISOLATED`-world script forwarding captured events to the service worker.
- `src/background/service-worker.js`: Redacts events before writing to `chrome.storage.session`, updates the badge count and manages per-site dynamic scripts.
- `src/lib/`: Pure helpers for redaction (`redactor.js`), report and cURL formatting (`formatter.js`) and canvas editor logic (`editor-core.js`).
- `src/popup/`: Extension popup with Console/Network tabs, expandable cards, format switcher, theme toggle and export actions.
- `src/editor/`: Local canvas editor for annotating screenshots before copying or saving.
- `tests/`: Unit tests for redaction, report/cURL formatting and screenshot editor logic (Node.js built-in test runner).
- `e2e/`: Playwright end-to-end suite, extension fixture, canvas helpers and page objects.
- `demo/`: Local Node server (`serve.js`), regression page (`test-page.html`), JSON fixtures, checkout mockup (`store-mockup.html`) and [REGRESSION_CHECKLIST.md](demo/REGRESSION_CHECKLIST.md).
- Docs and CI: [PRIVACY.md](PRIVACY.md), [ARCHITECTURE.md](ARCHITECTURE.md) and [.github/workflows/ci.yml](.github/workflows/ci.yml).

## Installation

### Chrome Web Store (Recommended)

Install **BugTracer** directly from the [Chrome Web Store](https://chromewebstore.google.com/detail/bugtracer/mpbbdhhjpehlhaofeoadladodegppbeg), then pin it to your toolbar.

### Load from Source (Development)

1. Open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Click **Load unpacked** and pick this folder.
4. Pin **BugTracer** to the toolbar.

## Local Testing and Regression Check

Start the local demo server (`demo/serve.js`, binds to `127.0.0.1:8080`, override with `PORT=<port>`):

```bash
npm run demo
```

It returns `404` for missing files and `501 Not Implemented` for non-`GET`/`HEAD` requests, so every failure scenario runs locally out of the box:

- `http://localhost:8080/demo/test-page.html`: Enable BugTracer and trigger each capture scenario, including the healthy `200 OK` control (`demo/mock-ok.json`), GraphQL `200 OK` error (`demo/mock-graphql-error.json`) and **Run All Capture Scenarios**. Paste copied reports or `curl` commands into the built-in redaction audit box to confirm nothing sensitive leaked.
- `http://localhost:8080/demo/store-mockup.html`: Static checkout page for testing screenshot capture and editor markup.
- Pre-release checklist: [demo/REGRESSION_CHECKLIST.md](demo/REGRESSION_CHECKLIST.md).

> **Developer Mode note:** With Developer Mode enabled, intercepted `console.error` calls also appear under `chrome://extensions` (**Errors**) because `page-hook.js` forwards them to the original `console.error`. That does not happen for regular users or affect stored data.

## Unit Tests and Coverage

Requires Node.js 20+:

```bash
npm test
npm run test:coverage
```

Covers `src/lib/redactor.js`, `src/lib/formatter.js` and `src/lib/editor-core.js` using Node's built-in test runner.

## E2E Tests (Playwright)

Install Playwright and Chromium once (on minimal Linux hosts without browser system libs, add `--with-deps`):

```bash
npm ci
npx playwright install chromium
```

Run the suite:

```bash
npm run test:e2e
```

`e2e/fixtures.js` loads the unpacked extension in headless Chromium and fails on unexpected console or page errors. The 22 tests are split across three files:

- `e2e/smoke.spec.js` (2): Extension startup and screenshot handoff.
- `e2e/popup.spec.js` (10): Site states, tabs, deduplication, GraphQL errors, redaction, exports, theme persistence and clearing.
- `e2e/editor.spec.js` (10): Session cleanup, theme sync, drawing and pixelation, text input, sizing, undo/redo/clear, shortcuts and PNG copy/save.

## Notes

- Chrome match patterns forbid ports, so enabling `http://localhost:3000` grants permission for `http://localhost/*`.
- Extensions cannot access browser internal pages (`chrome://`, `edge://`) or the Chrome Web Store.
- No account required and no data leaves the browser.
- Automated redaction covers common auth patterns and key formats; give reports a quick scan before posting them publicly.

## Docs and License

- [PRIVACY.md](PRIVACY.md) — privacy policy and permissions breakdown
- [ARCHITECTURE.md](ARCHITECTURE.md) — data flows, design decisions and testing setup
- [.github/workflows/ci.yml](.github/workflows/ci.yml) — GitHub Actions CI for unit and E2E tests
- [MIT License](LICENSE)
