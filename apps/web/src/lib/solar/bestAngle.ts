// Best panel angle at a spot on the model, with its shading: which tilt and compass
// direction catch the most sun over the months you care about.
//
// 1. `measureExposure` traces, from a few points (the selected panels, or a roof face),
//    which sun positions of each month's representative day are visible and how much of
//    each part of the sky is open. That is the only ray tracing; it doesn't depend on the angle.
// 2. `planeExposure` / `sweepAngles` then work out the irradiation on any plane through those
//    points: beam × (fraction of points seeing the sun) + sky diffuse × (cosine-weighted open
//    sky in front of the plane) + ground-reflected. Same model as `shading.ts` (isotropic sky),
//    so a face's own plane gives its heat-map average.
// 3. `angleReport` picks the best plane for a set of months, how wide the near-best region is,
//    the best per month, and the best angle you can actually mount on the face.
//
// Values are plane-of-array irradiation in kWh/m², not AC energy. Pure: no three.js, no DOM.

import type { MonthSamples } from "./climate";
import type { FaceFrame } from "./panelLayout";
import { PANEL_FACINGS, axisVector, facingAxis, type PanelFacing } from "./panelMount";
import { normalOrientation, type Vec3 } from "./planarFaces";
import type { Plane } from "./pvYield";
import type { RayScene } from "./rayScene";
import { skyDirections, sunVectorScene } from "./shading";
import { DEG } from "./sunPosition";

const MONTHS = 12;
const ALL_MONTHS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

/** What a set of points sees of the sun and sky. Months are indexed 0–11 by calendar month. */
export type Exposure = {
  pointCount: number;
  northAngleDeg: number;
  /** Per calendar month: the fraction of points that see the sun, per sample of `months[m].samples`. */
  sunVisible: Float32Array[];
  /** Sky directions above the horizon (scene xyz, flat) and the fraction of points that see each. */
  skyDirs: Float64Array;
  skyOpen: Float32Array;
};

/** Traces the sun and sky from `points` (scene space, already lifted off the surface). */
export function measureExposure(
  scene: RayScene,
  points: readonly Vec3[],
  months: readonly MonthSamples[],
  northAngleDeg: number,
  skyRays = 512,
): Exposure {
  const count = points.length;
  const sunVisible: Float32Array[] = Array.from({ length: MONTHS }, () => new Float32Array(0));
  for (const ms of months) {
    const visible = new Float32Array(ms.samples.length);
    ms.samples.forEach((sample, i) => {
      if (!count) return;
      const [dx, dy, dz] = sunVectorScene(sample.sun.elevationDeg, sample.sun.azimuthDeg, northAngleDeg);
      let seen = 0;
      for (const [x, y, z] of points) if (!scene.occluded(x, y, z, dx, dy, dz)) seen += 1;
      visible[i] = seen / count;
    });
    sunVisible[ms.month] = visible;
  }

  const all = skyDirections(skyRays);
  const up: number[] = [];
  for (let i = 0; i < all.length; i += 3) if (all[i + 1] > 0) up.push(all[i], all[i + 1], all[i + 2]);
  const skyDirs = Float64Array.from(up);
  const skyOpen = new Float32Array(skyDirs.length / 3);
  for (let k = 0; k < skyOpen.length; k += 1) {
    if (!count) {
      skyOpen[k] = 1;
      continue;
    }
    const dx = skyDirs[k * 3], dy = skyDirs[k * 3 + 1], dz = skyDirs[k * 3 + 2];
    let seen = 0;
    for (const [x, y, z] of points) if (!scene.occluded(x, y, z, dx, dy, dz)) seen += 1;
    skyOpen[k] = seen / count;
  }
  return { pointCount: count, northAngleDeg, sunVisible, skyDirs, skyOpen };
}

/** Irradiation on one plane, kWh/m² per calendar month; morning = sun east of the meridian. */
export type PlaneExposure = Plane & {
  monthly: number[];
  unshadedMonthly: number[];
  morning: number[];
  afternoon: number[];
  unshadedMorning: number[];
  unshadedAfternoon: number[];
};

/** Sun samples flattened once per `months`, so sweeping many planes is a few dot products each. */
type SunTable = {
  month: Int8Array;
  /** Unit vector toward the sun, scene space. */
  dir: Float64Array;
  /** Wh/m² over the month per W/m² of DNI, DHI, GHI: hours × days. */
  weight: Float64Array;
  dni: Float64Array;
  dhi: Float64Array;
  ghi: Float64Array;
  visible: Float64Array;
  morning: Uint8Array;
};

