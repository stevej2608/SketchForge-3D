// Panel layout on an analysed roof face: the face's outline in its own plane, whether a
// panel rectangle fits (with an edge setback and a gap to other panels), filling a face
// or a dragged area with a grid of panels, and the box shape that puts a panel there.
//
// Plane coordinates are those of the shading grid (`FaceGrid`): `u` level along the
// slope's contour, `v` up the slope, origin at the face centroid, model units.
// Pure: no three.js. Placed panels are ordinary `box` shapes tagged with `solarPanel`, or
// `wedge` shapes for panels tilted on a frame (see `panelMount.ts`).

import type { WorkplaneShape } from "@/types/sketchforge";
import type { Vec3 } from "./planarFaces";
import { normalOrientation } from "./planarFaces";
import type { FaceGrid } from "./shading";

export type FaceFrame = { origin: Vec3; u: Vec3; v: Vec3; normal: Vec3 };

/** A face's triangles in plane coordinates: ax, ay, bx, by, cx, cy per triangle. */
export type FaceOutline = {
  frame: FaceFrame;
  triangles: Float64Array;
  /** Bounds in plane coordinates. */
  min: [number, number];
  max: [number, number];
};

/** Panel footprint in plane coordinates: centre and size along u and v. */
export type PanelRect = { cu: number; cv: number; w: number; h: number };

/**
 * Panel footprint in plane coordinates (already turned for portrait/landscape), plus
 * spacing; model units. `rowGapU` / `rowGapV` add space between rows of tilted panels
 * along that axis, so one row doesn't shade the next.
 */
export type LayoutSpec = { w: number; h: number; gap: number; setback: number; rowGapU?: number; rowGapV?: number };

export type PanelOrientation = "portrait" | "landscape";

/** Real-world defaults, metres. */
export const PANEL_LAYOUT_DEFAULTS = {
  gapM: 0.02,
  setbackM: 0.3,
  /** Panel thickness and how far its underside sits off the roof. */
  thicknessM: 0.04,
  standoffM: 0.08,
};

// ------------------------------------------------------------------ plane maths

export function dot(a: Vec3, b: Vec3) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

export function frameOf(grid: FaceGrid): FaceFrame {
  return { origin: grid.origin, u: grid.u, v: grid.v, normal: grid.normal };
}

export function toPlane(frame: FaceFrame, p: Vec3): [number, number] {
  const d: Vec3 = [p[0] - frame.origin[0], p[1] - frame.origin[1], p[2] - frame.origin[2]];
  return [dot(d, frame.u), dot(d, frame.v)];
}

/** Plane coordinates back to model space, `lift` along the normal. */
export function fromPlane(frame: FaceFrame, a: number, b: number, lift = 0): Vec3 {
  const { origin: o, u, v, normal: n } = frame;
  return [
    o[0] + u[0] * a + v[0] * b + n[0] * lift,
    o[1] + u[1] * a + v[1] * b + n[1] * lift,
    o[2] + u[2] * a + v[2] * b + n[2] * lift,
  ];
}

/** Signed distance of `p` above the face plane, model units. */
export function heightAbovePlane(frame: FaceFrame, p: Vec3) {
  return dot([p[0] - frame.origin[0], p[1] - frame.origin[1], p[2] - frame.origin[2]], frame.normal);
}

/** Where a ray meets the face plane, in plane coordinates, or null if it runs away from or along it. */
export function rayOnPlane(frame: FaceFrame, origin: Vec3, direction: Vec3): { a: number; b: number; distance: number } | null {
  const denom = dot(direction, frame.normal);
  if (Math.abs(denom) < 1e-9) return null;
  const distance = -heightAbovePlane(frame, origin) / denom;
  if (!(distance > 0)) return null;
  const hit: Vec3 = [origin[0] + direction[0] * distance, origin[1] + direction[1] * distance, origin[2] + direction[2] * distance];
  const [a, b] = toPlane(frame, hit);
  return { a, b, distance };
}

