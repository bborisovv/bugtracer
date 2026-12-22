import {
  DEFAULT_SCALE_IDX,
  SCALES,
  SCALE_LABELS,
  TEXT_MARGIN,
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
} from "../lib/editor-core.js";

const THEME_KEY = "theme";
const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
const TOOL_CODES = { KeyA: "arrow", KeyR: "rect", KeyP: "pixelate", KeyT: "text" };
const BG_LABELS = { dark: "Fill: Dark", light: "Fill: Light", none: "No fill" };

const el = {
  toolBtns: [...document.querySelectorAll(".tool-btn")],
  swatchGroup: document.getElementById("swatch-group"),
  swatches: [...document.querySelectorAll(".swatch")],
  sizeStepper: document.getElementById("size-stepper"),
  btnSizeDown: document.getElementById("btn-size-down"),
  btnSizeUp: document.getElementById("btn-size-up"),
  sizeLabel: document.getElementById("size-label"),
  btnTextBg: document.getElementById("btn-text-bg"),
  textBgLabel: document.getElementById("text-bg-label"),
  btnUndo: document.getElementById("btn-undo"),
  btnRedo: document.getElementById("btn-redo"),
  btnClear: document.getElementById("btn-clear"),
  btnCopy: document.getElementById("btn-copy"),
  btnSave: document.getElementById("btn-save"),
  emptyState: document.getElementById("empty-state"),
  stage: document.getElementById("canvas-stage"),
  canvas: document.getElementById("canvas"),
  textBox: document.getElementById("text-box"),
  textInput: document.getElementById("text-input"),
  textHint: document.getElementById("text-hint"),
  toast: document.getElementById("toast"),
};

const ctx = el.canvas.getContext("2d");
const scratch = document.createElement("canvas");
const scratchCtx = scratch.getContext("2d");

let baseImage = null;
let filename = "bugtracer-screenshot.png";
let tool = "arrow";
let color = "#ef4444";
let scaleIdx = DEFAULT_SCALE_IDX;
let textBg = "dark";
let history = createHistory();
let drag = null;
let activeText = null;
let toastTimer = null;

const currentScale = () => SCALES[scaleIdx];

function toast(msg) {
  el.toast.textContent = msg;
  el.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.toast.hidden = true; }, 3200);
}

function flash(button, label) {
  const original = button.textContent;
  button.textContent = label;
  setTimeout(() => { button.textContent = original; }, 1200);
}

function measureTextLayout(rawText, canvasSize, bg) {
  const padX = bg === "none" ? 2 : Math.round(canvasSize * 0.45);
  const maxTextW = Math.max(16, el.canvas.width - padX * 2 - TEXT_MARGIN * 2);
  ctx.save();
  ctx.font = `700 ${canvasSize}px ${FONT}`;
  const measure = (s) => ctx.measureText(s).width;
  const lines = wrapText(rawText, maxTextW, measure);
  const maxLineW = Math.max(0, ...lines.map(measure));
  ctx.restore();
  return { lines, maxLineW };
}

function clampTextInput(rect, marginX, marginY) {
  const boxW = el.textBox.offsetWidth;
  const boxH = el.textBox.offsetHeight;
  const curLeft = parseFloat(el.textBox.style.left) || marginX;
  const curTop = parseFloat(el.textBox.style.top) || marginY;
  el.textBox.style.left = `${Math.min(Math.max(marginX, curLeft), Math.max(marginX, rect.width - boxW - marginX))}px`;
  el.textBox.style.top = `${Math.min(Math.max(marginY, curTop), Math.max(marginY, rect.height - boxH - marginY))}px`;
}

