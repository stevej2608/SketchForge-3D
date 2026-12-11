import { describe, expect, it } from "vitest";
import { DEFAULT_SOLAR_SITE } from "@/lib/solar/site";
import { sunDirectionENU } from "@/lib/solar/sunPosition";
import {
  formatClock,
  solarViewInstant,
  sunAtClock,
  sunDirectionScene,
  sunPathForMonth,
  sunriseSunset,
} from "@/lib/solar/sunView";

const LONDON = DEFAULT_SOLAR_SITE;
const SYDNEY = { latitude: -33.8688, longitude: 151.2093, timezone: "Australia/Sydney" };
const TROMSO = { latitude: 69.6496, longitude: 18.956, timezone: "Europe/Oslo" };
const YEAR = 2026;
const MINUTE = 1 / 60;

/** Clock hour from "HH:MM". */
const clock = (text: string) => {
  const [h, m] = text.split(":").map(Number);
  return h + m / 60;
};

describe("solar view (engine-backed)", () => {
  it("reads clock time in the site's time zone, including DST", () => {
    // 15 Jun 12:00 BST = 11:00 UTC; 15 Dec 12:00 GMT = 12:00 UTC.
    expect(solarViewInstant(LONDON, YEAR, 5, 12).toISOString()).toBe("2026-06-15T11:00:00.000Z");
    expect(solarViewInstant(LONDON, YEAR, 11, 12).toISOString()).toBe("2026-12-15T12:00:00.000Z");
    expect(solarViewInstant(LONDON, YEAR, 11, 24).toISOString()).toBe("2026-12-16T00:00:00.000Z");
    expect(solarViewInstant(LONDON, YEAR, 0, 6.5).toISOString()).toBe("2026-01-15T06:30:00.000Z");
  });

  it("matches published London sunrise/sunset to a few minutes", () => {
    // Published times for London (timeanddate.com / HM Nautical Almanac Office), local clock.
    const june = sunriseSunset(LONDON, YEAR, 5);
    expect(june.kind).toBe("normal");
    expect(Math.abs(june.sunrise - clock("04:43"))).toBeLessThan(4 * MINUTE);
    expect(Math.abs(june.sunset - clock("21:19"))).toBeLessThan(4 * MINUTE);

    const december = sunriseSunset(LONDON, YEAR, 11);
    expect(Math.abs(december.sunrise - clock("07:59"))).toBeLessThan(4 * MINUTE);
    expect(Math.abs(december.sunset - clock("15:52"))).toBeLessThan(4 * MINUTE);
  });

  it("puts solar noon near 13:00 BST in London summer, sun due south", () => {
    const { sunrise, sunset } = sunriseSunset(LONDON, YEAR, 5);
    const noon = (sunrise + sunset) / 2;
    expect(Math.abs(noon - clock("13:01"))).toBeLessThan(3 * MINUTE);
    const sun = sunAtClock(LONDON, YEAR, 5, noon);
    expect(Math.abs(sun.azimuthDeg - 180)).toBeLessThan(1);
    // 90 − 51.5 + 23.3 ≈ 61.8°
    expect(sun.altitudeDeg).toBeGreaterThan(61);
    expect(sun.altitudeDeg).toBeLessThan(63);
    expect(sunAtClock(LONDON, YEAR, 5, 0).altitudeDeg).toBeLessThan(0);
  });

  it("puts the noon sun north in the southern hemisphere", () => {
    const { sunrise, sunset } = sunriseSunset(SYDNEY, YEAR, 11);
    const sun = sunAtClock(SYDNEY, YEAR, 11, (sunrise + sunset) / 2);
    expect(Math.min(sun.azimuthDeg, 360 - sun.azimuthDeg)).toBeLessThan(2);
    expect(sunset - sunrise).toBeGreaterThan(14);
  });

  it("handles polar day and polar night", () => {
    expect(sunriseSunset(TROMSO, YEAR, 5)).toEqual({ sunrise: 0, sunset: 24, kind: "polar-day" });
    expect(sunriseSunset(TROMSO, YEAR, 11)).toEqual({ sunrise: 12, sunset: 12, kind: "polar-night" });
    expect(sunPathForMonth(TROMSO, YEAR, 11)).toEqual([]);
    expect(sunPathForMonth(TROMSO, YEAR, 5)).toHaveLength(97);
  });

  it("builds the day's path above the horizon, rising east and setting west", () => {
    const path = sunPathForMonth(LONDON, YEAR, 2);
    expect(path.length).toBeGreaterThan(40);
    expect(path.every((point) => point.altitudeDeg >= 0)).toBe(true);
    expect(path[0].azimuthDeg).toBeGreaterThan(80);
    expect(path[0].azimuthDeg).toBeLessThan(110);
    expect(path[path.length - 1].azimuthDeg).toBeGreaterThan(250);
    expect(path[path.length - 1].azimuthDeg).toBeLessThan(280);
    expect(path.some((point) => point.hour === 12)).toBe(true);
  });

  it("maps the sun into scene space with north rotation", () => {
    const sun = { altitudeDeg: 30, azimuthDeg: 135 };
    const [x, y, z] = sunDirectionScene(sun, 0);
    expect(Math.hypot(x, y, z)).toBeCloseTo(1, 9);
    // Same as the engine's ENU vector with east = +X, north = −Z, up = +Y.
    const [e, n, u] = sunDirectionENU(sun.azimuthDeg, sun.altitudeDeg);
    expect([x, y, z]).toEqual([expect.closeTo(e, 9), expect.closeTo(u, 9), expect.closeTo(-n, 9)]);
    // Turning north to +X puts a due-south sun at −X.
    const [x90, , z90] = sunDirectionScene({ altitudeDeg: 0, azimuthDeg: 180 }, 90);
    expect(x90).toBeCloseTo(-1, 9);
    expect(z90).toBeCloseTo(0, 9);
  });

  it("formats clock times", () => {
    expect(formatClock(6.5)).toBe("06:30");
    expect(formatClock(24)).toBe("00:00");
    expect(formatClock(23.999)).toBe("00:00");
  });
});
