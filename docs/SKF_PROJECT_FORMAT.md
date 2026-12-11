# SketchForge project files (`.skf`)

`.skf` is SketchForge's native, editable project format. It is an additional backup, transfer, and sharing mechanism; IndexedDB autosave remains the normal local persistence system, and STL, OBJ, STEP, and SVG remain geometry exports.

## Architecture decision

SketchForge uses a packaged container (format option B). A `.skf` file is a ZIP archive containing `project.json` and deduplicated files below `assets/`.

This was selected over pure JSON because imported STL/STEP data and exact B-Rep can be large, Base64 would add size and parsing overhead, and an archive lets SketchForge validate and hash each asset independently. The editable model is still JSON and can be inspected by opening `project.json` from the package.

## Version 2 layout

```text
project.skf
├── project.json
└── assets/
    ├── source/          Original imported STL, SVG, or STEP files
    ├── derived-mesh/    Exact caches for baked operations or legacy imports
    ├── brep/            Exact STEP/B-Rep payloads
    ├── image/           Deduplicated sketch/reference images
    └── display-edges/   Shared CAD display-edge arrays (JSON)
```

`project.json` contains these top-level sections:

- `schema`, `formatVersion`, `minimumReaderVersion`, and `createdWithVersion`
- `metadata`: project name, source project ID, units, and timestamps
- `assets`: path, type, byte length, SHA-256, source format, and media type
- `states`: explicit root node IDs and editable object graphs for the active scene and undo/redo states
- `history`: ordered state references, selection per state, and current undo/redo index
- `sketches`: sketch/extrusion indexes
- `features`: supported group, subtraction, intersection, mirror, sketch-extrusion, fillet, and chamfer operations used by the active project
- `groups`: explicit parent/member references and operation type
- `workplanes`: base and selected offset workplanes
- `exactCad`: objects with exact B-Rep or imported STEP sources
- `editor`: workspace dimensions, units, snap grid, and selected workplane elevation

### Optional solar site (`editor.workspace.site`)

`editor.workspace` may carry an optional `site` block for the solar planner:

```json
"site": { "name": "Home", "latitude": 51.5072, "longitude": -0.1276, "timezone": "Europe/London", "northAngleDeg": 0 }
```

- `latitude` (−90 to 90, north positive) and `longitude` (−180 to 180, east positive) are required; without both the block is dropped on import.
- `timezone` is an IANA zone name; an unknown zone falls back to `Europe/London`.
- `northAngleDeg` is the clockwise angle from the model's back (−Z) to true north, wrapped to 0–360.
- The real-world scale is not stored here; it comes from the workspace `scale`.

The block is omitted when no site is set, so projects without one are unchanged and older readers ignore it. It does not change the format version.

### Optional solar panel types (`editor.workspace.panelTypes`)

`editor.workspace` may also carry the project's own panel types for the solar planner. Built-in starter types are never stored.

```json
"panelTypes": [{ "id": "user-mxismy7v", "name": "435 W (installer's quote)", "wattsPeak": 435, "efficiency": 0.218, "width": 1.134, "height": 1.762, "tempCoefficient": -0.3, "colour": "#0d1117", "builtIn": false }]
```

- `id` and a positive `wattsPeak` are required per entry; entries without them, duplicate ids and built-in ids (`builtin-*`) are dropped on import.
- `width` and `height` are metres; `efficiency` is 0–1; `tempCoefficient` is %/°C. Out-of-range numbers are clamped and a bad `colour` falls back to `#1d2b3a`.
- The key is omitted until the project has a library. An empty array means the user deleted every type of their own.

### Optional saved solar work (`editor.workspace.solarClimate`, `editor.workspace.solarAnalysis`)

`solarClimate` is the monthly climate the solar planner fetched for the site (NASA POWER or an imported CSV; a clear-sky stand-in is never stored). It is reused while its latitude and longitude are within 0.05° of the site's.

```json
"solarClimate": { "source": "nasa-power", "latitude": 51.5072, "longitude": -0.1276, "ghiKwhM2Day": [0.84, 1.55, 2.6, 3.95, 4.9, 5.2, 5.05, 4.3, 3.1, 1.85, 1.0, 0.68], "clearSkyGhiKwhM2Day": null, "airTempC": [5.4, 5.6, 7.3, 9.8, 13.0, 16.0, 18.1, 17.9, 15.4, 12.2, 8.5, 6.0], "retrievedAt": "2026-12-11T11:42:05.000Z" }
```

`solarAnalysis` is not the roof shading result itself: the planner re-runs that when the project is opened. It holds a fingerprint of what was analysed (`inputsKey`: scene triangles, site, scale, climate and sampling), the analysis time, the north angle the face directions were worked out with, and the user's choices per roof face:

```json
"solarAnalysis": { "inputsKey": "v1-17424-9cda1d32", "analysedAt": "2026-12-11T11:42:06.765Z", "northAngleDeg": 0, "faces": [{ "tiltDeg": 22.2, "azimuthDeg": 180, "areaM2": 35.8, "enabled": true, "name": "Main south roof" }, { "tiltDeg": 22.2, "azimuthDeg": 0, "areaM2": 35.8, "enabled": false }] }
```

- Faces are matched back by tilt (±1°), azimuth (±2°, after allowing for a changed north angle; ignored on flat faces) and area (±5 %). `name` is present only for faces the user renamed.
- Both keys are omitted until used, the reader drops them if they are malformed, and they don't change the format version.

### Optional Place panels settings (`editor.workspace.solarPlacement`)