function sunTable(exposure: Exposure, months: readonly MonthSamples[]): SunTable {
  const n = months.reduce((sum, ms) => sum + ms.samples.length, 0);
  const table: SunTable = {
    month: new Int8Array(n),
    dir: new Float64Array(n * 3),
    weight: new Float64Array(n),
    dni: new Float64Array(n),
    dhi: new Float64Array(n),
    ghi: new Float64Array(n),
    visible: new Float64Array(n),
    morning: new Uint8Array(n),
  };
  let j = 0;
  for (const ms of months) {
    const visible = exposure.sunVisible[ms.month];
    ms.samples.forEach((sample, i) => {
      const d = sunVectorScene(sample.sun.elevationDeg, sample.sun.azimuthDeg, exposure.northAngleDeg);
      table.month[j] = ms.month;
      table.dir.set(d, j * 3);
      table.weight[j] = sample.hours * ms.days;
      // A sun below the horizon (only possible at the edges of a step) gives no beam.
      table.dni[j] = sample.sun.zenithDeg < 90 ? sample.sky.dni : 0;
      table.dhi[j] = sample.sky.dhi;
      table.ghi[j] = sample.sky.ghi;
      table.visible[j] = visible?.[i] ?? 1;
      table.morning[j] = sample.sun.azimuthDeg < 180 ? 1 : 0;
      j += 1;
    });
  }
  return table;
}

/** Unit normal of a plane, scene space. */
export function planeNormalScene(plane: Plane, northAngleDeg: number): Vec3 {
  return sunVectorScene(90 - plane.tiltDeg, plane.azimuthDeg, northAngleDeg);
}

/** Cosine-weighted fraction of the sky in front of the plane that is open (1 = nothing in the way). */
function skyViewFactor(exposure: Exposure, n: Vec3): number {
  const { skyDirs, skyOpen } = exposure;
  let open = 0, total = 0;
  for (let k = 0; k < skyOpen.length; k += 1) {
    const c = skyDirs[k * 3] * n[0] + skyDirs[k * 3 + 1] * n[1] + skyDirs[k * 3 + 2] * n[2];
    if (c <= 0) continue;
    total += c;
    open += c * skyOpen[k];
  }
  return total > 0 ? open / total : 1;
}

function evaluate(exposure: Exposure, table: SunTable, plane: Plane, albedo: number, out?: { shaded: Float64Array; unshaded: Float64Array; split?: Float64Array }) {
  const n = planeNormalScene(plane, exposure.northAngleDeg);
  const cosTilt = Math.cos(plane.tiltDeg * DEG);
  const isoView = (1 + cosTilt) / 2;
  const groundView = (albedo * (1 - cosTilt)) / 2;
  const svf = skyViewFactor(exposure, n);
  const shaded = out?.shaded ?? new Float64Array(MONTHS);
  const unshaded = out?.unshaded ?? new Float64Array(MONTHS);
  shaded.fill(0);
  unshaded.fill(0);
  // split: [shaded morning, shaded afternoon, unshaded morning, unshaded afternoon] × 12
  const split = out?.split;
  split?.fill(0);
  const { dir, weight, dni, dhi, ghi, visible, month, morning } = table;
  for (let j = 0; j < weight.length; j += 1) {
    const cos = dir[j * 3] * n[0] + dir[j * 3 + 1] * n[1] + dir[j * 3 + 2] * n[2];
    const beam = cos > 0 ? dni[j] * cos : 0;
    const diffuse = dhi[j] * isoView;
    const ground = ghi[j] * groundView;
    const w = weight[j] / 1000;
    const s = (beam * visible[j] + diffuse * svf + ground) * w;
    const u = (beam + diffuse + ground) * w;
    const m = month[j];
    shaded[m] += s;
    unshaded[m] += u;
    if (split) {
      const half = morning[j] ? 0 : 1;
      split[half * MONTHS + m] += s;
      split[(2 + half) * MONTHS + m] += u;
    }
  }
  return { shaded, unshaded, split };
}

/** Irradiation on `plane` through the measured points, with the morning / afternoon split. */
export function planeExposure(exposure: Exposure, months: readonly MonthSamples[], plane: Plane, options: { albedo?: number } = {}): PlaneExposure {
  const table = sunTable(exposure, months);
  return planeFromTable(exposure, table, plane, options.albedo ?? 0.2);
}

