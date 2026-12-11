# SketchForge Solar — recommendation & phased plan

## Context
You want to plan solar panels: sun position through the year, panel placement on buildings, and month-by-month energy yield. The question is whether to (a) add this to SketchForge 3D as an add-on, or (b) strip SketchForge back to the desktop shell and build a solar-only app (as the PCB spin-off apparently did).

## Reference: what SunTrace3D's viewer does (suntrace3d.com/viewer)
- **Scene:** a 3D city model for a location (Google tiles / OpenStreetMap), plus a "Build" configurator for simple parametric houses (type, floors, width/depth, roof: flat/gable/hip/mansard, pitch) and obstacles (trees, chimneys, fences)
- **Sun simulation:** a sun-path arc drawn over the scene with 9AM/12PM/3PM labels, real-time shadows, and a compass
- **Time bar** along the bottom:
  - a time-of-day slider with the sunrise and sunset times marked (e.g. 07:56 and 15:53)
  - ±1 hour buttons and Play with a speed control (300×)
  - a month picker
- **Panels:** "Place Panels" mode clicks onto roof surfaces (single panel or rectangle fill). Panel type sets W, efficiency, size and temperature coefficient. Shows tilt and azimuth per panel.
- **Analysis:** a Monthly Energy Yield bar chart (Jan–Dec), annual kWh, specific yield (kWh/kWp), shading loss %, an optimal tilt/direction hint, and a sunlight heatmap. Cloud and temperature derating use **NASA POWER** climate data (a free API, 22-year averages).

**Scope decision (yours):** no map, city model or terrain. The scene is a self-contained SketchForge model built in the editor:
- the house, e.g. a semi-detached house with its attached neighbour half
- nearby trees, a garage, fences and neighbouring buildings, all modelled as ordinary shapes

Every shape in the scene casts shadows. Panels are the surfaces that receive the analysis. The only real-world inputs are the site's latitude/longitude, which way north points in the scene, and monthly climate data. Everything else in the SunTrace list maps onto the phases below.

## Reference model: "Simple Solar" (shared on debian-server)
- **What it is:** a pitched-roof house with extensions and a row of about 12 conifers to one side. Everything is one imported **STL mesh**: 5,808 triangles, `kind: "mesh"`, about 205 × 335 × 80 units, workspace at "1:1 (millimeters)".
- **Scale:** the model is drawn to scale, not life size: 1 unit = 0.1 m, which gives roughly 20 × 33 m with an 8 m ridge. This is the 1:100 convention, handled by a new workspace scale option (see below).
- **Picking surfaces:** the house and trees are one merged mesh, so the analysis can't treat whole shapes as surfaces. It must:
  - group triangles into planar **faces** by normal and plane offset (each roof pitch becomes one face)
  - let you click a face to make it a "solar surface" or to put panels on it
  - work the same way for native SketchForge shapes
- **Shadows:** every visible mesh, imported or native, casts shadows. The trees are treated as solid. A canopy transparency factor can come later.

## Recommendation: add-on, kept isolated (don't strip)
Solar planning is a 3D geometry problem: roof pitches, orientation, shading from chimneys, trees and neighbouring buildings, and where panels sit. That is exactly what SketchForge already does. A PCB editor is essentially 2D and has no use for a 3D CAD kernel. A solar planner does, so the PCB precedent doesn't apply here.

What the codebase gives you for free:
- A 3D modeller with a `roof` / `roundRoof` / `wedge` / `box` primitives and sketch-extrude, which is enough for simple building outlines (`types/sketchforge.ts` `ShapeKind`)
- Three.js viewport plus `three-mesh-bvh` accelerated raycasting, which is already imported in `WorkplaneViewport.tsx`. That is the core of shading analysis.
- Projects in IndexedDB with the `.skf` package format, Electron desktop packaging, an MCP bridge, and Vitest
- A `meters` scale option (`lib/measurementUnits.ts`)

If you stripped it down, you would end up rebuilding most of this.

