// Shape → THREE.BufferGeometry builders, split out of WorkplaneViewport.tsx so
// geometry can be built without a viewport (e.g. by the solar shading code).
//
// Two ways in:
// - `shapeGeometrySource(shape)` + `prepareShapeGeometry(...)`: what the viewport
//   uses. It keeps its own shared geometry cache, materials and edges.
// - `buildShapeGeometry(shape)` / `buildShapeWorldGeometry(shape)`: a fresh,
//   uncached, non-indexed geometry (position + normal) in shape-local or world space.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { TextGeometry } from "three/examples/jsm/geometries/TextGeometry.js";
import { FontLoader, type Font, type FontData } from "three/examples/jsm/loaders/FontLoader.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import droidMonoFontJson from "three/examples/fonts/droid/droid_sans_mono_regular.typeface.json";
import droidSansBoldFontJson from "three/examples/fonts/droid/droid_sans_bold.typeface.json";
import droidSerifBoldFontJson from "three/examples/fonts/droid/droid_serif_bold.typeface.json";
import gentilisBoldFontJson from "three/examples/fonts/gentilis_bold.typeface.json";
import helvetikerBoldFontJson from "three/examples/fonts/helvetiker_bold.typeface.json";
import optimerBoldFontJson from "three/examples/fonts/optimer_bold.typeface.json";
import { createGearGeometry } from "@/lib/gearGeometry";
import { regularPolygonFootprintScale } from "@/lib/regularPolygonFootprint";
import { sphereTessellation } from "@/lib/sphereTessellation";
import { mirrorSign, preservesEdgeTreatmentSize, resizedImportedMeshPositions, shapeDepth, shapeHasTaper, shapeTaperScaleAt, shapeWidth } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/sketchforge";

type ImportedMesh = NonNullable<WorkplaneShape["importedMesh"]>;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

const fontLoader = new FontLoader();
export const textFonts: Record<string, Font> = {
  Multilanguage: fontLoader.parse(helvetikerBoldFontJson as FontData),
  Sans: fontLoader.parse(droidSansBoldFontJson as FontData),
  Serif: fontLoader.parse(droidSerifBoldFontJson as FontData),
  Script: fontLoader.parse(gentilisBoldFontJson as FontData),
  Monospace: fontLoader.parse(droidMonoFontJson as FontData),
  Rounded: fontLoader.parse(optimerBoldFontJson as FontData),
  Stencil: fontLoader.parse(helvetikerBoldFontJson as FontData),
};

// ---------------------------------------------------------------------------
// Imported-mesh cache
// ---------------------------------------------------------------------------

const importedGeometryCache = new WeakMap<ImportedMesh, { geometry: THREE.BufferGeometry; edges: Map<number, THREE.EdgesGeometry> }>();
const preservedImportedGeometryCache = new WeakMap<WorkplaneShape, THREE.BufferGeometry>();

/** Cached, based geometry for an imported mesh, plus a per-threshold edges cache. Do not mutate. */
export function getImportedMeshCache(mesh: ImportedMesh) {
  const cached = importedGeometryCache.get(mesh);
  if (cached) {
    return cached;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(mesh.positions, 3));
  if (mesh.normals && mesh.normals.length === mesh.positions.length) {
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(mesh.normals, 3));
  } else {
    geometry.computeVertexNormals();
  }
  putGeometryOnBase(geometry);
  geometry.userData.cached = true;
  const next = { geometry, edges: new Map<number, THREE.EdgesGeometry>() };
  importedGeometryCache.set(mesh, next);
  return next;
}

export function getImportedMeshGeometry(mesh: ImportedMesh) {
  return getImportedMeshCache(mesh).geometry;
}

/** Imported mesh resized to the shape's dimensions (for shapes whose edge treatments must keep their size). */
export function getPreservedImportedMeshGeometry(shape: WorkplaneShape) {
  const cached = preservedImportedGeometryCache.get(shape);
  if (cached) return cached;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(resizedImportedMeshPositions(shape), 3));
  geometry.computeVertexNormals();
  putGeometryOnBase(geometry);
  geometry.userData.cached = true;
  preservedImportedGeometryCache.set(shape, geometry);
  return geometry;
}

