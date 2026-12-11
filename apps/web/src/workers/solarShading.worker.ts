/// <reference lib="webworker" />

// Runs the roof shading analysis (`lib/solar/shading.ts`) off the main thread.
// One request at a time; the client terminates the worker to cancel.

import { yearSkySamples, type MonthlyClimate } from "@/lib/solar/climate";
import { analyseRoofShading, type ShadingOptions, type ShadingResult } from "@/lib/solar/shading";

export type SolarShadingRequest = {
  id: number;
  /** Merged world-space triangle soup of every visible shape, model units. */
  positions: Float32Array;
  climate: MonthlyClimate;
  /** Sun sample step, minutes. */
  stepMinutes: number;
  options: ShadingOptions;
};

export type SolarShadingResponse =
  | { type: "progress"; id: number; fraction: number }
  | { type: "result"; id: number; result: ShadingResult }
  | { type: "error"; id: number; message: string };

function post(message: SolarShadingResponse, transfer: Transferable[] = []) {
  self.postMessage(message, { transfer });
}

self.onmessage = (event: MessageEvent<SolarShadingRequest>) => {
  const { id, positions, climate, stepMinutes, options } = event.data;
  try {
    const months = yearSkySamples(climate, { stepMinutes });
    let lastPost = 0;
    const result = analyseRoofShading(positions, months, options, (fraction) => {
      const now = Date.now();
      if (fraction < 1 && now - lastPost < 100) return;
      lastPost = now;
      post({ type: "progress", id, fraction });
    });
    const transfer: Transferable[] = [];
    for (const face of result.faces) {
      transfer.push(face.cellMonthly.buffer, face.positions.buffer, face.grid.inside.buffer, face.grid.points.buffer);
    }
    post({ type: "result", id, result }, transfer);
  } catch (error) {
    post({ type: "error", id, message: error instanceof Error ? error.message : String(error) });
  }
};