function syncTextInputStyle() {
  if (!activeText) return;
  const rect = el.canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  const scaleX = rect.width / el.canvas.width;
  const scaleY = rect.height / el.canvas.height;
  const canvasSize = fontSizeFor(el.canvas.width, currentScale());
  const displaySize = canvasSize * scaleX;
  const value = el.textInput.value;

  const { lines, maxLineW } = measureTextLayout(value || " ", canvasSize, textBg);
  const metrics = fitTextBox(0, 0, maxLineW, canvasSize, el.canvas.width, el.canvas.height, textBg, lines.length);
  const padXCss = metrics.padX * scaleX;
  const padYCss = metrics.padY * scaleY;
  const marginX = metrics.margin * scaleX;
  const marginY = metrics.margin * scaleY;

  el.textInput.style.color = color;
  el.textInput.style.fontSize = `${displaySize}px`;
  el.textInput.style.lineHeight = "1.2";
  el.textInput.style.padding = `${padYCss}px ${padXCss}px`;
  el.textHint.style.padding = `0 ${padXCss}px`;
  el.textBox.style.borderRadius = `${metrics.radius * scaleX}px`;
  el.textBox.style.setProperty("--input-font-size", `${Math.max(11, displaySize)}px`);
  el.textBox.dataset.bg = textBg;
  el.textHint.hidden = value.length > 0;

  if (el.textBox.hidden) return;

  const boxCs = getComputedStyle(el.textBox);
  const borderW = (parseFloat(boxCs.borderLeftWidth) || 0) + (parseFloat(boxCs.borderRightWidth) || 0);
  const maxBoxCssW = Math.max(16, rect.width - marginX * 2 + borderW);

  let targetW;
  if (value.length > 0) {
    // Match the committed pill width plus borders so wrapped lines and box width align on Enter.
    const minCaretW = padXCss * 2 + borderW + 10;
    targetW = Math.min(maxBoxCssW, Math.max(minCaretW, Math.ceil(metrics.w * scaleX + borderW)));
  } else {
    const hintSize = Math.min(Math.max(11, displaySize), 18);
    ctx.save();
    ctx.font = `500 ${hintSize}px ${FONT}`;
    const hintW = ctx.measureText(el.textHint.textContent).width;
    ctx.restore();
    targetW = Math.min(maxBoxCssW, Math.ceil(hintW + padXCss * 2 + borderW + 8));
  }

  el.textBox.style.width = `${targetW}px`;
  el.textInput.style.height = "auto";
  el.textInput.style.height = `${el.textInput.scrollHeight}px`;
  clampTextInput(rect, marginX, marginY);
}

function setTool(next) {
  const changed = next !== tool;
  if (changed && activeText) commitText();
  tool = next;
  for (const btn of el.toolBtns) {
    btn.classList.toggle("active", btn.dataset.tool === next);
  }
  el.canvas.classList.toggle("tool-text", next === "text");
  el.btnTextBg.hidden = next !== "text";
  if (changed) setScale(DEFAULT_SCALE_IDX);
}

function setColor(next) {
  color = next;
  for (const sw of el.swatches) {
    sw.classList.toggle("active", sw.dataset.color === next);
  }
  syncTextInputStyle();
}

function setScale(nextIdx) {
  scaleIdx = stepScale(nextIdx, 0);
  el.sizeLabel.textContent = SCALE_LABELS[scaleIdx];
  el.btnSizeDown.setAttribute("aria-disabled", String(scaleIdx === 0));
  el.btnSizeUp.setAttribute("aria-disabled", String(scaleIdx === SCALES.length - 1));
  syncTextInputStyle();
}

function setTextBg(next) {
  textBg = next;
  el.textBgLabel.textContent = BG_LABELS[next];
  el.btnTextBg.dataset.bg = next;
  el.btnTextBg.setAttribute("aria-label", `Text background: ${BG_LABELS[next]}`);
  el.textBox.dataset.bg = next;
  syncTextInputStyle();
}

function updateButtons() {
  const ready = Boolean(baseImage);
  el.btnUndo.disabled = !ready || (!activeText && history.past.length === 0);
  el.btnRedo.disabled = !ready || history.future.length === 0;
  el.btnClear.disabled = !ready || (!activeText && history.ops.length === 0);
  el.btnCopy.disabled = !ready;
  el.btnSave.disabled = !ready;
}

