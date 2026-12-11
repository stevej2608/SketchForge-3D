// Solar work saved in the project, next to `site` and `panelTypes` on the workspace
// settings (so it goes into `.skf` as `editor.workspace.solarClimate` / `solarAnalysis`):
//
// - `solarClimate`: the fetched `MonthlyClimate` (plain JSON), reused while it matches the site.
// - `solarAnalysis`: not the shading result itself (hundreds of kB of per-cell figures) but a
//   fingerprint of what was analysed plus the user's per-face choices. Opening solar mode
//   re-runs the analysis (about a second) and puts the choices back on the matching faces.

import type { ClimateSource, MonthlyClimate } from "./climate";
import { MAX_SURFACE_NAME_LENGTH, type SurfaceChoice } from "./surfaces";

/** A face choice as saved: the face's shape (to match it again) and what the user picked. */
export type SavedSurfaceChoice = {
  tiltDeg: number;
  azimuthDeg: number;
  areaM2: number;
  enabled: boolean;
  /** Only when the user renamed the face. */
  name?: string;
};

export type SavedSolarAnalysis = {
  /** `analysisInputsKey` of the analysed scene, site, scale and climate. */
  inputsKey: string;
  /** ISO time of the analysis. */
  analysedAt: string;
  /** North angle the face azimuths were worked out with, so they can be matched after north is turned. */
  northAngleDeg: number;
  faces: SavedSurfaceChoice[];
};

const CLIMATE_SOURCES: ClimateSource[] = ["clear-sky", "nasa-power", "csv"];
const MAX_SAVED_FACES = 500;

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function monthArray(value: unknown): number[] | undefined {
  return Array.isArray(value) && value.length === 12 && value.every(finite) ? value.slice() : undefined;
}

/** A saved climate, or undefined if it isn't one. */
export function normalizeSolarClimate(value: unknown): MonthlyClimate | undefined {
  if (!value || typeof value !== "object") return undefined;
  const v = value as Record<string, unknown>;
  if (!CLIMATE_SOURCES.includes(v.source as ClimateSource)) return undefined;
  if (!finite(v.latitude) || Math.abs(v.latitude) > 90 || !finite(v.longitude) || Math.abs(v.longitude) > 180) return undefined;
  const airTempC = monthArray(v.airTempC);
  if (!airTempC) return undefined;
  let ghiKwhM2Day: number[] | null = null;
  if (v.ghiKwhM2Day !== null) {
    const ghi = monthArray(v.ghiKwhM2Day);
    if (!ghi) return undefined;
    ghiKwhM2Day = ghi;
  }
  const climate: MonthlyClimate = { source: v.source as ClimateSource, latitude: v.latitude, longitude: v.longitude, ghiKwhM2Day, airTempC };
  if (v.clearSkyGhiKwhM2Day !== undefined) climate.clearSkyGhiKwhM2Day = v.clearSkyGhiKwhM2Day === null ? null : monthArray(v.clearSkyGhiKwhM2Day) ?? null;
  if (typeof v.retrievedAt === "string") climate.retrievedAt = v.retrievedAt;
  return climate;
}

/** Worth saving: a clear-sky stand-in is not, so the real data is tried again next time. */
export function isSavableClimate(climate: MonthlyClimate) {
  return climate.source !== "clear-sky";
}

function cleanName(value: unknown) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, MAX_SURFACE_NAME_LENGTH) : "";
}

/** A saved analysis record, or undefined if it isn't one. Bad face entries are dropped. */
export function normalizeSolarAnalysis(value: unknown): SavedSolarAnalysis | undefined {
  if (!value || typeof value !== "object") return undefined;
  const v = value as Record<string, unknown>;
  if (typeof v.inputsKey !== "string" || !v.inputsKey || !Array.isArray(v.faces)) return undefined;
  const faces: SavedSurfaceChoice[] = [];
  for (const entry of v.faces.slice(0, MAX_SAVED_FACES)) {
    if (!entry || typeof entry !== "object") continue;
    const f = entry as Record<string, unknown>;
    if (!finite(f.tiltDeg) || !finite(f.azimuthDeg) || !finite(f.areaM2) || f.areaM2 < 0) continue;
    const choice: SavedSurfaceChoice = { tiltDeg: f.tiltDeg, azimuthDeg: f.azimuthDeg, areaM2: f.areaM2, enabled: f.enabled !== false };
    const name = cleanName(f.name);
    if (name) choice.name = name;
    faces.push(choice);
  }
  return {
    inputsKey: v.inputsKey,
    analysedAt: typeof v.analysedAt === "string" ? v.analysedAt : "",
    northAngleDeg: finite(v.northAngleDeg) ? v.northAngleDeg : 0,
    faces,
  };
}

/** The choices to save for a list of surfaces. */
export function savedSurfaceChoices(surfaces: readonly SurfaceChoice[]): SavedSurfaceChoice[] {
  return surfaces.map((surface) => ({
    tiltDeg: surface.tiltDeg,
    azimuthDeg: surface.azimuthDeg,
    areaM2: surface.areaM2,
    enabled: surface.enabled,
    ...(surface.customName ? { name: surface.name } : {}),
  }));
}

/** Saved choices in the form `surfacesFromShading` matches against. */
export function surfaceChoicesFromSaved(saved: readonly SavedSurfaceChoice[]): SurfaceChoice[] {
  return saved.map((choice) => ({
    tiltDeg: choice.tiltDeg,
    azimuthDeg: choice.azimuthDeg,
    areaM2: choice.areaM2,
    enabled: choice.enabled,
    name: choice.name ?? "",
    customName: Boolean(choice.name),
  }));
}

/** Same faces and choices (the analysis time is ignored). */
export function sameSavedAnalysis(a: SavedSolarAnalysis | undefined, b: SavedSolarAnalysis | undefined) {
  if (!a || !b) return a === b;
  return a.inputsKey === b.inputsKey && a.northAngleDeg === b.northAngleDeg && JSON.stringify(a.faces) === JSON.stringify(b.faces);
}

export type AnalysisInputs = {
  /** The analysed triangle soup (scene positions, model units). */
  positions: ArrayLike<number>;
  latitude: number;
  longitude: number;
  northAngleDeg: number;
  metresPerUnit: number;
  cellSizeM: number;
  stepMinutes: number;
  climate: MonthlyClimate;
};

/**
 * Fingerprint of everything that decides the analysis result. Equal keys mean a
 * re-run would give the same faces and figures.
 */
export function analysisInputsKey(inputs: AnalysisInputs): string {
  const { positions, climate } = inputs;
  let hash = 0x811c9dc5;
  const mix = (word: number) => {
    hash ^= word;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  };
  const buffer = new Float32Array(1);
  const bits = new Uint32Array(buffer.buffer);
  for (let i = 0; i < positions.length; i += 1) {
    buffer[0] = positions[i];
    mix(bits[0]);
  }
  const settings = JSON.stringify([
    inputs.latitude,
    inputs.longitude,
    inputs.northAngleDeg,
    inputs.metresPerUnit,
    inputs.cellSizeM,
    inputs.stepMinutes,
    climate.source,
    climate.ghiKwhM2Day,
    climate.airTempC,
  ]);
  for (let i = 0; i < settings.length; i += 1) mix(settings.charCodeAt(i));
  return `v1-${positions.length / 3}-${hash.toString(16).padStart(8, "0")}`;
}
