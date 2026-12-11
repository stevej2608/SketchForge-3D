// Groups a triangle soup (any shape's world-space mesh, imported STL included) into
// planar faces: connected runs of triangles that share a plane (normal + offset).
// Each face reports its tilt, azimuth and area in m², ready for the heat map and yield.
//
// Input is a flat, non-indexed position array in world model units, y up, as given by
// `buildShapeWorldGeometry(shape).getAttribute("position").array`. Pure: no three.js.
//
// Scene convention (matches `sunDirectionScene`): a scene bearing is measured clockwise
// from −Z towards +X when seen from above, and true north sits at bearing `northAngleDeg`.

import { DEG } from "./sunPosition";

export type Vec3 = [number, number, number];

export type PlanarFace = {
  /** 0-based, largest face first. */
  id: number;
  /** Area-weighted unit normal (outward, from triangle winding). */
  normal: Vec3;
  /** Plane offset in model units: points p on the face satisfy normal · p ≈ offset. */
  offset: number;
  /** Indices of the input triangles that make up this face. */
  triangles: number[];
  /** Area-weighted centre, model units. */
  centroid: Vec3;
  /** Axis-aligned bounds, model units. */
  min: Vec3;
  max: Vec3;
  areaUnits2: number;
  areaM2: number;
  /** 0 = flat facing up, 90 = vertical wall, 180 = facing down. */
  tiltDeg: number;
  /** Way the face looks, clockwise from true north (180 = south). 180 for a face within 0.01° of flat. */
  azimuthDeg: number;
};

export type PlanarFaceOptions = {
  /** Real metres per model unit, e.g. 0.1 at 1:100. Default 1. */
  metresPerUnit?: number;
  /** Clockwise angle from the model's −Z axis to true north. Default 0. */
  northAngleDeg?: number;
  /** Largest angle between a triangle's normal and its face's normal. Default 3°. */
  angleToleranceDeg?: number;
  /** Largest distance of a triangle's corners from its face's plane, model units. Default 0.2 % of the mesh size. */
  offsetTolerance?: number;
  /** Faces smaller than this are dropped. Default 0. */
  minAreaM2?: number;
};

export type RoofFaceOptions = {
  /** Steepest tilt that still counts as roof. Default 75°. */
  maxTiltDeg?: number;
  /** Smallest roof face. Default 1 m². */
  minAreaM2?: number;
  /** Faces whose highest point is below this height (model units) are not roof, e.g. the ground. Default: none. */
  minTopY?: number;
};

const FLAT_TILT_DEG = 0.01;

