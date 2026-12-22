import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_SCALE_IDX,
  SCALES,
  SCALE_LABELS,
  blockSize,
  clearHistory,
  createHistory,
  fitTextBox,
  fontSizeFor,
  getArrowHead,
  isBigEnough,
  isLongEnough,
  nextTextBg,
  pushItem,
  rectFromPoints,
  redo,
  stepScale,
  strokeSize,
  toCanvasPoint,
  undo,
  wrapText,
} from "../src/lib/editor-core.js";

describe("rectFromPoints and drag size checks", () => {
  it("handles reverse drags and clamps to canvas bounds", () => {
    assert.deepEqual(rectFromPoints(120, 90, 20, 10, 200, 150), { x: 20, y: 10, w: 100, h: 80 });
    assert.deepEqual(rectFromPoints(-30, -10, 250, 180, 200, 150), { x: 0, y: 0, w: 200, h: 150 });
  });

  it("ignores tiny clicks for rects and lines", () => {
    assert.equal(isBigEnough({ x: 10, y: 10, w: 3, h: 20 }), false);
    assert.equal(isBigEnough({ x: 10, y: 10, w: 4, h: 4 }), true);
    assert.equal(isLongEnough(10, 10, 13, 14), false);
    assert.equal(isLongEnough(10, 10, 16, 10), true);
  });
});

describe("sizing and arrow geometry", () => {
  it("scales stroke, block and font sizes within bounds", () => {
    assert.equal(strokeSize(600), 3);
    assert.equal(strokeSize(1920), 5);
    assert.equal(strokeSize(5000), 8);

    assert.equal(blockSize(600), 10);
    assert.equal(blockSize(1540), 14);
    assert.equal(blockSize(5000), 28);

    assert.equal(fontSizeFor(800), 18);
    assert.equal(fontSizeFor(1440), 23);
    assert.equal(fontSizeFor(4000), 32);
  });

  it("steps cleanly through discrete scales with distinct sizes at every step", () => {
    assert.deepEqual(SCALES, [0.5, 0.75, 1, 1.5, 2.25]);
    assert.equal(SCALES[DEFAULT_SCALE_IDX], 1);
    assert.equal(SCALE_LABELS[DEFAULT_SCALE_IDX], "M");
    assert.equal(stepScale(0, -1), 0);
    assert.equal(stepScale(2, -1), 1);
    assert.equal(stepScale(2, 1), 3);
    assert.equal(stepScale(4, 1), 4);

    for (const width of [600, 1280, 1920, 5000]) {
      const strokes = SCALES.map((s) => strokeSize(width, s));
      const blocks = SCALES.map((s) => blockSize(width, s));
      const fonts = SCALES.map((s) => fontSizeFor(width, s));
      for (let i = 1; i < SCALES.length; i++) {
        assert.ok(strokes[i] > strokes[i - 1], `stroke collapsed at w=${width}: ${strokes}`);
        assert.ok(blocks[i] > blocks[i - 1], `block collapsed at w=${width}: ${blocks}`);
        assert.ok(fonts[i] > fonts[i - 1], `font collapsed at w=${width}: ${fonts}`);
      }
      assert.ok(strokes[0] >= 1.5);
      assert.ok(blocks[0] >= 4);
      assert.ok(fonts[0] >= 11);
    }

    assert.equal(strokeSize(400, 0.5), 1.5);
    assert.equal(strokeSize(5000, 2.25), 18);
    assert.equal(blockSize(400, 0.5), 5);
    assert.equal(blockSize(5000, 2.25), 63);
    assert.equal(fontSizeFor(400, 0.5), 11);
    assert.equal(fontSizeFor(5000, 2.25), 72);
  });

  it("places symmetric arrow wings behind the tip", () => {
    const head = getArrowHead(0, 0, 100, 0, 20);
    assert.equal(Math.round(head.angle), 0);
    assert.ok(head.shaftEnd.x < 100 && head.shaftEnd.x > 80);
    assert.equal(Math.round(head.shaftEnd.y), 0);
    assert.ok(head.left.x < 100 && head.right.x < 100);
    assert.ok(Math.abs(head.left.y + head.right.y) < 1e-6);
    assert.ok(Math.abs(head.left.y - head.right.y) > 15);
  });
});

