"use client";

import { ChevronDown, ChevronRight, Copy, Lock, Pencil, Trash2, X } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { mockYieldCsv, type MockPanelType, type MockSurface } from "@/lib/solar/mockData";
import { MONTH_NAMES } from "@/lib/solar/sunView";
import { timeZoneOptions, type SolarSite } from "@/lib/solar/site";

type SolarSidebarProps = {
  site: SolarSite;
  scaleLabel: string;
  unitsLabel: string;
  panelTypes: MockPanelType[];
  surfaces: MockSurface[];
  monthlyKwh: number[];
  kWp: number;
  annualKwh: number;
  specificYield: number;
  shadingLossPct: number;
  month: number;
  onMonthChange: (month: number) => void;
  onSiteChange: (patch: Partial<SolarSite>) => void;
  onPanelTypesChange: (types: MockPanelType[]) => void;
  onSurfacesChange: (surfaces: MockSurface[]) => void;
  onClose: () => void;
};

type SectionId = "site" | "library" | "surfaces" | "yield";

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

const compass = (azimuth: number) => ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round((((azimuth % 360) + 360) % 360) / 45) % 8];

export function SolarSidebar(props: SolarSidebarProps) {
  const { site, panelTypes, surfaces, month } = props;
  const [open, setOpen] = useState<Record<SectionId, boolean>>({ site: true, library: false, surfaces: true, yield: true });
  const toggle = (id: SectionId) => setOpen((current) => ({ ...current, [id]: !current[id] }));

  return (
    <aside className="solar-sidebar" aria-label="Solar planner">
      <header className="solar-sidebar-header">
        <div>
          <strong>Solar planner</strong>
          <span>Real sun · panel and yield figures are placeholders</span>
        </div>
        <button type="button" aria-label="Close solar mode" title="Close solar mode" onClick={props.onClose}>
          <X size={16} />
        </button>
      </header>
      <div className="solar-sidebar-scroll">
        <Section id="site" title="Site" open={open.site} onToggle={toggle}>
          <SiteSection site={site} scaleLabel={props.scaleLabel} unitsLabel={props.unitsLabel} onSiteChange={props.onSiteChange} />
        </Section>
        <Section id="library" title="Panel library" open={open.library} onToggle={toggle} badge={String(panelTypes.length)}>
          <PanelLibrary panelTypes={panelTypes} surfaces={surfaces} onPanelTypesChange={props.onPanelTypesChange} onSurfacesChange={props.onSurfacesChange} />
        </Section>
        <Section id="surfaces" title="Surfaces & panels" open={open.surfaces} onToggle={toggle} badge={`${surfaces.reduce((sum, s) => sum + s.panelCount, 0)} panels`}>
          <SurfaceList surfaces={surfaces} panelTypes={panelTypes} onSurfacesChange={props.onSurfacesChange} />
        </Section>
        <Section id="yield" title="Yield" open={open.yield} onToggle={toggle}>
          <YieldSection {...props} month={month} />
        </Section>
      </div>
    </aside>
  );
}

function SiteSection({ site, scaleLabel, unitsLabel, onSiteChange }: { site: SolarSite; scaleLabel: string; unitsLabel: string; onSiteChange: (patch: Partial<SolarSite>) => void }) {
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
      <label>
        <span>Scale</span>
        <input type="text" value={`${scaleLabel} · ${unitsLabel}`} readOnly title="Set in Workspace settings" />
      </label>
    </div>
  );
}

