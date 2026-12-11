# Phase 5 summary: best angle with shading (`lib/solar/bestAngle.ts`)

Session 9d, committed as `67eede8` on `stj-dev` (2026-12-11). Solar mode has a new "Best angle" section. It answers "which tilt and which way should panels face *here*?" with the shading included. It traces the sun and sky from the selected panels (or from points across the selected roof face), then tries every tilt (0–90°) and compass direction in 5° steps. You choose what to optimise for: the year, winter, summer, or months you pick. It shows the best angle, how wide the near-best region is, whether the morning or afternoon sun is stronger there, the best angle month by month, and what a seasonal angle costs over the year. It also shows the best mount the Place panels frames can actually make on that face, with buttons to re-mount the selected panels that way or to use it for the next ones.

## Files

| File | What it does |
| --- | --- |
| `apps/web/src/lib/solar/bestAngle.ts` | New, pure. `measureExposure` (sun visibility per sample, open fraction per sky direction, averaged over the points). `planeExposure` (one plane: monthly kWh/m², unshaded, morning/afternoon). `sweepAngles` → `AngleGrid`. Choosing: `seasonMonths` (hemisphere-aware), `bestInGrid`, `gridTotals`, `nearBest` (3 % region: tilt range + compass arc), `sumMonths`. `mountOptions(frame, lat, north)`: the planes the wedge frames can make on a face. `angleReport`: everything the sidebar shows. |
| `apps/web/src/workers/solarBestAngle.worker.ts` | New. Builds the ray scene, measures exposure and sweeps; transfers the grid back. |
| `apps/web/src/components/solar/useSolarBestAngle.ts` | New. Runs the worker; `BestAngleTarget` (key, kind, label, face, present plane, points). |
| `apps/web/src/components/solar/BestAngleSection.tsx` | New. The section: run button, Year/Winter/Summer/Months, facts, best mount + buttons, sky-dome chart, month table. |
| `apps/web/src/components/solar/SolarMode.tsx` | Target from the selection (panels first, else the selected face), run, report memo, `SolarBestAngleView`. Re-mount and placement reuse `remountSelected` / `updateSettings`. |
| `apps/web/src/components/solar/SolarSidebar.tsx`, `solar.css` | "Best angle" section (collapsed by default) between Roof & panels and Yield; styles. |
| `apps/web/src/lib/solar/index.ts` | Exports `bestAngle`. |
| `tests/unit/solarBestAngle.test.ts` | 11 tests (below). |

## How it works

- **Trace once, then sweep.** The ray tracing doesn't depend on the panel's angle: for each point, each sun sample of each month's representative day is either visible or not, and each sky direction is either open or not. That's stored as fractions over the points. Any plane's irradiation is then beam × visible fraction + sky diffuse × (cosine-weighted open sky in front of that plane) + ground-reflected. That's the same model as `shading.ts` (isotropic sky), so a face's own plane gives its heat-map average.
- **Sweep.** 19 tilts × 72 directions = 1,368 planes, each a few dot products per sun sample, on samples pre-flattened into typed arrays. With 15-minute sun steps it takes well under a second in the worker.
- **Points.** Selected panels: each panel's underside centre, lifted 0.1 m along its base normal. A face: up to 64 of its analysis cells, evenly spaced, lifted 0.1 m. Placed panels are left out of the scene, as in the analysis.
- **Choosing.** The best plane maximises the total over the chosen months. "Within 3 %" covers every cell at ≥ 97 % of the best: its tilt range, and the compass arc they cover (the complement of the largest run of directions that never qualify). Winter is Nov–Feb north of the equator and May–Aug south of it. For a season, `seasonGainPct` compares the seasonal best with the year's best angle in those months, and `annualCostPct` gives what the seasonal angle loses over the year. Under 5 % gain, the sidebar says the shading takes most of the low sun.
- **Mountable angle.** `mountOptions` uses `facingAxis` / `axisVector`, as the frames do. The top normal is cos θ·n + sin θ·t, θ = 0–60° in 5° steps, one series per distinct axis. A test checks every option against `panelPose(mountedPanelShape(...))` on flat and pitched frames, and at north 233°.
- **Out of date.** The target key holds the selected panels' positions (or the face id), a scene version that changes when the building changes (not the panels), and the site. When the key changes, the result stays up with "Shown for … run it again". The "present angle" follows the live selection, so after "Mount selected panels this way" it reads 100 %.
- **Chart.** A sky dome: direction around the circle (north up), tilt outward from flat in the centre to vertical at the edge. Coloured with the heat-map ramp, and cells more than 3 % below the best are faded. A white dot marks the best angle, a ring the present angle, and an orange diamond the best mount.