// ------------------------------------------------------------------ outline

/** The face's triangles (flat xyz, e.g. `FaceShading.positions`) in its own plane. */
export function faceOutline(frame: FaceFrame, positions: ArrayLike<number>): FaceOutline {
  const count = Math.floor(positions.length / 9);
  const triangles = new Float64Array(count * 6);
  const min: [number, number] = [Infinity, Infinity];
  const max: [number, number] = [-Infinity, -Infinity];
  for (let i = 0; i < count * 3; i += 1) {
    const [a, b] = toPlane(frame, [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]]);
    triangles[i * 2] = a;
    triangles[i * 2 + 1] = b;
    min[0] = Math.min(min[0], a); max[0] = Math.max(max[0], a);
    min[1] = Math.min(min[1], b); max[1] = Math.max(max[1], b);
  }
  return { frame, triangles, min, max };
}

/** True when (a, b) is on one of the outline's triangles (edges count, within `eps`). */
export function pointInOutline(outline: FaceOutline, a: number, b: number, eps = 1e-6): boolean {
  const t = outline.triangles;
  for (let i = 0; i < t.length; i += 6) {
    const ax = t[i], ay = t[i + 1], bx = t[i + 2], by = t[i + 3], cx = t[i + 4], cy = t[i + 5];
    if (a < Math.min(ax, bx, cx) - eps || a > Math.max(ax, bx, cx) + eps || b < Math.min(ay, by, cy) - eps || b > Math.max(ay, by, cy) + eps) continue;
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (area === 0) continue;
    const scale = Math.sqrt(Math.abs(area));
    const w0 = ((bx - a) * (cy - b) - (cx - a) * (by - b)) / area;
    const w1 = ((cx - a) * (ay - b) - (ax - a) * (cy - b)) / area;
    const w2 = 1 - w0 - w1;
    const tolerance = eps / scale;
    if (w0 >= -tolerance && w1 >= -tolerance && w2 >= -tolerance) return true;
  }
  return false;
}

/**
 * Whether the rectangle, grown by `setback` on every side, lies on the face. Checks
 * points along its edges (closer than a quarter of its shorter side) and its centre,
 * so a notch in an L-shaped face can't slip between two corners.
 */
export function rectFits(outline: FaceOutline, rect: PanelRect, setback = 0): boolean {
  const hw = rect.w / 2 + setback;
  const hh = rect.h / 2 + setback;
  const eps = 1e-6 * Math.max(1, outline.max[0] - outline.min[0], outline.max[1] - outline.min[1]);
  if (rect.cu - hw < outline.min[0] - eps || rect.cu + hw > outline.max[0] + eps) return false;
  if (rect.cv - hh < outline.min[1] - eps || rect.cv + hh > outline.max[1] + eps) return false;
  if (!pointInOutline(outline, rect.cu, rect.cv, eps)) return false;
  const step = Math.max(1e-9, Math.min(hw, hh) / 2);
  const corners: [number, number][] = [
    [rect.cu - hw, rect.cv - hh],
    [rect.cu + hw, rect.cv - hh],
    [rect.cu + hw, rect.cv + hh],
    [rect.cu - hw, rect.cv + hh],
  ];
  for (let k = 0; k < 4; k += 1) {
    const [x0, y0] = corners[k];
    const [x1, y1] = corners[(k + 1) % 4];
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / step));
    for (let i = 0; i < n; i += 1) {
      const f = i / n;
      if (!pointInOutline(outline, x0 + (x1 - x0) * f, y0 + (y1 - y0) * f, eps)) return false;
    }
  }
  return true;
}

/** True when two rectangles are closer than `gap` (touching at exactly `gap` is fine). */
export function rectsOverlap(a: PanelRect, b: PanelRect, gap = 0): boolean {
  const eps = 1e-6 * Math.max(1, a.w, a.h);
  return Math.abs(a.cu - b.cu) < (a.w + b.w) / 2 + gap - eps && Math.abs(a.cv - b.cv) < (a.h + b.h) / 2 + gap - eps;
}

