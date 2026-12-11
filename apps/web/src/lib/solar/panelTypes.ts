// Panel type library (phase 5): pure functions for the built-in starter types and the
// project's own types, which can be cloned, renamed, edited and deleted.
//
// A project stores only its own (non built-in) types, in `workspace.panelTypes`.
// The library the UI shows is always `[...BUILT_IN_PANEL_TYPES, ...projectTypes]`.
// Surfaces and placed panels refer to a type by `id`, so editing a type updates
// every panel that uses it.

export type PanelType = {
  id: string;
  name: string;
  /** Rated power at STC, W. */
  wattsPeak: number;
  /** Module efficiency at STC, 0–1. */
  efficiency: number;
  /** Module width, metres (the short side in portrait). */
  width: number;
  /** Module height, metres (the long side in portrait). */
  height: number;
  /** Power temperature coefficient, %/°C (negative for silicon). */
  tempCoefficient: number;
  /** Frame/cell colour for drawing placed panels, `#rrggbb`. */
  colour: string;
  /** Built-in starter types are read-only; clone one to change it. */
  builtIn: boolean;
};

/** Editable fields of a panel type. */
export type PanelTypeSpec = Omit<PanelType, "id" | "builtIn">;

export const BUILT_IN_PANEL_TYPES: readonly PanelType[] = Object.freeze([
  { id: "builtin-400", name: "Generic 400 W mono", wattsPeak: 400, efficiency: 0.205, width: 1.134, height: 1.722, tempCoefficient: -0.34, colour: "#1d2b3a", builtIn: true },
  { id: "builtin-435", name: "Generic 435 W all-black", wattsPeak: 435, efficiency: 0.218, width: 1.134, height: 1.762, tempCoefficient: -0.3, colour: "#0d1117", builtIn: true },
  { id: "builtin-350", name: "Generic 350 W compact", wattsPeak: 350, efficiency: 0.199, width: 1.04, height: 1.69, tempCoefficient: -0.35, colour: "#23344a", builtIn: true },
]);

/** Accepted range of each numeric field; edits are clamped into it. */
export const PANEL_TYPE_LIMITS = {
  wattsPeak: { min: 10, max: 1500 },
  efficiency: { min: 0.01, max: 0.5 },
  width: { min: 0.1, max: 5 },
  height: { min: 0.1, max: 5 },
  tempCoefficient: { min: -2, max: 0.5 },
} as const;

export const MAX_PANEL_TYPE_NAME_LENGTH = 80;
const DEFAULT_COLOUR = "#1d2b3a";
const HEX_COLOUR = /^#[0-9a-f]{6}$/i;

type NumericField = keyof typeof PANEL_TYPE_LIMITS;

function clampField(field: NumericField, value: number) {
  const { min, max } = PANEL_TYPE_LIMITS[field];
  return Math.min(max, Math.max(min, value));
}

function cleanName(value: unknown) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, MAX_PANEL_TYPE_NAME_LENGTH) : "";
}