function planeFromTable(exposure: Exposure, table: SunTable, plane: Plane, albedo: number): PlaneExposure {
  const split = new Float64Array(4 * MONTHS);
  const { shaded, unshaded } = evaluate(exposure, table, plane, albedo, { shaded: new Float64Array(MONTHS), unshaded: new Float64Array(MONTHS), split });
  const part = (k: number) => Array.from(split.subarray(k * MONTHS, (k + 1) * MONTHS));
  return {
    tiltDeg: plane.tiltDeg,
    azimuthDeg: plane.azimuthDeg,
    monthly: Array.from(shaded),
    unshadedMonthly: Array.from(unshaded),
    morning: part(0),
    afternoon: part(1),
    unshadedMorning: part(2),
    unshadedAfternoon: part(3),
  };
}

/** Irradiation on every plane of a tilt × azimuth grid. */
export type AngleGrid = {
  tilts: number[];
  azimuths: number[];
  /** kWh/m²: index = (tiltIndex × azimuths.length + azimuthIndex) × 12 + month. */
  shaded: Float32Array;
  unshaded: Float32Array;
};

export type SweepOptions = { tiltStepDeg?: number; maxTiltDeg?: number; azimuthStepDeg?: number; albedo?: number };

/** Every tilt 0…max and azimuth 0…360 in steps (defaults 5° × 5°, tilt up to 90°). */
export function sweepAngles(exposure: Exposure, months: readonly MonthSamples[], options: SweepOptions = {}): AngleGrid {
  const tiltStep = options.tiltStepDeg ?? 5;
  const maxTilt = options.maxTiltDeg ?? 90;
  const azimuthStep = options.azimuthStepDeg ?? 5;
  const tilts: number[] = [];
  for (let t = 0; t <= maxTilt + 1e-9; t += tiltStep) tilts.push(t);
  const azimuths: number[] = [];
  for (let a = 0; a < 360 - 1e-9; a += azimuthStep) azimuths.push(a);
  const table = sunTable(exposure, months);
  const albedo = options.albedo ?? 0.2;
  const shaded = new Float32Array(tilts.length * azimuths.length * MONTHS);
  const unshaded = new Float32Array(shaded.length);
  const scratch = { shaded: new Float64Array(MONTHS), unshaded: new Float64Array(MONTHS) };
  tilts.forEach((tiltDeg, ti) => {
    azimuths.forEach((azimuthDeg, ai) => {
      const base = (ti * azimuths.length + ai) * MONTHS;
      if (ti === 0 && ai > 0) {
        // Flat is flat whichever way it "faces".
        shaded.copyWithin(base, 0, MONTHS);
        unshaded.copyWithin(base, 0, MONTHS);
        return;
      }
      evaluate(exposure, table, { tiltDeg, azimuthDeg }, albedo, scratch);
      shaded.set(scratch.shaded, base);
      unshaded.set(scratch.unshaded, base);
    });
  });
  return { tilts, azimuths, shaded, unshaded };
}

// ------------------------------------------------------------------ choosing

export type Season = "year" | "winter" | "summer" | "custom";

/** Months of a season (0–11). Winter is Nov–Feb north of the equator and May–Aug south of it. */
export function seasonMonths(season: Exclude<Season, "custom">, latitude: number): number[] {
  if (season === "year") return [...ALL_MONTHS];
  const northWinter = [10, 11, 0, 1];
  const northSummer = [4, 5, 6, 7];
  const winter = season === "winter";
  return (latitude >= 0) === winter ? northWinter : northSummer;
}

/** Sum of `values` (12 months, or a grid cell at `offset`) over `months`. */
export function sumMonths(values: ArrayLike<number>, months: readonly number[], offset = 0): number {
  let sum = 0;
  for (const m of months) sum += values[offset + m];
  return sum;
}

export type AngleValue = Plane & { kwhM2: number };

/** Best cell of the grid for `months` (ties go to the lower tilt, then the first azimuth). */
export function bestInGrid(grid: AngleGrid, months: readonly number[]): AngleValue {
  let best: AngleValue = { tiltDeg: 0, azimuthDeg: 180, kwhM2: -Infinity };
  grid.tilts.forEach((tiltDeg, ti) => {
    grid.azimuths.forEach((azimuthDeg, ai) => {
      const v = sumMonths(grid.shaded, months, (ti * grid.azimuths.length + ai) * MONTHS);
      if (v > best.kwhM2 + 1e-9) best = { tiltDeg, azimuthDeg: ti === 0 ? 180 : azimuthDeg, kwhM2: v };
    });
  });
  return best;
}

