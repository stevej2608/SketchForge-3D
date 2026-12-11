import * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  buildShapeGeometry,
  buildShapeWorldGeometry,
  getImportedMeshGeometry,
  shapeGeometrySource,
  shapeObjectMatrix,
} from "@/lib/shapeGeometry";
import type { ShapeKind, WorkplaneShape } from "@/types/sketchforge";

function shape(overrides: Partial<WorkplaneShape> = {}): WorkplaneShape {
  return {
    id: "shape-1",
    name: "Shape",
    kind: "box",
    color: "#d41721",
    x: 0,
    z: 0,
    elevation: 0,
    size: 20,
    width: 30,
    depth: 20,
    height: 10,
    rotation: 0,
    locked: false,
    hidden: false,
    ...overrides,
  };
}

function bounds(geometry: THREE.BufferGeometry) {
  geometry.computeBoundingBox();
  return geometry.boundingBox as THREE.Box3;
}

function expectBox(box: THREE.Box3, min: [number, number, number], max: [number, number, number], digits = 3) {
  expect(box.min.x).toBeCloseTo(min[0], digits);
  expect(box.min.y).toBeCloseTo(min[1], digits);
  expect(box.min.z).toBeCloseTo(min[2], digits);
  expect(box.max.x).toBeCloseTo(max[0], digits);
  expect(box.max.y).toBeCloseTo(max[1], digits);
  expect(box.max.z).toBeCloseTo(max[2], digits);
}

/** Fraction of triangles whose stored normal agrees with their winding. */
function windingAgreement(geometry: THREE.BufferGeometry) {
  const position = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const n = new THREE.Vector3();
  let agree = 0;
  let total = 0;
  for (let index = 0; index + 2 < position.count; index += 3) {
    a.fromBufferAttribute(position, index);
    b.fromBufferAttribute(position, index + 1);
    c.fromBufferAttribute(position, index + 2);
    const face = b.sub(a).cross(c.sub(a));
    if (face.lengthSq() < 1e-12) continue;
    n.fromBufferAttribute(normal, index).add(new THREE.Vector3().fromBufferAttribute(normal, index + 1)).add(new THREE.Vector3().fromBufferAttribute(normal, index + 2));
    total += 1;
    if (face.dot(n) > 0) agree += 1;
  }
  return agree / Math.max(1, total);
}