function finite(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** Module area, m². */
export function panelArea(type: Pick<PanelType, "width" | "height">) {
  return type.width * type.height;
}

/** Efficiency implied by the power and size (W / (1000 W/m² × area)). */
export function impliedEfficiency(type: Pick<PanelType, "wattsPeak" | "width" | "height">) {
  const area = panelArea(type);
  return area > 0 ? type.wattsPeak / (1000 * area) : 0;
}

export function isBuiltInPanelTypeId(id: string) {
  return BUILT_IN_PANEL_TYPES.some((type) => type.id === id);
}

/**
 * A valid user panel type from stored JSON, or `undefined` when it has no id or no
 * usable power. Other fields fall back to the 400 W starter's values and are clamped.
 */
export function normalizePanelType(value: unknown): PanelType | undefined {
  if (!value || typeof value !== "object") return undefined;
  const candidate = value as Record<string, unknown>;
  const id = typeof candidate.id === "string" ? candidate.id.trim() : "";
  const wattsPeak = finite(candidate.wattsPeak);
  if (!id || isBuiltInPanelTypeId(id) || wattsPeak === undefined || wattsPeak <= 0) return undefined;
  const base = BUILT_IN_PANEL_TYPES[0];
  const field = (key: NumericField, fallback: number) => clampField(key, finite(candidate[key]) ?? fallback);
  return {
    id,
    name: cleanName(candidate.name) || "Panel",
    wattsPeak: field("wattsPeak", wattsPeak),
    efficiency: field("efficiency", base.efficiency),
    width: field("width", base.width),
    height: field("height", base.height),
    tempCoefficient: field("tempCoefficient", base.tempCoefficient),
    colour: typeof candidate.colour === "string" && HEX_COLOUR.test(candidate.colour) ? candidate.colour.toLowerCase() : DEFAULT_COLOUR,
    builtIn: false,
  };
}

/**
 * The project's own types from stored JSON: invalid entries, built-in ids and
 * duplicate ids are dropped. Returns `undefined` for anything that isn't an array,
 * so the workspace key can be left out.
 */
export function normalizePanelTypes(value: unknown): PanelType[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const seen = new Set<string>();
  const out: PanelType[] = [];
  for (const entry of value) {
    const type = normalizePanelType(entry);
    if (!type || seen.has(type.id)) continue;
    seen.add(type.id);
    out.push(type);
  }
  return out;
}

/** Built-in types followed by the project's own. */
export function panelLibrary(projectTypes: readonly PanelType[] | undefined): PanelType[] {
  return [...BUILT_IN_PANEL_TYPES, ...(projectTypes ?? []).filter((type) => !type.builtIn)];
}

/** The project's own types from a full library (what gets saved). */
export function projectPanelTypes(library: readonly PanelType[]): PanelType[] {
  return library.filter((type) => !type.builtIn);
}

export function findPanelType(library: readonly PanelType[], id: string | null | undefined): PanelType | undefined {
  return id ? library.find((type) => type.id === id) : undefined;
}

/** The type new surfaces get: the first of the project's own types, else the first built-in. */
export function defaultPanelTypeId(library: readonly PanelType[]): string {
  return (library.find((type) => !type.builtIn) ?? library[0] ?? BUILT_IN_PANEL_TYPES[0]).id;
}

/** A new id not used in the library. `seed` makes it deterministic (tests). */
export function newPanelTypeId(library: readonly PanelType[], seed: number = Date.now()): string {
  const used = new Set(library.map((type) => type.id));
  let n = Math.max(0, Math.floor(seed));
  let id = `user-${n.toString(36)}`;
  while (used.has(id)) id = `user-${(++n).toString(36)}`;
  return id;
}

/** `name`, or `name (2)`, `name (3)`… so it doesn't match another type's name (case-insensitive). */
export function uniquePanelTypeName(library: readonly PanelType[], name: string, exceptId?: string): string {
  const taken = new Set(library.filter((type) => type.id !== exceptId).map((type) => type.name.toLowerCase()));
  const base = cleanName(name) || "Panel";
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; ; n += 1) {
    const candidate = `${base} (${n})`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

/**
 * Clones a type (built-in or not) as a new editable type named "<name> (copy)",
 * inserted right after the original. Returns the new library and the copy.
 */
export function clonePanelType(library: readonly PanelType[], id: string, seed?: number): { library: PanelType[]; clone: PanelType } | undefined {
  const index = library.findIndex((type) => type.id === id);
  if (index < 0) return undefined;
  const original = library[index];
  const clone: PanelType = {
    ...original,
    id: newPanelTypeId(library, seed),
    name: uniquePanelTypeName(library, `${original.name} (copy)`),
    builtIn: false,
  };
  return { library: [...library.slice(0, index + 1), clone, ...library.slice(index + 1)], clone };
}

/** Renames a project type. Built-ins and blank names leave the library unchanged; clashes get a suffix. */
export function renamePanelType(library: readonly PanelType[], id: string, name: string): PanelType[] {
  const target = findPanelType(library, id);
  const cleaned = cleanName(name);
  if (!target || target.builtIn || !cleaned || cleaned === target.name) return [...library];
  const unique = uniquePanelTypeName(library, cleaned, id);
  return library.map((type) => (type.id === id ? { ...type, name: unique } : type));
}

/**
 * Applies an edit to a project type, clamping numbers into `PANEL_TYPE_LIMITS` and
 * ignoring non-finite numbers and bad colours. Built-ins are never changed.
 */
export function updatePanelType(library: readonly PanelType[], id: string, patch: Partial<PanelTypeSpec>): PanelType[] {
  const target = findPanelType(library, id);
  if (!target || target.builtIn) return [...library];
  const next: PanelType = { ...target };
  for (const key of Object.keys(PANEL_TYPE_LIMITS) as NumericField[]) {
    const value = finite(patch[key]);
    if (value !== undefined) next[key] = clampField(key, value);
  }
  if (typeof patch.colour === "string" && HEX_COLOUR.test(patch.colour)) next.colour = patch.colour.toLowerCase();
  if (patch.name !== undefined) {
    const cleaned = cleanName(patch.name);
    if (cleaned) next.name = uniquePanelTypeName(library, cleaned, id);
  }
  return library.map((type) => (type.id === id ? next : type));
}

export type PanelTypeIssue = { field: keyof PanelTypeSpec; message: string };

/**
 * Warnings for a type whose figures don't add up. These don't block saving: a
 * datasheet can round differently, but a typo (e.g. 4000 W) is worth flagging.
 */
export function panelTypeIssues(type: PanelType): PanelTypeIssue[] {
  const issues: PanelTypeIssue[] = [];
  if (!cleanName(type.name)) issues.push({ field: "name", message: "Give it a name." });
  const implied = impliedEfficiency(type);
  if (implied > 0 && Math.abs(implied - type.efficiency) > 0.02) {
    issues.push({
      field: "efficiency",
      message: `${type.wattsPeak} W on ${panelArea(type).toFixed(2)} m² is ${(implied * 100).toFixed(1)} % efficient, not ${(type.efficiency * 100).toFixed(1)} %. Check the power, size or efficiency.`,
    });
  }
  if (implied > PANEL_TYPE_LIMITS.efficiency.max) issues.push({ field: "wattsPeak", message: "More power than a panel this size can make." });
  if (type.tempCoefficient > 0) issues.push({ field: "tempCoefficient", message: "Silicon panels have a negative coefficient (about −0.3 %/°C)." });
  return issues;
}

/** Ids of the panel types in use by any of the given items (surfaces or placed panels). */
export function panelTypeUsage(items: readonly { panelTypeId: string }[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(item.panelTypeId, (counts.get(item.panelTypeId) ?? 0) + 1);
  return counts;
}

export function isPanelTypeInUse(items: readonly { panelTypeId: string }[], id: string) {
  return items.some((item) => item.panelTypeId === id);
}

/** Points every item that uses `fromId` at `toId` (same objects for the rest). */
export function reassignPanelType<T extends { panelTypeId: string }>(items: readonly T[], fromId: string, toId: string): T[] {
  return items.map((item) => (item.panelTypeId === fromId ? { ...item, panelTypeId: toId } : item));
}

export type DeletePanelTypeResult<T> =
  | { ok: true; library: PanelType[]; items: T[] }
  | { ok: false; reason: "not-found" | "built-in" | "in-use" | "bad-replacement" };

/**
 * Deletes a project type. If any item uses it, `replacementId` (another type in the
 * library) is required and those items are switched to it; without one the delete is
 * refused with `in-use`.
 */
export function deletePanelType<T extends { panelTypeId: string }>(
  library: readonly PanelType[],
  items: readonly T[],
  id: string,
  replacementId?: string,
): DeletePanelTypeResult<T> {
  const target = findPanelType(library, id);
  if (!target) return { ok: false, reason: "not-found" };
  if (target.builtIn) return { ok: false, reason: "built-in" };
  const remaining = library.filter((type) => type.id !== id);
  if (!isPanelTypeInUse(items, id)) return { ok: true, library: remaining, items: [...items] };
  if (replacementId === undefined) return { ok: false, reason: "in-use" };
  if (!findPanelType(remaining, replacementId)) return { ok: false, reason: "bad-replacement" };
  return { ok: true, library: remaining, items: reassignPanelType(items, id, replacementId) };
}

/** Items whose type no longer exists are switched to `fallbackId`. */
export function repairPanelTypeRefs<T extends { panelTypeId: string }>(items: readonly T[], library: readonly PanelType[], fallbackId: string): T[] {
  const ids = new Set(library.map((type) => type.id));
  return items.some((item) => !ids.has(item.panelTypeId)) ? items.map((item) => (ids.has(item.panelTypeId) ? item : { ...item, panelTypeId: fallbackId })) : [...items];
}

/**
 * Merges saved "my defaults" into a project's types, for a project that has none yet.
 * Types whose id is already present are skipped.
 */
export function mergePanelTypes(base: readonly PanelType[], extra: readonly PanelType[]): PanelType[] {
  const ids = new Set(base.map((type) => type.id));
  return [...base, ...extra.filter((type) => !type.builtIn && !ids.has(type.id))];
}
