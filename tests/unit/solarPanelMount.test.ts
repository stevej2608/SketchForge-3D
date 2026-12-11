import { describe, expect, it } from "vitest";
import { buildShapeWorldGeometry } from "@/lib/shapeGeometry";
import { clearSkyClimate, yearSkySamples } from "@/lib/solar/climate";
import { faceOutline, fillRegion, frameOf, panelPose, panelShape, poseRectOnFrame, type FaceFrame } from "@/lib/solar/panelLayout";
import {
  DEFAULT_PANEL_PLACEMENT,
  autoRowGap,
  axisVector,
  designSunDirection,
  facingAxis,
  mountRise,
  mountSpec,
  mountedPanelShape,
  normalizePanelPlacement,
  panelMatchesType,
  panelMountOf,
  panelOrientationOf,
  remountPanelShape,
} from "@/lib/solar/panelMount";
import { BUILT_IN_PANEL_TYPES, panelLibrary, type PanelType } from "@/lib/solar/panelTypes";
import { analysedFaces, arrayYield, panelFaceIndex, placedPanels } from "@/lib/solar/panelYield";
import { pvYield } from "@/lib/solar/pvYield";
import { analyseRoofShading } from "@/lib/solar/shading";
import type { Vec3 } from "@/lib/solar/planarFaces";
import { normalizeWorkspaceSettings } from "@/lib/workplaneSettings";
import { workplaneShapesEqual } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/sketchforge";

type P = [number, number, number];
const DEG = Math.PI / 180;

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

/** Upward-facing quad at height y. */
function flatQuad(x0: number, z0: number, x1: number, z1: number, y: number): number[] {
  return [x0, y, z0, x0, y, z1, x1, y, z1, x0, y, z0, x1, y, z1, x1, y, z0];
}

const LONDON = 51.5072;
const london = yearSkySamples(clearSkyClimate(LONDON, -0.1276), { stepMinutes: 30 });
const PANEL: PanelType = { ...BUILT_IN_PANEL_TYPES[0], id: "user-test", name: "Test 1×2", builtIn: false, width: 1, height: 2, colour: "#223344" };
const library = panelLibrary([PANEL]);
const flatFrame: FaceFrame = { origin: [0, 0, 0], u: [1, 0, 0], v: [0, 0, -1], normal: [0, 1, 0] };
const options = (id: string) => ({ id, name: "Panel", colour: PANEL.colour, panelTypeId: PANEL.id, metresPerUnit: 1 });
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

describe("placement settings", () => {
  it("fills in defaults, clamps and drops bad values", () => {
    expect(normalizePanelPlacement({})).toEqual(DEFAULT_PANEL_PLACEMENT);
    expect(normalizePanelPlacement(null)).toBeUndefined();
    expect(normalizePanelPlacement([])).toBeUndefined();
    expect(normalizePanelPlacement({ panelTypeId: "user-x", orientation: "landscape", setbackM: 9, tiltDeg: 99.94, facing: "east", rowGapM: 1.25 })).toEqual({
      panelTypeId: "user-x",
      orientation: "landscape",
      setbackM: 2,
      tiltDeg: 60,
      facing: "east",
      rowGapM: 1.25,
    });
    expect(normalizePanelPlacement({ orientation: "sideways", tiltDeg: -5, facing: "up", rowGapM: "1" })).toEqual({ ...DEFAULT_PANEL_PLACEMENT, tiltDeg: 0 });
    expect(normalizePanelPlacement({ tiltDeg: 24.96 })!.tiltDeg).toBe(25);
  });

  it("round-trips through the workspace settings, and is left out when unset", () => {
    const settings = { ...DEFAULT_PANEL_PLACEMENT, tiltDeg: 25, facing: "west" as const, rowGapM: 1.5 };
    const workspace = normalizeWorkspaceSettings(JSON.parse(JSON.stringify(normalizeWorkspaceSettings({ solarPlacement: settings }))));
    expect(workspace.solarPlacement).toEqual(settings);
    expect("solarPlacement" in normalizeWorkspaceSettings({})).toBe(false);
  });
});

