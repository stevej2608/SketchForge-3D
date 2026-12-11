# Phase 4 summary: planar faces (`lib/solar/planarFaces.ts`)

Session 5, committed as `ba61d1a` and `7d2dfb6` on `stj-dev` (2026-12-11). Any shape's world-space mesh, imported STL included, can now be split into flat faces. Each face comes with its tilt, azimuth and area in m². There's no UI yet: clicking a face, the shading worker and the heat map are session 6. Import from `@/lib/solar` (or `@/lib/solar/planarFaces`).

## Files

| File | What it does |
| --- | --- |
| `apps/web/src/lib/solar/planarFaces.ts` | `findPlanarFaces(positions, options)` groups triangles into planar faces, largest first. `roofFaces(faces, options)` keeps the ones a panel could go on. `findRoofFaces(positions, options)` does both and drops buried faces. `isFaceBuried(positions, face)` tells whether a face lies inside another solid. `normalOrientation(normal, northAngleDeg)` turns a scene normal into tilt + azimuth. Pure TypeScript with no three.js, so it can run in a worker. |
| `apps/web/src/lib/solar/index.ts` | Re-exports `planarFaces`. |
| `tests/unit/solarPlanarFaces.test.ts` | 16 tests: orientation and north angle, boxes, a gable roof, separate patches on the same plane, a noisy finely meshed plane, zero-area triangles, `minAreaM2`, roof filtering, buried and partly covered faces, and the Simple Solar fixture. |
| `tests/unit/solarFixtures.test.ts` | Now checks `expect.roofFaceCount` with `findRoofFaces` when it isn't null. |
| `tests/fixtures/solar/models/models.json` | Simple Solar `roofFaceCount` set to 9 (confirmed by the user). |

## What a face holds

| Field | Meaning |
| --- | --- |
| `id` | 0-based, largest first. Renumbered by `findRoofFaces`. |
| `triangles` | Indices of the input triangles (triangle `t` = `positions[t*9 … t*9+8]`). Use these to colour vertices for the heat map. |
| `normal`, `offset` | Area-weighted unit normal (outward, from the winding) and plane offset: `normal · p ≈ offset`. |
| `centroid`, `min`, `max` | Area-weighted centre and bounding box, in model units. |
| `areaUnits2`, `areaM2` | Area in model units² and in m² (`× metresPerUnit²`). |
| `tiltDeg` | 0 = flat facing up, 90 = wall, 180 = facing down. |
| `azimuthDeg` | The direction the face looks, clockwise from true north (180 = south). Faces within 0.01° of flat get 180. |

## How the grouping works

- **Region growing.** Triangles are taken biggest first as seeds. A neighbour joins the face when:
  - it shares a corner with a triangle already in the face (corners are welded by position, so STL soups and T-junctions still connect),
  - its normal is within `angleToleranceDeg` (default 3°) of the face's running normal,
  - and all three of its corners are within `offsetTolerance` of the face's plane (default 0.2 % of the mesh diagonal).
- **Connected, not just coplanar.** Two separate patches on the same plane, such as two flat roofs at the same height, stay as two faces. That matches how a person would count them.
- **Face normals, not vertex normals.** Normals come from each triangle's winding, so smooth-shaded curved shapes don't fool it.
- **Zero-area triangles** are left out of every face.

## Roof faces

- `roofFaces` defaults: `maxTiltDeg` 75, `minAreaM2` 1, and an optional `minTopY` to skip ground-level faces.
- **Buried faces.** Overlapping solids in one mesh leave hidden faces behind; Simple Solar has a box top under each pitched roof. `isFaceBuried` casts a ray along the face normal from the centres of up to 12 of the face's biggest triangles. The face is buried only if, from every sample, the first surface hit is seen from behind (the sample is inside a solid). A face that is only partly covered is kept.
- The ray test is brute force (samples × all triangles). It takes about 14 ms on Simple Solar, so it's only run on roof candidates.

## Typical use

```ts
import { buildShapeWorldGeometry } from "@/lib/shapeGeometry";
import { DEFAULT_SOLAR_SITE, findRoofFaces } from "@/lib/solar";
import { lengthDisplayUnit } from "@/lib/measurementUnits";

const site = workspace.site ?? DEFAULT_SOLAR_SITE;
const metresPerUnit = 1 / lengthDisplayUnit(workspace).millimetersPerUnit; // 1:100 → 0.1
const geometry = buildShapeWorldGeometry(shape);
const roofs = findRoofFaces(geometry.getAttribute("position").array, {
  metresPerUnit,
  northAngleDeg: site.northAngleDeg,
});
// roofs[0] → { tiltDeg: 22.2, azimuthDeg: 180, areaM2: 35.8, triangles: [...], ... }
geometry.dispose();
```

## Simple Solar result

5,808 triangles → 1,813 planar faces in about 17 ms, then 9 roof faces (about 30 ms in total). The directions below take −Z as north, because the model's north angle isn't set yet.

| Roof | Faces | Tilt | Facing | Area each |
| --- | --- | --- | --- | --- |
| Hip roof, main house | 2 long slopes | 22.2° | N / S | 35.8 m² |
| 〃 | 2 hip ends | 32.1° | E / W | 11.3 m² |
| Gable roof, wing | 2 slopes | 30.1° | E / W | 34.6 m² |
| Flat roofs | 3 | 0° | – | 105 m² (2.9 m up), 49 m² (7.1 m up), 19 m² (2.1 m up) |

Two box tops (at 5.2 m and 6.4 m) are found as planar faces but are dropped as buried under the gable and hip roofs.

## Decisions

- **Takes a flat position array, not a `BufferGeometry`.** This keeps it free of three.js, so the session 6 worker can take `position.array` as it is.
- **One shape at a time.** The caller loops over shapes. Faces from different shapes are never merged. Pass the whole scene's triangles (all shapes concatenated) to `isFaceBuried` if a face can be buried by another shape.
- **Corner adjacency rather than edge adjacency.** CAD and STL meshes often have T-junctions where edges don't match, and shared corners still connect them. Across a ridge the normal test keeps the slopes apart.
- **`roofFaceCount` is the result after buried faces are dropped,** because a person wouldn't count a hidden box top.

## Checked

- `npm run typecheck` and `npm test` pass (57 files, 403 tests).
- Not checked in the dev server: there's no UI for faces yet.

## For later phases

- **Session 6 (shading + heat map):** build the scene BVH once and swap `isFaceBuried`'s brute-force loop for it if more than one model, or bigger meshes, make it slow. Spread sample points over each face's `triangles` (weighted by area), and use `tiltDeg`/`azimuthDeg` with `planeIrradiationByMonth`. Use `northAngleDeg` from the site so azimuths are true.
- **Skip `shape.hole` and hidden shapes** before calling it. There's no CSG, so holes aren't subtracted.
- **Curved roofs** (round roof, half sphere) break into many small faces, one per facet band. Most will fall under `minAreaM2`. If curved roofs matter, merge them by a looser angle tolerance or treat the whole shape as one surface.
- **Not done:** Simple Solar's north angle and scale are still unconfirmed in `models.json`.
