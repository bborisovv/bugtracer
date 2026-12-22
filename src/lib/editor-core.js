const clamp = (val, min, max) => Math.min(Math.max(val, min), max);

export const SCALES = [0.5, 0.75, 1, 1.5, 2.25];
export const SCALE_LABELS = ["XS", "S", "M", "L", "XL"];
export const DEFAULT_SCALE_IDX = 2;
export const TEXT_BGS = ["dark", "light", "none"];
export const TEXT_MARGIN = 4;

export function stepScale(idx, delta) {
  return clamp(idx + delta, 0, SCALES.length - 1);
}

export function nextTextBg(bg) {
  return TEXT_BGS[(TEXT_BGS.indexOf(bg) + 1) % TEXT_BGS.length];
}

export function rectFromPoints(x1, y1, x2, y2, maxW = Infinity, maxH = Infinity) {
  const left = clamp(Math.min(x1, x2), 0, maxW);
  const top = clamp(Math.min(y1, y2), 0, maxH);
  const right = clamp(Math.max(x1, x2), 0, maxW);
  const bottom = clamp(Math.max(y1, y2), 0, maxH);
  return { x: left, y: top, w: right - left, h: bottom - top };
}

export function isBigEnough(rect, minSize = 4) {
  return Boolean(rect && rect.w >= minSize && rect.h >= minSize);
}

export function isLongEnough(x1, y1, x2, y2, minLen = 6) {
  return Math.hypot(x2 - x1, y2 - y1) >= minLen;
}

export function strokeSize(canvasW, scale = 1) {
  const base = clamp(Math.round(canvasW / 420), 3, 8);
  return Math.max(1.5, Math.round(base * scale * 2) / 2);
}

export function blockSize(canvasW, scale = 1) {
  const base = clamp(Math.round(canvasW / 110), 10, 28);
  return Math.max(4, Math.round(base * scale));
}

export function fontSizeFor(canvasW, scale = 1) {
  const base = clamp(Math.round(canvasW / 64), 18, 32);
  return Math.max(11, Math.round(base * scale));
}

export function getArrowHead(x1, y1, x2, y2, headLen = 18) {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const spread = Math.PI / 6;
  const shaftOffset = headLen * 0.55;
  return {
    angle,
    shaftEnd: {
      x: x2 - shaftOffset * Math.cos(angle),
      y: y2 - shaftOffset * Math.sin(angle),
    },
    left: {
      x: x2 - headLen * Math.cos(angle - spread),
      y: y2 - headLen * Math.sin(angle - spread),
    },
    right: {
      x: x2 - headLen * Math.cos(angle + spread),
      y: y2 - headLen * Math.sin(angle + spread),
    },
  };
}

// Split by grapheme cluster (Array.from fallback) so emoji and ZWJ sequences aren't cut in half.
const segmenter = typeof Intl !== "undefined" && Intl.Segmenter
  ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
  : null;

function splitGraphemes(str) {
  return segmenter ? [...segmenter.segment(str)].map((s) => s.segment) : Array.from(str);
}

export function wrapText(text, maxWidth, measure) {
  const raw = String(text ?? "").replace(/\r\n?/g, "\n");
  if (!raw) return [""];
  const limit = Math.max(1, maxWidth);
  const lines = [];

  for (const paragraph of raw.split("\n")) {
    if (!paragraph) {
      lines.push("");
      continue;
    }
    const tokens = paragraph.match(/\s+|\S+/g) || [paragraph];
    let current = "";

    for (const token of tokens) {
      if (measure(current + token) <= limit) {
        current += token;
        continue;
      }
      if (/^\s+$/.test(token)) {
        if (current) {
          lines.push(current.trimEnd());
          current = "";
        }
        continue;
      }
      if (current.trimEnd()) {
        lines.push(current.trimEnd());
        current = "";
      }
      if (measure(token) <= limit) {
        current = token;
        continue;
      }
      for (const ch of splitGraphemes(token)) {
        if (current && measure(current + ch) > limit) {
          lines.push(current);
          current = ch;
        } else {
          current += ch;
        }
      }
    }
    lines.push(current.trimEnd());
  }
  return lines;
}

export function fitTextBox(x, y, textW, size, canvasW, canvasH, bg = "dark", lineCount = 1) {
  const padX = bg === "none" ? 2 : Math.round(size * 0.45);
  const padY = bg === "none" ? 2 : Math.round(size * 0.28);
  const lineHeight = size * 1.2;
  const rows = Math.max(1, lineCount);
  const maxBoxW = Math.max(1, canvasW - TEXT_MARGIN * 2);
  const w = Math.min(maxBoxW, Math.ceil(Math.max(0, textW) + padX * 2));
  const h = Math.ceil(rows * lineHeight + padY * 2);
  const left = clamp(x, 0, Math.max(0, canvasW - w));
  const top = clamp(y, 0, Math.max(0, canvasH - h));
  const radius = Math.round(Math.min(h, Math.ceil(lineHeight + padY * 2)) * 0.28);
  return {
    x: left,
    y: top,
    w,
    h,
    lineHeight,
    textX: left + padX,
    textY: top + padY + lineHeight / 2,
    radius,
    padX,
    padY,
    margin: TEXT_MARGIN,
  };
}

export function toCanvasPoint(clientX, clientY, rect, canvasW, canvasH) {
  if (!rect || rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
  return {
    x: clamp(((clientX - rect.left) * canvasW) / rect.width, 0, canvasW),
    y: clamp(((clientY - rect.top) * canvasH) / rect.height, 0, canvasH),
  };
}

export function createHistory() {
  return { ops: [], past: [], future: [] };
}

export function pushItem(state, op) {
  return {
    ops: [...state.ops, op],
    past: [...state.past, state.ops],
    future: [],
  };
}

export function clearHistory(state) {
  if (state.ops.length === 0) return state;
  return {
    ops: [],
    past: [...state.past, state.ops],
    future: [],
  };
}

export function undo(state) {
  if (state.past.length === 0) return state;
  return {
    ops: state.past[state.past.length - 1],
    past: state.past.slice(0, -1),
    future: [state.ops, ...state.future],
  };
}

export function redo(state) {
  if (state.future.length === 0) return state;
  const [next, ...rest] = state.future;
  return {
    ops: next,
    past: [...state.past, state.ops],
    future: rest,
  };
}
