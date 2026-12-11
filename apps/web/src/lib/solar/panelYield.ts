// Yield of the placed panels. Each panel is a `box` (or tilted `wedge`) shape tagged
// `solarPanel`; its own tilt and azimuth give its unshaded output (`pvYield`, with the
// panel type's power and temperature coefficient). Each month is then scaled by the
// panel's shading factor: traced from points on the panel's own top for its own plane
// (`tracedShadingFactors`, so a tilted panel facing away from the shade gets the credit),
// or, when no traced factors are given, the shaded ÷ unshaded irradiation of the roof
// analysis cells under it. Pure: no three.js.

import type { WorkplaneShape } from "@/types/sketchforge";
import { measureExposure, planeExposure } from "./bestAngle";
import type { MonthSamples } from "./climate";
import { findPanelType, type PanelType } from "./panelTypes";
import { faceOutline, frameOf, heightAbovePlane, panelPose, pointInOutline, poseRectOnFrame, rectContains, toPlane, type FaceOutline, type PanelPose, type PanelRect } from "./panelLayout";
import type { Vec3 } from "./planarFaces";
import { pvYield } from "./pvYield";
import type { RayScene } from "./rayScene";
import type { FaceShading } from "./shading";
import { compassPoint } from "./surfaces";
import { MONTH_NAMES } from "./sunView";

const MONTHS = 12;

export type PlacedPanel = PanelPose & { id: string; panelTypeId: string };

export function isSolarPanel(shape: WorkplaneShape): boolean {
  return Boolean(shape.solarPanel);
}

/**
 * True when every selected id is a placed panel. The viewport then hides the handles that tip
 * a shape on its X and Z axes: a box tipped about its centre sinks an edge into the roof, and
 * the shading trace counts that as shade. Tilt panels with the Place Panels mount instead.
 */
export function onlySolarPanelsSelected(shapes: readonly WorkplaneShape[], selectedIds: readonly string[]): boolean {
  if (selectedIds.length === 0) return false;
  const byId = new Map(shapes.map((shape) => [shape.id, shape]));
  return selectedIds.every((id) => Boolean(byId.get(id)?.solarPanel));
}

/** Every visible panel shape (top level only), with its pose. */
export function placedPanels(shapes: readonly WorkplaneShape[], northAngleDeg = 0): PlacedPanel[] {
  return shapes
    .filter((shape) => shape.solarPanel && !shape.hidden)
    .map((shape) => ({ ...panelPose(shape, northAngleDeg), id: shape.id, panelTypeId: shape.solarPanel!.panelTypeId }));
}

/** A face's outline, built once per analysis. */
export type AnalysedFace = { shading: FaceShading; outline: FaceOutline };

export function analysedFaces(faces: readonly FaceShading[]): AnalysedFace[] {
  return faces.map((shading) => ({ shading, outline: faceOutline(frameOf(shading.grid), shading.positions) }));
}

/** Panels lying flat on a face are within this angle of its normal. */
const PARALLEL_COS = Math.cos((5 * Math.PI) / 180);

/**
 * Index of the face the panel sits on: the middle of its underside must lie over the face
 * and at most `maxHeight` above it (a little below is allowed). Faces parallel to the
 * panel's underside come first, so a panel beside a valley isn't given to the neighbouring
 * slope (a wedge-mounted panel is matched by its base, not its tilted top); any face under
 * it counts after that (a box tilted by hand). Nearest wins; -1 if none.
 */
export function panelFaceIndex(panel: PanelPose, faces: readonly AnalysedFace[], maxHeight: number): number {
  let best = -1;
  let bestScore = Infinity;
  faces.forEach(({ outline }, index) => {
    // The panel's underside, so a tall tilt frame still counts as on the roof.
    const height = heightAbovePlane(outline.frame, panel.baseCentre);
    if (height < -maxHeight * 0.1 || height > maxHeight) return;
    const [a, b] = toPlane(outline.frame, panel.baseCentre);
    const margin = Math.max(outline.max[0] - outline.min[0], outline.max[1] - outline.min[1]) * 1e-3;
    if (!pointInOutline(outline, a, b, margin)) return;
    const n = outline.frame.normal;
    const base = panel.baseNormal;
    const parallel = base[0] * n[0] + base[1] * n[1] + base[2] * n[2] >= PARALLEL_COS;
    const score = Math.abs(height) + (parallel ? 0 : maxHeight * 2);
    if (score < bestScore) {
      bestScore = score;
      best = index;
    }
  });
  return best;
}

