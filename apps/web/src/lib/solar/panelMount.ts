// Panels tilted on a frame relative to the roof face under them ("inclined panels").
//
// A tilted panel is a `wedge` shape tagged `solarPanel: { panelTypeId, tiltDeg, facing }`:
// its base lies on the face (at the usual standoff), its sloped top is the module. The wedge
// rises along its local +X, so the panel faces −X: the low (hinge) edge is on the −X side.
// A panel with no tilt stays the flat `box` of `panelShape`, so older projects don't change.
//
// `facing` says which way the top leans, relative to the face: down the slope (steeper than
// the roof; on a flat roof, toward the equator), up the slope (flatter; on a flat roof, toward
// the pole), or toward east / west. Rows are axis-aligned in the face's u/v plane, so the
// direction is snapped to the nearest of ±u / ±v.
//
// Also here: the placement settings (the sticky defaults for the next panel placed), the
// winter-sun row gap, and rebuilding a placed panel for a new mount or panel type.
// Pure: no three.js.

import type { WorkplaneShape } from "@/types/sketchforge";
import type { Vec3 } from "./planarFaces";
import {
  PANEL_LAYOUT_DEFAULTS,
  cross,
  dot,
  eulerXYZFromBasis,
  fromPlane,
  panelPose,
  panelShape,
  panelSpec,
  type FaceFrame,
  type LayoutSpec,
  type PanelOrientation,
  type PanelRect,
  type PanelShapeOptions,
} from "./panelLayout";
import { faceAxes } from "./shading";

const DEG = Math.PI / 180;

export type PanelFacing = "downslope" | "upslope" | "east" | "west";
export const PANEL_FACINGS: readonly PanelFacing[] = ["downslope", "upslope", "east", "west"];

export type PanelMount = { tiltDeg: number; facing: PanelFacing };
export const FLAT_MOUNT: PanelMount = Object.freeze({ tiltDeg: 0, facing: "downslope" });

export const PANEL_MOUNT_LIMITS = {
  tiltDeg: { min: 0, max: 60 },
  setbackM: { min: 0, max: 2 },
  rowGapM: { min: 0, max: 20 },
};

/** Faces tilted less than this count as flat: "down the slope" then means toward the equator. */
export const FLAT_FACE_TILT_DEG = 1;

/** Design sun for the row gap: solar noon at the winter solstice, its altitude kept in this range. */
export const DESIGN_SUN_ALTITUDE = { min: 10, max: 60 };
const SOLSTICE_DECLINATION_DEG = 23.44;

/** The Place panels settings: what the next panel placed gets. Saved as `workspace.solarPlacement`. */
export type PanelPlacementSettings = {
  /** Unset: the library's default type. */
  panelTypeId?: string;
  orientation: PanelOrientation;
  setbackM: number;
  tiltDeg: number;
  facing: PanelFacing;
  /** Space between rows of tilted panels, metres; null = worked out from the winter sun. */
  rowGapM: number | null;
};

export const DEFAULT_PANEL_PLACEMENT: PanelPlacementSettings = Object.freeze({
  orientation: "portrait",
  setbackM: PANEL_LAYOUT_DEFAULTS.setbackM,
  tiltDeg: 0,
  facing: "downslope",
  rowGapM: null,
});

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

/** Tilt rounded to 0.1° and kept in range. */
export function clampTilt(value: number) {
  return finite(value) ? Math.round(clamp(value, PANEL_MOUNT_LIMITS.tiltDeg.min, PANEL_MOUNT_LIMITS.tiltDeg.max) * 10) / 10 : 0;
}

export function isPanelFacing(value: unknown): value is PanelFacing {
  return PANEL_FACINGS.includes(value as PanelFacing);
}

