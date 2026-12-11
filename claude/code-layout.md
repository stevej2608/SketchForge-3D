# SketchForge 3D — Code Layout

SketchForge (v1.0.9+solar.2, AGPL-3.0) is a local-first, browser-based 3D CAD-style editor. It is a single
npm package (no workspaces) holding a **Next.js 15 / React 19 / TypeScript** web app, a thin
**Electron** desktop shell, a **Docker** deployment, and an **MCP server** that lets AI agents drive an
open editor tab.

Geometry stack: **Three.js** (rendering), **three-bvh-csg** / **three-mesh-bvh** (live CSG previews and
raycasting), **manifold-3d** (robust mesh booleans), **occt-wasm** (OpenCascade B-Rep kernel for
sketch extrusion, fillet/chamfer, STEP), and **brepjs** (STEP export/import on top of OCCT).

```
SketchForge-3D/
├── apps/
│   ├── web/           Next.js app — almost all of the code (~40k lines TS/TSX)
│   └── desktop/       Electron wrapper (main/preload, dev runner, electron-builder config)
├── scripts/           Build helpers + standalone MCP server
├── deploy/docker/     Dockerfile, compose files, nginx config, container entrypoint
├── tests/             Vitest unit / e2e / perf suites (configs live here too)
├── docs/              CHANGELOG, .skf project format spec, MCP config examples, agent skill, media
├── output/playwright/ Ad-hoc Playwright check scripts (keyboard movement / autosave)
├── .github/           CI, release, Docker and content-deploy workflows; composite build actions
└── package.json       All scripts and dependencies (root of the build)
```

---

## apps/web — the application

```
apps/web/
├── next.config.ts        distDir switch (.next / .next-dev / .next-export), static-export vs.
│                         standalone (Docker) output, brepjs backend aliases
├── public/
│   ├── assets/occt/      occt-wasm JS glue + WASM (staged by scripts/copy-occt-wasm.mjs)
│   ├── assets/challenges/ Tutorial images (nameplate, key-tag)
│   └── manifold.{js,wasm}
└── src/
    ├── app/              Next.js App Router: page, layout, global CSS, API routes
    ├── components/       React UI (editor, 3D viewport, 2D sketcher, panels)
    ├── lib/              Framework-free logic: geometry, import/export, persistence, settings
    ├── workers/          Web Workers running the OCCT kernel off the main thread
    ├── generated/        Inlined Manifold module source + WASM as base64
    └── types/            Shared domain types (sketchforge.ts) and desktop bridge typings
```

### `src/app/`

| File | Role |
| --- | --- |
| `page.tsx` (~2.2k lines) | `Home` — the **project dashboard**: lists/creates/renames/deletes projects in IndexedDB, imports STL/OBJ/SVG/.skf files, theme selection, challenges tab, app-update checks. Opens `SketchForgeEditor` for the active project. |
| `layout.tsx`, `globals.css` | Root layout and Tailwind v4 styles. |
| `api/shared-projects/route.ts` | List / upload / delete `.skf` packages + thumbnails in a server folder (`SKETCHFORGE_SHARED_PROJECTS_DIR`) — classroom/FabLab sharing. |
| `api/project-thumbnail/route.ts` | Store/fetch/delete project thumbnail PNGs. |
| `api/app-update/route.ts` | Self-update check/apply for server installs. |
| `api/local-download/route.ts` | Local-only helper for saving downloads to disk. |
| `api/codex-screenshot/route.ts` | Local-only, same-origin endpoint for saving editor screenshots (agent/debug tooling). |
| `api/sketchforge-mcp/route.ts` | Command relay between the MCP server and open editor tabs (backed by `lib/sketchforgeMcpStore.ts`). |

API routes are unavailable in the static export build (`npm run export`), which is used for the desktop app.

### `src/components/`

