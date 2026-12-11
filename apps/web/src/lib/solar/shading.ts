// Shading analysis of roof faces: spreads a grid of sample points over each face,
// raycasts every sun position of a representative day per month (and a fixed set
// of sky directions) against the whole scene, and adds up the irradiation per point.
//
// Pure: no three.js and no DOM, so it runs in `workers/solarShading.worker.ts` and in tests.
//
// Per point and month: beam × (sun visible) + sky diffuse × sky view factor + ground-reflected.
// With nothing in the way this equals `planeIrradiationByMonth` for the face's plane.

import type { MonthSamples } from "./climate";
import { planeOfArrayIrradiance, type SkyModel } from "./irradiance";
import { findRoofFaces, type PlanarFace, type PlanarFaceOptions, type RoofFaceOptions, type Vec3 } from "./planarFaces";
import { buildRayScene } from "./rayScene";
import { DEG } from "./sunPosition";

export type FaceGrid = {
  /** Plane origin (the face centroid) and in-plane unit axes: u runs along the slope's contour, v up the slope. */
  origin: Vec3;
  u: Vec3;
  v: Vec3;
  normal: Vec3;
  /** Corner of cell (0, 0) in plane coordinates, model units. */
  u0: number;
  v0: number;
  /** Cell edge, model units. */
  cellSize: number;
  cols: number;
  rows: number;
  /** 1 where the cell holds a sample point on the face. Row-major: index = row × cols + col. */
  inside: Uint8Array;
  /** Sample point per inside cell (xyz, model units, lifted off the face); 0 elsewhere. */
  points: Float64Array;
};

export type FaceShading = {
  face: PlanarFace;
  grid: FaceGrid;
  /** The face's own triangles (flat xyz), for drawing the heat map over it. */
  positions: Float32Array;
  /** kWh/m² per month per cell: index = cell × 12 + month. 0 for outside cells. */
  cellMonthly: Float32Array;
  /** Face average, kWh/m² per month. */
  monthly: number[];
  /** Same plane with nothing in the way, kWh/m² per month. */
  unshadedMonthly: number[];
  annualKwhM2: number;
  unshadedAnnualKwhM2: number;
  /** 0–100. */
  shadingLossPct: number;
  /** Average fraction of the face's sky that is open, 0–1. */
  skyViewFactor: number;
  sampleCount: number;
};

export type ShadingOptions = PlanarFaceOptions & RoofFaceOptions & {
  /** Sample spacing on each face, metres. Default 0.5. */
  cellSizeM?: number;
  /** Most sample points per face; the spacing grows to fit. Default 2500. */
  maxCellsPerFace?: number;
  /** How far points sit off the face, metres. Default 0.02. */
  liftM?: number;
  /** Sky directions on the whole sphere (about a quarter are used per face). Default 256. */
  skyRays?: number;
  albedo?: number;
  skyModel?: SkyModel;
};

export type ShadingResult = {
  faces: FaceShading[];
  /** Milliseconds spent. */
  elapsedMs: number;
  rayCount: number;
};

const MONTHS = 12;

/**
 * Finds the roof faces of `positions` and analyses each one.
 * `months` comes from `yearSkySamples(climate, ...)`.
 */
export function analyseRoofShading(
  positions: ArrayLike<number>,
  months: MonthSamples[],
  options: ShadingOptions = {},
  onProgress?: (fraction: number) => void,
): ShadingResult {
  const faces = findRoofFaces(positions, options);
  return analyseFaces(positions, faces, months, options, onProgress);
}

