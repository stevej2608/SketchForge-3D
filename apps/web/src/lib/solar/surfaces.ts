// Roof surfaces for the solar sidebar, built from a shading analysis. Panels on a
// surface are placed `solarPanel` shapes (see `panelLayout.ts` / `panelYield.ts`).

import type { ShadingResult } from "./shading";
import { MONTH_NAMES } from "./sunView";

export type SolarSurface = {
  id: string;
  /** Shown name: the user's own name if they gave one, else the automatic "Roof 1, S 35°". */
  name: string;
  /** True when the user renamed this face; a re-analysis keeps the name. */
  customName?: boolean;
  tiltDeg: number;
  /** Clockwise from true north. */
  azimuthDeg: number;
  areaM2: number;
  /** kWh/m² per year reaching the face (average over its cells). */
  irradiationKwhM2: number;
  shadingLossPct: number;
  /** `PlanarFace.id` in the analysis this came from. */
  faceId: number;
  /** Marked as a place for panels. */
  enabled: boolean;
  /** Face-average kWh/m² per month, with and without shading. */
  monthlyKwhM2: number[];
  unshadedMonthlyKwhM2: number[];
  skyViewFactor: number;
};

/** What a re-analysis carries over to a matching face: its shape (to match on) and the user's choices. */
export type SurfaceChoice = Pick<SolarSurface, "tiltDeg" | "azimuthDeg" | "areaM2" | "enabled" | "name" | "customName">;

export const MAX_SURFACE_NAME_LENGTH = 60;

/** Below this tilt a face's direction means little (exactly flat faces report 180°), so matching ignores it. */
const MATCH_FLAT_TILT_DEG = 1;

const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

export function compassPoint(azimuthDeg: number) {
  return COMPASS[Math.round((((azimuthDeg % 360) + 360) % 360) / 45) % 8];
}

/** "Roof 1, S 22°" or "Flat roof 2". */
export function surfaceName(index: number, tiltDeg: number, azimuthDeg: number) {
  return tiltDeg < 3 ? `Flat roof ${index + 1}` : `Roof ${index + 1}, ${compassPoint(azimuthDeg)} ${Math.round(tiltDeg)}°`;
}

/**
 * Rename a surface. A blank name (or the automatic one) goes back to the automatic
 * name, which follows the surface's position in the list.
 */
export function renameSurface(surfaces: readonly SolarSurface[], id: string, name: string): SolarSurface[] {
  const cleaned = name.replace(/\s+/g, " ").trim().slice(0, MAX_SURFACE_NAME_LENGTH);
  return surfaces.map((surface, index) => {
    if (surface.id !== id) return surface;
    const automatic = surfaceName(index, surface.tiltDeg, surface.azimuthDeg);
    if (!cleaned || cleaned === automatic) return { ...surface, name: automatic, customName: false };
    return { ...surface, name: cleaned, customName: true };
  });
}

/**
 * One surface per analysed face. A face that matches a previous surface (same tilt,
 * azimuth and about the same area) keeps its enabled flag and any name the user gave it, so re-running the analysis
 * after a small edit doesn't throw choices away. `previous` may also be choices saved in
 * the project (`surfaceChoicesFromSaved`). `azimuthShiftDeg` is added to the previous
 * azimuths first: use `northAngleShift` when the site's north angle changed in between.
 */
export function surfacesFromShading(result: ShadingResult, previous: readonly SurfaceChoice[], azimuthShiftDeg = 0): SolarSurface[] {
  const unused = previous.slice();
  return result.faces.map((shading, index) => {
    const { face } = shading;
    // A flat face has no real direction (it always reports 180°), so only its tilt and area count.
    const matchIndex = unused.findIndex((old) =>
      Math.abs(old.tiltDeg - round1(face.tiltDeg)) <= 1 &&
      (face.tiltDeg < MATCH_FLAT_TILT_DEG || Math.abs(angleGap(old.azimuthDeg + azimuthShiftDeg, face.azimuthDeg)) <= 2) &&
      Math.abs(old.areaM2 - face.areaM2) <= Math.max(0.5, face.areaM2 * 0.05),
    );
    const match = matchIndex >= 0 ? unused.splice(matchIndex, 1)[0] : undefined;
    return {
      id: `face-${index}`,
      faceId: face.id,
      name: match?.customName ? match.name : surfaceName(index, face.tiltDeg, face.azimuthDeg),
      customName: match?.customName ?? false,
      tiltDeg: round1(face.tiltDeg),
      azimuthDeg: Math.round(face.azimuthDeg),
      areaM2: round1(face.areaM2),
      enabled: match?.enabled ?? true,
      irradiationKwhM2: Math.round(shading.annualKwhM2),
      shadingLossPct: shading.shadingLossPct,
      monthlyKwhM2: shading.monthly,
      unshadedMonthlyKwhM2: shading.unshadedMonthly,
      skyViewFactor: shading.skyViewFactor,
    };
  });
}

/** CSV of the monthly irradiation per surface, kWh/m². */
export function surfaceIrradiationCsv(surfaces: SolarSurface[]) {
  const header = ["surface", "tilt_deg", "azimuth_deg", "area_m2", ...MONTH_NAMES.map((m) => `${m.toLowerCase()}_kwh_m2`), "year_kwh_m2", "shading_loss_pct"];
  const quote = (text: string) => (/[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);
  const rows = surfaces.map((s) => [
    quote(s.name),
    s.tiltDeg,
    s.azimuthDeg,
    s.areaM2,
    ...s.monthlyKwhM2.map((v) => v.toFixed(1)),
    s.monthlyKwhM2.reduce((a, b) => a + b, 0).toFixed(1),
    s.shadingLossPct.toFixed(1),
  ].join(","));
  return [header.join(","), ...rows].join("\n");
}

/**
 * How far every azimuth moves when the north angle goes from `fromDeg` to `toDeg`: turning
 * north clockwise turns each face's azimuth back by the same amount.
 */
export function northAngleShift(fromDeg: number, toDeg: number) {
  return fromDeg - toDeg;
}

function round1(value: number) {
  return Math.round(value * 10) / 10;
}

function angleGap(a: number, b: number) {
  return ((a - b + 540) % 360) - 180;
}