function drawArrow(op, width) {
  const head = getArrowHead(op.x1, op.y1, op.x2, op.y2, Math.max(12, width * 4.2));
  ctx.save();
  ctx.strokeStyle = op.color;
  ctx.fillStyle = op.color;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(op.x1, op.y1);
  ctx.lineTo(head.shaftEnd.x, head.shaftEnd.y);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(op.x2, op.y2);
  ctx.lineTo(head.left.x, head.left.y);
  ctx.lineTo(head.right.x, head.right.y);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawRect(op, width) {
  ctx.save();
  ctx.strokeStyle = op.color;
  ctx.lineWidth = width;
  ctx.lineJoin = "round";
  ctx.strokeRect(op.x, op.y, op.w, op.h);
  ctx.restore();
}

function drawPixelate(op, preview = false) {
  const sx = Math.floor(op.x);
  const sy = Math.floor(op.y);
  const sw = Math.min(el.canvas.width - sx, Math.round(op.w));
  const sh = Math.min(el.canvas.height - sy, Math.round(op.h));
  if (sw < 4 || sh < 4) return;

  const size = blockSize(el.canvas.width, op.scale ?? 1);
  scratch.width = Math.max(1, Math.round(sw / size));
  scratch.height = Math.max(1, Math.round(sh / size));
  scratchCtx.imageSmoothingEnabled = true;
  scratchCtx.clearRect(0, 0, scratch.width, scratch.height);
  // Sample the composed canvas so prior annotations are pixelated too.
  scratchCtx.drawImage(el.canvas, sx, sy, sw, sh, 0, 0, scratch.width, scratch.height);

  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(scratch, 0, 0, scratch.width, scratch.height, sx, sy, sw, sh);
  // Draw preview border after pixelating so it is never sampled into the pixels.
  if (preview) {
    ctx.setLineDash([6, 4]);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.75)";
    ctx.lineWidth = Math.max(1, Math.round(strokeSize(el.canvas.width) * 0.45));
    ctx.strokeRect(sx, sy, sw, sh);
  }
  ctx.restore();
}

function drawText(op) {
  const bg = op.bg || "dark";
  const size = fontSizeFor(el.canvas.width, op.scale ?? 1);
  const { lines, maxLineW } = measureTextLayout(op.text, size, bg);
  const box = fitTextBox(op.x, op.y, maxLineW, size, el.canvas.width, el.canvas.height, bg, lines.length);

  ctx.save();
  ctx.font = `700 ${size}px ${FONT}`;
  ctx.textBaseline = "middle";

  if (bg === "dark" || bg === "light") {
    ctx.fillStyle = bg === "dark" ? "rgba(17, 17, 20, 0.84)" : "rgba(255, 255, 255, 0.92)";
    ctx.beginPath();
    ctx.roundRect(box.x, box.y, box.w, box.h, box.radius);
    ctx.fill();
    if (bg === "light") {
      ctx.strokeStyle = "rgba(17, 17, 20, 0.16)";
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  } else {
    ctx.shadowColor = "rgba(0, 0, 0, 0.5)";
    ctx.shadowBlur = 2;
    ctx.shadowOffsetY = 1;
  }

  ctx.fillStyle = op.color;
  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i], box.textX, box.textY + i * box.lineHeight);
  }
  ctx.restore();
}

function drawOp(op, preview = false) {
  const width = strokeSize(el.canvas.width, op.scale ?? 1);
  if (op.type === "arrow") drawArrow(op, width);
  else if (op.type === "rect") drawRect(op, width);
  else if (op.type === "pixelate") drawPixelate(op, preview);
  else if (op.type === "text") drawText(op);
}

function dragOp(d) {
  if (d.tool === "arrow") {
    if (!isLongEnough(d.x1, d.y1, d.x2, d.y2)) return null;
    return { type: "arrow", x1: d.x1, y1: d.y1, x2: d.x2, y2: d.y2, color: d.color, scale: d.scale };
  }
  const rect = rectFromPoints(d.x1, d.y1, d.x2, d.y2, el.canvas.width, el.canvas.height);
  if (!isBigEnough(rect)) return null;
  return d.tool === "rect"
    ? { type: "rect", ...rect, color: d.color, scale: d.scale }
    : { type: "pixelate", ...rect, scale: d.scale };
}

function render() {
  if (!baseImage) return;
  ctx.clearRect(0, 0, el.canvas.width, el.canvas.height);
  ctx.drawImage(baseImage, 0, 0);
  for (const op of history.ops) drawOp(op);
  if (drag) {
    const preview = dragOp(drag);
    if (preview) drawOp(preview, true);
  }
}