/** Placement settings from storage, or undefined if it isn't one. Bad fields fall back to the defaults. */
export function normalizePanelPlacement(value: unknown): PanelPlacementSettings | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const v = value as Record<string, unknown>;
  const d = DEFAULT_PANEL_PLACEMENT;
  const out: PanelPlacementSettings = {
    orientation: v.orientation === "landscape" || v.orientation === "portrait" ? v.orientation : d.orientation,
    setbackM: finite(v.setbackM) ? clamp(v.setbackM, PANEL_MOUNT_LIMITS.setbackM.min, PANEL_MOUNT_LIMITS.setbackM.max) : d.setbackM,
    tiltDeg: finite(v.tiltDeg) ? clampTilt(v.tiltDeg) : d.tiltDeg,
    facing: isPanelFacing(v.facing) ? v.facing : d.facing,
    rowGapM: finite(v.rowGapM) ? clamp(v.rowGapM, PANEL_MOUNT_LIMITS.rowGapM.min, PANEL_MOUNT_LIMITS.rowGapM.max) : null,
  };
  if (typeof v.panelTypeId === "string" && v.panelTypeId) out.panelTypeId = v.panelTypeId;
  return out;
}

export function samePanelPlacement(a: PanelPlacementSettings | undefined, b: PanelPlacementSettings | undefined) {
  if (!a || !b) return a === b;
  return a.panelTypeId === b.panelTypeId && a.orientation === b.orientation && a.setbackM === b.setbackM && a.tiltDeg === b.tiltDeg && a.facing === b.facing && a.rowGapM === b.rowGapM;
}

// ------------------------------------------------------------------ direction

/** Horizontal scene direction of a true compass bearing (scene north is −Z turned by the north angle). */
export function bearingDirection(bearingDeg: number, northAngleDeg: number): Vec3 {
  const b = (bearingDeg + northAngleDeg) * DEG;
  return [Math.sin(b), 0, -Math.cos(b)];
}

export function isFlatNormal(normal: Vec3) {
  return normal[1] >= Math.cos(FLAT_FACE_TILT_DEG * DEG);
}

/** The direction the panel's top should lean toward, before snapping (scene, unit-ish). */
export function facingTarget(faceNormal: Vec3, facing: PanelFacing, latitude: number, northAngleDeg: number): Vec3 {
  if (facing === "east") return bearingDirection(90, northAngleDeg);
  if (facing === "west") return bearingDirection(270, northAngleDeg);
  const down: Vec3 = isFlatNormal(faceNormal)
    ? bearingDirection(latitude >= 0 ? 180 : 0, northAngleDeg)
    : (() => {
        const { v } = faceAxes(faceNormal);
        return [-v[0], -v[1], -v[2]] as Vec3;
      })();
  return facing === "downslope" ? down : [-down[0], -down[1], -down[2]];
}

/** One of the frame's in-plane axes, signed: the direction a panel faces on that frame. */
export type FacingAxis = { axis: "u" | "v"; sign: 1 | -1 };

/** `target` snapped to the nearest of ±u / ±v (v wins a tie). */
export function snapToAxis(frame: FaceFrame, target: Vec3): FacingAxis {
  const a = dot(target, frame.u);
  const b = dot(target, frame.v);
  return Math.abs(b) >= Math.abs(a) - 1e-9 ? { axis: "v", sign: b < 0 ? -1 : 1 } : { axis: "u", sign: a < 0 ? -1 : 1 };
}

export function facingAxis(frame: FaceFrame, facing: PanelFacing, latitude: number, northAngleDeg: number): FacingAxis {
  return snapToAxis(frame, facingTarget(frame.normal, facing, latitude, northAngleDeg));
}

export function axisVector(frame: FaceFrame, facing: FacingAxis): Vec3 {
  const a = frame[facing.axis];
  return [a[0] * facing.sign, a[1] * facing.sign, a[2] * facing.sign];
}

// ------------------------------------------------------------------ row gap

