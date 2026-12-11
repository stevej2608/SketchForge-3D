/**
 * Site settings for the solar planner: where the model is on Earth and which
 * way it faces. Stored as an optional `site` block on the workspace settings,
 * so it is saved with the project and in `.skf` files (`editor.workspace.site`).
 *
 * The real-world scale is not stored here: it comes from the workspace scale
 * (`lengthDisplayUnit(workspace).millimetersPerUnit`).
 */
export type SolarSite = {
  /** Free-text label, e.g. "Home" or "London (generic)"; may be empty. */
  name: string;
  /** Degrees, −90 (south) to 90 (north). */
  latitude: number;
  /** Degrees, −180 (west) to 180 (east). */
  longitude: number;
  /** IANA time zone, e.g. "Europe/London". */
  timezone: string;
  /** Clockwise angle from the model's −Z axis ("back") to true north, 0–360. */
  northAngleDeg: number;
};

export const DEFAULT_SOLAR_SITE: SolarSite = {
  name: "London (generic)",
  latitude: 51.5072,
  longitude: -0.1276,
  timezone: "Europe/London",
  northAngleDeg: 0,
};

export const MAX_SITE_NAME_LENGTH = 80;

export function isValidTimeZone(value: unknown): value is string {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** IANA zones the browser knows, falling back to a short list on older runtimes. */
let cachedTimeZones: string[] | null = null;

export function timeZoneOptions(): string[] {
  cachedTimeZones ??= listTimeZones();
  return cachedTimeZones;
}

function listTimeZones(): string[] {
  const intl = Intl as typeof Intl & { supportedValuesOf?: (key: string) => string[] };
  try {
    const zones = intl.supportedValuesOf?.("timeZone");
    if (zones && zones.length > 0) return zones.includes("UTC") ? zones : ["UTC", ...zones];
  } catch {
    // fall through
  }
  return ["UTC", "Europe/London", "Europe/Paris", "Europe/Berlin", "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "Asia/Tokyo", "Australia/Sydney"];
}

/** Wraps any angle into [0, 360). */
export function normalizeNorthAngle(degrees: number): number {
  const wrapped = degrees % 360;
  const result = wrapped < 0 ? wrapped + 360 : wrapped;
  return result === 360 || Object.is(result, -0) ? 0 : result;
}

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * Returns a valid site, or `undefined` when the value has no usable location.
 * Latitude and longitude are required; other fields fall back to defaults.
 */
export function normalizeSolarSite(value: unknown): SolarSite | undefined {
  if (!value || typeof value !== "object") return undefined;
  const candidate = value as Partial<Record<keyof SolarSite, unknown>>;
  if (!finite(candidate.latitude) || !finite(candidate.longitude)) return undefined;
  if (Math.abs(candidate.latitude) > 90 || Math.abs(candidate.longitude) > 180) return undefined;
  return {
    name: typeof candidate.name === "string" ? candidate.name.slice(0, MAX_SITE_NAME_LENGTH) : "",
    latitude: candidate.latitude,
    longitude: candidate.longitude,
    timezone: isValidTimeZone(candidate.timezone) ? candidate.timezone : DEFAULT_SOLAR_SITE.timezone,
    northAngleDeg: finite(candidate.northAngleDeg) ? normalizeNorthAngle(candidate.northAngleDeg) : 0,
  };
}

/** Applies a partial edit, clamping coordinates so the result is always valid. */
export function patchSolarSite(site: SolarSite, patch: Partial<SolarSite>): SolarSite {
  const next = { ...site, ...patch };
  return normalizeSolarSite({
    ...next,
    latitude: finite(next.latitude) ? Math.max(-90, Math.min(90, next.latitude)) : site.latitude,
    longitude: finite(next.longitude) ? Math.max(-180, Math.min(180, next.longitude)) : site.longitude,
  }) ?? site;
}

const METRES_PER_DISPLAY_LABEL: Record<string, number> = { mm: 0.001, cm: 0.01, m: 1, in: 0.0254, ft: 0.3048, stud: 0.008 };

/**
 * Real metres per model unit, from the workspace scale's display unit: e.g. 0.1 at
 * "1:100 (architectural, m)" (10 model units show as 1 m), 0.001 at "1:1 (millimeters)".
 * Pass `lengthDisplayUnit(workspace)`.
 */
export function metresPerModelUnit(display: { label: string; millimetersPerUnit: number }): number {
  const metres = METRES_PER_DISPLAY_LABEL[display.label] ?? 0.001;
  return display.millimetersPerUnit > 0 ? metres / display.millimetersPerUnit : 0.001;
}
