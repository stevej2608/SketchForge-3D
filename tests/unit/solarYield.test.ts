import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { clearSkyClimate, parseNasaPowerClimatology, yearSkySamples } from "@/lib/solar/climate";
import { planeIrradiationByMonth, pvYield, systemPeakKw } from "@/lib/solar/pvYield";

// Checks the engine against PVGIS 5.3 PVcalc runs in tests/fixtures/solar/reference,
// using NASA POWER climatology as the climate input (as the app will at runtime).
// PVGIS uses a different satellite dataset (SARAH-3) and sky model, so we allow a few %.

const referenceDir = path.resolve(__dirname, "../fixtures/solar/reference");
const loadRef = (file: string) => JSON.parse(readFileSync(path.join(referenceDir, file), "utf8"));

type PvgisMonth = { E_m: number; "H(i)_m": number };
type Pvgis = { outputs: { monthly: { fixed: PvgisMonth[] }; totals: { fixed: { E_y: number; "H(i)_y": number } } } };

const cases = [
  { site: "london", ref: "pvgis-london-s35.json", tiltDeg: 35, azimuthDeg: 180 },
  { site: "london", ref: "pvgis-london-e35.json", tiltDeg: 35, azimuthDeg: 90 },
  { site: "london", ref: "pvgis-london-w35.json", tiltDeg: 35, azimuthDeg: 270 },
  { site: "london", ref: "pvgis-london-flat.json", tiltDeg: 0, azimuthDeg: 180 },
  { site: "edinburgh", ref: "pvgis-edinburgh-s35.json", tiltDeg: 35, azimuthDeg: 180 },
];

const samplesBySite = new Map<string, ReturnType<typeof yearSkySamples>>();
const samplesFor = (site: string) => {
  if (!samplesBySite.has(site)) {
    samplesBySite.set(site, yearSkySamples(parseNasaPowerClimatology(loadRef(`nasa-power-${site}.json`))));
  }
  return samplesBySite.get(site)!;
};

describe("pvYield against PVGIS", () => {
  for (const c of cases) {
    it(`${c.ref}: annual plane irradiation and yield within a few %`, () => {
      const pvgis = loadRef(c.ref) as Pvgis;
      const result = pvYield(samplesFor(c.site), c, { kWp: 1 });
      const { E_y, "H(i)_y": H_y } = pvgis.outputs.totals.fixed;
      expect(Math.abs(result.annual.poaKwhM2 / H_y - 1)).toBeLessThan(0.04);
      expect(Math.abs(result.annual.specificKwhPerKwp / E_y - 1)).toBeLessThan(0.06);
      // Monthly shape: each month within 12 %, and the seasonal peak in May–July.
      result.months.forEach((m, i) => {
        expect(Math.abs(m.poaKwhM2 / pvgis.outputs.monthly.fixed[i]["H(i)_m"] - 1)).toBeLessThan(0.12);
      });
      const peak = result.months.reduce((a, b) => (b.energyKwh > a.energyKwh ? b : a)).month;
      expect([4, 5, 6]).toContain(peak);
    });
  }

  it("ranks orientations like PVGIS: south > east ≈ west, and flat between", () => {
    const s = samplesFor("london");
    const y = (azimuthDeg: number, tiltDeg = 35) => pvYield(s, { tiltDeg, azimuthDeg }, { kWp: 1 }).annual.specificKwhPerKwp;
    expect(y(180)).toBeGreaterThan(y(0, 0));
    expect(y(0, 0)).toBeGreaterThan(y(90));
    expect(y(180)).toBeGreaterThan(y(0)); // north-facing worst
    expect(y(90)).toBeGreaterThan(y(0));
  });
});

describe("pvYield inputs", () => {
  const months = samplesFor("london");
  const plane = { tiltDeg: 35, azimuthDeg: 180 };

  it("scales with system size, from kWp or area × efficiency", () => {
    expect(systemPeakKw({ areaM2: 20, efficiency: 0.2 })).toBeCloseTo(4);
    expect(() => systemPeakKw({ areaM2: 20 })).toThrow();
    const one = pvYield(months, plane, { kWp: 1 });
    const four = pvYield(months, plane, { areaM2: 20, efficiency: 0.2 });
    expect(four.annual.energyKwh).toBeCloseTo(one.annual.energyKwh * 4, 6);
    expect(four.annual.specificKwhPerKwp).toBeCloseTo(one.annual.specificKwhPerKwp, 6);
  });

  it("applies system losses and temperature", () => {
    const base = pvYield(months, plane, { kWp: 1, systemLoss: 0 }).annual.energyKwh;
    expect(pvYield(months, plane, { kWp: 1, systemLoss: 0.2 }).annual.energyKwh).toBeCloseTo(base * 0.8, 6);
    expect(pvYield(months, plane, { kWp: 1, systemLoss: 0, noctC: 55 }).annual.energyKwh).toBeLessThan(base);
    expect(pvYield(months, plane, { kWp: 1, systemLoss: 0, incidenceLosses: false }).annual.energyKwh).toBeGreaterThan(base);
  });

  it("takes shading through beamVisible and skyViewFactor", () => {
    const open = pvYield(months, plane, { kWp: 1 }).annual.energyKwh;
    const noBeam = pvYield(months, plane, { kWp: 1 }, { beamVisible: () => 0 }).annual.energyKwh;
    const halfSky = pvYield(months, plane, { kWp: 1 }, { skyViewFactor: 0.5 }).annual.energyKwh;
    expect(noBeam).toBeLessThan(open * 0.8);
    expect(noBeam).toBeGreaterThan(0);
    expect(halfSky).toBeLessThan(open);
    // Afternoon-only shading costs a west roof more than an east roof.
    const pm = { beamVisible: (s: { sun: { azimuthDeg: number } }) => (s.sun.azimuthDeg > 180 ? 0 : 1) };
    const lossEast = 1 - pvYield(months, { tiltDeg: 35, azimuthDeg: 90 }, { kWp: 1 }, pm).annual.energyKwh /
      pvYield(months, { tiltDeg: 35, azimuthDeg: 90 }, { kWp: 1 }).annual.energyKwh;
    const lossWest = 1 - pvYield(months, { tiltDeg: 35, azimuthDeg: 270 }, { kWp: 1 }, pm).annual.energyKwh /
      pvYield(months, { tiltDeg: 35, azimuthDeg: 270 }, { kWp: 1 }).annual.energyKwh;
    expect(lossWest).toBeGreaterThan(lossEast);
  });

  it("planeIrradiationByMonth matches the yield's POA", () => {
    const poa = planeIrradiationByMonth(months, plane);
    const y = pvYield(months, plane, { kWp: 1 });
    poa.forEach((v, i) => expect(v).toBeCloseTo(y.months[i].poaKwhM2, 6));
  });

  it("gives clear-sky yield above the cloudy-climate yield", () => {
    const clear = yearSkySamples(clearSkyClimate(51.5072, -0.1276));
    const clearYield = pvYield(clear, plane, { kWp: 1 }).annual.specificKwhPerKwp;
    const realYield = pvYield(months, plane, { kWp: 1 }).annual.specificKwhPerKwp;
    expect(clearYield).toBeGreaterThan(realYield * 1.3);
  });
});
