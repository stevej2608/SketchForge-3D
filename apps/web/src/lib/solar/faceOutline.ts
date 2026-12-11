// The boundary of a planar roof face, as line segments for its selection outline.
//
// `positions` are the face's triangles (xyz per vertex, 9 numbers a triangle).
// An edge used by exactly one triangle is on the boundary. Each boundary segment is
// lifted along `normal` and moved `inset` towards the inside of the face, so the
// outline sits just off the roof and off any wall that rises from its edge (a line
// lying in a wall's plane would be lost in the depth test).

type Vec3 = [number, number, number];

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Segment endpoints, 6 numbers a segment, ready for `LineSegmentsGeometry.setPositions`. */
export function faceOutlineSegments(positions: ArrayLike<number>, normal: Vec3, lift: number, inset: number): Float32Array {
  const vertex = (i: number): Vec3 => [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]];
  // Weld by rounded position so triangles that share an edge find each other.
  const scale = 1e4;
  const keyOf = (v: Vec3) => `${Math.round(v[0] * scale)},${Math.round(v[1] * scale)},${Math.round(v[2] * scale)}`;

  // Directed edges, each wound counter-clockwise seen from `normal`.
  const edges = new Map<string, { a: Vec3; b: Vec3; count: number }>();
  const triangles = Math.floor(positions.length / 9);
  for (let t = 0; t < triangles; t += 1) {
    let [p, q, r] = [vertex(t * 3), vertex(t * 3 + 1), vertex(t * 3 + 2)];
    const facing = dot(cross(sub(q, p), sub(r, p)), normal);
    if (facing === 0) continue;
    if (facing < 0) [q, r] = [r, q];
    for (const [a, b] of [[p, q], [q, r], [r, p]] as const) {
      const ka = keyOf(a);
      const kb = keyOf(b);
      if (ka === kb) continue;
      const key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      const edge = edges.get(key);
      if (edge) edge.count += 1;
      else edges.set(key, { a, b, count: 1 });
    }
  }

  const out: number[] = [];
  for (const { a, b, count } of edges.values()) {
    if (count !== 1) continue;
    // Counter-clockwise winding puts the inside on the left: normal × edge.
    const inward = cross(normal, sub(b, a));
    const length = Math.hypot(...inward) || 1;
    const shift: Vec3 = [0, 1, 2].map((i) => normal[i] * lift + (inward[i] / length) * inset) as Vec3;
    out.push(a[0] + shift[0], a[1] + shift[1], a[2] + shift[2], b[0] + shift[0], b[1] + shift[1], b[2] + shift[2]);
  }
  return new Float32Array(out);
}