| File | Role |
| --- | --- |
| `SketchForgeEditor.tsx` (~10.4k lines) | **The editor core.** Owns scene state (`WorkplaneShape[]`), selection, undo/redo history, autosave, grouping/CSG baking via Manifold and three-bvh-csg, text/gear/primitive geometry creation, import helpers (`importedShapeFromStl/Obj/Svg`), exports (STL/OBJ/STEP/SVG/.skf), thumbnail generation, MCP command handling, and spawning both workers. Switches between the 3D workplane and the 2D sketch workspace. |
| `WorkplaneViewport.tsx` (~8k lines) | The **Three.js 3D viewport**: renderer, cameras (perspective/ortho, `O` toggle), OrbitControls, grid, picking, drag/resize/rotate handles, outlines, align/mirror tools, measurement, and hosting of the inspector/tutorial/settings panels. |
| `SketchWorkspace.tsx` | **2D sketch editor**: line/bezier/smooth/primitive tools, select/refine/erase/measure, constraints-ish locking, pan/zoom; produces sketch profiles for extrusion or revolve. |
| `SketchRevolvePreview.tsx` | Small live preview of a revolved sketch profile. |
| `icons.tsx` | Custom SVG icons (alongside lucide-react). |
| `official/ChallengesDashboard.tsx` | Guided "challenge" tutorial picker on the dashboard. |
| `workplane/ShapeInspector.tsx` | Selected-shape property panel; also exports `SnapGridControl`. |
| `workplane/TransformOverlay.tsx` + `transformOverlayTypes.ts` | On-canvas transform handles and their pure helper logic. |
| `workplane/EdgeModifierPanel.tsx` | Fillet/chamfer edge selection & parameters UI. |
| `workplane/MoveDimensionOverlay.tsx` | Dimension lines/inputs shown while moving shapes. |
| `workplane/ActionOverlays.tsx` | Align and mirror overlays. |
| `workplane/WorkspaceSettingsModal.tsx` | Workplane size, units, snap, display settings. |
| `workplane/NameplateTutorialPanel.tsx`, `KeyTagTutorialPanel.tsx` | Step-by-step challenge tutorials. |

### `src/lib/` (pure, mostly unit-tested modules)

Grouped by concern (each has a matching `tests/unit/<name>.test.ts` in most cases):

- **Project format & persistence**
  - `skfProject.ts` — the `.skf` zip package format (schema v2; see `docs/SKF_PROJECT_FORMAT.md`): export, import, inspect, limits.
  - `projectShapePersistence.ts`, `projectAssets.ts` — hydrate shapes and dedupe/attach imported source assets.
  - `projectThumbnail.ts` — thumbnail sizing and change detection.
  - `editorHistory.ts`, `edgeTreatmentHistory.ts` — undo/redo snapshots, fingerprints, bounded export.
  - `localIds.ts`, `exportNames.ts`.
- **Import / export**
  - `stlImport.ts`, `stlExport.ts`, `objImport.ts`, `objExport.ts`, `svgImport.ts`, `svgExport.ts`
  - `stepImport.ts`, `stepExport.ts` + `brepKernel.ts` (lazy brepjs/OCCT loader)
  - `importExtensions.ts`, `meshCoordinates.ts`
- **CAD modifiers (fillet/chamfer via OCCT)**
  - `cadModifierTypes.ts` (worker request/response types), `cadModifierRuntime.ts` (runtime base path `/occt`, timeouts, WASM-fault detection), `cadModifierGroups.ts`, `cadBakeMetadata.ts` (B-Rep transforms for baked shapes).
- **Sketching**
  - `sketchCadTypes.ts`, `sketchCadProfile.ts` (region building for extrusion), `sketchProfileValidation.ts`, `sketchPointRefinement.ts`, `sketchPointerControls.ts`, `sketchPlacement.ts`, `sketchRotation.ts`, `sketchRevolve.ts`.
- **Shapes & geometry**
  - `shapeCatalog.ts` (primitive library), `workplaneShapes.ts` (sizing/taper/mirror helpers), `gearGeometry.ts`, `sphereTessellation.ts`, `regularPolygonFootprint.ts`, `geometryRotation.ts`.
- **Workplane interaction & settings**
  - `workplaneSettings.ts`, `workplaneGrid.ts`, `gridSnap.ts`, `placementWorkplane.ts`, `keyboardMovement.ts`, `moveDimensionLines.ts`, `measurementUnits.ts`.
- **App-level**
  - `appTheme.ts`, `appUpdates.ts`, `challenges.ts`, `utils.ts` (`cn` helper).
- **MCP bridge**
  - `sketchforgeMcpProtocol.ts` (command/result types), `sketchforgeMcpStore.ts` (in-memory server-side editor registry and command queue).

### `src/workers/`

