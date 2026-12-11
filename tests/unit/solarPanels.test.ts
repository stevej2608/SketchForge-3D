import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildShapeWorldGeometry } from "@/lib/shapeGeometry";
import { importSkfProject } from "@/lib/skfProject";
import { clearSkyClimate, yearSkySamples } from "@/lib/solar/climate";
import {
  basisFromEulerXYZ,
  eulerXYZFromBasis,
  faceOutline,
  fillRegion,
  frameOf,
  panelAt,
  panelPose,
  panelShape,
  panelSpec,
  pointInOutline,
  poseRectOnFrame,
  rayOnPlane,
  rectFits,
  rectsOverlap,
  type FaceOutline,
  type LayoutSpec,
} from "@/lib/solar/panelLayout";
import { BUILT_IN_PANEL_TYPES, panelLibrary, type PanelType } from "@/lib/solar/panelTypes";
import { analysedFaces, arrayYield, arrayYieldCsv, onlySolarPanelsSelected, optimalOrientation, placedPanels, rectShadingFactors } from "@/lib/solar/panelYield";
import { pvYield } from "@/lib/solar/pvYield";
import { analyseRoofShading } from "@/lib/solar/shading";
import type { Vec3 } from "@/lib/solar/planarFaces";
import type { WorkplaneShape } from "@/types/sketchforge";

type P = [number, number, number];

/** Upward-facing quad at height y. */
function flat(x0: number, z0: number, x1: number, z1: number, y: number): number[] {
  return [x0, y, z0, x0, y, z1, x1, y, z1, x0, y, z0, x1, y, z1, x1, y, z0];
}

/** Gable roof prism: ridge along x, eaves at z0 and z1 (z1 = south when north is −Z). */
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

const london = yearSkySamples(clearSkyClimate(51.5072, -0.1276), { stepMinutes: 30 });
const PANEL: PanelType = { ...BUILT_IN_PANEL_TYPES[0], width: 1, height: 2 };
const library = panelLibrary([{ ...PANEL, id: "user-test", name: "Test 1×2", builtIn: false }]);

/** A frame on the y = 0 plane: u = +X, v = −Z (like `faceAxes` for a flat face). */
const flatFrame = { origin: [0, 0, 0] as Vec3, u: [1, 0, 0] as Vec3, v: [0, 0, -1] as Vec3, normal: [0, 1, 0] as Vec3 };

function outlineOf(positions: number[]): FaceOutline {
  return faceOutline(flatFrame, positions);
}

describe("face outline and fit", () => {
  // A 10 × 6 rectangle in plane coordinates: u 0..10, v 0..6 (z 0..−6).
  const rectangle = outlineOf(flat(0, -6, 10, 0, 0));
  const spec: LayoutSpec = { w: 1, h: 2, gap: 0.1, setback: 0.5 };

  it("projects the face into its plane", () => {
    expect(rectangle.min).toEqual([0, 0]);
    expect(rectangle.max).toEqual([10, 6]);
    expect(pointInOutline(rectangle, 5, 3)).toBe(true);
    expect(pointInOutline(rectangle, 10, 6)).toBe(true);
    expect(pointInOutline(rectangle, 10.01, 3)).toBe(false);
  });

  it("respects the setback and overlaps", () => {
    expect(rectFits(rectangle, { cu: 1, cv: 1.5, w: 1, h: 2 }, 0.5)).toBe(true);
    expect(rectFits(rectangle, { cu: 0.9, cv: 1.5, w: 1, h: 2 }, 0.5)).toBe(false);
    expect(rectsOverlap({ cu: 0, cv: 0, w: 1, h: 1 }, { cu: 1.1, cv: 0, w: 1, h: 1 }, 0.1)).toBe(false);
    expect(rectsOverlap({ cu: 0, cv: 0, w: 1, h: 1 }, { cu: 1.05, cv: 0, w: 1, h: 1 }, 0.1)).toBe(true);
    expect(panelAt(rectangle, 5, 3, spec).ok).toBe(true);
    const blocked = panelAt(rectangle, 5, 3, spec, [{ cu: 5.5, cv: 3, w: 1, h: 2 }]);
    expect(blocked.ok ? null : blocked.reason).toBe("overlap");
    const outside = panelAt(rectangle, 9.8, 3, spec);
    expect(outside.ok ? null : outside.reason).toBe("outside");
  });

  it("fills a face with a grid", () => {
    // Usable 9 × 5: 8 columns of 1 (+0.1 gap) and 2 rows of 2.
    const panels = fillRegion(rectangle, spec);
    expect(panels).toHaveLength(16);
    for (const a of panels) {
      expect(rectFits(rectangle, a, spec.setback)).toBe(true);
      for (const b of panels) if (a !== b) expect(rectsOverlap(a, b, spec.gap)).toBe(false);
    }
    // Filling again finds no room; a dragged region keeps panels inside it.
    expect(fillRegion(rectangle, spec, panels)).toHaveLength(0);
    const region = fillRegion(rectangle, spec, [], { u0: 0, v0: 0, u1: 3.3, v1: 6 });
    expect(region.length).toBe(4);
    for (const rect of region) expect(rect.cu + rect.w / 2).toBeLessThanOrEqual(3.3 + 1e-9);
  });

  it("keeps out of the notch of an L-shaped face", () => {
    // L: 10 × 10 minus the top-right 6 × 6 quarter.
    const l = outlineOf([
      ...flat(0, -4, 10, 0, 0),
      ...flat(0, -10, 4, -4, 0),
    ]);
    const panels = fillRegion(l, { w: 1, h: 1, gap: 0, setback: 0 });
    expect(panels).toHaveLength(64);
    expect(rectFits(l, { cu: 4.5, cv: 4.5, w: 2, h: 2 }, 0)).toBe(false);
  });

  it("turns panels for portrait and landscape", () => {
    expect(panelSpec({ width: 1.1, height: 1.7 }, "portrait", 0.1, 0.02, 0.3)).toMatchObject({ w: 11, h: 17 });
    expect(panelSpec({ width: 1.1, height: 1.7 }, "landscape", 0.1, 0.02, 0.3)).toMatchObject({ w: 17, h: 11 });
  });

  it("hits the face plane with a ray", () => {
    const hit = rayOnPlane(flatFrame, [2, 10, -3], [0, -1, 0]);
    expect(hit).toMatchObject({ a: 2, b: 3, distance: 10 });
    expect(rayOnPlane(flatFrame, [2, 10, -3], [0, 1, 0])).toBeNull();
  });
});

