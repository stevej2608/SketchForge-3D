# Phase 5 summary: Place Panels mode, yield sidebar and CSV export (`lib/solar/panelLayout.ts`, `panelYield.ts`)

Session 8, committed as `20870e9` on `stj-dev` (2026-12-11). After "Analyse roof", you can put panels on the roof. Click a roof face to add one panel, drag across a face to fill that area, click a panel to remove it, or use "Fill face" in the face list. Panels are ordinary `box` shapes tagged `solarPanel: { panelTypeId }`, so they can be moved, undone and saved like any shape, and they survive a reload and `.skf`. The Yield section is now real: annual kWh, kWp, kWh/kWp, shading loss, a monthly chart (shaded against unshaded), a table per roof face, the best tilt and direction for the site, and a monthly CSV. The mock data is gone. Import from `@/lib/solar`.

## Files

| File | What it does |
| --- | --- |
| `apps/web/src/lib/solar/panelLayout.ts` | Plane maths on the shading grid's frame (`frameOf`, `toPlane`, `fromPlane`, `rayOnPlane`). `faceOutline` (face triangles in u/v), `pointInOutline`, `rectFits` (setback; samples along the edges so an L-shape's notch is caught), `rectsOverlap` (gap), `panelAt`, `fillRegion` (whole face or a dragged region; tries 5 × 5 grid offsets and keeps the fullest, centred first), `panelSpec` (portrait/landscape, metres → model units). Shapes: `panelShape` (box on the face, standoff 8 cm, 4 cm thick), `panelPose` (centre, axes, tilt, azimuth from a shape), `poseRectOnFrame`, `eulerXYZFromBasis` / `basisFromEulerXYZ` (three.js XYZ order), `rectQuads` (preview). |
| `apps/web/src/lib/solar/panelYield.ts` | `placedPanels(shapes)`, `analysedFaces(result.faces)`, `panelFaceIndex` (face under a panel: parallel faces first), `rectShadingFactors` (shaded ÷ unshaded per month over the cells under a panel), `arrayYield` (per panel, groups per face, totals), `optimalOrientation`, `groupLabel`, `arrayYieldCsv`. |
| `apps/web/src/components/solar/panelPlacer.ts` | Place Panels controller: takes world rays from the viewport, finds the face hit, previews, and calls `onPlace` / `onRemove`. It reads SolarMode's latest state through a ref and draws the preview through a listener, so hovering never re-renders React. |
| `apps/web/src/components/solar/solarPanelPreview.ts` | `applySolarPanelPreview(scene, preview)`: translucent quads (blue = will place, red = doesn't fit / will remove) and the yellow outline of a dragged area. |
| `apps/web/src/components/solar/SolarMode.tsx` | Climate is loaded once per site and shared by the analysis and the yield. It adds and removes panel shapes through `onShapesEdit`, and resizes and recolours panels when their type changes. Stale-check ignores panels. It builds the placement and yield views. |
| `apps/web/src/components/solar/SolarSidebar.tsx`, `solar.css` | Placement block (Place panels toggle, type, portrait/landscape, edge setback, notes, overlap warning). "Fill face" / "Clear" per face, "Clear all panels". The library counts placed panels, and "Switch & delete" retypes panels. New Yield section. |
| `apps/web/src/lib/solar/surfaces.ts` | `SolarSurface` is its own type now (no `panelTypeId` / `panelCount`); `surfacesFromShading(result, previous)`. |
| `apps/web/src/types/sketchforge.ts`, `lib/workplaneShapes.ts`, `lib/shapeCatalog.ts` | Optional `solarPanel?: { panelTypeId }` on `WorkplaneShape`; compared in `workplaneShapesEqual`, kept by `sceneShape` (paste). |
| `apps/web/src/components/SketchForgeEditor.tsx` | `// SOLAR:` hooks: `solarPlacer` state, `onShapesEdit` → `commitShapes(edit(shapesRef.current), …)` (one undo step), `onPlaceControllerChange`, `solarPlace` prop to the viewport. |
| `apps/web/src/components/WorkplaneViewport.tsx` | `// SOLAR:` hook: `solarPlace` prop and one effect. It adds capture-phase pointer listeners on the host, so a used event never reaches selection or OrbitControls. It also handles the crosshair cursor and the preview listener. |
| `docs/SKF_PROJECT_FORMAT.md` | Documents the `solarPanel` marker. |
| `tests/unit/solarPanels.test.ts` | 16 tests: outline and fit, overlaps, fill (rectangle, region, L-shape), portrait/landscape, ray hits, Euler round trip, `panelShape` against `buildShapeWorldGeometry`, pose read-back, wall shading (west panels below east), unshaded = `pvYield`, off-roof and unknown-type panels, per-month factors, CSV, optimal orientation (London, Sydney), Simple Solar. Also a `.skf` round-trip test in `skfProject.test.ts`. `mockData.ts` and its test are deleted. |

## How it works

- **Placing.** Each analysed face has an outline in its own u/v plane (`u` level, `v` up the slope, same frame as the heat-map grid). A panel is an axis-aligned rectangle in that plane, so rows always run along the contour. A rectangle fits if it lies on the face after growing it by the edge setback (default 0.3 m), and it stays at least the gap (2 cm) away from other panels. A drag fills only the dragged rectangle. Faces whose "use for panels" box is unticked can't be clicked.
- **Panel shapes.** `panelShape` sets the box's x/elevation/z to the panel centre (standoff + half the thickness above the face) and its Euler XYZ so that local X = u and Y = the face normal. A test checks every vertex of the drawn box against the rectangle. Portrait or landscape is read back from width vs depth when a type is resized.
- **Yield.** Each panel gets `pvYield` for its own tilt/azimuth, at 1 kWp with its type's temperature coefficient. Results are cached per orientation rounded to 0.5°, then scaled by `wattsPeak`. The panel is matched to the face under it, and each month is multiplied by the shaded ÷ unshaded irradiation of the cells whose centres lie under it. A panel off the analysed faces, or placed before any analysis, counts as unshaded, and the sidebar says so. Losses are the `pvYield` defaults (14 % system, NOCT 45 °C, glass reflection).
- **Best orientation.** `optimalOrientation` searches unshaded kWh/kWp over tilt 5–75° × all azimuths at 30-minute samples, then refines by 1° × 2°. London (NASA POWER) gives 38° south, 1035 kWh/kWp.
- **Type edits.** When the library changes, every panel whose size or colour no longer matches its type is updated in one undo step, keeping its centre and turn. Panels that grow may then overlap, and the sidebar warns "Panels overlap on …".

## Simple Solar result

At 1:100, London, NASA POWER climate, 0.25 m cells, Generic 400 W mono, portrait, 0.3 m setback, north angle 0:

| Array | Panels | kWp | kWh/yr | kWh/kWp | Shading |
| --- | --- | --- | --- | --- | --- |
| Flat roof 1 (low L-shaped extension, drag-filled corner) | 4 | 1.60 | 1281 | 800 | 8.7 % |
| Flat roof 2 (top of tall block, fill face) | 11 | 4.40 | 3858 | 877 | 0.0 % |
| Roof 4, S 22° (fill face, both sides of the gable wing) | 8 | 3.20 | 2411 | 753 | 25.1 % |
| **Total** | 23 | 9.20 | 7550 | 821 | 11.0 % |

The south hip slope's panels lose more (25 %) than the face's average (15 %), because the fill puts them beside the gable wing and the taller block.

## Decisions

- **A marked `box`, not a new `solarPanel` shape kind.** The plan said a new kind, but every kind switch in the 10k-line editor and viewport would need it. A box with one optional key gets selection, move, rotate, undo, copy/paste, autosave and `.skf` with no other changes. Old readers just see a box.
- **The shape stores only `panelTypeId`.** Size and colour follow the type, and orientation is the box's own rotation, so you can still tilt a single panel by hand (it is then matched to the face under it, and gets its own unshaded yield × that face's shading).
- **Panels are left out of the analysed scene.** Otherwise re-analysing would find their tops as roof faces. As a result, panels don't shade each other or the roof.
- **Shading as a monthly ratio, not per-sample beam visibility.** The worker only keeps monthly per-cell totals, so the ratio is what we have. It is exact for irradiation. For energy it ignores how shading shifts the mix of incidence angles and cell temperatures (small).
- **Panel-to-face matching prefers parallel faces.** Without this, a panel by the valley of the south slope was given to the west gable wing, which in the app had a lower height above its plane. There is a regression check in the Simple Solar test.
- **The placer is outside React state.** A hover preview on every mouse move would otherwise re-render the whole editor. The viewport gets one stable controller while the mode is on.
- **Climate shared.** SolarMode fetches the climate when it opens (cached per site per session), so the yield and best orientation work before any analysis.