function applyHistory(next) {
  if (next === history) return;
  history = next;
  updateButtons();
  render();
}

function openTextInput(clientX, clientY) {
  commitText();
  const rect = el.canvas.getBoundingClientRect();
  const pos = toCanvasPoint(clientX, clientY, rect, el.canvas.width, el.canvas.height);

  activeText = pos;
  el.textInput.value = "";
  el.textBox.style.left = `${clientX - rect.left}px`;
  el.textBox.style.top = `${clientY - rect.top}px`;
  el.textBox.hidden = false;
  updateButtons();
  syncTextInputStyle();
  el.textInput.focus();
}

function commitText() {
  if (!activeText) return;
  const fallbackPos = activeText;
  const rect = el.canvas.getBoundingClientRect();
  const boxCs = getComputedStyle(el.textBox);
  const borderL = parseFloat(boxCs.borderLeftWidth) || 0;
  const borderT = parseFloat(boxCs.borderTopWidth) || 0;
  // Anchor to the box's inner top-left corner without padX/padY; fitTextBox adds padding internally.
  const pos = rect.width > 0 && rect.height > 0
    ? {
        x: Math.max(0, ((parseFloat(el.textBox.style.left) || 0) + borderL) * (el.canvas.width / rect.width)),
        y: Math.max(0, ((parseFloat(el.textBox.style.top) || 0) + borderT) * (el.canvas.height / rect.height)),
      }
    : fallbackPos;

  activeText = null;
  const text = el.textInput.value.replace(/\r\n?/g, "\n").trim();
  el.textBox.hidden = true;
  el.textInput.value = "";
  el.textHint.hidden = false;
  if (text) {
    applyHistory(pushItem(history, { type: "text", x: pos.x, y: pos.y, text, color, scale: currentScale(), bg: textBg }));
  } else {
    updateButtons();
  }
}

function cancelText() {
  if (!activeText) return;
  activeText = null;
  el.textBox.hidden = true;
  el.textInput.value = "";
  el.textHint.hidden = false;
  updateButtons();
}

async function copyPng() {
  if (!baseImage) return;
  try {
    const blob = new Promise((resolve, reject) => {
      el.canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("PNG export failed."))), "image/png");
    });
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    flash(el.btnCopy, "Copied");
  } catch {
    toast("Clipboard copy failed — use Save PNG.");
  }
}

function savePng() {
  if (!baseImage) return;
  const a = document.createElement("a");
  a.href = el.canvas.toDataURL("image/png");
  a.download = filename;
  a.click();
  flash(el.btnSave, "Saved");
}

const keepTextFocus = (e) => {
  // Prevent blur so toolbar handlers decide whether to keep, cancel, or commit the draft.
  if (activeText) e.preventDefault();
};

for (const node of [
  el.swatchGroup, el.sizeStepper, el.btnTextBg,
  el.btnUndo, el.btnRedo, el.btnClear, el.btnCopy, el.btnSave,
  ...el.toolBtns,
]) {
  node.addEventListener("mousedown", keepTextFocus);
}
el.toolBtns.forEach((btn) => btn.addEventListener("click", () => setTool(btn.dataset.tool)));
el.swatches.forEach((sw) => sw.addEventListener("click", () => setColor(sw.dataset.color)));
el.btnSizeDown.addEventListener("click", () => {
  if (scaleIdx === 0) return;
  setScale(stepScale(scaleIdx, -1));
});
el.btnSizeUp.addEventListener("click", () => {
  if (scaleIdx === SCALES.length - 1) return;
  setScale(stepScale(scaleIdx, 1));
});
el.btnTextBg.addEventListener("click", () => setTextBg(nextTextBg(textBg)));
el.btnUndo.addEventListener("click", () => {
  if (activeText) {
    cancelText();
    return;
  }
  applyHistory(undo(history));
});
el.btnRedo.addEventListener("click", () => {
  if (activeText) cancelText();
  applyHistory(redo(history));
});
el.btnClear.addEventListener("click", () => {
  if (activeText) cancelText();
  applyHistory(clearHistory(history));
});
el.btnCopy.addEventListener("click", () => {
  if (activeText) commitText();
  copyPng();
});
el.btnSave.addEventListener("click", () => {
  if (activeText) commitText();
  savePng();
});

