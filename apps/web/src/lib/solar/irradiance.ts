// Irradiance on the horizontal and on a tilted plane.
// All irradiances are W/m². Plane azimuth uses the same convention as the sun:
// degrees clockwise from true north (180 = facing south). Tilt 0 = flat, 90 = vertical.

import { DEG } from "./sunPosition";

export const SOLAR_CONSTANT = 1361;

/** Extraterrestrial normal irradiance on a given day of year (1–366). */
export function extraterrestrialNormal(dayOfYear: number): number {
  return SOLAR_CONSTANT * (1 + 0.033 * Math.cos((2 * Math.PI * dayOfYear) / 365));
}

/** Relative optical air mass (Kasten & Young 1989); Infinity when the sun is down. */
export function relativeAirMass(zenithDeg: number): number {
  if (zenithDeg >= 90) return Infinity;
  return 1 / (Math.cos(zenithDeg * DEG) + 0.50572 * (96.07995 - zenithDeg) ** -1.6364);
}

export type SkyIrradiance = {
  /** Global horizontal. */
  ghi: number;
  /** Direct normal. */
  dni: number;
  /** Diffuse horizontal. */
  dhi: number;
};

export type ClearSkyOptions = {
  /**
   * Linke turbidity; ~3 for clean air, ~4–5 for hazy/urban. Default 3, which matches NASA POWER
   * clear-sky GHI for UK sites within a few % from March to October (winter reads 10–25 % low).
   */
  linkeTurbidity?: number;
  /** Site altitude above sea level in metres. Default 0. */
  altitudeM?: number;
};

/** Ineichen–Perez clear-sky model (2002), as implemented in pvlib. */
export function clearSkyIrradiance(zenithDeg: number, dayOfYear: number, options: ClearSkyOptions = {}): SkyIrradiance {
  if (zenithDeg >= 90) return { ghi: 0, dni: 0, dhi: 0 };
  const tl = options.linkeTurbidity ?? 3;
  const h = options.altitudeM ?? 0;
  const i0 = extraterrestrialNormal(dayOfYear);
  const cosZ = Math.cos(zenithDeg * DEG);
  const pressureRatio = Math.exp(-h / 8434.5);
  const am = relativeAirMass(zenithDeg) * pressureRatio;
  const fh1 = Math.exp(-h / 8000);
  const fh2 = Math.exp(-h / 1250);
  const cg1 = 5.09e-5 * h + 0.868;
  const cg2 = 3.92e-5 * h + 0.0387;

  const ghi = Math.max(0, cg1 * i0 * cosZ * Math.exp(-cg2 * am * (fh1 + fh2 * (tl - 1))));
  const b = 0.664 + 0.163 / fh1;
  const dni1 = i0 * Math.max(0, b * Math.exp(-0.09 * am * (tl - 1)));
  const dni2 = (ghi * Math.max(0, 1 - (0.1 - 0.2 * Math.exp(-tl)) / (0.1 + 0.882 / fh1))) / cosZ;
  const dni = Math.min(dni1, dni2);
  return { ghi, dni, dhi: Math.max(0, ghi - dni * cosZ) };
}

/** Cosine of the angle between the sun and a plane's normal (can be negative: sun behind the plane). */
export function cosAngleOfIncidence(
  sunZenithDeg: number,
  sunAzimuthDeg: number,
  tiltDeg: number,
  planeAzimuthDeg: number,
): number {
  const z = sunZenithDeg * DEG;
  const t = tiltDeg * DEG;
  return Math.cos(z) * Math.cos(t) + Math.sin(z) * Math.sin(t) * Math.cos((sunAzimuthDeg - planeAzimuthDeg) * DEG);
}

export type SkyModel = "isotropic" | "hay-davies";

export type PlaneOfArray = {
  /** Total on the plane. */
  global: number;
  /** Direct (beam) component. */
  beam: number;
  /** Sky diffuse (including any circumsolar part). */
  skyDiffuse: number;
  /** Ground-reflected. */
  ground: number;
  /** Cosine of the angle of incidence, clipped at 0. */
  cosIncidence: number;
};

export type PlaneOptions = {
  /** Ground reflectance. Default 0.2. */
  albedo?: number;
  /**
   * Diffuse sky model. "isotropic" (default) tracks PVGIS best for overcast UK climates;
   * "hay-davies" adds circumsolar brightening and suits sunnier sites. Perez can come later.
   */
  skyModel?: SkyModel;
  /** Day of year, needed by hay-davies for the extraterrestrial irradiance. */
  dayOfYear?: number;
};

/**
 * Transpose horizontal irradiance onto a tilted plane.
 * Beam = DNI·cosθ; sky diffuse from the chosen sky model; ground = GHI·albedo·(1 − cos β)/2.
 */
export function planeOfArrayIrradiance(
  sun: { zenithDeg: number; azimuthDeg: number },
  sky: SkyIrradiance,
  plane: { tiltDeg: number; azimuthDeg: number },
  options: PlaneOptions = {},
): PlaneOfArray {
  const albedo = options.albedo ?? 0.2;
  const model = options.skyModel ?? "isotropic";
  const t = plane.tiltDeg * DEG;
  const cosInc = Math.max(0, cosAngleOfIncidence(sun.zenithDeg, sun.azimuthDeg, plane.tiltDeg, plane.azimuthDeg));
  const sunUp = sun.zenithDeg < 90;
  const beam = sunUp ? sky.dni * cosInc : 0;
  const isoView = (1 + Math.cos(t)) / 2;
  const ground = sky.ghi * albedo * ((1 - Math.cos(t)) / 2);

  let skyDiffuse: number;
  if (model === "isotropic" || !sunUp) {
    skyDiffuse = sky.dhi * isoView;
  } else {
    // Hay & Davies (1980): anisotropy index Ai = DNI / I0 shares diffuse between a
    // circumsolar part (projected like beam) and an isotropic part.
    const i0 = extraterrestrialNormal(options.dayOfYear ?? 172);
    const ai = Math.min(1, Math.max(0, sky.dni / i0));
    const cosZ = Math.max(Math.cos(sun.zenithDeg * DEG), 0.01745); // clamp near the horizon (pvlib uses cos 89°)
    const rb = cosInc / cosZ;
    skyDiffuse = sky.dhi * (ai * rb + (1 - ai) * isoView);
  }

  return { global: beam + skyDiffuse + ground, beam, skyDiffuse, ground, cosIncidence: cosInc };
}

/**
 * Incidence angle modifiers (Martin & Ruiz 2001): the fraction of light that gets through
 * the module glass, for beam at a given incidence, and for isotropic sky and ground light at a given tilt.
 */
export function incidenceAngleModifiers(cosIncidence: number, tiltDeg: number, ar = 0.16) {
  const denom = 1 - Math.exp(-1 / ar);
  const beam = cosIncidence <= 0 ? 0 : (1 - Math.exp(-cosIncidence / ar)) / denom;
  const b = Math.max(tiltDeg, 0.001) * DEG; // avoid 0/0 for a flat plane's ground term
  const c1 = 4 / (3 * Math.PI);
  const c2 = 0.5 * ar - 0.154;
  const skyTerm = Math.sin(b) + (Math.PI - b - Math.sin(b)) / (1 + Math.cos(b));
  const groundTerm = Math.sin(b) + (b - Math.sin(b)) / (1 - Math.cos(b));
  const diffuseOf = (x: number) => 1 - Math.exp((-1 / ar) * (c1 * x + c2 * x * x));
  return { beam, sky: diffuseOf(skyTerm), ground: diffuseOf(groundTerm) };
}
