"use client";

import "./solar.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { clearSkyClimate, climateMatchesSite, fetchNasaPowerClimate, yearSkySamples, type MonthlyClimate } from "@/lib/solar/climate";
import { heatMapPixels } from "@/lib/solar/heatMap";
import { lengthDisplayUnit } from "@/lib/measurementUnits";
import { PANEL_LAYOUT_DEFAULTS, fillRegion, poseRectOnFrame, rectsOverlap, type PanelRect } from "@/lib/solar/panelLayout";
import {
  DEFAULT_PANEL_PLACEMENT,
  autoRowGap,
  axisVector,
  clampTilt,
  designSunDirection,
  facingAxis,
  moduleSides,
  mountRise,
  mountSpec,
  mountedPanelShape,
  normalizePanelPlacement,
  PANEL_MOUNT_LIMITS,
  panelMatchesType,
  panelMountOf,
  panelOrientationOf,
  remountPanelShape,
  samePanelPlacement,
  type MountSpec,
  type PanelMount,
  type PanelPlacementSettings,
  type RemountContext,
} from "@/lib/solar/panelMount";
import { defaultPanelTypeId, findPanelType, panelLibrary, projectPanelTypes, type PanelType } from "@/lib/solar/panelTypes";
import { angleReport, gridTotals, mountOptions, seasonMonths, type Season } from "@/lib/solar/bestAngle";
import { analysedFaces, arrayYield, arrayYieldCsv, optimalOrientation, panelFaceIndex, placedPanels, tracedShadingFactors } from "@/lib/solar/panelYield";
import { buildRayScene } from "@/lib/solar/rayScene";
import { analysisInputsKey, isSavableClimate, sameSavedAnalysis, savedSurfaceChoices, surfaceChoicesFromSaved, type SavedSolarAnalysis } from "@/lib/solar/projectData";
import { cellValues, valueRange, type ShadingResult } from "@/lib/solar/shading";
import { DEFAULT_SOLAR_SITE, metresPerModelUnit, patchSolarSite, type SolarSite } from "@/lib/solar/site";
import { northAngleShift, surfacesFromShading, type SolarSurface } from "@/lib/solar/surfaces";
import { sunAtClock, sunDirectionScene, sunPathForMonth, sunriseSunset } from "@/lib/solar/sunView";
import { buildShapeWorldGeometry } from "@/lib/shapeGeometry";
import type { WorkplaneShape, WorkplaneWorkspaceSettings } from "@/types/sketchforge";
import type { SolarHeatMap } from "./solarHeatMap";
import type { SolarCompass } from "./solarCompass";
import { compassRadius } from "@/lib/solar/compass";
import { createPanelPlacer, type PlacerContext, type SolarPlaceController } from "./panelPlacer";
import { SolarSidebar, type SolarAnalysisView, type SolarPlacementView, type SolarYieldView } from "./SolarSidebar";
import { SolarTimeBar } from "./SolarTimeBar";
import { SunOverlay } from "./SunOverlay";
import { readPanelTypeDefaults, readPlacementDefaults, writePanelTypeDefaults, writePlacementDefaults } from "./panelTypeDefaults";
import { readShowCompass, writeShowCompass } from "./viewPreferences";
import { useSolarShading } from "./useSolarShading";
import { useSolarBestAngle, type BestAngleTarget } from "./useSolarBestAngle";
import type { SolarBestAngleView } from "./BestAngleSection";

/** What the viewport needs to place its key light as the sun. */
export type SolarSunLight = {
  /** Unit vector toward the sun, scene space (Y up). */
  direction: [number, number, number];
  altitudeDeg: number;
};

/** Changes the project's shapes as one undoable step: `edit` gets the current shapes. */
export type SolarShapesEdit = (edit: (shapes: WorkplaneShape[]) => WorkplaneShape[], message: string) => void;

type SolarModeProps = {
  workspace: WorkplaneWorkspaceSettings;
  /** Every shape in the project; visible, solid ones are the scene the analysis raycasts. */
  shapes: WorkplaneShape[];
  /** Persists a new site into the project's workspace settings. */
  onSiteChange: (site: SolarSite) => void;
  /** Persists the project's own panel types (built-ins excluded) into the workspace settings. */
  onPanelTypesChange: (panelTypes: PanelType[]) => void;
  /** Persists the fetched climate, the analysis record (fingerprint + face choices) and the placement settings into the workspace settings. */
  onSolarDataChange: (patch: { solarClimate?: MonthlyClimate; solarAnalysis?: SavedSolarAnalysis; solarPlacement?: PanelPlacementSettings }) => void;
  /** Ids of the shapes selected in the editor (placed panels among them can be re-mounted). */
  selectedIds: readonly string[];
  /** Adds, removes or updates panel shapes. */
  onShapesEdit: SolarShapesEdit;
  onSunChange: (sun: SolarSunLight) => void;
  onHeatMapChange: (heatMap: SolarHeatMap | null) => void;
  /** Compass rose on the workplane grid (null hides it). */
  onCompassChange: (compass: SolarCompass | null) => void;
  /** Hands the viewport the Place Panels pointer handler while that mode is on. */
  onPlaceControllerChange: (controller: SolarPlaceController | null) => void;
  onClose: () => void;
};

