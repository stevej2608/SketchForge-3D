"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AngleGrid, Exposure } from "@/lib/solar/bestAngle";
import type { Plane } from "@/lib/solar/pvYield";
import type { MonthlyClimate } from "@/lib/solar/climate";
import type { Vec3 } from "@/lib/solar/planarFaces";
import type { SolarBestAngleRequest, SolarBestAngleResponse } from "@/workers/solarBestAngle.worker";

/** What to find the best angle for: the selected panels, or a roof face. */
export type BestAngleTarget = {
  /** Changes when the target, the model or the site changes, so an old result shows as out of date. */
  key: string;
  kind: "panels" | "face";
  label: string;
  /** Analysed face the target sits on (for the mounts you can make there), or −1. */
  faceIndex: number;
  /** The target's present plane (the panels' if they all agree, else the face's), for comparison. */
  current: Plane | null;
  points: Vec3[];
};

export type BestAngleRun = { target: BestAngleTarget; exposure: Exposure; grid: AngleGrid; climate: MonthlyClimate; stepMinutes: number };

export type SolarBestAngleState =
  | { status: "idle" }
  | { status: "running" }
  | { status: "done"; run: BestAngleRun }
  | { status: "error"; message: string };

/** Runs the best-angle worker. A new run, or unmount, cancels the one in flight. */
export function useSolarBestAngle() {
  const [state, setState] = useState<SolarBestAngleState>({ status: "idle" });
  const workerRef = useRef<Worker | null>(null);
  const runIdRef = useRef(0);

  const cancel = useCallback(() => {
    runIdRef.current += 1;
    workerRef.current?.terminate();
    workerRef.current = null;
  }, []);
  useEffect(() => cancel, [cancel]);

  const run = useCallback(
    (input: { target: BestAngleTarget; positions: Float32Array; climate: MonthlyClimate; stepMinutes: number; northAngleDeg: number }) => {
      cancel();
      const id = runIdRef.current;
      const worker = new Worker(new URL("../../workers/solarBestAngle.worker.ts", import.meta.url), { type: "module" });
      workerRef.current = worker;
      setState({ status: "running" });
      worker.onmessage = (event: MessageEvent<SolarBestAngleResponse>) => {
        const message = event.data;
        if (message.id !== runIdRef.current) return;
        worker.terminate();
        if (workerRef.current === worker) workerRef.current = null;
        setState(
          message.type === "result"
            ? { status: "done", run: { target: input.target, exposure: message.exposure, grid: message.grid, climate: input.climate, stepMinutes: input.stepMinutes } }
            : { status: "error", message: message.message },
        );
      };
      worker.onerror = (event) => {
        if (id !== runIdRef.current) return;
        worker.terminate();
        workerRef.current = null;
        setState({ status: "error", message: event.message || "The best-angle worker failed" });
      };
      const request: SolarBestAngleRequest = { id, positions: input.positions, points: input.target.points, climate: input.climate, stepMinutes: input.stepMinutes, northAngleDeg: input.northAngleDeg };
      worker.postMessage(request, [input.positions.buffer]);
    },
    [cancel],
  );

  const reset = useCallback(() => {
    cancel();
    setState({ status: "idle" });
  }, [cancel]);

  return { state, run, reset };
}