// ---------------------------------------------------------------------------
// Per-kind geometry
// ---------------------------------------------------------------------------

export type ShapeGeometrySource = {
  /**
   * Builds the raw geometry. When `shared` is true it returns a new geometry that the
   * caller may cache by `shapeGeometrySignature`; when false it returns an already
   * cached geometry (imported meshes) that must not be mutated.
   */
  build: () => THREE.BufferGeometry;
  shared: boolean;
  /** Mesh scale to apply after building (unit primitives, imported meshes). */
  scale?: THREE.Vector3;
};

/** How to build the geometry for one (non-grouped) shape. */
export function shapeGeometrySource(shape: WorkplaneShape): ShapeGeometrySource {
  const width = shapeWidth(shape);
  const depth = shapeDepth(shape);
  const size = Math.min(width, depth);
  const height = shape.height;
  const shared = (build: () => THREE.BufferGeometry, scale?: THREE.Vector3): ShapeGeometrySource => ({ build, shared: true, scale });
  const placeholder = () => shared(() => new THREE.BoxGeometry(size, Math.max(3, height * 0.35), size * 0.72));

  switch (shape.kind) {
    case "box":
      return shape.radius && shape.radius > 0
        ? shared(() => new RoundedBoxGeometry(width, height, depth, Math.max(1, shape.steps ?? 10), shape.radius))
        : shared(() => new THREE.BoxGeometry(1, 1, 1), new THREE.Vector3(width, height, depth));
    case "cylinder":
      return shared(() => new THREE.CylinderGeometry(1, 1, 1, shape.sides ?? 96, shape.segments ?? 1), new THREE.Vector3(width / 2, height, depth / 2));
    case "sphere": {
      const { widthSegments, heightSegments } = sphereTessellation(shape.steps);
      return shared(() => new THREE.SphereGeometry(1, widthSegments, heightSegments), new THREE.Vector3(width / 2, height / 2, depth / 2));
    }
    case "cone":
      return shared(
        () => new THREE.CylinderGeometry(shape.topRadius ?? 0, shape.baseRadius ?? width / 2, height, shape.sides ?? 96),
        new THREE.Vector3(1, 1, depth / Math.max(0.001, width)),
      );
    case "pyramid":
      return shared(() => createPyramidGeometry(width, height, depth, shape.sides ?? 4));
    case "roof":
      return shared(() => createRoofGeometry(width, height, depth));
    case "roundRoof":
      return shared(() => createRoundRoofGeometry(width, height, depth, shape.sides ?? 64));
    case "halfSphere":
      return shared(() => createHalfSphereGeometry(width, height, depth, shape.steps ?? 32));
    case "torus":
      return shared(() => createTorusGeometry(width, height, depth));
    case "ring":
    case "tube":
      return shared(() => createHollowCylinderGeometry(width, height, depth, shape.bevel ?? 4, 144));
    case "gear":
      return shared(() => createGearGeometry({
        width,
        depth,
        height,
        teeth: shape.teeth,
        toothSize: shape.toothSize,
        toothWidth: shape.toothWidth,
        centerHoleSize: shape.centerHoleSize,
        gearType: shape.gearType,
        helixAngle: shape.helixAngle,
        helixQuality: shape.helixQuality,
      }));
    case "wedge":
      return shared(() => createWedgeGeometry(width, height, depth));
    case "polygon":
      return shared(() => new THREE.CylinderGeometry(1, 1, 1, 6), new THREE.Vector3(width / 2, height, depth / 2));
    case "icosahedron":
      return shared(() => new THREE.IcosahedronGeometry(size / 2, 1));
    case "text":
      return shared(() => createTextGeometry(shape));
    case "mesh": {
      const importedMesh = shape.importedMesh;
      if (!importedMesh) return placeholder();
      if (preservesEdgeTreatmentSize(shape)) {
        return { build: () => getPreservedImportedMeshGeometry(shape), shared: false };
      }
      return {
        build: () => getImportedMeshGeometry(importedMesh),
        shared: false,
        scale: new THREE.Vector3(
          width / Math.max(0.001, importedMesh.baseWidth),
          height / Math.max(0.001, importedMesh.baseHeight),
          depth / Math.max(0.001, importedMesh.baseDepth),
        ),
      };
    }
    case "scribble":
      return shared(() => new THREE.TorusKnotGeometry(size * 0.22, size * 0.055, 120, 12));
    case "sketch":
    default:
      return placeholder();
  }
}

