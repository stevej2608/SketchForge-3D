/// <reference lib="webworker" />

// Traces the sun and sky from a few points and sweeps every panel angle there
// (`lib/solar/bestAngle.ts`). One request at a time; the client terminates the worker to cancel.

import { measureExposure, sweepAngles, type AngleGrid, type Exposure } from "@/lib/solar/bestAngle";
import { yearSkySamples, type MonthlyClimate } from "@/lib/solar/climate";
import type { Vec3 } from "@/lib/solar/planarFaces";
import { buildRayScene } from "@/lib/solar/rayScene";

export type SolarBestAngleRequest = {
  id: number;
  /** Merged world-space triangle soup of the scene (panels left out), model units. */
  positions: Float32Array;
  /** Where to look from, scene space, already lifted off the roof. */
  points: Vec3[];
  climate: MonthlyClimate;
  stepMinutes: number;
  northAngleDeg: number;
};

export type SolarBestAngleResponse =
  | { type: "result"; id: number; exposure: Exposure; grid: AngleGrid }
  | { type: "error"; id: number; message: string };

self.onmessage = (event: MessageEvent<SolarBestAngleRequest>) => {
  const { id, positions, points, climate, stepMinutes, northAngleDeg } = event.data;
  try {
    const months = yearSkySamples(climate, { stepMinutes });
    const exposure = measureExposure(buildRayScene(positions), points, months, northAngleDeg);
    const grid = sweepAngles(exposure, months);
    const message: SolarBestAngleResponse = { type: "result", id, exposure, grid };
    self.postMessage(message, { transfer: [grid.shaded.buffer, grid.unshaded.buffer, exposure.skyDirs.buffer, exposure.skyOpen.buffer] });
  } catch (error) {
    const message: SolarBestAngleResponse = { type: "error", id, message: error instanceof Error ? error.message : String(error) };
    self.postMessage(message);
  }
};
