# BugTracer Architecture

## Overview

BugTracer is a Manifest V3 Chrome extension that captures console errors, runtime failures, failed REST/GraphQL requests and visible-tab screenshots locally in the browser. It has zero runtime dependencies, zero build step and never transmits data externally; it uses native ES modules for the service worker, popup, editor and `node --test` suite, plus a classic self-contained script for the `MAIN`-world page hook.

Permissions are opt-in per host: `manifest.json` requests only `["activeTab", "scripting", "storage"]` and `optional_host_permissions: ["http://*/*", "https://*/*"]`.

## File Map

| Path | Responsibility |
| --- | --- |
| `manifest.json` | MV3 declaration (module service worker, popup action, least-privilege permissions, optional HTTP/HTTPS hosts). |
| `PRIVACY.md` | Local-only privacy policy documenting captured data, permissions, storage retention and user controls. |
| `src/content/page-hook.js` | Classic `MAIN`-world script injected at `document_start`; hooks `console.error`, `error`, `unhandledrejection`, `fetch` and `XMLHttpRequest`. |
| `src/content/content.js` | `ISOLATED`-world relay that listens for `__bugtracer_event__` and forwards `BUGTRACER_EVENT` messages to the service worker. |
| `src/background/service-worker.js` | Redacts incoming events before saving to `chrome.storage.session`, manages per-tab badges, clears stale buffers and syncs dynamic content scripts. |
| `src/lib/redactor.js` | Pure redaction helpers (`redactText`, `redactHeaders`, `redactUrl`, `redactBody`) for headers, query params, bodies, tokens, PEM keys and URL Basic Auth. |
| `src/lib/formatter.js` | Pure formatters (`formatMarkdown`, `formatJiraWiki`, `formatCurl`) with `(×N)` deduplication, HTML preview collapsing and safe code block escaping. |
| `src/lib/editor-core.js` | Pure canvas geometry, scaling (`SCALES`, `DEFAULT_SCALE_IDX`), grapheme-aware `wrapText`, `fitTextBox`, pointer mapping and immutable undo/redo history helpers. |
| `src/popup/popup.html`, `popup.css`, `popup.js` | 380px popup for per-site Enable/Disable, Console/Network tabs, expandable cards, format/theme toggles, Copy Report, Copy cURL, Screenshot handoff and Clear. |
| `src/editor/editor.html`, `editor.css`, `editor.js` | Local canvas mini-editor for Arrow, Rect, Pixelate and wrapped multi-line Text annotations with per-op scale/fill, Undo/Redo/Clear, Copy PNG and Save PNG. |
| `tests/redactor.test.js` | Unit tests for text, header, URL, body, provider prefix, PEM, Basic Auth and tunneled RPC redaction (using concatenated fake tokens). |
| `tests/formatter.test.js` | Unit tests for Markdown, Jira Wiki, cURL escaping, `(×N)` deduplication, GraphQL `200 OK` formatting, HTML collapsing and fence/`{code}` escaping. |
| `tests/editor-core.test.js` | Unit tests for rect/line checks, discrete scaling steps, arrow head geometry, `wrapText`, `fitTextBox`, pointer mapping and history stack transitions. |
| `e2e/fixtures.js` | Playwright fixtures launching Chromium with the unpacked extension, storage/event seeding, test pattern PNG generation and automatic console/page error checks. |
| `e2e/helpers/canvas.js` | Canvas pixel helpers (`PNG_SIGNATURE`, `diffPixelCount`, `countColorMatches`, `avgHorizontalDelta`) for deterministic E2E assertions. |
| `e2e/pages/popup.page.js`, `e2e/pages/editor.page.js` | Thin Page Objects encapsulating repeated locators and interactions for the popup and screenshot editor. |
| `e2e/smoke.spec.js`, `e2e/popup.spec.js`, `e2e/editor.spec.js` | End-to-end tests covering extension startup, popup capture/redaction/export flows and all editor tools, shortcuts and PNG exports. |
| `playwright.config.js` | Playwright config (`./e2e`, single worker, failure traces, `list` locally and `line` + HTML report in CI). |
| `.github/workflows/ci.yml` | Parallel GitHub Actions CI running zero-dependency `Unit Tests` and Playwright `E2E Tests` on `main`. |

## Core Data Flows

### 1. Capture and Buffering

`page-hook.js -> content.js -> service-worker.js -> chrome.storage.session -> popup.js`

