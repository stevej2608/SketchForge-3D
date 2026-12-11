// Phase M mock-up data for the parts of the solar UI the engine doesn't drive yet
// (panel types, surfaces, yield). Phases 4–5 replace these. The sun position,
// day length and sun path come from the real engine (`sunView.ts`) since phase 3.

import { MONTH_NAMES } from "./sunView";

export type MockPanelType = {
  id: string;
  name: string;
  wattsPeak: number;
  /** 0–1 */
  efficiency: number;
  /** metres */
  width: number;
  /** metres */
  height: number;
  /** %/°C, negative */
  tempCoefficient: number;
  colour: string;
  builtIn: boolean;
};

export const MOCK_PANEL_TYPES: MockPanelType[] = [
  { id: "builtin-400", name: "Generic 400 W mono", wattsPeak: 400, efficiency: 0.205, width: 1.134, height: 1.722, tempCoefficient: -0.34, colour: "#1d2b3a", builtIn: true },
  { id: "builtin-435", name: "Generic 435 W all-black", wattsPeak: 435, efficiency: 0.218, width: 1.134, height: 1.762, tempCoefficient: -0.3, colour: "#0d1117", builtIn: true },
  { id: "builtin-350", name: "Generic 350 W compact", wattsPeak: 350, efficiency: 0.195, width: 1.04, height: 1.69, tempCoefficient: -0.35, colour: "#23344a", builtIn: true },
  { id: "user-quote", name: "400 W (installer's quote)", wattsPeak: 400, efficiency: 0.205, width: 1.134, height: 1.722, tempCoefficient: -0.34, colour: "#1d2b3a", builtIn: false },
];

export type MockSurface = {
  id: string;
  name: string;
  tiltDeg: number;
  /** Clockwise from true north. */
  azimuthDeg: number;
  areaM2: number;
  panelTypeId: string;
  panelCount: number;
  /** kWh/m² per year reaching the face (fake heat-map average). */
  irradiationKwhM2: number;
  shadingLossPct: number;
};

export const MOCK_SURFACES: MockSurface[] = [
  { id: "roof-s", name: "Main roof, south", tiltDeg: 35, azimuthDeg: 180, areaM2: 31.4, panelTypeId: "user-quote", panelCount: 10, irradiationKwhM2: 1085, shadingLossPct: 4.2 },
  { id: "roof-n", name: "Main roof, north", tiltDeg: 35, azimuthDeg: 0, areaM2: 31.4, panelTypeId: "user-quote", panelCount: 0, irradiationKwhM2: 610, shadingLossPct: 2.1 },
  { id: "ext-w", name: "Extension, west", tiltDeg: 22, azimuthDeg: 270, areaM2: 12.8, panelTypeId: "builtin-435", panelCount: 4, irradiationKwhM2: 905, shadingLossPct: 11.6 },
  { id: "garage", name: "Garage, flat", tiltDeg: 0, azimuthDeg: 180, areaM2: 18.0, panelTypeId: "builtin-400", panelCount: 0, irradiationKwhM2: 940, shadingLossPct: 18.3 },
];

/** Fake monthly AC yield for the whole system, kWh. */
export const MOCK_MONTHLY_KWH = [131, 211, 362, 482, 553, 548, 556, 487, 392, 268, 152, 106];

export const MOCK_SHADING_LOSS_PCT = 6.8;

export function mockSystemKwp(surfaces: MockSurface[], panelTypes: MockPanelType[]) {
  const byId = new Map(panelTypes.map((type) => [type.id, type]));
  return surfaces.reduce((sum, surface) => sum + surface.panelCount * (byId.get(surface.panelTypeId)?.wattsPeak ?? 0), 0) / 1000;
}

export function mockYieldSummary(monthlyKwh: number[], kWp: number) {
  const annualKwh = monthlyKwh.reduce((sum, value) => sum + value, 0);
  return {
    annualKwh,
    specificYield: kWp > 0 ? annualKwh / kWp : 0,
    shadingLossPct: MOCK_SHADING_LOSS_PCT,
  };
}

export function mockYieldCsv(monthlyKwh: number[]) {
  return ["month,kwh", ...monthlyKwh.map((kwh, index) => `${MONTH_NAMES[index]},${kwh}`)].join("\n");
}