/**
 * Shaded ÷ unshaded irradiation per month for the face cells under `rect` (cell centres
 * inside it). A panel smaller than a cell uses the cell under its centre. 1 where the
 * face gets nothing unshaded.
 */
export function rectShadingFactors(shading: FaceShading, rect: PanelRect): number[] {
  const { grid, cellMonthly, unshadedMonthly } = shading;
  const sums = new Float64Array(MONTHS);
  let count = 0;
  const add = (cell: number) => {
    for (let m = 0; m < MONTHS; m += 1) sums[m] += cellMonthly[cell * MONTHS + m];
    count += 1;
  };
  const col0 = Math.max(0, Math.floor((rect.cu - rect.w / 2 - grid.u0) / grid.cellSize));
  const col1 = Math.min(grid.cols - 1, Math.floor((rect.cu + rect.w / 2 - grid.u0) / grid.cellSize));
  const row0 = Math.max(0, Math.floor((rect.cv - rect.h / 2 - grid.v0) / grid.cellSize));
  const row1 = Math.min(grid.rows - 1, Math.floor((rect.cv + rect.h / 2 - grid.v0) / grid.cellSize));
  for (let row = row0; row <= row1; row += 1) {
    for (let col = col0; col <= col1; col += 1) {
      const cell = row * grid.cols + col;
      if (!grid.inside[cell]) continue;
      if (rectContains(rect, grid.u0 + (col + 0.5) * grid.cellSize, grid.v0 + (row + 0.5) * grid.cellSize)) add(cell);
    }
  }
  if (count === 0) {
    const cell = nearestInsideCell(shading, rect.cu, rect.cv);
    if (cell >= 0) add(cell);
  }
  return Array.from({ length: MONTHS }, (_, m) => {
    if (count === 0 || !(unshadedMonthly[m] > 0)) return 1;
    return Math.max(0, Math.min(1, sums[m] / count / unshadedMonthly[m]));
  });
}

/** How far above a panel's top its shading is traced from, metres. */
export const PANEL_SHADING_LIFT_M = 0.05;

/**
 * Points on a panel's top to trace its shading from: the middle and four points at ±30 % of
 * each side, lifted a little off the surface. For a wedge the points follow the sloped top.
 */
export function panelSamplePoints(pose: PanelPose, metresPerUnit: number): Vec3[] {
  const n = pose.normal;
  const lift = PANEL_SHADING_LIFT_M / metresPerUnit;
  // In-plane directions over the footprint's x and z, scaled so a step covers the same footprint.
  const along = (axis: Vec3, half: number): Vec3 => {
    const d = axis[0] * n[0] + axis[1] * n[1] + axis[2] * n[2];
    const t: Vec3 = [axis[0] - d * n[0], axis[1] - d * n[1], axis[2] - d * n[2]];
    const length = Math.hypot(t[0], t[1], t[2]);
    if (length < 1e-9) return [0, 0, 0];
    const cos = (t[0] * axis[0] + t[1] * axis[1] + t[2] * axis[2]) / length;
    const scale = (half * 0.6) / Math.max(1e-6, cos) / length;
    return [t[0] * scale, t[1] * scale, t[2] * scale];
  };
  const a = along(pose.x, pose.width / 2);
  const b = along(pose.z, pose.depth / 2);
  const c: Vec3 = [pose.centre[0] + n[0] * lift, pose.centre[1] + n[1] * lift, pose.centre[2] + n[2] * lift];
  const at = (i: number, j: number): Vec3 => [c[0] + a[0] * i + b[0] * j, c[1] + a[1] * i + b[1] * j, c[2] + a[2] * i + b[2] * j];
  return [c, at(-1, -1), at(1, -1), at(-1, 1), at(1, 1)];
}

/**
 * Shaded ÷ unshaded irradiation per month on the panel's own plane, traced from points on its
 * top against `scene` (which should leave the panels out). 1 where the plane gets nothing.
 */
export function tracedShadingFactors(
  scene: RayScene,
  pose: PanelPose,
  months: readonly MonthSamples[],
  northAngleDeg: number,
  metresPerUnit: number,
  skyRays = 256,
): number[] {
  const exposure = measureExposure(scene, panelSamplePoints(pose, metresPerUnit), months, northAngleDeg, skyRays);
  const plane = planeExposure(exposure, months, { tiltDeg: pose.tiltDeg, azimuthDeg: pose.azimuthDeg });
  return plane.monthly.map((shaded, m) => (plane.unshadedMonthly[m] > 0 ? Math.max(0, Math.min(1, shaded / plane.unshadedMonthly[m])) : 1));
}

