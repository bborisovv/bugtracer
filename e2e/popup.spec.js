import { expect, test } from "./fixtures.js";
import { EditorPage } from "./pages/editor.page.js";

const APP_TAB = {
  id: 42,
  index: 0,
  windowId: 1,
  url: "https://app.example.com:8443/checkout",
};

const API_URL = "https://api.example.com";

test.describe("Popup", () => {
  test("Shows unsupported notice on internal pages and site status on web pages", async ({ openPopup }) => {
    const unsupported = await openPopup({
      activeTab: { id: 1, url: "chrome://extensions" },
      hasPermission: false,
    });
    await expect(unsupported.popup.unsupportedNotice).toBeVisible();
    await expect(unsupported.popup.copyReportBtn).toBeHidden();

    const disabled = await openPopup({ activeTab: APP_TAB, hasPermission: false });
    await expect(disabled.page.getByText("https://app.example.com:8443")).toBeVisible();
    await expect(disabled.page.getByText("Off", { exact: true })).toBeVisible();
    await expect(disabled.popup.enableBtn).toBeVisible();

    const enabled = await openPopup({ activeTab: APP_TAB, hasPermission: true });
    await expect(enabled.page.getByText("Active", { exact: true })).toBeVisible();
    await expect(enabled.popup.disableBtn).toBeVisible();
  });

  test("Switches between console and network tabs with empty states", async ({ openPopup }) => {
    const { popup } = await openPopup({ activeTab: APP_TAB });

    await expect(popup.consoleTab).toHaveAttribute("aria-selected", "true");
    await expect(popup.consoleTab).toContainText("0");
    await expect(popup.consolePanel).toContainText("None captured.");

    await popup.openNetwork();
    await expect(popup.networkTab).toHaveAttribute("aria-selected", "true");
    await expect(popup.networkTab).toContainText("0");
    await expect(popup.networkPanel).toContainText("None captured.");
  });

  test("Renders errors, deduplicates repeats and keeps distinct GraphQL errors", async ({ openPopup }) => {
    const stackErr = {
      kind: "unhandledrejection",
      message: "Sync failed\n  at retry (app.js:12:4)\n  at flush (app.js:48:9)\n  at main (app.js:90:1)",
      timestamp: "2026-12-22T10:00:01.000Z",
    };
    const resourceErr = {
      kind: "error",
      message: "Resource load error: <img> https://cdn.example.com/missing.png",
      timestamp: "2026-12-22T10:00:02.000Z",
    };
    const gqlAuth = {
      method: "POST",
      url: `${API_URL}/graphql`,
      status: 200,
      statusText: "GraphQL Error",
      isGraphqlError: true,
      durationMs: 25,
      requestBody: '{"query":"{ me }"}',
      responsePreview: '{"data":null,"errors":[{"message":"Forbidden"}]}',
      timestamp: "2026-12-22T10:00:03.000Z",
    };
    const gqlValidation = {
      ...gqlAuth,
      responsePreview: '{"data":null,"errors":[{"message":"Unknown field"}]}',
      timestamp: "2026-12-22T10:00:04.000Z",
    };
    const html502 = {
      method: "GET",
      url: `${API_URL}/health`,
      status: 502,
      statusText: "Bad Gateway",
      durationMs: 41,
      responsePreview: "<!DOCTYPE html><html><head><title>502 Bad Gateway</title></head></html>",
      timestamp: "2026-12-22T10:00:05.000Z",
    };
    const netErr = {
      method: "GET",
      url: "http://127.0.0.1:1/unreachable",
      status: 0,
      statusText: "Failed to fetch",
      durationMs: 3,
      timestamp: "2026-12-22T10:00:06.000Z",
    };

    const { page, popup } = await openPopup({
      activeTab: APP_TAB,
      spyClipboard: true,
      events: {
        errors: [stackErr, stackErr, resourceErr],
        requests: [gqlAuth, gqlAuth, gqlValidation, html502, netErr],
      },
    });
    await expect(popup.consoleTab).toContainText("3");
    await expect(popup.networkTab).toContainText("5");

    await popup.openNetwork();
    await expect(page.getByTitle("HTTP 200 GraphQL Error")).toHaveCount(3);
    await expect(page.getByText("502", { exact: true })).toBeVisible();
    await expect(page.getByText("ERR", { exact: true })).toBeVisible();

    await popup.copyReport();
    await expect(popup.copiedBtn).toBeVisible();
    const report = await popup.lastCopied();
    expect(report).toContain("### Console Errors (3 total, 2 unique)");
    expect(report).toContain("unhandledrejection (×2)");
    expect(report).toContain("### Failed Network Requests (5 total, 4 unique)");
    expect(report).toContain("**200 GraphQL Error** (25ms) (×2)");
    expect(report).toContain("Unknown field");
    expect(report).toContain("Response preview: [HTML response: 502 Bad Gateway]");
    expect(report).toContain("NETWORK ERROR");
  });

  test("Expands overflowing cards without Copy cURL toggling them", async ({ openPopup }) => {
    const longMessage = [
      "Error: Checkout boom",
      "  at submitOrder (checkout.js:14:7)",
      "  at onClick (checkout.js:52:3)",
      "  at dispatch (runtime.js:211:9)",
      "  at flush (runtime.js:402:5)",
    ].join("\n");
    const longUrl = `${API_URL}/v1/very/long/path/${"segment/".repeat(24)}item?page=2`;

    const { popup } = await openPopup({
      activeTab: APP_TAB,
      spyClipboard: true,
      events: {
        errors: [
          { kind: "error", message: longMessage, timestamp: "2026-12-22T10:01:01.000Z" },
          { kind: "console.error", message: "Short msg", timestamp: "2026-12-22T10:01:02.000Z" },
        ],
        requests: [
          { method: "GET", url: longUrl, status: 404, statusText: "Not Found", durationMs: 19, timestamp: "2026-12-22T10:01:03.000Z" },
        ],
      },
    });

    const expandableError = popup.expandableCards.filter({ hasText: "Checkout boom" });
    await expect(expandableError).toBeVisible();
    await expect(popup.cards.filter({ hasText: "Short msg" })).not.toHaveAttribute("title", "Click to expand / collapse");

    await expandableError.click();
    await expect(expandableError).toHaveClass(/expanded/);
    await expect(expandableError).toContainText("flush (runtime.js:402:5)");

    await expandableError.click();
    await expect(expandableError).not.toHaveClass(/expanded/);

    await popup.openNetwork();
    const netCard = popup.expandableCards.filter({ hasText: "very/long/path" });
    await expect(netCard).toBeVisible();

    await popup.copyCurl(netCard);
    await expect(netCard.getByRole("button", { name: "Copied" })).toBeVisible();
    await expect(netCard).not.toHaveClass(/expanded/);

    await netCard.click();
    await expect(netCard).toHaveClass(/expanded/);
    await expect(netCard).toContainText(longUrl);
  });

  test("Redacts secrets sent through service worker events", async ({ context, extensionId, serviceWorker, openPopup }) => {
    const fakeBearer = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9" + ".eyJzdWIiOiJ1c2VyXzEifQ" + ".demo_sig_123456";
    const fakeApiKey = "ghp" + "_" + "x".repeat(28);
    const fakeQuerySecret = "query-secret-val-99";
    const fakePassword = "hunter2-e2e-password";

    const senderPage = await context.newPage();
    await senderPage.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);

    const senderTabId = await senderPage.evaluate(async ({ bearer, apiKey, querySecret, password }) => {
      const tab = await chrome.tabs.getCurrent();
      await chrome.runtime.sendMessage({
        type: "BUGTRACER_EVENT",
        kind: "error",
        payload: {
          kind: "console.error",
          message: `Auth failed Bearer ${bearer} api_key=${apiKey}`,
          timestamp: "2026-12-22T10:02:01.000Z",
        },
      });
      await chrome.runtime.sendMessage({
        type: "BUGTRACER_EVENT",
        kind: "request",
        payload: {
          method: "POST",
          url: `https://api.example.com/login?token=${querySecret}&page=1`,
          status: 401,
          statusText: "Unauthorized",
          durationMs: 32,
          requestHeaders: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${bearer}`,
            "X-API-Key": apiKey,
          },
          requestBody: JSON.stringify({ user: "qa@example.com", password }),
          responsePreview: JSON.stringify({ error: "Bad credentials", token: querySecret }),
          timestamp: "2026-12-22T10:02:02.000Z",
        },
      });
      return tab.id;
    }, { bearer: fakeBearer, apiKey: fakeApiKey, querySecret: fakeQuerySecret, password: fakePassword });

    const { popup } = await openPopup({
      activeTab: { id: senderTabId, index: 0, windowId: 1, url: "https://app.example.com/login" },
      spyClipboard: true,
    });

    await expect(popup.cards.first()).toContainText("Bearer [REDACTED]");
    await expect(popup.cards.first()).toContainText("api_key=[REDACTED]");
    await expect(popup.cards.first()).not.toContainText(fakeBearer);
    await expect(popup.cards.first()).not.toContainText(fakeApiKey);

    await popup.openNetwork();
    await expect(popup.cards.first()).toContainText("token=[REDACTED]");
    await expect(popup.cards.first()).not.toContainText(fakeQuerySecret);

    await popup.copyReport();
    await expect(popup.copiedBtn).toBeVisible();
    const report = await popup.lastCopied();

    await popup.copyCurl();
    await expect(popup.cards.first().getByRole("button", { name: "Copied" })).toBeVisible();
    const curl = await popup.lastCopied();

    for (const output of [report, curl]) {
      expect(output).toContain("[REDACTED]");
      for (const secret of [fakeBearer, fakeApiKey, fakeQuerySecret, fakePassword]) {
        expect(output).not.toContain(secret);
      }
    }

    const stored = await serviceWorker.evaluate(async (id) => {
      const res = await chrome.storage.session.get(`tab:${id}`);
      return JSON.stringify(res);
    }, senderTabId);
    for (const secret of [fakeBearer, fakeApiKey, fakeQuerySecret, fakePassword]) {
      expect(stored).not.toContain(secret);
    }
  });

  test("Persists report format and switches copied output", async ({ openPopup }) => {
    const { page, popup } = await openPopup({
      activeTab: APP_TAB,
      spyClipboard: true,
      events: {
        errors: [{ kind: "console.error", message: "Boom", timestamp: "2026-12-22T10:03:00.000Z" }],
      },
    });

    await popup.copyReport();
    await expect(popup.copiedBtn).toBeVisible();
    const md = await popup.lastCopied();
    expect(md).toContain("## Bug Report");
    expect(md).toContain("### Environment");
    expect(md).toContain("```text");

    await popup.selectFormat("Jira Wiki");
    await expect.poll(async () => page.evaluate(async () => (await chrome.storage.local.get("reportFormat")).reportFormat)).toBe("jira");

    await page.reload();
    await expect(popup.jiraBtn).toHaveClass(/active/);

    await popup.copyReport();
    await expect(popup.copiedBtn).toBeVisible();
    const jira = await popup.lastCopied();
    expect(jira).toContain("h2. Bug Report");
    expect(jira).toContain("* *URL*:");
    expect(jira).toContain("{code}");
  });

  test("Copies a redacted, shell-quoted curl command", async ({ openPopup }) => {
    const bearer = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9" + ".eyJzdWIiOiIyIn0" + ".curl_sig_987654";
    const { popup } = await openPopup({
      activeTab: APP_TAB,
      spyClipboard: true,
      events: {
        requests: [{
          method: "POST",
          url: `${API_URL}/items?name=it's&token=rawtok`,
          status: 500,
          statusText: "Internal Server Error",
          durationMs: 14,
          requestHeaders: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${bearer}`,
          },
          requestBody: JSON.stringify({ note: "can't save", password: "pw" }),
          timestamp: "2026-12-22T10:04:00.000Z",
        }],
      },
    });

    await popup.openNetwork();
    await popup.copyCurl();
    await expect(popup.cards.getByRole("button", { name: "Copied" })).toBeVisible();

    const curl = await popup.lastCopied();
    expect(curl).toContain("curl -X 'POST'");
    expect(curl).toContain("-H 'Authorization: Bearer [REDACTED]'");
    expect(curl).toContain("it'\\''s");
    expect(curl).toContain("can'\\''t save");
    expect(curl).toContain("token=[REDACTED]");
    expect(curl).not.toContain(bearer);
    expect(curl).not.toContain("rawtok");
  });

  test("Toggles light theme and persists it across reload", async ({ openPopup }) => {
    const { page, popup } = await openPopup({ activeTab: APP_TAB });

    await expect(popup.root).toHaveAttribute("data-theme", "dark");
    await expect(popup.themeToggle).toHaveAttribute("aria-checked", "false");

    await popup.toggleTheme();
    await expect(popup.root).toHaveAttribute("data-theme", "light");
    await expect(popup.themeToggle).toHaveAttribute("aria-checked", "true");
    await expect.poll(async () => page.evaluate(async () => (await chrome.storage.local.get("theme")).theme)).toBe("light");

    await page.reload();
    await expect(popup.root).toHaveAttribute("data-theme", "light");
    await expect(popup.themeToggle).toHaveAttribute("aria-checked", "true");
  });

  test("Clears both tabs and removes tab session storage", async ({ serviceWorker, openPopup }) => {
    const { popup } = await openPopup({
      activeTab: APP_TAB,
      events: {
        errors: [{ kind: "console.error", message: "Error to clear", timestamp: "2026-12-22T10:05:00.000Z" }],
        requests: [{ method: "GET", url: `${API_URL}/clear-me`, status: 500, durationMs: 5, timestamp: "2026-12-22T10:05:01.000Z" }],
      },
    });
    await expect(popup.consoleTab).toContainText("1");
    await expect(popup.networkTab).toContainText("1");

    await popup.clear();
    await expect(popup.consoleTab).toContainText("0");
    await expect(popup.networkTab).toContainText("0");
    await expect(popup.consolePanel).toContainText("None captured.");

    await popup.openNetwork();
    await expect(popup.networkPanel).toContainText("None captured.");

    const stored = await serviceWorker.evaluate(async (id) => {
      const res = await chrome.storage.session.get(`tab:${id}`);
      return res[`tab:${id}`] ?? null;
    }, APP_TAB.id);
    expect(stored).toBeNull();
  });

  test("Opens the editor from the screenshot button", async ({ context, serviceWorker, openPopup }) => {
    const realTab = await serviceWorker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({});
      return { id: tab.id, index: tab.index, windowId: tab.windowId };
    });
    const { popup } = await openPopup({
      activeTab: { ...realTab, url: APP_TAB.url },
      mockCapture: true,
    });
    await expect(popup.screenshotBtn).toBeEnabled();

    const editorPagePromise = context.waitForEvent("page");
    await popup.triggerScreenshot();
    const editorPage = await editorPagePromise;
    const editor = new EditorPage(editorPage);

    await expect(editorPage).toHaveURL(/\/src\/editor\/editor\.html\?id=screenshot_/);
    await editor.waitForReady();
    await expect(editor.saveBtn).toBeEnabled();
  });
});