What the solar planner gives the next panel placed: panel type, orientation, edge setback (m), tilt on a frame (°, 0–60; 0 = flat on the roof), facing, and the row gap between tilted rows (m, or `null` for the gap worked out from the noon sun on the shortest day).

```json
"solarPlacement": { "panelTypeId": "builtin-400", "orientation": "portrait", "setbackM": 0.3, "tiltDeg": 25, "facing": "downslope", "rowGapM": null }
```

- Out-of-range numbers are clamped and unknown values fall back to the defaults. `panelTypeId` is optional (the library's default type).
- The key is omitted until the user changes a setting. It does not change the format version.

### Optional solar panel marker on objects (`solarPanel`)

A placed solar panel is an ordinary `box` object whose definition also carries `"solarPanel": { "panelTypeId": "builtin-400" }`. Its size, colour and orientation are the box's own fields (`width` × `depth` lie on the roof, `height` is the panel's thickness, `rotationX`/`rotation`/`rotationZ` tilt it); the solar planner resizes and recolours it when its panel type changes. Readers that don't know the key keep it as a plain box. It does not change the format version.

A panel tilted on a frame relative to the roof is a `wedge` object instead, with `"solarPanel": { "panelTypeId": "builtin-400", "tiltDeg": 25, "facing": "downslope" }`. Its base (`width` × `depth`) lies on the roof face; it rises by `height` along its local +X, so its sloped top is the module, leaning back by atan(`height` / `width`) = `tiltDeg` and facing local −X. `facing` is one of `downslope` (steeper than the roof; toward the equator on a flat roof), `upslope`, `east` or `west`. Readers that don't know the key keep it as a plain wedge.

Object nodes keep stable SketchForge object IDs. Groups refer to child node IDs instead of array positions. Fillet/chamfer history refers to explicit “before” nodes. Feature dependencies are explicit and checked for cycles.

Nodes reference display edges through `cadDisplayEdgesAssetId`; the edge version remains in the shape definition. Each distinct edge array is stored once, including references from groups and reversible edge-treatment history. Mesh coordinate arrays, B-Rep strings, and image data URLs are encoded and hashed once per immutable resource. Weak caches and a bounded text cache reuse this work on subsequent saves. Import restores shared mesh and edge objects across undo states. Long node traversals yield to the event loop between batches.

## What is preserved

- All current native shape kinds and their editable parameters
- Position, rotation, dimensions, mirrors, colour, solid/hole role, visibility, and lock state
- Nested groups, boolean operands, subtraction results, and intersection metadata
- Sketch points, lines, Bezier/smooth handles, disjoint profiles, reference images, and extrusion depth
- Imported STL, SVG, and STEP sources, stored once and reused by instances
- Exact imported STEP data, current exact CAD B-Rep, display edges, chamfer/fillet settings, and reversible edge-treatment history
- Undo and redo states according to the export choice: Unlimited, 100, 50, or 30 recent actions. Unlimited means every state still retained by the editor, including available redo states.
- Workspace units, grid/snap settings, dimensions, and active offset workplane
- The optional solar site location (latitude, longitude, time zone, north angle)
- The project's own solar panel types
- The solar climate and the roof-face choices of the last analysis (names and "use for panels" ticks)

Native primitives are regenerated from definitions and do not receive mesh assets. Source-backed STL, SVG, and STEP objects are regenerated from their original asset. Derived mesh assets are written only when the current editor has genuinely baked geometry (for example a boolean or edge treatment), or when an older local project no longer has its original imported source.

## Opening safely

SketchForge inspects ZIP metadata before expansion and validates the entire project before changing local state. It rejects unsafe paths, encrypted or unsupported compression, excessive expansion, malformed shapes/sketches, duplicate IDs, missing assets, hash mismatches, invalid transforms, unknown shape or operation types, cyclic groups/features, and unsupported versions.

Opening a valid `.skf` creates a new local project. It does not overwrite the project that is currently open. The imported project is then saved through the existing dashboard, thumbnail, IndexedDB, history, and editor lifecycle.

Current safety limits are 512 MB compressed, 1 GB expanded, 256 MB per asset, 64 MB for `project.json`, 4,096 archive entries, 100,000 object nodes per state, and 5,001 distinct states. The live editor retains at most 5,000 history entries and 64 MB of serialized history, so Unlimited means all history currently available inside those safety limits.

## Compatibility and migrations

New saves use format version 2 and minimum reader version 2. Older applications reject these files rather than dropping shared display edges. The current reader accepts version 1 packages with inline display edges, interns those resources on import, and writes version 2 on the next save. The importer also contains an explicit migration for the documented version 0 pure-JSON prototype and preserves its object IDs and valid history.

Future schema changes should add a version-to-version migration, run validation after every migration, and never mutate the user's original file.

## Current limitations

- Projects created before source-asset tracking cannot recover the exact original STL/SVG file. Their existing normalized editable mesh is preserved as a deduplicated legacy cache and is identified by the absence of a source asset.
- SketchForge currently bakes the displayed result of booleans and edge treatments. `.skf` preserves the operands, group hierarchy, feature metadata, reversible history, exact B-Rep where available, and a derived-result cache; it does not add a new live parametric feature editor that the application does not yet have.
- The current workplane system stores a base plane plus numeric offset. It does not expose persistent associative face-workplane references, so `.skf` cannot preserve an association that the editor itself does not model.
- Geometric sketch constraints and dimensions are not yet part of SketchForge's sketch data model. Existing points, segments, curve handles, profiles, and extrusion depth are preserved exactly.
- Camera position is intentionally omitted because the current project persistence system does not own it. It can be added as optional editor state in a compatible future version.
- OBJ is currently an export format, not an import format. An OBJ source-asset record is reserved in the schema for future import support.