function nearestInsideCell(shading: FaceShading, a: number, b: number) {
  const { grid } = shading;
  let best = -1;
  let bestDistance = Infinity;
  for (let cell = 0; cell < grid.inside.length; cell += 1) {
    if (!grid.inside[cell]) continue;
    const col = cell % grid.cols;
    const row = Math.floor(cell / grid.cols);
    const distance = Math.hypot(grid.u0 + (col + 0.5) * grid.cellSize - a, grid.v0 + (row + 0.5) * grid.cellSize - b);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = cell;
    }
  }
  return best;
}

export type PanelYield = {
  id: string;
  panelTypeId: string;
  /** Index into the analysed faces, or -1 when the panel isn't over an analysed face. */
  faceIndex: number;
  tiltDeg: number;
  azimuthDeg: number;
  kWp: number;
  monthlyKwh: number[];
  unshadedMonthlyKwh: number[];
};

export type ArrayGroup = {
  /** "face-<index>" or "free-<tilt>-<azimuth>". */
  key: string;
  faceIndex: number;
  tiltDeg: number;
  azimuthDeg: number;
  panelCount: number;
  kWp: number;
  /** Panel type id → count. */
  types: Map<string, number>;
  monthlyKwh: number[];
  unshadedMonthlyKwh: number[];
  annualKwh: number;
  specificYield: number;
  shadingLossPct: number;
};

export type ArrayYield = {
  panelCount: number;
  kWp: number;
  monthlyKwh: number[];
  unshadedMonthlyKwh: number[];
  annualKwh: number;
  unshadedAnnualKwh: number;
  /** kWh per kWp per year. */
  specificYield: number;
  /** 0–100, of the energy the same panels would make with nothing in the way. */
  shadingLossPct: number;
  /** Panels not over an analysed face (grouped by their own angle). */
  unmatchedCount: number;
  /** Panels with no shading at all: neither traced factors nor an analysed face under them. */
  unshadedCount: number;
  /** Panels whose type is missing from the library (left out). */
  unknownTypeCount: number;
  groups: ArrayGroup[];
  panels: PanelYield[];
};

export type ArrayYieldOptions = {
  metresPerUnit: number;
  /** Highest a panel's centre may sit above a face and still count as on it, metres. Default 1.5. */
  maxHeightM?: number;
  systemLoss?: number;
  /**
   * Per-month shading factors traced for each panel's own plane, by panel id
   * (`tracedShadingFactors`). A panel without one falls back to the face cells under it,
   * and is unshaded off the analysed faces.
   */
  panelShading?: ReadonlyMap<string, readonly number[]>;
};

