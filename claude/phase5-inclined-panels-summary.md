# Phase 5 summary: inclined panels (`lib/solar/panelMount.ts`)

Session 9c, committed as `6fd7252` on `stj-dev` (2026-12-11). Panels can now sit on a tilt frame relative to the roof face under them, 0–60°. The top can lean down the roof (steeper than the roof, or toward the equator on a flat roof), up the roof (flatter, or toward the pole), east or west. Tilted panels are drawn as wedges whose sloped top is the module. Their yield uses that top's own tilt and direction. Fill face and drag-fill leave a row gap so one row's shadow at noon on the shortest day doesn't reach the next; you can also set the gap by hand. The Place panels settings (type, orientation, setback, tilt, facing, row gap) are now saved in the project and with "Save to my defaults". Editing selected panels re-mounts them and copies the change into those settings, and "Pick up settings" copies a placed panel's.

## Files

| File | What it does |
| --- | --- |
| `apps/web/src/lib/solar/panelMount.ts` | New. `PanelFacing`, `PanelMount`, `PanelPlacementSettings` (+ `DEFAULT_PANEL_PLACEMENT`, `normalizePanelPlacement`, `samePanelPlacement`, `clampTilt`). Direction: `bearingDirection`, `facingTarget`, `snapToAxis`, `facingAxis`, `axisVector`. Row gap: `designSunDirection` (winter-solstice noon, altitude clamped 10–60°), `autoRowGap`, `mountRise`. Layout: `moduleSides`, `mountSpec` (footprint L·cos θ along the facing axis, `rowGapU/V`). Shapes: `wedgePanelShape`, `mountedPanelShape` (box when untilted), `panelMountOf`, `panelOrientationOf`, `remountPanelShape`, `panelMatchesType`. Pure. |
| `apps/web/src/lib/solar/panelLayout.ts` | `LayoutSpec.rowGapU/rowGapV`; `rectsTooClose` (gap + row gap); `fillRegion` and `panelAt` use them. `PanelPose` gains `baseNormal` and `baseCentre`; for a wedge, `normal` is the sloped top's (mirror X respected). |
| `apps/web/src/lib/solar/panelYield.ts` | `panelFaceIndex` tests the panel's underside (`baseCentre`, `baseNormal`), not its top. |
| `apps/web/src/types/sketchforge.ts`, `lib/workplaneSettings.ts`, `lib/workplaneShapes.ts` | `solarPanel.tiltDeg` / `facing` on the marker, compared in `workplaneShapesEqual`. Optional `workspace.solarPlacement`, normalized and left out when absent. |
| `apps/web/src/components/solar/SolarMode.tsx` | Placement settings read from and written to the workspace (fallback: saved defaults). One `MountSpec` per analysed face (facing and auto gap differ per face). Placing uses `mountedPanelShape`. Type sync uses `remountPanelShape` (so tilted panels resize correctly). Selected panels: `selectionView`, `remountSelected` (also updates the settings), `pickUpSettings`. |
| `apps/web/src/components/solar/SolarSidebar.tsx`, `solar.css` | Placement block: tilt, Faces, "Row gap from the winter sun" checkbox (shows the gap on the selected face) or a gap field. "N selected panels" block with tilt, Faces, orientation and Pick up settings. A small `DraftNumber` input (blur/Enter saves, Escape reverts) now also used for the setback. |
| `apps/web/src/components/solar/panelPlacer.ts` | `PlacerContext.spec` → `specFor(faceIndex)`. |
| `apps/web/src/components/solar/panelTypeDefaults.ts` | `readPlacementDefaults` / `writePlacementDefaults` (`sketchforge.solar.placementDefaults`). |
| `apps/web/src/components/SketchForgeEditor.tsx` | One `// SOLAR:` line: `selectedIds` to `SolarMode`. |
| `docs/SKF_PROJECT_FORMAT.md` | Documents the wedge marker and `solarPlacement`. |
| `tests/unit/solarPanelMount.test.ts`, `skfProject.test.ts` | 14 tests (below), plus `.skf` round-trips of a wedge panel's marker and of `solarPlacement`. |

## How it works

- **Shape.** A wedge rises along its local +X by `height` over `width`. `wedgePanelShape` sets X = −t (t = the facing direction in the face plane), Y = the face normal, width = L·cos θ, height = L·sin θ, depth = the other module side. The base sits at the usual 8 cm standoff. Untilted panels are still the flat box from `panelShape`, so existing projects are unchanged.
- **Facing.** `facingTarget` turns "down the roof" into −v on a pitched face. On a flat face (under 1°) it means toward the equator, via the site's latitude and north angle. East and west are compass bearings. The target is snapped to the nearest of ±u/±v, because rows are axis-aligned in the face plane. On a flat roof at north 0, "down the roof" in London is +Z.
- **Portrait/landscape** means the long side runs up the panel (along the facing direction). For an untilted box it is still the long side up the slope (v), as before.
- **Row gap.** `autoRowGap` projects the high edge's shadow from the design sun onto the face plane: gap = rise · (sun·t) / (sun·n), where rise = L·sin θ. It is zero if the sun is behind the panel or below the face, and at most 10 × rise. It works for pitched faces too. `fillRegion` adds the gap to the pitch along the facing axis. `panelAt` also refuses a single click inside another panel's row gap.
- **Yield.** `panelPose` gives the top's normal, so `pvYield` uses the panel's own tilt and azimuth. Face matching uses the base, so a steep wedge near a ridge still belongs to its own face. Shading is unchanged: the per-month ratio of the face cells under the footprint, sampled at roof level.
- **Re-mounting.** `remountPanelShape` rebuilds a panel around its underside in its own frame (its X in the base plane), so a panel turned by hand stays turned. If the facing is the same, a wedge keeps leaning the way it does. A new facing picks the panel's own axis nearest that direction. Flattening a wedge keeps its long side where it was. Mirrors are dropped (the rotation is rebuilt). Type changes use the same function, guarded by `panelMatchesType`.
- **Sticky settings.** All Place panels fields write `workspace.solarPlacement` through `onSolarDataChange`. Editing the selected panels re-mounts them in one undo step and patches the same fields into the settings. "Pick up settings" copies the first selected panel's type, orientation, tilt and facing. Undo restores shapes, not the settings (they are workspace settings, like the site).