Both are module workers created from `SketchForgeEditor.tsx` with `new Worker(new URL(...))`. They load
the OCCT kernel via a `webpackIgnore` dynamic import from the staged `/occt/` assets (Emscripten glue
can't be bundled).

- `sketchCad.worker.ts` — builds solids from 2D sketch profiles (extrude).
- `cadModifier.worker.ts` — applies fillet/chamfer edge treatments and returns meshes + display edges.

### `src/generated/`

`manifoldModuleSource.ts` and `manifoldWasmBase64.ts` inline the Manifold Emscripten module and WASM
so CSG works without fetching separate files (important for static/desktop builds). Treat as build
artifacts — don't edit by hand.

### `src/types/`

- `sketchforge.ts` — core domain types: `WorkplaneShape`, `ProjectAsset`, `SketchProfile`/`SketchPoint`/`SketchSegment`, `GridSize`, `WorkplaneWorkspaceSettings`, align types, etc.
- `desktop.d.ts` — typing for `window.sketchforgeDesktop` exposed by the Electron preload.

---

## Data flow at a glance

```
page.tsx (dashboard, IndexedDB projects)
   └── SketchForgeEditor.tsx (scene state, history, autosave, CSG, import/export)
         ├── WorkplaneViewport.tsx (Three.js 3D view) ── workplane/* panels & overlays
         ├── SketchWorkspace.tsx (2D sketch) ── SketchRevolvePreview
         ├── workers/sketchCad.worker.ts     ─┐ OCCT (occt-wasm, /occt/*.wasm)
         ├── workers/cadModifier.worker.ts   ─┘
         ├── generated/manifold* (mesh booleans)
         └── MCP: polls /api/sketchforge-mcp ⇄ scripts/sketchforge-mcp-server.mjs ⇄ AI client
```

Projects live in the browser (IndexedDB); the server is only optional for shared projects,
thumbnails, updates and the MCP relay.

---

## apps/desktop — Electron shell

| File | Role |
| --- | --- |
| `main.cjs` | Creates the window, tray/menu, loads the static-exported web build, opens external links in the browser, and wires IPC (`sketchforge:get-version`, `check-for-updates`, `install-update`) via `electron-updater`. |
| `preload.cjs` | `contextBridge` → `window.sketchforgeDesktop`. |
| `dev.mjs` | Runs Next dev + Electron together (`npm run desktop:dev`). |
| `build-web.mjs` | Static export for packaging (`npm run desktop:web:build`). |
| `electron-builder.yml` | Packaging targets (mac DMG x64/arm64, Windows, Linux). |

## scripts/

| File | Role |
| --- | --- |
| `copy-occt-wasm.mjs` | Stages occt-wasm JS/WASM into `apps/web/public/` (runs on `predev` / `prebuild`). |
| `verify-static-worker-assets.mjs` | Checks the static export includes worker/WASM assets. |
| `sketchforge-mcp-server.mjs` | Stdio MCP server exposing tools (`sketchforge_list_editors`, `read_scene`, `list_objects`, `select_objects`, …) that relay to `SKETCHFORGE_URL` + `/api/sketchforge-mcp`. Run with `npm run mcp:sketchforge`. |
| `restart-local-dev.mjs` | Restarts the local dev server. |

## deploy/docker/

`Dockerfile` (Next standalone build, `SKETCHFORGE_DOCKER_BUILD=true`), `compose.yaml` / `compose-ghcr.yaml`,
`nginx.conf`, and `start-server.mjs` (starts `apps/web/server.js` on `PORT`, plus an optional legacy-port TCP proxy).

## tests/

- `vitest.config.ts` → `tests/unit/*.test.ts` (~45 files, mostly one per `lib/` module plus a few editor/route tests). `npm test`.
- `vitest.e2e.config.ts` → `tests/e2e/` (sketch extrusion, STEP round-trip via real OCCT). `npm run test:e2e`.
- `vitest.perf.config.ts` → `tests/perf/` (.skf and STL import performance). `npm run perf`.

## docs/ and .github/

- `docs/SKF_PROJECT_FORMAT.md` — `.skf` package spec; `docs/CHANGELOG.md`.
- `docs/mcp/` — example Claude Desktop / Codex MCP configs; `docs/skills/sketchforge-mcp-skill/` — agent skill for driving the editor.
- `.github/workflows/`: `ci.yml` (typecheck + unit tests), `desktop-release.yml` (uses `.github/actions/build-{mac,win32,linux}`), `docker.yml` (image publish), `sanity-content-deploy.yml`.

---

## Common commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Next dev server for `apps/web` (stages OCCT first). |
| `npm run build` / `npm start` | Production build / serve. |
| `npm run export` | Static export (`.next-export`) + worker asset verification. |
| `npm run typecheck` / `npm test` / `npm run ci` | Type check and unit tests. |
| `npm run desktop:dev` / `desktop:dist` | Electron dev / packaged builds. |
| `npm run docker:up` / `docker:down` | Docker Compose deployment. |
| `npm run mcp:sketchforge` | Start the MCP server. |

## Orientation tips

- Most behavior changes land in `SketchForgeEditor.tsx` or `WorkplaneViewport.tsx`; both are very large,
  so search by symbol instead of reading top-to-bottom. Logic that can be pure gets pulled out into `src/lib/`
  with a unit test — follow that pattern for new features.
- Import alias `@/` → `apps/web/src/`.
- `README-STJ.md` (untracked) holds personal notes on deploying to a remote Docker host.