describe("facing", () => {
  it("faces the equator on a flat roof, turned with north", () => {
    expect(facingAxis(flatFrame, "downslope", LONDON, 0)).toEqual({ axis: "v", sign: -1 }); // south = +Z = −v
    expect(facingAxis(flatFrame, "upslope", LONDON, 0)).toEqual({ axis: "v", sign: 1 });
    expect(facingAxis(flatFrame, "downslope", -33.9, 0)).toEqual({ axis: "v", sign: 1 }); // Sydney: north
    expect(facingAxis(flatFrame, "east", LONDON, 0)).toEqual({ axis: "u", sign: 1 });
    expect(facingAxis(flatFrame, "west", LONDON, 0)).toEqual({ axis: "u", sign: -1 });
    // North turned 90°: true south is scene −X.
    expect(facingAxis(flatFrame, "downslope", LONDON, 90)).toEqual({ axis: "u", sign: -1 });
  });

  it("uses the slope on a pitched face, whatever the latitude", () => {
    const roof = gableRoof(0, 10, 0, 8, 3, 2.8);
    const faces = analyseRoofShading(roof, london, { cellSizeM: 1 }).faces;
    const north = frameOf(faces.find((f) => f.face.azimuthDeg < 90 || f.face.azimuthDeg > 270)!.grid);
    expect(facingAxis(north, "downslope", LONDON, 0)).toEqual({ axis: "v", sign: -1 });
    expect(facingAxis(north, "upslope", LONDON, 0)).toEqual({ axis: "v", sign: 1 });
    expect(facingAxis(north, "east", LONDON, 0).axis).toBe("u");
  });
});

describe("row gap", () => {
  it("uses the noon sun on the shortest day", () => {
    const sun = designSunDirection(LONDON, 0);
    expect(Math.asin(sun[1]) / DEG).toBeCloseTo(90 - (LONDON + 23.44), 6);
    expect(sun[2]).toBeGreaterThan(0); // toward the south
    const sydney = designSunDirection(-33.9, 0);
    expect(Math.asin(sydney[1]) / DEG).toBeCloseTo(90 - (33.9 + 23.44), 6);
    expect(sydney[2]).toBeLessThan(0); // toward the north
    expect(Math.asin(designSunDirection(70, 0)[1]) / DEG).toBeCloseTo(10, 6); // clamped
  });

  it("is the shadow of the high edge on a flat roof, and zero with the sun behind", () => {
    const sun = designSunDirection(LONDON, 0);
    const south: Vec3 = [0, 0, 1];
    const rise = mountRise(2, 25);
    expect(rise).toBeCloseTo(2 * Math.sin(25 * DEG), 9);
    const altitude = Math.asin(sun[1]);
    expect(autoRowGap([0, 1, 0], south, rise, sun)).toBeCloseTo(rise / Math.tan(altitude), 6);
    expect(autoRowGap([0, 1, 0], [0, 0, -1], rise, sun)).toBe(0);
    expect(autoRowGap([0, 1, 0], south, 0, sun)).toBe(0);
  });
});