/** Unit vector toward the design sun (solar noon, winter solstice), scene space. */
export function designSunDirection(latitude: number, northAngleDeg: number): Vec3 {
  const declination = latitude >= 0 ? -SOLSTICE_DECLINATION_DEG : SOLSTICE_DECLINATION_DEG;
  const altitude = clamp(90 - Math.abs(latitude - declination), DESIGN_SUN_ALTITUDE.min, DESIGN_SUN_ALTITUDE.max) * DEG;
  const h = bearingDirection(latitude >= 0 ? 180 : 0, northAngleDeg);
  return [h[0] * Math.cos(altitude), Math.sin(altitude), h[2] * Math.cos(altitude)];
}

/**
 * Space to leave behind a tilted panel so its high edge's shadow (from `sun`) doesn't reach
 * the next row, measured in the face plane along the facing direction `t`. `rise` is how far
 * the high edge stands above the face. Zero when the sun is behind the panel or below the
 * face; at most 10 × `rise`.
 */
export function autoRowGap(faceNormal: Vec3, t: Vec3, rise: number, sun: Vec3): number {
  if (!(rise > 0)) return 0;
  const sn = dot(sun, faceNormal);
  const st = dot(sun, t);
  if (sn <= 0.02 || st <= 0) return 0;
  return Math.min((rise * st) / sn, rise * 10);
}

// ------------------------------------------------------------------ layout

/** A layout spec for a mount on one face: the footprint plus which way and how big the module is. */
export type MountSpec = LayoutSpec & {
  mount: PanelMount;
  facing: FacingAxis;
  /** Module sides, model units: along the facing direction (up the panel) and across it. */
  along: number;
  across: number;
};

/** Module sides for portrait (long side up the panel) or landscape, model units. */
export function moduleSides(type: { width: number; height: number }, orientation: PanelOrientation, metresPerUnit: number) {
  const long = Math.max(type.width, type.height) / metresPerUnit;
  const short = Math.min(type.width, type.height) / metresPerUnit;
  return orientation === "portrait" ? { along: long, across: short } : { along: short, across: long };
}

/**
 * Footprint and spacing for `mount` on a face whose panels face `facing`. With no tilt
 * this is `panelSpec` (long side up the slope for portrait). `rowGap` is model units.
 */
export function mountSpec(
  type: { width: number; height: number },
  orientation: PanelOrientation,
  mount: PanelMount,
  facing: FacingAxis,
  metresPerUnit: number,
  setbackM: number,
  rowGap: number,
  gapM = PANEL_LAYOUT_DEFAULTS.gapM,
): MountSpec {
  if (!(mount.tiltDeg > 0)) {
    // Portrait runs the long side along the facing axis, as for a tilted panel, so tilting
    // a flat panel later doesn't turn it.
    const flat = panelSpec(type, orientation, metresPerUnit, gapM, setbackM);
    const onU = facing.axis === "u";
    return { ...flat, w: onU ? flat.h : flat.w, h: onU ? flat.w : flat.h, mount: FLAT_MOUNT, facing, along: flat.h, across: flat.w };
  }
  const { along, across } = moduleSides(type, orientation, metresPerUnit);
  const foot = along * Math.cos(mount.tiltDeg * DEG);
  const onU = facing.axis === "u";
  return {
    w: onU ? foot : across,
    h: onU ? across : foot,
    gap: gapM / metresPerUnit,
    setback: setbackM / metresPerUnit,
    rowGapU: onU ? rowGap : 0,
    rowGapV: onU ? 0 : rowGap,
    mount,
    facing,
    along,
    across,
  };
}

/** How far the high edge of a module of side `along` stands above its base at `tiltDeg`. */
export function mountRise(along: number, tiltDeg: number) {
  return tiltDeg > 0 ? along * Math.sin(tiltDeg * DEG) : 0;
}

// ------------------------------------------------------------------ shapes

const round = (value: number) => Math.round(value * 1e6) / 1e6;

/**
 * A wedge panel whose base is centred on `base` (a point on the face plane, normal `n`),
 * leaning toward `t` (in the plane): the low edge on the `t` side.
 */
