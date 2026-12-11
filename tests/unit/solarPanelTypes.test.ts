import { describe, expect, it } from "vitest";
import {
  BUILT_IN_PANEL_TYPES,
  clonePanelType,
  defaultPanelTypeId,
  deletePanelType,
  impliedEfficiency,
  isPanelTypeInUse,
  mergePanelTypes,
  newPanelTypeId,
  normalizePanelType,
  normalizePanelTypes,
  panelLibrary,
  panelTypeIssues,
  panelTypeUsage,
  projectPanelTypes,
  renamePanelType,
  repairPanelTypeRefs,
  uniquePanelTypeName,
  updatePanelType,
  type PanelType,
} from "@/lib/solar/panelTypes";
import { DEFAULT_WORKPLANE_WORKSPACE, normalizeWorkspaceSettings } from "@/lib/workplaneSettings";

const quote: PanelType = {
  id: "user-quote",
  name: "400 W (installer's quote)",
  wattsPeak: 400,
  efficiency: 0.205,
  width: 1.134,
  height: 1.722,
  tempCoefficient: -0.34,
  colour: "#1d2b3a",
  builtIn: false,
};

const library = () => panelLibrary([quote]);

describe("panel type library", () => {
  it("lists built-ins first, then the project's own types", () => {
    const types = library();
    expect(types.map((type) => type.id)).toEqual(["builtin-400", "builtin-435", "builtin-350", "user-quote"]);
    expect(projectPanelTypes(types)).toEqual([quote]);
    expect(panelLibrary(undefined)).toHaveLength(BUILT_IN_PANEL_TYPES.length);
    expect(defaultPanelTypeId(types)).toBe("user-quote");
    expect(defaultPanelTypeId(panelLibrary([]))).toBe("builtin-400");
  });

  it("built-in specs are self-consistent", () => {
    for (const type of BUILT_IN_PANEL_TYPES) {
      expect(type.builtIn).toBe(true);
      expect(Math.abs(impliedEfficiency(type) - type.efficiency)).toBeLessThan(0.002);
      expect(panelTypeIssues(type)).toEqual([]);
    }
  });

  it("clones a built-in as an editable copy right after it", () => {
    const result = clonePanelType(library(), "builtin-435", 1000);
    expect(result).toBeDefined();
    const { library: next, clone } = result!;
    expect(next.map((type) => type.id)).toEqual(["builtin-400", "builtin-435", clone.id, "builtin-350", "user-quote"]);
    expect(clone).toMatchObject({ name: "Generic 435 W all-black (copy)", wattsPeak: 435, builtIn: false });
    expect(clone.id).not.toBe("builtin-435");

    const again = clonePanelType(next, "builtin-435", 1000)!;
    expect(again.clone.name).toBe("Generic 435 W all-black (copy) (2)");
    expect(again.clone.id).not.toBe(clone.id);
    expect(clonePanelType(library(), "missing")).toBeUndefined();
  });

  it("makes ids and names unique", () => {
    const types = [...library(), { ...quote, id: "user-rs" }];
    // 1000 is "rs" in base 36, which is taken, so the next one is used.
    expect(newPanelTypeId(types, 1000)).toBe("user-rt");
    expect(newPanelTypeId([{ ...quote, id: `user-${(5).toString(36)}` }], 5)).toBe(`user-${(6).toString(36)}`);
    expect(uniquePanelTypeName(types, "generic 400 W MONO")).toBe("generic 400 W MONO (2)");
    expect(uniquePanelTypeName(library(), quote.name, quote.id)).toBe(quote.name);
    expect(uniquePanelTypeName(types, "   ")).toBe("Panel");
  });

  it("renames project types only", () => {
    const renamed = renamePanelType(library(), "user-quote", "  Roof   quote ");
    expect(renamed.find((type) => type.id === "user-quote")?.name).toBe("Roof quote");
    expect(renamePanelType(library(), "builtin-400", "Mine")[0].name).toBe("Generic 400 W mono");
    expect(renamePanelType(library(), "user-quote", "   ")).toEqual(library());
    expect(renamePanelType(library(), "user-quote", "Generic 350 W compact").at(-1)?.name).toBe("Generic 350 W compact (2)");
  });

  it("edits project types, clamping values and ignoring junk", () => {
    const edited = updatePanelType(library(), "user-quote", { wattsPeak: 420, efficiency: 0.9, width: Number.NaN, colour: "#ABCDEF", tempCoefficient: -0.29 });
    expect(edited.at(-1)).toMatchObject({ wattsPeak: 420, efficiency: 0.5, width: 1.134, colour: "#abcdef", tempCoefficient: -0.29 });
    expect(updatePanelType(library(), "user-quote", { colour: "red" }).at(-1)?.colour).toBe("#1d2b3a");
    expect(updatePanelType(library(), "builtin-400", { wattsPeak: 999 })[0].wattsPeak).toBe(400);
    expect(updatePanelType(library(), "user-quote", { height: 0 }).at(-1)?.height).toBe(0.1);
  });

  it("flags figures that don't add up", () => {
    expect(panelTypeIssues(quote)).toEqual([]);
    const typo = { ...quote, wattsPeak: 4000 };
    const fields = panelTypeIssues(typo).map((issue) => issue.field);
    expect(fields).toContain("efficiency");
    expect(fields).toContain("wattsPeak");
    expect(panelTypeIssues({ ...quote, tempCoefficient: 0.1 }).map((issue) => issue.field)).toEqual(["tempCoefficient"]);
  });

  it("counts usage and blocks deleting a type in use without a replacement", () => {
    const surfaces = [
      { id: "a", panelTypeId: "user-quote" },
      { id: "b", panelTypeId: "builtin-400" },
      { id: "c", panelTypeId: "user-quote" },
    ];
    expect(panelTypeUsage(surfaces).get("user-quote")).toBe(2);
    expect(isPanelTypeInUse(surfaces, "builtin-435")).toBe(false);

    expect(deletePanelType(library(), surfaces, "builtin-400")).toEqual({ ok: false, reason: "built-in" });
    expect(deletePanelType(library(), surfaces, "nope")).toEqual({ ok: false, reason: "not-found" });
    expect(deletePanelType(library(), surfaces, "user-quote")).toEqual({ ok: false, reason: "in-use" });
    expect(deletePanelType(library(), surfaces, "user-quote", "user-quote")).toEqual({ ok: false, reason: "bad-replacement" });

    const done = deletePanelType(library(), surfaces, "user-quote", "builtin-350");
    expect(done.ok).toBe(true);
    if (!done.ok) return;
    expect(done.library.map((type) => type.id)).not.toContain("user-quote");
    expect(done.items.map((item) => item.panelTypeId)).toEqual(["builtin-350", "builtin-400", "builtin-350"]);
    expect(done.items[1]).toBe(surfaces[1]);
  });

  it("deletes an unused type straight away", () => {
    const unused = deletePanelType(library(), [{ panelTypeId: "builtin-400" }], "user-quote");
    expect(unused.ok && unused.library.map((type) => type.id)).toEqual(["builtin-400", "builtin-435", "builtin-350"]);
  });

  it("repairs references to types that no longer exist", () => {
    const items = [{ panelTypeId: "gone" }, { panelTypeId: "builtin-435" }];
    expect(repairPanelTypeRefs(items, library(), "user-quote").map((item) => item.panelTypeId)).toEqual(["user-quote", "builtin-435"]);
  });

  it("merges saved defaults without duplicating ids", () => {
    const other = { ...quote, id: "user-other", name: "Other" };
    expect(mergePanelTypes([quote], [quote, other, BUILT_IN_PANEL_TYPES[0]]).map((type) => type.id)).toEqual(["user-quote", "user-other"]);
  });
});

