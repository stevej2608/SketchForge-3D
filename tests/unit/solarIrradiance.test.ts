import { describe, expect, it } from "vitest";
import {
  clearSkyIrradiance,
  cosAngleOfIncidence,
  extraterrestrialNormal,
  incidenceAngleModifiers,
  planeOfArrayIrradiance,
  relativeAirMass,
} from "@/lib/solar/irradiance";

describe("irradiance basics", () => {
  it("varies extraterrestrial irradiance ±3.3% over the year", () => {
    expect(extraterrestrialNormal(1)).toBeCloseTo(1361 * 1.033, 0);
    expect(extraterrestrialNormal(183)).toBeLessThan(1320);
  });

  it("gives air mass 1 overhead and about 2 at 60°", () => {
    expect(relativeAirMass(0)).toBeCloseTo(1, 2);
    expect(relativeAirMass(60)).toBeCloseTo(2, 1);
    expect(relativeAirMass(95)).toBe(Infinity);
  });

  it("produces a plausible clear sky", () => {
    const overhead = clearSkyIrradiance(0, 172);
    expect(overhead.ghi).toBeGreaterThan(950);
    expect(overhead.ghi).toBeLessThan(1150);
    expect(overhead.dni).toBeGreaterThan(800);
    expect(overhead.dhi / overhead.ghi).toBeLessThan(0.2);
    expect(overhead.ghi).toBeCloseTo(overhead.dni + overhead.dhi, 5);
    // Hazier air: less beam, more diffuse.
    const hazy = clearSkyIrradiance(40, 172, { linkeTurbidity: 6 });
    const clean = clearSkyIrradiance(40, 172, { linkeTurbidity: 2.5 });
    expect(hazy.dni).toBeLessThan(clean.dni);
    expect(hazy.dhi).toBeGreaterThan(clean.dhi);
    expect(clearSkyIrradiance(91, 172)).toEqual({ ghi: 0, dni: 0, dhi: 0 });
  });

  it("computes the angle of incidence", () => {
    expect(cosAngleOfIncidence(0, 180, 0, 180)).toBeCloseTo(1);
    expect(cosAngleOfIncidence(30, 180, 30, 180)).toBeCloseTo(1); // panel facing the sun
    expect(cosAngleOfIncidence(60, 90, 90, 270)).toBeLessThan(0); // sun behind a west wall
  });
});

describe("planeOfArrayIrradiance", () => {
  const sky = { ghi: 600, dni: 700, dhi: 600 - 700 * Math.cos((45 * Math.PI) / 180) };
  const sun = { zenithDeg: 45, azimuthDeg: 180 };

  it("returns GHI on a flat plane", () => {
    const poa = planeOfArrayIrradiance(sun, sky, { tiltDeg: 0, azimuthDeg: 180 });
    expect(poa.global).toBeCloseTo(sky.ghi, 6);
    expect(poa.ground).toBeCloseTo(0, 9);
  });

  it("gives a south-facing tilt more than a north-facing one", () => {
    const south = planeOfArrayIrradiance(sun, sky, { tiltDeg: 45, azimuthDeg: 180 });
    const north = planeOfArrayIrradiance(sun, sky, { tiltDeg: 45, azimuthDeg: 0 });
    expect(south.beam).toBeCloseTo(sky.dni, 6); // normal to the sun
    expect(north.beam).toBeCloseTo(0, 9);
    expect(south.global).toBeGreaterThan(north.global);
  });

  it("adds circumsolar diffuse with hay-davies on a sun-facing plane", () => {
    const plane = { tiltDeg: 45, azimuthDeg: 180 };
    const iso = planeOfArrayIrradiance(sun, sky, plane, { skyModel: "isotropic" });
    const hd = planeOfArrayIrradiance(sun, sky, plane, { skyModel: "hay-davies", dayOfYear: 172 });
    expect(hd.skyDiffuse).toBeGreaterThan(iso.skyDiffuse);
    expect(hd.beam).toBe(iso.beam);
  });

  it("uses albedo for the ground term on a vertical wall", () => {
    const wall = planeOfArrayIrradiance(sun, sky, { tiltDeg: 90, azimuthDeg: 180 }, { albedo: 0.5 });
    expect(wall.ground).toBeCloseTo(sky.ghi * 0.25, 6);
  });
});

describe("incidenceAngleModifiers", () => {
  it("is 1 at normal incidence and falls to 0 at grazing", () => {
    expect(incidenceAngleModifiers(1, 30).beam).toBeCloseTo(1, 6);
    expect(incidenceAngleModifiers(0.5, 30).beam).toBeGreaterThan(0.9);
    expect(incidenceAngleModifiers(0, 30).beam).toBe(0);
  });

  it("gives diffuse modifiers a little below 1", () => {
    for (const tilt of [0, 35, 90]) {
      const iam = incidenceAngleModifiers(1, tilt);
      expect(iam.sky).toBeGreaterThan(0.85);
      expect(iam.sky).toBeLessThan(1);
    }
    // A flat plane sees no ground, so its ground modifier is irrelevant; tilted planes see it at grazing angles.
    for (const tilt of [35, 90]) {
      const iam = incidenceAngleModifiers(1, tilt);
      expect(iam.ground).toBeGreaterThan(0.4);
      expect(iam.ground).toBeLessThanOrEqual(iam.sky + 1e-12); // equal for a vertical wall
    }
  });
});
