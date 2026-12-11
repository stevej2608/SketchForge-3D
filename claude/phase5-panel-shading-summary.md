# Phase 5 summary: traced panel shading (`tracedShadingFactors`)

Session 9e, committed as `0be1844` on `stj-dev` (2026-12-11). Each placed panel's shading is now traced from its own top surface and worked out for its own tilt and direction. Before this, every panel took the shading ratio of the flat roof cells under it, so a tilted panel facing away from the shade lost as much as one facing into it. Panels off the analysed faces are now shaded too, where they used to count as unshaded. The yield, the array table, the chart and the CSV all use the traced figures.

## Files

| File | What it does |
| --- | --- |
| `apps/web/src/lib/solar/panelYield.ts` | `PANEL_SHADING_LIFT_M` (0.05 m). `panelSamplePoints(pose, metresPerUnit)`: 5 points on the panel's top. `tracedShadingFactors(scene, pose, months, north, metresPerUnit)`: per-month shaded ÷ unshaded. `ArrayYieldOptions.panelShading` (factors by panel id), with the face cells as the fallback. `ArrayYield.unshadedCount`. |
| `apps/web/src/components/solar/SolarMode.tsx` | One `RayScene` per building version (the scene-version counter moved up from the best-angle block). Factors cached per panel pose and passed to `arrayYield`. |
| `apps/web/src/components/solar/SolarSidebar.tsx` | Yield notes: "counts as unshaded" only for panels that really are. Off-face panels are "listed by their own angle". The footer says shading is traced from each panel. |
| `tests/unit/solarPanelShading.test.ts` | 3 tests (below). |

## How it works

- **Points.** The panel's centre plus four points at ±30 % of its width and depth, on its top plane, 5 cm up. For a wedge they follow the sloped top. The step along each in-plane axis is scaled so it covers the same part of the footprint. A wedge's sloped top passes through its bounding-box centre, which `panelPose` gives as `centre`.
- **Factors.** `measureExposure` (session 9d) traces sun visibility per sample and open sky per direction from those points, with 256 sky rays (128 above the horizon). `planeExposure` then gives the shaded and unshaded irradiation on the panel's own plane per month, and the ratio scales the panel's unshaded `pvYield` per month, as the face-cell ratio did before. It's the same isotropic model as the heat map.
- **Cost and caching.** About 3,000 rays a panel, 1.9 ms each on the fixture. `SolarMode` builds the BVH once per building version (`sameItems` on the non-panel shapes, so adding panels doesn't rebuild it). It caches factors by the panel's centre, normal and size, so moving or re-mounting one panel re-traces only that panel. The cache is cleared when the building, north angle, scale, site or climate changes.
- **No analysis needed** for shading. The analysis still provides the faces, used for grouping, placement and the heat map. Without one, panels are grouped by their own angle but are still shaded.

## Simple Solar result

- **Fixture** (`simple-solar-with-panels`, flat panels only, NASA POWER, 15-minute steps): the 9 flat panels make 2,579 kWh traced against 2,547 from the face cells (+1.3 %). Each panel is within 5 %. The traced points sit about 15 cm above the roof against 2 cm for the analysis cells, so they see a little more sky next to walls.
- **East wall test** (a 4 m wall 3 m east of two 30° panels on a flat roof, London clear sky): the face-cell method gave both panels the same 24.2 % loss. Traced, the west-facing panel loses 3.4 % and the east-facing one 42.5 %.
- **In the app** (the user's Simple Solar project, 22 panels): 7,143 kWh a year, 6.6 % shading loss. Flat roof 2 is unshaded, 877 kWh/kWp as before. Roof 4 W loses 18.5 % (the face average is 14.9 %, so these panels sit in its shadier part). There were no console errors.

## Decisions

- **Five points, not the analysis grid.** They catch a shadow edge across a panel at about 2 ms a panel, so it runs on the main thread with no worker or button, and the yield stays live while placing.
- **Kept `rectShadingFactors` as the fallback**, so `arrayYield` stays pure and its old callers and tests behave as before.
- **Points on the top, not the roof.** That's where the light lands on a raised frame. For flat panels it's within a few % of the cells under them.

## Checked

- `npm run typecheck` passes. `npm test`: 503 of 503 pass.
- `solarPanelShading.test.ts`: the points lie on the sloped top 5 cm up, within the footprint. Beside an east wall the west-facing tilt keeps more light than the east-facing one (> 1.3× weighted factor), while the old method rated them within 2 % of each other. On the fixture, flat panels match the face cells within 2 % for the array and 5 % per panel, at under 100 ms a panel (measured 1.9 ms).
- **In the app:** the yield section after reopening solar mode on the saved analysis, the new notes, and no console errors.
- **Not checked in the app:** re-mounting a panel and watching only its figure change, a project with no analysis, and the desktop build.

## For later phases

- **Panel-on-panel shading.** Rows of tilted panels can shade each other in winter. Adding the panels' wedges to `shadowScene` (excluding each panel's own triangles) would cover it.
- **Large models.** Building the BVH on the main thread could hitch on big imported meshes. If so, move it and the tracing into a worker, as `solarShading.worker.ts` does.
