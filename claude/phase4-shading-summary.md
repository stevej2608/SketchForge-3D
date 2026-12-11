# Phase 4 summary: shading worker, heat map and monthly kWh/m² (`lib/solar/shading.ts`)

Session 6, committed as `c836ed0` on `stj-dev` (2026-12-11). In solar mode, "Analyse roof" finds the roof faces of every visible shape and works out how much sun each part of each face gets. It raycasts every sun position and a set of sky directions against the whole scene, in a Web Worker. The result is drawn as a heat map over the roof, and each face gets a monthly kWh/m² chart and table in the sidebar. Panel yield (kWh, kWp) is still the mock: that's session 8. Import from `@/lib/solar`.

## Files

| File | What it does |
| --- | --- |
| `apps/web/src/lib/solar/rayScene.ts` | `buildRayScene(positions)` builds a small BVH (median split, 4 triangles per leaf) over a flat triangle soup. `scene.occluded(o, d, maxDistance?)` is an any-hit, two-sided shadow-ray test. Pure TypeScript, no three.js. |
| `apps/web/src/lib/solar/shading.ts` | `analyseRoofShading(positions, months, options, onProgress)` = `findRoofFaces` + `analyseFaces`. Also `buildFaceGrid` (sample grid over a face), `faceAxes`, `skyDirections` (Fibonacci sphere), `sunVectorScene`, `cellValues` (per-cell year or month value) and `valueRange` (one colour scale across faces). |
| `apps/web/src/lib/solar/heatMap.ts` | `heatColour(t)` (blue → teal → green → yellow → red), `heatColourCss`, `heatGradientCss` (legend), and `heatMapPixels(grid, values, min, max)`, which gives the RGBA texture for a face and fills the cells outside the face from their neighbours so edges don't bleed. |
| `apps/web/src/lib/solar/surfaces.ts` | `SolarSurface` (= `MockSurface` + `faceId`, `enabled`, `monthlyKwhM2`, `unshadedMonthlyKwhM2`, `skyViewFactor`). `surfacesFromShading(result, previous, defaultPanelTypeId)` keeps panel type, count and the enabled flag for faces that match a previous run. Also `surfaceName`, `compassPoint`, `surfaceIrradiationCsv`. |
| `apps/web/src/lib/solar/site.ts` | New `metresPerModelUnit(lengthDisplayUnit(workspace))`: 0.1 at 1:100, 0.001 at 1:1 mm. |
| `apps/web/src/workers/solarShading.worker.ts` | Takes `{ id, positions, climate, stepMinutes, options }`, builds the sky samples and runs the analysis. It posts progress (at most every 100 ms), then the result with its typed arrays transferred. |
| `apps/web/src/components/solar/useSolarShading.ts` | Hook around the worker: `run`, `reset`, `fail`, `setLabel`, and `state` (`idle` / `running` with progress / `done` / `error`). A new run or unmount terminates the old worker. |
| `apps/web/src/components/solar/solarHeatMap.ts` | `applySolarHeatMap(scene, heatMap)` replaces a `SolarHeatMap` group on the scene. Each face is a copy of its own triangles lifted 3 cm, with UVs from the face grid and a `DataTexture` of its cells. The selected face gets a 3 px `LineSegments2` outline drawn over everything. |
| `apps/web/src/components/solar/SolarMode.tsx` | Gets the climate, merges the visible solid shapes into one triangle soup, runs the worker, turns the result into surfaces, builds the heat map and sends it up through `onHeatMapChange`. Also tracks whether the result is out of date. |
| `apps/web/src/components/solar/SolarSidebar.tsx` | The "Roof & panels" section now has the Analyse button, progress bar, heat-map toggle (Year / current month), legend, the real face list with a "use for panels" tick box, and a per-face monthly chart (shaded against light unshaded bars) and table. Also a CSV export of kWh/m². |
| `apps/web/src/components/solar/solar.css` | Styles for the above. |
| `apps/web/src/components/SketchForgeEditor.tsx` | `// SOLAR:` hooks: `solarHeatMap` state; passes `shapes` and `onHeatMapChange` to `SolarMode`, and `solarHeatMap` to the viewport. |
| `apps/web/src/components/WorkplaneViewport.tsx` | `// SOLAR:` hooks: `solarHeatMap` prop and an effect that calls `applySolarHeatMap`. |
| `tests/unit/solarShading.test.ts` | 19 tests: BVH against brute force on 500 random rays, axes, sky directions, scale helper, face grids, unshaded result = `planeIrradiationByMonth`, a wall to the south (winter loss > summer, turning north moves the loss), south slope > north slope, progress, Simple Solar, heat-map pixels, surfaces and CSV. |

## How the analysis works

