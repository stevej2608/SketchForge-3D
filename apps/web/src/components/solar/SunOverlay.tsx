"use client";

import { formatClock, type SunPathPoint, type SunViewPosition } from "@/lib/solar/sunView";

type SunOverlayProps = {
  hour: number;
  sun: SunViewPosition;
  /** The selected month's sun path, plus the June and December paths drawn faintly. */
  path: SunPathPoint[];
  summerPath: SunPathPoint[];
  winterPath: SunPathPoint[];
  northAngleDeg: number;
};

const SIZE = 184;
const CENTER = SIZE / 2;
const RADIUS = 70;

/** Sky chart: horizon circle, zenith in the middle, true north up. */
function skyPoint(altitudeDeg: number, azimuthDeg: number) {
  const r = RADIUS * (1 - Math.max(0, altitudeDeg) / 90);
  const a = (azimuthDeg * Math.PI) / 180;
  return { x: CENTER + r * Math.sin(a), y: CENTER - r * Math.cos(a) };
}

function pathFor(points: SunViewPosition[]) {
  return points
    .map((point, index) => {
      const { x, y } = skyPoint(point.altitudeDeg, point.azimuthDeg);
      return `${index === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}

export function SunOverlay({ hour, sun, path, summerPath: summer, winterPath: winter, northAngleDeg }: SunOverlayProps) {
  const hourMarks = path.filter((point) => Math.abs(point.hour - Math.round(point.hour)) < 1e-6 && point.altitudeDeg > 2);
  const sunPoint = skyPoint(sun.altitudeDeg, sun.azimuthDeg);
  const sunUp = sun.altitudeDeg > 0;

  return (
    <div className="solar-sun-overlay" aria-label="Sun path and compass">
      <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} role="img" aria-label={`Sun at ${sun.altitudeDeg.toFixed(0)}° altitude, ${sun.azimuthDeg.toFixed(0)}° azimuth`}>
        <circle className="solar-sky-ring" cx={CENTER} cy={CENTER} r={RADIUS} />
        <circle className="solar-sky-ring faint" cx={CENTER} cy={CENTER} r={RADIUS * (2 / 3)} />
        <circle className="solar-sky-ring faint" cx={CENTER} cy={CENTER} r={RADIUS / 3} />
        {[0, 90, 180, 270].map((az) => {
          const end = skyPoint(0, az);
          return <line key={az} className="solar-sky-ring faint" x1={CENTER} y1={CENTER} x2={end.x} y2={end.y} />;
        })}
        {(["N", "E", "S", "W"] as const).map((label, index) => {
          const r = RADIUS + 11;
          const a = (index * 90 * Math.PI) / 180;
          return (
            <text key={label} className={`solar-compass-label ${label === "N" ? "north" : ""}`} x={CENTER + r * Math.sin(a)} y={CENTER - r * Math.cos(a) + 4} textAnchor="middle">
              {label}
            </text>
          );
        })}
        <path className="solar-sun-path seasonal" d={pathFor(summer)} />
        <path className="solar-sun-path seasonal" d={pathFor(winter)} />
        <path className="solar-sun-path" d={pathFor(path)} />
        {hourMarks.map((point) => {
          const { x, y } = skyPoint(point.altitudeDeg, point.azimuthDeg);
          return (
            <g key={point.hour}>
              <circle className="solar-hour-dot" cx={x} cy={y} r={1.8} />
              {Math.round(point.hour) % 2 === 0 ? (
                <text className="solar-hour-label" x={x} y={y - 4} textAnchor="middle">
                  {Math.round(point.hour)}
                </text>
              ) : null}
            </g>
          );
        })}
        {sunUp ? <circle className="solar-sun-dot" cx={sunPoint.x} cy={sunPoint.y} r={6} /> : null}
      </svg>
      <div className="solar-sun-readout">
        <span>{formatClock(hour)}</span>
        <span>{sunUp ? `alt ${sun.altitudeDeg.toFixed(0)}° · az ${sun.azimuthDeg.toFixed(0)}°` : "Sun below horizon"}</span>
        <span className="solar-north-hint" title="Model north angle (clockwise from the model's back, −Z)">
          <svg width="12" height="12" viewBox="-6 -6 12 12" style={{ transform: `rotate(${northAngleDeg}deg)` }} aria-hidden="true">
            <path d="M0,-5 L3,4 L0,2 L-3,4 Z" />
          </svg>
          N {northAngleDeg.toFixed(0)}°
        </span>
      </div>
    </div>
  );
}