export type HeatMapPeriod = "year" | "month";

/** Sample spacing and sun step for the in-app analysis. */
const CELL_SIZE_M = 0.25;
const SUN_STEP_MINUTES = 15;
const HEAT_MAP_LIFT_M = 0.03;
/** Best angle: how far above the roof (or panel underside) to look from, and the most points on a face. */
const ANGLE_POINT_LIFT_M = 0.1;
const ANGLE_MAX_FACE_POINTS = 64;

// NASA POWER climate per site, for this browser session (it never changes for a site).
const climateCache = new Map<string, MonthlyClimate>();

// The last finished analysis, so closing and reopening solar mode on an unchanged model
// doesn't run the worker again. Keyed by `analysisInputsKey`.
let lastAnalysis: { key: string; analysedAt: string; result: ShadingResult } | null = null;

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

/** Shapes that make up the building and its surroundings: everything but placed panels. */
function sceneShapes(shapes: WorkplaneShape[]) {
  return shapes.filter((shape) => !shape.solarPanel);
}

/** One triangle soup of every visible, solid shape (holes, hidden shapes and panels left out). */
function scenePositions(shapes: WorkplaneShape[]): Float32Array {
  const parts: ArrayLike<number>[] = [];
  let length = 0;
  for (const shape of shapes) {
    if (shape.hidden || shape.hole || shape.solarPanel) continue;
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

function sameItems<T>(a: readonly T[], b: readonly T[]) {
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

let panelIdCounter = 0;
function newPanelId() {
  panelIdCounter += 1;
  return `solar-panel-${Date.now().toString(36)}-${panelIdCounter.toString(36)}`;
}

/** A panel shape resized and recoloured to its type, keeping its underside, turn, mount and portrait/landscape. */
function syncPanelShape(shape: WorkplaneShape, type: PanelType, context: RemountContext): WorkplaneShape {
  if (panelMatchesType(shape, type, context.metresPerUnit)) return shape;
  return remountPanelShape(shape, type, panelMountOf(shape), panelOrientationOf(shape, context), context);
}

function downloadCsv(text: string, fileName: string) {
  const blob = new Blob([text], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

export function SolarMode({ workspace, shapes, selectedIds, onSiteChange, onPanelTypesChange, onSolarDataChange, onShapesEdit, onSunChange, onHeatMapChange, onCompassChange, onPlaceControllerChange, onClose }: SolarModeProps) {
  // The site lives in the workspace settings (saved with the project and in .skf).
  const site = workspace.site ?? DEFAULT_SOLAR_SITE;
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;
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

  // ---------------------------------------------------------------- climate
  // Fetched once per site (cached per session); the analysis and the yield share it.
  // A climate saved in the project is used while it matches the site, so no fetch is needed.
  const [climateState, setClimateState] = useState<{ climate: MonthlyClimate; note: string | null } | null>(() => {
    const saved = workspace.solarClimate;
    return saved && climateMatchesSite(saved, latitude, longitude) ? { climate: saved, note: null } : null;
  });
  const climateRequest = useRef<Promise<{ climate: MonthlyClimate; note: string | null }> | null>(null);
  const loadClimate = useCallback(() => {
    if (climateState && climateMatchesSite(climateState.climate, latitude, longitude)) return Promise.resolve(climateState);
    const saved = workspaceRef.current.solarClimate;
    if (saved && climateMatchesSite(saved, latitude, longitude)) {
      const state = { climate: saved, note: null };
      setClimateState(state);
      return Promise.resolve(state);
    }
    const request = siteClimate(latitude, longitude).then(({ climate, note }) => ({ climate, note: note ?? null }));
    climateRequest.current = request;
    request.then((state) => {
      if (climateRequest.current !== request) return;
      setClimateState(state);
      if (isSavableClimate(state.climate) && JSON.stringify(workspaceRef.current.solarClimate) !== JSON.stringify(state.climate)) {
        onSolarDataChange({ solarClimate: state.climate });
      }
    });
    return request;
  }, [climateState, latitude, longitude, onSolarDataChange]);
  useEffect(() => {
    void loadClimate();
    // Only when the site moves; loadClimate itself changes once the climate arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latitude, longitude]);
  const climate = climateState && climateMatchesSite(climateState.climate, latitude, longitude) ? climateState.climate : null;
  const samples = useMemo(() => (climate ? yearSkySamples(climate, { stepMinutes: SUN_STEP_MINUTES }) : null), [climate]);
  const best = useMemo(() => (climate ? optimalOrientation(yearSkySamples(climate, { stepMinutes: 30 })) : null), [climate]);

  // ---------------------------------------------------------------- shading analysis
  const metresPerUnit = metresPerModelUnit(lengthDisplayUnit(workspace));
  const shading = useSolarShading();
  const buildingShapes = useMemo(() => sceneShapes(shapes), [shapes]);
  const [analysisInputs, setAnalysisInputs] = useState<{ shapes: WorkplaneShape[]; latitude: number; longitude: number; northAngleDeg: number; metresPerUnit: number } | null>(null);
  const [selectedSurfaceId, setSelectedSurfaceId] = useState<string | null>(null);
  const [showHeatMap, setShowHeatMap] = useState(true);
  const [heatMapPeriod, setHeatMapPeriod] = useState<HeatMapPeriod>("year");
  const surfacesRef = useRef(surfaces);
  surfacesRef.current = surfaces;

  // Fingerprint and time of the analysis being run or shown, and the note shown when a
  // saved analysis was re-run on a changed model.
  type AnalysisRun = { key: string; analysedAt: string; northAngleDeg: number };
  const runRef = useRef<AnalysisRun | null>(null);
  const [surfacesSource, setSurfacesSource] = useState<AnalysisRun | null>(null);
  const surfacesSourceRef = useRef(surfacesSource);
  surfacesSourceRef.current = surfacesSource;
  const [restoreNote, setRestoreNote] = useState<string | null>(null);

  const analyse = useCallback(async (mode: "user" | "restore" = "user") => {
    const inputs = { shapes: buildingShapes, latitude, longitude, northAngleDeg: site.northAngleDeg, metresPerUnit };
    if (mode === "user") setRestoreNote(null);
    shading.setLabel("Getting climate data…");
    const { climate: analysisClimate } = await loadClimate();
    const positions = scenePositions(shapes);
    if (positions.length === 0) {
      if (mode === "restore") shading.reset();
      else shading.fail("Nothing to analyse: add or show a model first.");
      return;
    }
    const key = analysisInputsKey({
      positions,
      latitude,
      longitude,
      northAngleDeg: site.northAngleDeg,
      metresPerUnit,
      cellSizeM: CELL_SIZE_M,
      stepMinutes: SUN_STEP_MINUTES,
      climate: analysisClimate,
    });
    if (mode === "restore") {
      const saved = workspaceRef.current.solarAnalysis;
      setRestoreNote(
        saved && saved.inputsKey !== key
          ? "The model, site or climate has changed since this analysis was saved, so it was re-run. Face names and ticks were kept on faces with the same tilt, direction and area: check them."
          : null,
      );
    }
    setAnalysisInputs(inputs);
    if (lastAnalysis?.key === key) {
      runRef.current = { key, analysedAt: lastAnalysis.analysedAt, northAngleDeg: site.northAngleDeg };
      shading.restore(lastAnalysis.result);
      return;
    }
    runRef.current = { key, analysedAt: "", northAngleDeg: site.northAngleDeg };
    shading.run(positions, analysisClimate, { metresPerUnit, northAngleDeg: site.northAngleDeg, cellSizeM: CELL_SIZE_M, maxCellsPerFace: 4000 }, SUN_STEP_MINUTES);
  }, [buildingShapes, shapes, latitude, longitude, site.northAngleDeg, metresPerUnit, shading, loadClimate]);

  // A project with a saved analysis re-runs it on opening (or reuses this session's result).
  const restoredOnOpen = useRef(false);
  useEffect(() => {
    if (restoredOnOpen.current) return;
    restoredOnOpen.current = true;
    if (workspace.solarAnalysis) void analyse("restore");
    // Once, on opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const result = shading.state.status === "done" ? shading.state.result : null;
  useEffect(() => {
    if (!result) return;
    const run = runRef.current;
    if (run) {
      if (!run.analysedAt) run.analysedAt = run.key === workspaceRef.current.solarAnalysis?.inputsKey ? workspaceRef.current.solarAnalysis.analysedAt : new Date().toISOString();
      lastAnalysis = { key: run.key, analysedAt: run.analysedAt, result };
    }
    // First result after opening: match against the choices saved in the project. Azimuths
    // are shifted if north was turned since the previous faces were worked out.
    const saved = workspaceRef.current.solarAnalysis;
    const fromCurrent = surfacesRef.current.length > 0;
    const previous = fromCurrent ? surfacesRef.current : surfaceChoicesFromSaved(saved?.faces ?? []);
    const previousNorth = (fromCurrent ? surfacesSourceRef.current?.northAngleDeg : saved?.northAngleDeg) ?? run?.northAngleDeg ?? 0;
    const next = surfacesFromShading(result, previous, northAngleShift(previousNorth, run?.northAngleDeg ?? previousNorth));
    setSurfaces(next);
    setSurfacesSource(run ? { ...run } : null);
    setSelectedSurfaceId((current) => (next.some((s) => s.id === current) ? current : next[0]?.id ?? null));
  }, [result]);

  // Save the analysis record and the face choices whenever they change.
  useEffect(() => {
    if (!surfacesSource) return;
    const next: SavedSolarAnalysis = {
      inputsKey: surfacesSource.key,
      analysedAt: surfacesSource.analysedAt,
      northAngleDeg: surfacesSource.northAngleDeg,
      faces: savedSurfaceChoices(surfaces),
    };
    if (sameSavedAnalysis(workspaceRef.current.solarAnalysis, next)) return;
    onSolarDataChange({ solarAnalysis: next });
  }, [surfaces, surfacesSource, onSolarDataChange]);
  const faces = useMemo(() => (result ? analysedFaces(result.faces) : []), [result]);

  // Placed panels don't make the analysis stale: they aren't part of the analysed scene.
  const stale = Boolean(
    analysisInputs &&
      (!sameItems(analysisInputs.shapes, buildingShapes) ||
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

  // Compass rose on the grid, so the north angle can be lined up with the model by eye.
  // Remembered in this browser, so turning it off holds the next time the panel is opened.
  const [showCompass, setShowCompassState] = useState(readShowCompass);
  const setShowCompass = useCallback((show: boolean) => {
    setShowCompassState(show);
    writeShowCompass(show);
  }, []);
  const roseRadius = compassRadius(workspace.width, workspace.depth);
  useEffect(() => {
    onCompassChange(showCompass ? { northAngleDeg: site.northAngleDeg, radius: roseRadius } : null);
  }, [showCompass, site.northAngleDeg, roseRadius, onCompassChange]);
  useEffect(() => () => onCompassChange(null), [onCompassChange]);

  // ---------------------------------------------------------------- placed panels
  const panelShapes = useMemo(() => shapes.filter((shape) => shape.solarPanel), [shapes]);
  const panels = useMemo(() => placedPanels(shapes, site.northAngleDeg), [shapes, site.northAngleDeg]);
  const maxPanelHeight = 1.5 / metresPerUnit;
  const panelsByFace = useMemo(() => {
    const byFace: { id: string; rect: PanelRect }[][] = faces.map(() => []);
    for (const panel of panels) {
      const index = panelFaceIndex(panel, faces, maxPanelHeight);
      if (index >= 0) byFace[index].push({ id: panel.id, rect: poseRectOnFrame(faces[index].outline.frame, panel) });
    }
    return byFace;
  }, [panels, faces, maxPanelHeight]);

  const [placing, setPlacing] = useState(false);
  const [placeNote, setPlaceNote] = useState<string | null>(null);
  // Place panels settings: what the next panel gets. Saved in the project; a project that
  // has none starts with the user's saved defaults.
  const [savedPlacement, setSavedPlacement] = useState<PanelPlacementSettings | undefined>(readPlacementDefaults);
  const settings = workspace.solarPlacement ?? savedPlacement ?? DEFAULT_PANEL_PLACEMENT;
  const updateSettings = useCallback(
    (patch: Partial<PanelPlacementSettings>) => {
      const current = workspaceRef.current.solarPlacement ?? savedPlacement ?? DEFAULT_PANEL_PLACEMENT;
      const next = normalizePanelPlacement({ ...current, ...patch });
      if (next && !samePanelPlacement(workspaceRef.current.solarPlacement, next)) onSolarDataChange({ solarPlacement: next });
    },
    [savedPlacement, onSolarDataChange],
  );
  const placeType = findPanelType(panelTypes, settings.panelTypeId) ?? findPanelType(panelTypes, defaultPanelTypeId(panelTypes))!;
  const { orientation, setbackM } = settings;
  const mount = useMemo<PanelMount>(() => ({ tiltDeg: settings.tiltDeg, facing: settings.facing }), [settings.tiltDeg, settings.facing]);
  const designSun = useMemo(() => designSunDirection(latitude, site.northAngleDeg), [latitude, site.northAngleDeg]);
  // One layout spec per face: which way tilted panels face there, and their row gap.
  const faceSpecs = useMemo(
    () =>
      faces.map(({ outline: { frame } }) => {
        // A flat panel's portrait/landscape is read against down the roof (equator on a flat roof).
        const facing = facingAxis(frame, mount.tiltDeg > 0 ? mount.facing : "downslope", latitude, site.northAngleDeg);
        const { along } = moduleSides(placeType, orientation, metresPerUnit);
        const rowGap =
          settings.rowGapM !== null ? settings.rowGapM / metresPerUnit : autoRowGap(frame.normal, axisVector(frame, facing), mountRise(along, mount.tiltDeg), designSun);
        return mountSpec(placeType, orientation, mount, facing, metresPerUnit, setbackM, mount.tiltDeg > 0 ? rowGap : 0);
      }),
    [faces, mount, latitude, site.northAngleDeg, placeType, orientation, metresPerUnit, settings.rowGapM, designSun, setbackM],
  );
  const faceSpecsRef = useRef<MountSpec[]>(faceSpecs);
  faceSpecsRef.current = faceSpecs;

  const addPanels = useCallback(
    (faceIndex: number, rects: PanelRect[]) => {
      const face = faces[faceIndex];
      const spec = faceSpecsRef.current[faceIndex];
      if (!face || !spec || rects.length === 0) return;
      const added = rects.map((rect) =>
        mountedPanelShape(face.outline.frame, rect, spec, { id: newPanelId(), name: placeType.name, colour: placeType.colour, panelTypeId: placeType.id, metresPerUnit }),
      );
      setPlaceNote(null);
      onShapesEdit((current) => [...current, ...added], `Placed ${added.length} panel${added.length === 1 ? "" : "s"}`);
    },
    [faces, placeType, metresPerUnit, onShapesEdit],
  );
  const removePanels = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      const gone = new Set(ids);
      setPlaceNote(null);
      onShapesEdit((current) => current.filter((shape) => !gone.has(shape.id)), `Removed ${ids.length} panel${ids.length === 1 ? "" : "s"}`);
    },
    [onShapesEdit],
  );

  // The placer reads the latest context through a ref, so its identity never changes.
  const placerContext = useRef<PlacerContext | null>(null);
  placerContext.current = faces.length
    ? {
        faces,
        usable: faces.map((_, index) => surfaces[index]?.enabled ?? true),
        specFor: (faceIndex) => faceSpecsRef.current[faceIndex],
        lift: (PANEL_LAYOUT_DEFAULTS.standoffM + PANEL_LAYOUT_DEFAULTS.thicknessM) / metresPerUnit,
        panelsByFace,
        onPlace: addPanels,
        onRemove: removePanels,
        onNote: setPlaceNote,
      }
    : null;
  const placer = useMemo(() => createPanelPlacer(() => placerContext.current), []);
  const placeActive = placing && faces.length > 0;
  useEffect(() => {
    onPlaceControllerChange(placeActive ? placer : null);
  }, [placeActive, placer, onPlaceControllerChange]);
  useEffect(() => () => onPlaceControllerChange(null), [onPlaceControllerChange]);
  useEffect(() => {
    if (!placeActive) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPlacing(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [placeActive]);

  // Editing a panel type resizes and recolours every panel of that type.
  const shapesRef = useRef(shapes);
  shapesRef.current = shapes;
  const syncedLibrary = useRef({ panelTypes, metresPerUnit });
  const remountContext = useMemo<RemountContext>(() => ({ latitude, northAngleDeg: site.northAngleDeg, metresPerUnit }), [latitude, site.northAngleDeg, metresPerUnit]);
  const remountContextRef = useRef(remountContext);
  remountContextRef.current = remountContext;
  useEffect(() => {
    if (syncedLibrary.current.panelTypes === panelTypes && syncedLibrary.current.metresPerUnit === metresPerUnit) return;
    syncedLibrary.current = { panelTypes, metresPerUnit };
    const needsSync = shapesRef.current.some((shape) => {
      const type = shape.solarPanel && findPanelType(panelTypes, shape.solarPanel.panelTypeId);
      return type ? syncPanelShape(shape, type, remountContextRef.current) !== shape : false;
    });
    if (!needsSync) return;
    onShapesEdit(
      (current) =>
        current.map((shape) => {
          const type = shape.solarPanel && findPanelType(panelTypes, shape.solarPanel.panelTypeId);
          return type ? syncPanelShape(shape, type, remountContextRef.current) : shape;
        }),
      "Updated panels to their panel type",
    );
  }, [panelTypes, metresPerUnit, onShapesEdit]);

  // Switch some panels to another type (when deleting a type that's in use).
  const retypePanels = useCallback(
    (items: { id: string; panelTypeId: string }[]) => {
      const next = new Map(items.map((item) => [item.id, item.panelTypeId]));
      onShapesEdit(
        (current) =>
          current.map((shape) => {
            const typeId = next.get(shape.id);
            const type = typeId && shape.solarPanel?.panelTypeId !== typeId ? findPanelType(panelTypes, typeId) : undefined;
            return type ? syncPanelShape(shape, type, remountContext) : shape;
          }),
        "Switched panels to another type",
      );
    },
    [onShapesEdit, panelTypes, remountContext],
  );

  const fillFace = (faceIndex: number) => {
    const face = faces[faceIndex];
    if (!face) return;
    const spec = faceSpecs[faceIndex];
    if (!spec) return;
    const rects = fillRegion(face.outline, spec, panelsByFace[faceIndex]?.map((panel) => panel.rect) ?? []);
    if (rects.length) addPanels(faceIndex, rects);
    else setPlaceNote(`No room for another ${placeType.name} on ${surfaces[faceIndex]?.name ?? "this face"}.`);
  };

  // Selected panels: re-mount them, and the change becomes the default for the next panel.
  const selectedPanels = useMemo(() => {
    const selected = new Set(selectedIds);
    return panelShapes.filter((shape) => selected.has(shape.id));
  }, [panelShapes, selectedIds]);
  const remountSelected = (patch: { tiltDeg?: number; facing?: PanelMount["facing"]; orientation?: PanelPlacementSettings["orientation"] }) => {
    const ids = new Set(selectedPanels.map((shape) => shape.id));
    if (ids.size === 0) return;
    onShapesEdit(
      (current) =>
        current.map((shape) => {
          if (!ids.has(shape.id) || !shape.solarPanel) return shape;
          const type = findPanelType(panelTypes, shape.solarPanel.panelTypeId);
          if (!type) return shape;
          const now = panelMountOf(shape);
          const nextMount = { tiltDeg: clampTilt(patch.tiltDeg ?? now.tiltDeg), facing: patch.facing ?? now.facing };
          return remountPanelShape(shape, type, nextMount, patch.orientation ?? panelOrientationOf(shape, remountContext), remountContext);
        }),
      `Re-mounted ${ids.size} panel${ids.size === 1 ? "" : "s"}`,
    );
    updateSettings(patch);
  };
  const pickUpSettings = () => {
    const shape = selectedPanels[0];
    if (!shape?.solarPanel) return;
    const now = panelMountOf(shape);
    updateSettings({ panelTypeId: shape.solarPanel.panelTypeId, orientation: panelOrientationOf(shape, remountContext), tiltDeg: now.tiltDeg, facing: now.facing });
    setPlaceNote(null);
  };
  const selectionView = useMemo(() => {
    if (selectedPanels.length === 0) return null;
    const mounts = selectedPanels.map(panelMountOf);
    const orientations = selectedPanels.map((shape) => panelOrientationOf(shape, remountContext));
    const same = <T,>(values: T[]) => values.every((value) => value === values[0]);
    return {
      count: selectedPanels.length,
      tiltDeg: same(mounts.map((m) => m.tiltDeg)) ? mounts[0].tiltDeg : null,
      facing: same(mounts.map((m) => m.facing)) ? mounts[0].facing : null,
      orientation: same(orientations) ? orientations[0] : null,
    };
  }, [selectedPanels, remountContext]);
  const selectedFaceIndex = surfaces.findIndex((surface) => surface.id === selectedSurfaceId);
  const shownSpec = faceSpecs[selectedFaceIndex >= 0 ? selectedFaceIndex : 0];
  const autoGapM = shownSpec && mount.tiltDeg > 0 && settings.rowGapM === null ? ((shownSpec.rowGapU ?? 0) + (shownSpec.rowGapV ?? 0)) * metresPerUnit : null;

  // ---------------------------------------------------------------- yield
  // Bumped whenever the building (not the panels) changes: rebuilds the shadow scene and
  // shows an old best-angle result as out of date.
  const sceneVersion = useRef({ shapes: buildingShapes, version: 0 });
  if (!sameItems(sceneVersion.current.shapes, buildingShapes)) sceneVersion.current = { shapes: buildingShapes, version: sceneVersion.current.version + 1 };
  const sceneVersionNumber = sceneVersion.current.version;
  // Each panel's shading is traced from its own top for its own plane (a few ms a panel),
  // so a tilted panel is credited for which way it faces the shade. Cached per panel pose.
  const shadowScene = useMemo(
    () => buildRayScene(scenePositions(sceneVersion.current.shapes)),
    // The building's version, not the shapes array (which changes with every panel).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sceneVersionNumber],
  );
  const shadingCache = useRef<{ base: string; factors: Map<string, number[]> }>({ base: "", factors: new Map() });
  const panelShading = useMemo(() => {
    if (!samples) return undefined;
    const base = `${sceneVersionNumber}|${site.northAngleDeg}|${metresPerUnit}|${climate?.source}|${climate?.retrievedAt ?? ""}|${latitude},${longitude}`;
    if (shadingCache.current.base !== base) shadingCache.current = { base, factors: new Map() };
    const cache = shadingCache.current.factors;
    const out = new Map<string, number[]>();
    for (const panel of panels) {
      const key = [...panel.centre, ...panel.normal].map((v) => v.toFixed(4)).join(",") + `|${panel.width.toFixed(4)}|${panel.depth.toFixed(4)}`;
      let factors = cache.get(key);
      if (!factors) {
        factors = tracedShadingFactors(shadowScene, panel, samples, site.northAngleDeg, metresPerUnit);
        cache.set(key, factors);
      }
      out.set(panel.id, factors);
    }
    return out;
  }, [samples, panels, shadowScene, sceneVersionNumber, site.northAngleDeg, metresPerUnit, climate, latitude, longitude]);
  const yieldResult = useMemo(
    () => (samples ? arrayYield(panels, panelTypes, samples, faces, { metresPerUnit, maxHeightM: 1.5, panelShading }) : null),
    [samples, panels, panelTypes, faces, metresPerUnit, panelShading],
  );
  const faceNames = useMemo(() => surfaces.map((surface) => surface.name), [surfaces]);

  // ---------------------------------------------------------------- best angle
  // Traces the sun and sky from the selected panels (or the selected face) and sweeps every
  // tilt and direction there, so shading by the house counts. Run on demand.
  const bestAngle = useSolarBestAngle();
  const [angleSeason, setAngleSeason] = useState<Season>("year");
  const [angleCustomMonths, setAngleCustomMonths] = useState<number[]>(() => seasonMonths("winter", latitude));
  const angleTarget = useMemo<BestAngleTarget | null>(() => {
    const lift = ANGLE_POINT_LIFT_M / metresPerUnit;
    const base = `${sceneVersionNumber}|${latitude},${longitude},${site.northAngleDeg}|${metresPerUnit}`;
    const ids = new Set(selectedPanels.map((shape) => shape.id));
    const poses = panels.filter((panel) => ids.has(panel.id));
    if (poses.length) {
      const first = poses[0];
      const sameAngle = poses.every((p) => Math.abs(p.tiltDeg - first.tiltDeg) < 0.5 && (p.tiltDeg < 0.5 || Math.abs(((p.azimuthDeg - first.azimuthDeg + 540) % 360) - 180) < 0.5));
      const points = poses.map((p) => p.baseCentre.map((value, k) => value + p.baseNormal[k] * lift) as [number, number, number]);
      return {
        key: `panels:${points.map((point) => point.map((v) => v.toFixed(2)).join(",")).join(";")}|${base}`,
        kind: "panels",
        label: `${poses.length} selected panel${poses.length === 1 ? "" : "s"}`,
        faceIndex: panelFaceIndex(first, faces, maxPanelHeight),
        current: sameAngle ? { tiltDeg: first.tiltDeg, azimuthDeg: first.tiltDeg < 0.5 ? 180 : first.azimuthDeg } : null,
        points,
      };
    }
    const face = result && selectedFaceIndex >= 0 ? result.faces[selectedFaceIndex] : null;
    if (!face) return null;
    const { grid } = face;
    const inside: number[] = [];
    for (let cell = 0; cell < grid.inside.length; cell += 1) if (grid.inside[cell]) inside.push(cell);
    const stride = Math.max(1, Math.ceil(inside.length / ANGLE_MAX_FACE_POINTS));
    const points = inside
      .filter((_, i) => i % stride === 0)
      .map((cell) => [0, 1, 2].map((k) => grid.points[cell * 3 + k] + grid.normal[k] * lift) as [number, number, number]);
    return {
      key: `face:${face.face.id}|${base}`,
      kind: "face",
      label: surfaces[selectedFaceIndex]?.name ?? `Face ${selectedFaceIndex + 1}`,
      faceIndex: selectedFaceIndex,
      current: { tiltDeg: face.face.tiltDeg, azimuthDeg: face.face.azimuthDeg },
      points,
    };
  }, [selectedPanels, panels, faces, maxPanelHeight, result, selectedFaceIndex, surfaces, metresPerUnit, sceneVersionNumber, latitude, longitude, site.northAngleDeg]);

  const runBestAngle = useCallback(async () => {
    if (!angleTarget) return;
    const { climate: angleClimate } = await loadClimate();
    bestAngle.run({ target: angleTarget, positions: scenePositions(shapes), climate: angleClimate, stepMinutes: SUN_STEP_MINUTES, northAngleDeg: site.northAngleDeg });
  }, [angleTarget, loadClimate, bestAngle, shapes, site.northAngleDeg]);

  const angleRun = bestAngle.state.status === "done" ? bestAngle.state.run : null;
  const angleSamples = useMemo(() => (angleRun ? yearSkySamples(angleRun.climate, { stepMinutes: angleRun.stepMinutes }) : null), [angleRun]);
  const chosenMonthsKey = angleSeason === "custom" ? angleCustomMonths.join(",") : `${angleSeason}|${latitude >= 0}`;
  const chosenMonths = useMemo(
    () => (angleSeason === "custom" ? angleCustomMonths : seasonMonths(angleSeason, latitude)),
    // Keyed on the months themselves, not the array's identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chosenMonthsKey],
  );
  const angleUpToDate = Boolean(angleRun && angleTarget && angleTarget.key === angleRun.target.key);
  // The present angle follows the live selection (e.g. after re-mounting the panels this way).
  const angleCurrent = angleUpToDate ? angleTarget!.current : angleRun?.target.current ?? null;
  const angleMounts = useMemo(() => {
    const face = angleRun ? faces[angleRun.target.faceIndex] : undefined;
    return face ? mountOptions(face.outline.frame, latitude, site.northAngleDeg, PANEL_MOUNT_LIMITS.tiltDeg.max, 5) : null;
  }, [angleRun, faces, latitude, site.northAngleDeg]);
  const angleReportValue = useMemo(
    () =>
      angleRun && angleSamples
        ? angleReport({ exposure: angleRun.exposure, months: angleSamples, grid: angleRun.grid, chosen: chosenMonths, current: angleCurrent, mounts: angleMounts ?? undefined })
        : null,
    [angleRun, angleSamples, chosenMonths, angleCurrent, angleMounts],
  );
  const angleTotals = useMemo(() => (angleRun ? gridTotals(angleRun.grid, chosenMonths) : null), [angleRun, chosenMonths]);
  const angleMount = angleReportValue?.mount ?? null;

  const bestAngleView: SolarBestAngleView = {
    targetLabel: angleTarget?.label ?? null,
    running: bestAngle.state.status === "running",
    error: bestAngle.state.status === "error" ? bestAngle.state.message : null,
    resultLabel: angleRun?.target.label ?? null,
    resultKind: angleRun?.target.kind ?? null,
    upToDate: angleUpToDate,
    report: angleReportValue,
    chart: angleRun && angleTotals ? { tilts: angleRun.grid.tilts, azimuths: angleRun.grid.azimuths, totals: angleTotals } : null,
    season: angleSeason,
    customMonths: angleCustomMonths,
    latitude,
    onSeasonChange: setAngleSeason,
    onCustomMonthsChange: setAngleCustomMonths,
    onRun: () => void runBestAngle(),
    faceName: angleRun && angleRun.target.faceIndex >= 0 ? surfaces[angleRun.target.faceIndex]?.name ?? null : null,
    canMountSelected: Boolean(angleMount && angleUpToDate && angleRun?.target.kind === "panels" && selectedPanels.length),
    onMountSelected: () => angleMount && remountSelected({ tiltDeg: angleMount.frameTiltDeg, facing: angleMount.facing }),
    onUseForPlacement: () => angleMount && updateSettings({ tiltDeg: angleMount.frameTiltDeg, facing: angleMount.facing }),
  };

  const analysis: SolarAnalysisView = {
    state: shading.state,
    stale,
    climateSource: climate?.source ?? null,
    climateNote: climateState?.note ?? null,
    restoreNote,
    showHeatMap,
    heatMapPeriod,
    range: heatValues?.range ?? null,
    onAnalyse: () => void analyse("user"),
    onShowHeatMapChange: setShowHeatMap,
    onHeatMapPeriodChange: setHeatMapPeriod,
  };

  const placement: SolarPlacementView = {
    placing: placeActive,
    canPlace: faces.length > 0,
    onPlacingChange: (next) => {
      setPlacing(next);
      setPlaceNote(null);
    },
    panelTypeId: placeType.id,
    onPanelTypeIdChange: (panelTypeId) => updateSettings({ panelTypeId }),
    orientation,
    onOrientationChange: (next) => updateSettings({ orientation: next }),
    setbackM,
    onSetbackChange: (value) => updateSettings({ setbackM: value }),
    tiltDeg: settings.tiltDeg,
    onTiltChange: (tiltDeg) => updateSettings({ tiltDeg }),
    facing: settings.facing,
    onFacingChange: (facing) => updateSettings({ facing }),
    rowGapM: settings.rowGapM,
    autoRowGapM: autoGapM,
    autoRowGapFace: autoGapM !== null ? surfaces[selectedFaceIndex >= 0 ? selectedFaceIndex : 0]?.name ?? null : null,
    onRowGapChange: (rowGapM) => updateSettings({ rowGapM }),
    selection: selectionView,
    onSelectionChange: remountSelected,
    onPickUpSettings: pickUpSettings,
    note: placeNote,
    panelCountByFace: panelsByFace.map((list) => list.length),
    overlappingFaces: panelsByFace.flatMap((list, index) =>
      list.some((a, i) => list.some((b, j) => j > i && rectsOverlap(a.rect, b.rect))) ? [surfaces[index]?.name ?? `Face ${index + 1}`] : [],
    ),
    totalPanels: panelShapes.length,
    onFillFace: fillFace,
    onClearFace: (faceIndex) => removePanels((panelsByFace[faceIndex] ?? []).map((panel) => panel.id)),
    onClearAll: () => removePanels(panelShapes.map((shape) => shape.id)),
  };

  const yieldView: SolarYieldView = {
    result: yieldResult,
    best,
    faceNames,
    loading: !samples,
    analysed: Boolean(result),
    onExportCsv: () => yieldResult && downloadCsv(arrayYieldCsv(yieldResult, faceNames, panelTypes), "solar-yield.csv"),
  };

  const panelItems = useMemo(() => panelShapes.map((shape) => ({ id: shape.id, panelTypeId: shape.solarPanel!.panelTypeId })), [panelShapes]);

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
        panelItems={panelItems}
        onRetypePanels={retypePanels}
        surfaces={surfaces}
        selectedSurfaceId={selectedSurfaceId}
        onSelectSurface={setSelectedSurfaceId}
        analysis={analysis}
        placement={placement}
        yieldView={yieldView}
        bestAngle={bestAngleView}
        month={month}
        onMonthChange={setMonth}
        onSiteChange={(patch) => onSiteChange(patchSolarSite(site, patch))}
        showCompass={showCompass}
        onShowCompassChange={setShowCompass}
        onPanelTypesChange={setPanelTypes}
        savedDefaultsCount={savedDefaults.length}
        onSaveDefaults={() => {
          setSavedDefaults(writePanelTypeDefaults(panelTypes));
          setSavedPlacement(writePlacementDefaults(settings));
        }}
        onSurfacesChange={setSurfaces}
        onClose={onClose}
      />
    </div>
  );
}