describe("panel shapes", () => {
  it("round-trips Euler XYZ", () => {
    for (const [rx, ry, rz] of [[0.3, -0.4, 1.2], [0, 0, 0], [-1.1, 0.7, -2.5]]) {
      const { x, y, z } = basisFromEulerXYZ(rx, ry, rz);
      const back = eulerXYZFromBasis(x, y, z);
      const again = basisFromEulerXYZ(...back);
      for (const [a, b] of [[x, again.x], [y, again.y], [z, again.z]]) for (let i = 0; i < 3; i += 1) expect(a[i]).toBeCloseTo(b[i], 9);
    }
  });

  it("knows when only panels are selected (the viewport then hides the tipping handles)", () => {
    const panel = { id: "p", solarPanel: { panelTypeId: "t" } } as WorkplaneShape;
    const panel2 = { id: "q", solarPanel: { panelTypeId: "t" } } as WorkplaneShape;
    const wall = { id: "w" } as WorkplaneShape;
    const shapes = [panel, panel2, wall];
    expect(onlySolarPanelsSelected(shapes, ["p"])).toBe(true);
    expect(onlySolarPanelsSelected(shapes, ["p", "q"])).toBe(true);
    expect(onlySolarPanelsSelected(shapes, ["p", "w"])).toBe(false);
    expect(onlySolarPanelsSelected(shapes, ["w"])).toBe(false);
    expect(onlySolarPanelsSelected(shapes, [])).toBe(false);
    expect(onlySolarPanelsSelected(shapes, ["missing"])).toBe(false);
  });

  it("puts a box flat on a sloped face, as the viewport draws it", () => {
    const roof = gableRoof(0, 10, 0, 8, 3, 2.8);
    const [south] = analyseRoofShading(roof, london, { cellSizeM: 1 }).faces.filter((f) => f.face.azimuthDeg > 90 && f.face.azimuthDeg < 270);
    const frame = frameOf(south.grid);
    const rect = { cu: 1, cv: 0.5, w: 1, h: 2 };
    const shape = panelShape(frame, rect, { id: "p1", name: "Panel", colour: "#123456", panelTypeId: "user-test", metresPerUnit: 1, thicknessM: 0.04, standoffM: 0.1 });
    expect(shape.kind).toBe("box");
    expect(shape.solarPanel).toEqual({ panelTypeId: "user-test" });

    // Every corner of the drawn box sits over the rectangle, 0.1–0.14 above the roof.
    const positions = buildShapeWorldGeometry(shape as WorkplaneShape).getAttribute("position").array;
    const outline = faceOutline(frame, south.positions);
    for (let i = 0; i < positions.length; i += 3) {
      const p: Vec3 = [positions[i], positions[i + 1], positions[i + 2]];
      const d: Vec3 = [p[0] - frame.origin[0], p[1] - frame.origin[1], p[2] - frame.origin[2]];
      const a = d[0] * frame.u[0] + d[1] * frame.u[1] + d[2] * frame.u[2];
      const b = d[0] * frame.v[0] + d[1] * frame.v[1] + d[2] * frame.v[2];
      const h = d[0] * frame.normal[0] + d[1] * frame.normal[1] + d[2] * frame.normal[2];
      expect(Math.abs(a - rect.cu)).toBeLessThanOrEqual(rect.w / 2 + 1e-4);
      expect(Math.abs(b - rect.cv)).toBeLessThanOrEqual(rect.h / 2 + 1e-4);
      expect(h).toBeGreaterThan(0.1 - 1e-4);
      expect(h).toBeLessThan(0.14 + 1e-4);
      expect(pointInOutline(outline, a, b, 1e-4)).toBe(true);
    }

    // The pose reads back the face's orientation and the same footprint.
    const pose = panelPose(shape as WorkplaneShape);
    expect(pose.tiltDeg).toBeCloseTo(south.face.tiltDeg, 4);
    expect(pose.azimuthDeg).toBeCloseTo(south.face.azimuthDeg, 4);
    const back = poseRectOnFrame(frame, pose);
    expect(back.cu).toBeCloseTo(rect.cu, 4);
    expect(back.cv).toBeCloseTo(rect.cv, 4);
    expect(back.w).toBeCloseTo(rect.w, 4);
    expect(back.h).toBeCloseTo(rect.h, 4);
  });
});