/** Yield of every placed panel, grouped by the face it sits on (or by orientation, off the analysed faces). */
export function arrayYield(
  panels: readonly PlacedPanel[],
  library: readonly PanelType[],
  months: readonly MonthSamples[],
  faces: readonly AnalysedFace[],
  options: ArrayYieldOptions,
): ArrayYield {
  const maxHeight = (options.maxHeightM ?? 1.5) / options.metresPerUnit;
  const specificCache = new Map<string, number[]>();
  const specific = (tiltDeg: number, azimuthDeg: number, tempCoefficient: number) => {
    const tilt = Math.round(tiltDeg * 2) / 2;
    const azimuth = tilt === 0 ? 180 : Math.round(azimuthDeg * 2) / 2;
    const key = `${tilt}|${azimuth}|${tempCoefficient}`;
    let cached = specificCache.get(key);
    if (!cached) {
      const result = pvYield(months as MonthSamples[], { tiltDeg: tilt, azimuthDeg: azimuth }, { kWp: 1, tempCoeffPerC: tempCoefficient / 100, systemLoss: options.systemLoss });
      cached = monthArray(result.months.map((m) => [m.month, m.specificKwhPerKwp]));
      specificCache.set(key, cached);
    }
    return cached;
  };

  let unknownTypeCount = 0;
  const results: PanelYield[] = [];
  let unshadedCount = 0;
  for (const panel of panels) {
    const type = findPanelType(library, panel.panelTypeId);
    if (!type) {
      unknownTypeCount += 1;
      continue;
    }
    const kWp = type.wattsPeak / 1000;
    const perKwp = specific(panel.tiltDeg, panel.azimuthDeg, type.tempCoefficient);
    const faceIndex = panelFaceIndex(panel, faces, maxHeight);
    const factors = options.panelShading?.get(panel.id) ?? (faceIndex >= 0 ? rectShadingFactors(faces[faceIndex].shading, poseRectOnFrame(faces[faceIndex].outline.frame, panel)) : null);
    const unshadedMonthlyKwh = perKwp.map((value) => value * kWp);
    if (!factors) unshadedCount += 1;
    results.push({
      id: panel.id,
      panelTypeId: panel.panelTypeId,
      faceIndex,
      tiltDeg: panel.tiltDeg,
      azimuthDeg: panel.azimuthDeg,
      kWp,
      unshadedMonthlyKwh,
      monthlyKwh: factors ? unshadedMonthlyKwh.map((value, m) => value * factors[m]) : unshadedMonthlyKwh,
    });
  }

  const groups = new Map<string, ArrayGroup>();
  for (const panel of results) {
    const key = panel.faceIndex >= 0 ? `face-${panel.faceIndex}` : `free-${Math.round(panel.tiltDeg)}-${Math.round(panel.tiltDeg) === 0 ? 180 : Math.round(panel.azimuthDeg)}`;
    let group = groups.get(key);
    if (!group) {
      const face = panel.faceIndex >= 0 ? faces[panel.faceIndex].shading.face : null;
      group = {
        key,
        faceIndex: panel.faceIndex,
        tiltDeg: face ? face.tiltDeg : panel.tiltDeg,
        azimuthDeg: face ? face.azimuthDeg : panel.azimuthDeg,
        panelCount: 0,
        kWp: 0,
        types: new Map(),
        monthlyKwh: new Array(MONTHS).fill(0),
        unshadedMonthlyKwh: new Array(MONTHS).fill(0),
        annualKwh: 0,
        specificYield: 0,
        shadingLossPct: 0,
      };
      groups.set(key, group);
    }
    group.panelCount += 1;
    group.kWp += panel.kWp;
    group.types.set(panel.panelTypeId, (group.types.get(panel.panelTypeId) ?? 0) + 1);
    for (let m = 0; m < MONTHS; m += 1) {
      group.monthlyKwh[m] += panel.monthlyKwh[m];
      group.unshadedMonthlyKwh[m] += panel.unshadedMonthlyKwh[m];
    }
  }
  const sorted = [...groups.values()].sort((a, b) => (a.faceIndex < 0 ? 1 : 0) - (b.faceIndex < 0 ? 1 : 0) || a.faceIndex - b.faceIndex || a.key.localeCompare(b.key));
  for (const group of sorted) Object.assign(group, totals(group.monthlyKwh, group.unshadedMonthlyKwh, group.kWp));

  const monthlyKwh = new Array(MONTHS).fill(0);
  const unshadedMonthlyKwh = new Array(MONTHS).fill(0);
  let kWp = 0;
  for (const panel of results) {
    kWp += panel.kWp;
    for (let m = 0; m < MONTHS; m += 1) {
      monthlyKwh[m] += panel.monthlyKwh[m];
      unshadedMonthlyKwh[m] += panel.unshadedMonthlyKwh[m];
    }
  }
  const sum = totals(monthlyKwh, unshadedMonthlyKwh, kWp);
  return {
    panelCount: results.length,
    kWp,
    monthlyKwh,
    unshadedMonthlyKwh,
    annualKwh: sum.annualKwh,
    unshadedAnnualKwh: unshadedMonthlyKwh.reduce((a, b) => a + b, 0),
    specificYield: sum.specificYield,
    shadingLossPct: sum.shadingLossPct,
    unmatchedCount: results.filter((panel) => panel.faceIndex < 0).length,
    unshadedCount,
    unknownTypeCount,
    groups: sorted,
    panels: results,
  };
}

function totals(monthly: number[], unshaded: number[], kWp: number) {
  const annualKwh = monthly.reduce((a, b) => a + b, 0);
  const open = unshaded.reduce((a, b) => a + b, 0);
  return {
    annualKwh,
    specificYield: kWp > 0 ? annualKwh / kWp : 0,
    shadingLossPct: open > 0 ? Math.max(0, (1 - annualKwh / open) * 100) : 0,
  };
}

