import { describe, expect, it } from "vitest";
import { DEFAULT_SOLAR_SITE, isValidTimeZone, normalizeNorthAngle, normalizeSolarSite, patchSolarSite, timeZoneOptions } from "@/lib/solar/site";
import { DEFAULT_WORKPLANE_WORKSPACE, normalizeWorkspaceSettings } from "@/lib/workplaneSettings";

describe("solar site settings", () => {
  it("keeps a valid site unchanged", () => {
    const site = { name: "Home", latitude: 52.2, longitude: -1.5, timezone: "Europe/London", northAngleDeg: 12.5 };
    expect(normalizeSolarSite(site)).toEqual(site);
  });

  it("rejects values without a usable location", () => {
    expect(normalizeSolarSite(undefined)).toBeUndefined();
    expect(normalizeSolarSite("London")).toBeUndefined();
    expect(normalizeSolarSite({ latitude: 51 })).toBeUndefined();
    expect(normalizeSolarSite({ latitude: 91, longitude: 0 })).toBeUndefined();
    expect(normalizeSolarSite({ latitude: 0, longitude: -181 })).toBeUndefined();
    expect(normalizeSolarSite({ latitude: Number.NaN, longitude: 0 })).toBeUndefined();
  });

  it("fills missing or invalid optional fields with defaults", () => {
    expect(normalizeSolarSite({ latitude: -33.9, longitude: 151.2, timezone: "Not/AZone", northAngleDeg: "x" })).toEqual({
      name: "",
      latitude: -33.9,
      longitude: 151.2,
      timezone: DEFAULT_SOLAR_SITE.timezone,
      northAngleDeg: 0,
    });
  });

  it("wraps the north angle into [0, 360)", () => {
    expect(normalizeNorthAngle(360)).toBe(0);
    expect(normalizeNorthAngle(-90)).toBe(270);
    expect(normalizeNorthAngle(725)).toBe(5);
    expect(normalizeNorthAngle(-0)).toBe(0);
  });

  it("clamps coordinates when patching", () => {
    expect(patchSolarSite(DEFAULT_SOLAR_SITE, { latitude: 120, longitude: -200 })).toMatchObject({ latitude: 90, longitude: -180 });
    expect(patchSolarSite(DEFAULT_SOLAR_SITE, { northAngleDeg: -10 }).northAngleDeg).toBe(350);
    expect(patchSolarSite(DEFAULT_SOLAR_SITE, { timezone: "America/New_York" }).timezone).toBe("America/New_York");
  });

  it("validates IANA time zones", () => {
    expect(isValidTimeZone("Europe/London")).toBe(true);
    expect(isValidTimeZone("Mars/Olympus")).toBe(false);
    expect(isValidTimeZone("")).toBe(false);
    expect(timeZoneOptions()).toContain("Europe/London");
    expect(timeZoneOptions()).toContain("UTC");
  });

  it("is an optional block on workspace settings", () => {
    const legacy = normalizeWorkspaceSettings({ ...DEFAULT_WORKPLANE_WORKSPACE });
    expect("site" in legacy).toBe(false);

    const site = { name: "Home", latitude: 40.7, longitude: -74, timezone: "America/New_York", northAngleDeg: 90 };
    expect(normalizeWorkspaceSettings({ ...DEFAULT_WORKPLANE_WORKSPACE, site }).site).toEqual(site);

    const invalid = normalizeWorkspaceSettings({ ...DEFAULT_WORKPLANE_WORKSPACE, site: { latitude: "north" } });
    expect("site" in invalid).toBe(false);

    const cleared = normalizeWorkspaceSettings({ ...DEFAULT_WORKPLANE_WORKSPACE, site, ...{ site: undefined } });
    expect("site" in cleared).toBe(false);
  });
});
