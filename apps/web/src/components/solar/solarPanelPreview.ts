import * as THREE from "three";

// Ghost panels while placing: translucent quads over the roof (blue = will be placed,
// red = doesn't fit or will be removed), plus the outline of a dragged area. Called
// from a `// SOLAR:` hook in WorkplaneViewport.tsx.

export type SolarPanelPreview = {
  /** 4 corners × xyz per panel, model units (from `rectQuads`). */
  quads: Float32Array;
  tone: "ok" | "bad" | "remove";
  /** The dragged area, one quad. */
  region?: Float32Array;
};

const GROUP_NAME = "SolarPanelPreview";
const TONES = { ok: 0x4fa3ff, bad: 0xff5a4f, remove: 0xff5a4f } as const;

export function applySolarPanelPreview(scene: THREE.Scene, preview: SolarPanelPreview | null) {
  const old = scene.getObjectByName(GROUP_NAME);
  if (old) {
    scene.remove(old);
    old.traverse((child) => {
      const mesh = child as THREE.Mesh;
      mesh.geometry?.dispose();
      (mesh.material as THREE.Material | undefined)?.dispose();
    });
  }
  if (!preview || (preview.quads.length === 0 && !preview.region)) return;

  const group = new THREE.Group();
  group.name = GROUP_NAME;
  group.renderOrder = 12;
  const colour = TONES[preview.tone];
  if (preview.quads.length) {
    const fill = new THREE.Mesh(quadGeometry(preview.quads), new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthTest: false, depthWrite: false, toneMapped: false }));
    fill.renderOrder = 12;
    group.add(fill);
    const edges = new THREE.LineSegments(quadEdges(preview.quads), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthTest: false, toneMapped: false }));
    edges.renderOrder = 13;
    group.add(edges);
  }
  if (preview.region) {
    const outline = new THREE.LineSegments(quadEdges(preview.region), new THREE.LineBasicMaterial({ color: 0xffd34f, depthTest: false, toneMapped: false }));
    outline.renderOrder = 13;
    group.add(outline);
  }
  group.traverse((child) => {
    child.frustumCulled = false;
  });
  scene.add(group);
}

function quadGeometry(quads: Float32Array) {
  const count = quads.length / 12;
  const positions = new Float32Array(count * 18);
  for (let i = 0; i < count; i += 1) {
    const q = i * 12;
    const corner = (k: number) => [quads[q + k * 3], quads[q + k * 3 + 1], quads[q + k * 3 + 2]];
    positions.set([...corner(0), ...corner(1), ...corner(2), ...corner(0), ...corner(2), ...corner(3)], i * 18);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  return geometry;
}

function quadEdges(quads: Float32Array) {
  const count = quads.length / 12;
  const positions = new Float32Array(count * 24);
  for (let i = 0; i < count; i += 1) {
    for (let k = 0; k < 4; k += 1) {
      const from = i * 12 + k * 3;
      const to = i * 12 + ((k + 1) % 4) * 3;
      positions.set([quads[from], quads[from + 1], quads[from + 2], quads[to], quads[to + 1], quads[to + 2]], i * 24 + k * 6);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  return geometry;
}
