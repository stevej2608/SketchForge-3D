"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { MonthlyClimate } from "@/lib/solar/climate";
import type { ShadingOptions, ShadingResult } from "@/lib/solar/shading";
import type { SolarShadingRequest, SolarShadingResponse } from "@/workers/solarShading.worker";

export type SolarShadingState =
  | { status: "idle" }
  | { status: "running"; progress: number; label: string }
  | { status: "done"; result: ShadingResult }
  | { status: "error"; message: string };

/** Runs the shading worker. A new run, or unmount, cancels the one in flight. */
export function useSolarShading() {
  const [state, setState] = useState<SolarShadingState>({ status: "idle" });
  const workerRef = useRef<Worker | null>(null);
  const runIdRef = useRef(0);

  const cancel = useCallback(() => {
    runIdRef.current += 1;
    workerRef.current?.terminate();
    workerRef.current = null;
  }, []);

  useEffect(() => cancel, [cancel]);

  const setLabel = useCallback((label: string) => {
    setState({ status: "running", progress: 0, label });
  }, []);

  const run = useCallback(
    (positions: Float32Array, climate: MonthlyClimate, options: ShadingOptions, stepMinutes = 15) => {
      cancel();
      const id = runIdRef.current;
      const worker = new Worker(new URL("../../workers/solarShading.worker.ts", import.meta.url), { type: "module" });
      workerRef.current = worker;
      setState({ status: "running", progress: 0, label: "Tracing sun and sky rays…" });
      worker.onmessage = (event: MessageEvent<SolarShadingResponse>) => {
        const message = event.data;
        if (message.id !== runIdRef.current) return;
        if (message.type === "progress") {
          setState({ status: "running", progress: message.fraction, label: "Tracing sun and sky rays…" });
          return;
        }
        worker.terminate();
        if (workerRef.current === worker) workerRef.current = null;
        setState(message.type === "result" ? { status: "done", result: message.result } : { status: "error", message: message.message });
      };
      worker.onerror = (event) => {
        if (id !== runIdRef.current) return;
        worker.terminate();
        workerRef.current = null;
        setState({ status: "error", message: event.message || "The shading worker failed" });
      };
      const request: SolarShadingRequest = { id, positions, climate, stepMinutes, options };
      worker.postMessage(request, [positions.buffer]);
    },
    [cancel],
  );

  const reset = useCallback(() => {
    cancel();
    setState({ status: "idle" });
  }, [cancel]);

  /** Shows a result kept from an earlier run (same inputs), without running the worker. */
  const restore = useCallback((result: ShadingResult) => {
    cancel();
    setState({ status: "done", result });
  }, [cancel]);

  const fail = useCallback((message: string) => {
    cancel();
    setState({ status: "error", message });
  }, [cancel]);

  return { state, run, reset, restore, fail, setLabel };
}