/** Groups triangles into planar faces, largest first. Degenerate triangles are left out. */
export function findPlanarFaces(positions: ArrayLike<number>, options: PlanarFaceOptions = {}): PlanarFace[] {
  const metresPerUnit = options.metresPerUnit ?? 1;
  const northAngleDeg = options.northAngleDeg ?? 0;
  const cosTolerance = Math.cos((options.angleToleranceDeg ?? 3) * DEG);
  const triangleCount = Math.floor(positions.length / 9);
  if (triangleCount === 0) return [];

  // Per-triangle normal, area and plane offset.
  const normals = new Float64Array(triangleCount * 3);
  const areas = new Float64Array(triangleCount);
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let t = 0; t < triangleCount; t += 1) {
    const o = t * 9;
    const ax = positions[o], ay = positions[o + 1], az = positions[o + 2];
    const ux = positions[o + 3] - ax, uy = positions[o + 4] - ay, uz = positions[o + 5] - az;
    const vx = positions[o + 6] - ax, vy = positions[o + 7] - ay, vz = positions[o + 8] - az;
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    const length = Math.hypot(cx, cy, cz);
    areas[t] = length / 2;
    if (length > 0) {
      normals[t * 3] = cx / length;
      normals[t * 3 + 1] = cy / length;
      normals[t * 3 + 2] = cz / length;
    }
    for (let k = 0; k < 9; k += 3) {
      const x = positions[o + k], y = positions[o + k + 1], z = positions[o + k + 2];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
  }
  const size = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ);
  const offsetTolerance = options.offsetTolerance ?? Math.max(size * 0.002, 1e-9);
  const degenerateArea = (size * size) * 1e-14;

  // Vertex adjacency: triangles that share a corner (welded by position) are neighbours.
  // Corners, not edges, so T-junctions in CAD/STL meshes still connect.
  const weld = Math.max(size * 1e-6, 1e-9);
  const vertexIds = new Map<string, number>();
  const cornerVertex = new Int32Array(triangleCount * 3);
  for (let t = 0; t < triangleCount; t += 1) {
    for (let k = 0; k < 3; k += 1) {
      const o = t * 9 + k * 3;
      const key = `${Math.round(positions[o] / weld)},${Math.round(positions[o + 1] / weld)},${Math.round(positions[o + 2] / weld)}`;
      let id = vertexIds.get(key);
      if (id === undefined) {
        id = vertexIds.size;
        vertexIds.set(key, id);
      }
      cornerVertex[t * 3 + k] = id;
    }
  }
  const vertexTriangles: number[][] = Array.from({ length: vertexIds.size }, () => []);
  for (let t = 0; t < triangleCount; t += 1) {
    for (let k = 0; k < 3; k += 1) vertexTriangles[cornerVertex[t * 3 + k]].push(t);
  }

  // Region growing, seeded from the biggest triangles so each face's plane comes from solid ground.
  const order = Array.from({ length: triangleCount }, (_, t) => t)
    .filter((t) => areas[t] > degenerateArea)
    .sort((a, b) => areas[b] - areas[a]);
  const faceOf = new Int32Array(triangleCount).fill(-1);
  const groups: number[][] = [];

  for (const seed of order) {
    if (faceOf[seed] !== -1) continue;
    const faceIndex = groups.length;
    const members = [seed];
    faceOf[seed] = faceIndex;
    // Running area-weighted plane, refined as the face grows.
    let nx = normals[seed * 3] * areas[seed], ny = normals[seed * 3 + 1] * areas[seed], nz = normals[seed * 3 + 2] * areas[seed];
    let px = 0, py = 0, pz = 0, weight = 0;
    const addCentroid = (t: number) => {
      const o = t * 9;
      px += ((positions[o] + positions[o + 3] + positions[o + 6]) / 3) * areas[t];
      py += ((positions[o + 1] + positions[o + 4] + positions[o + 7]) / 3) * areas[t];
      pz += ((positions[o + 2] + positions[o + 5] + positions[o + 8]) / 3) * areas[t];
      weight += areas[t];
    };
    addCentroid(seed);

    for (let cursor = 0; cursor < members.length; cursor += 1) {
      const current = members[cursor];
      const length = Math.hypot(nx, ny, nz);
      const fx = nx / length, fy = ny / length, fz = nz / length;
      const offset = (fx * px + fy * py + fz * pz) / weight;
      for (let k = 0; k < 3; k += 1) {
        for (const candidate of vertexTriangles[cornerVertex[current * 3 + k]]) {
          if (faceOf[candidate] !== -1 || areas[candidate] <= degenerateArea) continue;
          const dot = normals[candidate * 3] * fx + normals[candidate * 3 + 1] * fy + normals[candidate * 3 + 2] * fz;
          if (dot < cosTolerance) continue;
          const o = candidate * 9;
          let onPlane = true;
          for (let c = 0; c < 9 && onPlane; c += 3) {
            const distance = fx * positions[o + c] + fy * positions[o + c + 1] + fz * positions[o + c + 2] - offset;
            if (Math.abs(distance) > offsetTolerance) onPlane = false;
          }
          if (!onPlane) continue;
          faceOf[candidate] = faceIndex;
          members.push(candidate);
          nx += normals[candidate * 3] * areas[candidate];
          ny += normals[candidate * 3 + 1] * areas[candidate];
          nz += normals[candidate * 3 + 2] * areas[candidate];
          addCentroid(candidate);
        }
      }
    }
    groups.push(members);
  }

  const areaScale = metresPerUnit * metresPerUnit;
  const faces = groups
    .map((members) => describeFace(positions, members, normals, areas, areaScale, northAngleDeg))
    .filter((face) => face.areaM2 >= (options.minAreaM2 ?? 0))
    .sort((a, b) => b.areaUnits2 - a.areaUnits2);
  faces.forEach((face, index) => { face.id = index; });
  return faces;
}