el.textInput.addEventListener("input", syncTextInputStyle);
el.textInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    commitText();
  } else if (e.key === "Escape") {
    e.preventDefault();
    cancelText();
  }
});
el.textInput.addEventListener("blur", commitText);
window.addEventListener("resize", () => {
  if (activeText) syncTextInputStyle();
});

el.canvas.addEventListener("pointerdown", (e) => {
  if (!baseImage || e.button !== 0) return;
  if (tool === "text") {
    e.preventDefault();
    openTextInput(e.clientX, e.clientY);
    return;
  }
  const pos = toCanvasPoint(e.clientX, e.clientY, el.canvas.getBoundingClientRect(), el.canvas.width, el.canvas.height);
  drag = { tool, color, scale: currentScale(), x1: pos.x, y1: pos.y, x2: pos.x, y2: pos.y };
  el.canvas.setPointerCapture(e.pointerId);
});

el.canvas.addEventListener("pointermove", (e) => {
  if (!drag) return;
  const pos = toCanvasPoint(e.clientX, e.clientY, el.canvas.getBoundingClientRect(), el.canvas.width, el.canvas.height);
  drag.x2 = pos.x;
  drag.y2 = pos.y;
  render();
});

el.canvas.addEventListener("pointerup", () => {
  if (!drag) return;
  const op = dragOp(drag);
  drag = null;
  if (op) applyHistory(pushItem(history, op));
  else render();
});

el.canvas.addEventListener("pointercancel", () => {
  if (!drag) return;
  drag = null;
  render();
});

window.addEventListener("keydown", (e) => {
  // Ignore global shortcuts while typing in the floating text input.
  if (document.activeElement === el.textInput || e.target === el.textInput) return;

  if (e.key === "Escape") {
    if (activeText) cancelText();
    else if (drag) { drag = null; render(); }
    return;
  }

  const mod = e.ctrlKey || e.metaKey;
  // Use physical e.code so shortcuts work on non-Latin keyboard layouts (e.g., Cyrillic).
  const code = e.code;

  if (mod && code === "KeyZ") {
    e.preventDefault();
    applyHistory(e.shiftKey ? redo(history) : undo(history));
  } else if (mod && code === "KeyY") {
    e.preventDefault();
    applyHistory(redo(history));
  } else if (mod && code === "KeyS") {
    e.preventDefault();
    savePng();
  } else if (mod && code === "KeyC" && !window.getSelection()?.toString()) {
    e.preventDefault();
    copyPng();
  } else if (!mod && !e.altKey && code === "BracketLeft") {
    setScale(stepScale(scaleIdx, -1));
  } else if (!mod && !e.altKey && code === "BracketRight") {
    setScale(stepScale(scaleIdx, 1));
  } else if (!mod && !e.altKey && TOOL_CODES[code]) {
    setTool(TOOL_CODES[code]);
  }
});

function showEmpty() {
  el.stage.hidden = true;
  el.emptyState.hidden = false;
  updateButtons();
}

async function init() {
  const { [THEME_KEY]: savedTheme = "dark" } = await chrome.storage.local.get(THEME_KEY);
  document.documentElement.dataset.theme = savedTheme === "light" ? "light" : "dark";
  setScale(scaleIdx);
  setTextBg(textBg);

  const id = new URLSearchParams(window.location.search).get("id");
  if (!id) {
    showEmpty();
    return;
  }

  const stored = await chrome.storage.session.get(id);
  const payload = stored[id];
  // Drop transient capture right away so session storage stays small.
  await chrome.storage.session.remove(id);

  if (!payload?.dataUrl) {
    showEmpty();
    return;
  }

  filename = payload.filename || filename;
  const img = new Image();
  img.onload = () => {
    baseImage = img;
    el.canvas.width = img.naturalWidth;
    el.canvas.height = img.naturalHeight;
    el.emptyState.hidden = true;
    el.stage.hidden = false;
    updateButtons();
    render();
  };
  img.onerror = () => {
    showEmpty();
    toast("Could not load screenshot.");
  };
  img.src = payload.dataUrl;
}

init();