/** Puts raw geometry on its base (unless already cached) and applies the shape's taper. */
export function prepareShapeGeometry(geometry: THREE.BufferGeometry, shape: WorkplaneShape) {
  const based = geometry.userData.cached ? geometry : putGeometryOnBase(geometry);
  return taperGeometryForShape(based, shape);
}

// ---------------------------------------------------------------------------
// Viewport-free entry points
// ---------------------------------------------------------------------------

/** The transform the viewport gives a shape's object: shape-local → world (or → parent group). */
export function shapeObjectMatrix(shape: WorkplaneShape) {
  const position = new THREE.Vector3(shape.x, (shape.elevation ?? 0) + shape.height / 2, shape.z);
  const rotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(
    THREE.MathUtils.degToRad(shape.rotationX ?? 0),
    THREE.MathUtils.degToRad(shape.rotation),
    THREE.MathUtils.degToRad(shape.rotationZ ?? 0),
  ));
  const scale = new THREE.Vector3(mirrorSign(shape.mirrorX), mirrorSign(shape.mirrorY), mirrorSign(shape.mirrorZ));
  return new THREE.Matrix4().compose(position, rotation, scale);
}

/**
 * A fresh, uncached geometry for `shape` in shape-local space (centred on the shape,
 * y from -height/2 to +height/2), matching what the viewport draws. Non-indexed,
 * with `position` and `normal` only. Hidden children of groups are skipped.
 * The caller owns (and should dispose) the result.
 */
