import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { importSkfProject } from "@/lib/skfProject";
import { buildShapeWorldGeometry } from "@/lib/shapeGeometry";
import { clearSkyClimate, yearSkySamples } from "@/lib/solar/climate";
import { heatColour, heatMapPixels } from "@/lib/solar/heatMap";
import { findPlanarFaces } from "@/lib/solar/planarFaces";
import { planeIrradiationByMonth } from "@/lib/solar/pvYield";
import { buildRayScene } from "@/lib/solar/rayScene";
import { analyseFaces, analyseRoofShading, buildFaceGrid, cellValues, faceAxes, skyDirections, sunVectorScene, valueRange } from "@/lib/solar/shading";
import { metresPerModelUnit } from "@/lib/solar/site";
import { MAX_SURFACE_NAME_LENGTH, renameSurface, surfaceIrradiationCsv, surfaceName, surfacesFromShading } from "@/lib/solar/surfaces";
import { sunDirectionScene } from "@/lib/solar/sunView";

type P = [number, number, number];

function box(min: P, max: P): number[] {
  const [x0, y0, z0] = min;
  const [x1, y1, z1] = max;
  const quad = (a: P, b: P, c: P, d: P) => [...a, ...b, ...c, ...a, ...c, ...d];
  return [
    ...quad([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]),
    ...quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]),
    ...quad([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]),
    ...quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]),
    ...quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]),
    ...quad([x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]),
  ];
}

/** Upward-facing square at height y. */
function flat(x0: number, z0: number, x1: number, z1: number, y: number): number[] {
  return [x0, y, z0, x0, y, z1, x1, y, z1, x0, y, z0, x1, y, z1, x1, y, z0];
}

/** Gable roof prism: ridge along x, eaves at z0 and z1. */
function gableRoof(x0: number, x1: number, z0: number, z1: number, y0: number, h: number): number[] {
  const zm = (z0 + z1) / 2;
  const ridgeA: P = [x0, y0 + h, zm];
  const ridgeB: P = [x1, y0 + h, zm];
  return [
    x0, y0, z0, ...ridgeA, ...ridgeB, x0, y0, z0, ...ridgeB, x1, y0, z0,
    x0, y0, z1, x1, y0, z1, ...ridgeB, x0, y0, z1, ...ridgeB, ...ridgeA,
    x0, y0, z0, x0, y0, z1, ...ridgeA,
    x1, y0, z0, ...ridgeB, x1, y0, z1,
  ];
}

const london = yearSkySamples(clearSkyClimate(51.5072, -0.1276), { stepMinutes: 30 });

describe("buildRayScene", () => {
  it("finds a box in the way and misses beside it", () => {
    const scene = buildRayScene(box([0, 0, 0], [1, 1, 1]));
    expect(scene.occluded(0.5, 0.5, -5, 0, 0, 1)).toBe(true);
    expect(scene.occluded(2, 0.5, -5, 0, 0, 1)).toBe(false);
    expect(scene.occluded(0.5, 0.5, -5, 0, 0, -1)).toBe(false);
    expect(scene.occluded(0.5, 0.5, -5, 0, 0, 1, 4)).toBe(false);
    expect(buildRayScene([]).occluded(0, 0, 0, 0, 1, 0)).toBe(false);
  });

  it("agrees with brute force on a random triangle soup", () => {
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const soup: number[] = [];
    for (let t = 0; t < 400; t += 1) {
      const cx = random() * 20, cy = random() * 20, cz = random() * 20;
      for (let k = 0; k < 3; k += 1) soup.push(cx + random() * 2, cy + random() * 2, cz + random() * 2);
    }
    const scene = buildRayScene(soup);
    const brute = (o: P, d: P) => {
      for (let t = 0; t < soup.length; t += 9) {
        const a: P = [soup[t], soup[t + 1], soup[t + 2]];
        const e1: P = [soup[t + 3] - a[0], soup[t + 4] - a[1], soup[t + 5] - a[2]];
        const e2: P = [soup[t + 6] - a[0], soup[t + 7] - a[1], soup[t + 8] - a[2]];
        const p: P = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
        const det = e1[0] * p[0] + e1[1] * p[1] + e1[2] * p[2];
        if (Math.abs(det) < 1e-14) continue;
        const s: P = [o[0] - a[0], o[1] - a[1], o[2] - a[2]];
        const u = (s[0] * p[0] + s[1] * p[1] + s[2] * p[2]) / det;
        if (u < 0 || u > 1) continue;
        const q: P = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
        const v = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) / det;
        if (v < 0 || u + v > 1) continue;
        if ((e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) / det > 1e-6) return true;
      }
      return false;
    };
    let hits = 0;
    for (let i = 0; i < 500; i += 1) {
      const o: P = [random() * 30 - 5, random() * 30 - 5, random() * 30 - 5];
      const raw: P = [random() - 0.5, random() - 0.5, random() - 0.5];
      const len = Math.hypot(...raw);
      const d: P = [raw[0] / len, raw[1] / len, raw[2] / len];
      const expected = brute(o, d);
      if (expected) hits += 1;
      expect(scene.occluded(o[0], o[1], o[2], d[0], d[1], d[2])).toBe(expected);
    }
    expect(hits).toBeGreaterThan(20);
  });
});

