# BugTracer Architecture

## Overview

BugTracer is a Manifest V3 Chrome extension that captures console errors, runtime failures, failed REST/GraphQL requests and visible-tab screenshots locally in the browser. It has zero runtime dependencies, no build step and never sends data externally. The service worker, popup, editor and unit tests use native ES modules; the `MAIN`-world page hook is a classic self-contained script.

Permissions are opt-in per host. `manifest.json` requests only `["activeTab", "scripting", "storage"]` and `optional_host_permissions: ["http://*/*", "https://*/*"]`.

## File Map

| Path | Responsibility |
| --- | --- |
| `manifest.json` | MV3 declaration: module service worker, popup action, minimal permissions and optional HTTP/HTTPS hosts. |
| `package.json` | Declares `"type": "module"`, scripts (`test`, `test:coverage`, `test:e2e`, `demo`) and `@playwright/test` as the only `devDependency`. |
| `icons/icon16.png`, `icons/icon48.png`, `icons/icon128.png` | Toolbar and extension icon PNGs referenced by `manifest.json`. |
| `PRIVACY.md` | Privacy policy covering captured data, permissions, storage retention and user controls. |
| `src/content/page-hook.js` | Classic `MAIN`-world script injected at `document_start`. Hooks `console.error`, `error`, `unhandledrejection`, `fetch` and `XMLHttpRequest`. |
| `src/content/content.js` | `ISOLATED`-world relay that listens for `__bugtracer_event__` and forwards `BUGTRACER_EVENT` messages to the service worker. |
| `src/background/service-worker.js` | Redacts incoming events before saving to `chrome.storage.session`, updates per-tab badges, clears stale buffers and syncs dynamic content scripts. |
| `src/lib/redactor.js` | Pure redaction helpers (`redactText`, `redactHeaders`, `redactUrl`, `redactBody`) for headers, query params, URL `#hash` fragments, bodies, tokens, PEM keys and URL Basic Auth. |
| `src/lib/formatter.js` | Pure formatters (`formatMarkdown`, `formatJiraWiki`, `formatCurl`) with `(×N)` deduplication, HTML preview collapsing and code-block escaping. |
| `src/lib/editor-core.js` | Pure canvas geometry, scaling (`SCALES`, `DEFAULT_SCALE_IDX`), grapheme-aware `wrapText`, `fitTextBox`, pointer mapping and immutable undo/redo history helpers. |
| `src/popup/popup.html`, `popup.css`, `popup.js` | 380px popup for per-site Enable/Disable, Console/Network tabs, expandable cards, format/theme toggles, Copy Report, Copy cURL, Screenshot handoff and Clear. |
| `src/editor/editor.html`, `editor.css`, `editor.js` | Local canvas editor for Arrow, Rect, Pixelate and wrapped multi-line Text annotations with per-op scale/fill, Undo/Redo/Clear, Copy PNG and Save PNG. |
| `tests/redactor.test.js` | Unit tests for text, header, URL, body, token prefix, PEM, Basic Auth and tunneled RPC redaction using concatenated fake tokens. |
| `tests/formatter.test.js` | Unit tests for Markdown, Jira Wiki, cURL escaping, `(×N)` deduplication, GraphQL `200 OK` formatting, HTML collapsing and fence/`{code}` escaping. |
| `tests/editor-core.test.js` | Unit tests for rect/line checks, discrete scaling steps, arrow head geometry, `wrapText`, `fitTextBox`, pointer mapping and history stack transitions. |
| `e2e/fixtures.js` | Playwright fixtures that load the unpacked extension in Chromium, seed storage/events, generate a test pattern PNG and fail on unexpected console/page errors. |
| `e2e/helpers/canvas.js` | Canvas pixel helpers (`PNG_SIGNATURE`, `diffPixelCount`, `countColorMatches`, `avgHorizontalDelta`) for E2E checks. |
| `e2e/pages/popup.page.js`, `e2e/pages/editor.page.js` | Page objects wrapping repeated locators and actions for the popup and screenshot editor. |
| `e2e/smoke.spec.js`, `e2e/popup.spec.js`, `e2e/editor.spec.js` | End-to-end tests for extension startup, popup capture/redaction/export flows and editor tools, shortcuts and PNG exports. |
| `playwright.config.js` | Playwright configuration for `./e2e` (single worker, CI retries, failure traces, `list` locally and `line` + HTML report in CI). |
| `.github/workflows/ci.yml` | Parallel GitHub Actions workflow running `Unit Tests` and `E2E Tests` on `main`. |
| `demo/serve.js` | Local Node HTTP server bound to `127.0.0.1:8080` (`PORT` override) with path-traversal guards, `404` for missing files and `501` for non-`GET`/`HEAD`. |
| `demo/test-page.html` | Interactive regression page with automated `PASS`/`FAIL` event assertions and a **Paste and Audit Redaction** verifier. |
| `demo/mock-graphql-error.json`, `demo/mock-ok.json` | Static JSON fixtures for GraphQL `200 OK` error capture and healthy `200 OK` control checks. |
| `demo/store-mockup.html` | Static Northwind Cloud checkout mockup used for testing the screenshot editor. |
| `demo/REGRESSION_CHECKLIST.md` | 10-point manual pre-release checklist covering Chrome permission prompts, live capture, exports and the editor. |

