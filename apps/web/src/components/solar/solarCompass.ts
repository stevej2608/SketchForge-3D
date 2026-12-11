import * as THREE from "three";
import { compassRotationY } from "@/lib/solar/compass";

// Compass rose drawn flat on the workplane grid in solar mode, turned to the
// site's north angle, so north can be lined up with the model by eye. Called
// from a `// SOLAR:` hook in WorkplaneViewport.tsx.

export type SolarCompass = {
  /** Clockwise from the model's back (−Z) to true north, degrees. */
  northAngleDeg: number;
  /** Rose radius, model units. */
  radius: number;
};

const GROUP_NAME = "SolarCompass";
const CANVAS_SIZE = 1024;
/** Height above the grid, as a share of the radius (keeps it off the base plane). */
const LIFT_FRACTION = 0.002;

const INK = "#1f3442";
const HALO = "rgba(255, 255, 255, 0.85)";
const NORTH = "#d6331c";

export function applySolarCompass(scene: THREE.Scene, compass: SolarCompass | null) {
  const existing = scene.getObjectByName(GROUP_NAME) as THREE.Group | undefined;
  if (existing && compass && existing.userData.radius === compass.radius) {
    // Only the angle changed (slider drag): turn the rose, nothing to rebuild.
    existing.rotation.y = compassRotationY(compass.northAngleDeg);
    return;
  }
  if (existing) {
    scene.remove(existing);
    existing.traverse((child) => {
      const mesh = child as THREE.Mesh;
      mesh.geometry?.dispose();
      const material = mesh.material as THREE.MeshBasicMaterial | undefined;
      material?.map?.dispose();
      material?.dispose();
    });
  }
  if (!compass || !(compass.radius > 0)) return;

  const texture = new THREE.CanvasTexture(drawRose());
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(compass.radius * 2, compass.radius * 2),
    new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      side: THREE.DoubleSide,
      toneMapped: false,
    }),
  );
  // Plane +Y (top of the canvas, where N is drawn) becomes −Z, the model's back.
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = 1;
  mesh.raycast = () => {};

  const group = new THREE.Group();
  group.name = GROUP_NAME;
  group.userData.radius = compass.radius;
  group.position.y = compass.radius * LIFT_FRACTION;
  group.rotation.y = compassRotationY(compass.northAngleDeg);
  group.add(mesh);
  scene.add(group);
}

/** The rose with north at the top of the canvas and east on the right. */
function drawRose(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = CANVAS_SIZE;
  canvas.height = CANVAS_SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  const c = CANVAS_SIZE / 2;
  const ring = c * 0.74; // leaves room outside the ring for the letters
  const stroke = (width: number, colour: string, draw: () => void) => {
    // A light halo under each line so the rose reads on light and dark grids.
    ctx.lineCap = "round";
    ctx.strokeStyle = HALO;
    ctx.lineWidth = width + 6;
    ctx.beginPath();
    draw();
    ctx.stroke();
    ctx.strokeStyle = colour;
    ctx.lineWidth = width;
    ctx.beginPath();
    draw();
    ctx.stroke();
  };
  // Bearing → canvas point; 0 = up, 90 = right.
  const at = (bearingDeg: number, r: number): [number, number] => {
    const a = (bearingDeg * Math.PI) / 180;
    return [c + r * Math.sin(a), c - r * Math.cos(a)];
  };

  stroke(4, INK, () => ctx.arc(c, c, ring, 0, Math.PI * 2));

  for (let bearing = 0; bearing < 360; bearing += 5) {
    const major = bearing % 45 === 0;
    const mid = bearing % 15 === 0;
    const inner = ring - (major ? 44 : mid ? 28 : 14);
    stroke(major ? 5 : mid ? 3.5 : 2, INK, () => {
      ctx.moveTo(...at(bearing, inner));
      ctx.lineTo(...at(bearing, ring));
    });
  }

  // N–S and E–W cross through the middle, so the axis can be lined up with a wall.
  stroke(2.5, INK, () => {
    ctx.moveTo(...at(180, ring - 50));
    ctx.lineTo(...at(0, ring - 50));
    ctx.moveTo(...at(270, ring - 50));
    ctx.lineTo(...at(90, ring - 50));
  });

  // North needle (filled) and south needle (outline).
  const needle = (bearing: number, fill: string | null) => {
    const tip = at(bearing, ring - 54);
    const left = at(bearing - 90, 34);
    const right = at(bearing + 90, 34);
    ctx.beginPath();
    ctx.moveTo(...tip);
    ctx.lineTo(...left);
    ctx.lineTo(...right);
    ctx.closePath();
    ctx.lineJoin = "round";
    ctx.lineWidth = 9;
    ctx.strokeStyle = HALO;
    ctx.stroke();
    ctx.lineWidth = 3;
    ctx.strokeStyle = fill ?? INK;
    ctx.stroke();
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
  };
  needle(180, null);
  needle(0, NORTH);

  const label = (text: string, bearing: number, size: number, colour: string) => {
    const [x, y] = at(bearing, ring + size * 0.85);
    ctx.font = `700 ${size}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.lineWidth = 10;
    ctx.strokeStyle = HALO;
    ctx.strokeText(text, x, y);
    ctx.fillStyle = colour;
    ctx.fillText(text, x, y);
  };
  label("N", 0, 96, NORTH);
  label("E", 90, 78, INK);
  label("S", 180, 78, INK);
  label("W", 270, 78, INK);
  for (const [text, bearing] of [["NE", 45], ["SE", 135], ["SW", 225], ["NW", 315]] as const) label(text, bearing, 44, INK);

  return canvas;
}
