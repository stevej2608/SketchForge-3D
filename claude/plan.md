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

What SketchForge won't have is the auto-generated city/terrain model. You'll model your own building and nearby obstructions with SketchForge's primitives. For a single-house plan that's fine, and it can be more accurate. Everything else above maps onto the phases below.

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
- Limits are sized for 3D printing: `MAX_CUSTOM_SHAPE_DIMENSION = 2000` and the workplane max is 5000 (`lib/workplaneSettings.ts`). With the meters scale, 1 unit = 1 m, so this is fine for houses, but check it.

**Isolation rule:** put almost all new code in `apps/web/src/lib/solar/` and `apps/web/src/components/solar/`. Keep edits to the large upstream files to small, well-marked hook points. Then you can keep pulling upstream (`Formsmith746/SketchForge-3D`) fixes with few merge conflicts. Add `upstream` as a git remote.

## Phases

### 0. Small enabling refactor
- Move the shape → `THREE.BufferGeometry` builders out of `WorkplaneViewport.tsx` into `lib/shapeGeometry.ts`, so the solar engine can get world-space triangles for any shape without the viewport. You could also offer this to upstream as a PR.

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
- Add an optional `site` block (latitude, longitude, timezone, north offset of the scene) to the project/workspace settings and to the `.skf` schema (`lib/skfProject.ts`, `docs/SKF_PROJECT_FORMAT.md`), staying backward compatible.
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
- For the selected shapes, split their faces into sample points (grouped by face normal).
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
- Optionally add a parametric "house" helper (footprint, floors, roof type and pitch) built from the existing `box` and `roof` primitives, like SunTrace's Build mode.

### 6. Later
- MCP tools such as `solar_analyse`
- Inverter and string modelling
- Tree and neighbour obstruction primitives

## Verification
- `npm run typecheck && npm test` passes. Solar engine results are within a few % of PVGIS for a reference site and orientation.
- `npm run dev`: build a simple house with a roof, set the site, scrub the sun slider and check the shadows look right, then run the analysis and compare the monthly totals with PVGIS.
- `npm run desktop:dev` works. An older `.skf` file still opens, and a new one round-trips with its site data.
