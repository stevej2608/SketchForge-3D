import { describe, expect, it } from "vitest";
import { sunDirectionENU, sunPosition, timeZoneOffsetMinutes, zonedTimeToUtc } from "@/lib/solar/sunPosition";

describe("sunPosition", () => {
  it("matches the NREL SPA reference case (Golden CO, 2003-10-17 12:30:30 −07:00)", () => {
    // Reda & Andreas (2004) table A4.1: topocentric zenith 50.11162° (with refraction), azimuth 194.34024°.
    const sun = sunPosition(new Date(Date.UTC(2003, 9, 17, 19, 30, 30)), 39.742476, -105.1786);
    expect(90 - sun.apparentElevationDeg).toBeCloseTo(50.11162, 1);
    expect(sun.azimuthDeg).toBeCloseTo(194.34024, 1);
  });

  it("puts the equinox noon sun at 90° − latitude, due south, in London", () => {
    // Solar noon in London on 2025-03-20 is about 12:07 UTC.
    const sun = sunPosition(new Date(Date.UTC(2025, 2, 20, 12, 7)), 51.5072, -0.1276);
    expect(sun.elevationDeg).toBeCloseTo(90 - 51.5072, 0);
    expect(sun.azimuthDeg).toBeGreaterThan(178);
    expect(sun.azimuthDeg).toBeLessThan(182);
    expect(Math.abs(sun.declinationDeg)).toBeLessThan(0.5);
  });

  it("rises in the north-east and sets in the north-west at midsummer", () => {
    const morning = sunPosition(new Date(Date.UTC(2025, 5, 21, 4, 0)), 51.5072, -0.1276);
    const evening = sunPosition(new Date(Date.UTC(2025, 5, 21, 20, 0)), 51.5072, -0.1276);
    expect(morning.azimuthDeg).toBeGreaterThan(45);
    expect(morning.azimuthDeg).toBeLessThan(70);
    expect(evening.azimuthDeg).toBeGreaterThan(290);
    expect(evening.azimuthDeg).toBeLessThan(315);
    expect(sunPosition(new Date(Date.UTC(2025, 5, 21, 0, 0)), 51.5072, -0.1276).elevationDeg).toBeLessThan(0);
    // Midsummer noon elevation ≈ 90 − 51.5 + 23.44
    const noon = sunPosition(new Date(Date.UTC(2025, 5, 21, 12, 2)), 51.5072, -0.1276);
    expect(noon.elevationDeg).toBeCloseTo(61.9, 0);
  });

  it("faces north at noon in the southern hemisphere", () => {
    const sun = sunPosition(new Date(Date.UTC(2025, 0, 15, 2, 0)), -33.87, 151.21); // Sydney ~13:00 AEDT
    expect(sun.azimuthDeg > 300 || sun.azimuthDeg < 60).toBe(true);
    expect(sun.elevationDeg).toBeGreaterThan(70);
  });

  it("gives a unit east/north/up direction vector", () => {
    const [e, n, u] = sunDirectionENU(90, 0);
    expect(e).toBeCloseTo(1);
    expect(n).toBeCloseTo(0);
    expect(u).toBeCloseTo(0);
    const v = sunDirectionENU(180, 30);
    expect(Math.hypot(...v)).toBeCloseTo(1);
    expect(v[1]).toBeLessThan(0);
    expect(v[2]).toBeCloseTo(0.5);
  });
});

describe("time zones", () => {
  it("converts London wall-clock time across BST", () => {
    expect(zonedTimeToUtc({ year: 2025, month: 1, day: 15, hour: 12 }, "Europe/London").toISOString()).toBe(
      "2025-01-15T12:00:00.000Z",
    );
    expect(zonedTimeToUtc({ year: 2025, month: 7, day: 1, hour: 12, minute: 30 }, "Europe/London").toISOString()).toBe(
      "2025-07-01T11:30:00.000Z",
    );
    expect(timeZoneOffsetMinutes("Europe/London", new Date(Date.UTC(2025, 6, 1)))).toBe(60);
  });

  it("accepts a fixed offset in minutes", () => {
    expect(zonedTimeToUtc({ year: 2025, month: 3, day: 1, hour: 9 }, -300).toISOString()).toBe("2025-03-01T14:00:00.000Z");
  });

  it("handles a non-hour offset zone", () => {
    expect(zonedTimeToUtc({ year: 2025, month: 1, day: 1, hour: 12 }, "Asia/Kolkata").toISOString()).toBe(
      "2025-01-01T06:30:00.000Z",
    );
  });
});
