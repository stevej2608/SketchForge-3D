import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { importSkfProject } from "@/lib/skfProject";
import { buildShapeWorldGeometry } from "@/lib/shapeGeometry";
import {
  findPlanarFaces,
  findRoofFaces,
  isFaceBuried,
  normalOrientation,
  roofFaces,
  type PlanarFace,
} from "@/lib/solar/planarFaces";

type P = [number, number, number];

/** Axis-aligned box as 12 outward-wound triangles (non-indexed soup). */
function box(min: P, max: P): number[] {
  const [x0, y0, z0] = min;
  const [x1, y1, z1] = max;
  const quad = (a: P, b: P, c: P, d: P) => [...a, ...b, ...c, ...a, ...c, ...d];
  return [
    ...quad([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]), // top (+y)
    ...quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]), // bottom (−y)
    ...quad([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]), // +x
    ...quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]), // −x
    ...quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]), // +z
    ...quad([x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]), // −z
  ];
}

/** Gable roof prism: ridge along x at height h above y0, eaves at z0 and z1. */
function gableRoof(x0: number, x1: number, z0: number, z1: number, y0: number, h: number): number[] {
  const zm = (z0 + z1) / 2;
  const ridgeA: P = [x0, y0 + h, zm];
  const ridgeB: P = [x1, y0 + h, zm];
  return [
    // −z slope
    x0, y0, z0, ...ridgeA, ...ridgeB, x0, y0, z0, ...ridgeB, x1, y0, z0,
    // +z slope
    x0, y0, z1, x1, y0, z1, ...ridgeB, x0, y0, z1, ...ridgeB, ...ridgeA,
    // gable ends
    x0, y0, z0, x0, y0, z1, ...ridgeA,
    x1, y0, z0, ...ridgeB, x1, y0, z1,
  ];
}

/** A w×d horizontal plane at height y, split into n×n quads, optionally with y jitter. */
function grid(w: number, d: number, y: number, n: number, jitter = 0): number[] {
  let seed = 1;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
  const heights = Array.from({ length: (n + 1) * (n + 1) }, () => y + random() * jitter);
  const at = (i: number, j: number): P => [(i / n) * w, heights[j * (n + 1) + i], (j / n) * d];
  const out: number[] = [];
  for (let j = 0; j < n; j += 1) {
    for (let i = 0; i < n; i += 1) {
      out.push(...at(i, j), ...at(i, j + 1), ...at(i + 1, j + 1), ...at(i, j), ...at(i + 1, j + 1), ...at(i + 1, j));
    }
  }
  return out;
}

const byTilt = (faces: PlanarFace[], tilt: number) => faces.filter((face) => Math.abs(face.tiltDeg - tilt) < 0.5);

describe("normalOrientation", () => {
  it("measures tilt from straight up and azimuth clockwise from north (−Z)", () => {
    expect(normalOrientation([0, 1, 0])).toEqual({ tiltDeg: 0, azimuthDeg: 180 });
    expect(normalOrientation([0, 0, -1]).azimuthDeg).toBeCloseTo(0, 9);
    expect(normalOrientation([1, 0, 0]).azimuthDeg).toBeCloseTo(90, 9);
    expect(normalOrientation([0, 0, 1]).azimuthDeg).toBeCloseTo(180, 9);
    expect(normalOrientation([-1, 0, 0]).azimuthDeg).toBeCloseTo(270, 9);
    expect(normalOrientation([0, 0, 1]).tiltDeg).toBeCloseTo(90, 9);
    expect(normalOrientation([0, -1, 0]).tiltDeg).toBeCloseTo(180, 9);
    expect(normalOrientation([0, 1, 1]).tiltDeg).toBeCloseTo(45, 9);
  });

  it("subtracts the north angle, matching sunDirectionScene", () => {
    // North at scene bearing 90 (+X): a face looking along +Z (bearing 180) faces true azimuth 90 (east).
    expect(normalOrientation([0, 0, 1], 90).azimuthDeg).toBeCloseTo(90, 9);
    expect(normalOrientation([0, 0, -1], 90).azimuthDeg).toBeCloseTo(270, 9);
    expect(normalOrientation([1, 0, 0], 90).azimuthDeg).toBeCloseTo(0, 9);
  });
});

