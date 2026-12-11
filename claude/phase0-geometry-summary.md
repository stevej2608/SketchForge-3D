# Phase 0 summary: geometry split (`lib/shapeGeometry.ts`)

Session 2a, committed as `c233096` on `stj-dev` (2026-12-11). This is a refactor, and the app should look and behave exactly as before. Import it from `@/lib/shapeGeometry`.

## Files

| File | What it does |
| --- | --- |
| `apps/web/src/lib/shapeGeometry.ts` | The shape → `THREE.BufferGeometry` builders that used to be private in the viewport: `createRoofGeometry`, `createWedgeGeometry`, `createPyramidGeometry`, `createTorusGeometry`, `createHollowCylinderGeometry`, `createRoundRoofGeometry`, `createHalfSphereGeometry`, `createTextGeometry`, `putGeometryOnBase` and `taperGeometryForShape`. Also the imported-mesh cache (`getImportedMeshCache`, `getImportedMeshGeometry`, `getPreservedImportedMeshGeometry`) and the text fonts (`textFonts`). New: `shapeGeometrySource`, `prepareShapeGeometry`, `shapeObjectMatrix`, `buildShapeGeometry` and `buildShapeWorldGeometry`. |
| `apps/web/src/components/WorkplaneViewport.tsx` | Down about 450 lines. In `createShapeObject`, the `switch (shape.kind)` is now one call to `shapeGeometrySource`. Materials, edges, the image-plate texture, grouped-shape objects and the shared geometry and material caches all stay in the viewport. |
| `tests/unit/shapeGeometry.test.ts` | 37 tests. |

## Two ways in

- **The viewport** calls `shapeGeometrySource(shape)` → `{ build, shared, scale? }`.
  - When `shared` is true, `build()` makes new geometry, which the viewport caches under `shapeGeometrySignature(shape)`.
  - When `shared` is false (imported meshes), `build()` returns geometry that is already cached. Never change it in place.
  - `scale` is the mesh scale for unit primitives (a plain box, cylinder, sphere or polygon) and for imported meshes.

  `addMesh` then calls `prepareShapeGeometry`, which puts the geometry on its base and applies the taper.
- **Solar and other code that runs without a viewport** calls `buildShapeWorldGeometry(shape)`. You own the result, so `dispose()` it when you're done.

## Conventions

- **Output:** the result has no index (every three vertices make one triangle) and only two attributes, `position` and `normal`. Faces point outwards. Mirroring would flip the triangle winding, so the code swaps the corners back.
- **Shape-local space** (`buildShapeGeometry`): centred on the shape, with y from −height/2 to +height/2. This is the same frame as the viewport's shape `Group`.
- **World space** (`buildShapeWorldGeometry`): `shapeObjectMatrix(shape)` applied to the shape-local result. The centre is at `(x, elevation + height/2, z)`, the rotation is XYZ Euler in degrees (`rotationX`, `rotation`, `rotationZ`), and mirroring uses scale −1. The scene is **y-up**, in model units (mm). It is not the solar engine's ENU frame (x = east, y = north, z = up), and phase 2/3's north offset will do that conversion.
- **Grouped shapes:** hidden children are left out. The visible children are merged, tapered within the group's bounds, then scaled to fit the group's width, height and depth, as the viewport does. A shape with both `groupedShapes` and `importedMesh` is built from the imported mesh.

## Typical use

```ts
import { buildShapeWorldGeometry } from "@/lib/shapeGeometry";

const geometry = buildShapeWorldGeometry(shape);
const position = geometry.getAttribute("position"); // three vertices per triangle, world units
const normal = geometry.getAttribute("normal");
// ... group triangles into roof faces (phase 4, planarFaces.ts)
geometry.dispose();
```

## Decisions

- **Only the geometry block moved.** Each line taken out of the 8k-line viewport is a line that can conflict when upstream changes are merged in, so `createShapeObject` and `applyGroupedContentTaper` stay where they were. The split is self-contained enough to offer upstream as a PR.
- **`buildShapeGeometry` doesn't use the viewport's cache.** Solar analysis wants geometry it can change and dispose freely. It still uses the imported-mesh cache, but clones the result first.
- **Text keeps no UVs.** `buildShapeGeometry` keeps only `position` and `normal`, so grouped shapes merge cleanly. The viewport still gets the full `TextGeometry`.

## Checked

- `npm run typecheck` and `npm test` pass (375 tests).
- A box, text, a pyramid and a half sphere drew normally in the dev server, with no console errors.

## For later phases

- **Phase 4 (`planarFaces.ts`):** start from `buildShapeWorldGeometry` for each solid (non-hole, visible) shape, and group its triangles by normal and plane. Faces that come from the stored normals of curved shapes (sphere, round roof) are smooth-shaded, so group them using each triangle's own face normal, not the vertex normals.
- **Phase 4 (shading worker):** the output is plain typed arrays, so `position.array` can be posted to a worker as it is.
- **Not done:** holes aren't subtracted (there's no CSG here), so callers should skip `shape.hole`. Edge-treatment (CAD) shapes are built from their stored mesh, just as the viewport draws them.