/** Like `rectsOverlap`, with the spec's gap plus its row gaps along u and v. */
export function rectsTooClose(a: PanelRect, b: PanelRect, spec: LayoutSpec): boolean {
  const eps = 1e-6 * Math.max(1, a.w, a.h);
  return (
    Math.abs(a.cu - b.cu) < (a.w + b.w) / 2 + spec.gap + (spec.rowGapU ?? 0) - eps &&
    Math.abs(a.cv - b.cv) < (a.h + b.h) / 2 + spec.gap + (spec.rowGapV ?? 0) - eps
  );
}

export function rectContains(rect: PanelRect, a: number, b: number): boolean {
  return Math.abs(a - rect.cu) <= rect.w / 2 && Math.abs(b - rect.cv) <= rect.h / 2;
}

// ------------------------------------------------------------------ layout

export type PlaceResult = { rect: PanelRect; ok: true } | { rect: PanelRect; ok: false; reason: "outside" | "overlap" };

/** One panel centred on (a, b). */
export function panelAt(outline: FaceOutline, a: number, b: number, spec: LayoutSpec, existing: readonly PanelRect[] = []): PlaceResult {
  const rect = { cu: a, cv: b, w: spec.w, h: spec.h };
  if (!rectFits(outline, rect, spec.setback)) return { rect, ok: false, reason: "outside" };
  if (existing.some((other) => rectsTooClose(rect, other, spec))) return { rect, ok: false, reason: "overlap" };
  return { rect, ok: true };
}

export type Region = { u0: number; v0: number; u1: number; v1: number };

/**
 * As many panels as fit, in rows along the contour, on the whole face or inside a dragged
 * region (panels then stay wholly inside it). Tries a few grid offsets and keeps the one
 * that fits most, preferring a centred grid. Skips spots taken by `existing`.
 */
export function fillRegion(outline: FaceOutline, spec: LayoutSpec, existing: readonly PanelRect[] = [], region?: Region): PanelRect[] {
  const lo: [number, number] = region
    ? [Math.max(Math.min(region.u0, region.u1), outline.min[0] + spec.setback), Math.max(Math.min(region.v0, region.v1), outline.min[1] + spec.setback)]
    : [outline.min[0] + spec.setback, outline.min[1] + spec.setback];
  const hi: [number, number] = region
    ? [Math.min(Math.max(region.u0, region.u1), outline.max[0] - spec.setback), Math.min(Math.max(region.v0, region.v1), outline.max[1] - spec.setback)]
    : [outline.max[0] - spec.setback, outline.max[1] - spec.setback];

  const axis = (span: number, size: number, rowGap = 0) => {
    const space = spec.gap + rowGap;
    const pitch = size + space;
    const count = Math.floor((span + space) / pitch + 1e-9);
    const leftover = Math.max(0, span - (count * pitch - space));
    return { pitch, count, offsets: count > 0 ? unique([leftover / 2, 0, leftover, leftover / 4, (3 * leftover) / 4]) : [] };
  };
  const along = axis(hi[0] - lo[0], spec.w, spec.rowGapU);
  const up = axis(hi[1] - lo[1], spec.h, spec.rowGapV);
  if (along.count === 0 || up.count === 0) return [];

  let best: PanelRect[] = [];
  for (const offV of up.offsets) {
    for (const offU of along.offsets) {
      const placed: PanelRect[] = [];
      for (let row = 0; row < up.count; row += 1) {
        for (let col = 0; col < along.count; col += 1) {
          const rect = { cu: lo[0] + offU + spec.w / 2 + col * along.pitch, cv: lo[1] + offV + spec.h / 2 + row * up.pitch, w: spec.w, h: spec.h };
          if (!rectFits(outline, rect, spec.setback)) continue;
          if (existing.some((other) => rectsTooClose(rect, other, spec))) continue;
          placed.push(rect);
        }
      }
      if (placed.length > best.length) best = placed;
    }
  }
  return best;
}