/** Totals over `months` per grid cell (tilt-major, like the grid). */
export function gridTotals(grid: AngleGrid, months: readonly number[]): Float64Array {
  const out = new Float64Array(grid.tilts.length * grid.azimuths.length);
  for (let c = 0; c < out.length; c += 1) out[c] = sumMonths(grid.shaded, months, c * MONTHS);
  return out;
}

/**
 * The region within `fraction` of the best: its tilt range and the compass arc it covers
 * (clockwise from `azimuthFrom` to `azimuthTo`). `anyAzimuth` when every direction qualifies
 * at some tilt (the best is flat or nearly).
 */
export type NearBest = { fraction: number; tiltMin: number; tiltMax: number; azimuthFrom: number; azimuthTo: number; anyAzimuth: boolean; cells: Uint8Array };

export function nearBest(grid: AngleGrid, totals: Float64Array, bestKwh: number, fraction = 0.97): NearBest {
  const cells = new Uint8Array(totals.length);
  let tiltMin = Infinity, tiltMax = -Infinity;
  const hit = new Uint8Array(grid.azimuths.length);
  const threshold = bestKwh * fraction - 1e-9;
  grid.tilts.forEach((tilt, ti) => {
    grid.azimuths.forEach((_, ai) => {
      const c = ti * grid.azimuths.length + ai;
      if (totals[c] < threshold) return;
      cells[c] = 1;
      tiltMin = Math.min(tiltMin, tilt);
      tiltMax = Math.max(tiltMax, tilt);
      if (ti > 0) hit[ai] = 1;
    });
  });
  if (!Number.isFinite(tiltMin)) tiltMin = tiltMax = 0;
  // The arc is the complement of the largest run of azimuths that never qualify.
  const n = hit.length;
  if (hit.every(Boolean) || !hit.some(Boolean)) {
    return { fraction, tiltMin, tiltMax, azimuthFrom: 0, azimuthTo: 360, anyAzimuth: true, cells };
  }
  let bestGapStart = 0, bestGapLength = 0;
  for (let start = 0; start < n; start += 1) {
    if (hit[start] || !hit[(start - 1 + n) % n]) continue;
    let length = 0;
    while (length < n && !hit[(start + length) % n]) length += 1;
    if (length > bestGapLength) {
      bestGapLength = length;
      bestGapStart = start;
    }
  }
  const from = grid.azimuths[(bestGapStart + bestGapLength) % n];
  const to = grid.azimuths[(bestGapStart - 1 + n) % n];
  return { fraction, tiltMin, tiltMax, azimuthFrom: from, azimuthTo: to, anyAzimuth: false, cells };
}

// ------------------------------------------------------------------ mounting

/** A way to mount a panel on a face (tilt on a frame, leaning one way) and the plane it gives. */
export type MountOption = Plane & { facing: PanelFacing; frameTiltDeg: number };

/**
 * Every mount the Place panels tools can make on a face: tilt on frame 0…max in steps, for
 * each facing that leads to a different axis. The panel's top leans toward its facing axis.
 */
