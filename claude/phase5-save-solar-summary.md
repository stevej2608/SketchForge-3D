# Phase 5 summary: saving the solar work in the project (`lib/solar/projectData.ts`)

Session 9b, committed as `01491a0` on `stj-dev` (2026-12-11). The solar planner no longer loses its work when you close solar mode or reload. The fetched climate is saved in the project, so there's no NASA POWER request on the next visit and it works offline. A roof analysis is saved as a fingerprint plus your choices per face (names and "use for panels" ticks). Opening solar mode re-runs the analysis on its own, about a second for Simple Solar, or instantly if this tab already has the result. Your choices then go back on the matching faces, even after you turn the north angle. Both are optional `workspace` keys next to `site` and `panelTypes`, so `.skf` round-trips them with no version bump.

## Files

| File | What it does |
| --- | --- |
| `apps/web/src/lib/solar/projectData.ts` | `SavedSolarAnalysis` / `SavedSurfaceChoice` types. `normalizeSolarClimate`, `normalizeSolarAnalysis` (drop bad entries, clean names), `isSavableClimate` (not clear-sky), `savedSurfaceChoices` / `surfaceChoicesFromSaved`, `sameSavedAnalysis` (ignores the time), and `analysisInputsKey` (FNV-1a over the scene's float bits + site, scale, sampling and climate figures). |
| `apps/web/src/lib/solar/surfaces.ts` | `SurfaceChoice` (the fields a re-run carries over). `surfacesFromShading(result, previous, azimuthShiftDeg = 0)` now ignores azimuth on faces under 1° tilt. New `northAngleShift(from, to)`. |
| `apps/web/src/types/sketchforge.ts`, `lib/workplaneSettings.ts` | Optional `solarClimate` and `solarAnalysis` on `WorkplaneWorkspaceSettings`, normalized and left out when absent, like `site`. |
| `apps/web/src/components/solar/SolarMode.tsx` | Starts from the saved climate when it matches the site, and saves a fetched one. Re-runs a saved analysis on opening and keeps the last result per tab (`lastAnalysis`, keyed by `analysisInputsKey`). Writes the analysis record whenever the faces or choices change. |
| `apps/web/src/components/solar/useSolarShading.ts` | `restore(result)`: show a kept result without the worker. |
| `apps/web/src/components/solar/SolarSidebar.tsx` | `restoreNote` warning under the analysis. |
| `apps/web/src/components/SketchForgeEditor.tsx` | One `// SOLAR:` line: `onSolarDataChange` → `updateProjectWorkspaceSettings`. |
| `docs/SKF_PROJECT_FORMAT.md` | Documents both keys. |
| `tests/unit/solarProjectData.test.ts` | 8 tests: climate round-trip and rejection, only real climate saved, choices through JSON back onto faces, keeping choices after a 25° north turn (and losing them without the shift), bad entries, record comparison, key stability and sensitivity, workspace normalization. Plus a `.skf` round-trip in `skfProject.test.ts`. |

## How it works

- **Climate.** `SolarMode` starts with `workspace.solarClimate` if `climateMatchesSite` holds. Otherwise it fetches as before, and a NASA POWER (or CSV) result is written to the workspace. The clear-sky stand-in is never saved, so the real data is tried again next time.
- **Analysis record.** The `ShadingResult` isn't saved. It has a value for every cell and month, hundreds of kB for Simple Solar, and the workspace is JSON-stringified on every settings change. The record holds `inputsKey`, `analysedAt`, `northAngleDeg` and one entry per face: tilt, azimuth, area, `enabled`, and `name` only if the user renamed it.
- **Opening solar mode.** If the project has a record, `analyse("restore")` runs once. It loads the climate, builds the scene and computes the key. If this tab still holds a result with that key, it's shown without the worker. Otherwise the worker runs. The first result is matched against the saved choices. If the key differs from the saved one (the model, site, scale or climate changed), the sidebar warns: "…so it was re-run. Face names and ticks were kept on faces with the same tilt, direction and area: check them."
- **North angle.** Turning north by +d turns every face's azimuth by −d (`normalOrientation` uses `bearing − northAngleDeg`). Saved and in-memory choices are shifted by `northAngleShift(previousNorth, newNorth)` before matching. Without this, setting north after analysing (the usual order) lost every sloped face's name and tick. Flat faces always report 180°, so they match on tilt and area only.
- **Saving.** An effect writes the record when the surfaces or their source run change, and skips the write if it equals the saved one. A worker result and its surfaces are tracked together (`surfacesSource`), so a stale surface list is never saved under a new key.

## Simple Solar result

In the dev server (port 3012, the fixture imported fresh and set to 1:100):

- The first analysis found 9 faces with NASA POWER climate. Renaming the S 22° slope "Main south roof" and unticking the N 22° slope saved `solarClimate` (NASA POWER) and `solarAnalysis` (9 faces, key `v1-17424-9cda1d32`) to the project list in localStorage.
- **Reload:** opening solar mode re-ran the analysis on its own (1.3 s). The name and the untick came back, there was no request to NASA POWER, and no warning showed.
- **North 10° → 0°, then close and reopen:** the "changed" note showed, and the name and untick were kept. Before the north fix, a 0° → 10° turn lost both.
- **Close and reopen, unchanged:** the faces were back within 250 ms with no progress bar (the result kept in the tab) and no note.

## Decisions

- **Re-analyse on open, not a stored result.** The plan allowed either. Storing the per-cell result would bloat every project and every settings save. Re-running costs about a second and always matches the current model.
- **Auto-run only if the project has a record.** A project that has never been analysed doesn't start the worker just because solar mode was opened.
- **One editor hook** (`onSolarDataChange(patch)`) for both keys, which merges into `workspaceSettingsRef.current` like `site` and `panelTypes` do. Saving isn't an undo step, the same as other workspace settings.
- **Hash of the triangle soup**, not of the shape objects. It catches any geometry change, including through groups, and ignores panels (they aren't in the analysed scene). `retrievedAt` isn't part of it, so refetching the same climate doesn't make the analysis look changed.
- **The north fix also applies within a session.** Re-analysing after turning north used to drop choices too. It now uses the same shift.

## Checked

- `npm run typecheck` and `npm test` pass (62 files, 472 tests).
- In the app: everything under "Simple Solar result", with no console errors.
- **Not checked in the app:** `.skf` export and import of the new keys (unit-tested only), a project whose saved climate is for a different site (code path: fetch and replace), the desktop build, and a project with a saved analysis but no shapes left (it should reset quietly).
- My dev data on port 3012 has a record that was saved before `northAngleDeg` existed. Such a record reads as north 0, which is only wrong if it was made at a non-zero angle. No real projects have one yet.

## For later phases

- **Heat-map and placement settings** (Year/month, portrait/landscape, setback, place type) are still per session. They could join `solarAnalysis` if wanted.
- **Big scenes:** auto re-analysis on open might be slow for large models. Options are storing a compact result (e.g. face monthly figures only, without cells) or asking before re-running.
- **Session 9 (site presets):** adding a tree changes `inputsKey`, so the next opening shows the "changed" note. That is intended.
- **Phase 6 MCP tools** can read `workspace.solarAnalysis.faces` for face names and ticks without running the analysis.
