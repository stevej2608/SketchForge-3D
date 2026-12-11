// Dragging the view cube orbits the camera around its target, the same way the right-mouse
// orbit does: drag right turns the model right, drag down tips its top towards you.

/** Radians of orbit per pixel dragged on the cube (about 90 degrees across the cube). */
export const VIEW_CUBE_ORBIT_RADIANS_PER_PIXEL = 0.018;
/** Pixels the pointer must travel before a press on the cube becomes a drag, not a face click. */
export const VIEW_CUBE_DRAG_THRESHOLD_PX = 4;

const POLE_EPSILON = 1e-4;

export type Vec3 = { x: number; y: number; z: number };

/**
 * Returns the new camera offset (camera position minus orbit target) after dragging the cube
 * by (dx, dy) pixels. Y is up. The distance is kept; the polar angle stays just off the poles
 * so the camera never flips over the top.
 */
export function orbitViewCubeOffset(offset: Vec3, dx: number, dy: number, radiansPerPixel = VIEW_CUBE_ORBIT_RADIANS_PER_PIXEL): Vec3 {
  const radius = Math.hypot(offset.x, offset.y, offset.z);
  if (radius === 0) return { ...offset };
  // Spherical as in three.js: theta around +Y measured from +Z towards +X, phi down from +Y.
  let theta = Math.atan2(offset.x, offset.z);
  let phi = Math.acos(Math.min(1, Math.max(-1, offset.y / radius)));
  theta -= dx * radiansPerPixel;
  phi -= dy * radiansPerPixel;
  phi = Math.min(Math.PI - POLE_EPSILON, Math.max(POLE_EPSILON, phi));
  const sinPhi = Math.sin(phi);
  return {
    x: radius * sinPhi * Math.sin(theta),
    y: radius * Math.cos(phi),
    z: radius * sinPhi * Math.cos(theta),
  };
}