describe("helpers", () => {
  it("sunVectorScene matches sunDirectionScene", () => {
    const a = sunVectorScene(30, 200, 25);
    const b = sunDirectionScene({ altitudeDeg: 30, azimuthDeg: 200 }, 25);
    a.forEach((value, i) => expect(value).toBeCloseTo(b[i], 12));
  });

  it("spreads sky directions evenly", () => {
    const dirs = skyDirections(256);
    let up = 0;
    for (let i = 0; i < 256; i += 1) {
      expect(Math.hypot(dirs[i * 3], dirs[i * 3 + 1], dirs[i * 3 + 2])).toBeCloseTo(1, 9);
      if (dirs[i * 3 + 1] > 0) up += 1;
    }
    expect(up).toBe(128);
  });

  it("gives level u and up-slope v axes", () => {
    const flatAxes = faceAxes([0, 1, 0]);
    expect(flatAxes.u).toEqual([1, 0, 0]);
    expect(flatAxes.v.map((x) => x + 0)).toEqual([0, 0, -1]);
    const s = Math.SQRT1_2;
    const slope = faceAxes([0, s, s]); // facing +Z, rising toward −Z
    expect(slope.u[1]).toBe(0);
    expect(slope.v[1]).toBeCloseTo(s, 9);
    expect(slope.v[2]).toBeCloseTo(-s, 9);
  });

  it("converts the workspace scale to metres per model unit", () => {
    expect(metresPerModelUnit({ label: "m", millimetersPerUnit: 10 })).toBeCloseTo(0.1, 12);
    expect(metresPerModelUnit({ label: "mm", millimetersPerUnit: 1 })).toBeCloseTo(0.001, 12);
    expect(metresPerModelUnit({ label: "cm", millimetersPerUnit: 10 })).toBeCloseTo(0.001, 12);
    expect(metresPerModelUnit({ label: "ft", millimetersPerUnit: 304.8 })).toBeCloseTo(0.001, 12);
  });
});

describe("buildFaceGrid", () => {
  it("covers a square face with about area / cell² points", () => {
    const positions = flat(0, 0, 10, 10, 0);
    const [face] = findPlanarFaces(positions);
    const grid = buildFaceGrid(positions, face, { cellSize: 0.5, lift: 0.01 });
    expect(grid.cols).toBe(20);
    expect(grid.rows).toBe(20);
    expect(grid.inside.reduce((a, b) => a + b, 0)).toBe(400);
    for (let i = 0; i < 400; i += 1) expect(grid.points[i * 3 + 1]).toBeCloseTo(0.01, 9);
  });

  it("only fills the triangle's half of its bounding box", () => {
    const positions = [0, 0, 0, 0, 0, 10, 10, 0, 0];
    const [face] = findPlanarFaces(positions);
    const grid = buildFaceGrid(positions, face, { cellSize: 0.5 });
    const count = grid.inside.reduce((a, b) => a + b, 0);
    expect(count).toBeGreaterThan(180);
    expect(count).toBeLessThan(240);
  });

  it("grows the cell to stay under maxCells", () => {
    const positions = flat(0, 0, 100, 100, 0);
    const [face] = findPlanarFaces(positions);
    const grid = buildFaceGrid(positions, face, { cellSize: 0.1, maxCells: 1000 });
    expect(grid.cols * grid.rows).toBeLessThanOrEqual(1100);
  });
});