export function mountOptions(frame: FaceFrame, latitude: number, northAngleDeg: number, maxFrameTiltDeg = 60, stepDeg = 5): MountOption[] {
  const base = normalOrientation(frame.normal, northAngleDeg);
  const out: MountOption[] = [{ facing: "downslope", frameTiltDeg: 0, tiltDeg: base.tiltDeg, azimuthDeg: base.azimuthDeg }];
  const seen = new Set<string>();
  for (const facing of PANEL_FACINGS) {
    const axis = facingAxis(frame, facing, latitude, northAngleDeg);
    const key = `${axis.axis}${axis.sign}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const t = axisVector(frame, axis);
    for (let frameTiltDeg = stepDeg; frameTiltDeg <= maxFrameTiltDeg + 1e-9; frameTiltDeg += stepDeg) {
      const c = Math.cos(frameTiltDeg * DEG), s = Math.sin(frameTiltDeg * DEG);
      const n: Vec3 = [c * frame.normal[0] + s * t[0], c * frame.normal[1] + s * t[1], c * frame.normal[2] + s * t[2]];
      const { tiltDeg, azimuthDeg } = normalOrientation(n, northAngleDeg);
      out.push({ facing, frameTiltDeg, tiltDeg, azimuthDeg });
    }
  }
  return out;
}

// ------------------------------------------------------------------ report

export type MonthBest = AngleValue & { month: number; atChosenKwhM2: number; flatKwhM2: number };

export type AngleReport = {
  months: number[];
  /** Best for the chosen months; `annualKwhM2` = what it gives over the whole year. */
  best: AngleValue & { annualKwhM2: number };
  /** Best for the whole year (same as `best` when the chosen months are the year). */
  bestYear: AngleValue;
  near: NearBest;
  /** Lying flat, for comparison. */
  flat: { kwhM2: number; annualKwhM2: number };
  /** The panels' (or face's) present angle, when given. */
  current: (AngleValue & { annualKwhM2: number }) | null;
  /** Best mount the Place panels tools can make on the face, when mount options are given. */
  mount: (MountOption & { kwhM2: number; annualKwhM2: number }) | null;
  /** At the best plane over the chosen months: sun before / after solar noon, shaded and with nothing in the way. */
  split: { morning: number; afternoon: number; unshadedMorning: number; unshadedAfternoon: number };
  /** Shaded ÷ unshaded at the best plane over the chosen months (1 = nothing in the way). */
  openShare: number;
  byMonth: MonthBest[];
  /** For a season: how much more the seasonal best gives in those months than the year's best, and what it costs over the year (both %). */
  seasonGainPct: number;
  annualCostPct: number;
};

export type ReportInput = {
  exposure: Exposure;
  months: readonly MonthSamples[];
  grid: AngleGrid;
  /** Months to optimise for (0–11). */
  chosen: readonly number[];
  current?: Plane | null;
  mounts?: readonly MountOption[];
  albedo?: number;
};

export function angleReport({ exposure, months, grid, chosen, current, mounts, albedo = 0.2 }: ReportInput): AngleReport {
  const chosenMonths = chosen.length ? [...new Set(chosen)].sort((a, b) => a - b) : [...ALL_MONTHS];
  const table = sunTable(exposure, months);
  const at = (plane: Plane) => planeFromTable(exposure, table, plane, albedo);

  const best = bestInGrid(grid, chosenMonths);
  const bestYear = bestInGrid(grid, ALL_MONTHS);
  const totals = gridTotals(grid, chosenMonths);
  const bestPlane = at(best);
  const flatPlane = at({ tiltDeg: 0, azimuthDeg: 180 });
  const sum = (values: number[]) => sumMonths(values, chosenMonths);
  const year = (values: number[]) => sumMonths(values, ALL_MONTHS);

  let currentValue: AngleReport["current"] = null;
  if (current) {
    const plane = at(current);
    currentValue = { tiltDeg: current.tiltDeg, azimuthDeg: current.azimuthDeg, kwhM2: sum(plane.monthly), annualKwhM2: year(plane.monthly) };
  }

  let mount: AngleReport["mount"] = null;
  for (const option of mounts ?? []) {
    const plane = at(option);
    const kwhM2 = sum(plane.monthly);
    if (!mount || kwhM2 > mount.kwhM2 + 1e-9) mount = { ...option, kwhM2, annualKwhM2: year(plane.monthly) };
  }

  const bestYearInChosen = sumMonths(at(bestYear).monthly, chosenMonths);
  const bestAnnual = year(bestPlane.monthly);
  const chosenAt = bestPlane.monthly;
  const byMonth = ALL_MONTHS.map((month) => ({ month, ...bestInGrid(grid, [month]), atChosenKwhM2: chosenAt[month], flatKwhM2: flatPlane.monthly[month] }));
  const open = sum(bestPlane.unshadedMonthly);

  return {
    months: chosenMonths,
    best: { ...best, annualKwhM2: bestAnnual },
    bestYear,
    near: nearBest(grid, totals, best.kwhM2),
    flat: { kwhM2: sum(flatPlane.monthly), annualKwhM2: year(flatPlane.monthly) },
    current: currentValue,
    mount,
    split: {
      morning: sum(bestPlane.morning),
      afternoon: sum(bestPlane.afternoon),
      unshadedMorning: sum(bestPlane.unshadedMorning),
      unshadedAfternoon: sum(bestPlane.unshadedAfternoon),
    },
    openShare: open > 0 ? best.kwhM2 / open : 1,
    byMonth,
    seasonGainPct: bestYearInChosen > 0 ? (best.kwhM2 / bestYearInChosen - 1) * 100 : 0,
    annualCostPct: bestYear.kwhM2 > 0 ? (1 - bestAnnual / bestYear.kwhM2) * 100 : 0,
  };
}