/** Analyses the given faces of `positions` (from `findPlanarFaces` / `findRoofFaces` on the same array). */
export function analyseFaces(
  positions: ArrayLike<number>,
  faces: PlanarFace[],
  months: MonthSamples[],
  options: ShadingOptions = {},
  onProgress?: (fraction: number) => void,
): ShadingResult {
  const started = Date.now();
  const metresPerUnit = options.metresPerUnit ?? 1;
  const northAngleDeg = options.northAngleDeg ?? 0;
  const scene = buildRayScene(positions);
  const sky = skyDirections(options.skyRays ?? 256);
  const sunDirs = months.map((ms) => ms.samples.map((s) => sunVectorScene(s.sun.elevationDeg, s.sun.azimuthDeg, northAngleDeg)));
  let rayCount = 0;

  const grids = faces.map((face) => buildFaceGrid(positions, face, {
    cellSize: (options.cellSizeM ?? 0.5) / metresPerUnit,
    maxCells: options.maxCellsPerFace ?? 2500,
    lift: (options.liftM ?? 0.02) / metresPerUnit,
  }));
  const totalPoints = grids.reduce((sum, grid) => sum + countInside(grid), 0) || 1;
  let donePoints = 0;

  const results = faces.map((face, faceIndex) => {
    const grid = grids[faceIndex];
    const plane = { tiltDeg: face.tiltDeg, azimuthDeg: face.azimuthDeg };

    // Per month: beam energy per sun sample (Wh/m² over the month), and the sky and ground totals.
    const beam: Float64Array[] = [];
    const skyTotal = new Float64Array(MONTHS);
    const groundTotal = new Float64Array(MONTHS);
    const unshadedMonthly = new Array<number>(MONTHS).fill(0);
    months.forEach((ms, m) => {
      const energies = new Float64Array(ms.samples.length);
      ms.samples.forEach((s, i) => {
        const poa = planeOfArrayIrradiance(s.sun, s.sky, plane, { albedo: options.albedo, skyModel: options.skyModel, dayOfYear: ms.dayOfYear });
        const scale = s.hours * ms.days;
        energies[i] = poa.beam * scale;
        skyTotal[m] += poa.skyDiffuse * scale;
        groundTotal[m] += poa.ground * scale;
      });
      beam[m] = energies;
      unshadedMonthly[ms.month] = (energies.reduce((a, b) => a + b, 0) + skyTotal[m] + groundTotal[m]) / 1000;
    });

    // Sky directions this face can see (in front of it and above the horizon), cosine-weighted.
    const [nx, ny, nz] = face.normal;
    const skyIdx: number[] = [];
    const skyWeight: number[] = [];
    for (let i = 0; i < sky.length; i += 3) {
      const cos = sky[i] * nx + sky[i + 1] * ny + sky[i + 2] * nz;
      if (cos > 0 && sky[i + 1] > 0) {
        skyIdx.push(i);
        skyWeight.push(cos);
      }
    }
    const skyWeightSum = skyWeight.reduce((a, b) => a + b, 0) || 1;

    const cells = grid.cols * grid.rows;
    const cellMonthly = new Float32Array(cells * MONTHS);
    const monthlySum = new Float64Array(MONTHS);
    let svfSum = 0;
    let sampleCount = 0;

    for (let cell = 0; cell < cells; cell += 1) {
      if (!grid.inside[cell]) continue;
      const px = grid.points[cell * 3], py = grid.points[cell * 3 + 1], pz = grid.points[cell * 3 + 2];

      let open = 0;
      for (let k = 0; k < skyIdx.length; k += 1) {
        const i = skyIdx[k];
        if (!scene.occluded(px, py, pz, sky[i], sky[i + 1], sky[i + 2])) open += skyWeight[k];
      }
      rayCount += skyIdx.length;
      const svf = open / skyWeightSum;
      svfSum += svf;

      for (let m = 0; m < months.length; m += 1) {
        const energies = beam[m];
        const dirs = sunDirs[m];
        let wh = skyTotal[m] * svf + groundTotal[m];
        for (let i = 0; i < energies.length; i += 1) {
          if (energies[i] <= 0) continue;
          const d = dirs[i];
          rayCount += 1;
          if (!scene.occluded(px, py, pz, d[0], d[1], d[2])) wh += energies[i];
        }
        const kwh = wh / 1000;
        cellMonthly[cell * MONTHS + months[m].month] = kwh;
        monthlySum[months[m].month] += kwh;
      }
      sampleCount += 1;
      donePoints += 1;
      if (onProgress && donePoints % 25 === 0) onProgress(donePoints / totalPoints);
    }

    const monthly = Array.from(monthlySum, (sum) => (sampleCount ? sum / sampleCount : 0));
    const annualKwhM2 = monthly.reduce((a, b) => a + b, 0);
    const unshadedAnnualKwhM2 = unshadedMonthly.reduce((a, b) => a + b, 0);
    return {
      face,
      grid,
      positions: faceTrianglePositions(positions, face),
      cellMonthly,
      monthly,
      unshadedMonthly,
      annualKwhM2,
      unshadedAnnualKwhM2,
      shadingLossPct: unshadedAnnualKwhM2 > 0 ? Math.max(0, (1 - annualKwhM2 / unshadedAnnualKwhM2) * 100) : 0,
      skyViewFactor: sampleCount ? svfSum / sampleCount : 1,
      sampleCount,
    } satisfies FaceShading;
  });

  onProgress?.(1);
  return { faces: results, elapsedMs: Date.now() - started, rayCount };
}