- **Sample points.** Each roof face gets a grid in its own plane (`u` level along the slope, `v` up it), with 0.25 m cells in the app (`cellSizeM`). The cell grows if a face would have more than `maxCellsPerFace` cells (4000 in the app). A cell holds a point if its centre is on one of the face's triangles. Thin slivers that no cell centre lands on still get a point at a triangle centre. Points sit 2 cm off the face so rays don't hit it.
- **Sun.** `yearSkySamples(climate, { stepMinutes: 15 })` gives one representative day per month. For each face, the beam energy of each sample on that plane is worked out once (`planeOfArrayIrradiance` × hours × days). Each point then casts one shadow ray per sample with beam > 0 and adds that energy only if the sun is visible.
- **Sky.** 256 fixed directions over the sphere. A face uses the ones in front of it and above the horizon (about 64), weighted by cos to its normal. The fraction that is open is the point's sky view factor, which scales the sky diffuse. Ground-reflected light is not shaded.
- **Results.** `cellMonthly` (kWh/m² per cell per month), face averages `monthly` and `unshadedMonthly`, `annualKwhM2`, `shadingLossPct` and `skyViewFactor`. With nothing in the way, a face's figures equal `planeIrradiationByMonth` for its plane exactly (tested).

## Simple Solar result

At 1:100, London, NASA POWER climate, 0.25 m cells, 15-minute steps: 3.5 M rays in 1.3 s, in Node and in the browser worker alike. North is −Z (the north angle is still 0).

| Face | Tilt | Facing | Area | kWh/m²/yr | Unshaded | Shading |
| --- | --- | --- | --- | --- | --- | --- |
| Flat roof 1 (low L-shaped extension) | 0° | – | 105.2 m² | 422 | 1073 | 60.7 % |
| Flat roof 2 (top of tall block) | 0° | – | 48.8 m² | 1073 | 1073 | 0.0 % |
| Hip roof, long slope | 22° | N | 35.8 m² | 846 | 846 | 0.0 % |
| Hip roof, long slope | 22° | S | 35.8 m² | 1031 | 1213 | 15.1 % |
| Gable wing | 30° | E | 34.6 m² | 733 | 1018 | 28.0 % |
| Gable wing | 30° | W | 34.6 m² | 723 | 1018 | 28.9 % |
| Flat roof (small) | 0° | – | 18.9 m² | 739 | 1073 | 31.2 % |
| Hip end | 32° | E | 11.4 m² | 1011 | 1011 | 0.0 % |
| Hip end | 32° | W | 11.3 m² | 999 | 1011 | 1.2 % |

## Decisions

- **Own BVH, not `three-mesh-bvh`.** Shadow rays only need "anything in the way?", and a pure version runs unchanged in the worker and in Vitest. It's about 120 lines and is tested against brute force.
- **Texture per face, not vertex colours.** The plan said vertex colours, but STL roof faces are only 2–4 triangles, so vertex colours couldn't show a shadow edge. A texture over the face's own triangles follows the face outline exactly and shows the 0.25 m grid smoothly (linear filtering).
- **One colour scale for all faces**, so faces can be compared. Year view or the time bar's month.
- **The worker gets the climate, not the samples.** It builds the sky samples itself; the main thread only builds the triangle soup.
- **Whole scene as the shadow caster.** Every visible, non-hole shape is merged into one soup, so trees and other buildings shade the roof. The roof faces are found on that same merged soup.
- **Re-running keeps choices.** Faces are matched to the previous surfaces by tilt (±1°), azimuth (±2°) and area (±5 %).
- **Out-of-date warning** when the shapes array, latitude, longitude, north angle or scale changes after an analysis. It doesn't re-run on its own, because a run takes a second or more.
- **Climate:** NASA POWER is fetched once per site per browser session (memory cache, 12 s timeout). If that fails, it falls back to clear skies with a warning that figures read high.
- **Scale fix:** the phase 4 planar faces summary's example used `1 / millimetersPerUnit`, which is right at 1:100 but wrong at 1:1 mm. Use `metresPerModelUnit(lengthDisplayUnit(workspace))`.

## Checked

- `npm run typecheck` and `npm test` pass (58 files, 422 tests).
- In the dev server on Simple Solar: the analysis runs in the worker with progress, then the heat map shows (hot south slopes, cooler roofs beside tall walls). Year/month switching works, the monthly chart and table show, and the selected face's outline is visible. The out-of-date warning appears after a scale change, and there are no console errors.
- The browser's Simple Solar project is at 1:1 mm, so it finds no face of 1 m² or more; the sidebar now says to check the scale. It was switched to 1:100 for testing, then set back.

## For later phases

- **Session 8 (place panels + yield):** use each surface's shading in `pvYield`. The simplest route is a per-face, per-sample beam visibility (average over the face's cells) for `beamVisible`, plus `skyViewFactor`. For a panel layout, average the cells under each panel instead. `cellMonthly` and the grid (`origin`, `u`, `v`, `u0`, `v0`, `cellSize`) map any point on a face to its cell. The yield section and its "shading loss" stat are still the mock.
- **Save the climate** (`MonthlyClimate`, plain JSON) in the project, as the phase 1 notes suggest, so it isn't fetched every session and works offline.
- **Click a face in the viewport** to select or mark it. Heat-map meshes carry `userData.solarFaceId`, but they're on layer 0 and the viewport's raycaster only looks at the shapes layer.
- **Speed:** cost is about cells × (sun samples in front of the face + ~64 sky rays). Larger scenes may want a coarser grid, a 20–30 min step, or progressive refinement.
- **Not modelled:** shading of ground-reflected light, seasonal tree leaves (phase 6), and a site horizon (distant hills or buildings).
- **Not done:** Simple Solar's north angle and scale are still unconfirmed in `models.json`. The 105 m² low flat roof is counted as a roof face; tick it off in the sidebar if it isn't wanted.