export function wedgePanelShape(base: Vec3, n: Vec3, t: Vec3, along: number, across: number, mount: PanelMount, options: PanelShapeOptions): WorkplaneShape {
  const theta = mount.tiltDeg * DEG;
  const standoff = (options.standoffM ?? PANEL_LAYOUT_DEFAULTS.standoffM) / options.metresPerUnit;
  const width = along * Math.cos(theta);
  const height = along * Math.sin(theta);
  const x: Vec3 = [-t[0], -t[1], -t[2]];
  const y = n;
  const z = cross(x, y);
  const lift = standoff + height / 2;
  const centre: Vec3 = [base[0] + n[0] * lift, base[1] + n[1] * lift, base[2] + n[2] * lift];
  const [rx, ry, rz] = eulerXYZFromBasis(x, y, z);
  return {
    id: options.id,
    name: options.name,
    kind: "wedge",
    color: options.colour,
    x: round(centre[0]),
    z: round(centre[2]),
    elevation: round(centre[1] - height / 2),
    size: Math.max(width, across),
    width: round(width),
    depth: round(across),
    height: round(height),
    rotation: round(ry / DEG),
    rotationX: round(rx / DEG),
    rotationZ: round(rz / DEG),
    solarPanel: { panelTypeId: options.panelTypeId, tiltDeg: mount.tiltDeg, facing: mount.facing },
  };
}

/** A panel on the face over `rect`: a flat box with no tilt, a wedge otherwise. */
export function mountedPanelShape(frame: FaceFrame, rect: PanelRect, spec: MountSpec, options: PanelShapeOptions): WorkplaneShape {
  if (!(spec.mount.tiltDeg > 0)) return panelShape(frame, rect, options);
  return wedgePanelShape(fromPlane(frame, rect.cu, rect.cv, 0), frame.normal, axisVector(frame, spec.facing), spec.along, spec.across, spec.mount, options);
}

/** A placed panel's mount (flat for a box). */
export function panelMountOf(shape: WorkplaneShape): PanelMount {
  if (shape.kind !== "wedge") return FLAT_MOUNT;
  const marker = shape.solarPanel;
  const tilt = finite(marker?.tiltDeg) ? marker!.tiltDeg! : Math.atan2(shape.height, shape.width) / DEG;
  return { tiltDeg: clampTilt(tilt), facing: isPanelFacing(marker?.facing) ? marker!.facing! : "downslope" };
}

export type RemountContext = { latitude: number; northAngleDeg: number; metresPerUnit: number };

/**
 * Portrait when the module's long side runs up the panel. For a flat box with `context`,
 * "up" is the way it would face if tilted down the roof (toward the equator on a flat roof),
 * snapped to the box's own sides; without it, along the box's depth.
 */
export function panelOrientationOf(shape: WorkplaneShape, context?: RemountContext): PanelOrientation {
  if (shape.kind === "wedge") return Math.hypot(shape.width, shape.height) >= shape.depth - 1e-9 ? "portrait" : "landscape";
  const upAlongWidth = context ? downslopeAxis(panelFrame(shape, context), context).axis === "u" : false;
  const longAlongWidth = shape.width > shape.depth;
  return longAlongWidth === upAlongWidth ? "portrait" : "landscape";
}

/** The panel's own frame on the roof: origin under it, u along its X in the base plane. */
function panelFrame(shape: WorkplaneShape, context: RemountContext): FaceFrame {
  const pose = panelPose(shape, context.northAngleDeg);
  const n = pose.baseNormal;
  const standoff = PANEL_LAYOUT_DEFAULTS.standoffM / context.metresPerUnit;
  const origin: Vec3 = [pose.baseCentre[0] - n[0] * standoff, pose.baseCentre[1] - n[1] * standoff, pose.baseCentre[2] - n[2] * standoff];
  // The shape's X projected into the base plane (it lies there already for our own shapes).
  const xn = dot(pose.x, n);
  let u: Vec3 = [pose.x[0] - n[0] * xn, pose.x[1] - n[1] * xn, pose.x[2] - n[2] * xn];
  const length = Math.hypot(u[0], u[1], u[2]);
  u = length > 1e-9 ? [u[0] / length, u[1] / length, u[2] / length] : faceAxes(n).u;
  return { origin, u, v: cross(n, u), normal: n };
}