describe("array yield", () => {
  // South slope of a gable roof, and a tall wall south of its west half.
  const roof = gableRoof(0, 10, 0, 8, 3, 2.8);
  const wall = box([0, 0, 10], [5, 12, 10.5]);
  const scene = [...roof, ...wall];
  const result = analyseRoofShading(scene, london, { cellSizeM: 0.5 });
  const faces = analysedFaces(result.faces);
  const southIndex = result.faces.findIndex((f) => f.face.azimuthDeg > 90 && f.face.azimuthDeg < 270);
  const south = faces[southIndex];
  const spec = panelSpec({ width: 1, height: 2 }, "portrait", 1, 0.02, 0.3);

  const shapesFor = (rects: { cu: number; cv: number; w: number; h: number }[]) =>
    rects.map((rect, i) => panelShape(south.outline.frame, rect, { id: `p${i}`, name: "Panel", colour: "#000", panelTypeId: "user-test", metresPerUnit: 1 }) as WorkplaneShape);

  it("shades panels near the wall more than panels away from it", () => {
    const rects = fillRegion(south.outline, spec);
    expect(rects.length).toBeGreaterThan(6);
    const panels = placedPanels(shapesFor(rects));
    const yieldResult = arrayYield(panels, library, london, faces, { metresPerUnit: 1 });
    expect(yieldResult.panelCount).toBe(rects.length);
    expect(yieldResult.unmatchedCount).toBe(0);
    expect(yieldResult.kWp).toBeCloseTo((rects.length * PANEL.wattsPeak) / 1000, 6);
    expect(yieldResult.groups).toHaveLength(1);
    expect(yieldResult.shadingLossPct).toBeGreaterThan(1);

    // West half (u < 0 on this face: u runs along +X) is behind the wall.
    const byId = new Map(yieldResult.panels.map((p) => [p.id, p]));
    const annual = (id: string) => byId.get(id)!.monthlyKwh.reduce((a, b) => a + b, 0);
    const west = rects.map((r, i) => ({ r, i })).filter(({ r }) => r.cu < -1).map(({ i }) => annual(`p${i}`));
    const east = rects.map((r, i) => ({ r, i })).filter(({ r }) => r.cu > 1).map(({ i }) => annual(`p${i}`));
    expect(Math.max(...west)).toBeLessThan(Math.min(...east));
  });

  it("equals pvYield for unshaded panels", () => {
    const open = analysedFaces(analyseRoofShading(roof, london, { cellSizeM: 0.5 }).faces);
    const openSouth = open[southIndex];
    const shape = panelShape(openSouth.outline.frame, { cu: 0, cv: 0, w: 1, h: 2 }, { id: "p", name: "Panel", colour: "#000", panelTypeId: "user-test", metresPerUnit: 1 }) as WorkplaneShape;
    const yieldResult = arrayYield(placedPanels([shape]), library, london, open, { metresPerUnit: 1 });
    const face = openSouth.shading.face;
    const expected = pvYield(london, { tiltDeg: Math.round(face.tiltDeg * 2) / 2, azimuthDeg: Math.round(face.azimuthDeg * 2) / 2 }, { kWp: PANEL.wattsPeak / 1000, tempCoeffPerC: PANEL.tempCoefficient / 100 });
    expect(yieldResult.annualKwh).toBeCloseTo(expected.annual.energyKwh, 3);
    expect(yieldResult.shadingLossPct).toBeCloseTo(0, 3);
  });

  it("counts a panel away from the roof as unshaded and skips unknown types", () => {
    const free = { ...shapesFor([{ cu: 0, cv: 0, w: 1, h: 2 }])[0], x: 100 };
    const unknown = { ...free, id: "u", solarPanel: { panelTypeId: "gone" } };
    const yieldResult = arrayYield(placedPanels([free, unknown]), library, london, faces, { metresPerUnit: 1 });
    expect(yieldResult.unmatchedCount).toBe(1);
    expect(yieldResult.unknownTypeCount).toBe(1);
    expect(yieldResult.groups[0].faceIndex).toBe(-1);
    expect(yieldResult.shadingLossPct).toBe(0);
  });

  it("averages the cells under a panel", () => {
    const factors = rectShadingFactors(south.shading, { cu: -3, cv: 0, w: 2, h: 2 });
    expect(factors).toHaveLength(12);
    for (const f of factors) {
      expect(f).toBeGreaterThanOrEqual(0);
      expect(f).toBeLessThanOrEqual(1);
    }
    // Winter sun is low: the wall takes more in December than in June.
    expect(factors[11]).toBeLessThan(factors[5]);
  });

  it("exports a monthly CSV with a year row and a column per group", () => {
    const panels = placedPanels(shapesFor(fillRegion(south.outline, spec).slice(0, 4)));
    const yieldResult = arrayYield(panels, library, london, faces, { metresPerUnit: 1 });
    const lines = arrayYieldCsv(yieldResult, result.faces.map((_, i) => `Roof ${i + 1}`), library).split("\n");
    expect(lines).toHaveLength(14);
    expect(lines[0].split(",").slice(0, 5)).toEqual(["month", "energy_kwh", "unshaded_kwh", "shading_loss_pct", "kwh_per_kwp"]);
    expect(lines[0]).toContain("4× Test 1×2");
    expect(lines[13].startsWith("Year,")).toBe(true);
    const year = Number(lines[13].split(",")[1]);
    expect(year).toBeCloseTo(yieldResult.annualKwh, 0);
  });
});

