import { describe, expect, it } from "vitest";
import { clearSkyClimate, yearSkySamples, type MonthlyClimate } from "@/lib/solar/climate";
import {
  analysisInputsKey,
  isSavableClimate,
  normalizeSolarAnalysis,
  normalizeSolarClimate,
  sameSavedAnalysis,
  savedSurfaceChoices,
  surfaceChoicesFromSaved,
  type AnalysisInputs,
} from "@/lib/solar/projectData";
import { analyseRoofShading } from "@/lib/solar/shading";
import { northAngleShift, renameSurface, surfacesFromShading } from "@/lib/solar/surfaces";
import { DEFAULT_WORKPLANE_WORKSPACE, normalizeWorkspaceSettings } from "@/lib/workplaneSettings";

type P = [number, number, number];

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

const nasa: MonthlyClimate = {
  source: "nasa-power",
  latitude: 51.5,
  longitude: -0.13,
  ghiKwhM2Day: [0.7, 1.4, 2.4, 3.8, 4.8, 5.2, 5.0, 4.2, 3.0, 1.7, 0.9, 0.6],
  clearSkyGhiKwhM2Day: [1.4, 2.4, 3.9, 5.6, 6.9, 7.4, 7.1, 6.1, 4.6, 3.0, 1.7, 1.2],
  airTempC: [5, 5, 7, 10, 13, 16, 18, 18, 15, 12, 8, 6],
  retrievedAt: "2026-12-11T10:00:00.000Z",
};

describe("saved climate", () => {
  it("round-trips a fetched climate and rejects broken ones", () => {
    expect(normalizeSolarClimate(JSON.parse(JSON.stringify(nasa)))).toEqual(nasa);
    const clear = clearSkyClimate(51.5, -0.13);
    expect(normalizeSolarClimate(clear)).toEqual(clear);
    expect(normalizeSolarClimate({ ...nasa, source: "made-up" })).toBeUndefined();
    expect(normalizeSolarClimate({ ...nasa, latitude: 95 })).toBeUndefined();
    expect(normalizeSolarClimate({ ...nasa, airTempC: [1, 2, 3] })).toBeUndefined();
    expect(normalizeSolarClimate({ ...nasa, ghiKwhM2Day: [1, "x", 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] })).toBeUndefined();
    expect(normalizeSolarClimate(null)).toBeUndefined();
  });

  it("only saves real data, not the clear-sky stand-in", () => {
    expect(isSavableClimate(nasa)).toBe(true);
    expect(isSavableClimate(clearSkyClimate(51.5, -0.13))).toBe(false);
  });
});

describe("saved analysis", () => {
  const result = analyseRoofShading(gableRoof(0, 10, 0, 8, 3, 2.8), yearSkySamples(clearSkyClimate(51.5072, -0.1276), { stepMinutes: 30 }), { cellSizeM: 1 });

  it("saves names and ticks, and a re-analysis puts them back on the matching faces", () => {
    const first = surfacesFromShading(result, []);
    const south = first.find((s) => s.azimuthDeg === 180)!;
    const north = first.find((s) => s.azimuthDeg === 0)!;
    const edited = renameSurface(first, south.id, "Main south roof").map((s) => (s.id === north.id ? { ...s, enabled: false } : s));
    const saved = savedSurfaceChoices(edited);
    expect(saved.find((c) => c.azimuthDeg === 180)).toMatchObject({ name: "Main south roof", enabled: true });
    expect(saved.find((c) => c.azimuthDeg === 0)).not.toHaveProperty("name");

    // Through JSON and the normalizer, as on a reload.
    const record = normalizeSolarAnalysis(JSON.parse(JSON.stringify({ inputsKey: "k", analysedAt: "t", faces: saved })))!;
    const restored = surfacesFromShading(result, surfaceChoicesFromSaved(record.faces));
    expect(restored.find((s) => s.azimuthDeg === 180)).toMatchObject({ name: "Main south roof", customName: true, enabled: true });
    expect(restored.find((s) => s.azimuthDeg === 0)).toMatchObject({ name: north.name, customName: false, enabled: false });
  });

  it("keeps choices when north is turned between the saved analysis and the re-run", () => {
    const samples = yearSkySamples(clearSkyClimate(51.5072, -0.1276), { stepMinutes: 30 });
    const roof = [...gableRoof(0, 10, 0, 8, 3, 2.8), 20, 0, 0, 20, 0, 6, 26, 0, 6, 20, 0, 0, 26, 0, 6, 26, 0, 0];
    const before = surfacesFromShading(analyseRoofShading(roof, samples, { cellSizeM: 1 }), []);
    const south = before.find((s) => s.azimuthDeg === 180 && s.tiltDeg > 1)!;
    const flat = before.find((s) => s.tiltDeg < 1)!;
    const edited = renameSurface(before, south.id, "Main south roof").map((s) => (s.id === flat.id ? { ...s, enabled: false } : s));
    const saved = surfaceChoicesFromSaved(savedSurfaceChoices(edited));

    const turned = analyseRoofShading(roof, samples, { cellSizeM: 1, northAngleDeg: 25 });
    const after = surfacesFromShading(turned, saved, northAngleShift(0, 25));
    expect(after.find((s) => s.customName)).toMatchObject({ name: "Main south roof", azimuthDeg: 155 });
    expect(after.find((s) => s.tiltDeg < 1)!.enabled).toBe(false);
    // Without the shift the sloped faces no longer match.
    expect(surfacesFromShading(turned, saved).some((s) => s.customName)).toBe(false);
  });

  it("drops bad face entries and rejects records without a key", () => {
    const record = normalizeSolarAnalysis({
      inputsKey: "k",
      faces: [{ tiltDeg: 35, azimuthDeg: 180, areaM2: 40, enabled: true, name: "  A   roof " }, { tiltDeg: "x" }, null, { tiltDeg: 0, azimuthDeg: 0, areaM2: 5 }],
    });
    expect(record).toEqual({
      inputsKey: "k",
      analysedAt: "",
      northAngleDeg: 0,
      faces: [
        { tiltDeg: 35, azimuthDeg: 180, areaM2: 40, enabled: true, name: "A roof" },
        { tiltDeg: 0, azimuthDeg: 0, areaM2: 5, enabled: true },
      ],
    });
    expect(normalizeSolarAnalysis({ faces: [] })).toBeUndefined();
    expect(normalizeSolarAnalysis({ inputsKey: "k" })).toBeUndefined();
  });

  it("compares records ignoring the time", () => {
    const a = { inputsKey: "k", analysedAt: "1", northAngleDeg: 0, faces: [{ tiltDeg: 1, azimuthDeg: 2, areaM2: 3, enabled: true }] };
    expect(sameSavedAnalysis(a, { ...a, analysedAt: "2" })).toBe(true);
    expect(sameSavedAnalysis(a, { ...a, faces: [{ ...a.faces[0], enabled: false }] })).toBe(false);
    expect(sameSavedAnalysis(a, { ...a, inputsKey: "j" })).toBe(false);
    expect(sameSavedAnalysis(a, { ...a, northAngleDeg: 10 })).toBe(false);
    expect(sameSavedAnalysis(undefined, a)).toBe(false);
  });
});

