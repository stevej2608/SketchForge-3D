// Monthly climate inputs, and the sun/sky samples used to integrate yield over a month.
//
// A `MonthlyClimate` is plain JSON so it can be cached in the project (phase 2).
// Sources:
// - clear-sky: no download; the Ineichen clear-sky model, no cloud
// - NASA POWER climatology: monthly all-sky GHI and air temperature (callable from the browser)
// - CSV: offline fallback, 12 rows of month, GHI, temperature
//
// Each month is represented by Klein's "average day" (the day whose extraterrestrial
// irradiation is closest to the monthly mean), sampled every few minutes. When a monthly
// GHI is given, the clear-sky profile is scaled to it and split into beam and diffuse with the
// Erbs monthly-average correlation.

import { clearSkyIrradiance, extraterrestrialNormal, type ClearSkyOptions, type SkyIrradiance } from "./irradiance";
import { DEG, sunPosition, type SunPosition } from "./sunPosition";

export type ClimateSource = "clear-sky" | "nasa-power" | "csv";

export type MonthlyClimate = {
  source: ClimateSource;
  /** Site the data was fetched for, to decide whether a cached copy still applies. */
  latitude: number;
  longitude: number;
  /** Mean daily global horizontal irradiation per month (Jan..Dec), kWh/m²/day; null for clear-sky. */
  ghiKwhM2Day: number[] | null;
  /** Clear-sky GHI per month from the same source, kWh/m²/day, when known. */
  clearSkyGhiKwhM2Day?: number[] | null;
  /** Mean air temperature per month, °C. */
  airTempC: number[];
  /** ISO timestamp of the fetch/import. */
  retrievedAt?: string;
};

export const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
/** Klein (1977) recommended average day of each month, as day of year. */
export const AVERAGE_DAY_OF_YEAR = [17, 47, 75, 105, 135, 162, 198, 228, 258, 288, 318, 344];
const MONTH_KEYS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

/** Used when no temperature data is available. */
export const DEFAULT_AIR_TEMP_C = 12;

export function clearSkyClimate(latitude: number, longitude: number, airTempC?: number[]): MonthlyClimate {
  return {
    source: "clear-sky",
    latitude,
    longitude,
    ghiKwhM2Day: null,
    airTempC: airTempC ?? new Array(12).fill(DEFAULT_AIR_TEMP_C),
  };
}

/** True when a cached climate was fetched for (about) the same site: within ~0.05° (~5 km). */
export function climateMatchesSite(climate: MonthlyClimate, latitude: number, longitude: number): boolean {
  return Math.abs(climate.latitude - latitude) < 0.05 && Math.abs(climate.longitude - longitude) < 0.05;
}

// ---------------------------------------------------------------- NASA POWER

export function nasaPowerClimatologyUrl(latitude: number, longitude: number): string {
  const params = new URLSearchParams({
    parameters: "ALLSKY_SFC_SW_DWN,CLRSKY_SFC_SW_DWN,T2M",
    community: "RE",
    latitude: latitude.toFixed(4),
    longitude: longitude.toFixed(4),
    format: "JSON",
  });
  return `https://power.larc.nasa.gov/api/temporal/climatology/point?${params.toString()}`;
}

type NasaPowerResponse = {
  geometry?: { coordinates?: number[] };
  properties?: { parameter?: Record<string, Record<string, number>> };
  header?: { fill_value?: number };
};

/** Parse a NASA POWER climatology JSON response (see nasaPowerClimatologyUrl). */
export function parseNasaPowerClimatology(json: unknown, retrievedAt?: string): MonthlyClimate {
  const data = json as NasaPowerResponse;
  const params = data.properties?.parameter;
  if (!params?.ALLSKY_SFC_SW_DWN || !params.T2M) throw new Error("NASA POWER response is missing ALLSKY_SFC_SW_DWN or T2M");
  const fill = data.header?.fill_value ?? -999;
  const monthly = (key: string, required: boolean): number[] | null => {
    const p = params[key];
    if (!p) return null;
    const values = MONTH_KEYS.map((m) => p[m]);
    if (values.some((v) => typeof v !== "number" || v === fill)) {
      if (required) throw new Error(`NASA POWER ${key} has missing months`);
      return null;
    }
    return values;
  };
  const [lon = NaN, lat = NaN] = data.geometry?.coordinates ?? [];
  return {
    source: "nasa-power",
    latitude: lat,
    longitude: lon,
    ghiKwhM2Day: monthly("ALLSKY_SFC_SW_DWN", true),
    clearSkyGhiKwhM2Day: monthly("CLRSKY_SFC_SW_DWN", false),
    airTempC: monthly("T2M", true)!,
    retrievedAt,
  };
}