What makes the add-on harder:
- There is no plugin or extension system. You would add the solar feature directly to the code.
- The two main files are very large: `SketchForgeEditor.tsx` (~10.4k lines) and `WorkplaneViewport.tsx` (~8k lines).
- The geometry builders (`createRoofGeometry` etc.) are private inside `WorkplaneViewport.tsx`.

> **STJ:** Refactor `WorkplaneViewport.tsx`, split out the geometry builders?
>
> **Claude:** Yes, but split out only the geometry block, not a general refactor. The shape → geometry code is one block of about 680 lines (`WorkplaneViewport.tsx` ~7334–8010). It has two parts:
> - `createShapeObject` with its `switch (shape.kind)`
> - the pure builders: `createRoofGeometry`, `createWedgeGeometry`, `createPyramidGeometry`, `taperGeometryForShape`, `putGeometryOnBase`, the imported-mesh cache and so on
>
> Move the pure builders into `lib/shapeGeometry.ts` and add one entry point, `buildShapeGeometry(shape): THREE.BufferGeometry`. `createShapeObject` stays in the viewport and keeps its materials, edges and image-plate code, calling the new function for the geometry. That gives the solar code what it needs (world-space triangles without a viewport).
>
> Two reasons not to go further. Each extra line moved out of the 8k-line file is a line that will conflict when you merge upstream changes. And this one extraction is clean enough to offer upstream as a PR, which would remove that conflict cost entirely.

- Limits are sized for 3D printing: `MAX_CUSTOM_SHAPE_DIMENSION = 2000` and the workplane max is 5000 (`lib/workplaneSettings.ts`).
- **Correction to my earlier note:** the existing "1:1000 (meters)" option does *not* make 1 unit = 1 m. Model units are always mm, and that option only displays mm ÷ 1000. A real-size 10 m house would be 10,000 units, which is over both limits. So the current options don't work for houses.

> **STJ:** TinkerCad has a scale setting of 1 to 100 mm which I've found ideal for houses.
>
> **Claude:** Agreed. That matches how Simple Solar is already drawn (205 × 335 mm on the plane ≈ 20.5 × 33.5 m). The plan is to:
> - Add a metric scale option, **"1:100 (architectural, m)"**, to `METRIC_SCALE_OPTIONS` in `lib/measurementUnits.ts`, with `displayLabel: "m"` and `millimetersPerDisplayUnit: 10`. One model mm then displays as 0.1 m, so a 2 m-limit shape becomes 200 m and the 450 mm workplane becomes 45 m. That is plenty for a house and garden.
> - Not reuse the label "1:100 (meters)". `normalizeScaleForUnits` already rewrites that legacy label to "1:1000 (meters)", so upstream must have tried it once and dropped it.
> - **Drop the separate "metres per model unit" site setting.** The solar code takes real metres from the workspace scale (`lengthDisplayUnit(workspace).millimetersPerUnit`), so there is only one source of truth.
> - Small enough to offer upstream as its own PR, since it's useful for any architectural model.

**Isolation rule:** put almost all new code in `apps/web/src/lib/solar/` and `apps/web/src/components/solar/`. Keep edits to the large upstream files to small, well-marked hook points. Then you can keep pulling upstream (`Formsmith746/SketchForge-3D`) fixes with few merge conflicts. Add `upstream` as a git remote.

## Phases

> **STJ:** Mock a demo of the additional 'solar' GUI elements first.
>
> **Claude:** Agreed. It becomes the new first phase (M, below). I'd build the mock inside the real app rather than as a separate HTML page. The components become the real UI later, and you see them on top of your actual model, with the real toolbar and theme. Each mock component reads from one fake-data file, so swapping in the real engine later means replacing only that file.

