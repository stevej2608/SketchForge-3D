// What the solar view shows: the sun for a month + local clock time at the site,
// sunrise/sunset for the time bar, and the day's sun path for the sky chart.
// Built on the NOAA engine in `sunPosition.ts`; no fake maths.
//
// The view works on a representative day (the 15th) of each month. No DST change
// ever falls on the 15th, so one UTC offset holds for the whole day and clock
// hours can be any fraction, including 24 (midnight at the end of the day).

import { DEG, sunPosition, zonedTimeToUtc } from "./sunPosition";
import type { SolarSite } from "./site";

export const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** Day of the month the view uses for every month. */
export const SOLAR_VIEW_DAY = 15;

/** Geometric elevation of the sun's centre at sunrise/sunset (refraction + solar radius). */
export const SUNRISE_ELEVATION_DEG = -0.833;

export type SunViewPosition = {
  /** Apparent degrees above the horizon (with refraction; negative = below). */
  altitudeDeg: number;
  /** Clockwise from true north. */
  azimuthDeg: number;
};

export type SunPathPoint = SunViewPosition & {
  /** Local clock hour, 0–24. */
  hour: number;
};

type SiteLocation = Pick<SolarSite, "latitude" | "longitude" | "timezone">;

const HOUR_MS = 3600000;

/** Midday on the 15th of `month` (0–11) at the site, as an absolute instant (ms). */
function viewDayNoonMs(site: SiteLocation, year: number, month: number): number {
  const wrapped = ((month % 12) + 12) % 12;
  return zonedTimeToUtc({ year, month: wrapped + 1, day: SOLAR_VIEW_DAY, hour: 12 }, site.timezone).getTime();
}

/** The instant a wall clock at the site shows `hour` (0–24, fractional) on the 15th of `month` (0–11). */
export function solarViewInstant(site: SiteLocation, year: number, month: number, hour: number): Date {
  return new Date(viewDayNoonMs(site, year, month) + (hour - 12) * HOUR_MS);
}

/** Sun position for a month (0–11) and local clock hour (0–24) at the site. */
export function sunAtClock(site: SiteLocation, year: number, month: number, hour: number): SunViewPosition {
  const sun = sunPosition(solarViewInstant(site, year, month, hour), site.latitude, site.longitude);
  return { altitudeDeg: sun.apparentElevationDeg, azimuthDeg: sun.azimuthDeg };
}

export type DayLength = {
  /** Local clock hour, 0–24. 0 when the sun is already up at midnight. */
  sunrise: number;
  /** Local clock hour, 0–24. 24 when the sun is still up at midnight. */
  sunset: number;
  /** "polar-day" (sun never sets) or "polar-night" (never rises); otherwise "normal". */
  kind: "normal" | "polar-day" | "polar-night";
};

/**
 * Sunrise and sunset clock hours for the 15th of `month` at the site, to well under
 * a minute. Polar day gives 0–24 and polar night 12–12, so the time bar can always
 * draw them.
 */
export function sunriseSunset(site: SiteLocation, year: number, month: number): DayLength {
  const noonMs = viewDayNoonMs(site, year, month);
  const elevationAt = (hour: number) =>
    sunPosition(new Date(noonMs + (hour - 12) * HOUR_MS), site.latitude, site.longitude).elevationDeg - SUNRISE_ELEVATION_DEG;

  const STEP = 1 / 6; // 10 min scan, then bisect each crossing
  let rise: number | null = null;
  let set: number | null = null;
  let prevHour = 0;
  let prev = elevationAt(0);
  const startsUp = prev > 0;
  let anyUp = startsUp;
  for (let hour = STEP; hour <= 24 + 1e-9; hour += STEP) {
    const value = elevationAt(hour);
    if (value > 0) anyUp = true;
    if ((prev <= 0) !== (value <= 0)) {
      const crossing = bisect(elevationAt, prevHour, hour);
      if (value > 0) rise ??= crossing;
      else set = crossing;
    }
    prev = value;
    prevHour = hour;
  }

  if (rise === null && set === null) {
    return anyUp ? { sunrise: 0, sunset: 24, kind: "polar-day" } : { sunrise: 12, sunset: 12, kind: "polar-night" };
  }
  return {
    sunrise: startsUp || rise === null ? 0 : rise,
    sunset: set === null ? 24 : set,
    kind: "normal",
  };
}

function bisect(f: (x: number) => number, lo: number, hi: number): number {
  const loUp = f(lo) > 0;
  for (let i = 0; i < 20; i += 1) {
    const mid = (lo + hi) / 2;
    if (f(mid) > 0 === loUp) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Points on the month's sun path at or above the horizon, every `stepHours` of clock time. */
export function sunPathForMonth(site: SiteLocation, year: number, month: number, stepHours = 0.25): SunPathPoint[] {
  const points: SunPathPoint[] = [];
  const steps = Math.round(24 / stepHours);
  for (let i = 0; i <= steps; i += 1) {
    const hour = i * stepHours;
    const sun = sunAtClock(site, year, month, hour);
    if (sun.altitudeDeg >= 0) points.push({ hour, ...sun });
  }
  return points;
}

/**
 * Unit vector toward the sun in scene space (Y up, model −Z is "back").
 * `northAngleDeg` is the clockwise angle (seen from above) from −Z to true north.
 */
export function sunDirectionScene(sun: SunViewPosition, northAngleDeg: number): [number, number, number] {
  const alt = sun.altitudeDeg * DEG;
  const bearing = (sun.azimuthDeg + northAngleDeg) * DEG;
  return [Math.cos(alt) * Math.sin(bearing), Math.sin(alt), -Math.cos(alt) * Math.cos(bearing)];
}

/** "HH:MM" for a clock hour; 24 wraps to 00:00. */
export function formatClock(hour: number) {
  const wrapped = ((hour % 24) + 24) % 24;
  const totalMinutes = Math.round(wrapped * 60) % (24 * 60);
  return `${String(Math.floor(totalMinutes / 60)).padStart(2, "0")}:${String(totalMinutes % 60).padStart(2, "0")}`;
}
