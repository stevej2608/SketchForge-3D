import { describe, expect, it } from "vitest";
import { orbitViewCubeOffset } from "@/lib/viewCubeOrbit";

const len = (v: { x: number; y: number; z: number }) => Math.hypot(v.x, v.y, v.z);

describe("orbitViewCubeOffset", () => {
  it("keeps the orbit distance", () => {
    const start = { x: 30, y: 40, z: 50 };
    const next = orbitViewCubeOffset(start, 37, -12);
    expect(len(next)).toBeCloseTo(len(start), 9);
  });

  it("dragging right swings the camera from front towards the left side", () => {
    const next = orbitViewCubeOffset({ x: 0, y: 0, z: 100 }, 10, 0, Math.PI / 20);
    expect(next.x).toBeCloseTo(-100, 6);
    expect(next.z).toBeCloseTo(0, 6);
  });

  it("dragging down raises the camera towards the top view", () => {
    const next = orbitViewCubeOffset({ x: 0, y: 0, z: 100 }, 0, 5, Math.PI / 20);
    expect(next.y).toBeGreaterThan(0);
    expect(next.y).toBeCloseTo(100 * Math.cos(Math.PI / 4), 6);
  });

  it("stops just short of the poles instead of flipping over", () => {
    const up = orbitViewCubeOffset({ x: 0, y: 0, z: 100 }, 0, 10000);
    expect(up.y).toBeGreaterThan(99.99);
    expect(up.z).toBeGreaterThan(0);
    const down = orbitViewCubeOffset({ x: 0, y: 0, z: 100 }, 0, -10000);
    expect(down.y).toBeLessThan(-99.99);
  });

  it("can leave a top view by dragging sideways and down", () => {
    const fromTop = orbitViewCubeOffset({ x: 0, y: 100, z: 0 }, 20, -20);
    expect(fromTop.y).toBeLessThan(100);
    expect(len(fromTop)).toBeCloseTo(100, 9);
  });
});