/**
 * The faces a solar panel could go on: facing up, not too steep, big enough, largest first.
 * Pass `positions` (the same array given to `findPlanarFaces`) to also drop buried faces,
 * e.g. the top of a box hidden under a roof shape that overlaps it.
 */
export function roofFaces(
  faces: PlanarFace[],
  options: RoofFaceOptions & { positions?: ArrayLike<number> } = {},
): PlanarFace[] {
  const maxTilt = options.maxTiltDeg ?? 75;
  const minArea = options.minAreaM2 ?? 1;
  return faces.filter((face) =>
    face.tiltDeg <= maxTilt &&
    face.areaM2 >= minArea &&
    (options.minTopY === undefined || face.max[1] > options.minTopY) &&
    (!options.positions || !isFaceBuried(options.positions, face)),
  );
}

/** `findPlanarFaces` then `roofFaces`, buried faces dropped. */
export function findRoofFaces(positions: ArrayLike<number>, options: PlanarFaceOptions & RoofFaceOptions = {}): PlanarFace[] {
  const roofs = roofFaces(findPlanarFaces(positions, options), { ...options, positions });
  roofs.forEach((face, index) => { face.id = index; });
  return roofs;
}

/**
 * True when the face lies inside another solid: from every sample point (its biggest
 * triangles' centres), the first surface met looking out along the face normal is
 * seen from behind. Overlapping shapes in one mesh leave such hidden faces behind.
 */
export function isFaceBuried(positions: ArrayLike<number>, face: PlanarFace, maxSamples = 12): boolean {
  const own = new Set(face.triangles);
  const samples = face.triangles
    .map((t) => ({ t, area: triangleArea(positions, t) }))
    .sort((a, b) => b.area - a.area)
    .slice(0, maxSamples);
  const [dx, dy, dz] = face.normal;
  const lift = Math.max(Math.sqrt(face.areaUnits2) * 1e-4, 1e-7);
  const triangleCount = Math.floor(positions.length / 9);

  for (const { t } of samples) {
    const o = t * 9;
    const ox = (positions[o] + positions[o + 3] + positions[o + 6]) / 3 + dx * lift;
    const oy = (positions[o + 1] + positions[o + 4] + positions[o + 7]) / 3 + dy * lift;
    const oz = (positions[o + 2] + positions[o + 5] + positions[o + 8]) / 3 + dz * lift;
    let nearest = Infinity;
    let nearestFacing = 0;
    for (let other = 0; other < triangleCount; other += 1) {
      if (own.has(other)) continue;
      const hit = rayTriangle(positions, other, ox, oy, oz, dx, dy, dz);
      if (hit && hit.distance < nearest) {
        nearest = hit.distance;
        nearestFacing = hit.facing;
      }
    }
    // Open sky, or the first surface faces back at us: this sample is outside.
    if (!(nearestFacing > 0)) return false;
  }
  return samples.length > 0;
}

function triangleArea(positions: ArrayLike<number>, t: number) {
  const o = t * 9;
  const ux = positions[o + 3] - positions[o], uy = positions[o + 4] - positions[o + 1], uz = positions[o + 5] - positions[o + 2];
  const vx = positions[o + 6] - positions[o], vy = positions[o + 7] - positions[o + 1], vz = positions[o + 8] - positions[o + 2];
  return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
}

