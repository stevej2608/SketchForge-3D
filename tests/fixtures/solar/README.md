# Solar test fixtures

## models/: building models for tests and demos

Each model is a SketchForge project exported as `.skf`. It is listed in `models/models.json`, and `tests/unit/solarFixtures.test.ts` checks every entry there.

**To add a model:**
1. In SketchForge, export the project as `.skf` (Manage → export). Drop the file into `models/`, named in kebab-case, e.g. `semi-detached-oak.skf`.
2. Add an entry to `models.json`:
   - `id`, `file`, `description`
   - `scale`: use `"1:100"` for house models
   - `metresPerUnit`: 0.1 at 1:100
   - `scaleConfirmed`: `true` once you've measured a known length
   - `northAngleDeg`: the angle from the model's −Z axis ("back") to true north, clockwise. Leave it `null` if not decided.
   - `expect`: facts the tests can check. Use `null` for anything not yet known:
     - `shapeCount`
     - `panelCount`: placed solar panels (shapes tagged `solarPanel`)
     - `triangleCount`: the total across shapes, for imported meshes
     - `sizeUnits`: overall width/depth/height in model units
     - `roofFaceCount`: the number of planar roof faces a person would count, used by phase 4 `planarFaces.ts` (placed panels are left out)
3. Run `npm test`.

Good variety to aim for:
- a semi-detached house, with the attached neighbour half as a shadow caster
- an east/west roof
- a roof with a chimney and dormer
- a house with a tall tree to the south (a heavy shading case)
- a flat roof
- a model built from native SketchForge shapes, not an STL import

## reference/: external reference data (recorded 2026-12-11)

Generic sites only, never a real home address.

| File | Source | Site | Setup |
| --- | --- | --- | --- |
| `pvgis-london-s35.json` | PVGIS 5.3 PVcalc | 51.5072, −0.1276 | 1 kWp, 14 % loss, tilt 35°, south |
| `pvgis-london-e35.json` | 〃 | 〃 | tilt 35°, east (aspect −90) |
| `pvgis-london-w35.json` | 〃 | 〃 | tilt 35°, west (aspect 90) |
| `pvgis-london-flat.json` | 〃 | 〃 | tilt 0° |
| `pvgis-edinburgh-s35.json` | 〃 | 55.9533, −3.1883 | tilt 35°, south |
| `nasa-power-london.json` | NASA POWER climatology (RE) | London | ALLSKY / CLRSKY GHI (kWh/m²/day), T2M (°C) |
| `nasa-power-edinburgh.json` | 〃 | Edinburgh | 〃 |

**What the PVGIS fields mean:**
- `outputs.monthly.fixed[]` holds `E_m` (kWh per month per kWp) and `H(i)_m` (kWh/m² per month on the panel plane).
- `outputs.totals.fixed` holds `E_y` and `H(i)_y` for the year.

PVGIS can't be called from the browser (no CORS header), so it is used here only offline. NASA POWER can be called from the browser, and it is the runtime climate source.

Annual reference figures (kWh/kWp/yr): London S35 1019, E35 817, W35 787, flat 845; Edinburgh S35 903.
