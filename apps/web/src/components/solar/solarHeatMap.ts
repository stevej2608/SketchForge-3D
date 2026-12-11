import * as THREE from "three";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { faceOutlineSegments } from "@/lib/solar/faceOutline";
import type { FaceGrid } from "@/lib/solar/shading";

// Draws the irradiation heat map over the analysed roof faces. Called from a
// `// SOLAR:` hook in WorkplaneViewport.tsx. Each face is a copy of its own
// triangles, nudged off the roof, textured with one pixel per sample cell.

export type SolarHeatMapFace = {
  id: number;
  /** The face's triangles, model units (from `FaceShading.positions`). */
  positions: Float32Array;
  grid: FaceGrid;
  /** RGBA, cols × rows (from `heatMapPixels`). */
  pixels: Uint8Array;
  selected: boolean;
};

export type SolarHeatMap = {
  faces: SolarHeatMapFace[];
  /** How far to lift the overlay off the roof, model units. */
  lift: number;
};

const GROUP_NAME = "SolarHeatMap";

export function applySolarHeatMap(scene: THREE.Scene, heatMap: SolarHeatMap | null) {
  const old = scene.getObjectByName(GROUP_NAME);
  if (old) {
    scene.remove(old);
    old.traverse((child) => {
      const mesh = child as THREE.Mesh;
      mesh.geometry?.dispose();
      const material = mesh.material as THREE.Material | undefined;
      if (material) {
        (material as THREE.MeshBasicMaterial).map?.dispose();
        material.dispose();
      }
    });
  }
  if (!heatMap || heatMap.faces.length === 0) return;

  const group = new THREE.Group();
  group.name = GROUP_NAME;
  group.renderOrder = 2;
  for (const face of heatMap.faces) {
    group.add(faceMesh(face, heatMap.lift));
    if (face.selected) group.add(faceOutline(face, heatMap.lift));
  }
  scene.add(group);
}

function faceMesh(face: SolarHeatMapFace, lift: number) {
  const { grid } = face;
  const [nx, ny, nz] = grid.normal;
  const [ox, oy, oz] = grid.origin;
  const width = grid.cols * grid.cellSize;
  const height = grid.rows * grid.cellSize;
  const count = face.positions.length / 3;
  const positions = new Float32Array(face.positions.length);
  const uvs = new Float32Array(count * 2);
  for (let i = 0; i < count; i += 1) {
    const x = face.positions[i * 3], y = face.positions[i * 3 + 1], z = face.positions[i * 3 + 2];
    positions[i * 3] = x + nx * lift;
    positions[i * 3 + 1] = y + ny * lift;
    positions[i * 3 + 2] = z + nz * lift;
    const dx = x - ox, dy = y - oy, dz = z - oz;
    uvs[i * 2] = (dx * grid.u[0] + dy * grid.u[1] + dz * grid.u[2] - grid.u0) / width;
    uvs[i * 2 + 1] = (dx * grid.v[0] + dy * grid.v[1] + dz * grid.v[2] - grid.v0) / height;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));

  const texture = new THREE.DataTexture(face.pixels, grid.cols, grid.rows, THREE.RGBAFormat);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;

  const material = new THREE.MeshBasicMaterial({
    map: texture,
    side: THREE.FrontSide,
    // No slope factor: it grows with distance and, zoomed out, pulled the overlay in front
    // of the panels sitting 80 mm above it. The lift plus the viewport's distance-scaled
    // near plane keep it clear of the roof.
    polygonOffset: true,
    polygonOffsetFactor: 0,
    polygonOffsetUnits: -2,
    // The roof under it already wrote depth. Not writing it here keeps the offset
    // (large at grazing angles) from hiding the selected face's outline.
    depthWrite: false,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = `SolarHeatMapFace-${face.id}`;
  mesh.userData.solarFaceId = face.id;
  mesh.renderOrder = 2;
  return mesh;
}

function faceOutline(face: SolarHeatMapFace, lift: number) {
  const lineGeometry = new LineSegmentsGeometry();
  lineGeometry.setPositions(faceOutlineSegments(face.positions, face.grid.normal, lift * 2, lift * 2));
  // Two passes of the same 3 px line: solid where the face can be seen, faint where
  // other geometry hides it, so the selection never draws over a wall in front.
  // Both are transparent so they draw after the (transparent) model, not under it.
  const visible = new LineMaterial({ color: 0xffffff, linewidth: 3, worldUnits: false, depthTest: true, depthWrite: false, transparent: true });
  const hidden = new LineMaterial({ color: 0xffffff, linewidth: 2, worldUnits: false, depthTest: true, depthFunc: THREE.GreaterDepth, depthWrite: false, transparent: true, opacity: 0.2 });
  const group = new THREE.Group();
  group.name = `SolarHeatMapOutline-${face.id}`;
  const size = new THREE.Vector2();
  for (const [material, order] of [[hidden, 10], [visible, 11]] as const) {
    material.toneMapped = false;
    const lines = new LineSegments2(lineGeometry, material);
    lines.onBeforeRender = (renderer) => {
      renderer.getSize(size);
      material.resolution.copy(size);
    };
    lines.frustumCulled = false;
    lines.renderOrder = order;
    group.add(lines);
  }
  return group;
}
