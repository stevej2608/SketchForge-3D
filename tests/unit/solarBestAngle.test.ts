import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { importSkfProject } from "@/lib/skfProject";
import { buildShapeWorldGeometry } from "@/lib/shapeGeometry";
import { angleReport, bestInGrid, gridTotals, measureExposure, mountOptions, nearBest, planeExposure, seasonMonths, sumMonths, sweepAngles } from "@/lib/solar/bestAngle";
import { clearSkyClimate, yearSkySamples, type MonthlyClimate } from "@/lib/solar/climate";
import { panelPose, type FaceFrame } from "@/lib/solar/panelLayout";
import { mountSpec, mountedPanelShape, facingAxis } from "@/lib/solar/panelMount";
import { BUILT_IN_PANEL_TYPES } from "@/lib/solar/panelTypes";
import { placedPanels } from "@/lib/solar/panelYield";
import { planeIrradiationByMonth } from "@/lib/solar/pvYield";
import { buildRayScene } from "@/lib/solar/rayScene";
import type { Vec3 } from "@/lib/solar/planarFaces";

const LONDON = 51.5072;
const london = yearSkySamples(clearSkyClimate(LONDON, -0.1276), { stepMinutes: 30 });
const empty = buildRayScene(new Float32Array(0));
const ALL = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

/** Vertical wall in the plane x = x0, facing ±x (two-sided for rays anyway). */
function wallX(x0: number, z0: number, z1: number, height: number): Float32Array {
  return Float32Array.from([x0, 0, z0, x0, height, z0, x0, height, z1, x0, 0, z0, x0, height, z1, x0, 0, z1]);
}

describe("plane exposure", () => {
  it("matches planeIrradiationByMonth with nothing in the way", () => {
    const exposure = measureExposure(empty, [[0, 0, 0]], london, 0);
    expect(exposure.skyOpen.every((v) => v === 1)).toBe(true);
    for (const plane of [{ tiltDeg: 0, azimuthDeg: 180 }, { tiltDeg: 35, azimuthDeg: 180 }, { tiltDeg: 50, azimuthDeg: 250 }]) {
      const ours = planeExposure(exposure, london, plane);
      const reference = planeIrradiationByMonth(london, plane);
      ours.monthly.forEach((value, m) => expect(value).toBeCloseTo(reference[m], 6));
      ours.unshadedMonthly.forEach((value, m) => expect(value).toBeCloseTo(reference[m], 6));
      ours.monthly.forEach((value, m) => expect(ours.morning[m] + ours.afternoon[m]).toBeCloseTo(value, 6));
    }
  });

  it("sees the afternoon sun past a wall to the east", () => {
    // North 0: scene +X is east. A 6 m wall 1 m east of the point blocks the morning sun.
    const exposure = measureExposure(buildRayScene(wallX(1, -20, 20, 6)), [[0, 0.05, 0]], london, 0);
    const flat = planeExposure(exposure, london, { tiltDeg: 0, azimuthDeg: 180 });
    const morning = sumMonths(flat.morning, ALL);
    const afternoon = sumMonths(flat.afternoon, ALL);
    expect(afternoon).toBeGreaterThan(morning * 1.3);
    expect(sumMonths(flat.unshadedMorning, ALL) / sumMonths(flat.unshadedAfternoon, ALL)).toBeCloseTo(1, 1);

    const grid = sweepAngles(exposure, london, { tiltStepDeg: 5, azimuthStepDeg: 15, maxTiltDeg: 75 });
    const best = bestInGrid(grid, ALL);
    expect(best.azimuthDeg).toBeGreaterThan(190);
    expect(best.azimuthDeg).toBeLessThan(290);
    expect(best.tiltDeg).toBeGreaterThan(0);
  });
});

describe("angle sweep", () => {
  const exposure = measureExposure(empty, [[0, 0, 0]], london, 0);
  const grid = sweepAngles(exposure, london, { tiltStepDeg: 5, azimuthStepDeg: 15 });

  it("finds the usual London optimum with nothing in the way", () => {
    const best = bestInGrid(grid, ALL);
    expect(best.azimuthDeg).toBe(180);
    expect(best.tiltDeg).toBeGreaterThanOrEqual(30);
    expect(best.tiltDeg).toBeLessThanOrEqual(45);
  });

  it("goes steeper for winter and flatter for summer, by hemisphere", () => {
    expect(seasonMonths("winter", LONDON)).toEqual([10, 11, 0, 1]);
    expect(seasonMonths("winter", -33)).toEqual([4, 5, 6, 7]);
    const winter = bestInGrid(grid, seasonMonths("winter", LONDON));
    const summer = bestInGrid(grid, seasonMonths("summer", LONDON));
    expect(winter.tiltDeg).toBeGreaterThanOrEqual(55);
    expect(summer.tiltDeg).toBeLessThanOrEqual(25);
    expect(winter.azimuthDeg).toBe(180);
  });

  it("brackets the best within the near-best region", () => {
    const best = bestInGrid(grid, ALL);
    const near = nearBest(grid, gridTotals(grid, ALL), best.kwhM2, 0.97);
    expect(near.anyAzimuth).toBe(false);
    expect(near.tiltMin).toBeLessThanOrEqual(best.tiltDeg);
    expect(near.tiltMax).toBeGreaterThanOrEqual(best.tiltDeg);
    // Symmetric about south with an open sky.
    expect(near.azimuthFrom).toBe(360 - near.azimuthTo);
    expect(near.azimuthFrom).toBeLessThan(180);
    expect(near.azimuthTo).toBeGreaterThan(180);
  });

  it("reports the cost of a seasonal angle over the year", () => {
    const report = angleReport({ exposure, months: london, grid, chosen: seasonMonths("winter", LONDON) });
    expect(report.seasonGainPct).toBeGreaterThan(5);
    expect(report.annualCostPct).toBeGreaterThan(0);
    expect(report.openShare).toBeCloseTo(1, 6);
    expect(report.byMonth).toHaveLength(12);
    expect(report.byMonth[11].tiltDeg).toBeGreaterThan(report.byMonth[5].tiltDeg);
    const year = angleReport({ exposure, months: london, grid, chosen: ALL });
    // The grid is Float32: equal to a few parts in a million.
    expect(year.seasonGainPct).toBeCloseTo(0, 4);
    expect(year.annualCostPct).toBeCloseTo(0, 4);
  });
});

