"use client";

import "./solar.css";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  MOCK_MONTHLY_KWH,
  MOCK_PANEL_TYPES,
  MOCK_SURFACES,
  mockDayLength,
  mockSunDirectionScene,
  mockSunPosition,
  mockSystemKwp,
  mockYieldSummary,
  type MockPanelType,
  type MockSurface,
} from "@/lib/solar/mockData";
import { DEFAULT_SOLAR_SITE, patchSolarSite, type SolarSite } from "@/lib/solar/site";
import type { WorkplaneWorkspaceSettings } from "@/types/sketchforge";
import { SolarSidebar } from "./SolarSidebar";
import { SolarTimeBar } from "./SolarTimeBar";
import { SunOverlay } from "./SunOverlay";

/** What the viewport needs to place its key light as the sun. */
export type SolarSunLight = {
  /** Unit vector toward the sun, scene space (Y up). */
  direction: [number, number, number];
  altitudeDeg: number;
};

type SolarModeProps = {
  workspace: WorkplaneWorkspaceSettings;
  /** Persists a new site into the project's workspace settings. */
  onSiteChange: (site: SolarSite) => void;
  onSunChange: (sun: SolarSunLight) => void;
  onClose: () => void;
};

const BASE_KWP = mockSystemKwp(MOCK_SURFACES, MOCK_PANEL_TYPES);

export function SolarMode({ workspace, onSiteChange, onSunChange, onClose }: SolarModeProps) {
  // The site lives in the workspace settings (saved with the project and in .skf).
  const site = workspace.site ?? DEFAULT_SOLAR_SITE;
  const [panelTypes, setPanelTypes] = useState<MockPanelType[]>(MOCK_PANEL_TYPES);
  const [surfaces, setSurfaces] = useState<MockSurface[]>(MOCK_SURFACES);
  const [month, setMonth] = useState(5);
  const [hour, setHour] = useState(14);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);

  const { sunrise, sunset } = mockDayLength(site.latitude, month);
  const sun = useMemo(() => mockSunPosition(site.latitude, month, hour), [site.latitude, month, hour]);

  useEffect(() => {
    onSunChange({ direction: mockSunDirectionScene(sun, site.northAngleDeg), altitudeDeg: sun.altitudeDeg });
  }, [sun, site.northAngleDeg, onSunChange]);

  // Playback: advance the clock in daylight only, looping sunset back to sunrise.
  const dayRef = useRef({ sunrise, sunset, speed });
  dayRef.current = { sunrise, sunset, speed };
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const elapsed = Math.min(0.1, (now - last) / 1000);
      last = now;
      setHour((current) => {
        const { sunrise: rise, sunset: set, speed: rate } = dayRef.current;
        if (set - rise <= 0) return current;
        const start = current < rise || current >= set ? rise : current;
        const next = start + elapsed * rate;
        return next >= set ? rise : next;
      });
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  const kWp = mockSystemKwp(surfaces, panelTypes);
  const monthlyKwh = useMemo(() => MOCK_MONTHLY_KWH.map((kwh) => (BASE_KWP > 0 ? (kwh * kWp) / BASE_KWP : 0)), [kWp]);
  const summary = mockYieldSummary(monthlyKwh, kWp);

  return (
    <div className="solar-mode">
      <SunOverlay latitude={site.latitude} month={month} hour={hour} sun={sun} northAngleDeg={site.northAngleDeg} />
      <SolarTimeBar
        month={month}
        hour={hour}
        sunrise={sunrise}
        sunset={sunset}
        playing={playing}
        speed={speed}
        onMonthChange={setMonth}
        onHourChange={setHour}
        onPlayingChange={setPlaying}
        onSpeedChange={setSpeed}
      />
      <SolarSidebar
        site={site}
        scaleLabel={workspace.scale}
        unitsLabel={workspace.units}
        panelTypes={panelTypes}
        surfaces={surfaces}
        monthlyKwh={monthlyKwh}
        kWp={kWp}
        annualKwh={summary.annualKwh}
        specificYield={summary.specificYield}
        shadingLossPct={summary.shadingLossPct}
        month={month}
        onMonthChange={setMonth}
        onSiteChange={(patch) => onSiteChange(patchSolarSite(site, patch))}
        onPanelTypesChange={setPanelTypes}
        onSurfacesChange={setSurfaces}
        onClose={onClose}
      />
    </div>
  );
}