/** Möller–Trumbore. `facing` > 0 when the ray meets the triangle's back (its normal points along the ray). */
function rayTriangle(
  positions: ArrayLike<number>, t: number,
  ox: number, oy: number, oz: number, dx: number, dy: number, dz: number,
): { distance: number; facing: number } | null {
  const o = t * 9;
  const ax = positions[o], ay = positions[o + 1], az = positions[o + 2];
  const e1x = positions[o + 3] - ax, e1y = positions[o + 4] - ay, e1z = positions[o + 5] - az;
  const e2x = positions[o + 6] - ax, e2y = positions[o + 7] - ay, e2z = positions[o + 8] - az;
  const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-12) return null;
  const inv = 1 / det;
  const sx = ox - ax, sy = oy - ay, sz = oz - az;
  const u = (sx * px + sy * py + sz * pz) * inv;
  if (u < 0 || u > 1) return null;
  const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
  const v = (dx * qx + dy * qy + dz * qz) * inv;
  if (v < 0 || u + v > 1) return null;
  const distance = (e2x * qx + e2y * qy + e2z * qz) * inv;
  if (distance <= 0) return null;
  // Triangle normal = e1 × e2; det = −(e1 × e2)·d, so det < 0 means the normal points along the ray.
  return { distance, facing: -det };
}

/** Tilt and azimuth (clockwise from true north) of a scene-space normal. */
export function normalOrientation(normal: Vec3, northAngleDeg = 0): { tiltDeg: number; azimuthDeg: number } {
  const [x, y, z] = normal;
  const length = Math.hypot(x, y, z) || 1;
  const tiltDeg = Math.acos(Math.max(-1, Math.min(1, y / length))) / DEG;
  if (tiltDeg < FLAT_TILT_DEG || tiltDeg > 180 - FLAT_TILT_DEG) return { tiltDeg, azimuthDeg: 180 };
  const bearing = Math.atan2(x, -z) / DEG;
  return { tiltDeg, azimuthDeg: wrap360(bearing - northAngleDeg) };
}

function describeFace(
  positions: ArrayLike<number>,
  members: number[],
  normals: Float64Array,
  areas: Float64Array,
  areaScale: number,
  northAngleDeg: number,
): PlanarFace {
  let nx = 0, ny = 0, nz = 0, cx = 0, cy = 0, cz = 0, area = 0;
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const t of members) {
    const a = areas[t];
    nx += normals[t * 3] * a;
    ny += normals[t * 3 + 1] * a;
    nz += normals[t * 3 + 2] * a;
    const o = t * 9;
    cx += ((positions[o] + positions[o + 3] + positions[o + 6]) / 3) * a;
    cy += ((positions[o + 1] + positions[o + 4] + positions[o + 7]) / 3) * a;
    cz += ((positions[o + 2] + positions[o + 5] + positions[o + 8]) / 3) * a;
    area += a;
    for (let c = 0; c < 9; c += 3) {
      for (let axis = 0; axis < 3; axis += 1) {
        const value = positions[o + c + axis];
        if (value < min[axis]) min[axis] = value;
        if (value > max[axis]) max[axis] = value;
      }
    }
  }
  const length = Math.hypot(nx, ny, nz) || 1;
  const normal: Vec3 = [nx / length, ny / length, nz / length];
  const centroid: Vec3 = [cx / area, cy / area, cz / area];
  const { tiltDeg, azimuthDeg } = normalOrientation(normal, northAngleDeg);
  return {
    id: 0,
    normal,
    offset: normal[0] * centroid[0] + normal[1] * centroid[1] + normal[2] * centroid[2],
    triangles: members.slice().sort((a, b) => a - b),
    centroid,
    min,
    max,
    areaUnits2: area,
    areaM2: area * areaScale,
    tiltDeg,
    azimuthDeg,
  };
}

function wrap360(degrees: number) {
  const wrapped = ((degrees % 360) + 360) % 360;
  return wrapped >= 360 - 1e-9 ? 0 : wrapped;
}