describe("mount options", () => {
  const PANEL = BUILT_IN_PANEL_TYPES[0];
  const frames: [string, FaceFrame, number][] = [
    ["flat, north 0", { origin: [0, 0, 0], u: [1, 0, 0], v: [0, 0, -1], normal: [0, 1, 0] }, 0],
    ["flat, north 233", { origin: [0, 0, 0], u: [1, 0, 0], v: [0, 0, -1], normal: [0, 1, 0] }, 233],
    // South-facing 30° slope (north 0: south is +Z); v runs up the slope.
    ["pitched", { origin: [0, 0, 0], u: [1, 0, 0], v: [0, Math.sin(Math.PI / 6), -Math.cos(Math.PI / 6)], normal: [0, Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)] }, 0],
  ];

  it.each(frames)("gives the plane of the drawn panel (%s)", (_, frame, north) => {
    const options = mountOptions(frame, LONDON, north, 60, 15);
    expect(options[0].frameTiltDeg).toBe(0);
    for (const option of options.filter((o) => o.frameTiltDeg > 0)) {
      const mount = { tiltDeg: option.frameTiltDeg, facing: option.facing };
      const spec = mountSpec(PANEL, "portrait", mount, facingAxis(frame, option.facing, LONDON, north), 1, 0.3, 0);
      const shape = mountedPanelShape(frame, { cu: 0, cv: 0, w: spec.w, h: spec.h }, spec, { id: "p", name: "P", colour: "#000", panelTypeId: PANEL.id, metresPerUnit: 1 });
      const pose = panelPose(shape, north);
      expect(option.tiltDeg).toBeCloseTo(pose.tiltDeg, 4);
      // Flat (pitch cancelled) has no azimuth; at exactly vertical panelPose may flip the normal.
      if (pose.tiltDeg > 0.5 && pose.tiltDeg < 89.5) expect(option.azimuthDeg).toBeCloseTo(pose.azimuthDeg, 4);
    }
  });

  it("drops facings that land on the same axis", () => {
    const options = mountOptions(frames[0][1], LONDON, 0, 10, 10);
    expect(options.map((o) => o.facing)).toEqual(["downslope", "downslope", "upslope", "east", "west"]);
  });
});

describe("Simple Solar with panels", () => {
  it("favours the afternoon behind the house and gains little from a winter angle", async () => {
    const file = path.resolve(__dirname, "../fixtures/solar/models/simple-solar-with-panels.skf");
    const project = await importSkfProject(new Uint8Array(readFileSync(file)));
    const site = project.workspace.site!;
    const climate = project.workspace.solarClimate as MonthlyClimate;
    const parts: number[] = [];
    for (const shape of project.shapes.filter((s) => !s.solarPanel)) parts.push(...Array.from(buildShapeWorldGeometry(shape).getAttribute("position").array));
    const scene = buildRayScene(Float32Array.from(parts));
    const months = yearSkySamples(climate, { stepMinutes: 30 });
    // The three flat panels on the low flat roof, behind the house.
    const panels = placedPanels(project.shapes, site.northAngleDeg).filter((p) => Math.abs(p.baseCentre[1] - 30) < 3 && p.baseCentre[2] < -40);
    expect(panels).toHaveLength(3);
    const points = panels.map((p) => p.baseCentre.map((v, k) => v + p.baseNormal[k]) as Vec3);
    const exposure = measureExposure(scene, points, months, site.northAngleDeg, 256);
    const grid = sweepAngles(exposure, months);
    const report = angleReport({ exposure, months, grid, chosen: ALL, current: { tiltDeg: 0, azimuthDeg: 180 } });

    expect(report.split.afternoon).toBeGreaterThan(report.split.morning);
    expect(report.best.azimuthDeg).toBeGreaterThanOrEqual(200);
    expect(report.best.azimuthDeg).toBeLessThanOrEqual(260);
    expect(report.best.tiltDeg).toBeGreaterThanOrEqual(15);
    expect(report.best.tiltDeg).toBeLessThanOrEqual(35);
    expect(report.best.kwhM2 / report.flat.kwhM2).toBeGreaterThan(1.03);
    expect(report.current!.kwhM2).toBeCloseTo(report.flat.kwhM2, 6);

    const winter = angleReport({ exposure, months, grid, chosen: seasonMonths("winter", site.latitude) });
    // The house takes about half of the winter light (more of the direct sun).
    expect(winter.openShare).toBeLessThan(0.6);
    expect(winter.seasonGainPct).toBeLessThan(10);
  });
});