## Checked

- `npm run typecheck` and `npm test` pass (59 files, 452 tests).
- In the dev server (port 3011, Simple Solar imported fresh, then set to 1:100):
  - Analyse, then "Fill face" on the south slope. The panels lie flat on it, inside the outline, on both sides of the gable wing (seen in top view).
  - Place mode: the hover ghost shows; a click adds one panel; a drag fills a 2 × 2 block; a click on a panel removes it; Undo brings it back. Placing doesn't flag the analysis as out of date.
  - Cloned the 400 W type and filled the tall block with it. Widening the clone to 1.5 m resized its 10 panels, and the overlap warning appeared. "Switch & delete" moved them back to the built-in at the right size.
  - The CSV export (download intercepted) has 12 months + Year and a column per array.
  - After a reload, all 23 panels are still there and re-analysing finds the same 9 faces.
  - No console errors from this code (two 404s showed once before a reload and didn't come back).
- **Not checked:** `.skf` export in the app (only unit-tested), the desktop build, and placing on a non-zero north angle (orientation maths is tested, the UI path is not).

## For later phases

- **Save the analysis and climate.** Closing solar mode (or a hot reload) drops the analysis. Panels then count as unshaded until you re-analyse. Saving `MonthlyClimate`, plus either the analysis or a "re-analyse on open", is the next step.
- **Tilt frames on flat roofs:** a tilt and row spacing option for flat faces, plus panel-on-panel shading (panels would have to join the ray scene without becoming roof faces).
- **Inverter/strings (phase 6):** `ArrayYield.groups` is already per face/orientation, which is the natural string grouping. `PanelYield` keeps each panel's monthly kWh.
- **Session 9 (site presets):** trees, fences and chimneys are normal shapes, so they shade the roof as soon as you re-analyse. Don't tag them `solarPanel`.
- **Small gaps:** you can't place panels on a face you've unticked (by design). A panel moved by hand isn't checked for overlap or fit. The "best orientation" ignores the site's shading.
