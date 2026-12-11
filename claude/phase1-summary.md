# Phase 1 summary: solar engine (`lib/solar/`)

Session 2c, committed as `cd9e97e` on `stj-dev` (2026-12-11). This is pure maths with no UI. Import it from `@/lib/solar`.

## Files

| File | What it does |
| --- | --- |
| `apps/web/src/lib/solar/sunPosition.ts` | Sun azimuth and elevation at an instant, from the NOAA equations, plus refraction. `sunDirectionENU` gives a unit vector (x = east, y = north, z = up). `zonedTimeToUtc` and `timeZoneOffsetMinutes` handle IANA zones and BST. |
| `apps/web/src/lib/solar/irradiance.ts` | Ineichen–Perez clear sky (`clearSkyIrradiance`); angle of incidence; `planeOfArrayIrradiance` (beam, sky diffuse and ground-reflected light on a tilted plane, with an isotropic or Hay–Davies sky); `incidenceAngleModifiers` (Martin & Ruiz glass losses). |
| `apps/web/src/lib/solar/climate.ts` | `MonthlyClimate` (plain JSON, so it can be cached in the project) from NASA POWER (`fetchNasaPowerClimate`, `parseNasaPowerClimatology`), from CSV (`parseClimateCsv`) or as clear sky (`clearSkyClimate`). `monthSkySamples` / `yearSkySamples` build each month's representative day, sampled every 10 min. |
| `apps/web/src/lib/solar/pvYield.ts` | `pvYield` gives kWh/m² on the plane and kWh per month and per year. It allows for cell temperature (NOCT), glass losses and system losses (14 % by default). `planeIrradiationByMonth` gives the kWh/m² per month the heat map needs. |
| `apps/web/src/lib/solar/index.ts` | Re-exports everything. |
| `tests/unit/solar{SunPosition,Irradiance,Climate,Yield}.test.ts` | 49 tests. |

## Conventions

- Azimuth is in degrees clockwise from **true north**: 0 = N, 90 = E, 180 = S. Panel planes use the same convention. Tilt 0 = flat, 90 = vertical.
- Irradiance is in W/m², energy in kWh. Each sample carries its step length in `hours`.
- Times are absolute `Date` instants. Convert local wall-clock time with `zonedTimeToUtc`.

## Typical use

```ts
import { fetchNasaPowerClimate, climateMatchesSite, yearSkySamples, pvYield } from "@/lib/solar";

const climate = cached && climateMatchesSite(cached, lat, lon) ? cached : await fetchNasaPowerClimate(lat, lon);
const months = yearSkySamples(climate);
const result = pvYield(months, { tiltDeg: 35, azimuthDeg: 180 }, { kWp: 4 }, {
  beamVisible: (sample, month) => 1, // phase 4: fraction of direct sun reaching the panel at this sample
  skyViewFactor: 1,                  // phase 4: fraction of the sky the panel can see
});
// result.months[i].energyKwh, result.annual.specificKwhPerKwp
```

## How it works

1. **Climate:** each month uses Klein's average day. The clear-sky profile for that day is scaled to the month's NASA all-sky GHI. The Erbs monthly correlation then splits it into beam and diffuse, based on the clearness index.
2. **Transposition:** each sample is projected onto the plane (beam + sky diffuse + ground reflection).
3. **Yield:** kWp × effective irradiance / 1000 × temperature factor × step hours, × (1 − system loss), summed over the representative day and × days in the month.

## Accuracy against PVGIS 5.3

The inputs are the NASA POWER climatology fixtures in `tests/fixtures/solar/reference/`.

| Case | Plane irradiation H(i)_y | Yield E_y |
| --- | --- | --- |
| London S35 | −1.6 % | +1.5 % |
| London E35 | −2.8 % | +1.2 % |
| London W35 | +0.1 % | +5.0 % |
| London flat | +0.3 % | +3.9 % |
| Edinburgh S35 | −1.1 % | +2.0 % |

Single months are within ±12 %. The largest errors are in Nov–Jan. The tests check the annual figures to 4 % (H) and 6 % (E), and each month to 12 %.

## Decisions

- **The default sky model is isotropic.** Hay–Davies came out 11–21 % high in UK winters against PVGIS, so it is opt-in (`skyModel: "hay-davies"`).
- **The default Linke turbidity is 3.** Clear sky then matches NASA's clear-sky GHI within 5 % from March to October, and reads 10–25 % low in winter. This affects only the clear-sky default; with NASA or CSV data, the monthly totals come from the data.
- **PVGIS is not a runtime source.** It has no CORS header, so it is used only for offline test references. NASA POWER is the runtime source, and CSV is the offline fallback.
- **The energy figures run slightly high.** The model's heat and glass losses come out a little lower than PVGIS's. If you want closer agreement, tune `noctC` (default 45; roof-mounted panels run nearer 50) rather than the irradiance maths.

## For later phases

- **Phase 2 (site settings):** store `MonthlyClimate` in the project and `.skf`; use `climateMatchesSite` to decide whether to fetch again. Store the timezone as an IANA name.
- **Phase 3 (sun view):** use `sunPosition` + `sunDirectionENU`, then rotate by the site's north angle into scene axes.
- **Phase 4 (shading):** pass the per-sample shadow result as `beamVisible` and the sky obstruction as `skyViewFactor`. Use `planeIrradiationByMonth` for the heat map.
- **Not done:** a Perez sky model, horizon profiles, and a parser for PVGIS MRcalc data.
