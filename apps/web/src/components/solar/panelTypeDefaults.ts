// "My defaults" for the panel library: the user's own panel types, saved in this
// browser and copied into projects that don't have a library of their own yet.

import { normalizePanelTypes, type PanelType } from "@/lib/solar/panelTypes";

const STORAGE_KEY = "sketchforge.solar.panelTypeDefaults";

export function readPanelTypeDefaults(): PanelType[] {
  if (typeof window === "undefined") return [];
  try {
    return normalizePanelTypes(JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "[]")) ?? [];
  } catch {
    return [];
  }
}

/** Replaces the saved defaults; returns what was saved (built-ins are left out). */
export function writePanelTypeDefaults(types: readonly PanelType[]): PanelType[] {
  const saved = normalizePanelTypes(types.filter((type) => !type.builtIn)) ?? [];
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
  } catch {
    // Storage full or blocked: keep the project's copy only.
  }
  return saved;
}
