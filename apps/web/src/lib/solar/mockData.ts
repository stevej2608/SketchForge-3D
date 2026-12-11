// Phase M mock-up data. Every number the solar UI shows comes from this file, so
// phase 3 / 5 can swap it for the real engine (`@/lib/solar`) in one place.
// The sun position here is a rough textbook approximation (clock time = solar
// time, no equation of time); it is only good enough to make shadows move.

export const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** Day of year used for each month (the 15th). */
const MID_MONTH_DAY = [15, 46, 74, 105, 135, 166, 196, 227, 258, 288, 319, 349];

export type MockSite = {
  name: string;
  latitude: number;
  longitude: number;
  timezone: string;
  /** Clockwise angle from the model's −Z axis ("back") to true north. */
  northAngleDeg: number;
};

export const MOCK_SITE: MockSite = {
  name: "London (generic)",
  latitude: 51.5072,
  longitude: -0.1276,
  timezone: "Europe/London",
  northAngleDeg: 0,
};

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

const DEG = Math.PI / 180;

function declinationRad(month: number) {
  const day = MID_MONTH_DAY[((month % 12) + 12) % 12];
  return 23.44 * DEG * Math.sin((2 * Math.PI * (284 + day)) / 365);
}

export type MockSunPosition = {
  /** Degrees above the horizon (negative = below). */
  altitudeDeg: number;
  /** Clockwise from true north. */
  azimuthDeg: number;
};

/** Approximate sun position. `month` 0–11, `hour` local clock hours 0–24. */
export function mockSunPosition(latitudeDeg: number, month: number, hour: number): MockSunPosition {
  const lat = latitudeDeg * DEG;
  const decl = declinationRad(month);
  const hourAngle = (hour - 12) * 15 * DEG;
  const sinAlt = Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(hourAngle);
  const altitude = Math.asin(Math.max(-1, Math.min(1, sinAlt)));
  const azimuth = Math.atan2(Math.sin(hourAngle), Math.cos(hourAngle) * Math.sin(lat) - Math.tan(decl) * Math.cos(lat)) + Math.PI;
  return { altitudeDeg: altitude / DEG, azimuthDeg: ((azimuth / DEG) % 360 + 360) % 360 };
}

/** Approximate sunrise/sunset clock hours for the month (polar day/night clamp to 0/24 or 12/12). */
export function mockDayLength(latitudeDeg: number, month: number) {
  const cosH0 = -Math.tan(latitudeDeg * DEG) * Math.tan(declinationRad(month));
  if (cosH0 <= -1) return { sunrise: 0, sunset: 24 };
  if (cosH0 >= 1) return { sunrise: 12, sunset: 12 };
  const halfDayHours = Math.acos(cosH0) / DEG / 15;
  return { sunrise: 12 - halfDayHours, sunset: 12 + halfDayHours };
}

/**
 * Unit vector toward the sun in scene space (Y up, model −Z is "back").
 * `northAngleDeg` rotates true north clockwise from −Z, seen from above.
 */
export function mockSunDirectionScene(sun: MockSunPosition, northAngleDeg: number): [number, number, number] {
  const alt = sun.altitudeDeg * DEG;
  const bearing = (sun.azimuthDeg + northAngleDeg) * DEG;
  return [Math.cos(alt) * Math.sin(bearing), Math.sin(alt), -Math.cos(alt) * Math.cos(bearing)];
}

/** Points on the month's sun path above the horizon, every `stepHours`. */
export function mockSunPath(latitudeDeg: number, month: number, stepHours = 0.25) {
  const points: Array<MockSunPosition & { hour: number }> = [];
  for (let hour = 0; hour <= 24 + 1e-9; hour += stepHours) {
    const sun = mockSunPosition(latitudeDeg, month, hour);
    if (sun.altitudeDeg >= 0) points.push({ hour, ...sun });
  }
  return points;
}

export function formatClock(hour: number) {
  const wrapped = ((hour % 24) + 24) % 24;
  const totalMinutes = Math.round(wrapped * 60) % (24 * 60);
  return `${String(Math.floor(totalMinutes / 60)).padStart(2, "0")}:${String(totalMinutes % 60).padStart(2, "0")}`;
}
