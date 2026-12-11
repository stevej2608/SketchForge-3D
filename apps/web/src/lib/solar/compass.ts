import { normalizeNorthAngle } from "./site";

// Compass rose on the workplane grid, so the north angle can be checked
// against the model. Scene axes match `sunDirectionScene`: with a north angle
// of 0, north = −Z, east = +X, up = +Y; the angle turns north clockwise seen
// from above.

const DEG = Math.PI / 180;

/** Unit vector in scene axes for a compass bearing (0 = true north, 90 = east) on the ground. */
export function bearingDirectionScene(bearingDeg: number, northAngleDeg: number): [number, number, number] {
  const angle = (bearingDeg + northAngleDeg) * DEG;
  return [Math.sin(angle), 0, -Math.cos(angle)];
}

/** Unit vector in scene axes pointing to true north. */
export function northDirectionScene(northAngleDeg: number): [number, number, number] {
  return bearingDirectionScene(0, northAngleDeg);
}

/**
 * Rotation about +Y (radians, three.js right-handed) that turns a rose drawn
 * with north along −Z so that it points at true north.
 */
export function compassRotationY(northAngleDeg: number): number {
  return -normalizeNorthAngle(northAngleDeg) * DEG;
}

/** Compass bearing (0–360, 0 = true north) of a ground direction in scene axes. */
export function sceneBearing(x: number, z: number, northAngleDeg: number): number {
  return normalizeNorthAngle(Math.atan2(x, -z) / DEG - northAngleDeg);
}

/** Share of the workplane's shorter side that the rose's diameter takes up. */
export const COMPASS_SIZE_FRACTION = 0.8;

/** Radius of the rose on a workplane of the given size, model units. */
export function compassRadius(width: number, depth: number): number {
  const side = Math.min(width, depth);
  return Number.isFinite(side) && side > 0 ? (side * COMPASS_SIZE_FRACTION) / 2 : 0;
}