export function buildShapeGeometry(shape: WorkplaneShape): THREE.BufferGeometry {
  if (shape.groupedShapes?.length && !shape.importedMesh) {
    return buildGroupedShapeGeometry(shape);
  }
  const source = shapeGeometrySource(shape);
  let geometry = source.build();
  if (!source.shared) {
    geometry = geometry.clone();
    geometry.userData = {};
  }
  geometry = taperGeometryForShape(putGeometryOnBase(geometry), shape);
  geometry = normalizedGeometry(geometry);
  if (source.scale) {
    geometry.scale(source.scale.x, source.scale.y, source.scale.z);
  }
  geometry.translate(0, -shape.height / 2, 0);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/** `buildShapeGeometry` moved into world space (model units, y up). */
export function buildShapeWorldGeometry(shape: WorkplaneShape): THREE.BufferGeometry {
  return applyShapeMatrix(buildShapeGeometry(shape), shapeObjectMatrix(shape));
}

function buildGroupedShapeGeometry(shape: WorkplaneShape) {
  const parts = (shape.groupedShapes ?? [])
    .filter((child) => !child.hidden)
    .map((child) => buildShapeWorldGeometry(child));
  const merged = parts.length ? mergeGeometries(parts) ?? new THREE.BufferGeometry() : new THREE.BufferGeometry();
  parts.forEach((part) => part.dispose());
  if (!merged.getAttribute("position")) {
    merged.setAttribute("position", new THREE.Float32BufferAttribute([], 3));
    merged.setAttribute("normal", new THREE.Float32BufferAttribute([], 3));
    return merged;
  }

  merged.computeBoundingBox();
  const contentBox = merged.boundingBox ?? new THREE.Box3();
  taperPositions(merged, shape, contentBox);
  const contentSize = contentBox.getSize(new THREE.Vector3());
  merged.scale(
    shapeWidth(shape) / Math.max(0.001, contentSize.x),
    shape.height / Math.max(0.001, contentSize.y),
    shapeDepth(shape) / Math.max(0.001, contentSize.z),
  );
  merged.translate(0, -shape.height / 2, 0);
  if (shapeHasTaper(shape)) merged.computeVertexNormals();
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

function normalizedGeometry(geometry: THREE.BufferGeometry) {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  if (flat !== geometry) geometry.dispose();
  const next = new THREE.BufferGeometry();
  next.setAttribute("position", flat.getAttribute("position"));
  if (!flat.getAttribute("normal")) flat.computeVertexNormals();
  next.setAttribute("normal", flat.getAttribute("normal"));
  return next;
}

function applyShapeMatrix(geometry: THREE.BufferGeometry, matrix: THREE.Matrix4) {
  geometry.applyMatrix4(matrix);
  if (matrix.determinant() < 0) {
    // Mirroring flips triangle winding; swap two corners so faces stay outward.
    for (const name of ["position", "normal"]) {
      const attribute = geometry.getAttribute(name);
      if (!attribute) continue;
      for (let index = 0; index + 2 < attribute.count; index += 3) {
        const x = attribute.getX(index + 1);
        const y = attribute.getY(index + 1);
        const z = attribute.getZ(index + 1);
        attribute.setXYZ(index + 1, attribute.getX(index + 2), attribute.getY(index + 2), attribute.getZ(index + 2));
        attribute.setXYZ(index + 2, x, y, z);
      }
      attribute.needsUpdate = true;
    }
  }
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

// ---------------------------------------------------------------------------
// Builders
// ---------------------------------------------------------------------------

export function putGeometryOnBase(geometry: THREE.BufferGeometry) {
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  const minY = geometry.boundingBox?.min.y ?? 0;
  geometry.translate(0, -minY, 0);
  return geometry;
}

function taperPositions(geometry: THREE.BufferGeometry, shape: WorkplaneShape, bounds: THREE.Box3) {
  const position = geometry.getAttribute("position");
  if (!position || !shapeHasTaper(shape)) return;
  const height = Math.max(1e-6, bounds.max.y - bounds.min.y);
  const centerX = (bounds.min.x + bounds.max.x) / 2;
  const centerZ = (bounds.min.z + bounds.max.z) / 2;
  for (let index = 0; index < position.count; index += 1) {
    const y = position.getY(index);
    const normalizedHeight = (y - bounds.min.y) / height;
    const widthScale = shapeTaperScaleAt(shape, normalizedHeight, "width");
    const depthScale = shapeTaperScaleAt(shape, normalizedHeight, "depth");
    position.setXYZ(
      index,
      centerX + (position.getX(index) - centerX) * widthScale,
      y,
      centerZ + (position.getZ(index) - centerZ) * depthScale,
    );
  }
  position.needsUpdate = true;
}

/** Applies the shape's taper. Clones cached geometry rather than mutating it. */
export function taperGeometryForShape(geometry: THREE.BufferGeometry, shape: WorkplaneShape) {
  if (!shapeHasTaper(shape)) return geometry;
  const tapered = geometry.userData.cached ? geometry.clone() : geometry;
  if (tapered !== geometry) {
    tapered.userData = {};
  }
  tapered.computeBoundingBox();
  const box = tapered.boundingBox;
  if (!box || !tapered.getAttribute("position")) return tapered;
  taperPositions(tapered, shape, box);
  tapered.computeVertexNormals();
  tapered.computeBoundingBox();
  tapered.computeBoundingSphere();
  return tapered;
}

export function createTextGeometry(shape: WorkplaneShape) {
  const text = (shape.text ?? "TEXT").trim() || " ";
  const bevel = clamp(shape.bevel ?? 0, 0, 8);
  const fontName = shape.font ?? "Multilanguage";
  const next = new TextGeometry(text, {
    font: textFonts[fontName] ?? textFonts.Multilanguage,
    size: 20,
    depth: shape.height,
    curveSegments: fontName === "Stencil" ? 1 : 8,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel * 0.22,
    bevelSize: bevel * 0.16,
    bevelSegments: Math.max(1, shape.segments ?? 0),
  });

  next.computeBoundingBox();
  const box = next.boundingBox;
  if (box) {
    const textWidth = Math.max(1, box.max.x - box.min.x);
    const textDepth = Math.max(1, box.max.y - box.min.y);
    const scale = Math.min(shapeWidth(shape) / textWidth, shapeDepth(shape) / textDepth);
    next.scale(scale, scale, 1);
  }

  next.rotateX(-Math.PI / 2);
  next.computeBoundingBox();
  const rotatedBox = next.boundingBox;
  if (rotatedBox) {
    next.translate(
      -(rotatedBox.min.x + rotatedBox.max.x) / 2,
      -rotatedBox.min.y,
      -(rotatedBox.min.z + rotatedBox.max.z) / 2,
    );
  }
  return next;
}

export function createRoofGeometry(width: number, height: number, depth: number) {
  const w = width / 2;
  const d = depth / 2;
  const vertices = new Float32Array([
    -w, 0, -d, w, 0, -d, 0, height, -d,
    -w, 0, d, w, 0, d, 0, height, d,
  ]);
  const indices = [
    0, 2, 1,
    3, 4, 5,
    0, 1, 4, 0, 4, 3,
    0, 3, 5, 0, 5, 2,
    1, 2, 5, 1, 5, 4,
  ];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(vertices, 3));
  geometry.setIndex(indices);
  return geometry.toNonIndexed();
}

export function createWedgeGeometry(width: number, height: number, depth: number) {
  const w = width / 2;
  const d = depth / 2;
  const vertices = new Float32Array([
    -w, 0, -d, w, 0, -d, w, height, -d,
    -w, 0, d, w, 0, d, w, height, d,
  ]);
  const indices = [
    0, 2, 1,
    3, 4, 5,
    0, 1, 4, 0, 4, 3,
    1, 2, 5, 1, 5, 4,
    0, 3, 5, 0, 5, 2,
  ];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(vertices, 3));
  geometry.setIndex(indices);
  return geometry.toNonIndexed();
}

export function createPyramidGeometry(width: number, height: number, depth: number, sides = 4) {
  const count = Math.max(3, Math.round(sides));
  if (count !== 4) {
    const footprintScale = regularPolygonFootprintScale(width, depth, count);
    const geometry = new THREE.ConeGeometry(1, height, count);
    geometry.scale(footprintScale.x, 1, footprintScale.z);
    geometry.translate(footprintScale.offsetX, height / 2, footprintScale.offsetZ);
    return geometry.toNonIndexed();
  }

  const w = width / 2;
  const d = depth / 2;
  const vertices = new Float32Array([
    -w, 0, -d, w, 0, -d, w, 0, d, -w, 0, d,
    0, height, 0,
  ]);
  const indices = [
    0, 1, 2, 0, 2, 3,
    0, 4, 1,
    1, 4, 2,
    2, 4, 3,
    3, 4, 0,
  ];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(vertices, 3));
  geometry.setIndex(indices);
  return geometry.toNonIndexed();
}