### M. Clickable GUI mock-up (no solar maths yet)
- Add a **Solar** button in the toolbar's MANAGE area. It toggles a solar mode, kept in one state flag in `SketchForgeEditor.tsx`.
- In solar mode, show:
  - **`components/solar/SolarTimeBar.tsx`**: a bottom bar with a month picker, a time-of-day slider with sunrise and sunset markers, ±1 h buttons, Play/pause and a speed control. It moves a plain directional light, so the shadows already move, though the sun angles are only approximate.
  - **`components/solar/SolarSidebar.tsx`**, a right-hand panel with these sections:
    - Site: latitude/longitude, north arrow angle, and the scale read-only from the workspace
    - Panel library (see the panel types under phase 5)
    - Surfaces/panels list
    - Monthly yield bar chart, annual kWh, specific yield and shading loss, all from fake numbers
  - **`components/solar/SunOverlay.tsx`**: the sun-path arc with hour labels and a compass rose (it can draw a fixed arc at this stage)
- All numbers come from `lib/solar/mockData.ts`.
- **Done when:** you can open Simple Solar, switch to solar mode, scrub through months and hours, open every panel, and judge the layout before any engine work starts.

### 0. Small enabling refactor
- Move the shape → `THREE.BufferGeometry` builders out of `WorkplaneViewport.tsx` into `lib/shapeGeometry.ts`, as described above. You could also offer this to upstream as a PR.
- Add the "1:100 (architectural, m)" scale option.

### 1. Pure solar engine: `lib/solar/` (unit tested, no UI)
- `sunPosition.ts`: NOAA/SPA solar azimuth and elevation from latitude, longitude, date/time and timezone
- `irradiance.ts`: beam and diffuse irradiance on a plane with a given tilt and azimuth (isotropic sky first, Perez model later)
- `climate.ts`: monthly irradiation inputs:
  - clear-sky as the default
  - monthly cloud and temperature derating from NASA POWER (as SunTrace does) or PVGIS, fetched once per site and cached in the project
  - CSV import as an offline fallback
- `pvYield.ts`: kWp, panel efficiency, temperature and system losses → kWh per month and per year
- Tests in `tests/unit/solar*.test.ts`, checked against published PVGIS figures for a known site