function unique(values: number[]) {
  return values.filter((value, index) => values.findIndex((other) => Math.abs(other - value) < 1e-9) === index);
}

/** Panel size along u and v, model units. Portrait = the long side up the slope. */
export function panelSpec(
  type: { width: number; height: number },
  orientation: PanelOrientation,
  metresPerUnit: number,
  gapM = PANEL_LAYOUT_DEFAULTS.gapM,
  setbackM = PANEL_LAYOUT_DEFAULTS.setbackM,
): LayoutSpec {
  const short = Math.min(type.width, type.height) / metresPerUnit;
  const long = Math.max(type.width, type.height) / metresPerUnit;
  return orientation === "portrait"
    ? { w: short, h: long, gap: gapM / metresPerUnit, setback: setbackM / metresPerUnit }
    : { w: long, h: short, gap: gapM / metresPerUnit, setback: setbackM / metresPerUnit };
}

// ------------------------------------------------------------------ panel shapes

/** three.js Euler XYZ (radians) of the rotation whose columns are x, y, z. */
export function eulerXYZFromBasis(x: Vec3, y: Vec3, z: Vec3): Vec3 {
  const m13 = Math.max(-1, Math.min(1, z[0]));
  const ry = Math.asin(m13);
  if (Math.abs(m13) < 0.9999999) return [Math.atan2(-z[1], z[2]), ry, Math.atan2(-y[0], x[0])];
  return [Math.atan2(y[2], y[1]), ry, 0];
}

/** Columns (x, y, z axes) of a three.js Euler XYZ rotation, radians. */
export function basisFromEulerXYZ(rx: number, ry: number, rz: number): { x: Vec3; y: Vec3; z: Vec3 } {
  const a = Math.cos(rx), b = Math.sin(rx), c = Math.cos(ry), d = Math.sin(ry), e = Math.cos(rz), f = Math.sin(rz);
  const ae = a * e, af = a * f, be = b * e, bf = b * f;
  return {
    x: [c * e, af + be * d, bf - ae * d],
    y: [-c * f, ae - bf * d, be + af * d],
    z: [d, -b * c, a * c],
  };
}

const DEG = Math.PI / 180;

export type PanelShapeOptions = {
  id: string;
  name: string;
  colour: string;
  panelTypeId: string;
  metresPerUnit: number;
  thicknessM?: number;
  standoffM?: number;
};

/** A thin `box` shape lying on the face over `rect` (its width along u, depth along v). */
export function panelShape(frame: FaceFrame, rect: PanelRect, options: PanelShapeOptions): WorkplaneShape {
  const thickness = (options.thicknessM ?? PANEL_LAYOUT_DEFAULTS.thicknessM) / options.metresPerUnit;
  const standoff = (options.standoffM ?? PANEL_LAYOUT_DEFAULTS.standoffM) / options.metresPerUnit;
  const centre = fromPlane(frame, rect.cu, rect.cv, standoff + thickness / 2);
  const x = frame.u;
  const y = frame.normal;
  const z = cross(x, y);
  const [rx, ry, rz] = eulerXYZFromBasis(x, y, z);
  const round = (value: number) => Math.round(value * 1e6) / 1e6;
  return {
    id: options.id,
    name: options.name,
    kind: "box",
    color: options.colour,
    x: round(centre[0]),
    z: round(centre[2]),
    elevation: round(centre[1] - thickness / 2),
    size: Math.max(rect.w, rect.h),
    width: round(rect.w),
    depth: round(rect.h),
    height: round(thickness),
    rotation: round(ry / DEG),
    rotationX: round(rx / DEG),
    rotationZ: round(rz / DEG),
    solarPanel: { panelTypeId: options.panelTypeId },
  };
}