/** Unit vector toward the sun in scene space; same convention as `sunDirectionScene`. */
export function sunVectorScene(elevationDeg: number, azimuthDeg: number, northAngleDeg: number): Vec3 {
  const alt = elevationDeg * DEG;
  const bearing = (azimuthDeg + northAngleDeg) * DEG;
  return [Math.cos(alt) * Math.sin(bearing), Math.sin(alt), -Math.cos(alt) * Math.cos(bearing)];
}

/** Evenly spread unit vectors over the whole sphere (Fibonacci lattice), flat xyz. */
export function skyDirections(count: number): Float64Array {
  const out = new Float64Array(count * 3);
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i += 1) {
    const y = 1 - ((i + 0.5) / count) * 2;
    const r = Math.sqrt(1 - y * y);
    const phi = i * golden;
    out[i * 3] = Math.cos(phi) * r;
    out[i * 3 + 1] = y;
    out[i * 3 + 2] = Math.sin(phi) * r;
  }
  return out;
}

/** In-plane axes for a face: u level (along the contour), v up the slope; for a flat face u = +X, v = −Z. */
export function faceAxes(normal: Vec3): { u: Vec3; v: Vec3 } {
  const [nx, ny, nz] = normal;
  // u = up × n, unless the face is (nearly) flat.
  let ux = nz, uy = 0, uz = -nx;
  let length = Math.hypot(ux, uz);
  if (length < 1e-6) {
    ux = 1; uy = 0; uz = 0; length = 1;
  }
  ux /= length; uz /= length;
  const v: Vec3 = [ny * uz - nz * uy, nz * ux - nx * uz, nx * uy - ny * ux];
  return { u: [ux, uy, uz], v };
}