### 2. Site settings
- Add an optional `site` block (latitude, longitude, timezone, north offset of the scene; the scale comes from the workspace's own setting) to the project/workspace settings and to the `.skf` schema (`lib/skfProject.ts`, `docs/SKF_PROJECT_FORMAT.md`), staying backward compatible.
- Add a site panel to the workspace settings modal.

### 3. Sun visualisation in the viewport
This is the first visible milestone and matches the SunTrace viewer.
- Add a "Solar" view toggle with:
  - a directional sun light with shadow maps, and a ground plane that receives the shadows
  - the sun-path arc with hour labels and a N/E/S/W compass
- Add a bottom time bar with:
  - a month picker and a time-of-day slider with sunrise and sunset marked
  - ±1 h step buttons and Play/pause with an animation speed control
- New files: `components/solar/SunOverlay.tsx` and `components/solar/SolarTimeBar.tsx`. Each needs one mount point in `WorkplaneViewport.tsx`.

### 4. Surface analysis and heat map
- Add `lib/solar/planarFaces.ts`. It takes the world-space triangles of any shape, imported STL included, and groups them into planar faces (by normal and plane offset). It reports each face's tilt, azimuth and area in m², using the model scale. Unit test it on the Simple Solar STL.
- Click a face to mark it as a solar surface, then spread sample points across it.
- For each month, take hourly sun positions and raycast with BVH against the whole scene for shading. Add up the irradiance per sample.
- Show the result as vertex colours (heat map), and show a monthly kWh/m² chart and table per surface.
- Run this in a Web Worker, following the pattern in `workers/*.worker.ts`.

### 5. Panels and yield
- Add a `solarPanel` shape kind: a thin box with panel properties (Wp, efficiency, temperature coefficient, size).
- Add a "Place Panels" mode: click a roof face to snap a panel onto it, inheriting the face's tilt and azimuth, or drag a rectangle to fill it with panels.
- Add a Solar sidebar with:
  - a monthly yield bar chart and annual kWh
  - specific yield, shading loss %, and optimal tilt/direction
  - CSV export
- Add a few quick "site object" presets as ordinary grouped shapes:
  - a tree (cylinder trunk + sphere or cone canopy)
  - a hedge or fence (box)
  - a chimney (box)
- Optionally add a parametric "house" helper (footprint, floors, roof type and pitch) built from the existing `box` and `roof` primitives, like SunTrace's Build mode.
- Save the solar work in the project (session 9b), so a reload or closing solar mode doesn't lose it:
  - the climate (`MonthlyClimate`, plain JSON; reuse it while `climateMatchesSite` holds)
  - the roof analysis, or enough to rebuild it: either the `ShadingResult` or a "re-analyse on open" with a stale check
  - the per-face choices in `SolarSurface`: `enabled`, and `name` with `customName`
  - store them as optional `workspace` keys next to `site` and `panelTypes`, so `.skf` round-trips with no version bump, and match saved face choices to new faces the way `surfacesFromShading` already does (tilt, azimuth, area)
- Inclined panels (session 9c): panels tilted on a frame relative to the face under them, with an editable tilt and hinge edge. See the note below.

> **STJ:** We need panels inclined to the roof surface, with editable inclination and axis edge. Idea: a built-in wedge-based panel type at 25° along the long edge, which the user clones and edits. Once a panel's tilt is set, it should become the default for the next panel placed, to cut down on entry.
>
> **Claude:** Draw it as a wedge, but keep the tilt on the **placement**, not on the panel type. Tilt belongs to the mount, not the module. On the type, every tilt would need its own clone, each with a copy of the datasheet fields.
> - **Stored on the placed panel:** `solarPanel: { panelTypeId, tiltDeg?, hingeEdge? }`. With no `tiltDeg`, it's a flat box, as now, so existing projects don't change. `hingeEdge` is which edge stays on the roof: `low` / `high` (up or down the slope) on pitched faces, and `equator` / `east` / `west` / `pole` on flat faces. A flat face's u/v axes are model X/−Z, not compass directions, so we use the site's north angle to turn a direction into an edge. Portrait/landscape still picks the long or short edge.
> - **Shape:** a `wedge` with the `solarPanel` marker. Its sloped top must equal the module size: base = L·cos θ, rise = L·sin θ along the tilt direction. The wedge rises along +X with its hinge on the −X edge, so the hinge edge is a 90° or 180° turn around the face normal. Check the code that resizes or recolours panels when their type changes, which assumes `box`.
> - **Yield:** `panelPose` must add the tilt, so `pvYield` uses the sloped top's direction, not the roof's. `panelFaceIndex` must match on the wedge's base normal, which is parallel to the roof face; otherwise panels get matched to the wrong face (the session 8 bug). Shading stays the per-month ratio of the cells under the footprint, sampled at roof level, which slightly overstates the shading of the raised edge.
> - **Row spacing:** panels aren't in the ray scene, so tilted rows don't shade each other. Fill face and drag-fill must space rows by footprint + gap, where gap = L·sin θ / tan(design sun elevation). By default the design sun is solar noon at the winter solstice at the site's latitude (clamped to 10–60°), and the gap can be edited. Real panel-on-panel shading is still later work.
> - **Sticky defaults:** the Place panels block holds the type, portrait/landscape, setback, tilt, hinge edge and row gap. Clicks, drags and Fill face all use them. Editing a selected panel's tilt or edge copies the values into the placement settings, so the next panel matches. A "pick up settings" click copies a placed panel's type and mount into them. Editing one panel never changes other panels. The placement settings are saved as optional `workspace.solarPlacement`, next to `solarAnalysis`, and go with "Save to my defaults".
> - **Lib:** the pure maths (wedge size, tilted pose, hinge edge to rotation, row gap, settings normalise) goes in `lib/solar/panelLayout.ts` or a new `lib/solar/panelMount.ts`, with unit tests. Include a regression test: a 25° panel on a flat roof gives the same yield as a 25° roof face.

> **STJ:** User needs to be able to clone, rename and edit panel parameters.
>
> **Claude:** Agreed. This becomes a **panel type library**:
> - **`PanelType`:** `{ id, name, wattsPeak, efficiency, width, height, tempCoefficient, colour }`. Each placed `solarPanel` shape stores only a `panelTypeId`, so editing a type updates every panel that uses it. You can also override orientation per panel.
> - **Library UI:** the sidebar lists the types with Clone, Rename, Edit and Delete. Delete is blocked while a type is in use, or it offers to switch those panels to another type. "Clone" is how you make a variant, e.g. "400 W (my installer's quote)".
> - **Where it's stored:**
>   - the project's library goes in the `.skf` `site` block, so a project carries its own panel specs
>   - a few built-in starter types are read-only, but you can clone them
>   - an optional "save to my defaults" in app settings (IndexedDB) copies a type into new projects
> - **Lib file:** `lib/solar/panelTypes.ts` holds pure functions for clone, rename, validate and in-use checks, with unit tests.
> - The phase M mock-up already includes this library UI, working on fake data.

### 6. Later
- MCP tools such as `solar_analyse`
- Inverter and string modelling
- Seasonal trees: deciduous canopies that cast lighter shadows in winter

## Pre-checks (done 2026-12-11)
- **Baseline:** `npm run typecheck` is clean and `npm test` passes (47 files, 282 tests, ~1.5 s). Any failure after that is new.
- **Shadows already exist** in `WorkplaneViewport.tsx` (~line 5250–5300):
  - **The light:** a `key` `DirectionalLight` with `castShadow`. It has a fixed position `(70,130,75)`, a shadow camera of ±130 and a 2048² map. Shadows are switched on by `workspace.showShadows`. **The sun = moving this light.** There's no need for a new light.
  - **Shadow camera too small:** ±130 is smaller than Simple Solar (335 deep), and low winter sun casts long shadows. The shadow camera must be fitted to the scene bounds plus the shadow length, for the current sun angle.
  - **Shapes don't receive shadows:** they're `castShadow = true`, `receiveShadow = false` (~line 7642). Only the workplane base receives shadows. A roof must show a tree's shadow, so in solar mode set `receiveShadow = true`.
- **Climate data access:**
  - **NASA POWER:** sends `Access-Control-Allow-Origin: *`, so it can be fetched straight from the browser and from the static desktop build. Use it for `climate.ts`, e.g. the `temporal/climatology/point` endpoint, `community=RE`, with `ALLSKY_SFC_SW_DWN`, `CLRSKY_SFC_SW_DWN` and `T2M`.
  - **PVGIS:** has **no CORS header**, so it can't be called from the browser. Use it only offline, to record reference test fixtures.

- **Upstream:** the `upstream` remote (Formsmith746) has been added. stj-dev already contains everything upstream has, so nothing needed merging. Before each phase, run `git fetch upstream && git log stj-dev..upstream/main`.
- **Test fixtures:** in `tests/fixtures/solar/`, described in its README. The sanity test is `tests/unit/solarFixtures.test.ts`.
  - `models/`: `.skf` models plus a `models.json` manifest that gives each model's scale, north angle and expected facts. Add more models here; the test picks them up automatically.
  - `reference/`: PVGIS monthly yield for London (south, east, west and flat, all at 35° except flat) and Edinburgh south 35°, plus NASA POWER monthly climatology for both cities. **Phase 1 tests should match these within a few %.**
  - Still to do (you): confirm the Simple Solar scale and north angle, and add more models.

## Sessions

Run each row as a **fresh session**. Each one starts with only `CLAUDE.md` loaded, reads just its own phase above plus the `claude/phase*-summary.md` files of the rows it depends on, and ends with its commit plus a phase summary in `claude/` (see the Rules in `CLAUDE.md`). Sessions on the same row group can run in parallel, because they touch different files.

| # | Session | Prompt to paste | Depends on | Status / notes for next session |
|---|---------|-----------------|-----------|------|
| 1 | GUI mock-up | "Do phase M of claude/solar-plan.md" | – | Done. `components/solar/SolarMode.tsx` owns all solar UI state (site, month/hour, panel types, surfaces) and emits a `SolarSunLight` {direction, altitudeDeg}; the viewport applies it via `solarLighting.ts` (key light = sun, restores on exit). Only `lib/solar/mockData.ts` is fake: swap `mockSunPosition`/`mockDayLength`/`mockSunPath` for the engine in phase 3 and the yield/surface/panel mocks in phases 4–5. Site is component state only (phase 2 persists it). |
| 2a | Geometry split | "Do phase 0, geometry split only" | – | Done. `@/lib/shapeGeometry`: `buildShapeWorldGeometry(shape)` gives a fresh non-indexed position+normal geometry in world units (groups merged, taper and mirror applied, hidden children skipped); `buildShapeGeometry` is the same in shape-local space. The viewport uses `shapeGeometrySource` + `prepareShapeGeometry` with its own cache. |
| 2b | 1:100 scale | "Do phase 0, 1:100 scale option only" | – | Done. Metric option `"1:100 (architectural, m)"` in `lib/measurementUnits.ts` (label m, `millimetersPerUnit: 10`). Real metres = model mm ÷ 10 = `mm / lengthDisplayUnit(workspace).millimetersPerUnit`; use that, not a separate site setting. Legacy `"1:100 (meters)"` still maps to 1:1000. |
| 2c | Solar engine | "Do phase 1 (lib/solar engine + tests)" | – | Done. Import from `@/lib/solar`. Flow: `fetchNasaPowerClimate` (cache the plain-JSON `MonthlyClimate` in the project; `climateMatchesSite`) or `clearSkyClimate` → `yearSkySamples` → `pvYield(samples, {tiltDeg, azimuthDeg}, {kWp}, {beamVisible, skyViewFactor})` for shading; `planeIrradiationByMonth` for the heat map. Azimuth is clockwise from true north; `sunDirectionENU` gives x=E,y=N,z=up. Isotropic sky is default (Hay-Davies optional, overshoots UK winter). Vs PVGIS: H(i)_y within 3 %, E_y 1–5 % high. |
| 3 | Site settings | "Do phase 2" | 1 | Done. `SolarSite` + `normalizeSolarSite`/`patchSolarSite`/`timeZoneOptions` in `lib/solar/site.ts`; stored as optional `workspace.site` (omitted when unset, so `.skf` round-trips via `editor.workspace` with no version bump). Read it as `workspace.site ?? DEFAULT_SOLAR_SITE`. SolarMode writes edits through the editor's `updateProjectWorkspaceSettings`; settings modal has a "Site" section. Fixed a viewport bug that dropped every other workspace edit (`workspaceHydrationPendingFingerprint`). A SketchForge tab still running older code will strip `site` from the shared project list, so reload every open tab when testing. |
| 4 | Real sun view | "Do phase 3: replace the mock sun/time bar with the engine" | 1, 2c, 3 | Done. `lib/solar/sunView.ts`: `sunAtClock(site, year, month0, clockHour)`, `sunriseSunset` (−0.833°, polar day/night → 0–24 / 12–12), `sunPathForMonth`, `sunDirectionScene(sun, northAngleDeg)`; all on the 15th of the month in the site time zone (DST-aware, matches published London times ±4 min). `mockData.ts` now only holds panels/surfaces/yield. In solar mode the workplane base catches shadows even with "show shadows" off (`applySolarToWorkplane` hook at the end of `rebuildWorkplane`). |
| 5 | Planar faces | "Do phase 4, planarFaces.ts + tests only" | 2a | Done. `findPlanarFaces(positions, {metresPerUnit, northAngleDeg})` takes the `position` array of `buildShapeWorldGeometry(shape)` and region-grows triangles (shared corner, normal within 3°, on plane within 0.2 % of mesh size) into faces, largest first, with `triangles` (indices into the input, for vertex colours), normal/offset/centroid/bounds, `areaM2`, `tiltDeg`, `azimuthDeg` (true north, same convention as `sunDirectionScene`). `findRoofFaces` = tilt ≤ 75°, ≥ 1 m², minus faces buried inside another overlapping solid (`isFaceBuried`, brute-force rays; fine for one model, use BVH in the worker). Simple Solar → 9 roof faces in ~30 ms; manifest `roofFaceCount` = 9 (confirmed by the user). |
| 6 | Shading + heat map | "Do phase 4, shading worker + heat map" | 4, 5 | Done. `analyseRoofShading(positions, yearSkySamples(climate), {metresPerUnit, northAngleDeg, cellSizeM})` in `lib/solar/shading.ts` (own pure BVH in `rayScene.ts`, not three-mesh-bvh, so it runs in tests and the worker): grid per roof face, a shadow ray per sun sample + ~64 cosine-weighted sky rays per point → `cellMonthly` kWh/m², face `monthly`/`unshadedMonthly`/`shadingLossPct`/`skyViewFactor`; equals `planeIrradiationByMonth` when unshaded. Runs in `workers/solarShading.worker.ts` via `useSolarShading`; Simple Solar at 0.25 m / 15 min = 3.5 M rays, 1.3 s. Heat map = one texture per face (`heatMapPixels`) drawn over the face's own triangles (`components/solar/solarHeatMap.ts`, `solarHeatMap` viewport prop), not vertex colours; selected face gets a 3 px outline. Sidebar surfaces are now real (`lib/solar/surfaces.ts`: `SolarSurface` = MockSurface + faceId, enabled, monthly figures; panel choices survive re-runs) with a monthly kWh/m² chart + table and CSV. Climate: NASA POWER fetched per session (memory cache, clear-sky fallback); not yet saved in the project. Selecting faces is from the sidebar only (no viewport click yet). The yield section is still the mock. Scale comes from `metresPerModelUnit(lengthDisplayUnit(workspace))`: the Simple Solar project must be at 1:100 or no face reaches 1 m². |
| 7 | Panel library | "Do phase 5, panel types library" | 1, 3 | Done. `@/lib/solar/panelTypes`: `panelLibrary(workspace.panelTypes ?? savedDefaults)` = 3 read-only built-ins + project types; clone/rename/`updatePanelType` (clamped)/`deletePanelType(library, items, id, replacementId?)` (generic over `{panelTypeId}`, so pass placed panels too). Project types saved as optional `workspace.panelTypes` (sibling of `site`, round-trips `.skf`; `[]` = user emptied it); "my defaults" in localStorage seed projects with no key. Placed panels should store only `panelTypeId`; `tempCoefficient` is %/°C, `pvYield` wants `/100`. Surface type choices and counts still aren't persisted. |
| 8 | Place panels + yield | "Do phase 5, Place Panels mode + yield sidebar" | 6, 7 | Done. Panels are `box` shapes with `solarPanel: { panelTypeId }` (no new shape kind; `.skf` keeps the key), left out of the analysed scene. `lib/solar/panelLayout.ts`: face outline in the shading grid's u/v plane, `rectFits`/`panelAt`/`fillRegion` (setback, gap, L-shapes), `panelShape`/`panelPose` (Euler XYZ ↔ basis, matches `shapeObjectMatrix`). `lib/solar/panelYield.ts`: `arrayYield` = `pvYield` per panel orientation × per-month shaded/unshaded ratio of the face cells under the panel; `optimalOrientation`; `arrayYieldCsv`. Place mode: viewport `solarPlace` capture-phase pointer hook → `components/solar/panelPlacer.ts` (click add, drag fill, click remove; preview drawn straight into the scene). Mock data deleted. Not yet: tilt frames on flat roofs, panel-on-panel shading, saving the analysis/climate in the project (closing solar mode drops the analysis). |
| 9 | Site presets | "Do phase 5, tree/fence/chimney presets (+ house helper)" | – | |
| 9b | Save solar work | "Do phase 5, save the analysis, climate and face choices in the project" | 6, 8 | Done. `@/lib/solar/projectData`: optional `workspace.solarClimate` (fetched `MonthlyClimate`, not clear-sky; reused while `climateMatchesSite`) and `workspace.solarAnalysis` = `{inputsKey, analysedAt, northAngleDeg, faces: [{tilt, azimuth, area, enabled, name?}]}`, not the `ShadingResult`. Opening solar mode re-runs a saved analysis (or reuses this tab's result if `analysisInputsKey` matches) and puts choices back via `surfacesFromShading(result, choices, northAngleShift(old, new))`; a changed key shows a "check them" note. Flat faces match on tilt + area only. |
| 9c | Inclined panels | "Do phase 5, inclined panels (session 9c)" | 8, 9b | Done. `@/lib/solar/panelMount`: tilted panels are `wedge` shapes with `solarPanel: {panelTypeId, tiltDeg, facing}` (`facing` = downslope/upslope/east/west, not `hingeEdge`; snapped to ±u/±v); no tilt = the old box. `panelPose` gives the top normal (yield) plus `baseNormal`/`baseCentre` (face matching). `mountSpec` per face (footprint L·cos θ, `rowGapU/V` from `autoRowGap` vs `designSunDirection`, or set by hand); `remountPanelShape` keeps the underside and the panel's own turn; also used for type sync. Placement settings = `workspace.solarPlacement` (+ "my defaults"); editing selected panels (editor `selectedIds` hook) copies into them; "Pick up settings" button. Not yet: panel-on-panel shading; auto gap is 0 for east/west rows (noon sun). |
| 9d | Best angle | "Do phase 5, best angle with shading (session 9d)" | 6, 9c | Done. `@/lib/solar/bestAngle`: `measureExposure(scene, points, months, north)` traces sun visibility per sample and open sky per direction from a few points (selected panels, or ≤64 cells of the selected face); `sweepAngles` → `AngleGrid` (tilt 0–90 × azimuth 0–355, 5° steps, kWh/m² per month, isotropic sky like `shading.ts`); `angleReport` = best for chosen months, 3 % region, per-month best, morning/afternoon split, flat/current, best `mountOptions` on the face. Worker `solarBestAngle.worker.ts` + `useSolarBestAngle`; sidebar "Best angle" section (`BestAngleSection.tsx`, sky-dome chart). Not yet: `arrayYield` still scales by the flat face's monthly shading ratio, so tilted panels' yield ignores which way they face the shade; plane-of-array kWh/m², not AC. |
| 9e | Traced panel shading | "Do phase 5, traced panel shading (session 9e)" | 9c, 9d | Done. `panelYield.ts`: `panelSamplePoints(pose, mpu)` (centre + 4 points at ±30 % of each side on the panel's top, 5 cm up) and `tracedShadingFactors(scene, pose, months, north, mpu)` = per-month shaded ÷ unshaded on the panel's own plane via `measureExposure`/`planeExposure`; `arrayYield(..., { panelShading })` uses them, falling back to the face cells. SolarMode builds one `RayScene` per building version and caches factors per panel pose (~2 ms a panel). `ArrayYield.unshadedCount` added; off-face panels are now shaded too. Not yet: panels shading each other. |

Tips for keeping token use low:
- **One session per row.** Start each with `/clear` or a new session, never by continuing a long one.
- Paste the short prompt only. The session finds everything else through `CLAUDE.md` and the plan.
- Sessions 1, 2a, 2b, 2c and 9 are independent (and 9b is independent of 9). If you run them in parallel, give each its own git worktree.
- Treat session 2c as the base for everything else. It's pure maths, so it's cheap and well tested.
- Use a cheaper model for the mechanical ones (2a, 2b, 9). Keep the stronger model for 1, 6 and 8.
- Ask for a review in its own short session (`/code-review`) after a group lands, not inside the build session.

## Verification
- `npm run typecheck && npm test` passes. Solar engine results are within a few % of PVGIS for a reference site and orientation.
- `npm run dev`: open "Simple Solar" (or build a simple house with a roof), set the site, scrub the sun slider and check the shadows look right, then run the analysis and compare the monthly totals with PVGIS.
- `npm run desktop:dev` works. An older `.skf` file still opens, and a new one round-trips with its site data.