/** Where a panel shape is and which way it faces: centre, local axes and orientation. */
export type PanelPose = {
  centre: Vec3;
  /** Along the shape's width, the shape's own up axis and along its depth. */
  x: Vec3;
  /** Out of the panel's top, toward the sky: gives `tiltDeg` / `azimuthDeg`. Tilted (wedge) panels lean away from `baseNormal`. */
  normal: Vec3;
  z: Vec3;
  /** Out of the panel's underside (the roof it sits on), toward the sky. Equals `normal` for a flat box. */
  baseNormal: Vec3;
  /** Middle of the panel's underside. */
  baseCentre: Vec3;
  width: number;
  depth: number;
  tiltDeg: number;
  azimuthDeg: number;
};

/**
 * Matches `shapeObjectMatrix` (mirrors ignored for a box: a mirrored box is the same box).
 * A `wedge` panel's top rises along its +X (−X when mirrored in X) by `height` over `width`,
 * so its top leans back from its base by atan(height / width).
 */
export function panelPose(shape: WorkplaneShape, northAngleDeg = 0): PanelPose {
  const { x, y, z } = basisFromEulerXYZ((shape.rotationX ?? 0) * DEG, (shape.rotation ?? 0) * DEG, (shape.rotationZ ?? 0) * DEG);
  // A panel flipped upside down still faces the sky.
  const up = (n: Vec3): Vec3 => (n[1] < 0 ? [-n[0], -n[1], -n[2]] : n);
  const baseNormal = up(y);
  let normal = baseNormal;
  if (shape.kind === "wedge" && shape.width > 0 && shape.height > 0) {
    const theta = Math.atan2(shape.height, shape.width);
    const rise = shape.mirrorX ? -1 : 1;
    const c = Math.cos(theta), s = Math.sin(theta) * rise;
    normal = up([c * y[0] - s * x[0], c * y[1] - s * x[1], c * y[2] - s * x[2]]);
  }
  const { tiltDeg, azimuthDeg } = normalOrientation(normal, northAngleDeg);
  const centre: Vec3 = [shape.x, (shape.elevation ?? 0) + shape.height / 2, shape.z];
  const half = shape.height / 2;
  return {
    centre,
    x,
    normal,
    z,
    baseNormal,
    baseCentre: [centre[0] - baseNormal[0] * half, centre[1] - baseNormal[1] * half, centre[2] - baseNormal[2] * half],
    width: shape.width,
    depth: shape.depth,
    tiltDeg,
    azimuthDeg,
  };
}

/** The panel's footprint on a face plane, as the u/v bounding box of its corners. */
export function poseRectOnFrame(frame: FaceFrame, pose: PanelPose): PanelRect {
  const [cu, cv] = toPlane(frame, pose.centre);
  let du = 0, dv = 0;
  for (const [sx, sz] of [[1, 1], [1, -1]] as const) {
    const corner: Vec3 = [
      (pose.x[0] * pose.width * sx + pose.z[0] * pose.depth * sz) / 2,
      (pose.x[1] * pose.width * sx + pose.z[1] * pose.depth * sz) / 2,
      (pose.x[2] * pose.width * sx + pose.z[2] * pose.depth * sz) / 2,
    ];
    du = Math.max(du, Math.abs(dot(corner, frame.u)));
    dv = Math.max(dv, Math.abs(dot(corner, frame.v)));
  }
  return { cu, cv, w: du * 2, h: dv * 2 };
}

/** Panel rectangles as quads lifted off the face (4 corners × xyz each), for a preview. */
export function rectQuads(frame: FaceFrame, rects: readonly PanelRect[], lift: number): Float32Array {
  const out = new Float32Array(rects.length * 12);
  rects.forEach((rect, i) => {
    const corners: [number, number][] = [
      [rect.cu - rect.w / 2, rect.cv - rect.h / 2],
      [rect.cu + rect.w / 2, rect.cv - rect.h / 2],
      [rect.cu + rect.w / 2, rect.cv + rect.h / 2],
      [rect.cu - rect.w / 2, rect.cv + rect.h / 2],
    ];
    corners.forEach(([a, b], k) => out.set(fromPlane(frame, a, b, lift), i * 12 + k * 3));
  });
  return out;
}
