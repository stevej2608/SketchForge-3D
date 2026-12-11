import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { importSkfProject } from "@/lib/skfProject";
import { buildShapeWorldGeometry } from "@/lib/shapeGeometry";
import { findRoofFaces } from "@/lib/solar/planarFaces";

// Checks the solar test fixtures in tests/fixtures/solar (see its README.md).
// Every model in models/models.json must load; any non-null `expect` field is verified.

const fixturesDir = path.resolve(__dirname, "../fixtures/solar");
const modelsDir = path.join(fixturesDir, "models");
const referenceDir = path.join(fixturesDir, "reference");

type SolarFixtureModel = {
  id: string;
  file: string;
  description: string;
  scale: string;
  metresPerUnit: number;
  scaleConfirmed: boolean;
  northAngleDeg: number | null;
  expect: {
    shapeCount?: number | null;
    /** Placed solar panels (shapes tagged `solarPanel`). */
    panelCount?: number | null;
    triangleCount?: number | null;
    sizeUnits?: { width: number; depth: number; height: number } | null;
    roofFaceCount?: number | null;
  };
};

const manifest = JSON.parse(readFileSync(path.join(modelsDir, "models.json"), "utf8")) as { models: SolarFixtureModel[] };

describe("solar fixture manifest", () => {
  it("lists every .skf in models/ exactly once", () => {
    const onDisk = readdirSync(modelsDir).filter((name) => name.endsWith(".skf")).sort();
    const listed = manifest.models.map((model) => model.file).sort();
    expect(listed).toEqual(onDisk);
    expect(new Set(manifest.models.map((model) => model.id)).size).toBe(manifest.models.length);
  });
});

describe.each(manifest.models)("solar fixture model $id", (model) => {
  it("loads and matches its expectations", async () => {
    const file = path.join(modelsDir, model.file);
    expect(existsSync(file)).toBe(true);
    expect(model.metresPerUnit).toBeGreaterThan(0);

    const project = await importSkfProject(new Uint8Array(readFileSync(file)));
    expect(project.shapes.length).toBeGreaterThan(0);

    const { shapeCount, panelCount, triangleCount, sizeUnits, roofFaceCount } = model.expect;
    if (shapeCount != null) expect(project.shapes.length).toBe(shapeCount);
    if (panelCount != null) expect(project.shapes.filter((shape) => shape.solarPanel).length).toBe(panelCount);
    if (triangleCount != null) {
      const total = project.shapes.reduce((sum, shape) => sum + (shape.importedMesh?.triangleCount ?? 0), 0);
      expect(total).toBe(triangleCount);
    }
    if (sizeUnits != null && project.shapes.length === 1) {
      const [shape] = project.shapes;
      expect(shape.width).toBeCloseTo(sizeUnits.width, 1);
      expect(shape.depth).toBeCloseTo(sizeUnits.depth, 1);
      expect(shape.height).toBeCloseTo(sizeUnits.height, 1);
    }
    if (roofFaceCount != null) {
      // Placed panels aren't roof: the solar planner leaves them out of the analysed scene too.
      const count = project.shapes.filter((shape) => !shape.solarPanel).reduce((sum, shape) => {
        const geometry = buildShapeWorldGeometry(shape);
        const faces = findRoofFaces(geometry.getAttribute("position").array, { metresPerUnit: model.metresPerUnit });
        geometry.dispose();
        return sum + faces.length;
      }, 0);
      expect(count).toBe(roofFaceCount);
    }
  });
});

describe("solar reference data", () => {
  const pvgisFiles = readdirSync(referenceDir).filter((name) => name.startsWith("pvgis-"));
  const nasaFiles = readdirSync(referenceDir).filter((name) => name.startsWith("nasa-power-"));

  it.each(pvgisFiles)("%s has 12 months that sum to the annual total", (name) => {
    const data = JSON.parse(readFileSync(path.join(referenceDir, name), "utf8"));
    const monthly = data.outputs.monthly.fixed as { month: number; E_m: number }[];
    expect(monthly.map((entry) => entry.month)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    const sum = monthly.reduce((total, entry) => total + entry.E_m, 0);
    expect(sum).toBeCloseTo(data.outputs.totals.fixed.E_y, 0);
  });

  it.each(nasaFiles)("%s has monthly GHI and temperature", (name) => {
    const data = JSON.parse(readFileSync(path.join(referenceDir, name), "utf8"));
    for (const key of ["ALLSKY_SFC_SW_DWN", "CLRSKY_SFC_SW_DWN", "T2M"]) {
      const series = data.properties.parameter[key] as Record<string, number>;
      expect(Object.keys(series)).toEqual(expect.arrayContaining(["JAN", "JUN", "DEC", "ANN"]));
    }
  });
});