## Core Data Flows

### 1. Capture and Buffering

`page-hook.js -> content.js -> service-worker.js -> chrome.storage.session -> popup.js`

1. Clicking **Enable on this site** calls `chrome.permissions.request({ origins: [hostPattern] })` directly from the click handler to keep the user gesture. Because Chrome closes the popup when the prompt opens, `service-worker.js` listens to `chrome.permissions.onAdded` and `onRemoved`. It updates `enabledOrigins` in `chrome.storage.local`, syncs persistent dynamic scripts (`bugtracer-page-hook` in `MAIN`, `bugtracer-content` in `ISOLATED`, `persistAcrossSessions: true`) through a serialized `syncQueue` and injects them into matching open tabs right away.
2. Both `page-hook.js` (`window.__bugtracer_installed__`) and `content.js` (`window.__bugtracer_content_installed__`) check installation flags so dynamic registration plus immediate injection never duplicates listeners.
3. `page-hook.js` dispatches `CustomEvent("__bugtracer_event__", { detail: { kind, payload } })` for:
   - `console.error`, uncaught JS errors, capture-phase resource load failures (e.g., broken `<img>`) and `unhandledrejection`.
   - `fetch` and `XMLHttpRequest` calls with status `0` (network error), status `>= 400`, or `2xx` JSON responses (`application/json` or `application/graphql-response+json`, up to `512 KB`) whose `errors` array has at least one non-empty string `message`. Those emit `statusText: "GraphQL Error"` and `isGraphqlError: true`. Request bodies cap at `2048` chars and response previews at `1024` chars.
4. `content.js` forwards `{ type: "BUGTRACER_EVENT", kind, payload }` to `service-worker.js`.
5. `service-worker.js` serializes writes per tab via `tabQueues` and redacts payloads before storing them under `tab:<tabId>` in `chrome.storage.session`. Each tab keeps up to `50` errors and `50` requests and the toolbar badge (`#d93025`) shows the combined count.
6. `popup.js` loads initial state via `BUGTRACER_GET_DATA`, watches `chrome.storage.onChanged` (`session` area) for live updates and sends `BUGTRACER_CLEAR_TAB` when the user clicks **Clear**. `service-worker.js` also handles `BUGTRACER_ENABLE_ORIGINS`, `BUGTRACER_DISABLE_ORIGINS` and `BUGTRACER_SYNC_SCRIPTS`. It clears `tab:<tabId>` on `chrome.tabs.onUpdated` (`changeInfo.status === "loading"`) and `chrome.tabs.onRemoved` without revoking host permissions.

### 2. Redaction and Export

`service-worker.js -> redactor.js -> chrome.storage.session -> popup.js -> formatter.js`

