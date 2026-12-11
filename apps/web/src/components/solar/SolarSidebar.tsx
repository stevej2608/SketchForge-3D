"use client";

import { ChevronDown, ChevronRight, Copy, Download, Grid3x3, Lock, MousePointerClick, Pencil, ScanSearch, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { heatColourCss, heatGradientCss } from "@/lib/solar/heatMap";
import {
  MAX_PANEL_TYPE_NAME_LENGTH,
  PANEL_TYPE_LIMITS,
  clonePanelType,
  deletePanelType,
  panelTypeIssues,
  panelTypeUsage,
  renamePanelType,
  updatePanelType,
  type PanelType,
} from "@/lib/solar/panelTypes";
import { MAX_SURFACE_NAME_LENGTH, compassPoint, renameSurface, surfaceIrradiationCsv, type SolarSurface } from "@/lib/solar/surfaces";
import type { PanelOrientation } from "@/lib/solar/panelLayout";
import { PANEL_FACINGS, PANEL_MOUNT_LIMITS, type PanelFacing } from "@/lib/solar/panelMount";
import { groupLabel, type ArrayYield, type BestOrientation } from "@/lib/solar/panelYield";
import type { MonthlyClimate } from "@/lib/solar/climate";
import type { HeatMapPeriod } from "./SolarMode";
import type { SolarShadingState } from "./useSolarShading";
import { BestAngleSection, type SolarBestAngleView } from "./BestAngleSection";
import { MONTH_NAMES } from "@/lib/solar/sunView";
import { timeZoneOptions, type SolarSite } from "@/lib/solar/site";

/** Analysis state and controls, owned by SolarMode. */
export type SolarAnalysisView = {
  state: SolarShadingState;
  stale: boolean;
  climateSource: MonthlyClimate["source"] | null;
  climateNote: string | null;
  /** Shown after a saved analysis was re-run on a changed model. */
  restoreNote: string | null;
  showHeatMap: boolean;
  heatMapPeriod: HeatMapPeriod;
  /** Colour scale of the heat map, kWh/m². */
  range: { min: number; max: number } | null;
  onAnalyse: () => void;
  onShowHeatMapChange: (show: boolean) => void;
  onHeatMapPeriodChange: (period: HeatMapPeriod) => void;
};

/** Place Panels mode and the per-face panel tools, owned by SolarMode. */
export type SolarPlacementView = {
  placing: boolean;
  /** False until the roof has been analysed. */
  canPlace: boolean;
  onPlacingChange: (placing: boolean) => void;
  panelTypeId: string;
  onPanelTypeIdChange: (id: string) => void;
  orientation: PanelOrientation;
  onOrientationChange: (orientation: PanelOrientation) => void;
  setbackM: number;
  onSetbackChange: (metres: number) => void;
  /** Tilt on a frame relative to the roof face; 0 = flat on the roof. */
  tiltDeg: number;
  onTiltChange: (degrees: number) => void;
  facing: PanelFacing;
  onFacingChange: (facing: PanelFacing) => void;
  /** Row gap in metres, or null for the winter-sun gap. */
  rowGapM: number | null;
  /** The winter-sun gap on the selected face (null when not tilted or set by hand). */
  autoRowGapM: number | null;
  autoRowGapFace: string | null;
  onRowGapChange: (metres: number | null) => void;
  /** Placed panels selected in the editor (null when none): their shared values, null where they differ. */
  selection: { count: number; tiltDeg: number | null; facing: PanelFacing | null; orientation: PanelOrientation | null } | null;
  /** Re-mounts the selected panels; the change also becomes the setting for the next panel. */
  onSelectionChange: (patch: { tiltDeg?: number; facing?: PanelFacing; orientation?: PanelOrientation }) => void;
  /** Copies the (first) selected panel's type, orientation, tilt and facing into the settings. */
  onPickUpSettings: () => void;
  note: string | null;
  /** Panels on each analysed face, by face index (= surface index). */
  panelCountByFace: number[];
  /** Names of faces where placed panels overlap (e.g. after a panel type got bigger). */
  overlappingFaces: string[];
  totalPanels: number;
  onFillFace: (faceIndex: number) => void;
  onClearFace: (faceIndex: number) => void;
  onClearAll: () => void;
};

/** Yield of the placed panels, owned by SolarMode. */
export type SolarYieldView = {
  result: ArrayYield | null;
  best: BestOrientation | null;
  /** Surface names by face index. */
  faceNames: string[];
  /** Climate still loading. */
  loading: boolean;
  analysed: boolean;
  onExportCsv: () => void;
};

type SolarSidebarProps = {
  site: SolarSite;
  scaleLabel: string;
  unitsLabel: string;
  panelTypes: PanelType[];
  /** Placed panels, for "in use" counts and switching type on delete. */
  panelItems: { id: string; panelTypeId: string }[];
  onRetypePanels: (items: { id: string; panelTypeId: string }[]) => void;
  surfaces: SolarSurface[];
  selectedSurfaceId: string | null;
  onSelectSurface: (id: string | null) => void;
  analysis: SolarAnalysisView;
  placement: SolarPlacementView;
  yieldView: SolarYieldView;
  bestAngle: SolarBestAngleView;
  month: number;
  onMonthChange: (month: number) => void;
  onSiteChange: (patch: Partial<SolarSite>) => void;
  /** Compass rose on the workplane grid, turned to the north angle. */
  showCompass: boolean;
  onShowCompassChange: (show: boolean) => void;
  onPanelTypesChange: (types: PanelType[]) => void;
  /** How many types are saved as "my defaults" for new projects. */
  savedDefaultsCount: number;
  onSaveDefaults: () => void;
  onSurfacesChange: (surfaces: SolarSurface[]) => void;
  onClose: () => void;
};

type SectionId = "site" | "library" | "surfaces" | "angle" | "yield";

function Section({ id, title, open, onToggle, children, badge }: { id: SectionId; title: string; open: boolean; onToggle: (id: SectionId) => void; children: ReactNode; badge?: string }) {
  return (
    <section className={`solar-section ${open ? "open" : ""}`}>
      <button type="button" className="solar-section-header" aria-expanded={open} onClick={() => onToggle(id)}>
        {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
        <strong>{title}</strong>
        {badge ? <span className="solar-badge">{badge}</span> : null}
      </button>
      {open ? <div className="solar-section-body">{children}</div> : null}
    </section>
  );
}

export function SolarSidebar(props: SolarSidebarProps) {
  const { site, panelTypes, surfaces, month } = props;
  const [open, setOpen] = useState<Record<SectionId, boolean>>({ site: true, library: false, surfaces: true, angle: false, yield: true });
  const toggle = (id: SectionId) => setOpen((current) => ({ ...current, [id]: !current[id] }));

  return (
    <aside className="solar-sidebar" aria-label="Solar planner">
      <header className="solar-sidebar-header">
        <div>
          <strong>Solar planner</strong>
          <span>Sun, roof shading, panels and yield</span>
        </div>
        <button type="button" aria-label="Close solar mode" title="Close solar mode" onClick={props.onClose}>
          <X size={16} />
        </button>
      </header>
      <div className="solar-sidebar-scroll">
        <Section id="site" title="Site" open={open.site} onToggle={toggle}>
          <SiteSection site={site} scaleLabel={props.scaleLabel} unitsLabel={props.unitsLabel} onSiteChange={props.onSiteChange} showCompass={props.showCompass} onShowCompassChange={props.onShowCompassChange} />
        </Section>
        <Section id="library" title="Panel library" open={open.library} onToggle={toggle} badge={String(panelTypes.length)}>
          <PanelLibrary
            panelTypes={panelTypes}
            panels={props.panelItems}
            savedDefaultsCount={props.savedDefaultsCount}
            onPanelTypesChange={props.onPanelTypesChange}
            onRetypePanels={props.onRetypePanels}
            onSaveDefaults={props.onSaveDefaults}
          />
        </Section>
        <Section id="surfaces" title="Roof & panels" open={open.surfaces} onToggle={toggle} badge={surfaces.length ? `${surfaces.filter((s) => s.enabled).length}/${surfaces.length} faces` : undefined}>
          <SurfaceList
            surfaces={surfaces}
            panelTypes={panelTypes}
            selectedId={props.selectedSurfaceId}
            month={month}
            analysis={props.analysis}
            placement={props.placement}
            onSelect={props.onSelectSurface}
            onMonthChange={props.onMonthChange}
            onSurfacesChange={props.onSurfacesChange}
          />
        </Section>
        <Section id="angle" title="Best angle" open={open.angle} onToggle={toggle}>
          <BestAngleSection view={props.bestAngle} />
        </Section>
        <Section id="yield" title="Yield" open={open.yield} onToggle={toggle} badge={props.yieldView.result?.panelCount ? `${props.yieldView.result.kWp.toFixed(2)} kWp` : undefined}>
          <YieldSection view={props.yieldView} panelTypes={panelTypes} month={month} onMonthChange={props.onMonthChange} />
        </Section>
      </div>
    </aside>
  );
}

type SiteSectionProps = {
  site: SolarSite;
  scaleLabel: string;
  unitsLabel: string;
  onSiteChange: (patch: Partial<SolarSite>) => void;
  showCompass: boolean;
  onShowCompassChange: (show: boolean) => void;
};

function SiteSection({ site, scaleLabel, unitsLabel, onSiteChange, showCompass, onShowCompassChange }: SiteSectionProps) {
  const number = (value: string, fallback: number) => (Number.isFinite(Number(value)) && value.trim() !== "" ? Number(value) : fallback);
  const zones = useMemo(() => {
    const options = timeZoneOptions();
    return options.includes(site.timezone) ? options : [site.timezone, ...options];
  }, [site.timezone]);
  return (
    <div className="solar-form">
      <label>
        <span>Latitude</span>
        <input type="number" step={0.0001} min={-90} max={90} value={site.latitude} onChange={(event) => onSiteChange({ latitude: Math.max(-90, Math.min(90, number(event.target.value, site.latitude))) })} />
      </label>
      <label>
        <span>Longitude</span>
        <input type="number" step={0.0001} min={-180} max={180} value={site.longitude} onChange={(event) => onSiteChange({ longitude: Math.max(-180, Math.min(180, number(event.target.value, site.longitude))) })} />
      </label>
      <label>
        <span>Time zone</span>
        <select value={site.timezone} onChange={(event) => onSiteChange({ timezone: event.target.value })}>
          {zones.map((zone) => (
            <option key={zone} value={zone}>
              {zone}
            </option>
          ))}
        </select>
      </label>
      <label className="solar-north-field">
        <span>North angle</span>
        <input type="range" min={0} max={359} value={site.northAngleDeg} onChange={(event) => onSiteChange({ northAngleDeg: Number(event.target.value) })} />
        <span className="solar-north-value">
          <svg width="18" height="18" viewBox="-9 -9 18 18" style={{ transform: `rotate(${site.northAngleDeg}deg)` }} aria-hidden="true">
            <circle r="8" />
            <path d="M0,-7 L3,3 L0,1 L-3,3 Z" />
          </svg>
          {Math.round(site.northAngleDeg)}°
        </span>
      </label>
      <p className="solar-hint">Clockwise from the model's back (−Z) to true north.</p>
      <label className="solar-check">
        <input type="checkbox" checked={showCompass} onChange={(event) => onShowCompassChange(event.target.checked)} />
        Show compass on grid
      </label>
      <label>
        <span>Scale</span>
        <input type="text" value={`${scaleLabel} · ${unitsLabel}`} readOnly title="Set in Workspace settings" />
      </label>
    </div>
  );
}

type PanelLibraryProps = {
  panelTypes: PanelType[];
  panels: { id: string; panelTypeId: string }[];
  savedDefaultsCount: number;
  onPanelTypesChange: (types: PanelType[]) => void;
  onRetypePanels: (items: { id: string; panelTypeId: string }[]) => void;
  onSaveDefaults: () => void;
};

function PanelLibrary({ panelTypes, panels, savedDefaultsCount, onPanelTypesChange, onRetypePanels, onSaveDefaults }: PanelLibraryProps) {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [switchToId, setSwitchToId] = useState<string>("");

  const usage = useMemo(() => panelTypeUsage(panels), [panels]);
  const projectCount = panelTypes.filter((type) => !type.builtIn).length;

  const clone = (type: PanelType) => {
    const result = clonePanelType(panelTypes, type.id);
    if (!result) return;
    onPanelTypesChange(result.library);
    setRenamingId(result.clone.id);
  };

  const remove = (id: string) => {
    const result = deletePanelType(panelTypes, panels, id);
    if (result.ok) {
      onPanelTypesChange(result.library);
      if (editingId === id) setEditingId(null);
    } else if (result.reason === "in-use") {
      setDeletingId(id);
      setSwitchToId(panelTypes.find((type) => type.id !== id)?.id ?? "");
    }
  };

  const confirmSwitchAndDelete = () => {
    if (!deletingId || !switchToId) return;
    const result = deletePanelType(panelTypes, panels, deletingId, switchToId);
    if (!result.ok) return;
    onRetypePanels(result.items);
    onPanelTypesChange(result.library);
    setDeletingId(null);
  };

  return (
    <ul className="solar-library">
      {panelTypes.map((type) => {
        const issues = editingId === type.id ? panelTypeIssues(type) : [];
        const used = usage.get(type.id) ?? 0;
        return (
          <li key={type.id} className={editingId === type.id ? "editing" : ""}>
            <div className="solar-library-row">
              <span className="solar-swatch" style={{ background: type.colour }} aria-hidden="true" />
              <div className="solar-library-name">
                {renamingId === type.id ? (
                  <input
                    autoFocus
                    defaultValue={type.name}
                    maxLength={MAX_PANEL_TYPE_NAME_LENGTH}
                    aria-label="Panel type name"
                    onFocus={(event) => event.target.select()}
                    onBlur={(event) => {
                      onPanelTypesChange(renamePanelType(panelTypes, type.id, event.target.value));
                      setRenamingId(null);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") (event.target as HTMLInputElement).blur();
                      if (event.key === "Escape") setRenamingId(null);
                    }}
                  />
                ) : (
                  <strong title={type.name} onDoubleClick={() => !type.builtIn && setRenamingId(type.id)}>
                    {type.name}
                  </strong>
                )}
                <span>
                  {type.wattsPeak} W · {(type.efficiency * 100).toFixed(1)} % · {type.width.toFixed(2)}×{type.height.toFixed(2)} m
                  {used ? ` · ${used} placed` : ""}
                </span>
              </div>
              {type.builtIn ? <Lock size={13} className="solar-lock" aria-label="Built-in, read-only" /> : null}
            </div>
            <div className="solar-library-actions">
              <button type="button" onClick={() => clone(type)} title={type.builtIn ? "Make an editable copy" : "Clone"}>
                <Copy size={13} /> Clone
              </button>
              <button type="button" disabled={type.builtIn} onClick={() => setRenamingId(type.id)} title={type.builtIn ? "Built-in types are read-only; clone it first" : "Rename"}>
                Rename
              </button>
              <button
                type="button"
                disabled={type.builtIn}
                aria-expanded={editingId === type.id}
                onClick={() => setEditingId(editingId === type.id ? null : type.id)}
                title={type.builtIn ? "Built-in types are read-only; clone it first" : "Edit"}
              >
                <Pencil size={13} /> Edit
              </button>
              <button
                type="button"
                disabled={type.builtIn}
                aria-label={`Delete ${type.name}`}
                onClick={() => remove(type.id)}
                title={type.builtIn ? "Built-in types can't be deleted" : used ? `Delete (used by ${used} panel${used === 1 ? "" : "s"})` : "Delete"}
              >
                <Trash2 size={13} />
              </button>
            </div>
            {deletingId === type.id ? (
              <div className="solar-delete-confirm">
                <span>
                  Used by {used} panel{used === 1 ? "" : "s"}. Switch {used === 1 ? "it" : "them"} to:
                </span>
                <select value={switchToId} onChange={(event) => setSwitchToId(event.target.value)} aria-label="Replacement panel type">
                  {panelTypes
                    .filter((candidate) => candidate.id !== type.id)
                    .map((candidate) => (
                      <option key={candidate.id} value={candidate.id}>
                        {candidate.name}
                      </option>
                    ))}
                </select>
                <div>
                  <button type="button" className="danger" onClick={confirmSwitchAndDelete}>
                    Switch & delete
                  </button>
                  <button type="button" onClick={() => setDeletingId(null)}>
                    Cancel
                  </button>
                </div>
              </div>
            ) : null}
            {editingId === type.id ? (
              <div className="solar-form compact">
                <NumberField label="Peak power (W)" value={type.wattsPeak} step={5} limits={PANEL_TYPE_LIMITS.wattsPeak} onChange={(value) => onPanelTypesChange(updatePanelType(panelTypes, type.id, { wattsPeak: value }))} />
                <NumberField
                  label="Efficiency (%)"
                  value={+(type.efficiency * 100).toFixed(2)}
                  step={0.1}
                  limits={{ min: PANEL_TYPE_LIMITS.efficiency.min * 100, max: PANEL_TYPE_LIMITS.efficiency.max * 100 }}
                  onChange={(value) => onPanelTypesChange(updatePanelType(panelTypes, type.id, { efficiency: value / 100 }))}
                />
                <NumberField label="Width (m)" value={type.width} step={0.001} limits={PANEL_TYPE_LIMITS.width} onChange={(value) => onPanelTypesChange(updatePanelType(panelTypes, type.id, { width: value }))} />
                <NumberField label="Height (m)" value={type.height} step={0.001} limits={PANEL_TYPE_LIMITS.height} onChange={(value) => onPanelTypesChange(updatePanelType(panelTypes, type.id, { height: value }))} />
                <NumberField
                  label="Temp. coeff. (%/°C)"
                  value={type.tempCoefficient}
                  step={0.01}
                  limits={PANEL_TYPE_LIMITS.tempCoefficient}
                  onChange={(value) => onPanelTypesChange(updatePanelType(panelTypes, type.id, { tempCoefficient: value }))}
                />
                <label>
                  <span>Colour</span>
                  <input type="color" value={type.colour} onChange={(event) => onPanelTypesChange(updatePanelType(panelTypes, type.id, { colour: event.target.value }))} />
                </label>
                {issues.length ? (
                  <ul className="solar-issues" aria-label="Check these values">
                    {issues.map((issue) => (
                      <li key={issue.field + issue.message}>{issue.message}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </li>
        );
      })}
      <li className="solar-library-footer">
        <button
          type="button"
          disabled={projectCount === 0}
          onClick={onSaveDefaults}
          title={projectCount ? "New projects start with these types (built-ins are always there)" : "Clone a type first; built-ins are always available"}
        >
          Save {projectCount || ""} to my defaults
        </button>
        <span>{savedDefaultsCount ? `${savedDefaultsCount} saved for new projects` : "Saved with this project"}</span>
      </li>
    </ul>
  );
}

/** A number input that saves on blur or Enter, so clamping doesn't fight typing. */
function NumberField({ label, value, step, limits, onChange }: { label: string; value: number; step: number; limits?: { min: number; max: number }; onChange: (value: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const next = Number(draft);
    if (draft.trim() !== "" && Number.isFinite(next) && next !== value) onChange(next);
    else setDraft(String(value));
  };
  return (
    <label>
      <span>{label}</span>
      <input
        type="number"
        step={step}
        min={limits?.min}
        max={limits?.max}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit();
          if (event.key === "Escape") setDraft(String(value));
        }}
      />
    </label>
  );
}

function AnalysisPanel({ analysis, month, surfaceCount }: { analysis: SolarAnalysisView; month: number; surfaceCount: number }) {
  const { state } = analysis;
  const running = state.status === "running";
  const result = state.status === "done" ? state.result : null;
  return (
    <div className="solar-analysis">
      <div className="solar-analysis-row">
        <button type="button" className="solar-wide-button primary" disabled={running} onClick={analysis.onAnalyse}>
          <ScanSearch size={14} /> {result || surfaceCount ? "Re-analyse roof" : "Analyse roof"}
        </button>
      </div>
      {running ? (
        <div className="solar-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(state.progress * 100)}>
          <div style={{ width: `${Math.max(2, state.progress * 100)}%` }} />
          <span>{state.label} {Math.round(state.progress * 100)} %</span>
        </div>
      ) : null}
      {state.status === "error" ? <p className="solar-hint solar-error">{state.message}</p> : null}
      {result ? (
        <p className="solar-hint">
          {result.faces.length} roof face{result.faces.length === 1 ? "" : "s"} · {(result.rayCount / 1e6).toFixed(1)} M rays · {(result.elapsedMs / 1000).toFixed(1)} s ·{" "}
          {analysis.climateSource === "nasa-power" ? "NASA POWER climate" : "clear-sky climate"}
        </p>
      ) : null}
      {result && result.faces.length === 0 ? (
        <p className="solar-hint solar-warning">No roof faces of 1 m² or more. Check the scale in Workspace settings: a house model is usually 1:100.</p>
      ) : null}
      {analysis.climateNote ?<p className="solar-hint solar-warning">{analysis.climateNote}</p> : null}
      {analysis.restoreNote && !running ? <p className="solar-hint solar-warning">{analysis.restoreNote}</p> : null}
      {analysis.stale && !running ? <p className="solar-hint solar-warning">The model or site has changed since this analysis. Re-analyse to update it.</p> : null}
      {result ? (
        <div className="solar-heat-controls">
          <label className="solar-check">
            <input type="checkbox" checked={analysis.showHeatMap} onChange={(event) => analysis.onShowHeatMapChange(event.target.checked)} />
            <span>Heat map</span>
          </label>
          <div className="solar-segmented" role="group" aria-label="Heat map period">
            <button type="button" className={analysis.heatMapPeriod === "year" ? "active" : ""} onClick={() => analysis.onHeatMapPeriodChange("year")}>
              Year
            </button>
            <button type="button" className={analysis.heatMapPeriod === "month" ? "active" : ""} onClick={() => analysis.onHeatMapPeriodChange("month")}>
              {MONTH_NAMES[month]}
            </button>
          </div>
        </div>
      ) : null}
      {result && analysis.range ? (
        <div className="solar-legend" aria-label="Heat map scale">
          <div className="solar-legend-bar" style={{ background: heatGradientCss() }} />
          <div className="solar-legend-labels">
            <span>{Math.round(analysis.range.min)}</span>
            <span>kWh/m² {analysis.heatMapPeriod === "year" ? "per year" : `in ${MONTH_NAMES[month]}`}</span>
            <span>{Math.round(analysis.range.max)}</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function SurfaceList({
  surfaces,
  panelTypes,
  selectedId,
  month,
  analysis,
  placement,
  onSelect,
  onMonthChange,
  onSurfacesChange,
}: {
  surfaces: SolarSurface[];
  panelTypes: PanelType[];
  selectedId: string | null;
  month: number;
  analysis: SolarAnalysisView;
  placement: SolarPlacementView;
  onSelect: (id: string | null) => void;
  onMonthChange: (month: number) => void;
  onSurfacesChange: (surfaces: SolarSurface[]) => void;
}) {
  const update = (id: string, patch: Partial<SolarSurface>) => onSurfacesChange(surfaces.map((surface) => (surface.id === id ? { ...surface, ...patch } : surface)));
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const cancelRename = useRef(false);
  const startRename = (id: string) => {
    cancelRename.current = false;
    setRenamingId(id);
  };
  const annualMin = Math.min(...surfaces.map((s) => s.irradiationKwhM2));
  const annualMax = Math.max(...surfaces.map((s) => s.irradiationKwhM2));

  const exportCsv = () => {
    const blob = new Blob([surfaceIrradiationCsv(surfaces)], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "solar-roof-irradiation.csv";
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="solar-surfaces-wrap">
      <AnalysisPanel analysis={analysis} month={month} surfaceCount={surfaces.length} />
      {surfaces.length ? <PlacementPanel placement={placement} panelTypes={panelTypes} /> : null}
      {surfaces.length === 0 ? (
        <p className="solar-hint">Analyse the roof to find its faces, shade them with the model and the sun, and see each face's monthly kWh/m².</p>
      ) : (
        <ul className="solar-surfaces">
          {surfaces.map((surface, faceIndex) => {
            const panelCount = placement.panelCountByFace[faceIndex] ?? 0;
            const heat = annualMax > annualMin ? (surface.irradiationKwhM2 - annualMin) / (annualMax - annualMin) : 1;
            const selected = selectedId === surface.id;
            return (
              <li key={surface.id} className={`${selected ? "selected" : ""} ${surface.enabled ? "" : "disabled"}`}>
                <div className="solar-surface-head">
                  <input
                    type="checkbox"
                    checked={surface.enabled}
                    aria-label={`Use ${surface.name} for panels`}
                    title="Use this face for panels"
                    onChange={(event) => update(surface.id, { enabled: event.target.checked })}
                  />
                  <div className="solar-surface-main-wrap">
                  {renamingId === surface.id ? (
                    <input
                      className="solar-surface-rename"
                      autoFocus
                      defaultValue={surface.name}
                      maxLength={MAX_SURFACE_NAME_LENGTH}
                      aria-label="Roof face name"
                      placeholder="Blank for the automatic name"
                      onFocus={(event) => event.target.select()}
                      onBlur={(event) => {
                        if (!cancelRename.current) onSurfacesChange(renameSurface(surfaces, surface.id, event.target.value));
                        setRenamingId(null);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") (event.target as HTMLInputElement).blur();
                        if (event.key === "Escape") {
                          event.stopPropagation();
                          cancelRename.current = true;
                          (event.target as HTMLInputElement).blur();
                        }
                      }}
                    />
                  ) : null}
                  <button type="button" className="solar-surface-main" aria-expanded={selected} onClick={() => onSelect(selected ? null : surface.id)}>
                    <span className="solar-heat" style={{ background: heatColourCss(heat) }} title={`${surface.irradiationKwhM2} kWh/m²/yr`} />
                    <span className="solar-surface-name">
                      {renamingId === surface.id ? null : (
                        <strong
                          title="Double-click to rename"
                          onDoubleClick={(event) => {
                            event.stopPropagation();
                            startRename(surface.id);
                          }}
                        >
                          {surface.name}
                        </strong>
                      )}
                      <span>
                        {surface.tiltDeg}° tilt · {compassPoint(surface.azimuthDeg)} ({surface.azimuthDeg}°) · {surface.areaM2} m²
                      </span>
                      <span>
                        {surface.irradiationKwhM2} kWh/m²/yr · shading {surface.shadingLossPct.toFixed(1)} %
                      </span>
                      {panelCount ? <span className="solar-panel-count">{panelCount} panel{panelCount === 1 ? "" : "s"}</span> : null}
                    </span>
                  </button>
                  </div>
                  <button type="button" className="solar-surface-rename-button" aria-label={`Rename ${surface.name}`} title="Rename this face" onClick={() => startRename(surface.id)}>
                    <Pencil size={13} />
                  </button>
                </div>
                {selected ? (
                  <div className="solar-surface-edit">
                    <MonthlyIrradiation surface={surface} month={month} onMonthChange={onMonthChange} />
                    {surface.enabled ? (
                      <div className="solar-surface-panels">
                        <button type="button" onClick={() => placement.onFillFace(faceIndex)} title="Fill this face with the panel type, orientation and setback above">
                          <Grid3x3 size={13} /> Fill face
                        </button>
                        <button type="button" disabled={panelCount === 0} onClick={() => placement.onClearFace(faceIndex)} title="Remove the panels on this face">
                          <Trash2 size={13} /> Clear {panelCount || ""}
                        </button>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
          <li className="solar-surfaces-footer">
            <button type="button" disabled={placement.totalPanels === 0} onClick={placement.onClearAll} title="Remove every placed panel">
              Clear all panels
            </button>
            <button type="button" onClick={exportCsv} title="Monthly kWh/m² per roof face">
              Export kWh/m² CSV
            </button>
          </li>
        </ul>
      )}
    </div>
  );
}

function MonthlyIrradiation({ surface, month, onMonthChange }: { surface: SolarSurface; month: number; onMonthChange: (month: number) => void }) {
  const values = surface.monthlyKwhM2;
  const open = surface.unshadedMonthlyKwhM2;
  const max = Math.max(1, ...open, ...values);
  const chartHeight = 72;
  const barWidth = 18;
  const gap = 4;
  const width = values.length * (barWidth + gap);
  const total = values.reduce((a, b) => a + b, 0);
  const openTotal = open.reduce((a, b) => a + b, 0);
  const loss = (shaded: number, unshaded: number) => (unshaded > 0 ? Math.max(0, (1 - shaded / unshaded) * 100) : 0);
  return (
    <div className="solar-irradiation">
      <svg className="solar-chart" viewBox={`0 0 ${width} ${chartHeight + 16}`} role="img" aria-label={`Monthly irradiation on ${surface.name}, kWh/m²`}>
        {values.map((value, index) => {
          const x = index * (barWidth + gap) + gap / 2;
          const h = (value / max) * chartHeight;
          const hOpen = (open[index] / max) * chartHeight;
          return (
            <g key={index} className={`solar-bar ${index === month ? "active" : ""}`} onClick={() => onMonthChange(index)}>
              <title>{`${MONTH_NAMES[index]}: ${value.toFixed(1)} kWh/m² (${open[index].toFixed(1)} unshaded)`}</title>
              <rect className="solar-bar-ghost" x={x} y={chartHeight - hOpen} width={barWidth} height={Math.max(1, hOpen)} rx={2} />
              <rect x={x} y={chartHeight - h} width={barWidth} height={Math.max(1, h)} rx={2} />
              <text x={x + barWidth / 2} y={chartHeight + 12} textAnchor="middle">
                {MONTH_NAMES[index][0]}
              </text>
            </g>
          );
        })}
      </svg>
      <table className="solar-table">
        <thead>
          <tr>
            <th>Month</th>
            <th>kWh/m²</th>
            <th>Unshaded</th>
            <th>Shading</th>
          </tr>
        </thead>
        <tbody>
          {values.map((value, index) => (
            <tr key={index} className={index === month ? "active" : ""} onClick={() => onMonthChange(index)}>
              <td>{MONTH_NAMES[index]}</td>
              <td>{value.toFixed(1)}</td>
              <td>{open[index].toFixed(1)}</td>
              <td>{loss(value, open[index]).toFixed(1)} %</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td>Year</td>
            <td>{total.toFixed(0)}</td>
            <td>{openTotal.toFixed(0)}</td>
            <td>{loss(total, openTotal).toFixed(1)} %</td>
          </tr>
        </tfoot>
      </table>
      <p className="solar-hint">Sky view {Math.round(surface.skyViewFactor * 100)} %. Light bars: the same face with nothing in the way.</p>
    </div>
  );
}

const FACING_LABELS: Record<PanelFacing, string> = {
  downslope: "Down the roof (equator on a flat roof)",
  upslope: "Up the roof (pole on a flat roof)",
  east: "East",
  west: "West",
};

/** A number input that saves on blur or Enter and reverts on Escape or a bad value. */
function DraftNumber({ value, onCommit, min, max, step, placeholder, label }: { value: number | null; onCommit: (value: number) => void; min: number; max: number; step: number; placeholder?: string; label?: string }) {
  const text = value === null ? "" : String(value);
  const [draft, setDraft] = useState(text);
  useEffect(() => setDraft(text), [text]);
  return (
    <input
      type="number"
      min={min}
      max={max}
      step={step}
      value={draft}
      placeholder={placeholder}
      aria-label={label}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => (draft.trim() !== "" && Number.isFinite(Number(draft)) ? onCommit(Number(draft)) : setDraft(text))}
      onKeyDown={(event) => {
        if (event.key === "Enter") (event.target as HTMLInputElement).blur();
        if (event.key === "Escape") {
          setDraft(text);
          (event.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

function FacingSelect({ value, onChange, mixed }: { value: PanelFacing | null; onChange: (facing: PanelFacing) => void; mixed?: boolean }) {
  return (
    <select value={value ?? ""} onChange={(event) => onChange(event.target.value as PanelFacing)}>
      {mixed && value === null ? <option value="">(mixed)</option> : null}
      {PANEL_FACINGS.map((facing) => (
        <option key={facing} value={facing}>
          {FACING_LABELS[facing]}
        </option>
      ))}
    </select>
  );
}

function OrientationButtons({ value, onChange }: { value: PanelOrientation | null; onChange: (orientation: PanelOrientation) => void }) {
  return (
    <div className="solar-segmented" role="group" aria-label="Panel orientation">
      {(["portrait", "landscape"] as const).map((option) => (
        <button key={option} type="button" className={value === option ? "active" : ""} onClick={() => onChange(option)}>
          {option === "portrait" ? "Portrait" : "Landscape"}
        </button>
      ))}
    </div>
  );
}

function SelectedPanels({ placement }: { placement: SolarPlacementView }) {
  const selection = placement.selection;
  if (!selection) return null;
  const tilted = selection.tiltDeg === null || selection.tiltDeg > 0;
  return (
    <div className="solar-selected-panels">
      <div className="solar-form-row">
        <strong>
          {selection.count} selected panel{selection.count === 1 ? "" : "s"}
        </strong>
        <button type="button" onClick={placement.onPickUpSettings} title="Use this panel's type, orientation, tilt and facing for the next panels you place">
          Pick up settings
        </button>
      </div>
      <div className="solar-form compact">
        <label>
          <span>Tilt on frame (°)</span>
          <DraftNumber
            value={selection.tiltDeg}
            placeholder="mixed"
            min={PANEL_MOUNT_LIMITS.tiltDeg.min}
            max={PANEL_MOUNT_LIMITS.tiltDeg.max}
            step={1}
            label="Tilt of the selected panels"
            onCommit={(tiltDeg) => placement.onSelectionChange({ tiltDeg })}
          />
        </label>
        {tilted ? (
          <label>
            <span>Faces</span>
            <FacingSelect value={selection.facing} mixed onChange={(facing) => placement.onSelectionChange({ facing })} />
          </label>
        ) : null}
        <div className="solar-form-row">
          <span>Orientation</span>
          <OrientationButtons value={selection.orientation} onChange={(orientation) => placement.onSelectionChange({ orientation })} />
        </div>
      </div>
      <p className="solar-hint">Changes here re-mount the selected panels and become the settings for the next panel you place.</p>
    </div>
  );
}

function PlacementPanel({ placement, panelTypes }: { placement: SolarPlacementView; panelTypes: PanelType[] }) {
  const tilted = placement.tiltDeg > 0;
  return (
    <div className={`solar-placement ${placement.placing ? "active" : ""}`}>
      <button
        type="button"
        className={`solar-wide-button ${placement.placing ? "primary" : ""}`}
        aria-pressed={placement.placing}
        disabled={!placement.canPlace}
        onClick={() => placement.onPlacingChange(!placement.placing)}
      >
        <MousePointerClick size={14} /> {placement.placing ? "Placing panels: Esc to stop" : "Place panels"}
      </button>
      {placement.placing ? (
        <p className="solar-hint">Click a roof face to add a panel, drag across it to fill an area, click a panel to remove it. Drag off the roof to orbit.</p>
      ) : null}
      <div className="solar-form compact">
        <label>
          <span>Panel type</span>
          <select value={placement.panelTypeId} onChange={(event) => placement.onPanelTypeIdChange(event.target.value)}>
            {panelTypes.map((type) => (
              <option key={type.id} value={type.id}>
                {type.name}
              </option>
            ))}
          </select>
        </label>
        <div className="solar-form-row">
          <span>Orientation</span>
          <OrientationButtons value={placement.orientation} onChange={placement.onOrientationChange} />
        </div>
        <label>
          <span>Edge setback (m)</span>
          <DraftNumber value={placement.setbackM} min={PANEL_MOUNT_LIMITS.setbackM.min} max={PANEL_MOUNT_LIMITS.setbackM.max} step={0.05} onCommit={placement.onSetbackChange} />
        </label>
        <label title="Tilt of the panel on a frame, relative to the roof face under it. 0 lays it flat on the roof.">
          <span>Tilt on frame (°)</span>
          <DraftNumber value={placement.tiltDeg} min={PANEL_MOUNT_LIMITS.tiltDeg.min} max={PANEL_MOUNT_LIMITS.tiltDeg.max} step={1} onCommit={placement.onTiltChange} />
        </label>
        {tilted ? (
          <>
            <label title="Which way the panel's top leans. Its low edge (the hinge) is on that side.">
              <span>Faces</span>
              <FacingSelect value={placement.facing} onChange={placement.onFacingChange} />
            </label>
            <label className="solar-check" title="Space rows so one row's shadow at noon on the shortest day doesn't reach the next">
              <input type="checkbox" checked={placement.rowGapM === null} onChange={(event) => placement.onRowGapChange(event.target.checked ? null : Math.round((placement.autoRowGapM ?? 0.5) * 100) / 100)} />
              <span>Row gap from the winter sun</span>
            </label>
            {placement.rowGapM === null ? (
              placement.autoRowGapM !== null ? (
                <p className="solar-hint">
                  Row gap {placement.autoRowGapM.toFixed(2)} m{placement.autoRowGapFace ? ` on ${placement.autoRowGapFace}` : ""}.
                  {placement.autoRowGapM < 0.005 ? " The winter noon sun is beside or behind panels facing this way, so set a gap by hand if rows would shade each other in the morning or evening." : ""}
                </p>
              ) : null
            ) : (
              <label>
                <span>Row gap (m)</span>
                <DraftNumber value={placement.rowGapM} min={PANEL_MOUNT_LIMITS.rowGapM.min} max={PANEL_MOUNT_LIMITS.rowGapM.max} step={0.05} onCommit={placement.onRowGapChange} />
              </label>
            )}
          </>
        ) : null}
      </div>
      <SelectedPanels placement={placement} />
      {placement.note ? <p className="solar-hint solar-warning">{placement.note}</p> : null}
      {placement.overlappingFaces.length ? (
        <p className="solar-hint solar-warning">
          Panels overlap on {placement.overlappingFaces.join(", ")}. Clear the face and fill it again, or move them apart.
        </p>
      ) : null}
    </div>
  );
}

function YieldSection({ view, panelTypes, month, onMonthChange }: { view: SolarYieldView; panelTypes: PanelType[]; month: number; onMonthChange: (month: number) => void }) {
  const { result, best } = view;
  if (view.loading) return <p className="solar-hint">Getting climate data…</p>;
  const bestLine = best ? (
    <p className="solar-hint">
      Best here: {Math.round(best.tiltDeg)}° tilt facing {compassPoint(best.azimuthDeg)} ({Math.round(best.azimuthDeg)}°), {Math.round(best.specificYield)} kWh/kWp unshaded.
      {result && result.panelCount ? ` Your panels make ${Math.round((result.specificYield / best.specificYield) * 100)} % of that.` : ""}
    </p>
  ) : null;
  if (!result || result.panelCount === 0) {
    return (
      <div className="solar-yield">
        <p className="solar-hint">
          {view.analysed ? "Place panels on the roof (Roof & panels) to see their yield." : "Analyse the roof, then place panels on it to see their yield."}
          {result?.unknownTypeCount ? ` ${result.unknownTypeCount} panel${result.unknownTypeCount === 1 ? " has" : "s have"} a panel type that is no longer in the library.` : ""}
        </p>
        {bestLine}
      </div>
    );
  }

  const max = Math.max(1, ...result.unshadedMonthlyKwh, ...result.monthlyKwh);
  const chartHeight = 96;
  const barWidth = 18;
  const gap = 4;
  const width = 12 * (barWidth + gap);
  const typeNames = (group: ArrayYield["groups"][number]) =>
    [...group.types.entries()].map(([id, count]) => `${count}× ${panelTypes.find((type) => type.id === id)?.name ?? id}`).join(", ");

  return (
    <div className="solar-yield">
      <div className="solar-stats">
        <div>
          <strong>{Math.round(result.annualKwh).toLocaleString()}</strong>
          <span>kWh / year</span>
        </div>
        <div>
          <strong>{result.kWp.toFixed(2)}</strong>
          <span>kWp · {result.panelCount} panels</span>
        </div>
        <div>
          <strong>{Math.round(result.specificYield)}</strong>
          <span>kWh / kWp</span>
        </div>
        <div>
          <strong>{result.shadingLossPct.toFixed(1)} %</strong>
          <span>shading loss</span>
        </div>
      </div>
      <svg className="solar-chart" viewBox={`0 0 ${width} ${chartHeight + 16}`} role="img" aria-label="Monthly yield, kWh">
        {result.monthlyKwh.map((kwh, index) => {
          const x = index * (barWidth + gap) + gap / 2;
          const h = (kwh / max) * chartHeight;
          const hOpen = (result.unshadedMonthlyKwh[index] / max) * chartHeight;
          return (
            <g key={index} className={`solar-bar ${index === month ? "active" : ""}`} onClick={() => onMonthChange(index)}>
              <title>{`${MONTH_NAMES[index]}: ${Math.round(kwh)} kWh (${Math.round(result.unshadedMonthlyKwh[index])} unshaded)`}</title>
              <rect className="solar-bar-ghost" x={x} y={chartHeight - hOpen} width={barWidth} height={Math.max(1, hOpen)} rx={2} />
              <rect x={x} y={chartHeight - h} width={barWidth} height={Math.max(1, h)} rx={2} />
              <text x={x + barWidth / 2} y={chartHeight + 12} textAnchor="middle">
                {MONTH_NAMES[index][0]}
              </text>
            </g>
          );
        })}
      </svg>
      <p className="solar-hint">
        {MONTH_NAMES[month]}: {Math.round(result.monthlyKwh[month])} kWh. Light bars: the same panels with nothing in the way. Click a bar to jump to that month.
      </p>
      <table className="solar-table solar-yield-table">
        <thead>
          <tr>
            <th>Array</th>
            <th>kWp</th>
            <th>kWh/yr</th>
            <th>kWh/kWp</th>
            <th>Shading</th>
          </tr>
        </thead>
        <tbody>
          {result.groups.map((group) => (
            <tr key={group.key} title={typeNames(group)}>
              <td>
                {groupLabel(group, view.faceNames)}
                <span>{typeNames(group)}</span>
              </td>
              <td>{group.kWp.toFixed(2)}</td>
              <td>{Math.round(group.annualKwh)}</td>
              <td>{Math.round(group.specificYield)}</td>
              <td>{group.shadingLossPct.toFixed(1)} %</td>
            </tr>
          ))}
        </tbody>
      </table>
      {bestLine}
      {result.unshadedCount ? (
        <p className="solar-hint solar-warning">
          {result.unshadedCount} panel{result.unshadedCount === 1 ? " counts" : "s count"} as unshaded.
        </p>
      ) : result.unmatchedCount ? (
        <p className="solar-hint">
          {view.analysed
            ? `${result.unmatchedCount} panel${result.unmatchedCount === 1 ? " is" : "s are"} not on an analysed roof face, so ${result.unmatchedCount === 1 ? "it is" : "they are"} listed by ${result.unmatchedCount === 1 ? "its" : "their"} own angle. Re-analyse after moving the model.`
            : "The roof isn't analysed yet, so panels are listed by their own angle. Analyse the roof (Roof & panels) to group them by face."}
        </p>
      ) : null}
      {result.unknownTypeCount ? (
        <p className="solar-hint solar-warning">
          {result.unknownTypeCount} panel{result.unknownTypeCount === 1 ? " has" : "s have"} a panel type that is no longer in the library and {result.unknownTypeCount === 1 ? "is" : "are"} left out.
        </p>
      ) : null}
      <p className="solar-hint">AC energy after 14 % system losses, with each panel&apos;s temperature coefficient. Shading is traced from each panel&apos;s own surface, so a tilted panel counts the shade the way it faces.</p>
      <button type="button" className="solar-wide-button" onClick={view.onExportCsv}>
        <Download size={14} /> Export yield CSV
      </button>
    </div>
  );
}
