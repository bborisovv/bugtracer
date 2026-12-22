import { expect, test } from "./fixtures.js";

test.describe("Smoke", () => {
  test("Starts service worker and renders popup", async ({ serviceWorker, extensionId, openPopup }) => {
    expect(serviceWorker.url()).toContain(`chrome-extension://${extensionId}/src/background/service-worker.js`);

    const { popup } = await openPopup();
    await expect(popup.title).toHaveText("BugTracer");
    await expect(popup.statusPill).toBeVisible();
  });

  test("Loads seeded screenshot and clears its session key", async ({ serviceWorker, openEditor }) => {
    const { editor, key } = await openEditor();

    await editor.waitForReady(1, 1);
    await expect(editor.emptyState).toBeHidden();
    await expect(editor.saveBtn).toBeEnabled();
    await expect(editor.copyBtn).toBeEnabled();

    const remaining = await serviceWorker.evaluate(async (id) => {
      const stored = await chrome.storage.session.get(id);
      return stored[id] ?? null;
    }, key);
    expect(remaining).toBeNull();
  });
});
