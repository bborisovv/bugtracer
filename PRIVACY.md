# Privacy Policy - BugTracer

**Effective date:** December 23, 2026

## Summary

BugTracer is a local-only Chrome extension for capturing bug report context (console errors, failed network requests and annotated screenshots). All capture, redaction, formatting and image editing run locally inside your browser. BugTracer has zero runtime dependencies, makes no external network requests, loads no remote scripts or fonts and collects no analytics or telemetry.

## Data Handled and Purpose

BugTracer only processes data from pages you explicitly enable or actions you trigger:

- **Console and runtime errors (on enabled sites only):** `console.error` arguments, uncaught JavaScript errors, resource load failures and unhandled promise rejections, plus source URL, line/column numbers and timestamps.
- **Failed network requests (on enabled sites only):** `fetch` and `XMLHttpRequest` calls that fail with a network error (status `0`), return HTTP status `>= 400`, or return a `2xx` JSON GraphQL error response (up to 512 KB inspected). Recorded fields are method, URL, status, status text, duration, request headers, request body (truncated to 2048 chars), response preview (truncated to 1024 chars) and timestamp.
- **Active tab metadata (when copying a report):** Current tab URL, browser user agent, viewport dimensions and current timestamp.
- **Screenshots and annotations (when clicking Screenshot):** A PNG capture of the visible tab opened in BugTracer's local canvas editor (`src/editor/editor.html`) along with any arrows, rectangles, pixelated regions, or text notes you draw.

Before captured errors or network requests are stored, `src/background/service-worker.js` redacts them using `src/lib/redactor.js` (masking common sensitive headers, query parameters, JSON keys, URL Basic Auth credentials, PEM private key blocks and known token prefixes). Formatting a cURL command re-applies URL, header and body redaction. Automated redaction cannot recognize arbitrary custom secrets or text inside images, so review exported reports before sharing and use the local **Pixelate** tool to obscure visual sensitive data in screenshots.

## Permissions Breakdown

BugTracer declares only the minimum Manifest V3 permissions required for its features:

- **`activeTab`:** Reads the active tab's URL and ID when you open the popup, captures the visible tab PNG when you click **Screenshot** and queries viewport dimensions when you click **Copy Report**.
- **`scripting`:** Registers and removes dynamic per-site capture scripts (`src/content/page-hook.js` and `src/content/content.js`), injects them into matching open tabs when you enable a site and reads `window.innerWidth`/`window.innerHeight` when copying a report.
- **`storage`:** Stores user preferences and enabled site patterns in `chrome.storage.local` and stores redacted per-tab capture buffers plus one-time screenshot handoff payloads in `chrome.storage.session`.
- **`optional_host_permissions` (`http://*/*`, `https://*/*`):** Grants zero host access by default. Access is requested only for the specific HTTP/HTTPS hostname you click **Enable on this site** on (Chrome match patterns omit ports, so enabling `http://localhost:3000` requests `http://localhost/*`).

BugTracer does not request `<all_urls>` in `host_permissions`, `tabs`, `downloads`, `clipboardWrite`, or `web_accessible_resources`.

## Storage, Retention and User Control

- **`chrome.storage.local` (persistent until you change it or uninstall):** Stores only three keys:
  - `enabledOrigins` — host patterns where you enabled capture.
  - `reportFormat` — selected report format (`markdown` or `jira`).
  - `theme` — selected UI theme (`dark` or `light`).
- **`chrome.storage.session` (in-memory, cleared when the browser closes):**
  - `tab:<tabId>` — redacted errors and requests, capped at the last 50 errors and 50 requests per tab. Cleared automatically on top-level page reload/navigation, when the tab closes, or immediately when you click **Clear**.
  - `screenshot_<timestamp>_<rand>` — temporary `{ dataUrl, filename }` handoff passed to the local editor tab. Removed immediately when the editor loads the image (or removed immediately if handoff fails and falls back to direct PNG download).
- **Exports:** BugTracer writes to your clipboard or triggers a local PNG download only when you explicitly click **Copy Report**, **Copy cURL**, **Copy PNG**, **Save PNG**, or use the matching editor shortcut (`Ctrl+C` / `Ctrl+S`).
- **Revoking access:** Click **Disable on this site** in the popup (or revoke site access in Chrome's extension settings) to remove the hostname from `enabledOrigins`, unregister its scripts and drop the host permission.

## Third-Party Sharing

BugTracer does not sell, rent, share, or transmit any user data, logs, URLs, or screenshots to the developer or any third party. It contains no external backend, advertising SDK, analytics, or crash-reporting service.

## Contact and Policy Updates

Questions, security reports, or privacy concerns can be submitted through the repository's GitHub Issues page: https://github.com/bborisovv/bugtracer/issues

Changes to this policy will be committed to this file in the repository (https://github.com/bborisovv/bugtracer) with an updated effective date.
