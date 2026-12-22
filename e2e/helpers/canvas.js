export const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export function diffPixelCount(a, b, threshold = 8) {
  let changed = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (
      Math.abs(a[i] - b[i]) > threshold ||
      Math.abs(a[i + 1] - b[i + 1]) > threshold ||
      Math.abs(a[i + 2] - b[i + 2]) > threshold
    ) {
      changed++;
    }
  }
  return changed;
}

export function countColorMatches(pixels, [tr, tg, tb], tolerance = 35) {
  let hits = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (
      Math.abs(pixels[i] - tr) <= tolerance &&
      Math.abs(pixels[i + 1] - tg) <= tolerance &&
      Math.abs(pixels[i + 2] - tb) <= tolerance
    ) {
      hits++;
    }
  }
  return hits;
}

export function avgHorizontalDelta(pixels, w, h) {
  let sum = 0;
  let count = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 1; x < w; x++) {
      const i = (y * w + x) * 4;
      const p = i - 4;
      sum +=
        Math.abs(pixels[i] - pixels[p]) +
        Math.abs(pixels[i + 1] - pixels[p + 1]) +
        Math.abs(pixels[i + 2] - pixels[p + 2]);
      count++;
    }
  }
  return sum / Math.max(1, count);
}
