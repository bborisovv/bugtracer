# BugTracer Pre-Release Regression Checklist

Run against `http://localhost:8080/demo/test-page.html` served with `python3 -m http.server 8080` after loading or reloading the unpacked extension at `chrome://extensions`.

- [ ] **1. Single-click permission activation (`Allow`):** Disable the site if active, click **Enable on this site**, then click Chrome's **Allow**. Expect the popup to close, status to switch to `ACTIVE` without a second click or reload, and new errors to capture right away.
- [ ] **2. Page reload (`F5`) persistence:** Press `F5` on `test-page.html`. Expect stale logs and the badge to clear, status to stay `ACTIVE`, and new errors to capture automatically.
- [ ] **3. Healthy 200 OK control:** Click **Control: Healthy 200 OK + console.log**. Expect the badge to stay empty and both Console and Network counts to stay `0`.
- [ ] **4. All failure scenarios (`Run All Capture Scenarios`):** Expect every category to appear: `console.error`, uncaught JS error, `unhandledrejection`, `<img>` resource load error, `fetch`/`XHR` 4xx/5xx/network errors (`ERR`), and `fetch`/`XHR` GraphQL `200 OK` errors with amber `200 GQL` badges.
- [ ] **5. GraphQL fetch stream intact:** Check the page log after the GraphQL `fetch` test. Expect `page JSON read OK` with no `body stream already read` error.
- [ ] **6. Secret redaction check:** Click **Copy Report** and **Copy cURL**. Expect no raw `Bearer`, JWT (`eyJ...`), `token=`, `api_key=`, `access_token=`, or `password` values in Console entries, Network URLs/headers/bodies, GraphQL error JSON, or cURL output.
- [ ] **7. Deduplication and format persistence:** Click **Trigger Duplicate Burst (3×)**. Expect `(×3)` grouping in both Markdown and Jira Wiki (with `*` bullets under `h3. Environment`), and confirm the chosen format stays selected after reopening the popup.
- [ ] **8. Card expand behavior and chevrons:** Expect chevrons only on overflowing cards across both tabs, muted inactive tab text with a compact count pill, multiple cards staying expanded together, text selection not collapsing a card, and **Copy cURL** not toggling expansion.
- [ ] **9. Screenshot and Clear:** Click **Screenshot** and confirm a valid `.png` of the active tab downloads. Click **Clear** and confirm logs, badge count, and expanded card state reset.
- [ ] **10. Theme toggle, internal page, and real site:** Toggle the Dark/Light switch (confirm contrast and persistence after reopen), open the popup on `chrome://extensions` (confirm the unsupported-page message shows), and briefly enable then disable on one real external site.