describe("buildShapeGeometry", () => {
  const kinds: ShapeKind[] = ["box", "cylinder", "sphere", "cone", "pyramid", "roof", "roundRoof", "halfSphere", "torus", "ring", "tube", "gear", "wedge", "polygon", "icosahedron", "text", "mesh", "scribble", "sketch"];

  it.each(kinds)("builds non-indexed position+normal triangles for %s", (kind) => {
    const geometry = buildShapeGeometry(shape({ kind, text: "Hi" }));
    expect(geometry.index).toBeNull();
    const position = geometry.getAttribute("position");
    const normal = geometry.getAttribute("normal");
    expect(position.count).toBeGreaterThan(0);
    expect(position.count % 3).toBe(0);
    expect(normal.count).toBe(position.count);
    expect(Object.keys(geometry.attributes).sort()).toEqual(["normal", "position"]);
  });

  it.each(["box", "cylinder", "sphere", "roof", "wedge", "pyramid", "halfSphere", "ring", "polygon"] as ShapeKind[])(
    "fills the shape's box, centred on the origin, for %s",
    (kind) => {
      const box = bounds(buildShapeGeometry(shape({ kind })));
      // Cylinders/polygons/rings are inscribed, so x/z may be slightly inside; the y range is exact.
      expect(box.min.y).toBeCloseTo(-5, 4);
      expect(box.max.y).toBeCloseTo(5, 4);
      expect(box.max.x).toBeLessThanOrEqual(15 + 1e-4);
      expect(box.max.x).toBeGreaterThan(12);
      expect(box.max.z).toBeLessThanOrEqual(10 + 1e-4);
      expect(box.max.z).toBeGreaterThan(8);
    },
  );

  it("builds a roof whose two slopes face ±x", () => {
    const geometry = buildShapeGeometry(shape({ kind: "roof" }));
    const position = geometry.getAttribute("position");
    const slopes = new Set<string>();
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    for (let index = 0; index < position.count; index += 3) {
      a.fromBufferAttribute(position, index);
      b.fromBufferAttribute(position, index + 1);
      c.fromBufferAttribute(position, index + 2);
      const faceNormal = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
      if (faceNormal.y > 0.1) slopes.add(Math.sign(faceNormal.x) > 0 ? "+x" : "-x");
    }
    expect([...slopes].sort()).toEqual(["+x", "-x"]);
    // Every face points outwards for a convex roof.
    expect(windingAgreement(geometry)).toBe(1);
  });

  it("applies taper", () => {
    const geometry = buildShapeGeometry(shape({ kind: "box", taperTopWidth: 10, taperTopDepth: 20 }));
    const position = geometry.getAttribute("position");
    let topMaxX = 0;
    let bottomMaxX = 0;
    for (let index = 0; index < position.count; index += 1) {
      const x = position.getX(index);
      if (position.getY(index) > 4.99) topMaxX = Math.max(topMaxX, x);
      if (position.getY(index) < -4.99) bottomMaxX = Math.max(bottomMaxX, x);
    }
    expect(topMaxX).toBeCloseTo(5, 4);
    expect(bottomMaxX).toBeCloseTo(15, 4);
  });

  it("scales a grouped shape's children to the group's size", () => {
    const geometry = buildShapeGeometry(shape({
      kind: "box",
      width: 40,
      depth: 10,
      height: 10,
      groupedShapes: [
        shape({ id: "a", x: -5, width: 10, depth: 10, height: 10 }),
        shape({ id: "b", x: 5, width: 10, depth: 10, height: 10 }),
        shape({ id: "hidden", x: 100, hidden: true }),
      ],
    }));
    expectBox(bounds(geometry), [-20, -5, -5], [20, 5, 5]);
  });

  it("does not mutate the cached imported-mesh geometry", () => {
    const importedMesh = {
      // One triangle, 2 × 4 × 6 units, sitting above y=0.
      positions: [0, 1, 0, 2, 1, 0, 0, 5, 6],
      baseWidth: 2,
      baseHeight: 4,
      baseDepth: 6,
      triangleCount: 1,
      sourceFormat: "stl" as const,
    };
    const meshShape = shape({ kind: "mesh", width: 4, height: 8, depth: 12, importedMesh });
    const before = Array.from(getImportedMeshGeometry(importedMesh).getAttribute("position").array);
    const box = bounds(buildShapeGeometry(meshShape));
    expect(box.min.y).toBeCloseTo(-4, 5);
    expect(box.max.y).toBeCloseTo(4, 5);
    expect(box.max.x - box.min.x).toBeCloseTo(4, 5);
    expect(box.max.z - box.min.z).toBeCloseTo(12, 5);
    expect(Array.from(getImportedMeshGeometry(importedMesh).getAttribute("position").array)).toEqual(before);
  });
});

describe("buildShapeWorldGeometry", () => {
  it("applies position, elevation and rotation", () => {
    const geometry = buildShapeWorldGeometry(shape({ kind: "box", x: 100, z: -50, elevation: 20, rotation: 90 }));
    // 90° about y swaps width (x) and depth (z).
    expectBox(bounds(geometry), [90, 20, -65], [110, 30, -35]);
  });

  it("keeps faces pointing outwards when mirrored", () => {
    const plain = buildShapeWorldGeometry(shape({ kind: "wedge" }));
    const mirrored = buildShapeWorldGeometry(shape({ kind: "wedge", mirrorX: true }));
    expect(windingAgreement(plain)).toBe(1);
    expect(windingAgreement(mirrored)).toBe(1);
    expect(bounds(mirrored).max.x).toBeCloseTo(-bounds(plain).min.x, 5);
  });
});

describe("shapeGeometrySource", () => {
  it("uses a unit box with a scale for plain boxes and a sized box for rounded ones", () => {
    const plain = shapeGeometrySource(shape({ kind: "box" }));
    expect(plain.shared).toBe(true);
    expect(plain.scale?.toArray()).toEqual([30, 10, 20]);
    const rounded = shapeGeometrySource(shape({ kind: "box", radius: 2 }));
    expect(rounded.scale).toBeUndefined();
  });

  it("marks imported meshes as already cached", () => {
    const importedMesh = { positions: [0, 0, 0, 1, 0, 0, 0, 1, 1], baseWidth: 1, baseHeight: 1, baseDepth: 1, triangleCount: 1, sourceFormat: "stl" as const };
    expect(shapeGeometrySource(shape({ kind: "mesh", importedMesh })).shared).toBe(false);
  });
});

describe("shapeObjectMatrix", () => {
  it("puts the shape centre at half its height above its elevation", () => {
    const origin = new THREE.Vector3().applyMatrix4(shapeObjectMatrix(shape({ x: 3, z: 4, elevation: 7, height: 10 })));
    expect(origin.toArray()).toEqual([3, 12, 4]);
  });
});
