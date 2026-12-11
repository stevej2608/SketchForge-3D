# Phase 5 summary: panel type library (`lib/solar/panelTypes.ts`)

Session 7, committed as `1226ae7` on `stj-dev` (2026-12-11). The solar sidebar's panel library is now real. It shows three read-only built-in starter types plus the project's own types. Any type can be cloned, and the project's own types can be renamed, edited and deleted. A type in use can only be deleted after switching its faces to another type. The project's types are saved in the workspace settings, so they survive a reload and round-trip through `.skf`. "Save to my defaults" keeps a copy in the browser, and new projects start with it. Import from `@/lib/solar` (or `@/lib/solar/panelTypes`).

## Files

| File | What it does |
| --- | --- |
| `apps/web/src/lib/solar/panelTypes.ts` | `PanelType`, `BUILT_IN_PANEL_TYPES`, `PANEL_TYPE_LIMITS`. Library: `panelLibrary` (built-ins + project types), `projectPanelTypes` (what's saved), `findPanelType`, `defaultPanelTypeId`. Edits: `clonePanelType`, `renamePanelType`, `updatePanelType` (clamps), `newPanelTypeId`, `uniquePanelTypeName`. Checks: `panelTypeIssues`, `impliedEfficiency`, `panelArea`. Use: `panelTypeUsage`, `isPanelTypeInUse`, `deletePanelType`, `reassignPanelType`, `repairPanelTypeRefs`. Storage: `normalizePanelType(s)`, `mergePanelTypes`. Pure, no imports. |
| `apps/web/src/types/sketchforge.ts`, `lib/workplaneSettings.ts` | Optional `panelTypes?: PanelType[]` on the workspace settings, normalized like `site` (key left out when unset). |
| `apps/web/src/components/solar/panelTypeDefaults.ts` | `readPanelTypeDefaults` / `writePanelTypeDefaults`: "my defaults" in `localStorage` (`sketchforge.solar.panelTypeDefaults`). |
| `apps/web/src/components/solar/SolarMode.tsx` | Library = `panelLibrary(workspace.panelTypes ?? savedDefaults)`. Edits go out through a new `onPanelTypesChange` prop. Surfaces whose type has gone are switched to the default type. |
| `apps/web/src/components/solar/SolarSidebar.tsx`, `solar.css` | `PanelLibrary` calls the lib functions. Number fields save on blur or Enter (Escape reverts). Warnings show under the edit form. The footer has "Save N to my defaults". |
| `apps/web/src/components/SketchForgeEditor.tsx` | `onPanelTypesChange` writes `{ ...workspace, panelTypes }` through `updateProjectWorkspaceSettings`, next to `onSiteChange`. |
| `apps/web/src/lib/solar/mockData.ts` | `MockPanelType` removed. `MOCK_PANEL_TYPES` (built-ins + the mock "installer's quote" type) is kept only to scale the fake yield. |
| `docs/SKF_PROJECT_FORMAT.md` | Documents `editor.workspace.panelTypes`. |
| `tests/unit/solarPanelTypes.test.ts`, `skfProject.test.ts` | 13 panel type tests and a `.skf` round-trip test (436 tests in total). |

## How it works

- **One list in the UI, two sources.** The sidebar always gets `[...BUILT_IN_PANEL_TYPES, ...projectTypes]`. When it changes the list, SolarMode strips the built-ins (`projectPanelTypes`) and saves the rest as `workspace.panelTypes`.
- **Faces refer to a type by `id`.** Editing a type changes every face that uses it. `deletePanelType(library, items, id, replacementId?)` refuses with `in-use` when a face uses the type and no replacement is given. With a replacement, it returns the faces switched over. It is generic over `{ panelTypeId }`, so session 8's placed panels can use it unchanged.
- **Edits are clamped, not rejected.** Power 10–1500 W, efficiency 1–50 %, width and height 0.1–5 m, temperature coefficient −2 to +0.5 %/°C. Non-finite numbers and bad colours are ignored. Built-ins never change; their Rename, Edit and Delete buttons are disabled with a "clone it first" tip.
- **Warnings, not errors.** `panelTypeIssues` flags an efficiency that is more than 2 points away from W ÷ (1000 × area). It also flags more power than the panel's area allows, and a positive temperature coefficient. Example: typing 4350 W clamps to 1500 W, and the form then says "1500 W on 2.00 m² is 75.1 % efficient, not 21.8 %".
- **Names and ids are unique.** A clone is named "<name> (copy)", then "(copy) (2)" and so on. A rename that clashes gets " (2)". Ids are `user-<base36>`.

## Decisions

- **Stored as `workspace.panelTypes`, next to `site` rather than inside it.** The plan said "the `.skf` site block". In practice the site is `workspace.site`, which disappears when the site is switched off, and the library shouldn't disappear with it. As with the site, there is no `.skf` version bump, and older readers ignore the key.
- **An empty array is kept.** `panelTypes: []` means "this project has a library, and the user deleted all their own types". Only a missing key pulls in the saved defaults, so deleted types don't come back.
- **"My defaults" uses `localStorage`, not IndexedDB.** Every other app preference here is in `localStorage`, and the data is a few hundred bytes. The button replaces the saved set with the project's current types. "Make default" in workspace settings also carries `panelTypes`, because it saves the whole workspace.
- **The 350 W starter's efficiency is now 19.9 %, not 19.5 %.** That matches its power and size, so the built-ins raise no warnings.

## Checked

- `npm run typecheck` and `npm test` pass (436 tests).
- In the dev server (fresh project, port 3010):
  - Clone, rename and edit work.
  - The power clamps, and the warning appears and clears.
  - The edit is saved in `sketchForge.projects` and is still there after a reload.
  - Deleting an unused type leaves `panelTypes: []`.
  - "Save to my defaults" stores the type, and a second new project starts with it.
  - No console errors.
- **Not checked in the app:** "Switch & delete" for a type in use. It needs an analysed roof, and no model was loaded. Unit tests cover it (`deletePanelType`), and the UI path is the mock-up's, now calling that function.

## For later phases

- **Session 8 (Place Panels):** `solarPanel` shapes should store `panelTypeId` only. Read size and colour with `findPanelType(panelTypes, id)`. Pass placed panels to `panelTypeUsage` / `deletePanelType` together with the surfaces, so "in use" counts them too. For `pvYield`, `kWp` = Σ `wattsPeak` / 1000, and `tempCoeffPerC` = `tempCoefficient / 100` (the type stores %/°C; `pvYield` wants a fraction, default −0.004).
- **Not persisted:** each surface's choice of type and its panel count. Surfaces are rebuilt from each analysis (choices survive re-runs only within a session). Session 8 should decide whether placed panels replace the count.
- **Not done:** sharing types between projects other than through "my defaults"; importing a datasheet.