export function createTorusGeometry(width: number, height: number, depth: number) {
  const tubeRadius = Math.max(0.1, height / 2);
  const majorRadius = Math.max(0.2, Math.min(width, depth) / 2 - tubeRadius);
  const geometry = new THREE.TorusGeometry(majorRadius, tubeRadius, 36, 144);
  geometry.rotateX(Math.PI / 2);
  const outerDiameter = (majorRadius + tubeRadius) * 2;
  geometry.scale(width / outerDiameter, 1, depth / outerDiameter);
  return geometry.toNonIndexed();
}

export function createHollowCylinderGeometry(width: number, height: number, depth: number, thickness: number, segments = 96) {
  const outerX = width / 2;
  const outerZ = depth / 2;
  const safeThickness = clamp(thickness, 0.1, Math.max(0.1, Math.min(outerX, outerZ) - 0.1));
  const innerX = Math.max(0.1, outerX - safeThickness);
  const innerZ = Math.max(0.1, outerZ - safeThickness);
  const count = Math.max(12, Math.round(segments));
  const positions: number[] = [];
  const point = (rx: number, rz: number, y: number, index: number): [number, number, number] => {
    const angle = (index / count) * Math.PI * 2;
    return [Math.cos(angle) * rx, y, Math.sin(angle) * rz];
  };
  const addTri = (a: [number, number, number], b: [number, number, number], c: [number, number, number]) => positions.push(...a, ...b, ...c);
  const addQuad = (a: [number, number, number], b: [number, number, number], c: [number, number, number], d: [number, number, number]) => {
    addTri(a, b, c);
    addTri(a, c, d);
  };

  for (let index = 0; index < count; index += 1) {
    const next = index + 1;
    const ob0 = point(outerX, outerZ, 0, index);
    const ob1 = point(outerX, outerZ, 0, next);
    const ot0 = point(outerX, outerZ, height, index);
    const ot1 = point(outerX, outerZ, height, next);
    const ib0 = point(innerX, innerZ, 0, index);
    const ib1 = point(innerX, innerZ, 0, next);
    const it0 = point(innerX, innerZ, height, index);
    const it1 = point(innerX, innerZ, height, next);

    addQuad(ob0, ot0, ot1, ob1);
    addQuad(ib1, it1, it0, ib0);
    addQuad(ot0, it0, it1, ot1);
    addQuad(ob0, ob1, ib1, ib0);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  return geometry;
}

export function createRoundRoofGeometry(width: number, height: number, depth: number, sides = 64) {
  const radius = width / 2;
  const segments = Math.max(4, Math.round(sides));
  const shape = new THREE.Shape();
  shape.moveTo(-radius, 0);
  shape.absarc(0, 0, radius, Math.PI, 0, true);
  shape.lineTo(-radius, 0);
  shape.closePath();

  const geometry = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, steps: 1, curveSegments: segments });
  geometry.translate(0, 0, -depth / 2);
  geometry.scale(1, height / Math.max(0.001, radius), 1);
  return geometry.toNonIndexed();
}