describe("optimalOrientation", () => {
  it("faces south at a tilt in the 30s in London", () => {
    const best = optimalOrientation(london);
    expect(best.azimuthDeg).toBeGreaterThanOrEqual(170);
    expect(best.azimuthDeg).toBeLessThanOrEqual(190);
    expect(best.tiltDeg).toBeGreaterThanOrEqual(28);
    expect(best.tiltDeg).toBeLessThanOrEqual(45);
    const south35 = pvYield(london, { tiltDeg: 35, azimuthDeg: 180 }, { kWp: 1 }).annual.specificKwhPerKwp;
    expect(best.specificYield).toBeGreaterThanOrEqual(south35 - 1e-9);
  });

  it("faces north in the southern hemisphere", () => {
    const sydney = yearSkySamples(clearSkyClimate(-33.87, 151.21), { stepMinutes: 30 });
    const best = optimalOrientation(sydney);
    expect(Math.min(best.azimuthDeg, 360 - best.azimuthDeg)).toBeLessThanOrEqual(15);
  });
});

describe("Simple Solar", () => {
  it("fills the south hip slope and gets a plausible yield", async () => {
    const modelsDir = path.resolve(__dirname, "../fixtures/solar/models");
    const project = await importSkfProject(new Uint8Array(readFileSync(path.join(modelsDir, "simple-solar.skf"))));
    const positions = buildShapeWorldGeometry(project.shapes[0]).getAttribute("position").array;
    const result = analyseRoofShading(positions, london, { metresPerUnit: 0.1, cellSizeM: 0.5 });
    const faces = analysedFaces(result.faces);
    const index = result.faces.findIndex((f) => f.face.tiltDeg > 15 && Math.abs(f.face.azimuthDeg - 180) < 10);
    expect(index).toBeGreaterThanOrEqual(0);
    const type = BUILT_IN_PANEL_TYPES[1];
    const rects = fillRegion(faces[index].outline, panelSpec(type, "portrait", 0.1));
    expect(rects.length).toBeGreaterThanOrEqual(6);
    const shapes = rects.map((rect, i) => panelShape(faces[index].outline.frame, rect, { id: `p${i}`, name: "Panel", colour: type.colour, panelTypeId: type.id, metresPerUnit: 0.1 }) as WorkplaneShape);
    const yieldResult = arrayYield(placedPanels(shapes), BUILT_IN_PANEL_TYPES, london, faces, { metresPerUnit: 0.1 });
    expect(yieldResult.unmatchedCount).toBe(0);
    // Panels by the valley stay on their own slope, not the neighbouring wing.
    expect(yieldResult.groups.map((g) => g.faceIndex)).toEqual([index]);
    expect(yieldResult.specificYield).toBeGreaterThan(700);
    expect(yieldResult.specificYield).toBeLessThan(1300);
  }, 30_000);
});