function PanelLibrary({ panelTypes, surfaces, onPanelTypesChange, onSurfacesChange }: { panelTypes: MockPanelType[]; surfaces: MockSurface[]; onPanelTypesChange: (types: MockPanelType[]) => void; onSurfacesChange: (surfaces: MockSurface[]) => void }) {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [switchToId, setSwitchToId] = useState<string>("");

  const usage = (id: string) => surfaces.filter((surface) => surface.panelTypeId === id && surface.panelCount > 0).length;
  const assigned = (id: string) => surfaces.filter((surface) => surface.panelTypeId === id).length;
  const update = (id: string, patch: Partial<MockPanelType>) => onPanelTypesChange(panelTypes.map((type) => (type.id === id ? { ...type, ...patch } : type)));

  const clone = (type: MockPanelType) => {
    const copy: MockPanelType = { ...type, id: `user-${Date.now().toString(36)}`, name: `${type.name} (copy)`, builtIn: false };
    const index = panelTypes.findIndex((candidate) => candidate.id === type.id);
    onPanelTypesChange([...panelTypes.slice(0, index + 1), copy, ...panelTypes.slice(index + 1)]);
    setRenamingId(copy.id);
  };

  const remove = (id: string) => {
    if (assigned(id) > 0) {
      setDeletingId(id);
      setSwitchToId(panelTypes.find((type) => type.id !== id)?.id ?? "");
      return;
    }
    onPanelTypesChange(panelTypes.filter((type) => type.id !== id));
  };

  const confirmSwitchAndDelete = () => {
    if (!deletingId || !switchToId) return;
    onSurfacesChange(surfaces.map((surface) => (surface.panelTypeId === deletingId ? { ...surface, panelTypeId: switchToId } : surface)));
    onPanelTypesChange(panelTypes.filter((type) => type.id !== deletingId));
    setDeletingId(null);
  };

  return (
    <ul className="solar-library">
      {panelTypes.map((type) => (
        <li key={type.id} className={editingId === type.id ? "editing" : ""}>
          <div className="solar-library-row">
            <span className="solar-swatch" style={{ background: type.colour }} aria-hidden="true" />
            <div className="solar-library-name">
              {renamingId === type.id ? (
                <input
                  autoFocus
                  defaultValue={type.name}
                  aria-label="Panel type name"
                  onBlur={(event) => {
                    update(type.id, { name: event.target.value.trim() || type.name });
                    setRenamingId(null);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") (event.target as HTMLInputElement).blur();
                    if (event.key === "Escape") setRenamingId(null);
                  }}
                />
              ) : (
                <strong title={type.name}>{type.name}</strong>
              )}
              <span>
                {type.wattsPeak} W · {(type.efficiency * 100).toFixed(1)} % · {type.width.toFixed(2)}×{type.height.toFixed(2)} m
                {usage(type.id) ? ` · used ×${usage(type.id)}` : ""}
              </span>
            </div>
            {type.builtIn ? <Lock size={13} className="solar-lock" aria-label="Built-in, read-only" /> : null}
          </div>
          <div className="solar-library-actions">
            <button type="button" onClick={() => clone(type)} title="Clone">
              <Copy size={13} /> Clone
            </button>
            <button type="button" disabled={type.builtIn} onClick={() => setRenamingId(type.id)} title={type.builtIn ? "Built-in types are read-only; clone it first" : "Rename"}>
              Rename
            </button>
            <button type="button" disabled={type.builtIn} onClick={() => setEditingId(editingId === type.id ? null : type.id)} title={type.builtIn ? "Built-in types are read-only; clone it first" : "Edit"}>
              <Pencil size={13} /> Edit
            </button>
            <button type="button" disabled={type.builtIn} onClick={() => remove(type.id)} title={type.builtIn ? "Built-in types can't be deleted" : "Delete"}>
              <Trash2 size={13} />
            </button>
          </div>
          {deletingId === type.id ? (
            <div className="solar-delete-confirm">
              <span>Used by {assigned(type.id)} surface(s). Switch them to:</span>
              <select value={switchToId} onChange={(event) => setSwitchToId(event.target.value)} aria-label="Replacement panel type">
                {panelTypes.filter((candidate) => candidate.id !== type.id).map((candidate) => (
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
              <NumberField label="Peak power (W)" value={type.wattsPeak} step={5} onChange={(value) => update(type.id, { wattsPeak: value })} />
              <NumberField label="Efficiency (%)" value={+(type.efficiency * 100).toFixed(1)} step={0.1} onChange={(value) => update(type.id, { efficiency: value / 100 })} />
              <NumberField label="Width (m)" value={type.width} step={0.001} onChange={(value) => update(type.id, { width: value })} />
              <NumberField label="Height (m)" value={type.height} step={0.001} onChange={(value) => update(type.id, { height: value })} />
              <NumberField label="Temp. coeff. (%/°C)" value={type.tempCoefficient} step={0.01} onChange={(value) => update(type.id, { tempCoefficient: value })} />
              <label>
                <span>Colour</span>
                <input type="color" value={type.colour} onChange={(event) => update(type.id, { colour: event.target.value })} />
              </label>
            </div>
          ) : null}
        </li>
      ))}
      <li className="solar-library-footer">
        <button type="button" disabled title="Comes with phase 5">
          Save to my defaults…
        </button>
      </li>
    </ul>
  );
}

function NumberField({ label, value, step, onChange }: { label: string; value: number; step: number; onChange: (value: number) => void }) {
  return (
    <label>
      <span>{label}</span>
      <input
        type="number"
        step={step}
        value={value}
        onChange={(event) => {
          const next = Number(event.target.value);
          if (event.target.value.trim() !== "" && Number.isFinite(next)) onChange(next);
        }}
      />
    </label>
  );
}

function SurfaceList({ surfaces, panelTypes, onSurfacesChange }: { surfaces: MockSurface[]; panelTypes: MockPanelType[]; onSurfacesChange: (surfaces: MockSurface[]) => void }) {
  const [selectedId, setSelectedId] = useState<string | null>(surfaces[0]?.id ?? null);
  const update = (id: string, patch: Partial<MockSurface>) => onSurfacesChange(surfaces.map((surface) => (surface.id === id ? { ...surface, ...patch } : surface)));

  return (
    <ul className="solar-surfaces">
      {surfaces.map((surface) => {
        const type = panelTypes.find((candidate) => candidate.id === surface.panelTypeId);
        const capacity = type ? Math.floor((surface.areaM2 * 0.8) / (type.width * type.height)) : 0;
        const heat = Math.max(0, Math.min(1, (surface.irradiationKwhM2 - 500) / 700));
        return (
          <li key={surface.id} className={selectedId === surface.id ? "selected" : ""}>
            <button type="button" className="solar-surface-main" onClick={() => setSelectedId(surface.id)}>
              <span className="solar-heat" style={{ background: `hsl(${(1 - heat) * 220}, 85%, 52%)` }} title={`${surface.irradiationKwhM2} kWh/m²/yr`} />
              <span className="solar-surface-name">
                <strong>{surface.name}</strong>
                <span>
                  {surface.tiltDeg}° tilt · {compass(surface.azimuthDeg)} ({surface.azimuthDeg}°) · {surface.areaM2} m²
                </span>
                <span>
                  {surface.irradiationKwhM2} kWh/m²/yr · shading {surface.shadingLossPct.toFixed(1)} %
                </span>
              </span>
            </button>
            {selectedId === surface.id ? (
              <div className="solar-surface-edit">
                <select aria-label="Panel type" value={surface.panelTypeId} onChange={(event) => update(surface.id, { panelTypeId: event.target.value })}>
                  {panelTypes.map((candidate) => (
                    <option key={candidate.id} value={candidate.id}>
                      {candidate.name}
                    </option>
                  ))}
                </select>
                <div className="solar-stepper">
                  <button type="button" aria-label="Fewer panels" disabled={surface.panelCount <= 0} onClick={() => update(surface.id, { panelCount: surface.panelCount - 1 })}>
                    −
                  </button>
                  <span>
                    {surface.panelCount} / {capacity}
                  </span>
                  <button type="button" aria-label="More panels" disabled={surface.panelCount >= capacity} onClick={() => update(surface.id, { panelCount: surface.panelCount + 1 })}>
                    +
                  </button>
                </div>
              </div>
            ) : null}
          </li>
        );
      })}
      <li className="solar-surfaces-footer">
        <button type="button" disabled title="Comes with phase 5">
          Place panels…
        </button>
        <button type="button" disabled title="Comes with phase 4">
          Detect roof faces
        </button>
      </li>
    </ul>
  );
}

function YieldSection({ monthlyKwh, kWp, annualKwh, specificYield, shadingLossPct, month, onMonthChange }: SolarSidebarProps) {
  const max = Math.max(1, ...monthlyKwh);
  const chartHeight = 96;
  const barWidth = 18;
  const gap = 4;
  const width = monthlyKwh.length * (barWidth + gap);

  const exportCsv = () => {
    const blob = new Blob([mockYieldCsv(monthlyKwh)], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "solar-yield-mock.csv";
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="solar-yield">
      <div className="solar-stats">
        <div>
          <strong>{Math.round(annualKwh).toLocaleString()}</strong>
          <span>kWh / year</span>
        </div>
        <div>
          <strong>{kWp.toFixed(2)}</strong>
          <span>kWp</span>
        </div>
        <div>
          <strong>{Math.round(specificYield)}</strong>
          <span>kWh / kWp</span>
        </div>
        <div>
          <strong>{shadingLossPct.toFixed(1)} %</strong>
          <span>shading loss</span>
        </div>
      </div>
      <svg className="solar-chart" viewBox={`0 0 ${width} ${chartHeight + 16}`} role="img" aria-label="Monthly yield, kWh">
        {monthlyKwh.map((kwh, index) => {
          const h = (kwh / max) * chartHeight;
          return (
            <g key={index} className={`solar-bar ${index === month ? "active" : ""}`} onClick={() => onMonthChange(index)}>
              <title>{`${MONTH_NAMES[index]}: ${Math.round(kwh)} kWh`}</title>
              <rect x={index * (barWidth + gap) + gap / 2} y={chartHeight - h} width={barWidth} height={Math.max(1, h)} rx={2} />
              <text x={index * (barWidth + gap) + gap / 2 + barWidth / 2} y={chartHeight + 12} textAnchor="middle">
                {MONTH_NAMES[index][0]}
              </text>
            </g>
          );
        })}
      </svg>
      <p className="solar-hint">
        {MONTH_NAMES[month]}: {Math.round(monthlyKwh[month])} kWh. Click a bar to jump to that month.
      </p>
      <button type="button" className="solar-wide-button" onClick={exportCsv}>
        Export CSV
      </button>
    </div>
  );
}
