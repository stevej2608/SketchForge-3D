import type { Vec3 } from "@/lib/solar/planarFaces";
import { fillRegion, panelAt, pointInOutline, rayOnPlane, rectContains, rectQuads, type LayoutSpec, type PanelRect } from "@/lib/solar/panelLayout";
import type { AnalysedFace } from "@/lib/solar/panelYield";
import type { SolarPanelPreview } from "./solarPanelPreview";

// Place Panels mode. The viewport sends pointer rays here through a `// SOLAR:` hook;
// this works out which roof face they hit and what to place or remove, and draws a
// preview straight into the scene through a listener, so hovering never re-renders React.
//
//   click a face      → one panel centred there (if it fits)
//   drag over a face  → fill the dragged rectangle with panels
//   click a panel     → remove it

export type SolarPointerEvent = {
  type: "down" | "move" | "up" | "leave";
  /** World ray, model units. */
  origin: Vec3;
  direction: Vec3;
};

export type SolarPlaceController = {
  /** Returns true when the event is used (the viewport then skips selection and orbiting). */
  onPointer: (event: SolarPointerEvent) => boolean;
  setPreviewListener: (listener: ((preview: SolarPanelPreview | null) => void) | null) => void;
};

/** Everything the placer needs, refreshed by SolarMode on each render. */
export type PlacerContext = {
  faces: readonly AnalysedFace[];
  /** Faces ticked "use for panels", by face index. */
  usable: readonly boolean[];
  /** Footprint and spacing of the next panel on each face (by face index); undefined when it can't be placed. */
  specFor: (faceIndex: number) => LayoutSpec | undefined;
  /** How far panels sit off the roof (to their top), model units. */
  lift: number;
  /** Panels already on each face: their ids and footprints. */
  panelsByFace: readonly { id: string; rect: PanelRect }[][];
  onPlace: (faceIndex: number, rects: PanelRect[]) => void;
  onRemove: (ids: string[]) => void;
  onNote: (note: string | null) => void;
};

type Hit = { faceIndex: number; a: number; b: number };
type Drag = { faceIndex: number; a0: number; b0: number; a1: number; b1: number; removeId: string | null; moved: boolean };

export function createPanelPlacer(getContext: () => PlacerContext | null): SolarPlaceController {
  let listener: ((preview: SolarPanelPreview | null) => void) | null = null;
  let drag: Drag | null = null;
  let last: SolarPanelPreview | null = null;

  const show = (preview: SolarPanelPreview | null) => {
    if (preview === last || (!preview && !last)) return;
    last = preview;
    listener?.(preview);
  };

  const hitFace = (context: PlacerContext, event: SolarPointerEvent): Hit | null => {
    let best: Hit | null = null;
    let bestDistance = Infinity;
    context.faces.forEach(({ outline }, faceIndex) => {
      if (!context.usable[faceIndex]) return;
      const hit = rayOnPlane(outline.frame, event.origin, event.direction);
      if (!hit || hit.distance >= bestDistance) return;
      const margin = Math.max(outline.max[0] - outline.min[0], outline.max[1] - outline.min[1]) * 1e-3;
      if (!pointInOutline(outline, hit.a, hit.b, margin)) return;
      bestDistance = hit.distance;
      best = { faceIndex, a: hit.a, b: hit.b };
    });
    return best;
  };

  const existing = (context: PlacerContext, faceIndex: number) => (context.panelsByFace[faceIndex] ?? []).map((panel) => panel.rect);
  const panelUnder = (context: PlacerContext, hit: Hit) => (context.panelsByFace[hit.faceIndex] ?? []).find((panel) => rectContains(panel.rect, hit.a, hit.b)) ?? null;
  const quads = (context: PlacerContext, faceIndex: number, rects: PanelRect[]) => rectQuads(context.faces[faceIndex].outline.frame, rects, context.lift);

  const dragRects = (context: PlacerContext, current: Drag) => {
    const spec = context.specFor(current.faceIndex);
    return spec ? fillRegion(context.faces[current.faceIndex].outline, spec, existing(context, current.faceIndex), { u0: current.a0, v0: current.b0, u1: current.a1, v1: current.b1 }) : [];
  };

  const hover = (context: PlacerContext, event: SolarPointerEvent) => {
    const hit = hitFace(context, event);
    if (!hit) return show(null);
    const under = panelUnder(context, hit);
    if (under) return show({ quads: quads(context, hit.faceIndex, [under.rect]), tone: "remove" });
    const spec = context.specFor(hit.faceIndex);
    if (!spec) return show(null);
    const result = panelAt(context.faces[hit.faceIndex].outline, hit.a, hit.b, spec, existing(context, hit.faceIndex));
    show({ quads: quads(context, hit.faceIndex, [result.rect]), tone: result.ok ? "ok" : "bad" });
  };

  return {
    setPreviewListener(next) {
      listener = next;
      last = null;
      drag = null;
    },
    onPointer(event) {
      const context = getContext();
      if (!context) {
        show(null);
        return false;
      }
      switch (event.type) {
        case "down": {
          const hit = hitFace(context, event);
          if (!hit) return false;
          drag = { faceIndex: hit.faceIndex, a0: hit.a, b0: hit.b, a1: hit.a, b1: hit.b, removeId: panelUnder(context, hit)?.id ?? null, moved: false };
          return true;
        }
        case "move": {
          if (!drag) {
            hover(context, event);
            return false;
          }
          const hit = rayOnPlane(context.faces[drag.faceIndex].outline.frame, event.origin, event.direction);
          if (hit) {
            drag.a1 = hit.a;
            drag.b1 = hit.b;
          }
          const dragSpec = context.specFor(drag.faceIndex);
          const threshold = dragSpec ? Math.min(dragSpec.w, dragSpec.h) * 0.25 : 0;
          if (Math.hypot(drag.a1 - drag.a0, drag.b1 - drag.b0) > threshold) drag.moved = true;
          if (drag.moved) show({ quads: quads(context, drag.faceIndex, dragRects(context, drag)), tone: "ok", region: regionQuad(context, drag) });
          return true;
        }
        case "up": {
          const current = drag;
          drag = null;
          if (!current) return false;
          if (current.moved) {
            const rects = dragRects(context, current);
            if (rects.length) context.onPlace(current.faceIndex, rects);
            else context.onNote("No panel fits in that area: drag a larger rectangle, or lower the edge setback.");
          } else if (current.removeId) {
            context.onRemove([current.removeId]);
          } else {
            const spec = context.specFor(current.faceIndex);
            const result = spec ? panelAt(context.faces[current.faceIndex].outline, current.a0, current.b0, spec, existing(context, current.faceIndex)) : null;
            if (!result) context.onNote("Can't place a panel on this face.");
            else if (result.ok) context.onPlace(current.faceIndex, [result.rect]);
            else context.onNote(result.reason === "overlap" ? "Too close to another panel (or inside its row gap)." : "Too close to the edge of the roof face (see the edge setback).");
          }
          show(null);
          return true;
        }
        case "leave":
          if (!drag) show(null);
          return false;
      }
    },
  };
}

function regionQuad(context: PlacerContext, drag: Drag) {
  const rect = { cu: (drag.a0 + drag.a1) / 2, cv: (drag.b0 + drag.b1) / 2, w: Math.abs(drag.a1 - drag.a0), h: Math.abs(drag.b1 - drag.b0) };
  return rectQuads(context.faces[drag.faceIndex].outline.frame, [rect], context.lift);
}
