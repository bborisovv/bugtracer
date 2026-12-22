import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { test as base, chromium, expect } from "@playwright/test";
import { redactBody, redactHeaders, redactText, redactUrl } from "../src/lib/redactor.js";
import { EditorPage } from "./pages/editor.page.js";
import { PopupPage } from "./pages/popup.page.js";

const EXTENSION_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MAX_EVENTS = 50;

export const SAMPLE_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & 1) ? ((crc >>> 1) ^ 0xedb88320) : (crc >>> 1);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

export function createTestPatternDataUrl(width = 640, height = 400) {
  const stride = 1 + width * 3;
  const raw = Buffer.alloc(stride * height);
  const midX = Math.floor(width / 2);
  const midY = Math.floor(height / 2);

  for (let y = 0; y < height; y++) {
    const row = y * stride;
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      let r, g, b;
      if (y < midY && x < midX) {
        [r, g, b] = (x % 32 === 0 || y % 32 === 0) ? [51, 65, 85] : [30, 41, 59];
      } else if (y < midY) {
        [r, g, b] = (x % 32 === 0 || y % 32 === 0) ? [203, 213, 225] : [226, 232, 240];
      } else if (x < midX) {
        [r, g, b] = (Math.floor(y / 24) % 2 === 0) ? [51, 65, 85] : [100, 116, 139];
      } else {
        // High-contrast 2px stripes give Pixelate measurable adjacent-pixel smoothing.
        [r, g, b] = (Math.floor(x / 2) % 2 === 0) ? [15, 23, 42] : [248, 250, 252];
      }
      const p = row + 1 + x * 3;
      raw[p] = r;
      raw[p + 1] = g;
      raw[p + 2] = b;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;

  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString("base64")}`;
}

export const TEST_PATTERN_PNG_DATA_URL = createTestPatternDataUrl(640, 400);

function redactError(payload) {
  return {
    kind: payload.kind || "error",
    message: redactText(payload.message || ""),
    source: redactUrl(payload.source || ""),
    line: payload.line || 0,
    col: payload.col || 0,
    timestamp: payload.timestamp || new Date().toISOString(),
  };
}

function redactRequest(payload) {
  return {
    method: (payload.method || "GET").toUpperCase(),
    url: redactUrl(payload.url || ""),
    status: Number(payload.status) || 0,
    statusText: redactText(payload.statusText || ""),
    ...(payload.isGraphqlError ? { isGraphqlError: true } : {}),
    durationMs: Number(payload.durationMs) || 0,
    requestHeaders: redactHeaders(payload.requestHeaders),
    requestBody: redactBody(payload.requestBody || ""),
    responsePreview: redactBody(payload.responsePreview || ""),
    timestamp: payload.timestamp || new Date().toISOString(),
  };
}

function attachErrorTracker(page, errors) {
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
  });
}

export const test = base.extend({
  context: async ({ headless }, use) => {
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "bugtracer-e2e-"));
    const context = await chromium.launchPersistentContext(userDataDir, {
      channel: "chromium",
      headless,
      slowMo: headless ? 0 : 300,
      args: [
        `--disable-extensions-except=${EXTENSION_PATH}`,
        `--load-extension=${EXTENSION_PATH}`,
        "--no-first-run",
        "--no-default-browser-check",
        // Keep Canvas2D on one backend so repeated getImageData() calls in canvasHash()
        // don't trigger a GPU→CPU switch mid-test in headed mode and change AA pixels on redraw.
        "--disable-accelerated-2d-canvas",
      ],
    });
    try {
      await use(context);
    } finally {
      await context.close();
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }
  },

  assertNoErrors: [async ({ context }, use, testInfo) => {
    const errors = [];
    const onPage = (page) => attachErrorTracker(page, errors);
    for (const page of context.pages()) onPage(page);
    context.on("page", onPage);
    try {
      await use();
    } finally {
      context.off("page", onPage);
      if (testInfo.status === testInfo.expectedStatus) {
        expect(errors, "unexpected page/console errors").toEqual([]);
      }
    }
  }, { auto: true }],

  serviceWorker: async ({ context }, use) => {
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent("serviceworker");
    await use(sw);
  },

  extensionId: async ({ serviceWorker }, use) => {
    await use(serviceWorker.url().split("/")[2]);
  },

  seedStorage: async ({ serviceWorker }, use) => {
    await use(async ({ local, session } = {}) => {
      await serviceWorker.evaluate(async ({ localData, sessionData }) => {
        if (localData) await chrome.storage.local.set(localData);
        if (sessionData) await chrome.storage.session.set(sessionData);
      }, { localData: local, sessionData: session });
    });
  },

  seedTabEvents: async ({ serviceWorker }, use) => {
    await use(async (tabId, { errors = [], requests = [] } = {}) => {
      const data = {
        errors: errors.map(redactError).slice(-MAX_EVENTS),
        requests: requests.map(redactRequest).slice(-MAX_EVENTS),
      };
      await serviceWorker.evaluate(async ({ key, value }) => {
        await chrome.storage.session.set({ [key]: value });
      }, { key: `tab:${tabId}`, value: data });
    });
  },

  openPopup: async ({ context, extensionId, seedStorage, seedTabEvents }, use) => {
    await use(async ({ activeTab, hasPermission = true, local, session, events, spyClipboard = false, mockCapture = false } = {}) => {
      await seedStorage({ local, session });
      if (activeTab && events) await seedTabEvents(activeTab.id, events);

      const page = await context.newPage();
      await page.addInitScript(({ tab, allowed, stubClipboard, stubCapture, pngUrl }) => {
        if (stubClipboard) {
          window.__copied = [];
          Object.defineProperty(navigator, "clipboard", {
            configurable: true,
            value: {
              writeText: async (text) => { window.__copied.push(text); },
            },
          });
        }
        if (tab) {
          chrome.tabs.query = async () => [tab];
          chrome.permissions.contains = async () => allowed;
        }
        if (stubCapture) {
          chrome.tabs.captureVisibleTab = async () => pngUrl;
        }
      }, {
        tab: activeTab ?? null,
        allowed: hasPermission,
        stubClipboard: spyClipboard,
        stubCapture: mockCapture,
        pngUrl: SAMPLE_PNG_DATA_URL,
      });

      await page.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
      return { page, popup: new PopupPage(page) };
    });
  },

  openEditor: async ({ context, extensionId, seedStorage }, use) => {
    await use(async ({ dataUrl = SAMPLE_PNG_DATA_URL, filename = "bugtracer-e2e.png", local } = {}) => {
      const key = `screenshot_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      await seedStorage({ local, session: { [key]: { dataUrl, filename } } });

      const page = await context.newPage();
      await page.goto(`chrome-extension://${extensionId}/src/editor/editor.html?id=${encodeURIComponent(key)}`);
      return { page, editor: new EditorPage(page), key, filename };
    });
  },
});

export { expect };
