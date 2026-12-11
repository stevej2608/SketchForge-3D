"use client";

import "./solar.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { clearSkyClimate, climateMatchesSite, fetchNasaPowerClimate, type MonthlyClimate } from "@/lib/solar/climate";
import { heatMapPixels } from "@/lib/solar/heatMap";
import { lengthDisplayUnit } from "@/lib/measurementUnits";
import {
  MOCK_MONTHLY_KWH,
  MOCK_PANEL_TYPES,
  MOCK_SURFACES,
  mockSystemKwp,
  mockYieldSummary,
} from "@/lib/solar/mockData";
import { defaultPanelTypeId, panelLibrary, projectPanelTypes, repairPanelTypeRefs, type PanelType } from "@/lib/solar/panelTypes";
import { cellValues, valueRange } from "@/lib/solar/shading";
import { DEFAULT_SOLAR_SITE, metresPerModelUnit, patchSolarSite, type SolarSite } from "@/lib/solar/site";
import { surfacesFromShading, type SolarSurface } from "@/lib/solar/surfaces";
import { sunAtClock, sunDirectionScene, sunPathForMonth, sunriseSunset } from "@/lib/solar/sunView";
import { buildShapeWorldGeometry } from "@/lib/shapeGeometry";
import type { WorkplaneShape, WorkplaneWorkspaceSettings } from "@/types/sketchforge";
import type { SolarHeatMap } from "./solarHeatMap";
import { SolarSidebar, type SolarAnalysisView } from "./SolarSidebar";
import { SolarTimeBar } from "./SolarTimeBar";
import { SunOverlay } from "./SunOverlay";
import { readPanelTypeDefaults, writePanelTypeDefaults } from "./panelTypeDefaults";
import { useSolarShading } from "./useSolarShading";

/** What the viewport needs to place its key light as the sun. */
export type SolarSunLight = {
  /** Unit vector toward the sun, scene space (Y up). */
  direction: [number, number, number];
  altitudeDeg: number;
};

type SolarModeProps = {
  workspace: WorkplaneWorkspaceSettings;
  /** Every shape in the project; visible, solid ones are the scene the analysis raycasts. */
  shapes: WorkplaneShape[];
  /** Persists a new site into the project's workspace settings. */
  onSiteChange: (site: SolarSite) => void;
  /** Persists the project's own panel types (built-ins excluded) into the workspace settings. */
  onPanelTypesChange: (panelTypes: PanelType[]) => void;
  onSunChange: (sun: SolarSunLight) => void;
  onHeatMapChange: (heatMap: SolarHeatMap | null) => void;
  onClose: () => void;
};

export type HeatMapPeriod = "year" | "month";

const BASE_KWP = mockSystemKwp(MOCK_SURFACES, MOCK_PANEL_TYPES);
/** Sample spacing and sun step for the in-app analysis. */
const CELL_SIZE_M = 0.25;
const SUN_STEP_MINUTES = 15;
const HEAT_MAP_LIFT_M = 0.03;

// NASA POWER climate per site, for this browser session (it never changes for a site).
const climateCache = new Map<string, MonthlyClimate>();

async function siteClimate(latitude: number, longitude: number): Promise<{ climate: MonthlyClimate; note?: string }> {
  const key = `${latitude.toFixed(4)},${longitude.toFixed(4)}`;
  const cached = climateCache.get(key);
  if (cached && climateMatchesSite(cached, latitude, longitude)) return { climate: cached };
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 12000);
  try {
    const climate = await fetchNasaPowerClimate(latitude, longitude, (input, init) => fetch(input, { ...init, signal: controller.signal }));
    climateCache.set(key, climate);
    return { climate };
  } catch {
    return { climate: clearSkyClimate(latitude, longitude), note: "NASA POWER unreachable: using clear skies, so figures read high" };
  } finally {
    window.clearTimeout(timer);
  }
}