describe("tilted panels", () => {
  const facing = facingAxis(flatFrame, "downslope", LONDON, 0);
  const mount = { tiltDeg: 25, facing: "downslope" as const };

  it("keeps the flat layout with no tilt", () => {
    const spec = mountSpec(PANEL, "portrait", { tiltDeg: 0, facing: "east" }, { axis: "u", sign: 1 }, 1, 0.3, 5);
    // Portrait's long side runs along the facing axis (here u), as it would once tilted.
    expect([spec.w, spec.h, spec.rowGapU, spec.rowGapV]).toEqual([2, 1, undefined, undefined]);
    const down = mountSpec(PANEL, "portrait", { tiltDeg: 0, facing: "downslope" }, { axis: "v", sign: -1 }, 1, 0.3, 5);
    expect([down.w, down.h]).toEqual([1, 2]);
    expect(spec.mount.tiltDeg).toBe(0);
    expect(mountedPanelShape(flatFrame, { cu: 0, cv: 0, w: 1, h: 2 }, spec, options("p")).kind).toBe("box");
  });

  it("shortens the footprint up the panel and spaces the rows", () => {
    const spec = mountSpec(PANEL, "portrait", mount, facing, 1, 0.3, 3);
    expect(spec.w).toBeCloseTo(1, 9);
    expect(spec.h).toBeCloseTo(2 * Math.cos(25 * DEG), 9);
    expect(spec.rowGapV).toBe(3);
    expect(spec.rowGapU).toBe(0);
    const landscape = mountSpec(PANEL, "landscape", mount, facing, 1, 0.3, 0);
    expect(landscape.w).toBeCloseTo(2, 9);
    expect(landscape.h).toBeCloseTo(Math.cos(25 * DEG), 9);

    const outline = faceOutline(flatFrame, flatQuad(-5, -10, 5, 10, 0));
    const rects = fillRegion(outline, spec);
    const rows = [...new Set(rects.map((r) => r.cv.toFixed(6)))].map(Number).sort((a, b) => a - b);
    expect(rows.length).toBeGreaterThan(2);
    for (let i = 1; i < rows.length; i += 1) expect(rows[i] - rows[i - 1]).toBeCloseTo(spec.h + spec.gap + 3, 5);
  });

  it("draws a wedge on the footprint whose top faces south at 25°", () => {
    const spec = mountSpec(PANEL, "portrait", mount, facing, 1, 0.3, 0);
    const rect = { cu: 1, cv: 2, w: spec.w, h: spec.h };
    const shape = mountedPanelShape(flatFrame, rect, spec, { ...options("w"), standoffM: 0.1 });
    expect(shape.kind).toBe("wedge");
    expect(shape.solarPanel).toEqual({ panelTypeId: PANEL.id, tiltDeg: 25, facing: "downslope" });
    expect(Math.hypot(shape.width, shape.height)).toBeCloseTo(2, 5);

    // Every vertex over the footprint, between the standoff and the high edge.
    const positions = buildShapeWorldGeometry(shape).getAttribute("position").array;
    let lowest = Infinity, highest = -Infinity;
    for (let i = 0; i < positions.length; i += 3) {
      const [x, y, z] = [positions[i], positions[i + 1], positions[i + 2]];
      expect(Math.abs(x - rect.cu)).toBeLessThanOrEqual(rect.w / 2 + 1e-4);
      expect(Math.abs(-z - rect.cv)).toBeLessThanOrEqual(rect.h / 2 + 1e-4);
      lowest = Math.min(lowest, y);
      highest = Math.max(highest, y);
      // The high edge is at the north (−Z) end: the panel faces south.
      if (y > 0.1 + 1e-4) expect(-z).toBeGreaterThan(rect.cv);
    }
    expect(lowest).toBeCloseTo(0.1, 4);
    expect(highest).toBeCloseTo(0.1 + 2 * Math.sin(25 * DEG), 4);

    const pose = panelPose(shape);
    expect(pose.tiltDeg).toBeCloseTo(25, 4);
    expect(pose.azimuthDeg).toBeCloseTo(180, 4);
    expect(pose.baseNormal[1]).toBeCloseTo(1, 9);
    expect(pose.baseCentre[1]).toBeCloseTo(0.1, 6);
    const back = poseRectOnFrame(flatFrame, pose);
    expect([back.cu, back.cv, back.w, back.h].map((n) => Math.round(n * 1e4) / 1e4)).toEqual([rect.cu, rect.cv, rect.w, rect.h].map((n) => Math.round(n * 1e4) / 1e4));
    expect(panelMountOf(shape)).toEqual(mount);
    expect(panelOrientationOf(shape)).toBe("portrait");
  });

  it("adds to or takes from the roof pitch, and is matched by its base", () => {
    const roof = gableRoof(0, 10, 0, 8, 3, 2.8);
    const result = analyseRoofShading(roof, london, { cellSizeM: 0.5 });
    const faces = analysedFaces(result.faces);
    const southIndex = result.faces.findIndex((f) => f.face.azimuthDeg > 90 && f.face.azimuthDeg < 270);
    const south = faces[southIndex];
    const pitch = south.shading.face.tiltDeg;
    const frame = south.outline.frame;
    const place = (facingName: "downslope" | "upslope", cv: number) => {
      const m = { tiltDeg: 15, facing: facingName };
      const spec = mountSpec(PANEL, "portrait", m, facingAxis(frame, facingName, LONDON, 0), 1, 0.3, 0);
      return mountedPanelShape(frame, { cu: 0, cv, w: spec.w, h: spec.h }, spec, options(facingName));
    };
    // Up near the ridge, where the panel's raised edge is closer to the north slope than to its own face's middle.
    const top = (south.outline.max[1] - 1.2);
    const steeper = panelPose(place("downslope", top));
    const flatter = panelPose(place("upslope", top));
    expect(steeper.tiltDeg).toBeCloseTo(pitch + 15, 3);
    expect(steeper.azimuthDeg).toBeCloseTo(180, 3);
    expect(flatter.tiltDeg).toBeCloseTo(pitch - 15, 3);
    expect(flatter.azimuthDeg).toBeCloseTo(180, 3);
    expect(panelFaceIndex(steeper, faces, 1.5)).toBe(southIndex);
    expect(panelFaceIndex(flatter, faces, 1.5)).toBe(southIndex);
  });

  it("gives a 25° panel on a flat roof the yield of a 25° face", () => {
    const roof = flatQuad(-5, -5, 5, 5, 3);
    const faces = analysedFaces(analyseRoofShading(roof, london, { cellSizeM: 0.5 }).faces);
    const frame = faces[0].outline.frame;
    const spec = mountSpec(PANEL, "portrait", mount, facingAxis(frame, "downslope", LONDON, 0), 1, 0.3, 0);
    const shape = mountedPanelShape(frame, { cu: 0, cv: 0, w: spec.w, h: spec.h }, spec, options("w"));
    const result = arrayYield(placedPanels([shape]), library, london, faces, { metresPerUnit: 1 });
    expect(result.unmatchedCount).toBe(0);
    const expected = pvYield(london, { tiltDeg: 25, azimuthDeg: 180 }, { kWp: PANEL.wattsPeak / 1000, tempCoeffPerC: PANEL.tempCoefficient / 100 });
    expect(result.annualKwh).toBeCloseTo(expected.annual.energyKwh, 3);
  });
});

