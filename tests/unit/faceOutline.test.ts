import { describe, expect, it } from "vitest";
import { faceOutlineSegments } from "@/lib/solar/faceOutline";

// A 4 × 2 rectangle in the y = 0 plane, normal +y, as two triangles; the second is
// wound the other way round to check the winding is fixed up.
const rect = [0, 0, 0, 0, 0, 2, 4, 0, 2, 0, 0, 0, 4, 0, 0, 4, 0, 2];

function segments(out: Float32Array) {
  const list: number[][] = [];
  for (let i = 0; i < out.length; i += 6) list.push(Array.from(out.slice(i, i + 6)));
  return list;
}

describe("faceOutlineSegments", () => {
  it("keeps only the boundary, dropping the shared diagonal", () => {
    expect(segments(faceOutlineSegments(rect, [0, 1, 0], 0, 0))).toHaveLength(4);
  });

  it("lifts along the normal and moves every edge inwards", () => {
    const out = segments(faceOutlineSegments(rect, [0, 1, 0], 0.5, 0.1));
    for (const [x0, y0, z0, x1, y1, z1] of out) {
      expect(y0).toBeCloseTo(0.5);
      expect(y1).toBeCloseTo(0.5);
      // An edge along x moved off z = 0 / z = 2; an edge along z moved off x = 0 / x = 4.
      if (Math.abs(z0 - z1) < 1e-6) expect([0.1, 1.9].some((z) => Math.abs(z0 - z) < 1e-6)).toBe(true);
      else expect([0.1, 3.9].some((x) => Math.abs(x0 - x) < 1e-6) && Math.abs(x0 - x1) < 1e-6).toBe(true);
    }
  });

  it("returns nothing for degenerate triangles", () => {
    expect(faceOutlineSegments([0, 0, 0, 1, 0, 0, 2, 0, 0], [0, 1, 0], 0, 0)).toHaveLength(0);
  });
});
