# Phase 2 summary: site settings (`lib/solar/site.ts`)

Session 3, committed as `e57468e` on `stj-dev` (2026-12-11), plus a fix for a related workspace-settings bug in `dcb7e10`. This saves the site's location and orientation with the project and in `.skf` files, and lets you edit it in workspace settings and in the solar sidebar. Import the helpers from `@/lib/solar` (or `@/lib/solar/site`).

## Files

| File | What it does |
| --- | --- |
| `apps/web/src/lib/solar/site.ts` | `SolarSite` type (`name`, `latitude`, `longitude`, `timezone`, `northAngleDeg`), `DEFAULT_SOLAR_SITE` (London), `normalizeSolarSite` (returns a valid site or `undefined`), `patchSolarSite` (applies an edit and clamps it), `normalizeNorthAngle`, `isValidTimeZone` and `timeZoneOptions` (the browser's IANA zones, cached). |
| `apps/web/src/types/sketchforge.ts` | Optional `site?: SolarSite` on `WorkplaneWorkspaceSettings`. |
| `apps/web/src/lib/workplaneSettings.ts` | `normalizeWorkspaceSettings` keeps a valid `site` and leaves the key out when there's none. Also adds `workspaceHydrationPendingFingerprint` (the bug fix, see below). |
| `apps/web/src/components/workplane/WorkspaceSettingsModal.tsx` | New "Site" section: an on/off switch, then name, latitude, longitude, a time-zone list and the north angle. Number fields save when you leave them or press Enter. A note shows the current scale. |
| `apps/web/src/components/solar/SolarMode.tsx`, `SolarSidebar.tsx` | Read `workspace.site ?? DEFAULT_SOLAR_SITE` instead of local state, and save edits through a new `onSiteChange` prop. The sidebar's time zone is now an editable list. |
| `apps/web/src/components/SketchForgeEditor.tsx` | `// SOLAR:` hook: `onSiteChange` writes `{ ...workspace, site }` through `updateProjectWorkspaceSettings`. |
| `apps/web/src/lib/solar/mockData.ts` | `MockSite` / `MOCK_SITE` removed; use `SolarSite` / `DEFAULT_SOLAR_SITE`. |
| `docs/SKF_PROJECT_FORMAT.md` | Documents `editor.workspace.site`. |
| `tests/unit/solarSite.test.ts`, `skfProject.test.ts`, `workplaneSettings.test.ts` | 7 site tests, a `.skf` round-trip test with and without a site, and a test for the bug fix (385 tests in total). |

## Conventions

- **No site means no `site` key.** Projects without a site look exactly as before, both in IndexedDB/localStorage and in `.skf`. Code that needs a location uses `workspace.site ?? DEFAULT_SOLAR_SITE`.
- **Latitude and longitude are required.** If either is missing or out of range, the whole block is dropped on load. A bad time zone falls back to `Europe/London`, and a bad north angle falls back to 0.
- **The north angle** is measured clockwise from the model's back (−Z) to true north, and is wrapped to [0, 360). This matches the mock-up's `northAngleDeg`.
- **The time zone** is an IANA name, so `zonedTimeToUtc` from Phase 1 can use it directly.
- **The scale is not part of the site.** Real metres still come from `lengthDisplayUnit(workspace).millimetersPerUnit` (see the Phase 0 scale summary).

## Typical use

```ts
import { DEFAULT_SOLAR_SITE, patchSolarSite, sunPosition, zonedTimeToUtc } from "@/lib/solar";

const site = workspace.site ?? DEFAULT_SOLAR_SITE;
const instant = zonedTimeToUtc({ year: 2026, month: 6, day: 21, hour: 14 }, site.timezone);
const sun = sunPosition(instant, site.latitude, site.longitude);
// rotate the ENU sun vector by site.northAngleDeg into scene axes (phase 3)

onSiteChange(patchSolarSite(site, { latitude: 53.48, longitude: -2.24 })); // clamped, always valid
```

## Decisions

- **Stored in the workspace settings, not as a new `.skf` section.** `.skf` export and import already pass `editor.workspace` through `normalizeWorkspaceSettings`, so the site round-trips without a format-version bump. Older readers ignore the extra key.
- **"Make default" includes the site.** It saves the whole workspace, so a default site carries into new projects. That suits someone who mostly plans one house.
- **The sidebar and the modal share one source of truth.** Both edit `workspace.site`; nothing keeps a separate copy.

## Bug fixed along the way (`dcb7e10`)

Every other workspace-settings edit was silently dropped. This affected every setting, not only the site. When the editor passed back settings the viewport already had, `WorkplaneViewport` armed its "pending hydration" guard. No re-render followed to clear it, so the next user edit was ignored. The guard is now armed only when the incoming settings actually differ (`workspaceHydrationPendingFingerprint`). In the dev server, five "Show shadows" toggles in a row all saved with the fix; without it, edits 2 and 5 were lost.

## Checked

- `npm run typecheck` and `npm test` pass (385 tests).
- In the dev server, the Site section renders and its fields work, and consecutive settings edits save.
- **Not confirmed in the dev server:** that the site survives a reload. During testing, another SketchForge page on `localhost:3000` was still running pre-Phase-2 code. Each time it re-read the shared project list, it dropped `site` and wrote the list back. Reload every open SketchForge tab before testing site persistence.

## For later phases

- **Phase 3 (sun view):** swap `mockSunPosition` / `mockDayLength` / `mockSunPath` for the engine, using `site.latitude`, `site.longitude`, `site.timezone` and `site.northAngleDeg`.
- **Not done:** caching `MonthlyClimate` in the project. Phase 1's summary suggested storing it alongside the site; nothing stores it yet. When it's added, keep it out of the `site` block (it's bulky and derived), and use `climateMatchesSite` to decide whether to fetch again.
- **Not done:** a geocoder or "use my location" button. The site is typed in by hand.
- **Known, not fixed:** every open tab writes the whole project list to `localStorage`, so two tabs can overwrite each other's changes to the same project. This was already the case before this work.
