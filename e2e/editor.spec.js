import fs from "node:fs";
import { TEST_PATTERN_PNG_DATA_URL, expect, test } from "./fixtures.js";
import {
  PNG_SIGNATURE,
  avgHorizontalDelta,
  countColorMatches,
  diffPixelCount,
} from "./helpers/canvas.js";

const CANVAS_W = 640;
const CANVAS_H = 400;

test.describe("Editor", () => {
  test("Loads screenshot and clears one-time session key", async ({ serviceWorker, openEditor }) => {
    const { page, editor, key } = await openEditor({
      dataUrl: TEST_PATTERN_PNG_DATA_URL,
      filename: "bugtracer-20261222-114500.png",
    });
    await editor.waitForReady(CANVAS_W, CANVAS_H);

    const stored = await serviceWorker.evaluate(async (id) => (await chrome.storage.session.get(id))[id] ?? null, key);
    expect(stored).toBeNull();

    await page.reload();
    await expect(editor.emptyHeading).toBeVisible();
    await expect(editor.stage).toBeHidden();
    for (const btn of [editor.undoBtn, editor.redoBtn, editor.clearBtn, editor.copyBtn, editor.saveBtn]) {
      await expect(btn).toBeDisabled();
    }
  });

  test("Syncs dark and light theme from storage", async ({ openEditor }) => {
    const dark = await openEditor({ dataUrl: TEST_PATTERN_PNG_DATA_URL });
    await dark.editor.waitForReady(CANVAS_W, CANVAS_H);
    await expect(dark.editor.root).toHaveAttribute("data-theme", "dark");

    const light = await openEditor({ dataUrl: TEST_PATTERN_PNG_DATA_URL, local: { theme: "light" } });
    await light.editor.waitForReady(CANVAS_W, CANVAS_H);
    await expect(light.editor.root).toHaveAttribute("data-theme", "light");
  });

  test("Draws arrow, rectangle and pixelate annotations", async ({ openEditor }) => {
    const { editor } = await openEditor({ dataUrl: TEST_PATTERN_PNG_DATA_URL });
    await editor.waitForReady(CANVAS_W, CANVAS_H);

    const cornerBase = await editor.readRegion(280, 10, 20, 20);
    const arrowBase = await editor.readRegion(30, 30, 200, 140);
    const rectBase = await editor.readRegion(350, 30, 180, 130);
    const rectCenterBase = await editor.readRegion(415, 75, 40, 40);
    const stripeBase = await editor.readRegion(360, 230, 180, 110);

    await editor.selectColor("Teal");
    await editor.drag(50, 140, 210, 50);
    const arrowAfter = await editor.readRegion(30, 30, 200, 140);
    expect(countColorMatches(arrowBase, [20, 184, 166])).toBe(0);
    expect(countColorMatches(arrowAfter, [20, 184, 166])).toBeGreaterThan(80);

    await editor.selectTool("rect");
    await editor.selectColor("Amber");
    await editor.drag(370, 45, 510, 140);
    const rectAfter = await editor.readRegion(350, 30, 180, 130);
    expect(countColorMatches(rectBase, [245, 158, 11])).toBe(0);
    expect(countColorMatches(rectAfter, [245, 158, 11])).toBeGreaterThan(200);
    expect(diffPixelCount(rectCenterBase, await editor.readRegion(415, 75, 40, 40))).toBe(0);

    await editor.selectTool("pixelate");
    await editor.drag(360, 230, 540, 340);
    const stripeAfter = await editor.readRegion(360, 230, 180, 110);
    expect(diffPixelCount(stripeBase, stripeAfter)).toBeGreaterThan(5000);
    expect(avgHorizontalDelta(stripeAfter, 180, 110)).toBeLessThan(avgHorizontalDelta(stripeBase, 180, 110) * 0.35);
    expect(diffPixelCount(cornerBase, await editor.readRegion(280, 10, 20, 20))).toBe(0);
  });

  test("Blurs earlier annotations when pixelating over them", async ({ openEditor }) => {
    const { editor } = await openEditor({ dataUrl: TEST_PATTERN_PNG_DATA_URL });
    await editor.waitForReady(CANVAS_W, CANVAS_H);

    const cornerBase = await editor.readRegion(280, 10, 20, 20);
    const redZoneBase = await editor.readRegion(30, 220, 220, 140);
    const redStripBase = await editor.readRegion(40, 230, 190, 24);

    await editor.selectTool("rect");
    await editor.selectColor("Red");
    await editor.drag(50, 240, 220, 340);
    const redBeforePixelate = await editor.readRegion(40, 230, 190, 24);
    const redBeforeCount = countColorMatches(redBeforePixelate, [239, 68, 68]);
    expect(redBeforeCount).toBeGreaterThan(100);

    await editor.selectTool("pixelate");
    await editor.drag(40, 230, 230, 254);
    const redAfterPixelate = await editor.readRegion(40, 230, 190, 24);
    expect(diffPixelCount(redBeforePixelate, redAfterPixelate)).toBeGreaterThan(100);
    expect(countColorMatches(redAfterPixelate, [239, 68, 68])).toBeLessThan(redBeforeCount);
    expect(diffPixelCount(redZoneBase, await editor.readRegion(30, 220, 220, 140))).toBeGreaterThan(200);
    expect(diffPixelCount(redStripBase, redAfterPixelate)).toBeGreaterThan(100);
    expect(diffPixelCount(cornerBase, await editor.readRegion(280, 10, 20, 20))).toBe(0);
  });

  test("Commits multi-line text and keeps focus on toolbar clicks", async ({ openEditor }) => {
    const { page, editor } = await openEditor({ dataUrl: TEST_PATTERN_PNG_DATA_URL });
    await editor.waitForReady(CANVAS_W, CANVAS_H);

    await expect(editor.textBgBtn).toBeHidden();
    await editor.selectTool("text");
    await expect(editor.textBgBtn).toBeVisible();
    await expect(editor.textBgBtn).toContainText("Fill: Dark");

    const baseHash = await editor.canvasHash();
    await editor.clickCanvas(80, 70);
    await expect(editor.textInput).toBeFocused();
    await expect(editor.textHint).toBeVisible();

    await page.keyboard.type("Line 1");
    await expect(editor.textHint).toBeHidden();
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.type("Line 2");
    await expect(editor.textInput).toHaveValue("Line 1\nLine 2");

    await editor.cycleTextBg();
    await expect(editor.textInput).toBeFocused();
    await expect(editor.textBgBtn).toContainText("Fill: Light");
    await expect(editor.textBox).toHaveAttribute("data-bg", "light");

    await editor.cycleTextBg();
    await expect(editor.textInput).toBeFocused();
    await expect(editor.textBgBtn).toContainText("No fill");
    await expect(editor.textBox).toHaveAttribute("data-bg", "none");

    await editor.larger();
    await expect(editor.textInput).toBeFocused();
    await expect(editor.sizeLabel).toHaveText("L");

    await editor.selectColor("Amber");
    await expect(editor.textInput).toBeFocused();
    await expect(editor.textInput).toHaveCSS("color", "rgb(245, 158, 11)");

    for (let i = 0; i < 3; i++) await editor.smaller();
    await expect(editor.sizeLabel).toHaveText("XS");
    await expect(editor.smallerBtn).toHaveAttribute("aria-disabled", "true");
    await editor.smaller({ force: true });
    await expect(editor.textInput).toBeFocused();

    await editor.larger();
    await editor.larger();
    await page.keyboard.press("Enter");
    await expect(editor.textBox).toBeHidden();

    const afterTextHash = await editor.canvasHash();
    expect(afterTextHash).not.toBe(baseHash);
    expect(countColorMatches(await editor.readRegion(60, 50, 180, 110), [245, 158, 11])).toBeGreaterThan(20);

    await editor.clickCanvas(360, 60);
    await expect(editor.textInput).toBeFocused();
    await page.keyboard.type("Discard me");
    await page.keyboard.press("Escape");
    await expect(editor.textBox).toBeHidden();
    expect(await editor.canvasHash()).toBe(afterTextHash);
  });

  test("Steps annotation size and resets on tool switch", async ({ openEditor }) => {
    const { editor } = await openEditor({ dataUrl: TEST_PATTERN_PNG_DATA_URL });
    await editor.waitForReady(CANVAS_W, CANVAS_H);

    await expect(editor.sizeLabel).toHaveText("M");
    await editor.selectTool("rect");
    const baseRegion = await editor.readRegion(40, 40, 200, 130);

    await editor.smaller();
    await editor.smaller();
    await expect(editor.sizeLabel).toHaveText("XS");
    await expect(editor.smallerBtn).toHaveAttribute("aria-disabled", "true");

    await editor.drag(60, 60, 210, 150);
    const xsChanged = diffPixelCount(baseRegion, await editor.readRegion(40, 40, 200, 130));
    expect(xsChanged).toBeGreaterThan(100);

    await editor.undo();
    await editor.selectTool("rect");
    await expect(editor.sizeLabel).toHaveText("XS");

    await editor.selectTool("arrow");
    await expect(editor.sizeLabel).toHaveText("M");
    await editor.selectTool("rect");
    await expect(editor.sizeLabel).toHaveText("M");

    await editor.larger();
    await editor.larger();
    await expect(editor.sizeLabel).toHaveText("XL");
    await expect(editor.largerBtn).toHaveAttribute("aria-disabled", "true");

    await editor.drag(60, 60, 210, 150);
    const xlChanged = diffPixelCount(baseRegion, await editor.readRegion(40, 40, 200, 130));
    expect(xlChanged).toBeGreaterThan(xsChanged * 2);
  });

  test("Supports undo, redo, branch reset and undoable clear", async ({ openEditor }) => {
    const { editor } = await openEditor({ dataUrl: TEST_PATTERN_PNG_DATA_URL });
    await editor.waitForReady(CANVAS_W, CANVAS_H);

    await expect(editor.undoBtn).toBeDisabled();
    await expect(editor.redoBtn).toBeDisabled();
    await expect(editor.clearBtn).toBeDisabled();
    const h0 = await editor.canvasHash();

    await editor.selectTool("rect");
    await editor.drag(40, 40, 150, 120);
    const h1 = await editor.canvasHash();
    expect(h1).not.toBe(h0);
    await expect(editor.undoBtn).toBeEnabled();
    await expect(editor.redoBtn).toBeDisabled();
    await expect(editor.clearBtn).toBeEnabled();

    await editor.selectTool("arrow");
    await editor.drag(360, 150, 520, 60);
    const h2 = await editor.canvasHash();
    expect(h2).not.toBe(h1);

    await editor.undo();
    expect(await editor.canvasHash()).toBe(h1);
    await expect(editor.redoBtn).toBeEnabled();

    await editor.redo();
    expect(await editor.canvasHash()).toBe(h2);
    await expect(editor.redoBtn).toBeDisabled();

    await editor.undo();
    expect(await editor.canvasHash()).toBe(h1);
    await editor.selectTool("rect");
    await editor.drag(380, 60, 500, 140);
    const h3 = await editor.canvasHash();
    expect(h3).not.toBe(h2);
    await expect(editor.redoBtn).toBeDisabled();

    await editor.clear();
    expect(await editor.canvasHash()).toBe(h0);
    await expect(editor.clearBtn).toBeDisabled();
    await expect(editor.undoBtn).toBeEnabled();

    await editor.undo();
    expect(await editor.canvasHash()).toBe(h3);
  });

  test("Handles layout-independent shortcuts outside text editing", async ({ openEditor }) => {
    const { page, editor } = await openEditor({ dataUrl: TEST_PATTERN_PNG_DATA_URL });
    await editor.waitForReady(CANVAS_W, CANVAS_H);

    await editor.dispatchCode("KeyR", "к");
    await expect(editor.toolButton("rect")).toHaveClass(/active/);

    await editor.dispatchCode("KeyP", "з");
    await expect(editor.toolButton("pixelate")).toHaveClass(/active/);

    await editor.dispatchCode("KeyT", "е");
    await expect(editor.toolButton("text")).toHaveClass(/active/);
    await expect(editor.textBgBtn).toBeVisible();

    await editor.dispatchCode("KeyA", "ь");
    await expect(editor.toolButton("arrow")).toHaveClass(/active/);

    await editor.dispatchCode("BracketRight", "щ");
    await expect(editor.sizeLabel).toHaveText("L");
    await editor.dispatchCode("BracketLeft", "ш");
    await expect(editor.sizeLabel).toHaveText("M");

    const h0 = await editor.canvasHash();
    await editor.drag(50, 150, 200, 50);
    const h1 = await editor.canvasHash();
    expect(h1).not.toBe(h0);

    await editor.dispatchCode("KeyZ", "я", { ctrlKey: true });
    expect(await editor.canvasHash()).toBe(h0);

    await editor.dispatchCode("KeyZ", "Я", { ctrlKey: true, shiftKey: true });
    expect(await editor.canvasHash()).toBe(h1);

    await editor.dispatchCode("KeyZ", "я", { ctrlKey: true });
    expect(await editor.canvasHash()).toBe(h0);

    await editor.dispatchCode("KeyY", "н", { ctrlKey: true });
    expect(await editor.canvasHash()).toBe(h1);

    await editor.dispatchCode("KeyT", "е");
    await editor.clickCanvas(380, 60);
    await expect(editor.textInput).toBeFocused();
    await page.keyboard.type("arpt[]");
    await expect(editor.textInput).toHaveValue("arpt[]");
    await expect(editor.toolButton("text")).toHaveClass(/active/);
    await expect(editor.sizeLabel).toHaveText("M");

    await page.keyboard.press("Control+z");
    expect(await editor.canvasHash()).toBe(h1);
    await page.keyboard.press("Escape");
  });

  test("Downloads valid PNG with original filename", async ({ openEditor }) => {
    const filename = "bugtracer-test-download.png";
    const { page, editor } = await openEditor({ dataUrl: TEST_PATTERN_PNG_DATA_URL, filename });
    await editor.waitForReady(CANVAS_W, CANVAS_H);

    await editor.selectTool("rect");
    await editor.drag(50, 50, 180, 130);

    const downloadPromise = page.waitForEvent("download");
    await editor.savePng();
    const download = await downloadPromise;

    expect(download.suggestedFilename()).toBe(filename);
    const bytes = fs.readFileSync(await download.path());
    expect(bytes.length).toBeGreaterThan(500);
    expect(bytes.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);
    await expect(page.getByRole("button", { name: "Saved" })).toBeVisible();
  });

  test("Copies PNG image to clipboard", async ({ context, openEditor }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const { page, editor } = await openEditor({ dataUrl: TEST_PATTERN_PNG_DATA_URL });
    await editor.waitForReady(CANVAS_W, CANVAS_H);
    await page.bringToFront();

    await editor.selectTool("arrow");
    await editor.drag(60, 140, 220, 60);

    await editor.copyPng();
    await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
    await expect(editor.toast).toBeHidden();

    const clip = await page.evaluate(async () => {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        if (item.types.includes("image/png")) {
          const blob = await item.getType("image/png");
          const head = [...new Uint8Array(await blob.slice(0, 8).arrayBuffer())];
          return { size: blob.size, head };
        }
      }
      return null;
    });
    expect(clip).not.toBeNull();
    expect(clip.size).toBeGreaterThan(500);
    expect(clip.head).toEqual([...PNG_SIGNATURE]);
  });
});