export function createHalfSphereGeometry(width: number, height: number, depth: number, steps = 32) {
  const lon = Math.max(8, Math.round(steps) * 2);
  const lat = Math.max(4, Math.round(steps / 2));
  const rx = width / 2;
  const rz = depth / 2;
  const positions: number[] = [];
  const normals: number[] = [];
  const point = (latIndex: number, lonIndex: number): [number, number, number] => {
    const theta = (latIndex / lat) * (Math.PI / 2);
    const phi = ((lonIndex % lon) / lon) * Math.PI * 2;
    const ring = Math.sin(theta);
    return [Math.cos(phi) * rx * ring, Math.cos(theta) * height, Math.sin(phi) * rz * ring];
  };
  const normal = ([x, y, z]: [number, number, number]): [number, number, number] => {
    const vector = new THREE.Vector3(x / Math.max(0.001, rx * rx), y / Math.max(0.001, height * height), z / Math.max(0.001, rz * rz)).normalize();
    return [vector.x, vector.y, vector.z];
  };
  const addTri = (a: [number, number, number], b: [number, number, number], c: [number, number, number]) => {
    positions.push(...a, ...b, ...c);
    normals.push(...normal(a), ...normal(b), ...normal(c));
  };
  const addCapTri = (a: [number, number, number], b: [number, number, number], c: [number, number, number]) => {
    positions.push(...a, ...b, ...c);
    normals.push(0, -1, 0, 0, -1, 0, 0, -1, 0);
  };

  const top: [number, number, number] = [0, height, 0];
  for (let xStep = 0; xStep < lon; xStep += 1) {
    addTri(top, point(1, xStep + 1), point(1, xStep));
  }

  for (let yStep = 1; yStep < lat; yStep += 1) {
    for (let xStep = 0; xStep < lon; xStep += 1) {
      const next = xStep + 1;
      const a = point(yStep, xStep);
      const b = point(yStep, next);
      const c = point(yStep + 1, next);
      const d = point(yStep + 1, xStep);
      addTri(a, c, d);
      addTri(a, b, c);
    }
  }

  const capY = 0;
  const bottomCenter: [number, number, number] = [0, capY, 0];
  const capPoint = (lonIndex: number): [number, number, number] => {
    const phi = ((lonIndex % lon) / lon) * Math.PI * 2;
    return [Math.cos(phi) * rx, capY, Math.sin(phi) * rz];
  };
  for (let xStep = 0; xStep < lon; xStep += 1) {
    addCapTri(bottomCenter, capPoint(xStep), capPoint(xStep + 1));
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  return geometry;
}
