"use client";

import { Compass } from "lucide-react";
import type { AngleReport, Season } from "@/lib/solar/bestAngle";
import { heatColourCss } from "@/lib/solar/heatMap";
import type { PanelFacing } from "@/lib/solar/panelMount";
import { compassPoint } from "@/lib/solar/surfaces";
import { MONTH_NAMES } from "@/lib/solar/sunView";

/** Best panel angle at the selected panels or face, owned by SolarMode. */
export type SolarBestAngleView = {
  /** What a new run would be for ("3 selected panels", a face name), or null when nothing is selected. */
  targetLabel: string | null;
  running: boolean;
  error: string | null;
  /** What the shown result is for. */
  resultLabel: string | null;
  resultKind: "panels" | "face" | null;
  /** False when the selection, model or site changed since the result was worked out. */
  upToDate: boolean;
  report: AngleReport | null;
  /** Totals over the chosen months per tilt × azimuth cell (tilt-major), kWh/m². */
  chart: { tilts: number[]; azimuths: number[]; totals: Float64Array } | null;
  season: Season;
  customMonths: number[];
  latitude: number;
  onSeasonChange: (season: Season) => void;
  onCustomMonthsChange: (months: number[]) => void;
  onRun: () => void;
  /** Face the result's mount options are on. */
  faceName: string | null;
  canMountSelected: boolean;
  onMountSelected: () => void;
  onUseForPlacement: () => void;
};

const SEASONS: { id: Season; label: string; title: string }[] = [
  { id: "year", label: "Year", title: "Most sunlight over the whole year" },
  { id: "winter", label: "Winter", title: "Most sunlight in the four darkest months" },
  { id: "summer", label: "Summer", title: "Most sunlight in the four brightest months" },
  { id: "custom", label: "Months", title: "Pick the months yourself" },
];

const FACING_SHORT: Record<PanelFacing, string> = {
  downslope: "down the roof",
  upslope: "up the roof",
  east: "east",
  west: "west",
};

const pct = (value: number, reference: number) => (reference > 0 ? (value / reference - 1) * 100 : 0);
const signed = (value: number) => `${value >= 0 ? "+" : "−"}${Math.abs(value).toFixed(Math.abs(value) < 10 ? 1 : 0)} %`;
const angle = (tiltDeg: number, azimuthDeg: number) => (tiltDeg < 0.5 ? "flat" : `${Math.round(tiltDeg)}° facing ${compassPoint(azimuthDeg)} (${Math.round(azimuthDeg)}°)`);

function monthsLabel(months: readonly number[]) {
  if (months.length === 12) return "the year";
  return months.map((m) => MONTH_NAMES[m]).join(", ");
}