describe("fitTextBox and toCanvasPoint", () => {
  it("keeps text boxes inside canvas edges", () => {
    const inside = fitTextBox(50, 40, 100, 20, 800, 600);
    assert.equal(inside.x, 50);
    assert.equal(inside.y, 40);
    assert.equal(inside.textX, inside.x + inside.padX);
    assert.equal(inside.textY, inside.y + inside.h / 2);

    const clamped = fitTextBox(790, 595, 160, 24, 800, 600);
    assert.equal(clamped.x + clamped.w, 800);
    assert.equal(clamped.y + clamped.h, 600);

    const neg = fitTextBox(-20, -15, 80, 20, 800, 600);
    assert.equal(neg.x, 0);
    assert.equal(neg.y, 0);

    const noBg = fitTextBox(50, 40, 100, 20, 800, 600, "none");
    assert.equal(noBg.padX, 2);
    assert.equal(noBg.padY, 2);
    assert.ok(noBg.w < inside.w && noBg.h < inside.h);

    assert.equal(nextTextBg("dark"), "light");
    assert.equal(nextTextBg("light"), "none");
    assert.equal(nextTextBg("none"), "dark");

    const multi = fitTextBox(50, 580, 900, 20, 800, 600, "dark", 4);
    assert.equal(multi.lineHeight, 24);
    assert.equal(multi.w, 792);
    assert.ok(multi.x + multi.w <= 800);
    assert.ok(multi.y + multi.h <= 600);
    assert.equal(multi.h, Math.ceil(4 * 24 + multi.padY * 2));
  });

  it("wraps text by newlines, spaces, Cyrillic words and emoji graphemes", () => {
    const mono = (s) => [...s].length;
    assert.deepEqual(wrapText("a\n\nb", 10, mono), ["a", "", "b"]);
    assert.deepEqual(wrapText("", 10, mono), [""]);
    assert.deepEqual(wrapText("hello world test", 11, mono), ["hello world", "test"]);
    assert.deepEqual(wrapText("Привет мир ошибка", 10, mono), ["Привет мир", "ошибка"]);
    assert.deepEqual(wrapText("abcdefghij", 4, mono), ["abcd", "efgh", "ij"]);

    const emojis = "🐛".repeat(6);
    const wrappedEmoji = wrapText(emojis, 2, (s) => Array.from(s).length);
    assert.deepEqual(wrappedEmoji, ["🐛🐛", "🐛🐛", "🐛🐛"]);
    for (const line of wrappedEmoji) {
      assert.ok(!/[\uD800-\uDFFF]/.test(line.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, "")));
    }

    const zwj = "👨‍💻👨‍💻👨‍💻";
    assert.deepEqual(wrapText(zwj, 1, () => 1), [zwj]);
    const zwjSplit = wrapText(zwj, 1, (s) => {
      const segs = [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(s)];
      return segs.length;
    });
    assert.deepEqual(zwjSplit, ["👨‍💻", "👨‍💻", "👨‍💻"]);
  });

  it("maps pointer coords to native canvas pixels", () => {
    const rect = { left: 100, top: 50, width: 640, height: 360 };
    assert.deepEqual(toCanvasPoint(420, 230, rect, 1280, 720), { x: 640, y: 360 });
    assert.deepEqual(toCanvasPoint(0, 0, rect, 1280, 720), { x: 0, y: 0 });
    assert.deepEqual(toCanvasPoint(900, 900, rect, 1280, 720), { x: 1280, y: 720 });
    assert.deepEqual(toCanvasPoint(10, 10, { left: 0, top: 0, width: 0, height: 0 }, 1280, 720), { x: 0, y: 0 });
  });
});

describe("history helpers", () => {
  it("handles push, undo, redo, branch reset and undoable clear", () => {
    const op1 = { type: "rect", x: 1, y: 2, w: 30, h: 40, color: "#ef4444" };
    const op2 = { type: "text", x: 10, y: 10, text: "Bug here", color: "#f59e0b" };
    const op3 = { type: "pixelate", x: 5, y: 5, w: 50, h: 20 };

    let s = createHistory();
    assert.equal(undo(s), s);
    assert.equal(redo(s), s);
    assert.equal(clearHistory(s), s);

    s = pushItem(s, op1);
    s = pushItem(s, op2);
    assert.deepEqual(s.ops, [op1, op2]);

    s = undo(s);
    assert.deepEqual(s.ops, [op1]);
    assert.equal(s.future.length, 1);

    s = redo(s);
    assert.deepEqual(s.ops, [op1, op2]);

    s = undo(s);
    s = pushItem(s, op3);
    assert.deepEqual(s.ops, [op1, op3]);
    assert.equal(s.future.length, 0);

    s = clearHistory(s);
    assert.deepEqual(s.ops, []);

    s = undo(s);
    assert.deepEqual(s.ops, [op1, op3]);
  });
});