describe("analyseRoofShading", () => {
  it("matches planeIrradiationByMonth with nothing in the way", () => {
    const result = analyseRoofShading(flat(0, 0, 4, 4, 0), london, { cellSizeM: 1 });
    expect(result.faces).toHaveLength(1);
    const face = result.faces[0];
    const expected = planeIrradiationByMonth(london, { tiltDeg: 0, azimuthDeg: 180 });
    face.monthly.forEach((value, m) => expect(value).toBeCloseTo(expected[m], 6));
    face.unshadedMonthly.forEach((value, m) => expect(value).toBeCloseTo(expected[m], 6));
    expect(face.shadingLossPct).toBeCloseTo(0, 6);
    expect(face.skyViewFactor).toBe(1);
    expect(face.sampleCount).toBe(16);
  });

  it("loses more to a wall on the south side in winter than in summer", () => {
    // North (−Z) up: south is +Z. A 6 m wall 1 m south of a 10 × 10 m flat roof.
    const positions = [...flat(0, 0, 10, 10, 0), ...box([-5, -1, 11], [15, 6, 12])];
    const result = analyseRoofShading(positions, london, { cellSizeM: 1, northAngleDeg: 0 });
    const roof = result.faces.find((f) => Math.abs(f.face.centroid[1]) < 1e-6)!;
    expect(roof).toBeDefined();
    const loss = (m: number) => 1 - roof.monthly[m] / roof.unshadedMonthly[m];
    expect(loss(11)).toBeGreaterThan(0.4);
    expect(loss(5)).toBeLessThan(loss(11) / 2);
    expect(roof.skyViewFactor).toBeLessThan(1);
    expect(roof.skyViewFactor).toBeGreaterThan(0.6);
    // Cells next to the wall (high v… south is +Z, v = −Z on a flat face, so row 0) are darker.
    const year = cellValues(roof, null);
    const { cols, rows } = roof.grid;
    const rowMean = (row: number) => {
      let sum = 0;
      for (let col = 0; col < cols; col += 1) sum += year[row * cols + col];
      return sum / cols;
    };
    expect(rowMean(0)).toBeLessThan(rowMean(rows - 1));
    // Turning the site 180° puts the wall on the north side: almost no beam loss.
    const turned = analyseRoofShading(positions, london, { cellSizeM: 1, northAngleDeg: 180 });
    const turnedRoof = turned.faces.find((f) => Math.abs(f.face.centroid[1]) < 1e-6)!;
    expect(turnedRoof.shadingLossPct).toBeLessThan(roof.shadingLossPct / 3);
  });

  it("gives a south slope more than a north slope", () => {
    const positions = gableRoof(0, 10, 0, 8, 3, 2.8);
    const result = analyseRoofShading(positions, london, { cellSizeM: 0.5 });
    const south = result.faces.find((f) => Math.abs(f.face.azimuthDeg - 180) < 1)!;
    const north = result.faces.find((f) => Math.abs(f.face.azimuthDeg) < 1 || Math.abs(f.face.azimuthDeg - 360) < 1)!;
    expect(south.annualKwhM2).toBeGreaterThan(north.annualKwhM2 * 1.5);
    expect(south.shadingLossPct).toBeLessThan(0.5);
  });

  it("reports progress up to 1", () => {
    const seen: number[] = [];
    analyseFaces(flat(0, 0, 10, 10, 0), findPlanarFaces(flat(0, 0, 10, 10, 0)), london, { cellSizeM: 0.5 }, (f) => seen.push(f));
    expect(seen.length).toBeGreaterThan(2);
    expect(seen[seen.length - 1]).toBe(1);
    expect(seen.every((f, i) => i === 0 || f >= seen[i - 1])).toBe(true);
  });

  it("analyses the Simple Solar model", async () => {
    const modelsDir = path.resolve(__dirname, "../fixtures/solar/models");
    const project = await importSkfProject(new Uint8Array(readFileSync(path.join(modelsDir, "simple-solar.skf"))));
    const shape = project.shapes[0];
    const positions = buildShapeWorldGeometry(shape).getAttribute("position").array;
    const result = analyseRoofShading(positions, london, { metresPerUnit: 0.1, cellSizeM: 0.5 });
    expect(result.faces).toHaveLength(9);
    for (const face of result.faces) {
      expect(face.sampleCount).toBeGreaterThan(0);
      expect(face.annualKwhM2).toBeGreaterThan(100);
      expect(face.annualKwhM2).toBeLessThanOrEqual(face.unshadedAnnualKwhM2 + 1e-6);
      expect(face.shadingLossPct).toBeGreaterThanOrEqual(0);
      expect(face.shadingLossPct).toBeLessThan(100);
    }
    const { min, max } = valueRange(result.faces.map((f) => ({ grid: f.grid, values: cellValues(f, null) })));
    expect(max).toBeGreaterThan(min);
  }, 30_000);
});