function monthArray(pairs: [number, number][]) {
  const out = new Array(MONTHS).fill(0);
  for (const [month, value] of pairs) out[month] = value;
  return out;
}

export type BestOrientation = { tiltDeg: number; azimuthDeg: number; specificYield: number };

/**
 * Tilt and azimuth with the most kWh/kWp per year for an unshaded plane: a coarse
 * search (5° tilt × 15° azimuth) and then a 1° × 2° refinement around the best.
 */
export function optimalOrientation(months: readonly MonthSamples[], options: { systemLoss?: number; tempCoeffPerC?: number } = {}): BestOrientation {
  const cache = new Map<string, number>();
  const value = (tiltDeg: number, azimuthDeg: number) => {
    const azimuth = ((azimuthDeg % 360) + 360) % 360;
    const key = `${tiltDeg}|${tiltDeg === 0 ? 0 : azimuth}`;
    let cached = cache.get(key);
    if (cached == null) {
      cached = pvYield(months as MonthSamples[], { tiltDeg, azimuthDeg: azimuth }, { kWp: 1, systemLoss: options.systemLoss, tempCoeffPerC: options.tempCoeffPerC }).annual.specificKwhPerKwp;
      cache.set(key, cached);
    }
    return cached;
  };
  let best: BestOrientation = { tiltDeg: 0, azimuthDeg: 180, specificYield: value(0, 180) };
  const consider = (tiltDeg: number, azimuthDeg: number) => {
    if (tiltDeg < 0 || tiltDeg > 90) return;
    const specificYield = value(tiltDeg, azimuthDeg);
    if (specificYield > best.specificYield + 1e-9) best = { tiltDeg, azimuthDeg: ((azimuthDeg % 360) + 360) % 360, specificYield };
  };
  for (let tilt = 5; tilt <= 75; tilt += 5) for (let azimuth = 0; azimuth < 360; azimuth += 15) consider(tilt, azimuth);
  const coarse = best;
  for (let tilt = coarse.tiltDeg - 4; tilt <= coarse.tiltDeg + 4; tilt += 1) {
    for (let azimuth = coarse.azimuthDeg - 14; azimuth <= coarse.azimuthDeg + 14; azimuth += 2) consider(tilt, azimuth);
  }
  return best;
}

/** "Roof 2, S 22°" style label for a group, given the surface names by face index. */
export function groupLabel(group: ArrayGroup, faceNames: readonly string[]): string {
  if (group.faceIndex >= 0 && faceNames[group.faceIndex]) return faceNames[group.faceIndex];
  return group.tiltDeg < 0.5 ? "Flat, off roof" : `Off roof, ${compassPoint(group.azimuthDeg)} ${Math.round(group.tiltDeg)}°`;
}

/**
 * Monthly yield as CSV: one row per month plus a year row. Columns: the whole array
 * (kWh, unshaded kWh, shading loss, kWh/kWp), then kWh per group.
 */
export function arrayYieldCsv(result: ArrayYield, faceNames: readonly string[], library: readonly PanelType[]): string {
  const quote = (text: string) => (/[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);
  const groupHeader = result.groups.map((group) => {
    const types = [...group.types.entries()].map(([id, count]) => `${count}× ${findPanelType(library, id)?.name ?? id}`).join(" + ");
    return quote(`${groupLabel(group, faceNames)} (${types}, ${group.kWp.toFixed(2)} kWp) kWh`);
  });
  const header = ["month", "energy_kwh", "unshaded_kwh", "shading_loss_pct", "kwh_per_kwp", ...groupHeader];
  const loss = (shaded: number, open: number) => (open > 0 ? Math.max(0, (1 - shaded / open) * 100) : 0);
  const row = (label: string, energy: number, open: number, groups: number[]) =>
    [label, energy.toFixed(1), open.toFixed(1), loss(energy, open).toFixed(1), (result.kWp > 0 ? energy / result.kWp : 0).toFixed(1), ...groups.map((v) => v.toFixed(1))].join(",");
  const rows = MONTH_NAMES.map((name, m) => row(name, result.monthlyKwh[m], result.unshadedMonthlyKwh[m], result.groups.map((g) => g.monthlyKwh[m])));
  rows.push(row("Year", result.annualKwh, result.unshadedAnnualKwh, result.groups.map((g) => g.annualKwh)));
  return [header.join(","), ...rows].join("\n");
}
