// A small bounding-volume hierarchy over a triangle soup, for "is anything in the way?"
// shadow rays. Pure TypeScript (no three.js) so it runs in a worker and in unit tests.
//
// Input is the same flat, non-indexed position array as `findPlanarFaces`.

const LEAF_SIZE = 4;

export type RayScene = {
  triangleCount: number;
  /** Diagonal of the whole scene's bounds, model units. */
  size: number;
  /** True when the ray from (o) along unit (d) hits any triangle closer than `maxDistance` (two-sided). */
  occluded(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDistance?: number): boolean;
};

export function buildRayScene(positions: ArrayLike<number>): RayScene {
  const triangleCount = Math.floor(positions.length / 9);
  // Triangle data in a compact layout: a, e1 = b − a, e2 = c − a.
  const tri = new Float64Array(triangleCount * 9);
  const centroids = new Float64Array(triangleCount * 3);
  const triMin = new Float64Array(triangleCount * 3);
  const triMax = new Float64Array(triangleCount * 3);
  let sceneMin = [Infinity, Infinity, Infinity];
  let sceneMax = [-Infinity, -Infinity, -Infinity];
  for (let t = 0; t < triangleCount; t += 1) {
    const o = t * 9;
    for (let axis = 0; axis < 3; axis += 1) {
      const a = positions[o + axis], b = positions[o + 3 + axis], c = positions[o + 6 + axis];
      tri[o + axis] = a;
      tri[o + 3 + axis] = b - a;
      tri[o + 6 + axis] = c - a;
      centroids[t * 3 + axis] = (a + b + c) / 3;
      triMin[t * 3 + axis] = Math.min(a, b, c);
      triMax[t * 3 + axis] = Math.max(a, b, c);
      if (triMin[t * 3 + axis] < sceneMin[axis]) sceneMin[axis] = triMin[t * 3 + axis];
      if (triMax[t * 3 + axis] > sceneMax[axis]) sceneMax[axis] = triMax[t * 3 + axis];
    }
  }
  if (triangleCount === 0) sceneMin = sceneMax = [0, 0, 0];
  const size = Math.hypot(sceneMax[0] - sceneMin[0], sceneMax[1] - sceneMin[1], sceneMax[2] - sceneMin[2]);

  // Build: median split on the longest centroid axis. Nodes are pushed in depth-first order.
  const order = new Int32Array(triangleCount);
  for (let t = 0; t < triangleCount; t += 1) order[t] = t;
  const bounds: number[] = []; // 6 per node
  const childOrStart: number[] = []; // inner: right child index; leaf: first index into `order`
  const counts: number[] = []; // leaf: triangle count; inner: 0

  const build = (start: number, end: number): number => {
    const node = counts.length;
    counts.push(0);
    childOrStart.push(0);
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    const cLo = [Infinity, Infinity, Infinity];
    const cHi = [-Infinity, -Infinity, -Infinity];
    for (let i = start; i < end; i += 1) {
      const t = order[i];
      for (let axis = 0; axis < 3; axis += 1) {
        lo[axis] = Math.min(lo[axis], triMin[t * 3 + axis]);
        hi[axis] = Math.max(hi[axis], triMax[t * 3 + axis]);
        cLo[axis] = Math.min(cLo[axis], centroids[t * 3 + axis]);
        cHi[axis] = Math.max(cHi[axis], centroids[t * 3 + axis]);
      }
    }
    bounds.push(lo[0], lo[1], lo[2], hi[0], hi[1], hi[2]);
    const spans = [cHi[0] - cLo[0], cHi[1] - cLo[1], cHi[2] - cLo[2]];
    const axis = spans[0] >= spans[1] && spans[0] >= spans[2] ? 0 : spans[1] >= spans[2] ? 1 : 2;
    if (end - start <= LEAF_SIZE || spans[axis] <= 0) {
      childOrStart[node] = start;
      counts[node] = end - start;
      return node;
    }
    const slice = Array.from(order.subarray(start, end)).sort((a, b) => centroids[a * 3 + axis] - centroids[b * 3 + axis]);
    order.set(slice, start);
    const mid = (start + end) >> 1;
    build(start, mid); // left child is always node + 1
    childOrStart[node] = build(mid, end);
    return node;
  };
  if (triangleCount > 0) build(0, triangleCount);

  const nodeBounds = Float64Array.from(bounds);
  const nodeChild = Int32Array.from(childOrStart);
  const nodeCount = Int32Array.from(counts);
  const stack = new Int32Array(128);
  const epsilon = Math.max(size * 1e-7, 1e-9);

  function occluded(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDistance = Infinity): boolean {
    if (triangleCount === 0) return false;
    const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz;
    let top = 0;
    stack[top++] = 0;
    while (top > 0) {
      const node = stack[--top];
      const b = node * 6;
      // Slab test.
      let t0 = (nodeBounds[b] - ox) * ix, t1 = (nodeBounds[b + 3] - ox) * ix;
      let tmin = Math.min(t0, t1), tmax = Math.max(t0, t1);
      t0 = (nodeBounds[b + 1] - oy) * iy; t1 = (nodeBounds[b + 4] - oy) * iy;
      tmin = Math.max(tmin, Math.min(t0, t1)); tmax = Math.min(tmax, Math.max(t0, t1));
      t0 = (nodeBounds[b + 2] - oz) * iz; t1 = (nodeBounds[b + 5] - oz) * iz;
      tmin = Math.max(tmin, Math.min(t0, t1)); tmax = Math.min(tmax, Math.max(t0, t1));
      // NaN (0 × ∞ on a slab edge) falls through as "maybe hit", which is safe.
      if (tmax < Math.max(tmin, 0) || tmin > maxDistance) continue;

      const count = nodeCount[node];
      if (count === 0) {
        stack[top++] = nodeChild[node];
        stack[top++] = node + 1;
        continue;
      }
      const start = nodeChild[node];
      for (let i = start; i < start + count; i += 1) {
        const o = order[i] * 9;
        const e1x = tri[o + 3], e1y = tri[o + 4], e1z = tri[o + 5];
        const e2x = tri[o + 6], e2y = tri[o + 7], e2z = tri[o + 8];
        const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (det > -1e-14 && det < 1e-14) continue;
        const inv = 1 / det;
        const sx = ox - tri[o], sy = oy - tri[o + 1], sz = oz - tri[o + 2];
        const u = (sx * px + sy * py + sz * pz) * inv;
        if (u < 0 || u > 1) continue;
        const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
        const v = (dx * qx + dy * qy + dz * qz) * inv;
        if (v < 0 || u + v > 1) continue;
        const distance = (e2x * qx + e2y * qy + e2z * qz) * inv;
        if (distance > epsilon && distance < maxDistance) return true;
      }
    }
    return false;
  }

  return { triangleCount, size, occluded };
}
