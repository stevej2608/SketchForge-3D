# Phase 0 summary: 1:100 architectural scale (`lib/measurementUnits.ts`)

Session 2b, committed as `7847476` on `stj-dev` (2026-12-11). This adds one option to the Metric scale menu in workspace settings. Nothing else in the app changes. Import the helpers from `@/lib/measurementUnits`.

## Files

| File | What it does |
| --- | --- |
| `apps/web/src/lib/measurementUnits.ts` | New entry in `METRIC_SCALE_OPTIONS`: `{ label: "1:100 (architectural, m)", displayLabel: "m", millimetersPerDisplayUnit: 10 }`, placed between 1:10 and 1:1000. A comment explains why it isn't called "1:100 (meters)". |
| `tests/unit/workplaneSettings.test.ts` | The Metric options list now includes the new label, plus one new test (376 tests in total). |

No UI file changed. `WorkspaceSettingsModal` builds its scale menu from `scaleOptionsForUnits`, and `ShapeInspector` / `EdgeModifierPanel` get their unit label and conversions from `lengthDisplayUnit`, so they pick up the option automatically.

## Conventions

- **Model values never change.** As with every scale option, shapes are always stored in model mm. The scale only changes how lengths are shown and typed in: display = mm ÷ `millimetersPerUnit`.
- **At 1:100, 1 model mm = 0.1 m.** So 10 model units = 1 m, the 450 mm workplane reads as 45 m, and a shape at the 2 m limit reads as 200 m. That's plenty for a house and garden.
- **Real metres** for solar code: `modelMm / lengthDisplayUnit(workspace).millimetersPerUnit` when the display label is `m`. This is the only place the solar code should get the scale from; there is no separate "metres per model unit" site setting.
- **Saved projects** store the scale as its label string, so `.skf` files with the new scale just carry `"scale": "1:100 (architectural, m)"`. Older builds that don't know the label fall back to `"1:1 (millimeters)"` through `normalizeScaleForUnits`.

## Typical use

```ts
import { lengthDisplayUnit } from "@/lib/measurementUnits";

const { label, millimetersPerUnit } = lengthDisplayUnit(workspace); // { label: "m", millimetersPerUnit: 10 } at 1:100
const metresPerModelUnit = label === "m" ? 1 / millimetersPerUnit : millimetersPerUnit / 1000;
const roofAreaM2 = areaInModelUnits2 * metresPerModelUnit ** 2;
```

## Decisions

- **A new label, not "1:100 (meters)".** `normalizeScaleForUnits` already rewrites that legacy label to "1:1000 (meters)", so existing files that use it keep loading exactly as before.
- **Display-only, like the other options.** Changing the scale doesn't resize anything, so switching an existing model to 1:100 just relabels it. This keeps the change small enough to offer upstream as its own PR.
- **One source of truth.** The plan's earlier idea of a separate site setting for metres per unit was dropped; the workspace scale is it.

## Checked

- `npm run typecheck` and `npm test` pass.
- The new test checks that the setting survives `normalizeScaleForUnits` and `normalizeWorkspaceSettings`, that 1 mm → 0.1 m, 450 mm → 45 m and 8 m → 80 mm, and that Imperial units fall back to inches if this scale is set.
- Not tried in the dev server.

## For later phases

- **Phase 2 (site settings):** show the scale read-only in the site panel from `workspace.scale`; don't add a scale field to the `site` block.
- **Phase 4 (`planarFaces.ts`):** convert face areas to m² with `metresPerModelUnit²` as above. The Simple Solar fixture's `metresPerUnit: 0.1` in `tests/fixtures/solar/models/models.json` matches this scale, but its `scaleConfirmed` is still `false`.
- **Not done:** `simple-solar.skf` is still saved at `"1:1 (millimeters)"`, so pick "1:100 (architectural, m)" in workspace settings after opening it (or re-save the fixture at 1:100). Solar tests should take metres per unit from `models.json`, not from the file's scale, until that's fixed.