describe("findPlanarFaces", () => {
  it("returns nothing for an empty mesh", () => {
    expect(findPlanarFaces([])).toEqual([]);
  });

  it("splits a box into its six sides with the right areas and directions", () => {
    const faces = findPlanarFaces(box([0, 0, 0], [4, 2, 3]));
    expect(faces).toHaveLength(6);
    expect(faces.map((face) => face.id)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(faces.every((face) => face.triangles.length === 2)).toBe(true);

    const top = faces.find((face) => face.tiltDeg < 1)!;
    expect(top.areaUnits2).toBeCloseTo(12, 9);
    expect(top.normal[1]).toBeCloseTo(1, 9);
    expect(top.offset).toBeCloseTo(2, 9);
    expect(top.centroid).toEqual([2, 2, 1.5].map((v) => expect.closeTo(v, 9)));
    expect(top.min).toEqual([0, 2, 0]);
    expect(top.max).toEqual([4, 2, 3]);
    expect(faces.find((face) => face.tiltDeg > 179)!.areaUnits2).toBeCloseTo(12, 9);

    const walls = byTilt(faces, 90);
    expect(walls.map((face) => Math.round(face.azimuthDeg)).sort((a, b) => a - b)).toEqual([0, 90, 180, 270]);
    expect(walls.find((face) => Math.round(face.azimuthDeg) === 90)!.areaUnits2).toBeCloseTo(6, 9);
    expect(walls.find((face) => Math.round(face.azimuthDeg) === 180)!.areaUnits2).toBeCloseTo(8, 9);
  });

  it("sorts largest first and converts area with metresPerUnit", () => {
    const faces = findPlanarFaces(box([0, 0, 0], [40, 20, 30]), { metresPerUnit: 0.1 });
    expect(faces[0].areaUnits2).toBeCloseTo(1200, 6);
    expect(faces[0].areaM2).toBeCloseTo(12, 6);
    for (let i = 1; i < faces.length; i += 1) expect(faces[i - 1].areaUnits2).toBeGreaterThanOrEqual(faces[i].areaUnits2);
  });

  it("finds both slopes of a gable roof with their pitch and aspect", () => {
    // 6 wide eaves-to-eaves, 1.732 high: 30° pitch. Slopes look north (−z) and south (+z).
    const faces = findPlanarFaces(gableRoof(0, 10, 0, 6, 3, Math.sqrt(3)), { metresPerUnit: 1 });
    const slopes = byTilt(faces, 30);
    expect(slopes).toHaveLength(2);
    expect(slopes.map((face) => Math.round(face.azimuthDeg)).sort((a, b) => a - b)).toEqual([0, 180]);
    // Each slope: 10 long × sqrt(3² + 3) = 10 × 3.464 = 34.64.
    for (const slope of slopes) expect(slope.areaM2).toBeCloseTo(10 * Math.sqrt(12), 6);
  });

  it("applies the north angle to every face", () => {
    const faces = findPlanarFaces(gableRoof(0, 10, 0, 6, 3, Math.sqrt(3)), { northAngleDeg: 90 });
    expect(byTilt(faces, 30).map((face) => Math.round(face.azimuthDeg)).sort((a, b) => a - b)).toEqual([90, 270]);
  });

  it("keeps coplanar but separate patches apart", () => {
    const faces = findPlanarFaces([...box([0, 0, 0], [1, 1, 1]), ...box([3, 0, 0], [4, 1, 1])]);
    expect(faces).toHaveLength(12);
    expect(faces.filter((face) => face.tiltDeg < 1)).toHaveLength(2);
  });

  it("merges a finely meshed, slightly noisy plane into one face", () => {
    const faces = findPlanarFaces(grid(10, 10, 0, 20, 0.002), { offsetTolerance: 0.01 });
    expect(faces).toHaveLength(1);
    expect(faces[0].triangles).toHaveLength(800);
    expect(faces[0].areaUnits2).toBeCloseTo(100, 2);
  });

  it("breaks a plane apart when the noise is above tolerance", () => {
    const faces = findPlanarFaces(grid(10, 10, 0, 20, 0.2), { offsetTolerance: 0.01, angleToleranceDeg: 1 });
    expect(faces.length).toBeGreaterThan(1);
  });

  it("does not merge slopes that differ by more than the angle tolerance", () => {
    const shallow = findPlanarFaces(gableRoof(0, 10, 0, 6, 3, 0.1), { angleToleranceDeg: 1 });
    expect(byTilt(shallow, 1.9)).toHaveLength(2);
    const merged = findPlanarFaces(gableRoof(0, 10, 0, 6, 3, 0.1), { angleToleranceDeg: 5, offsetTolerance: 0.2 });
    expect(merged.filter((face) => face.tiltDeg < 5)).toHaveLength(1);
  });

  it("leaves degenerate triangles out and drops faces below minAreaM2", () => {
    const sliver = [0, 0, 0, 1, 0, 0, 2, 0, 0];
    const faces = findPlanarFaces([...box([0, 0, 0], [2, 2, 2]), ...sliver]);
    expect(faces).toHaveLength(6);
    expect(faces.flatMap((face) => face.triangles)).not.toContain(12);
    expect(findPlanarFaces(box([0, 0, 0], [2, 1, 1]), { minAreaM2: 1.5 })).toHaveLength(4);
  });
});

describe("roof faces", () => {
  // A 10×10 box, 3 high, with an overlapping gable roof on top whose base sits on the box top.
  const house = [...box([0, 0, 0], [10, 3, 10]), ...gableRoof(-0.5, 10.5, -0.5, 10.5, 3, Math.tan(35 * (Math.PI / 180)) * 5.5)];

  it("keeps up-facing faces that are not too steep and big enough", () => {
    const faces = findPlanarFaces(house);
    const roofs = roofFaces(faces, { minAreaM2: 1 });
    // Both slopes plus the box top (still a candidate until buried faces are checked).
    expect(roofs).toHaveLength(3);
    expect(roofs.every((face) => face.tiltDeg <= 75)).toBe(true);
    expect(roofFaces(faces, { maxTiltDeg: 20 })).toHaveLength(1);
    expect(roofFaces(faces, { minTopY: 3.5 })).toHaveLength(2);
  });

  it("drops a face buried under an overlapping shape", () => {
    const faces = findPlanarFaces(house);
    const top = faces.find((face) => face.tiltDeg < 1 && face.normal[1] > 0)!;
    expect(isFaceBuried(house, top)).toBe(true);
    const slopes = byTilt(faces, 35);
    expect(slopes).toHaveLength(2);
    for (const slope of slopes) expect(isFaceBuried(house, slope)).toBe(false);

    const roofs = findRoofFaces(house);
    expect(roofs.map((face) => Math.round(face.tiltDeg))).toEqual([35, 35]);
    expect(roofs.map((face) => face.id)).toEqual([0, 1]);
  });

  it("keeps a face that is only partly covered", () => {
    const partly = [...box([0, 0, 0], [10, 3, 10]), ...box([0, 3, 0], [5, 6, 5])];
    const roofs = findRoofFaces(partly, { minAreaM2: 1 });
    expect(roofs.map((face) => Math.round(face.areaM2)).sort((a, b) => a - b)).toEqual([25, 100]);
  });
});

describe("Simple Solar fixture", () => {
  const modelsDir = path.resolve(__dirname, "../fixtures/solar/models");

  it("finds the hip roof, gable roof and flat roofs, and skips buried box tops", async () => {
    const project = await importSkfProject(new Uint8Array(readFileSync(path.join(modelsDir, "simple-solar.skf"))));
    const geometry = buildShapeWorldGeometry(project.shapes[0]);
    const positions = geometry.getAttribute("position").array;
    expect(positions.length / 9).toBe(5808);

    const all = findPlanarFaces(positions, { metresPerUnit: 0.1 });
    expect(all.length).toBeGreaterThan(100);
    expect(all.reduce((sum, face) => sum + face.triangles.length, 0)).toBeLessThanOrEqual(5808);

    const roofs = findRoofFaces(positions, { metresPerUnit: 0.1 });
    expect(roofs).toHaveLength(9);

    // Hip roof on the main house: two long 22° slopes facing −Z/+Z, two 32° hip ends facing ±X.
    const hipSides = byTilt(roofs, 22.2);
    expect(hipSides).toHaveLength(2);
    expect(hipSides.map((face) => Math.round(face.azimuthDeg)).sort((a, b) => a - b)).toEqual([0, 180]);
    for (const face of hipSides) expect(face.areaM2).toBeCloseTo(35.8, 0);
    const hipEnds = roofs.filter((face) => Math.abs(face.tiltDeg - 32.1) < 0.3);
    expect(hipEnds.map((face) => Math.round(face.azimuthDeg)).sort((a, b) => a - b)).toEqual([90, 270]);

    // Gable roof on the wing: 30° slopes facing ±X.
    const gable = byTilt(roofs, 30.1);
    expect(gable.map((face) => Math.round(face.azimuthDeg)).sort((a, b) => a - b)).toEqual([90, 270]);
    for (const face of gable) expect(face.areaM2).toBeCloseTo(34.6, 0);

    // Three flat roofs; the box tops hidden under the hip and gable roofs are gone.
    const flat = roofs.filter((face) => face.tiltDeg < 1);
    expect(flat.map((face) => Math.round(face.areaM2)).sort((a, b) => a - b)).toEqual([19, 49, 105]);
    expect(flat.map((face) => Math.round(face.max[1])).sort((a, b) => a - b)).toEqual([21, 29, 71]);
    expect(all.filter((face) => face.tiltDeg < 1 && [52, 64].includes(Math.round(face.max[1])))).toHaveLength(2);
    geometry.dispose();
  });
});