## Simple Solar result

In the dev server (port 3000, the existing Simple Solar project at 1:100, London, NASA POWER, Generic 400 W mono, portrait):

- Tilt 25°, down the roof: the sidebar showed a 2.71 m row gap on Flat roof 1. Check: 1.72 m × sin 25° = 0.73 m rise, and a 15.1° winter-noon sun gives 0.73 / tan 15.1° = 2.70 m.
- Fill face on Flat roof 2 (the tall block, 48.8 m²): 6 panels in 2 rows of 3, raised on the north side and facing south. The array reads 982–1019 kWh/kWp, against 877 for the 11 flat panels in session 8, so fewer panels each making more.
- Selecting one panel and typing 40° re-mounted it in place. The placement tilt followed (40°, gap 4.12 m). Faces → East turned it; Undo put it back. Pick up settings then restored the placement to 40° facing down the roof.
- After a reload, the 6 panels and the placement settings were still there and the yield was the same. I then cleared the test panels and set the tilt back to 0.

## Decisions

- **Tilt lives on the placed panel, not the panel type** (agreed in the plan). A type is the module from the datasheet; one type can be mounted at any tilt.
- **`facing` instead of the plan's `hingeEdge`.** One setting has to make sense on both pitched and flat faces. "Down the roof (equator on a flat roof)" / up / east / west does; low/high/equator/pole needed two settings. The hinge is the low edge, on the facing side.
- **The normal is read from the wedge's own size**, not from `tiltDeg`. A wedge resized by hand still gives the right yield; `tiltDeg` on the marker is for the UI and re-mounting.
- **Row gap per face.** The facing axis and the shadow geometry depend on the face, so `SolarMode` builds a spec per face. The sidebar shows the gap for the selected face.
- **The re-mount frame is the panel's own**, not the face's grid frame. That keeps hand-turned panels turned and works without an analysis.
- **Row gaps only stop shading if you use Fill face or drag-fill**, and a single click won't land inside a gap. Panels are still left out of the analysed scene, so panels don't shade each other in the yield.

## Checked

- `npm run typecheck` passes. `npm test`: 487 of 488 tests pass. The one failure is `solarFixtures.test.ts`: the untracked `tests/fixtures/solar/models/simple-solar (with panels).skf` isn't listed in `models.json`. That file isn't part of this change.
- `solarPanelMount.test.ts`: settings normalize and round-trip through the workspace; facing on flat roofs (London, Sydney, north turned 90°) and pitched faces; design sun altitude (and the 10° clamp); row gap = rise / tan(altitude) on a flat roof, 0 with the sun behind; untilted = old layout; footprint and row pitch of a fill; the drawn wedge sits over its footprint between the standoff and the high edge, high edge to the north, pose 25° / 180°; on the south slope of a gable, down = pitch + 15°, up = pitch − 15°, both matched to that face near the ridge; **a 25° panel on a flat roof gives `pvYield` at 25° south**; re-mounting box → wedge → east → box keeps the underside and returns the same box; type sync keeps the mount; tilt or facing changes count as shape changes.
- In the app: everything under "Simple Solar result". No console errors from this code. The only errors were one "Unexpected end of input" / ChunkLoadError when I reloaded while the dev server was still recompiling an edit; a second load was clean.
- **Not checked in the app:** placing on a pitched face, landscape tilted panels, a non-zero north angle, `.skf` export/import (unit-tested only), "Save to my defaults" for the placement settings, and the desktop build.

## For later phases

- **Panel-on-panel shading.** The row gap prevents it only at the design sun (winter noon). Wedges could join the ray scene as casters, but not as roof faces.
- **East/west rows.** The winter noon sun is side-on to them, so the auto gap is 0 and the sidebar says to set one by hand. A morning/evening design sun (e.g. 9:00 and 15:00 on the solstice) would fix it.
- **Diagonal facing.** Facing snaps to the face's u/v axes. On a flat roof with the model turned off-grid, "equator" may be up to 45° off south. Rows at any angle would need rotated rectangles in `fillRegion`.
- **Shading is sampled at roof level** under the footprint, so it slightly overstates shading on the raised edge of tall frames.
- **Phase 6 (MCP / strings):** `ArrayYield.groups` is still per face. Mixed tilts on one face are summed into one group, so strings may want per-mount groups.