describe("heat map", () => {
  it("runs blue to red", () => {
    expect(heatColour(0)).toEqual([44, 62, 158]);
    expect(heatColour(1)).toEqual([232, 73, 43]);
    expect(heatColour(-3)).toEqual(heatColour(0));
    expect(heatColour(Number.NaN)).toEqual(heatColour(0));
  });

  it("fills cells outside the face from their neighbours", () => {
    const positions = [0, 0, 0, 0, 0, 10, 10, 0, 0];
    const [face] = findPlanarFaces(positions);
    const grid = buildFaceGrid(positions, face, { cellSize: 1 });
    const values = new Float32Array(grid.cols * grid.rows).fill(5);
    const pixels = heatMapPixels(grid, values, 0, 10);
    const mid = heatColour(0.5);
    for (let i = 0; i < grid.cols * grid.rows; i += 1) {
      expect([pixels[i * 4], pixels[i * 4 + 1], pixels[i * 4 + 2], pixels[i * 4 + 3]]).toEqual([...mid, 255]);
    }
  });
});

describe("surfacesFromShading", () => {
  const result = analyseRoofShading(gableRoof(0, 10, 0, 8, 3, 2.8), london, { cellSizeM: 1 });

  it("names faces and carries the monthly figures", () => {
    const surfaces = surfacesFromShading(result, []);
    expect(surfaces).toHaveLength(2);
    for (const s of surfaces) {
      expect(s.name).toMatch(/^Roof \d, [NS] 35°$/);
      expect(s.monthlyKwhM2).toHaveLength(12);
      expect(s.enabled).toBe(true);
      expect(s.irradiationKwhM2).toBe(Math.round(s.monthlyKwhM2.reduce((a, b) => a + b, 0)));
    }
    expect(surfaceName(0, 1, 180)).toBe("Flat roof 1");
  });

  it("keeps the enabled flag for matching faces on a re-run", () => {
    const first = surfacesFromShading(result, []);
    const south = first.find((s) => s.azimuthDeg === 180)!;
    const edited = first.map((s) => (s === south ? s : { ...s, enabled: false }));
    const again = surfacesFromShading(result, edited);
    expect(again.find((s) => s.azimuthDeg === 180)!.enabled).toBe(true);
    expect(again.find((s) => s.azimuthDeg !== 180)!.enabled).toBe(false);
  });

  it("renames a face, and a blank name goes back to the automatic one", () => {
    const first = surfacesFromShading(result, []);
    const id = first[1].id;
    const renamed = renameSurface(first, id, "  Garage   roof ");
    expect(renamed[1]).toMatchObject({ name: "Garage roof", customName: true });
    expect(renamed[0]).toBe(first[0]);
    expect(renameSurface(renamed, id, "x".repeat(200))[1].name).toHaveLength(MAX_SURFACE_NAME_LENGTH);
    const reset = renameSurface(renamed, id, "   ");
    expect(reset[1]).toMatchObject({ name: first[1].name, customName: false });
    expect(renameSurface(renamed, id, first[1].name)[1].customName).toBe(false);
  });

  it("keeps a custom name for matching faces on a re-run", () => {
    const first = surfacesFromShading(result, []);
    const south = first.find((s) => s.azimuthDeg === 180)!;
    const again = surfacesFromShading(result, renameSurface(first, south.id, "Main south roof"));
    expect(again.find((s) => s.azimuthDeg === 180)!).toMatchObject({ name: "Main south roof", customName: true });
    expect(again.find((s) => s.azimuthDeg !== 180)!.name).toMatch(/^Roof \d, N 35°$/);
  });

  it("exports monthly kWh/m² as CSV", () => {
    const csv = surfaceIrradiationCsv(surfacesFromShading(result, []));
    const lines = csv.split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[0].split(",")).toHaveLength(4 + 12 + 2);
    expect(lines[1].startsWith('"Roof')).toBe(true);
  });
});