1. Clicking **Enable on this site** calls `chrome.permissions.request({ origins: [hostPattern] })` directly in `popup.js` to preserve the user gesture. Because Chrome closes the popup when showing the permission prompt, `service-worker.js` listens to `chrome.permissions.onAdded` (and `onRemoved`) to update `enabledOrigins` in `chrome.storage.local`, register persistent dynamic scripts (`bugtracer-page-hook` in `MAIN`, `bugtracer-content` in `ISOLATED`, `persistAcrossSessions: true`) via a serialized `syncQueue` and inject immediately into matching open tabs.
2. Both `page-hook.js` (`window.__bugtracer_installed__`) and `content.js` (`window.__bugtracer_content_installed__`) are idempotent so dynamic registration plus immediate injection never duplicates listeners.
3. `page-hook.js` emits `CustomEvent("__bugtracer_event__", { detail: { kind, payload } })` for:
   - `console.error`, uncaught JS errors, capture-phase resource load failures (e.g., broken `<img>`) and `unhandledrejection`.
   - `fetch` and `XMLHttpRequest` calls with status `0` (network error), status `>= 400`, or `2xx` JSON responses (`application/json` or `application/graphql-response+json`, `<= 512 KB`) containing a non-empty `errors` array with at least one non-empty string `message` (`statusText: "GraphQL Error"`, `isGraphqlError: true`). Request bodies cap at `2048` chars; response previews cap at `1024` chars.
4. `content.js` forwards `{ type: "BUGTRACER_EVENT", kind, payload }` to `service-worker.js`.
5. `service-worker.js` serializes writes per tab (`tabQueues`), redacts the payload immediately, stores it under `tab:<tabId>` in `chrome.storage.session` (capped at the last `50` errors and `50` requests per tab) and sets the `#d93025` badge count.
6. `popup.js` reads initial state via `BUGTRACER_GET_DATA`, listens to `chrome.storage.onChanged` (`session` area) for live updates and clears buffers on **Clear** (`BUGTRACER_CLEAR_TAB`). `service-worker.js` also clears `tab:<tabId>` on `chrome.tabs.onUpdated` (`changeInfo.status === "loading"`) and `chrome.tabs.onRemoved` without revoking host permissions.

### 2. Redaction and Export

`service-worker.js -> redactor.js -> chrome.storage.session -> popup.js -> formatter.js`

1. Before any event is persisted, `service-worker.js` passes error fields through `redactText` / `redactUrl` and request fields through `redactUrl`, `redactText`, `redactHeaders` and `redactBody`.
2. `redactor.js` masks sensitive headers (preserving `Bearer`/`Basic` prefixes), query params (including `sid`, `headers`, `$httpHeaders`/`%24httpHeaders` and keys containing `session` or `sessid`), embedded URL-decoded header values, recursive JSON keys (with cycle protection and inline fallback for truncated JSON), URL Basic Auth (`scheme://[REDACTED]:[REDACTED]@`), bounded PEM private key blocks and high-signal token prefixes (JWT, `AIza...`, `SAPISID(1P|3P)?HASH`, `AKIA`/`ASIA`, `ghp_`/`github_pat_`, Stripe `sk_`/`rk_`/`whsec_`, Slack `xox*` and `sk-proj-`/`sk-ant-`).
3. **Copy Report** formats `{ env, errors, requests }` with `formatMarkdown` or `formatJiraWiki` (preference saved in `chrome.storage.local` under `reportFormat`). Identical errors and requests group as `(×N)` (GraphQL dedup keys include `responsePreview` so distinct errors on `/graphql` stay separate). HTML error previews collapse to `[HTML response: <title>]` or `[HTML response omitted]`. Markdown expands code fences past the longest backtick run; Jira Wiki inserts `\u200B` after `{` in `{code` sequences.
4. **Copy cURL** calls `formatCurl(req)`, which re-applies `redactUrl`, `redactHeaders` and `redactBody` and POSIX single-quote escapes every argument.

### 3. Screenshot and Mini-Editor Handoff

`popup.js -> chrome.storage.session -> editor.html / editor.js -> clipboard or PNG download`