/** Grid of sample points over a face. Sizes are model units. */
export function buildFaceGrid(
  positions: ArrayLike<number>,
  face: PlanarFace,
  { cellSize, maxCells = 2500, lift = 0 }: { cellSize: number; maxCells?: number; lift?: number },
): FaceGrid {
  const origin = face.centroid;
  const normal = face.normal;
  const { u, v } = faceAxes(normal);
  const project = (o: number): [number, number] => {
    const x = positions[o] - origin[0], y = positions[o + 1] - origin[1], z = positions[o + 2] - origin[2];
    return [x * u[0] + y * u[1] + z * u[2], x * v[0] + y * v[1] + z * v[2]];
  };

  const tris2d = face.triangles.map((t) => [project(t * 9), project(t * 9 + 3), project(t * 9 + 6)]);
  let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
  for (const corners of tris2d) {
    for (const [a, b] of corners) {
      uMin = Math.min(uMin, a); uMax = Math.max(uMax, a);
      vMin = Math.min(vMin, b); vMax = Math.max(vMax, b);
    }
  }
  const width = Math.max(uMax - uMin, 1e-9);
  const height = Math.max(vMax - vMin, 1e-9);
  let size = cellSize;
  if ((width / size) * (height / size) > maxCells) size = Math.sqrt((width * height) / maxCells);
  const cols = Math.max(1, Math.ceil(width / size));
  const rows = Math.max(1, Math.ceil(height / size));
  // Centre the grid on the face so edge cells are trimmed evenly.
  const u0 = uMin - (cols * size - width) / 2;
  const v0 = vMin - (rows * size - height) / 2;

  const inside = new Uint8Array(cols * rows);
  const points = new Float64Array(cols * rows * 3);
  const place = (cell: number, a: number, b: number) => {
    inside[cell] = 1;
    points[cell * 3] = origin[0] + u[0] * a + v[0] * b + normal[0] * lift;
    points[cell * 3 + 1] = origin[1] + u[1] * a + v[1] * b + normal[1] * lift;
    points[cell * 3 + 2] = origin[2] + u[2] * a + v[2] * b + normal[2] * lift;
  };
  const cellOf = (a: number, b: number) => {
    const col = Math.min(cols - 1, Math.max(0, Math.floor((a - u0) / size)));
    const row = Math.min(rows - 1, Math.max(0, Math.floor((b - v0) / size)));
    return row * cols + col;
  };

  for (const [[ax, ay], [bx, by], [cx, cy]] of tris2d) {
    const c0 = Math.max(0, Math.floor((Math.min(ax, bx, cx) - u0) / size));
    const c1 = Math.min(cols - 1, Math.floor((Math.max(ax, bx, cx) - u0) / size));
    const r0 = Math.max(0, Math.floor((Math.min(ay, by, cy) - v0) / size));
    const r1 = Math.min(rows - 1, Math.floor((Math.max(ay, by, cy) - v0) / size));
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (area === 0) continue;
    for (let row = r0; row <= r1; row += 1) {
      for (let col = c0; col <= c1; col += 1) {
        const cell = row * cols + col;
        if (inside[cell]) continue;
        const pa = u0 + (col + 0.5) * size;
        const pb = v0 + (row + 0.5) * size;
        const w0 = ((bx - pa) * (cy - pb) - (cx - pa) * (by - pb)) / area;
        const w1 = ((cx - pa) * (ay - pb) - (ax - pa) * (cy - pb)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 >= -1e-9 && w1 >= -1e-9 && w2 >= -1e-9) place(cell, pa, pb);
      }
    }
  }
  // Thin slivers no cell centre lands on still get a point at their triangles' centres.
  for (const [[ax, ay], [bx, by], [cx, cy]] of tris2d) {
    const a = (ax + bx + cx) / 3, b = (ay + by + cy) / 3;
    const cell = cellOf(a, b);
    if (!inside[cell]) place(cell, a, b);
  }

  return { origin, u, v, normal, u0, v0, cellSize: size, cols, rows, inside, points };
}

function countInside(grid: FaceGrid) {
  let n = 0;
  for (let i = 0; i < grid.inside.length; i += 1) n += grid.inside[i];
  return n;
}

function faceTrianglePositions(positions: ArrayLike<number>, face: PlanarFace): Float32Array {
  const out = new Float32Array(face.triangles.length * 9);
  face.triangles.forEach((t, i) => {
    for (let k = 0; k < 9; k += 1) out[i * 9 + k] = positions[t * 9 + k];
  });
  return out;
}

/** Per-cell value for the heat map: one month (0–11) or the whole year (null). */
export function cellValues(shading: FaceShading, month: number | null): Float32Array {
  const cells = shading.grid.cols * shading.grid.rows;
  const out = new Float32Array(cells);
  for (let cell = 0; cell < cells; cell += 1) {
    if (!shading.grid.inside[cell]) continue;
    if (month != null) {
      out[cell] = shading.cellMonthly[cell * MONTHS + month];
    } else {
      let sum = 0;
      for (let m = 0; m < MONTHS; m += 1) sum += shading.cellMonthly[cell * MONTHS + m];
      out[cell] = sum;
    }
  }
  return out;
}

/** Range of inside-cell values across several faces, for one shared colour scale. */
export function valueRange(values: { grid: FaceGrid; values: Float32Array }[]): { min: number; max: number } {
  let min = Infinity, max = -Infinity;
  for (const { grid, values: v } of values) {
    for (let i = 0; i < v.length; i += 1) {
      if (!grid.inside[i]) continue;
      if (v[i] < min) min = v[i];
      if (v[i] > max) max = v[i];
    }
  }
  return Number.isFinite(min) ? { min, max } : { min: 0, max: 0 };
}