function downslopeAxis(frame: FaceFrame, context: RemountContext): FacingAxis {
  return snapToAxis(frame, facingTarget(frame.normal, "downslope", context.latitude, context.northAngleDeg));
}

/**
 * The panel rebuilt for another mount, type or orientation, its underside kept where it is
 * on the roof. The frame is the panel's own (its X along the face), so a panel turned by
 * hand stays turned; a new facing picks the panel side nearest that direction. Keeps the
 * shape's id, name and flags; drops mirrors (the rotation is rebuilt).
 */
export function remountPanelShape(
  shape: WorkplaneShape,
  type: { id: string; width: number; height: number; colour: string },
  mount: PanelMount,
  orientation: PanelOrientation,
  context: RemountContext,
): WorkplaneShape {
  const frame = panelFrame(shape, context);
  const { origin, u, normal: n } = frame;
  const options: PanelShapeOptions = { id: shape.id, name: shape.name, colour: type.colour, panelTypeId: type.id, metresPerUnit: context.metresPerUnit };

  let built: WorkplaneShape;
  if (!(mount.tiltDeg > 0)) {
    const flat = panelSpec(type, orientation, context.metresPerUnit);
    // A box's depth runs along frame v; a wedge's "up the panel" runs along its X, so a
    // flattened wedge uses a frame turned a quarter so the module keeps its direction.
    // A box keeps its frame, with portrait's long side along the side nearest down the roof.
    const boxFrame: FaceFrame = shape.kind === "wedge" ? { origin, u: frame.v, v: cross(n, frame.v), normal: n } : frame;
    const swap = shape.kind !== "wedge" && downslopeAxis(frame, context).axis === "u";
    built = panelShape(boxFrame, { cu: 0, cv: 0, w: swap ? flat.h : flat.w, h: swap ? flat.w : flat.h }, options);
  } else {
    const current = panelMountOf(shape);
    // Same facing on a wedge: keep the way it leans (the wedge faces its −X).
    const keep = shape.kind === "wedge" && current.facing === mount.facing;
    const rise = shape.mirrorX ? -1 : 1;
    const t: Vec3 = keep
      ? [-u[0] * rise, -u[1] * rise, -u[2] * rise]
      : axisVector(frame, snapToAxis(frame, facingTarget(n, mount.facing, context.latitude, context.northAngleDeg)));
    const { along, across } = moduleSides(type, orientation, context.metresPerUnit);
    built = wedgePanelShape(origin, n, t, along, across, mount, options);
  }
  const next: WorkplaneShape = { ...shape, ...built };
  delete next.mirrorX;
  delete next.mirrorY;
  delete next.mirrorZ;
  if (!(mount.tiltDeg > 0)) next.solarPanel = { panelTypeId: type.id };
  return next;
}

/** True when the shape already has this type's size and colour for its mount and orientation. */
export function panelMatchesType(shape: WorkplaneShape, type: { id: string; width: number; height: number; colour: string }, metresPerUnit: number): boolean {
  if (shape.solarPanel?.panelTypeId !== type.id || shape.color !== type.colour) return false;
  const mount = panelMountOf(shape);
  const { along, across } = moduleSides(type, panelOrientationOf(shape), metresPerUnit);
  const near = (a: number, b: number) => Math.abs(a - b) <= 1e-5 * Math.max(1, Math.abs(b));
  if (shape.kind === "wedge") return near(Math.hypot(shape.width, shape.height), along) && near(shape.depth, across) && near(Math.atan2(shape.height, shape.width) / DEG, mount.tiltDeg);
  return near(shape.depth, along) && near(shape.width, across);
}
