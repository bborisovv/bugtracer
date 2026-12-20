# BugTracer

BugTracer is a Manifest V3 Chrome extension for local QA context capture, with no dependencies or build step. It captures console errors, uncaught exceptions, failed REST/GraphQL requests, and visible screenshots into a redacted bug report without leaving the browser.

<p align="center">
  <img src="docs/light-console.png" alt="BugTracer light theme: Console errors" width="360" />
  &nbsp;&nbsp;
  <img src="docs/dark-network.png" alt="BugTracer dark theme: Network and GraphQL errors" width="360" />
</p>

## What It Does

- **Per-site opt-in:** Uses `optional_host_permissions` instead of `<all_urls>`. Click **Enable on this site** to register dynamic content scripts for the current host and inject them right away without reloading.
- **Local storage only:** Keeps up to 50 console/runtime errors (including resource load failures) and 50 failed `fetch`/XHR requests (`status >= 400`, network errors, and GraphQL `HTTP 200 OK` JSON responses with an `errors` array) per tab in `chrome.storage.session`. Buffers clear when the tab reloads or closes.
- **Redacts before saving:** Masks sensitive headers (`Authorization`, `Cookie`, `Set-Cookie`, `X-API-Key`, `X-Auth-Token`, `X-Goog-Api-Key`, `X-Server-Token`, `Proxy-Authorization`, keeping `Bearer`/`Basic` prefixes), URL Basic Auth credentials, sensitive/session query params and tunneled header params (e.g., `$httpHeaders`), nested JSON fields, inline `key=value` secrets, PEM private keys, and high-signal token prefixes (JWT, AWS, GitHub, Stripe, Slack, Google, OpenAI/Anthropic) before writing to session storage.
- **Quick exports:** Copies deduplicated `(×N)` reports in **Markdown** (GitHub / Linear / Jira Cloud) or **Jira Wiki** (`h3.`, `{code}`), collapses HTML error pages to a single line, copies redacted POSIX-safe `curl` commands per request, and downloads visible-tab PNG screenshots.


<details>
<summary>Sample Redacted Output (Markdown + cURL)</summary>

````markdown
## Bug Report

### Environment
- **URL**: http://localhost:8080/demo/test-page.html
- **Viewport**: 1854x961
- **Timestamp**: 2026-12-19T19:55:37.412Z

### Console Errors (3 total, 2 unique)
```text
[2026-12-19T19:55:24.905Z] unhandledrejection (×2)
Error: Background sync failed (api_key=[REDACTED])
    at HTMLButtonElement.<anonymous> (http://localhost:8080/demo/test-page.html:47:22)
```

### Failed Network Requests (2)
- **GET** `http://localhost:8080/demo/mock-graphql-error.json?token=[REDACTED]` — **200 GraphQL Error** (5ms)
- **POST** `http://localhost:8080/__xhr-missing?access_token=[REDACTED]` — **501 Unsupported method ('POST')** (4ms)
````

```bash
curl -X 'GET' \
  -H 'Authorization: Bearer [REDACTED]' \
  'http://127.0.0.1:1/unreachable?api_key=[REDACTED]'
```

</details>

## Layout

No build step, no npm packages, native ES modules:

- `src/content/page-hook.js` (`MAIN` world, `document_start`): Hooks `console.error`, `error`, `unhandledrejection`, `fetch` (reads bodies via `response.clone()`), and `XMLHttpRequest` (uses a `WeakMap`, caps bodies at 2 KB request / 1 KB response).
- `src/content/content.js` (`ISOLATED` world): Forwards captured events to the service worker.
- `src/background/service-worker.js`: Serializes writes per tab, runs redaction before saving to `chrome.storage.session`, updates the badge count, and syncs scripts on `chrome.permissions.onAdded` / `onRemoved`.
- `src/lib/`: Pure ES modules for secret redaction (`redactor.js`) and Markdown / Jira Wiki / cURL export (`formatter.js`).
- `src/popup/`: 380px popup with Console/Network tabs, expandable overflowing cards, saved Markdown/Jira Wiki format, and Light/Dark theme switch.

## Load Unpacked in Chrome

1. Open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Click **Load unpacked** and pick this folder.
4. Pin **BugTracer** to the toolbar.

## Local Testing and Regression Check

```bash
python3 -m http.server 8080
```

Open `http://localhost:8080/demo/test-page.html`, click **Enable on this site**, and run the test buttons—including the healthy 200 OK control and **Run All Capture Scenarios** (with automated `PASS`/`FAIL` capture verification). Use the built-in **Paste & Audit Redaction** section to verify that copied reports and `curl` commands contain zero leaked secrets.

- Pre-release 10-point checklist: [demo/REGRESSION_CHECKLIST.md](demo/REGRESSION_CHECKLIST.md).

> **Developer Mode note:** When Developer Mode is on, intercepted `console.error` calls also show up under `chrome://extensions` (**Errors**) because `page-hook.js` passes each call through to the original `console.error`. That only happens in Developer Mode and does not store unredacted data.

## Unit Tests and Coverage

Requires Node.js 20+:

```bash
npm test
npm run test:coverage
```

`src/lib/redactor.js` and `src/lib/formatter.js` have unit tests run with Node's built-in test runner.

## Notes

- Chrome match patterns do not allow ports, so enabling `http://localhost:3000` grants permission for `http://localhost/*`.
- Browser internal pages (`chrome://`, `edge://`) and the Chrome Web Store cannot be accessed by extensions.
- No data leaves the browser.
- Secret redaction is best-effort for common auth patterns and key formats; always do a quick review before posting reports publicly.

## License

[MIT](LICENSE)