// Solar position from the NOAA solar calculator equations (Meeus-based).
// Accurate to about ±0.01° in elevation/azimuth for years 1800–2100, which is
// far better than the shading grid needs.
//
// Conventions used across lib/solar:
// - azimuth: degrees clockwise from true north (0 = N, 90 = E, 180 = S, 270 = W)
// - elevation: degrees above the horizon (negative below it)
// - times are absolute instants (`Date`); use `zonedTimeToUtc` to build one from a local wall-clock time.

export const DEG = Math.PI / 180;
export const RAD = 180 / Math.PI;

export type SunPosition = {
  /** Degrees clockwise from true north. */
  azimuthDeg: number;
  /** Geometric elevation, degrees above the horizon (no refraction). */
  elevationDeg: number;
  /** Elevation with standard atmospheric refraction added (what you'd see). */
  apparentElevationDeg: number;
  /** 90 − elevationDeg. */
  zenithDeg: number;
  declinationDeg: number;
  /** Equation of time, minutes. */
  equationOfTimeMin: number;
};

function julianDay(date: Date): number {
  return date.getTime() / 86400000 + 2440587.5;
}

/** Atmospheric refraction correction (degrees) for a geometric elevation, NOAA approximation. */
export function refractionCorrectionDeg(elevationDeg: number): number {
  if (elevationDeg > 85) return 0;
  const te = Math.tan(elevationDeg * DEG);
  let arcsec: number;
  if (elevationDeg > 5) arcsec = 58.1 / te - 0.07 / te ** 3 + 0.000086 / te ** 5;
  else if (elevationDeg > -0.575)
    arcsec = 1735 + elevationDeg * (-518.2 + elevationDeg * (103.4 + elevationDeg * (-12.79 + elevationDeg * 0.711)));
  else arcsec = -20.774 / te;
  return arcsec / 3600;
}

/** Sun azimuth and elevation at an instant, for a site at latitude/longitude (degrees, east positive). */
export function sunPosition(date: Date, latitudeDeg: number, longitudeDeg: number): SunPosition {
  const jc = (julianDay(date) - 2451545) / 36525;

  const geomMeanLong = (280.46646 + jc * (36000.76983 + jc * 0.0003032)) % 360;
  const geomMeanAnom = 357.52911 + jc * (35999.05029 - 0.0001537 * jc);
  const eccent = 0.016708634 - jc * (0.000042037 + 0.0000001267 * jc);
  const m = geomMeanAnom * DEG;
  const eqCenter =
    Math.sin(m) * (1.914602 - jc * (0.004817 + 0.000014 * jc)) +
    Math.sin(2 * m) * (0.019993 - 0.000101 * jc) +
    Math.sin(3 * m) * 0.000289;
  const trueLong = geomMeanLong + eqCenter;
  const omega = 125.04 - 1934.136 * jc;
  const appLong = trueLong - 0.00569 - 0.00478 * Math.sin(omega * DEG);
  const meanObliq = 23 + (26 + (21.448 - jc * (46.815 + jc * (0.00059 - jc * 0.001813))) / 60) / 60;
  const obliqCorr = meanObliq + 0.00256 * Math.cos(omega * DEG);
  const declination = Math.asin(Math.sin(obliqCorr * DEG) * Math.sin(appLong * DEG)) * RAD;

  const y = Math.tan((obliqCorr / 2) * DEG) ** 2;
  const l0 = geomMeanLong * DEG;
  const eqTime =
    4 *
    RAD *
    (y * Math.sin(2 * l0) -
      2 * eccent * Math.sin(m) +
      4 * eccent * y * Math.sin(m) * Math.cos(2 * l0) -
      0.5 * y * y * Math.sin(4 * l0) -
      1.25 * eccent * eccent * Math.sin(2 * m));

  const utcMinutes = (((date.getTime() / 60000) % 1440) + 1440) % 1440;
  const trueSolarTime = (((utcMinutes + eqTime + 4 * longitudeDeg) % 1440) + 1440) % 1440;
  const hourAngle = trueSolarTime / 4 - 180; // degrees, negative before solar noon

  const lat = latitudeDeg * DEG;
  const dec = declination * DEG;
  const cosZenith = Math.min(
    1,
    Math.max(-1, Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(hourAngle * DEG)),
  );
  const zenith = Math.acos(cosZenith) * RAD;
  const elevation = 90 - zenith;

  let azimuth: number;
  const denom = Math.cos(lat) * Math.sin(zenith * DEG);
  if (Math.abs(denom) < 1e-9) {
    // At a pole or with the sun straight overhead: azimuth is undefined; pick due south/north.
    azimuth = latitudeDeg > 0 ? 180 : 0;
  } else {
    const cosAz = Math.min(1, Math.max(-1, (Math.sin(lat) * cosZenith - Math.sin(dec)) / denom));
    const a = Math.acos(cosAz) * RAD;
    azimuth = hourAngle > 0 ? (a + 180) % 360 : (540 - a) % 360;
  }

  return {
    azimuthDeg: azimuth,
    elevationDeg: elevation,
    apparentElevationDeg: elevation + refractionCorrectionDeg(elevation),
    zenithDeg: zenith,
    declinationDeg: declination,
    equationOfTimeMin: eqTime,
  };
}

/**
 * Unit vector pointing from the ground towards the sun, in an east/north/up frame
 * (x = east, y = north, z = up). Callers map this into scene axes using the site's north angle.
 */
export function sunDirectionENU(azimuthDeg: number, elevationDeg: number): [number, number, number] {
  const az = azimuthDeg * DEG;
  const el = elevationDeg * DEG;
  return [Math.cos(el) * Math.sin(az), Math.cos(el) * Math.cos(az), Math.sin(el)];
}

export type LocalDateTime = {
  year: number;
  /** 1–12 */
  month: number;
  day: number;
  hour?: number;
  minute?: number;
};

/** Offset of an IANA time zone from UTC at the given instant, in minutes (e.g. +60 for BST). */
export function timeZoneOffsetMinutes(timeZone: string, date: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second"));
  return Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60000);
}

/**
 * The instant at which a wall clock in `timeZone` shows the given local time.
 * `timeZone` is an IANA name ("Europe/London") or a fixed offset in minutes east of UTC.
 * Times inside a DST gap resolve forward; ambiguous times resolve to the first occurrence.
 */
export function zonedTimeToUtc(local: LocalDateTime, timeZone: string | number): Date {
  const naive = Date.UTC(local.year, local.month - 1, local.day, local.hour ?? 0, local.minute ?? 0);
  if (typeof timeZone === "number") return new Date(naive - timeZone * 60000);
  // Two passes handle instants either side of a DST change.
  let guess = naive - timeZoneOffsetMinutes(timeZone, new Date(naive)) * 60000;
  guess = naive - timeZoneOffsetMinutes(timeZone, new Date(guess)) * 60000;
  return new Date(guess);
}