export function BestAngleSection({ view }: { view: SolarBestAngleView }) {
  const { report } = view;
  const months = report?.months ?? [];
  const seasonal = months.length > 0 && months.length < 12;
  return (
    <div className="solar-best-angle">
      <p className="solar-hint">
        Finds the tilt and direction that catch the most sun where you are looking, with the shading of the house and anything else in the model.
      </p>
      <button type="button" className="solar-wide-button primary" disabled={!view.targetLabel || view.running} onClick={view.onRun}>
        <Compass size={14} /> {view.running ? "Tracing sun and sky…" : view.targetLabel ? `Find best angle for ${view.targetLabel}` : "Find best angle"}
      </button>
      {!view.targetLabel ? <p className="solar-hint">Select placed panels in the model, or a roof face under Roof &amp; panels.</p> : null}
      {view.error ? <p className="solar-hint solar-error">{view.error}</p> : null}

      <div className="solar-form-row">
        <span>Best for</span>
        <div className="solar-segmented" role="group" aria-label="Months to optimise for">
          {SEASONS.map((season) => (
            <button key={season.id} type="button" title={season.title} className={view.season === season.id ? "active" : ""} onClick={() => view.onSeasonChange(season.id)}>
              {season.label}
            </button>
          ))}
        </div>
      </div>
      {view.season === "custom" ? (
        <div className="solar-month-picker" role="group" aria-label="Months to optimise for">
          {MONTH_NAMES.map((name, month) => {
            const on = view.customMonths.includes(month);
            return (
              <button
                key={name}
                type="button"
                title={name}
                className={on ? "active" : ""}
                aria-pressed={on}
                onClick={() => {
                  const next = on ? view.customMonths.filter((m) => m !== month) : [...view.customMonths, month].sort((a, b) => a - b);
                  if (next.length) view.onCustomMonthsChange(next);
                }}
              >
                {name[0]}
              </button>
            );
          })}
        </div>
      ) : null}

      {report && view.resultLabel ? (
        <>
          {!view.upToDate ? (
            <p className="solar-hint solar-warning">
              Shown for {view.resultLabel}. {view.targetLabel ? "The selection, model or site has changed since: run it again." : ""}
            </p>
          ) : null}
          <div className="solar-stats">
            <div>
              <strong>{report.best.tiltDeg < 0.5 ? "Flat" : `${Math.round(report.best.tiltDeg)}° ${compassPoint(report.best.azimuthDeg)}`}</strong>
              <span>{report.best.tiltDeg < 0.5 ? "best" : `best, bearing ${Math.round(report.best.azimuthDeg)}°`}</span>
            </div>
            <div>
              <strong>{Math.round(report.best.kwhM2)}</strong>
              <span>kWh/m² {seasonal ? "in those months" : "a year"}</span>
            </div>
          </div>
          <ul className="solar-best-facts">
            <li>
              Within 3 % of the best: tilt {Math.round(report.near.tiltMin)}–{Math.round(report.near.tiltMax)}°
              {report.near.tiltMax < 0.5 ? "" : report.near.anyAzimuth ? ", any direction" : `, facing ${Math.round(report.near.azimuthFrom)}° to ${Math.round(report.near.azimuthTo)}° (${arcLabel(report.near.azimuthFrom, report.near.azimuthTo)})`}.
            </li>
            <li>
              Flat: {Math.round(report.flat.kwhM2)} kWh/m², so the best angle is {signed(pct(report.best.kwhM2, report.flat.kwhM2))}.
            </li>
            {report.current && (view.resultKind === "panels" || report.current.tiltDeg >= 0.5) ? (
              <li>
                {view.resultKind === "panels" ? "The panels now" : "Lying on the face"} ({angle(report.current.tiltDeg, report.current.azimuthDeg)}): {Math.round(report.current.kwhM2)} kWh/m², {Math.round((report.current.kwhM2 / report.best.kwhM2) * 100)} % of the best.
              </li>
            ) : null}
            <li>
              Sun before noon {Math.round(report.split.morning)}, after noon {Math.round(report.split.afternoon)} kWh/m²
              {report.split.unshadedMorning > 0 && report.split.unshadedAfternoon > 0
                ? ` (${Math.round((report.split.morning / report.split.unshadedMorning) * 100)} % and ${Math.round((report.split.afternoon / report.split.unshadedAfternoon) * 100)} % of an open sky)`
                : ""}
              . {splitVerdict(report)}
            </li>
            <li>Shading leaves {Math.round(report.openShare * 100)} % of the light at the best angle{seasonal ? " in those months" : ""}.</li>
            {seasonal ? (
              <li>
                Over the year this angle gives {Math.round(report.best.annualKwhM2)} kWh/m², {report.annualCostPct.toFixed(1)} % less than the year&apos;s best ({angle(report.bestYear.tiltDeg, report.bestYear.azimuthDeg)}). In {monthsLabel(months)} it gives {Math.abs(report.seasonGainPct).toFixed(1)} % {report.seasonGainPct >= 0 ? "more" : "less"} than the year&apos;s best angle.
              </li>
            ) : null}
          </ul>
          {seasonal && report.seasonGainPct < 5 ? (
            <p className="solar-hint solar-warning">
              Aiming for these months gains little here: the shading takes most of the low sun whatever the angle. Panels where that sun gets through would do more.
            </p>
          ) : null}

          {report.mount ? (
            <div className="solar-best-mount">
              <p>
                <strong>Best you can mount{view.faceName ? ` on ${view.faceName}` : ""}:</strong>{" "}
                {report.mount.frameTiltDeg < 0.5 ? "flat on the roof" : `${report.mount.frameTiltDeg}° on a frame, leaning ${FACING_SHORT[report.mount.facing]}`}, which is {angle(report.mount.tiltDeg, report.mount.azimuthDeg)}:{" "}
                {Math.round(report.mount.kwhM2)} kWh/m², {Math.round((report.mount.kwhM2 / report.best.kwhM2) * 100)} % of the best.
              </p>
              <div className="solar-button-row">
                {view.canMountSelected ? (
                  <button type="button" onClick={view.onMountSelected} title="Re-mount the selected panels at this tilt and facing">
                    Mount selected panels this way
                  </button>
                ) : null}
                <button type="button" onClick={view.onUseForPlacement} title="Set the Place panels tilt and facing to this">
                  Use for next panels
                </button>
              </div>
              <p className="solar-hint">Frames lean along the face&apos;s edges, so the direction can differ a little from the best.</p>
            </div>
          ) : view.resultKind === "panels" ? (
            <p className="solar-hint">Analyse the roof to see the best angle you can mount on the face under these panels.</p>
          ) : null}

          {view.chart ? <AngleChart chart={view.chart} report={report} /> : null}

          <table className="solar-table solar-best-table">
            <thead>
              <tr>
                <th>Month</th>
                <th>Best angle</th>
                <th>kWh/m²</th>
                <th title="At the best angle for the months you chose">Chosen</th>
                <th>Flat</th>
              </tr>
            </thead>
            <tbody>
              {report.byMonth.map((row) => (
                <tr key={row.month} className={months.includes(row.month) && seasonal ? "active" : ""}>
                  <td>{MONTH_NAMES[row.month]}</td>
                  <td>{row.tiltDeg < 0.5 ? "flat" : `${Math.round(row.tiltDeg)}° ${compassPoint(row.azimuthDeg)}`}</td>
                  <td>{row.kwhM2.toFixed(1)}</td>
                  <td>{row.atChosenKwhM2.toFixed(1)}</td>
                  <td>{row.flatKwhM2.toFixed(1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="solar-hint">
            Sunlight reaching the panel surface (kWh/m²), traced from {view.resultKind === "panels" ? "each selected panel" : "points across the face"}; not AC output. Placed panels don&apos;t shade each other here.
          </p>
        </>
      ) : null}
    </div>
  );
}

function arcLabel(from: number, to: number) {
  const a = compassPoint(from), b = compassPoint(to);
  return a === b ? a : `${a} to ${b}`;
}

function splitVerdict(report: AngleReport) {
  const { morning, afternoon } = report.split;
  const total = morning + afternoon;
  if (total <= 0) return "";
  const share = afternoon / total;
  if (share > 0.56) return "The afternoon sun is stronger here, so the best angle turns west of due south (east of due north south of the equator).";
  if (share < 0.44) return "The morning sun is stronger here, so the best angle turns east of due south (west of due north south of the equator).";
  return "Morning and afternoon are about even.";
}

const DEG = Math.PI / 180;

/** Sky-dome chart: direction around the circle (north up), tilt outward from flat in the middle. */
function AngleChart({ chart, report }: { chart: NonNullable<SolarBestAngleView["chart"]>; report: AngleReport }) {
  const size = 230;
  const c = size / 2;
  const radius = c - 16;
  const { tilts, azimuths, totals } = chart;
  const maxTilt = tilts[tilts.length - 1] || 90;
  const tiltStep = tilts[1] - tilts[0] || 5;
  const azimuthStep = 360 / azimuths.length;
  let min = Infinity, max = -Infinity;
  for (const v of totals) {
    min = Math.min(min, v);
    max = Math.max(max, v);
  }
  const span = max - min || 1;
  const r = (tilt: number) => (Math.max(0, tilt) / maxTilt) * radius;
  const at = (rad: number, bearing: number): [number, number] => [c + rad * Math.sin(bearing * DEG), c - rad * Math.cos(bearing * DEG)];
  const f = (v: number) => v.toFixed(2);
  const cells = [];
  for (let ti = 0; ti < tilts.length; ti += 1) {
    const r1 = r(Math.min(maxTilt, tilts[ti] + tiltStep / 2));
    if (ti === 0) {
      const v = totals[0];
      cells.push(<circle key="flat" cx={c} cy={c} r={r1} fill={heatColourCss((v - min) / span)} opacity={report.near.cells[0] ? 1 : 0.5} />);
      continue;
    }
    const r0 = r(tilts[ti] - tiltStep / 2);
    for (let ai = 0; ai < azimuths.length; ai += 1) {
      const index = ti * azimuths.length + ai;
      const a0 = azimuths[ai] - azimuthStep / 2, a1 = azimuths[ai] + azimuthStep / 2;
      const [x0, y0] = at(r0, a0), [x1, y1] = at(r1, a0), [x2, y2] = at(r1, a1), [x3, y3] = at(r0, a1);
      cells.push(
        <path
          key={index}
          d={`M${f(x0)} ${f(y0)}L${f(x1)} ${f(y1)}A${f(r1)} ${f(r1)} 0 0 1 ${f(x2)} ${f(y2)}L${f(x3)} ${f(y3)}A${f(r0)} ${f(r0)} 0 0 0 ${f(x0)} ${f(y0)}Z`}
          fill={heatColourCss((totals[index] - min) / span)}
          opacity={report.near.cells[index] ? 1 : 0.5}
        >
          <title>{`${tilts[ti]}° facing ${compassPoint(azimuths[ai])} (${azimuths[ai]}°): ${Math.round(totals[index])} kWh/m²`}</title>
        </path>,
      );
    }
  }
  const marker = (tilt: number, bearing: number) => at(r(tilt), bearing);
  const [bx, by] = marker(report.best.tiltDeg, report.best.azimuthDeg);
  const current = report.current ? marker(report.current.tiltDeg, report.current.azimuthDeg) : null;
  const mount = report.mount ? marker(report.mount.tiltDeg, report.mount.azimuthDeg) : null;
  return (
    <figure className="solar-angle-chart">
      <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label="Sunlight at every tilt and direction">
        {cells}
        {[30, 60, 90].filter((t) => t <= maxTilt).map((t) => (
          <circle key={t} cx={c} cy={c} r={r(t)} className="solar-angle-ring" />
        ))}
        {(["N", "E", "S", "W"] as const).map((label, i) => {
          const [x, y] = at(radius + 9, i * 90);
          return (
            <text key={label} x={x} y={y + 3.5} textAnchor="middle" className="solar-angle-label">
              {label}
            </text>
          );
        })}
        {current ? <circle cx={current[0]} cy={current[1]} r={5} className="solar-angle-current" /> : null}
        {mount ? <rect x={mount[0] - 4} y={mount[1] - 4} width={8} height={8} transform={`rotate(45 ${mount[0]} ${mount[1]})`} className="solar-angle-mount" /> : null}
        <circle cx={bx} cy={by} r={4.5} className="solar-angle-best" />
      </svg>
      <figcaption>
        Centre = flat, edge = {maxTilt}° (vertical). Faded: more than 3 % below the best. <span className="solar-key best" /> best
        {current ? <><span className="solar-key current" /> now</> : null}
        {mount ? <><span className="solar-key mount" /> best you can mount</> : null}
      </figcaption>
    </figure>
  );
}
