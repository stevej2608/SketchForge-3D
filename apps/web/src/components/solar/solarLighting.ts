import * as THREE from "three";
import type { SolarSunLight } from "./SolarMode";

// Turns the viewport's key light into "the sun" while solar mode is on, and puts
// it back afterwards. Called from a `// SOLAR:` hook in WorkplaneViewport.tsx.

const SUN_DISTANCE = 450;
const SHADOW_HALF_SIZE = 260;

type SavedLighting = {
  keyPosition: THREE.Vector3;
  keyIntensity: number;
  hemiIntensity: number;
  shadowCamera: { left: number; right: number; top: number; bottom: number; far: number };
  shadowBias: number;
  shadowNormalBias: number;
  shadowsEnabled: boolean;
};

const SAVED = "solarSavedLighting";
const RECEIVE = "solarReceiveShadow";

/** Shape meshes don't receive shadows normally; in solar mode roofs must. */
export function setSolarReceiveShadow(object: THREE.Object3D, receive: boolean) {
  object.traverse((child) => {
    if ((child as THREE.Mesh).isMesh && child.userData.shapeSurface) {
      (child as THREE.Mesh).receiveShadow = receive;
    }
  });
}

/** For newly created shape objects while solar mode is on. */
export function applySolarShadowToNewShape(shapeLayer: THREE.Object3D, object: THREE.Object3D) {
  if (shapeLayer.userData[RECEIVE]) setSolarReceiveShadow(object, true);
}

/**
 * The workplane base is the ground: in solar mode it catches shadows even when
 * the workspace "show shadows" setting is off, and goes back to that setting after.
 */
function setGroundReceiveShadow(workplaneLayer: THREE.Object3D, receive: boolean) {
  workplaneLayer.traverse((child) => {
    if ((child as THREE.Mesh).isMesh && child.name.startsWith("WorkplaneBase")) {
      (child as THREE.Mesh).receiveShadow = receive;
    }
  });
}

/**
 * Call after the viewport rebuilds the workplane (which resets shadows to the
 * workspace setting). Keeps the sun's shadows on while solar mode is on.
 */
export function applySolarToWorkplane(
  renderer: THREE.WebGLRenderer,
  key: THREE.DirectionalLight,
  workplaneLayer: THREE.Object3D,
) {
  const saved = key.userData[SAVED] as SavedLighting | undefined;
  if (!saved) return;
  // The rebuild just applied the current workspace setting: restore to that on exit.
  saved.shadowsEnabled = renderer.shadowMap.enabled;
  renderer.shadowMap.enabled = true;
  setGroundReceiveShadow(workplaneLayer, true);
}

export function applySolarSun(
  renderer: THREE.WebGLRenderer,
  key: THREE.DirectionalLight,
  hemi: THREE.HemisphereLight,
  shapeLayer: THREE.Object3D,
  workplaneLayer: THREE.Object3D,
  sun: SolarSunLight | null,
) {
  const saved = key.userData[SAVED] as SavedLighting | undefined;
  const camera = key.shadow.camera;

  if (!sun) {
    if (!saved) return;
    key.position.copy(saved.keyPosition);
    key.intensity = saved.keyIntensity;
    hemi.intensity = saved.hemiIntensity;
    Object.assign(camera, saved.shadowCamera);
    camera.updateProjectionMatrix();
    key.shadow.bias = saved.shadowBias;
    key.shadow.normalBias = saved.shadowNormalBias;
    renderer.shadowMap.enabled = saved.shadowsEnabled;
    setGroundReceiveShadow(workplaneLayer, saved.shadowsEnabled);
    delete key.userData[SAVED];
    shapeLayer.userData[RECEIVE] = false;
    setSolarReceiveShadow(shapeLayer, false);
    return;
  }

  if (!saved) {
    key.userData[SAVED] = {
      keyPosition: key.position.clone(),
      keyIntensity: key.intensity,
      hemiIntensity: hemi.intensity,
      shadowCamera: { left: camera.left, right: camera.right, top: camera.top, bottom: camera.bottom, far: camera.far },
      shadowBias: key.shadow.bias,
      shadowNormalBias: key.shadow.normalBias,
      shadowsEnabled: renderer.shadowMap.enabled,
    } satisfies SavedLighting;
    // Low winter sun on a wide shadow box needs more bias than the default view.
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.35;
    Object.assign(camera, { left: -SHADOW_HALF_SIZE, right: SHADOW_HALF_SIZE, top: SHADOW_HALF_SIZE, bottom: -SHADOW_HALF_SIZE, far: SUN_DISTANCE * 2.2 });
    camera.updateProjectionMatrix();
    renderer.shadowMap.enabled = true;
    setGroundReceiveShadow(workplaneLayer, true);
    shapeLayer.userData[RECEIVE] = true;
    setSolarReceiveShadow(shapeLayer, true);
  }

  const [x, y, z] = sun.direction;
  key.position.set(x * SUN_DISTANCE, y * SUN_DISTANCE, z * SUN_DISTANCE);
  // Fade the sun near the horizon; at night only a dim sky light remains.
  const strength = sun.altitudeDeg <= 0 ? 0 : Math.min(1, Math.sin((sun.altitudeDeg * Math.PI) / 180) * 2.5 + 0.15);
  key.intensity = 3.4 * strength;
  hemi.intensity = 0.7 + 1.1 * strength;
  // Material switch on the shadow map needs a recompile.
  renderer.shadowMap.needsUpdate = true;
}
