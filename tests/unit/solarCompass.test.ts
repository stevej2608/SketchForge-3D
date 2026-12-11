import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { bearingDirectionScene, compassRadius, compassRotationY, northDirectionScene, sceneBearing } from "@/lib/solar/compass";
import { sunDirectionScene } from "@/lib/solar/sunView";

const close = (actual: readonly number[], expected: readonly number[]) => {
  actual.forEach((value, index) => expect(value).toBeCloseTo(expected[index], 9));
};

describe("solar compass rose", () => {
  it("puts north on −Z and east on +X at a north angle of 0", () => {
    close(northDirectionScene(0), [0, 0, -1]);
    close(bearingDirectionScene(90, 0), [1, 0, 0]);
    close(bearingDirectionScene(180, 0), [0, 0, 1]);
  });

  it("turns north clockwise seen from above", () => {
    // 90°: north moves from −Z (top of the top view) to +X (right).
    close(northDirectionScene(90), [1, 0, 0]);
    close(northDirectionScene(270), [-1, 0, 0]);
  });

  it("agrees with the sun's direction on the horizon", () => {
    for (const northAngleDeg of [0, 37, 213, 359]) {
      for (const azimuthDeg of [0, 90, 135, 270]) {
        close(bearingDirectionScene(azimuthDeg, northAngleDeg), sunDirectionScene({ altitudeDeg: 0, azimuthDeg }, northAngleDeg));
      }
    }
  });

  it("rotates a rose drawn with north on −Z to true north", () => {
    for (const northAngleDeg of [0, 45, 213, 300]) {
      const north = new THREE.Vector3(0, 0, -1).applyAxisAngle(new THREE.Vector3(0, 1, 0), compassRotationY(northAngleDeg));
      close(north.toArray(), northDirectionScene(northAngleDeg));
      const east = new THREE.Vector3(1, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), compassRotationY(northAngleDeg));
      close(east.toArray(), bearingDirectionScene(90, northAngleDeg));
    }
  });

  it("reads the bearing of a scene direction back", () => {
    for (const northAngleDeg of [0, 90, 213]) {
      for (const bearing of [0, 45, 180, 300]) {
        const [x, , z] = bearingDirectionScene(bearing, northAngleDeg);
        expect(sceneBearing(x, z, northAngleDeg)).toBeCloseTo(bearing, 9);
      }
    }
  });

  it("sizes the rose from the workplane's shorter side", () => {
    expect(compassRadius(200, 100)).toBeCloseTo(40);
    expect(compassRadius(0, 100)).toBe(0);
    expect(compassRadius(Number.NaN, 100)).toBe(0);
  });
});
