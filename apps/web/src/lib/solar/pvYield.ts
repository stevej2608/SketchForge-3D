// Plane-of-array irradiation and PV energy per month, from the sky samples in climate.ts.
//
// Energy per step = kWp × (POA_effective / 1000 W/m²) × (1 + γ·(Tcell − 25)) × hours,
// then × (1 − systemLoss). POA_effective has the glass incidence-angle losses removed.
// Shading enters through `beamVisible` (per sample, 0–1) and `skyViewFactor` (0–1),
// so the phase 4 shading worker can feed its results straight in.

import type { MonthSamples, SkySample } from "./climate";
import { incidenceAngleModifiers, planeOfArrayIrradiance, type PlaneOptions } from "./irradiance";

export type Plane = { tiltDeg: number; azimuthDeg: number };

export type PvSystem = {
  /** Peak power at STC. Give this, or areaM2 + efficiency. */
  kWp?: number;
  areaM2?: number;
  /** Module efficiency at STC, 0–1 (e.g. 0.21). */
  efficiency?: number;
  /** Power temperature coefficient per °C. Default −0.004 (crystalline Si). */
  tempCoeffPerC?: number;
  /** Nominal operating cell temperature, °C. Default 45. Roof-integrated panels run hotter (~50). */
  noctC?: number;
  /** Cables, inverter, soiling, mismatch etc. as a fraction. Default 0.14 (the PVGIS default). */
  systemLoss?: number;
  /** Apply glass reflection losses. Default true. */
  incidenceLosses?: boolean;
};

export type ShadingInput = {
  /** Fraction of the beam reaching the plane for a sample (1 = unshaded). */
  beamVisible?: (sample: SkySample, month: number) => number;
  /** Fraction of the sky dome visible from the plane, relative to an unobstructed plane (1 = none blocked). */
  skyViewFactor?: number;
};

export type MonthlyYield = {
  month: number;
  /** Irradiation on the plane, kWh/m² for the month (before glass losses, like PVGIS H(i)_m). */
  poaKwhM2: number;
  /** AC energy, kWh for the month. */
  energyKwh: number;
  /** Energy per kWp, kWh/kWp for the month (like PVGIS E_m). */
  specificKwhPerKwp: number;
};

export type YieldResult = {
  kWp: number;
  months: MonthlyYield[];
  annual: { poaKwhM2: number; energyKwh: number; specificKwhPerKwp: number };
};

export function systemPeakKw(system: PvSystem): number {
  if (system.kWp != null) return system.kWp;
  if (system.areaM2 != null && system.efficiency != null) return system.areaM2 * system.efficiency;
  throw new Error("PV system needs kWp, or areaM2 and efficiency");
}

/** Monthly irradiation on a plane, kWh/m² per month: the heat-map quantity. */
export function planeIrradiationByMonth(
  months: MonthSamples[],
  plane: Plane,
  options: PlaneOptions & ShadingInput = {},
): number[] {
  return months.map((ms) => {
    let wh = 0;
    for (const s of ms.samples) {
      const poa = planeOfArrayIrradiance(s.sun, s.sky, plane, { ...options, dayOfYear: ms.dayOfYear });
      const beamVis = options.beamVisible ? options.beamVisible(s, ms.month) : 1;
      wh += (poa.beam * beamVis + poa.skyDiffuse * (options.skyViewFactor ?? 1) + poa.ground) * s.hours;
    }
    return (wh / 1000) * ms.days;
  });
}

export function pvYield(
  months: MonthSamples[],
  plane: Plane,
  system: PvSystem,
  options: PlaneOptions & ShadingInput = {},
): YieldResult {
  const kWp = systemPeakKw(system);
  const gamma = system.tempCoeffPerC ?? -0.004;
  const riseAt1000 = (((system.noctC ?? 45) - 20) / 800) * 1000;
  const lossFactor = 1 - (system.systemLoss ?? 0.14);
  const useIam = system.incidenceLosses ?? true;
  const svf = options.skyViewFactor ?? 1;
  const iamDiffuse = incidenceAngleModifiers(1, plane.tiltDeg);

  const out: MonthlyYield[] = months.map((ms) => {
    let poaWh = 0;
    let dcWhPerKwp = 0;
    for (const s of ms.samples) {
      const poa = planeOfArrayIrradiance(s.sun, s.sky, plane, { ...options, dayOfYear: ms.dayOfYear });
      const beamVis = options.beamVisible ? options.beamVisible(s, ms.month) : 1;
      const beam = poa.beam * beamVis;
      const skyDiffuse = poa.skyDiffuse * svf;
      const total = beam + skyDiffuse + poa.ground;
      poaWh += total * s.hours;
      if (total <= 0) continue;
      const effective = useIam
        ? beam * incidenceAngleModifiers(poa.cosIncidence, plane.tiltDeg).beam +
          skyDiffuse * iamDiffuse.sky +
          poa.ground * iamDiffuse.ground
        : total;
      const cellTemp = s.airTempC + (total / 1000) * riseAt1000;
      const tempFactor = Math.max(0, 1 + gamma * (cellTemp - 25));
      dcWhPerKwp += effective * tempFactor * s.hours; // W/m² × h / (1000 W/m² per kWp) × 1000 Wh/kWh cancel
    }
    const specific = (dcWhPerKwp / 1000) * lossFactor * ms.days;
    return {
      month: ms.month,
      poaKwhM2: (poaWh / 1000) * ms.days,
      energyKwh: specific * kWp,
      specificKwhPerKwp: specific,
    };
  });

  const sum = (f: (m: MonthlyYield) => number) => out.reduce((a, m) => a + f(m), 0);
  return {
    kWp,
    months: out,
    annual: {
      poaKwhM2: sum((m) => m.poaKwhM2),
      energyKwh: sum((m) => m.energyKwh),
      specificKwhPerKwp: sum((m) => m.specificKwhPerKwp),
    },
  };
}
