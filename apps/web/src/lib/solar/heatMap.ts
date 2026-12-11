// Colours for the irradiation heat map, and the per-face texture the viewport draws.

import type { FaceGrid } from "./shading";

/** Low → high: deep blue, teal, green, yellow, red. */
const STOPS: [number, number, number][] = [
  [44, 62, 158],
  [43, 140, 190],
  [65, 182, 106],
  [242, 212, 61],
  [232, 73, 43],
];

/** RGB 0–255 for t in 0–1 (clamped). */
export function heatColour(t: number): [number, number, number] {
  const x = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0)) * (STOPS.length - 1);
  const i = Math.min(STOPS.length - 2, Math.floor(x));
  const f = x - i;
  const a = STOPS[i], b = STOPS[i + 1];
  return [Math.round(a[0] + (b[0] - a[0]) * f), Math.round(a[1] + (b[1] - a[1]) * f), Math.round(a[2] + (b[2] - a[2]) * f)];
}

export function heatColourCss(t: number) {
  const [r, g, b] = heatColour(t);
  return `rgb(${r}, ${g}, ${b})`;
}

/** CSS linear-gradient of the whole ramp, left = low. */
export function heatGradientCss() {
  return `linear-gradient(90deg, ${STOPS.map(([r, g, b], i) => `rgb(${r}, ${g}, ${b}) ${(i / (STOPS.length - 1)) * 100}%`).join(", ")})`;
}

/**
 * RGBA pixels (cols × rows, row 0 first) for a face's grid. Cells outside the face take
 * the colour of their nearest inside neighbour, so texture filtering doesn't bleed
 * grey in along the face's edges.
 */
export function heatMapPixels(grid: FaceGrid, values: ArrayLike<number>, min: number, max: number): Uint8Array {
  const { cols, rows } = grid;
  const span = max - min;
  const t = new Float32Array(cols * rows);
  const known = new Uint8Array(cols * rows);
  for (let i = 0; i < t.length; i += 1) {
    if (!grid.inside[i]) continue;
    t[i] = span > 0 ? (values[i] - min) / span : 1;
    known[i] = 1;
  }
  // Grow known cells outward one ring at a time.
  for (let pass = 0; pass < cols + rows; pass += 1) {
    const next = known.slice();
    let changed = false;
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const i = row * cols + col;
        if (known[i]) continue;
        let sum = 0, n = 0;
        if (col > 0 && known[i - 1]) { sum += t[i - 1]; n += 1; }
        if (col < cols - 1 && known[i + 1]) { sum += t[i + 1]; n += 1; }
        if (row > 0 && known[i - cols]) { sum += t[i - cols]; n += 1; }
        if (row < rows - 1 && known[i + cols]) { sum += t[i + cols]; n += 1; }
        if (n) {
          t[i] = sum / n;
          next[i] = 1;
          changed = true;
        }
      }
    }
    known.set(next);
    if (!changed) break;
  }
  const out = new Uint8Array(cols * rows * 4);
  for (let i = 0; i < t.length; i += 1) {
    const [r, g, b] = heatColour(t[i]);
    out[i * 4] = r;
    out[i * 4 + 1] = g;
    out[i * 4 + 2] = b;
    out[i * 4 + 3] = 255;
  }
  return out;
}