describe("panel type storage", () => {
  it("normalizes stored types", () => {
    expect(normalizePanelType(quote)).toEqual(quote);
    expect(normalizePanelType({ ...quote, builtIn: true })).toEqual(quote);
    expect(normalizePanelType({ id: "x", wattsPeak: 0 })).toBeUndefined();
    expect(normalizePanelType({ id: "builtin-400", wattsPeak: 400 })).toBeUndefined();
    expect(normalizePanelType({ id: "x", wattsPeak: 380, colour: "blue", width: -1 })).toMatchObject({
      id: "x",
      name: "Panel",
      wattsPeak: 380,
      width: 0.1,
      colour: "#1d2b3a",
      builtIn: false,
    });
    expect(normalizePanelTypes("nope")).toBeUndefined();
    expect(normalizePanelTypes([quote, quote, null, { id: "y" }])).toEqual([quote]);
  });

  it("is an optional block on workspace settings", () => {
    expect("panelTypes" in normalizeWorkspaceSettings({ ...DEFAULT_WORKPLANE_WORKSPACE })).toBe(false);
    expect(normalizeWorkspaceSettings({ ...DEFAULT_WORKPLANE_WORKSPACE, panelTypes: [quote] }).panelTypes).toEqual([quote]);
    // An emptied library stays empty (so saved defaults aren't re-added).
    expect(normalizeWorkspaceSettings({ ...DEFAULT_WORKPLANE_WORKSPACE, panelTypes: [] }).panelTypes).toEqual([]);
  });

});