/** Fetch monthly climate for a site from NASA POWER. Cache the result in the project; it doesn't change. */
export async function fetchNasaPowerClimate(
  latitude: number,
  longitude: number,
  fetchFn: typeof fetch = fetch,
): Promise<MonthlyClimate> {
  const res = await fetchFn(nasaPowerClimatologyUrl(latitude, longitude));
  if (!res.ok) throw new Error(`NASA POWER request failed: ${res.status}`);
  const climate = parseNasaPowerClimatology(await res.json(), new Date().toISOString());
  // Keep the site we asked for, not NASA's grid-cell centre, so the cache check is exact.
  return { ...climate, latitude, longitude };
}

// ---------------------------------------------------------------- CSV

/**
 * Parse a 12-row monthly climate CSV. A header row is required; columns are matched by name:
 * - `month` (1–12 or Jan..Dec), optional: otherwise rows are taken in order
 * - `ghi_kwh_m2_day` or `ghi_kwh_m2_month` (monthly total, divided by days in month)
 * - `temp_c` (optional)
 */
export function parseClimateCsv(text: string, latitude: number, longitude: number): MonthlyClimate {
  const rows = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"))
    .map((l) => l.split(/[,;\t]/).map((c) => c.trim()));
  const header = (rows.shift() ?? []).map((h) => h.toLowerCase());
  const col = (...names: string[]) => header.findIndex((h) => names.includes(h));
  const monthCol = col("month");
  const dayCol = col("ghi_kwh_m2_day", "ghi");
  const monthTotalCol = col("ghi_kwh_m2_month");
  const tempCol = col("temp_c", "t2m", "temperature");
  if (dayCol < 0 && monthTotalCol < 0) throw new Error("Climate CSV needs a ghi_kwh_m2_day or ghi_kwh_m2_month column");

  const ghi = new Array<number>(12).fill(NaN);
  const temp = new Array<number>(12).fill(DEFAULT_AIR_TEMP_C);
  rows.forEach((row, i) => {
    let m = i;
    if (monthCol >= 0) {
      const raw = row[monthCol] ?? "";
      const named = MONTH_KEYS.indexOf(raw.slice(0, 3).toUpperCase());
      m = named >= 0 ? named : Number(raw) - 1;
    }
    if (!(m >= 0 && m < 12)) throw new Error(`Climate CSV row ${i + 2}: bad month "${row[monthCol]}"`);
    ghi[m] = dayCol >= 0 ? Number(row[dayCol]) : Number(row[monthTotalCol]) / DAYS_IN_MONTH[m];
    if (tempCol >= 0 && row[tempCol] !== "") temp[m] = Number(row[tempCol]);
  });
  if (ghi.some((v) => !Number.isFinite(v) || v < 0)) throw new Error("Climate CSV must give a GHI for all 12 months");
  if (temp.some((v) => !Number.isFinite(v))) throw new Error("Climate CSV has a non-numeric temperature");
  return { source: "csv", latitude, longitude, ghiKwhM2Day: ghi, airTempC: temp };
}

// ---------------------------------------------------------------- sky samples

export type SkySample = {
  /** Instant at the middle of the step. */
  time: Date;
  sun: SunPosition;
  sky: SkyIrradiance;
  /** Step length, hours. Energy = irradiance (W/m²) × hours / 1000 → kWh/m². */
  hours: number;
  airTempC: number;
};

export type MonthSamples = {
  /** 0–11 */
  month: number;
  dayOfYear: number;
  days: number;
  /** Samples for one representative day, sun above the horizon only. */
  samples: SkySample[];
  /** Daily GHI of the samples, kWh/m²/day (equals the climate's target when one is given). */
  ghiKwhM2Day: number;
  /** Monthly clearness index (GHI / extraterrestrial horizontal). */
  clearnessIndex: number;
};

export type SampleOptions = ClearSkyOptions & {
  /** Sample step in minutes. Default 10. */
  stepMinutes?: number;
  /** Year used to build sample instants (only affects the sun by a tiny amount). Default 2025. */
  year?: number;
};