1. Clicking **Screenshot** in `popup.js` captures the visible tab via `chrome.tabs.captureVisibleTab(null, { format: "png" })` with filename `bugtracer-YYYYMMDD-HHMMSS.png`.
2. It stores `{ dataUrl, filename }` in `chrome.storage.session` under a transient key (`screenshot_<timestamp>_<rand>`) and opens `src/editor/editor.html?id=<key>` immediately to the right of the active tab (`index`, `openerTabId`, `windowId`). If the storage write fails (e.g., quota exceeded on a large capture), it cleans up the key and falls back to direct PNG download.
3. On load, `editor.js` syncs `theme` from `chrome.storage.local`, reads the payload and immediately deletes the transient key from `chrome.storage.session` (reloading the tab afterward shows a clean empty state).
4. Annotations live as an ordered operations array (`arrow`, `rect`, `pixelate`, `text`) with per-op `scale` (and `bg` for `text`), redrawn cleanly on top of `baseImage` at native pixel dimensions (`naturalWidth × naturalHeight`).
5. **Copy PNG** writes a `toBlob` promise into `new ClipboardItem({ "image/png": blob })` to preserve the click user gesture; **Save PNG** downloads the composed canvas using the original filename.

## Key Design Decisions

- **No build step or runtime dependencies:** Native ES modules run directly in Chrome MV3 and `node --test`, while `page-hook.js` stays a classic script for `MAIN`-world injection.
- **Clone before GraphQL inspection:** `fetch` inspects `2xx` JSON via `res.clone().text()` so the page's own `res.json()` / `res.text()` stream is never disturbed.
- **Capture-phase `error` listener:** Resource load failures (e.g., broken `<img>`) do not bubble, so `page-hook.js` registers its `error` listener in the capture phase.
- **Separate 50-item caps:** Console errors and failed requests each keep up to 50 entries so a noisy burst in one category cannot evict the other.
- **Prefix-based redaction over entropy:** Matching known token prefixes and explicit header/key names avoids false positives on UUIDs, trace IDs and bundle hashes; PEM matching is length-bounded for ReDoS safety and URL credentials use literal `[REDACTED]` instead of `%5BREDACTED%5D`.
- **Ephemeral session storage:** Captured logs (`tab:<tabId>`) and screenshot handoffs (`screenshot_*`) live only in `chrome.storage.session`; `chrome.storage.local` stores only `enabledOrigins`, `reportFormat` and `theme`.
- **Editor input ergonomics:** Shortcuts match physical `e.code` so hotkeys work on non-Latin keyboard layouts (e.g., Cyrillic); `drawPixelate` samples the composed `canvas` (prior annotations blur too) before drawing any dashed preview border; `wrapText` splits overlong tokens with `Intl.Segmenter` graphemes (`Array.from` fallback) for emoji/ZWJ safety; `keepTextFocus` prevents `blur` on toolbar `mousedown` while editing text and `commitText` anchors to the box's inner top-left corner because `fitTextBox` applies `padX`/`padY` internally.

## Known Boundaries

- **Restricted pages:** Browser internal pages (`chrome://`, `edge://`) and the Chrome Web Store cannot be instrumented; the popup displays an unsupported-page message.
- **Portless match patterns:** Chrome extension match patterns forbid ports, so enabling `http://localhost:3000` grants permission for `http://localhost/*` (the popup still displays the full origin).
- **Network visibility limits:** `page-hook.js` only observes in-page `fetch` and `XMLHttpRequest` calls after injection; pre-injection requests, service-worker/extension-origin fetches, CORS-opaque responses and responses exceeding 512 KB for GraphQL inspection are not inspected (and binary XHR responses skip preview text).
- **Automated redaction vs. visual PII:** Text redaction targets common headers, parameters, JSON keys and token prefixes; it cannot recognize arbitrary domain secrets or text rendered inside pixels, which is why the local **Pixelate** tool exists in the screenshot editor.

## Testing

- **Unit tests (zero dependencies, Node.js 20+):** `npm test` and `npm run test:coverage` use the built-in test runner to cover the three pure modules under `src/lib/` (`redactor.js`, `formatter.js` and `editor-core.js`).
- **E2E tests (Playwright, dev-only dependency):** `npm run test:e2e` loads the unpacked extension in Chromium via `e2e/fixtures.js` (`playwright.config.js`: 1 worker, traces retained on failure, HTML report generated in CI) and covers startup, popup flows and editor tools/shortcuts/exports.
- **CI (`.github/workflows/ci.yml`):** Runs two parallel jobs on `ubuntu-latest` (Node 22) for `push`/`pull_request` on `main` and `workflow_dispatch`:
  - `Unit Tests` runs `npm test` without `npm ci` to keep the runtime and unit suite strictly zero-dependency.
  - `E2E Tests` runs `npm ci`, `npx playwright install --with-deps chromium` and `npm run test:e2e`, uploading `playwright-report/` and `test-results/` on failure (7-day retention).
- **Manual checks:** Browser permission prompts and live-page behavior are also covered by `demo/test-page.html` and `demo/REGRESSION_CHECKLIST.md`.
