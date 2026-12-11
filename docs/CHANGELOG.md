# Changelog

## 1.0.9+solar.2 (solar fork)

- Dragging the view cube now orbits the camera. Clicking a face still snaps to that view.

## 1.0.9+solar.1 (solar fork)

Solar fork release, built on upstream 1.0.9 plus the upstream changes under Unreleased below. The `+solar.N` suffix is ignored by the update checker, so upstream releases still show as updates.

- Added a solar planner: site location, timezone and north alignment saved in the project and `.skf`, with a compass rose on the grid.
- Added a sun view with a time bar and sun path driven by a real sun-position, irradiance and climate engine.
- Roof faces are found automatically from the model, can be renamed or turned off, and get a shading heat map and monthly kWh/m².
- Added a panel type library (clone, rename, edit, delete) and a Place Panels mode with a yield sidebar and CSV export.
- Panels can be inclined on a tilt frame with row spacing, and remember their placement settings.
- Added a best-angle search that includes shading, for a season or chosen months, with a morning/afternoon split.
- Panel yield traces shading from each panel's own surface and plane.
- Solar analysis, climate and face choices are saved in the project and `.skf`.
- Added a "1:100 (architectural, m)" scale option.
- Reopening a shared project reuses its existing local copy instead of adding a new copy to Home each time.
- Fixed workspace settings dropping every other edit.

## Unreleased

- Arrow-key holds (including Ctrl/Cmd+arrow elevation changes) now finish as one undo step and one save on release. Separate taps remain separate undo steps.
- Reduced autosave work after transforms by sharing CAD display edges across undo states and reusing immutable mesh, B-Rep, and image encoding.
- Added `.skf` format 2 shared display-edge assets, with continued reading of format 1 packages and legacy JSON projects. New saves require the updated reader.

## 1.0.9

- Corrected Top and Bottom camera views so they align exactly with the vertical axis in both perspective and orthographic projection.
- Added Ctrl/Cmd + right-button panning in Sketch mode while preserving middle-button panning.

## 1.0.8

- Duplicated objects now stay in the exact position of their source instead of receiving an automatic offset.
- Added geometry shortcuts: `R` rotates selected objects by 45 degrees and `Shift+R` rotates them by 22.5 degrees around the active workplane normal.
- Corrected rotation controls so objects turn in the direction indicated by the pointer on every rotation plane.
- Kept selection outlines, resize anchors, and height controls stable during close zoom while naturally hiding controls that leave the viewport.
- Kept object faces visible from inside the object and hid rotation controls while the camera is inside the selection.

## 1.0.7

- Raised the supported `project.json` size in `.skf` packages from 32 MiB to 64 MiB and compacted new project exports without removing editable data.
- Reused decoded derived-mesh data across restored history states to reduce memory pressure when opening large `.skf` projects.
- Prevented workspace-only changes from advancing the persisted shape revision and replacing newer live objects with an older snapshot.

## 1.0.6

- Fixed dense STL imports failing with `Invalid string length` while creating their initial undo-history fingerprint.
- Streamed large numeric mesh arrays into deterministic hashes instead of converting millions of coordinates to one oversized JSON string.

## 1.0.5

- Made the rotation handles larger and aligned their arrow glyphs with the model faces as the camera moves, including stable behavior on long objects.
- Positioned the lower rotation handle consistently at the model base and corrected its visual and drag directions.
- Added an optional **Select before moving** workspace setting so the first click selects an object without immediately dragging it.

## 1.0.4

- Fixed imported STL objects briefly appearing and then vanishing when a stale IndexedDB project read completed after the import.
- Prevented older persisted project data from overwriting newer live editor state during asynchronous project hydration.

## 0.1.0

- Initial open-source alpha.
- Browser-based 3D workspace with primitive shape editing.
- STL import and STL/OBJ export.
- Grouping and hole subtraction workflows.
- Local project dashboard with generated thumbnails.