/** Daily extraterrestrial irradiation on a horizontal surface, kWh/m²/day (Duffie & Beckman 1.10.3). */
export function extraterrestrialDailyHorizontal(latitudeDeg: number, dayOfYear: number): number {
  const dec = 23.45 * Math.sin((2 * Math.PI * (284 + dayOfYear)) / 365) * DEG;
  const lat = latitudeDeg * DEG;
  const cosWs = Math.min(1, Math.max(-1, -Math.tan(lat) * Math.tan(dec)));
  const ws = Math.acos(cosWs);
  return (
    ((24 / Math.PI) * extraterrestrialNormal(dayOfYear) *
      (Math.cos(lat) * Math.cos(dec) * Math.sin(ws) + ws * Math.sin(lat) * Math.sin(dec))) /
    1000
  );
}

/** Erbs et al. (1982) monthly-average diffuse fraction from the clearness index and sunset hour angle. */
export function erbsMonthlyDiffuseFraction(kt: number, sunsetHourAngleDeg: number): number {
  const k = Math.min(0.8, Math.max(0.3, kt));
  const kd =
    sunsetHourAngleDeg <= 81.4
      ? 1.391 - 3.56 * k + 4.189 * k ** 2 - 2.137 * k ** 3
      : 1.311 - 3.022 * k + 3.427 * k ** 2 - 1.821 * k ** 3;
  return Math.min(1, Math.max(0, kd));
}

/** Samples of sun position and sky irradiance for the representative day of one month. */
export function monthSkySamples(
  climate: MonthlyClimate,
  month: number,
  options: SampleOptions = {},
): MonthSamples {
  const { latitude, longitude } = climate;
  const step = options.stepMinutes ?? 10;
  const year = options.year ?? 2025;
  const doy = AVERAGE_DAY_OF_YEAR[month];
  const airTempC = climate.airTempC[month] ?? DEFAULT_AIR_TEMP_C;
  const hours = step / 60;
  // Solar noon is near 12:00 UTC − longitude/15 h; sample a full 24 h window centred on it.
  const startMs = Date.UTC(year, 0, doy, 0, 0) - (longitude / 15) * 3600000;

  const samples: SkySample[] = [];
  let clearGhiWh = 0;
  for (let t = step / 2; t < 1440; t += step) {
    const time = new Date(startMs + t * 60000);
    const sun = sunPosition(time, latitude, longitude);
    if (sun.elevationDeg <= 0) continue;
    const sky = clearSkyIrradiance(sun.zenithDeg, doy, options);
    clearGhiWh += sky.ghi * hours;
    samples.push({ time, sun, sky, hours, airTempC });
  }

  const h0 = extraterrestrialDailyHorizontal(latitude, doy);
  const target = climate.ghiKwhM2Day?.[month];
  if (target == null) {
    const ghi = clearGhiWh / 1000;
    return { month, dayOfYear: doy, days: DAYS_IN_MONTH[month], samples, ghiKwhM2Day: ghi, clearnessIndex: ghi / h0 };
  }

  const kt = h0 > 0 ? target / h0 : 0;
  const dec = 23.45 * Math.sin((2 * Math.PI * (284 + doy)) / 365) * DEG;
  const ws = Math.acos(Math.min(1, Math.max(-1, -Math.tan(latitude * DEG) * Math.tan(dec)))) / DEG;
  const kd = erbsMonthlyDiffuseFraction(kt, ws);
  const scale = clearGhiWh > 0 ? (target * 1000) / clearGhiWh : 0;
  for (const s of samples) {
    const ghi = s.sky.ghi * scale;
    const cosZ = Math.cos(s.sun.zenithDeg * DEG);
    // Keep beam out of the last degree above the horizon, where 1/cosZ blows up.
    const dhi = cosZ < 0.0175 ? ghi : ghi * kd;
    s.sky = { ghi, dhi, dni: cosZ < 0.0175 ? 0 : (ghi - dhi) / cosZ };
  }
  return { month, dayOfYear: doy, days: DAYS_IN_MONTH[month], samples, ghiKwhM2Day: target, clearnessIndex: kt };
}

/** Samples for all twelve months. */
export function yearSkySamples(climate: MonthlyClimate, options: SampleOptions = {}): MonthSamples[] {
  return DAYS_IN_MONTH.map((_, m) => monthSkySamples(climate, m, options));
}