/** One triangle soup of every visible, solid shape (holes and hidden shapes left out). */
function scenePositions(shapes: WorkplaneShape[]): Float32Array {
  const parts: ArrayLike<number>[] = [];
  let length = 0;
  for (const shape of shapes) {
    if (shape.hidden || shape.hole) continue;
    const geometry = buildShapeWorldGeometry(shape);
    const array = geometry.getAttribute("position")?.array;
    if (array && array.length) {
      parts.push(array);
      length += array.length;
    }
    geometry.dispose();
  }
  const out = new Float32Array(length);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export function SolarMode({ workspace, shapes, onSiteChange, onPanelTypesChange, onSunChange, onHeatMapChange, onClose }: SolarModeProps) {
  // The site lives in the workspace settings (saved with the project and in .skf).
  const site = workspace.site ?? DEFAULT_SOLAR_SITE;
  // Panel library: built-ins + the project's own types (workspace.panelTypes). A project
  // that has never had a library starts with the user's saved defaults.
  const [savedDefaults, setSavedDefaults] = useState<PanelType[]>(readPanelTypeDefaults);
  const projectTypes = workspace.panelTypes ?? savedDefaults;
  const panelTypes = useMemo(() => panelLibrary(projectTypes), [projectTypes]);
  const setPanelTypes = useCallback((library: PanelType[]) => onPanelTypesChange(projectPanelTypes(library)), [onPanelTypesChange]);
  const [surfaces, setSurfaces] = useState<SolarSurface[]>([]);
  const [month, setMonth] = useState(5);
  const [hour, setHour] = useState(14);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);

  // Sun from the NOAA engine for the 15th of the month this year, at local clock time.
  const [year] = useState(() => new Date().getFullYear());
  const { latitude, longitude, timezone } = site;
  const location = useMemo(() => ({ latitude, longitude, timezone }), [latitude, longitude, timezone]);
  const { sunrise, sunset } = useMemo(() => sunriseSunset(location, year, month), [location, year, month]);
  const sun = useMemo(() => sunAtClock(location, year, month, hour), [location, year, month, hour]);
  const path = useMemo(() => sunPathForMonth(location, year, month), [location, year, month]);
  const summerPath = useMemo(() => sunPathForMonth(location, year, 5), [location, year]);
  const winterPath = useMemo(() => sunPathForMonth(location, year, 11), [location, year]);

  useEffect(() => {
    onSunChange({ direction: sunDirectionScene(sun, site.northAngleDeg), altitudeDeg: sun.altitudeDeg });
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

  // ---------------------------------------------------------------- shading analysis
  const metresPerUnit = metresPerModelUnit(lengthDisplayUnit(workspace));
  const shading = useSolarShading();
  const [analysisInputs, setAnalysisInputs] = useState<{ shapes: WorkplaneShape[]; latitude: number; longitude: number; northAngleDeg: number; metresPerUnit: number } | null>(null);
  const [climateNote, setClimateNote] = useState<string | null>(null);
  const [climateSource, setClimateSource] = useState<MonthlyClimate["source"] | null>(null);
  const [selectedSurfaceId, setSelectedSurfaceId] = useState<string | null>(null);
  const [showHeatMap, setShowHeatMap] = useState(true);
  const [heatMapPeriod, setHeatMapPeriod] = useState<HeatMapPeriod>("year");
  const surfacesRef = useRef(surfaces);
  surfacesRef.current = surfaces;

  const analyse = useCallback(async () => {
    const inputs = { shapes, latitude, longitude, northAngleDeg: site.northAngleDeg, metresPerUnit };
    shading.setLabel("Getting climate data…");
    const { climate, note } = await siteClimate(latitude, longitude);
    const positions = scenePositions(shapes);
    if (positions.length === 0) {
      shading.fail("Nothing to analyse: add or show a model first.");
      return;
    }
    setAnalysisInputs(inputs);
    setClimateNote(note ?? null);
    setClimateSource(climate.source);
    shading.run(positions, climate, { metresPerUnit, northAngleDeg: site.northAngleDeg, cellSizeM: CELL_SIZE_M, maxCellsPerFace: 4000 }, SUN_STEP_MINUTES);
  }, [shapes, latitude, longitude, site.northAngleDeg, metresPerUnit, shading]);

  const result = shading.state.status === "done" ? shading.state.result : null;
  useEffect(() => {
    if (!result) return;
    const next = surfacesFromShading(result, surfacesRef.current, defaultPanelTypeId(panelTypes));
    setSurfaces(next);
    setSelectedSurfaceId((current) => (next.some((s) => s.id === current) ? current : next[0]?.id ?? null));
    // panelTypes only picks a default type for new faces; don't redo the surfaces when it changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);

  // A type can vanish under the surfaces (undo, import, another tab): fall back to the default type.
  useEffect(() => {
    setSurfaces((current) => {
      const repaired = repairPanelTypeRefs(current, panelTypes, defaultPanelTypeId(panelTypes));
      return repaired.some((surface, index) => surface !== current[index]) ? repaired : current;
    });
  }, [panelTypes]);

  const stale = Boolean(
    analysisInputs &&
      (analysisInputs.shapes !== shapes ||
        analysisInputs.latitude !== latitude ||
        analysisInputs.longitude !== longitude ||
        analysisInputs.northAngleDeg !== site.northAngleDeg ||
        analysisInputs.metresPerUnit !== metresPerUnit),
  );

  // Heat map: per-cell values on one colour scale shared by all faces.
  const heatValues = useMemo(() => {
    if (!result) return null;
    const period = heatMapPeriod === "month" ? month : null;
    const values = result.faces.map((face) => ({ grid: face.grid, values: cellValues(face, period) }));
    return { values, range: valueRange(values) };
  }, [result, heatMapPeriod, month]);

  const selectedFaceId = surfaces.find((s) => s.id === selectedSurfaceId)?.faceId ?? null;
  const heatMap = useMemo<SolarHeatMap | null>(() => {
    if (!result || !heatValues || !showHeatMap) return null;
    const { min, max } = heatValues.range;
    return {
      lift: HEAT_MAP_LIFT_M / metresPerUnit,
      faces: result.faces.map((face, index) => ({
        id: face.face.id,
        positions: face.positions,
        grid: face.grid,
        pixels: heatMapPixels(face.grid, heatValues.values[index].values, min, max),
        selected: face.face.id === selectedFaceId,
      })),
    };
  }, [result, heatValues, showHeatMap, selectedFaceId, metresPerUnit]);

  useEffect(() => {
    onHeatMapChange(heatMap);
  }, [heatMap, onHeatMapChange]);
  useEffect(() => () => onHeatMapChange(null), [onHeatMapChange]);

  const analysis: SolarAnalysisView = {
    state: shading.state,
    stale,
    climateSource,
    climateNote,
    showHeatMap,
    heatMapPeriod,
    range: heatValues?.range ?? null,
    onAnalyse: analyse,
    onShowHeatMapChange: setShowHeatMap,
    onHeatMapPeriodChange: setHeatMapPeriod,
  };

  const kWp = mockSystemKwp(surfaces.filter((s) => s.enabled), panelTypes);
  const monthlyKwh = useMemo(() => MOCK_MONTHLY_KWH.map((kwh) => (BASE_KWP > 0 ? (kwh * kWp) / BASE_KWP : 0)), [kWp]);
  const summary = mockYieldSummary(monthlyKwh, kWp);

  return (
    <div className="solar-mode">
      <SunOverlay hour={hour} sun={sun} path={path} summerPath={summerPath} winterPath={winterPath} northAngleDeg={site.northAngleDeg} />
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
        selectedSurfaceId={selectedSurfaceId}
        onSelectSurface={setSelectedSurfaceId}
        analysis={analysis}
        monthlyKwh={monthlyKwh}
        kWp={kWp}
        annualKwh={summary.annualKwh}
        specificYield={summary.specificYield}
        shadingLossPct={summary.shadingLossPct}
        month={month}
        onMonthChange={setMonth}
        onSiteChange={(patch) => onSiteChange(patchSolarSite(site, patch))}
        onPanelTypesChange={setPanelTypes}
        savedDefaultsCount={savedDefaults.length}
        onSaveDefaults={() => setSavedDefaults(writePanelTypeDefaults(panelTypes))}
        onSurfacesChange={setSurfaces}
        onClose={onClose}
      />
    </div>
  );
}