describe("re-mounting placed panels", () => {
  const context = { latitude: LONDON, northAngleDeg: 0, metresPerUnit: 1 };
  const flatBox = { ...panelShape(flatFrame, { cu: 2, cv: 1, w: 1, h: 2 }, options("p")), locked: true };

  it("tilts a flat panel in place and lays it flat again", () => {
    const tilted = remountPanelShape(flatBox, PANEL, { tiltDeg: 30, facing: "downslope" }, "portrait", context);
    expect(tilted.kind).toBe("wedge");
    expect(tilted.id).toBe("p");
    expect(tilted.locked).toBe(true);
    const pose = panelPose(tilted);
    expect(pose.tiltDeg).toBeCloseTo(30, 4);
    expect(pose.azimuthDeg).toBeCloseTo(180, 4);
    const before = panelPose(flatBox);
    const under = (p: typeof pose) => [p.baseCentre[0], p.baseCentre[2]].map((n) => Math.round(n * 1e6) / 1e6);
    expect(under(pose)).toEqual(under(before));

    const east = remountPanelShape(tilted, PANEL, { tiltDeg: 30, facing: "east" }, "portrait", context);
    expect(panelPose(east).azimuthDeg).toBeCloseTo(90, 4);

    const back = remountPanelShape(tilted, PANEL, { tiltDeg: 0, facing: "downslope" }, "portrait", context);
    expect(back.kind).toBe("box");
    expect(back.solarPanel).toEqual({ panelTypeId: PANEL.id });
    expect(back.width).toBeCloseTo(flatBox.width, 6);
    expect(back.depth).toBeCloseTo(flatBox.depth, 6);
    expect(back.x).toBeCloseTo(flatBox.x, 6);
    expect(back.z).toBeCloseTo(flatBox.z, 6);
    expect(back.elevation).toBeCloseTo(flatBox.elevation!, 6);
  });

  it("keeps a flat panel's heading when it is tilted, with north turned off-grid", () => {
    // North at 233°: south on a flat roof is nearer the model's X axis than its Z axis.
    const turned = { latitude: LONDON, northAngleDeg: 233, metresPerUnit: 1 };
    const facing = facingAxis(flatFrame, "downslope", LONDON, 233);
    expect(facing.axis).toBe("u");
    const longSide = (shape: WorkplaneShape) => {
      const pose = panelPose(shape, 233);
      const across: Vec3 = [pose.x[2], 0, -pose.x[0]];
      const xLength = shape.kind === "wedge" ? Math.hypot(shape.width, shape.height) : shape.width;
      return xLength >= shape.depth ? pose.x.map((n) => Math.abs(Math.round(n))) : across.map((n) => Math.abs(Math.round(n)));
    };
    for (const orientation of ["portrait", "landscape"] as const) {
      const spec = mountSpec(PANEL, orientation, { tiltDeg: 0, facing: "downslope" }, facing, 1, 0.3, 0);
      const box = mountedPanelShape(flatFrame, { cu: 0, cv: 0, w: spec.w, h: spec.h }, spec, options("b"));
      expect(panelOrientationOf(box, turned)).toBe(orientation);
      const tilted = remountPanelShape(box, PANEL, { tiltDeg: 45, facing: "downslope" }, orientation, turned);
      expect(panelOrientationOf(tilted, turned)).toBe(orientation);
      expect(longSide(tilted)).toEqual(longSide(box));
      // Switching a flat box's orientation turns it a quarter, and tilting it then doesn't.
      const other = orientation === "portrait" ? "landscape" : "portrait";
      const switched = remountPanelShape(box, PANEL, { tiltDeg: 0, facing: "downslope" }, other, turned);
      expect(panelOrientationOf(switched, turned)).toBe(other);
      const switchedTilted = remountPanelShape(switched, PANEL, { tiltDeg: 45, facing: "downslope" }, other, turned);
      expect(longSide(switchedTilted)).toEqual(longSide(switched));
    }
  });

  it("follows its type's size and keeps its mount", () => {
    const tilted = remountPanelShape(flatBox, PANEL, { tiltDeg: 30, facing: "downslope" }, "landscape", context);
    expect(panelOrientationOf(tilted)).toBe("landscape");
    expect(panelMatchesType(tilted, PANEL, 1)).toBe(true);
    expect(panelMatchesType(flatBox, PANEL, 1)).toBe(true);
    const bigger = { ...PANEL, height: 2.4 };
    expect(panelMatchesType(tilted, bigger, 1)).toBe(false);
    const resized = remountPanelShape(tilted, bigger, panelMountOf(tilted), panelOrientationOf(tilted), context);
    expect(panelMatchesType(resized, bigger, 1)).toBe(true);
    expect(panelMountOf(resized)).toEqual({ tiltDeg: 30, facing: "downslope" });
    expect(resized.depth).toBeCloseTo(2.4, 6);
  });

  it("counts a tilt change as a shape change", () => {
    const a = mountedPanelShape(flatFrame, { cu: 0, cv: 0, w: 1, h: 1.8 }, mountSpec(PANEL, "portrait", { tiltDeg: 25, facing: "downslope" }, { axis: "v", sign: -1 }, 1, 0.3, 0), options("w"));
    expect(workplaneShapesEqual(a, { ...a, solarPanel: { ...a.solarPanel!, tiltDeg: 30 } } as WorkplaneShape)).toBe(false);
    expect(workplaneShapesEqual(a, { ...a, solarPanel: { ...a.solarPanel!, facing: "east" } } as WorkplaneShape)).toBe(false);
    expect(axisVector(flatFrame, { axis: "v", sign: -1 })).toEqual([-0, -0, 1]);
    expect(dot(axisVector(flatFrame, { axis: "u", sign: 1 }), [1, 0, 0])).toBe(1);
  });
});