1. Before writing an event to storage, `service-worker.js` passes error fields through `redactText` and `redactUrl` and request fields through `redactUrl`, `redactText`, `redactHeaders` and `redactBody`.
2. `redactor.js` handles these cases:
   - Sensitive headers, keeping `Bearer`/`Basic` prefixes.
   - Query params such as `sid`, `headers`, `$httpHeaders`/`%24httpHeaders` and any key containing `session` or `sessid`, plus embedded URL-decoded header values.
   - URL Basic Auth (`scheme://[REDACTED]:[REDACTED]@`) and URL `#hash` fragments via `redactText`.
   - JSON keys recursively, with cycle protection and an inline fallback for truncated JSON.
   - Length-bounded PEM private key blocks and known token prefixes: JWT, `AIza...`, `SAPISID(1P|3P)?HASH`, `AKIA`/`ASIA`, `ghp_`/`github_pat_`, Stripe `sk_`/`rk_`/`whsec_`, Slack `xox*` and `sk-proj-`/`sk-ant-`.
3. **Copy Report** formats `{ env, errors, requests }` using `formatMarkdown` or `formatJiraWiki`, based on `reportFormat` in `chrome.storage.local`. Identical entries group as `(×N)`. GraphQL dedup keys include `responsePreview` so distinct errors on `/graphql` stay separate. HTML error previews collapse to `[HTML response: <title>]` or `[HTML response omitted]`. Markdown expands code fences past the longest backtick run and Jira Wiki inserts `\u200B` after `{` in `{code` sequences.
4. **Copy cURL** calls `formatCurl(req)`, which re-applies `redactUrl`, `redactHeaders` and `redactBody`, then POSIX single-quote escapes every argument.

### 3. Screenshot and Mini-Editor Handoff

`popup.js -> chrome.storage.session -> editor.html / editor.js -> clipboard or PNG download`

1. Clicking **Screenshot** in `popup.js` captures the visible tab via `chrome.tabs.captureVisibleTab(null, { format: "png" })` with filename `bugtracer-YYYYMMDD-HHMMSS.png`.
2. The popup stores `{ dataUrl, filename }` in `chrome.storage.session` under a temporary key (`screenshot_<timestamp>_<rand>`) and opens `src/editor/editor.html?id=<key>` next to the active tab (`index`, `openerTabId`, `windowId`). If writing to session storage or calling `chrome.tabs.create` fails (for example, quota exceeded on a large capture), it removes the key and downloads the PNG directly.
3. On load, `editor.js` reads `theme` from `chrome.storage.local`, loads the screenshot and deletes the temporary session key right away. Reloading the editor tab afterward shows an empty state.
4. Annotations and Undo/Redo history stay in memory and do not persist across reloads. Each operation (`arrow`, `rect`, `pixelate`, `text`) lives in an ordered array and is redrawn over `baseImage` at native pixel dimensions (`naturalWidth × naturalHeight`). Each op saves its own `scale` from `SCALES = [0.5, 0.75, 1, 1.5, 2.25]` (`XS`–`XL`); switching tools resets the picker to `M`. Text ops also save `bg` from `TEXT_BGS = ["dark", "light", "none"]` and the draft input caps at `maxlength="500"`.
5. **Copy PNG** passes a `toBlob` promise directly into `new ClipboardItem({ "image/png": blob })` to keep the user gesture. **Save PNG** downloads the composed canvas with the original filename.

## Key Design Decisions

