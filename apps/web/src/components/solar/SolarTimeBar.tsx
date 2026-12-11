"use client";

import { Pause, Play } from "lucide-react";
import { formatClock, MONTH_NAMES, SOLAR_VIEW_DAY } from "@/lib/solar/sunView";

export const SOLAR_PLAY_SPEEDS = [
  { value: 0.25, label: "15 min/s" },
  { value: 1, label: "1 h/s" },
  { value: 3, label: "3 h/s" },
] as const;

type SolarTimeBarProps = {
  month: number;
  hour: number;
  sunrise: number;
  sunset: number;
  playing: boolean;
  speed: number;
  onMonthChange: (month: number) => void;
  onHourChange: (hour: number) => void;
  onPlayingChange: (playing: boolean) => void;
  onSpeedChange: (speed: number) => void;
};

const pct = (hour: number) => `${(hour / 24) * 100}%`;

export function SolarTimeBar({ month, hour, sunrise, sunset, playing, speed, onMonthChange, onHourChange, onPlayingChange, onSpeedChange }: SolarTimeBarProps) {
  const step = (delta: number) => onHourChange((((hour + delta) % 24) + 24) % 24);

  return (
    <div className="solar-time-bar" role="toolbar" aria-label="Sun time controls">
      <div className="solar-month-picker" role="radiogroup" aria-label="Month">
        {MONTH_NAMES.map((name, index) => (
          <button
            key={name}
            type="button"
            role="radio"
            aria-checked={index === month}
            className={index === month ? "active" : ""}
            onClick={() => onMonthChange(index)}
          >
            {name}
          </button>
        ))}
      </div>
      <div className="solar-time-row">
        <button type="button" className="solar-round-button" aria-label={playing ? "Pause" : "Play"} title={playing ? "Pause" : "Play"} onClick={() => onPlayingChange(!playing)}>
          {playing ? <Pause size={16} /> : <Play size={16} />}
        </button>
        <button type="button" className="solar-step-button" title="Back 1 hour" onClick={() => step(-1)}>
          −1 h
        </button>
        <div className="solar-time-track">
          <div className="solar-time-night" style={{ left: 0, width: pct(sunrise) }} />
          <div className="solar-time-night" style={{ left: pct(sunset), right: 0 }} />
          <div className="solar-time-marker sunrise" style={{ left: pct(sunrise) }} title={`Sunrise ${formatClock(sunrise)}`}>
            <span>↑ {formatClock(sunrise)}</span>
          </div>
          <div className="solar-time-marker sunset" style={{ left: pct(sunset) }} title={`Sunset ${formatClock(sunset)}`}>
            <span>↓ {formatClock(sunset)}</span>
          </div>
          <input
            type="range"
            min={0}
            max={24}
            step={1 / 12}
            value={hour}
            aria-label="Time of day"
            aria-valuetext={formatClock(hour)}
            onChange={(event) => onHourChange(Number(event.target.value) % 24)}
          />
          <div className="solar-time-ticks" aria-hidden="true">
            {[0, 3, 6, 9, 12, 15, 18, 21, 24].map((tick) => (
              <span key={tick} style={{ left: pct(tick) }}>
                {tick}
              </span>
            ))}
          </div>
        </div>
        <button type="button" className="solar-step-button" title="Forward 1 hour" onClick={() => step(1)}>
          +1 h
        </button>
        <strong className="solar-clock">
          {formatClock(hour)}
          <small>{SOLAR_VIEW_DAY} {MONTH_NAMES[month]}</small>
        </strong>
        <select className="solar-speed" aria-label="Playback speed" value={speed} onChange={(event) => onSpeedChange(Number(event.target.value))}>
          {SOLAR_PLAY_SPEEDS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
