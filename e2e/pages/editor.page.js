import { expect } from "@playwright/test";

const TOOL_NAMES = {
  arrow: "Arrow A",
  rect: "Rect R",
  pixelate: "Pixelate P",
  text: "Text T",
};

export class EditorPage {
  constructor(page) {
    this.page = page;
    this.root = page.locator("html");
    this.stage = page.locator("#canvas-stage");
    this.canvas = page.locator("#canvas");
    this.emptyState = page.locator("#empty-state");
    this.emptyHeading = page.getByRole("heading", { name: "No screenshot loaded" });
    this.sizeLabel = page.locator("#size-label");
    this.smallerBtn = page.getByRole("button", { name: "Smaller" });
    this.largerBtn = page.getByRole("button", { name: "Larger" });
    this.textBgBtn = page.getByRole("button", { name: /Text background:/ });
    this.textBox = page.locator("#text-box");
    this.textInput = page.getByRole("textbox", { name: "Text annotation" });
    this.textHint = page.locator("#text-hint");
    this.undoBtn = page.getByRole("button", { name: "Undo" });
    this.redoBtn = page.getByRole("button", { name: "Redo" });
    this.clearBtn = page.getByRole("button", { name: "Clear" });
    this.copyBtn = page.getByRole("button", { name: "Copy PNG" });
    this.saveBtn = page.getByRole("button", { name: "Save PNG" });
    this.toast = page.locator("#toast");
  }

  toolButton(name) {
    return this.page.getByRole("button", { name: TOOL_NAMES[name], exact: true });
  }

  colorButton(name) {
    return this.page.getByRole("button", { name, exact: true });
  }

  async waitForReady(width, height) {
    await expect(this.stage).toBeVisible();
    if (width != null) await expect(this.canvas).toHaveJSProperty("width", width);
    if (height != null) await expect(this.canvas).toHaveJSProperty("height", height);
  }

  async selectTool(name) {
    await this.toolButton(name).click();
  }

  async selectColor(name) {
    await this.colorButton(name).click();
  }

  async smaller(options) {
    await this.smallerBtn.click(options);
  }

  async larger(options) {
    await this.largerBtn.click(options);
  }

  async cycleTextBg() {
    await this.textBgBtn.click();
  }

  async undo() {
    await this.undoBtn.click();
  }

  async redo() {
    await this.redoBtn.click();
  }

  async clear() {
    await this.clearBtn.click();
  }

  async copyPng() {
    await this.copyBtn.click();
  }

  async savePng() {
    await this.saveBtn.click();
  }

  async canvasPoint(cx, cy) {
    const [box, dims] = await Promise.all([
      this.canvas.boundingBox(),
      this.canvas.evaluate((c) => ({ width: c.width, height: c.height })),
    ]);
    return {
      x: box.x + (cx * box.width) / dims.width,
      y: box.y + (cy * box.height) / dims.height,
    };
  }

  async drag(x1, y1, x2, y2, steps = 6) {
    const start = await this.canvasPoint(x1, y1);
    const end = await this.canvasPoint(x2, y2);
    await this.page.mouse.move(start.x, start.y);
    await this.page.mouse.down();
    await this.page.mouse.move(end.x, end.y, { steps });
    await this.page.mouse.up();
  }

  async clickCanvas(cx, cy) {
    const pt = await this.canvasPoint(cx, cy);
    await this.page.mouse.click(pt.x, pt.y);
  }

  async canvasHash() {
    return this.canvas.evaluate(async (c) => {
      const data = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      const digest = await crypto.subtle.digest("SHA-256", data);
      return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
    });
  }

  async readRegion(x, y, w, h) {
    return this.canvas.evaluate(
      (c, rect) => [...c.getContext("2d").getImageData(rect.x, rect.y, rect.w, rect.h).data],
      { x, y, w, h },
    );
  }

  async dispatchCode(code, key, { ctrlKey = false, shiftKey = false } = {}) {
    await this.page.evaluate(
      ({ c, k, ctrl, shift }) => {
        window.dispatchEvent(
          new KeyboardEvent("keydown", { code: c, key: k, ctrlKey: ctrl, shiftKey: shift, bubbles: true, cancelable: true }),
        );
      },
      { c: code, k: key, ctrl: ctrlKey, shift: shiftKey },
    );
  }
}