- **Native ES modules, no build step:** Chrome MV3 and `node --test` load the same ES modules directly. Only `page-hook.js` stays a classic script because it injects into the `MAIN` world.
- **Clone before GraphQL inspection:** `fetch` reads `2xx` JSON bodies via `res.clone().text()` so the page's own `res.json()` or `res.text()` stream stays intact.
- **Capture-phase `error` listener:** Resource load failures (such as a broken `<img>`) do not bubble, so `page-hook.js` registers its `error` listener in the capture phase.
- **Separate 50-item caps:** Console errors and failed requests each keep up to 50 entries so a burst in one category cannot evict the other.
- **Prefix-based redaction over entropy:** Matching explicit header/key names and known token prefixes avoids false positives on UUIDs, trace IDs and bundle hashes. PEM matching is length-bounded for ReDoS safety and URL credentials use literal `[REDACTED]` instead of `%5BREDACTED%5D`.
- **Ephemeral session storage:** Captured logs (`tab:<tabId>`) and screenshot handoffs (`screenshot_*`) live in `chrome.storage.session`. `chrome.storage.local` holds only `enabledOrigins`, `reportFormat` and `theme`.
- **Layout-independent shortcuts:** Editor hotkeys match physical `e.code` so they work on non-Latin keyboard layouts such as Cyrillic.
- **Composed pixelation:** `drawPixelate` samples the composed `canvas` so prior annotations blur too. It draws the dashed preview border afterward so the border is never sampled into the pixels.
- **Text wrapping and focus handling:** `wrapText` splits overlong tokens with `Intl.Segmenter` graphemes (`Array.from` fallback) so emoji and ZWJ sequences stay intact. `keepTextFocus` prevents `blur` on toolbar `mousedown` while editing text and `commitText` anchors to the box's inner top-left corner because `fitTextBox` applies `padX`/`padY` internally.

## Known Boundaries

- **Restricted pages:** Browser internal pages (`chrome://`, `edge://`) and the Chrome Web Store cannot be instrumented. The popup shows an unsupported-page notice instead.
- **Portless match patterns:** Chrome extension match patterns forbid ports, so enabling `http://localhost:3000` grants permission for `http://localhost/*`. The popup still displays the full origin.
- **Network visibility limits:** `page-hook.js` only sees in-page `fetch` and `XMLHttpRequest` calls made after injection. Pre-injection requests, service-worker or extension-origin fetches, CORS-opaque responses and responses over `512 KB` for GraphQL inspection are skipped. Binary XHR responses omit preview text.
- **Automated redaction vs. visual PII:** Text redaction handles common headers, params, JSON keys and token prefixes, not arbitrary domain secrets or text inside images. Use the **Pixelate** tool in the screenshot editor for visual PII.

## Testing

- **Unit tests (Node.js 20+):** `npm test` and `npm run test:coverage` run the built-in test runner against `src/lib/redactor.js`, `src/lib/formatter.js` and `src/lib/editor-core.js`.
- **E2E tests (Playwright, dev-only):** `npm run test:e2e` loads the unpacked extension in Chromium via `e2e/fixtures.js`. The fixture sets `slowMo: headless ? 0 : 300` and passes `--disable-accelerated-2d-canvas` so Canvas2D stays on one backend across `getImageData()` calls. `playwright.config.js` configures 1 worker, `retries: process.env.CI ? 1 : 0`, traces on failure and an HTML report in CI. Specs cover startup, popup flows and editor tools, shortcuts and exports.
- **CI (`.github/workflows/ci.yml`):** Runs two parallel jobs on `ubuntu-latest` (Node 22) for `push` and `pull_request` on `main`, plus `workflow_dispatch`:
  - `Unit Tests` runs `npm test` without `npm ci` to verify the runtime and unit suite have no external dependencies.
  - `E2E Tests` runs `npm ci`, `npx playwright install --with-deps chromium` and `npm run test:e2e`, uploading `playwright-report/` and `test-results/` on failure with 7-day retention.
- **Local demo server (`npm run demo`):** `demo/serve.js` binds to `127.0.0.1:8080` (override via `PORT`, accessed at `http://localhost:8080`) using only Node built-ins (`node:fs`, `node:http`, `node:path`, `node:url`). It returns `404` for missing files and `501 Not Implemented` for non-`GET`/`HEAD` requests. Use `demo/test-page.html` (with `demo/mock-graphql-error.json` and `demo/mock-ok.json`) for live capture and redaction checks, `demo/store-mockup.html` for screenshot-editor testing and `demo/REGRESSION_CHECKLIST.md` before releases.
