import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  clearSkyClimate,
  climateMatchesSite,
  erbsMonthlyDiffuseFraction,
  extraterrestrialDailyHorizontal,
  fetchNasaPowerClimate,
  monthSkySamples,
  nasaPowerClimatologyUrl,
  parseClimateCsv,
  parseNasaPowerClimatology,
  yearSkySamples,
} from "@/lib/solar/climate";

const referenceDir = path.resolve(__dirname, "../fixtures/solar/reference");
const loadRef = (file: string) => JSON.parse(readFileSync(path.join(referenceDir, file), "utf8"));
const LONDON = { lat: 51.5072, lon: -0.1276 };

describe("NASA POWER climatology", () => {
  it("parses the London fixture", () => {
    const c = parseNasaPowerClimatology(loadRef("nasa-power-london.json"));
    expect(c.source).toBe("nasa-power");
    expect(c.ghiKwhM2Day).toHaveLength(12);
    expect(c.ghiKwhM2Day![0]).toBeCloseTo(0.8366, 4);
    expect(c.clearSkyGhiKwhM2Day![5]).toBeCloseTo(8.0462, 4);
    expect(c.airTempC[6]).toBeCloseTo(17.63, 2);
    expect(c.latitude).toBeCloseTo(51.507, 3);
  });

  it("rejects a response without irradiance", () => {
    expect(() => parseNasaPowerClimatology({ properties: { parameter: {} } })).toThrow(/ALLSKY/);
  });

  it("builds a climatology URL and keeps the requested site", async () => {
    const url = nasaPowerClimatologyUrl(LONDON.lat, LONDON.lon);
    expect(url).toContain("power.larc.nasa.gov/api/temporal/climatology/point");
    expect(url).toContain("latitude=51.5072");
    expect(url).toContain("ALLSKY_SFC_SW_DWN");
    const fetchFn = vi.fn(async () => new Response(JSON.stringify(loadRef("nasa-power-london.json"))));
    const c = await fetchNasaPowerClimate(LONDON.lat, LONDON.lon, fetchFn as unknown as typeof fetch);
    expect(fetchFn).toHaveBeenCalledWith(url);
    expect(c.latitude).toBe(LONDON.lat);
    expect(c.retrievedAt).toBeTruthy();
    expect(climateMatchesSite(c, 51.51, -0.13)).toBe(true);
    expect(climateMatchesSite(c, 55.95, -3.19)).toBe(false);
  });

  it("reports HTTP errors", async () => {
    const fetchFn = async () => new Response("nope", { status: 503 });
    await expect(fetchNasaPowerClimate(1, 2, fetchFn as unknown as typeof fetch)).rejects.toThrow(/503/);
  });
});

describe("climate CSV", () => {
  it("parses daily GHI with month names", () => {
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const csv = ["# my weather station", "month,ghi_kwh_m2_day,temp_c", ...months.map((m, i) => `${m},${i + 1},${i}`)].join("\n");
    const c = parseClimateCsv(csv, 50, 0);
    expect(c.source).toBe("csv");
    expect(c.ghiKwhM2Day![11]).toBe(12);
    expect(c.airTempC[3]).toBe(3);
  });

  it("converts monthly totals to daily means", () => {
    const csv = ["ghi_kwh_m2_month", ...Array.from({ length: 12 }, () => "62")].join("\n");
    const c = parseClimateCsv(csv, 50, 0);
    expect(c.ghiKwhM2Day![0]).toBeCloseTo(2, 6);
    expect(c.ghiKwhM2Day![1]).toBeCloseTo(62 / 28, 6);
    expect(c.airTempC[0]).toBe(12);
  });

  it("rejects incomplete data", () => {
    expect(() => parseClimateCsv("month,temp_c\n1,3", 0, 0)).toThrow(/ghi/);
    expect(() => parseClimateCsv("month,ghi\n1,3\n2,4", 0, 0)).toThrow(/12 months/);
    expect(() => parseClimateCsv("month,ghi\n13,3", 0, 0)).toThrow(/bad month/);
  });
});

describe("sky samples", () => {
  it("computes extraterrestrial daily horizontal irradiation", () => {
    // Duffie & Beckman table 1.10.1: Jan 9.0 / 5.9 MJ/m² at 50° / 55°N; June 41.1 MJ/m² at 50°N.
    // Within 5 %: the table rounds and uses a slightly different declination formula.
    const near = (value: number, mj: number) => expect(Math.abs(value / (mj / 3.6) - 1)).toBeLessThan(0.05);
    near(extraterrestrialDailyHorizontal(50, 17), 9.0);
    near(extraterrestrialDailyHorizontal(55, 17), 5.9);
    near(extraterrestrialDailyHorizontal(50, 162), 41.1);
  });

  it("keeps the Erbs diffuse fraction in range", () => {
    expect(erbsMonthlyDiffuseFraction(0.3, 60)).toBeGreaterThan(0.6);
    expect(erbsMonthlyDiffuseFraction(0.7, 60)).toBeLessThan(0.3);
    expect(erbsMonthlyDiffuseFraction(0.5, 100)).toBeLessThan(erbsMonthlyDiffuseFraction(0.4, 100));
  });

  it("scales samples to the climate's monthly GHI", () => {
    const c = parseNasaPowerClimatology(loadRef("nasa-power-london.json"));
    const months = yearSkySamples(c);
    months.forEach((ms, m) => {
      const ghi = ms.samples.reduce((a, s) => a + s.sky.ghi * s.hours, 0) / 1000;
      expect(ghi).toBeCloseTo(c.ghiKwhM2Day![m], 6);
      for (const s of ms.samples) {
        expect(s.sun.elevationDeg).toBeGreaterThan(0);
        expect(s.sky.dhi).toBeLessThanOrEqual(s.sky.ghi + 1e-9);
        expect(s.sky.ghi).toBeCloseTo(s.sky.dhi + s.sky.dni * Math.cos((s.sun.zenithDeg * Math.PI) / 180), 6);
      }
    });
    // Day length: ~16.6 h in June, ~8 h in December.
    expect(months[5].samples.length * months[5].samples[0].hours).toBeCloseTo(16.5, 0);
    expect(months[11].samples.length * months[11].samples[0].hours).toBeLessThan(8.5);
    expect(months[0].clearnessIndex).toBeGreaterThan(0.2);
    expect(months[0].clearnessIndex).toBeLessThan(0.45);
  });

  it("gives a clear-sky default close to NASA's clear-sky GHI", () => {
    const nasa = parseNasaPowerClimatology(loadRef("nasa-power-london.json"));
    const clear = clearSkyClimate(LONDON.lat, LONDON.lon);
    for (let m = 0; m < 12; m++) {
      const ratio = monthSkySamples(clear, m).ghiKwhM2Day / nasa.clearSkyGhiKwhM2Day![m];
      // Mar–Oct within 5 %; the low winter sun reads up to ~20 % low.
      if (m >= 2 && m <= 9) expect(Math.abs(ratio - 1)).toBeLessThan(0.05);
      else expect(ratio).toBeGreaterThan(0.78);
    }
  });
});
