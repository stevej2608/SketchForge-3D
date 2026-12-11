# Phase 3 summary: real sun view (`lib/solar/sunView.ts`)

Session 4, committed as `d5086ec` on `stj-dev` (2026-12-11). The sun view, the time bar and the sun-path chart from the Phase M mock-up now get their numbers from the Phase 1 engine, at the site from Phase 2. Import the helpers from `@/lib/solar` (or `@/lib/solar/sunView`).

## Files

| File | What it does |
| --- | --- |
| `apps/web/src/lib/solar/sunView.ts` | `sunAtClock(site, year, month, hour)` (apparent altitude + azimuth at a local clock hour), `sunriseSunset` (clock hours plus `kind`: `normal`, `polar-day` or `polar-night`), `sunPathForMonth` (points above the horizon every 15 min), `sunDirectionScene(sun, northAngleDeg)` (unit vector in scene axes), `solarViewInstant` (clock hour → `Date`). Also `MONTH_NAMES`, `SOLAR_VIEW_DAY` (15), `SUNRISE_ELEVATION_DEG` (−0.833) and `formatClock`, moved here from `mockData.ts`. |
| `apps/web/src/lib/solar/index.ts` | Re-exports `sunView`. |
| `apps/web/src/lib/solar/mockData.ts` | `mockSunPosition`, `mockDayLength`, `mockSunPath` and `mockSunDirectionScene` removed. Only the panel, surface and yield placeholders are left. |
| `apps/web/src/components/solar/SolarMode.tsx` | Computes the sun, sunrise/sunset and the selected, June and December paths with the engine (memoised on lat/long/time zone, year and month). The year is the current year. |
| `apps/web/src/components/solar/SunOverlay.tsx` | Takes ready-made paths as props instead of computing them from latitude. |
| `apps/web/src/components/solar/SolarTimeBar.tsx` | Imports from `sunView`; the day label uses `SOLAR_VIEW_DAY`. |
| `apps/web/src/components/solar/SolarSidebar.tsx` | Subtitle now reads "Real sun · panel and yield figures are placeholders". |
| `apps/web/src/components/solar/solarLighting.ts` | `applySolarSun` takes the workplane layer and makes the ground receive shadows in solar mode. New `applySolarToWorkplane` turns them back on after a workplane rebuild. |
| `apps/web/src/components/WorkplaneViewport.tsx` | Passes `state.workplaneLayer` to `applySolarSun`; one `// SOLAR:` line at the end of `rebuildWorkplane` calls `applySolarToWorkplane`. |
| `tests/unit/solarSunView.test.ts`, `solarMockData.test.ts` | 8 new sun-view tests; the old mock sun tests are removed (387 tests in total). |

## Conventions

- **One day per month: the 15th.** No DST change falls on the 15th in any common zone, so one UTC offset holds for the whole day. `solarViewInstant` takes noon on that day and adds the hour offset, so clock hours can be fractional and 24 means midnight at the end of the day.
- **Clock time, not solar time.** The time bar and the sky chart show the site's wall clock, including BST. Solar noon in London summer is about 13:01.
- **Altitude is apparent** (with refraction), which is what the lighting and the chart show. Sunrise and sunset use the standard geometric −0.833° (refraction plus the sun's radius), so they match published times.
- **Polar cases:** polar day gives sunrise 0 and sunset 24; polar night gives 12 and 12, so the time bar can always draw them. During polar night the day has zero length, so Play leaves the clock where it is.
- **Scene axes:** east = +X, north = −Z, up = +Y when the north angle is 0; the north angle turns north clockwise seen from above. The test checks this against `sunDirectionENU`.

## Typical use

```ts
import { DEFAULT_SOLAR_SITE, sunAtClock, sunDirectionScene, sunriseSunset, sunPathForMonth } from "@/lib/solar";

const site = workspace.site ?? DEFAULT_SOLAR_SITE;
const { sunrise, sunset } = sunriseSunset(site, 2026, 5);   // June, clock hours
const sun = sunAtClock(site, 2026, 5, 14);                  // 14:00 BST → alt ≈ 60°, az ≈ 208°
const direction = sunDirectionScene(sun, site.northAngleDeg); // for the key light
const path = sunPathForMonth(site, 2026, 5);                // for the sky chart
```

## Accuracy

The tests compare London with published sunrise and sunset times (to within 4 minutes):

| Day (2026) | Sunrise | Sunset |
| --- | --- | --- |
| 15 Jun | 04:43 BST | 21:19 BST |
| 15 Dec | 07:59 GMT | 15:52 GMT |

They also check: noon sun due south at about 62° in London in June, due north in Sydney in December, polar day and night in Tromsø, and a March path that rises roughly east and sets roughly west.

## Decisions

- **Kept the 2D sky chart.** The plan mentions "the sun-path arc with hour labels and a N/E/S/W compass". The mock-up's corner chart already has these, so it was wired to the engine rather than adding a 3D arc in the viewport.
- **The ground is the workplane base.** No separate ground mesh was added. In solar mode the base catches shadows even when the workspace "show shadows" setting is off. On exit it goes back to that setting, using whatever the setting was at the last rebuild.
- **The current year.** The sun position barely changes from year to year, so the year isn't a control.

## Checked

- `npm run typecheck` and `npm test` pass (387 tests).
- In the dev server, with a 20 mm box at the default London site:
  - June at 14:00 shows sunrise 04:43, sunset about 21:20, and the sun at 60° high, bearing 208°.
  - December at 11:00 shows sunrise 08:00, sunset 15:52, and the sun at 14° high, bearing 167°, with a long shadow to the north.
  - Changing the north angle to 213° turned the shadow, and it stayed on the ground after the workplane rebuild.
  - No console errors.

## For later phases

- **Phase 4 (shading):** reuse `sunDirectionScene` for ray directions. The shading worker should sample with the engine's `yearSkySamples`, not with `sunView`, which is only for the interactive view.
- **Not done:** a 3D sun-path arc in the viewport, and a day-of-month picker. The time bar is month + hour only.
- **Not done:** fitting the shadow camera to the model. It is still a fixed ±260-unit box, so very large models at 1:100 may have their shadows clipped.