## Simple Solar result

Fixture `simple-solar-with-panels` (London, north 233°, NASA POWER). For the three flat panels behind the house, the earlier one-off sweep found 25° SW, 880 kWh/m² against 823 flat. Morning sun was 392 and afternoon 431 kWh/m², and a winter-only angle gained 2 kWh/m² in winter while losing 25 over the year. The fixture test checks the same: best 15–35° tilt, facing 200–260°, afternoon > morning, ≥ 3 % over flat, winter gain < 10 %.

In the dev server (the user's Simple Solar project, north 0°, NASA POWER):
- **Flat roof 1** (66.8 % shading, selected face): best 45° SW (235°), 427 kWh/m² against 362 flat (+18 %). It's within 3 % at 30–60° facing 210–260°. Before noon 139, after noon 288 kWh/m² (35 % and 40 % of an open sky). The best mount there is 40° leaning west (270°), 95 % of the best. Month by month, the best goes from 75° S in Dec/Jan to 30° W in June.
- **One panel on Flat roof 2** (no shading): best 35° S, 1,237 kWh/m², +15 % over flat. The best mount (35° down the roof) is 100 % of it. Winter: 65° S, +13.7 % in Nov–Feb, but 8.3 % less over the year.

## Decisions

- **Plane-of-array kWh/m², not AC kWh.** It ranks angles, and it matches the heat map. Temperature and incidence losses shift the totals by a similar factor at every angle, so they don't change which angle wins. The section says so.
- **The absolute best and the mountable best are shown separately.** Frames lean along the face's edges (session 9c), so the best you can mount may differ by up to 45° of direction. Both, and the gap, are worth seeing.
- **Run on demand**, not on every selection change: the trace is cheap, but results that changed with every click would be hard to read. Out-of-date results stay up, marked.
- **Season state isn't saved** in the project: it's a question you ask, not a setting.
- **Tilt sweep to 90°**, not the frames' 60° limit, so a winter result can say "steeper than you can mount" honestly.

## Checked

- `npm run typecheck` passes. `npm test`: 500 of 500 pass (64 files).
- `solarBestAngle.test.ts`: with nothing in the way, `planeExposure` equals `planeIrradiationByMonth` and morning + afternoon = total. A wall to the east makes the afternoon stronger and turns the best angle west. The open-sky London best is 30–45° S. Winter goes ≥ 55° and summer ≤ 25°, with hemisphere-aware seasons. The 3 % region brackets the best and is symmetric about south. Season gain and cost are 0 for the year. Mount options match the drawn wedge's pose on flat, flat at north 233° and pitched frames. Duplicate facings are dropped. The Simple Solar fixture case is checked as above.
- **In the app:** the face target and the single-panel target, Year and Winter, the out-of-date note after changing the selection, and the chart markers. No console errors.
- **Not checked in the app:** "Mount selected panels this way" and "Use for next panels" (I didn't change the user's project or its placement settings), custom months, a southern-hemisphere site, and the desktop build.

## For later phases

- **Make panel yield orientation-aware.** `arrayYield` still scales each panel's unshaded yield by the flat face's monthly shaded/unshaded ratio. A tilted panel facing away from the shade is therefore under-credited, and one facing into it over-credited. `measureExposure` at each panel's centre plus `planeExposure` for its own plane would fix it cheaply (about 1,000 rays per panel).
- **Panel-on-panel shading** is still ignored here and in the yield.
- **Diagonal frames.** Where the best direction falls between the face's axes, the mountable best can lose a few %. Rows at any angle would close the gap.
- **Phase 6 MCP:** `angleReport` is a ready-made "best angle here" tool.