describe("analysisInputsKey", () => {
  const base: AnalysisInputs = {
    positions: new Float32Array(gableRoof(0, 10, 0, 8, 3, 2.8)),
    latitude: 51.5,
    longitude: -0.13,
    northAngleDeg: 0,
    metresPerUnit: 0.1,
    cellSizeM: 0.25,
    stepMinutes: 15,
    climate: nasa,
  };

  it("is stable for the same inputs and changes with any of them", () => {
    const key = analysisInputsKey(base);
    expect(analysisInputsKey({ ...base, positions: Float32Array.from(base.positions) })).toBe(key);
    const moved = Float32Array.from(base.positions);
    moved[4] += 0.001;
    expect(analysisInputsKey({ ...base, positions: moved })).not.toBe(key);
    expect(analysisInputsKey({ ...base, northAngleDeg: 10 })).not.toBe(key);
    expect(analysisInputsKey({ ...base, latitude: 51.6 })).not.toBe(key);
    expect(analysisInputsKey({ ...base, metresPerUnit: 0.001 })).not.toBe(key);
    expect(analysisInputsKey({ ...base, climate: clearSkyClimate(51.5, -0.13) })).not.toBe(key);
    // retrievedAt doesn't change the figures, so it doesn't change the key.
    expect(analysisInputsKey({ ...base, climate: { ...nasa, retrievedAt: "later" } })).toBe(key);
  });
});

describe("workspace settings", () => {
  it("keeps the solar keys, drops broken ones, and leaves them out when absent", () => {
    const solarAnalysis = { inputsKey: "v1-24-abc", analysedAt: "2026-12-11T10:00:00.000Z", northAngleDeg: 15, faces: [{ tiltDeg: 35, azimuthDeg: 180, areaM2: 40, enabled: false, name: "South" }] };
    const kept = normalizeWorkspaceSettings(JSON.parse(JSON.stringify({ ...DEFAULT_WORKPLANE_WORKSPACE, solarClimate: nasa, solarAnalysis })));
    expect(kept.solarClimate).toEqual(nasa);
    expect(kept.solarAnalysis).toEqual(solarAnalysis);
    const broken = normalizeWorkspaceSettings({ ...DEFAULT_WORKPLANE_WORKSPACE, solarClimate: { source: "nasa-power" }, solarAnalysis: 3 });
    expect("solarClimate" in broken).toBe(false);
    expect("solarAnalysis" in broken).toBe(false);
    const plain = normalizeWorkspaceSettings(DEFAULT_WORKPLANE_WORKSPACE);
    expect("solarClimate" in plain || "solarAnalysis" in plain).toBe(false);
  });
});
