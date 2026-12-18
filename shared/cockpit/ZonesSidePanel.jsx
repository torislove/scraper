import React, { useMemo, useState } from 'react';
import { Activity, CheckCircle2, Clock, Cpu, MapPin, Pause, Play, RotateCcw, Search, ShieldCheck, X } from 'lucide-react';
import LiquidButton from '../ui/LiquidButton';
import { resolveUserHardwareProfile } from '../utils/hardwareProfile';
import './zonesSidePanel.css';

const STATUS_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'Active' },
  { id: 'done', label: 'Done' },
  { id: 'pending', label: 'Pending' }
];

function countLeadsPerZone(leads = []) {
  const counts = new Map();
  for (const l of leads || []) {
    if (!l || l.suppressed) continue;
    const keys = new Set(
      [l.searchZone, l.zone, l.area, l.locality]
        .map((v) => String(v || '').trim().toLowerCase())
        .filter(Boolean)
    );
    for (const k of keys) {
      counts.set(k, (counts.get(k) || 0) + 1);
    }
  }
  return counts;
}

function normalizeZoneList(zones = [], sweepProgress = null, activePoint = null, leads = [], scanning = false) {
  const leadCounts = countLeadsPerZone(leads);
  const doneIndices = Array.isArray(sweepProgress?.completedZoneIndices) && sweepProgress.completedZoneIndices.length > 0
    ? sweepProgress.completedZoneIndices
    : (Array.isArray(activePoint?.completedZoneIndices) ? activePoint.completedZoneIndices : []);
  const doneSet = new Set(doneIndices.map(Number).filter(Number.isInteger));
  const doneCount = Math.max(doneSet.size, Number(sweepProgress?.overallCompletedMandals ?? activePoint?.completedZones ?? sweepProgress?.current ?? 0));

  const workersRaw = Array.isArray(activePoint?.activeWorkers) && activePoint.activeWorkers.length > 0
    ? activePoint.activeWorkers
    : (Array.isArray(sweepProgress?.activeWorkers) ? sweepProgress.activeWorkers : []);
  const activeByIdx = new Map();
  const activeByName = new Map();
  for (const w of workersRaw) {
    if (!w) continue;
    const idx0 = Number.isInteger(w.zoneIdx) ? w.zoneIdx : (Number.isInteger(w.zoneIndex) && w.zoneIndex > 0 ? w.zoneIndex - 1 : -1);
    if (idx0 >= 0) activeByIdx.set(idx0, w);
    const wLow = String(w.name || '').trim().toLowerCase();
    if (wLow) activeByName.set(wLow, w);
  }
  const activeName = String(activePoint?.name || sweepProgress?.currentZone || '').trim().toLowerCase();

  const recentByName = new Map();
  const recentRaw = Array.isArray(activePoint?.recentZones) && activePoint.recentZones.length > 0
    ? activePoint.recentZones
    : (Array.isArray(sweepProgress?.recentZones) ? sweepProgress.recentZones : []);
  for (const rz of recentRaw) {
    if (!rz || typeof rz === 'string') continue;
    const rLow = String(rz.name || '').trim().toLowerCase();
    if (rLow) recentByName.set(rLow, Number(rz.leads || rz.leadsCount || 0));
  }

  const baseList = Array.isArray(zones) && zones.length > 0
    ? zones
    : (Array.isArray(sweepProgress?.zones) && sweepProgress.zones.length > 0
      ? sweepProgress.zones
      : recentRaw.map((n) => (typeof n === 'string' ? { name: n } : n)));

  return baseList.map((z, idx) => {
    const rawName = String(typeof z === 'string' ? z : (z?.displayName || z?.name || z?.label || `Zone ${idx + 1}`)).trim();
    const name = rawName
      .replace(/\s+\b(?:HO|TS|SO|BO|AV|RS)\b\.?$/i, '')
      .replace(/^.*·\s*(?:North|South|East|West|Central)(?:-(?:East|West))?\s+Sector.*$/i, 'Commercial Zone')
      .trim() || `Zone ${idx + 1}`;
    const low = String(typeof z === 'string' ? z : (z?.name || name)).trim().toLowerCase();
    const worker = activeByIdx.get(idx) || activeByName.get(low) || null;
    const isActive = Boolean(scanning) && Boolean(worker || (activeName && low === activeName));
    const explicitSt = typeof z === 'object' ? z?.status : '';
    const isRetrying = !isActive && explicitSt === 'retry_backoff';
    const isDone = !isActive && !isRetrying && (doneSet.size > 0 ? doneSet.has(idx) : idx < doneCount);
    const status = isActive ? 'active' : isRetrying ? 'retrying' : isDone ? 'done' : 'pending';
    const leadsCount = Math.max(
      leadCounts.get(low) || 0,
      leadCounts.get(name.toLowerCase()) || 0,
      Number(worker?.leadsInZone || 0),
      recentByName.get(low) || 0,
      Number(z?.leadsCount || 0)
    );
    return {
      index: idx,
      name,
      corridor: typeof z === 'object' ? String(z?.corridor || '').trim() : '',
      status,
      activeSubcategory: String(worker?.activeSubcategory || (isActive ? activePoint?.activeSubcategory : '') || '').trim(),
      leadsCount
    };
  });
}

function ZonesSidePanelInner({
  isMaster = false,
  city = '',
  zones = [],
  leads = [],
  sweepProgress = null,
  activePoint = null,
  sseStatus = 'open',
  scanning = false,
  stopping = false,
  metrics = {},
  selectedZone = '',
  onSelectZone,
  onStopSweep,
  onResumeSweep,
  onCloseMobile
}) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [showEmptyZones, setShowEmptyZones] = useState(false);

  const items = useMemo(
    () => normalizeZoneList(zones, sweepProgress, activePoint, leads, scanning),
    [zones, sweepProgress, activePoint, leads, scanning]
  );

  const counts = useMemo(() => {
    let active = 0; let done = 0; let pending = 0;
    for (const z of items) {
      if (z.status === 'active') active += 1;
      else if (z.status === 'done') done += 1;
      else pending += 1;
    }
    return { all: items.length, active, done, pending };
  }, [items]);

  const activeItems = useMemo(() => items.filter((z) => z.status === 'active'), [items]);
  const done = Math.max(
    counts.done,
    Number(sweepProgress?.overallCompletedMandals ?? activePoint?.completedZones ?? sweepProgress?.current ?? 0)
  );
  const total = Math.max(items.length, Number(sweepProgress?.totalMandalsAcrossAll ?? activePoint?.totalZones ?? sweepProgress?.total ?? 0));
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  const uplinkOnline = sseStatus === 'open';
  const hw = useMemo(() => sweepProgress?.hardwareProfile || resolveUserHardwareProfile({ localEngineAvailable: false }), [sweepProgress?.hardwareProfile]);
  const activeLanes = scanning && activeItems.length > 0 ? activeItems.length : (hw?.lanes || 4);
  const gpuTag = hw?.gpu?.tier === 'high_discrete' ? 'GPU Turbo' : (hw?.gpu?.tier === 'low_software' ? 'CPU Safe' : 'GPU Boost');

  const emptyDoneCount = useMemo(
    () => items.filter((z) => z.status === 'done' && z.leadsCount === 0).length,
    [items]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matched = items.filter((z) => {
      if (statusFilter !== 'all' && z.status !== statusFilter) return false;
      if (!showEmptyZones && !q && statusFilter === 'all' && z.status === 'done' && z.leadsCount === 0) return false;
      if (q && !z.name.toLowerCase().includes(q) && !z.corridor.toLowerCase().includes(q)) return false;
      return true;
    });
    if (statusFilter !== 'all' || q) return matched;
    const rank = { active: 0, retrying: 1, done: 2, pending: 3 };
    return [...matched].sort((a, b) => (rank[a.status] - rank[b.status]) || (a.index - b.index));
  }, [items, search, statusFilter, showEmptyZones]);

  const activeHeadline = activeItems.length > 0
    ? activeItems.slice(0, 2).map((z) => z.name).join(' · ') + (activeItems.length > 2 ? ` +${activeItems.length - 2}` : '')
    : (activePoint?.name || sweepProgress?.currentZone || 'Scanning active zones...');

  return (
    <div className="zsp-panel">
      {/* 1. Live Sweep Status & Progress Header */}
      <div className="zsp-card">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <MapPin size={14} className={isMaster ? 'text-amber-600 shrink-0' : 'text-emerald-600 shrink-0'} />
            <span className="text-xs font-extrabold text-slate-900 truncate">
              {city ? `${city} Zones` : (isMaster ? 'Territory Zones' : 'City Zones')}
            </span>
            <span className={`text-[9.5px] font-extrabold uppercase px-2 py-0.5 rounded-full ${
              isMaster ? 'bg-amber-50 text-amber-800 border border-amber-200' : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
            }`}>
              {isMaster ? 'Master' : 'Client'}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border ${
              scanning ? 'bg-emerald-50 text-emerald-800 border-emerald-300' : (uplinkOnline ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-600 border-slate-200')
            }`}>
              <span className={`w-1.5 h-1.5 rounded-full ${scanning || uplinkOnline ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`} />
              {scanning ? `Live (${activeItems.length || 1})` : (uplinkOnline ? 'Ready' : 'Sync')}
            </span>
            {onCloseMobile && (
              <button type="button" onClick={onCloseMobile} aria-label="Close zones drawer" className="p-1 rounded-lg text-slate-500 hover:bg-slate-100">
                <X size={16} />
              </button>
            )}
          </div>
        </div>

        <div className="mt-2.5 flex items-center justify-between text-[11px] font-bold text-slate-700">
          <span className="font-mono">{done.toLocaleString()} / {total.toLocaleString()} zones</span>
          <span className={`font-mono ${isMaster ? 'text-amber-700' : 'text-sky-700'}`}>{pct}%</span>
        </div>
        <div className="mt-1.5 h-2 rounded-full bg-slate-100 overflow-hidden">
          <div
            className="h-full transition-all duration-300"
            style={{
              width: `${pct}%`,
              background: isMaster
                ? 'linear-gradient(90deg, #0f172a, #d97706)'
                : 'linear-gradient(90deg, #0284c7, #059669)'
            }}
          />
        </div>

        <div className="mt-2.5 flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-slate-600 truncate" title={activeHeadline}>
            {scanning ? activeHeadline : (total > 0 ? 'All scraped leads auto-saved' : 'Start a search to load zones')}
          </span>
          {scanning && onStopSweep ? (
            <LiquidButton key="stop-btn" variant="danger" size="sm" icon={Pause} onClick={onStopSweep} disabled={stopping}>
              {stopping ? 'Stopping…' : 'Stop'}
            </LiquidButton>
          ) : (!scanning && !stopping && onResumeSweep && (total === 0 || done < total)) ? (
            <LiquidButton key="resume-btn" variant="emerald" size="sm" icon={Play} onClick={onResumeSweep}>
              Resume
            </LiquidButton>
          ) : null}
        </div>
      </div>

      {/* 2. Interactive All-Zones Explorer */}
      <div className="zsp-card zsp-zones-box">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-700">
            Zones ({filtered.length.toLocaleString()})
          </span>
          {selectedZone && onSelectZone && (
            <button
              type="button"
              onClick={() => onSelectZone('')}
              className="inline-flex items-center gap-1 text-[10.5px] font-bold text-sky-700 hover:underline"
            >
              <RotateCcw size={11} /> All Zones
            </button>
          )}
        </div>

        {activeItems.length > 0 && (
          <div className="zsp-live-strip" aria-label="Currently scraping zones">
            <div className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-800 mb-1 flex items-center gap-1">
              <Activity size={11} className="text-emerald-600 animate-pulse" />
              Scraping Now ({activeItems.length})
            </div>
            <div className="flex flex-wrap gap-1">
              {activeItems.slice(0, 6).map((w) => (
                <button
                  key={`live-${w.index}-${w.name}`}
                  type="button"
                  onClick={() => onSelectZone?.(w.name)}
                  className="zsp-live-chip"
                  title={w.activeSubcategory ? `${w.name} — ${w.activeSubcategory}` : w.name}
                >
                  <span className="truncate max-w-[115px]">{w.name}</span>
                  {w.leadsCount > 0 && <span className="font-mono text-emerald-900 font-extrabold">· {w.leadsCount}</span>}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="mt-2 flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5">
          <Search size={13} className="text-slate-400 shrink-0" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter zones..."
            className="w-full bg-transparent text-xs text-slate-900 outline-none"
          />
        </div>

        <div className="mt-2 flex items-center gap-1 flex-wrap">
          {STATUS_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setStatusFilter(f.id)}
              className={`px-2 py-0.5 rounded-lg text-[10.5px] font-bold transition-colors ${
                statusFilter === f.id ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {f.label} ({counts[f.id] ?? 0})
            </button>
          ))}
          {emptyDoneCount > 0 && (
            <button
              type="button"
              onClick={() => setShowEmptyZones((v) => !v)}
              className={`px-2 py-0.5 rounded-lg text-[10.5px] font-bold transition-colors ${
                showEmptyZones ? 'bg-amber-100 text-amber-900' : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
              }`}
            >
              {showEmptyZones ? 'Hide empty' : `Show 0-lead (${emptyDoneCount})`}
            </button>
          )}
        </div>

        <div className="zsp-zones-list">
          {filtered.length === 0 ? (
            <div className="text-center py-6 text-xs text-slate-500">
              {items.length === 0 ? 'Zones appear here as soon as a city or territory is selected.' : 'No zones match this filter.'}
            </div>
          ) : (
            filtered.slice(0, search ? 600 : 400).map((z) => {
              const isSelected = selectedZone && selectedZone.toLowerCase() === z.name.toLowerCase();
              return (
                <button
                  key={`${z.index}-${z.name}`}
                  type="button"
                  onClick={() => onSelectZone?.(isSelected ? '' : z.name)}
                  className={`zsp-zone-row ${isSelected ? 'is-selected' : z.status === 'active' ? 'is-active' : ''}`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 min-w-0">
                      {z.status === 'done' ? (
                        <CheckCircle2 size={13} className="text-emerald-600 shrink-0" />
                      ) : z.status === 'active' ? (
                        <Activity size={13} className="text-emerald-600 shrink-0 animate-pulse" />
                      ) : (
                        <Clock size={13} className="text-slate-400 shrink-0" />
                      )}
                      <span className="text-xs font-semibold text-slate-800 truncate">{z.name}</span>
                      {z.status === 'retrying' && (
                        <span className="text-[9.5px] font-bold px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 shrink-0">Retrying</span>
                      )}
                    </div>
                    {z.status === 'active' && z.activeSubcategory ? (
                      <div className="text-[10px] font-medium text-emerald-700 truncate pl-5">{z.activeSubcategory}</div>
                    ) : z.corridor ? (
                      <div className="text-[10px] font-medium text-slate-400 truncate pl-5">{z.corridor}</div>
                    ) : null}
                  </div>
                  <span className={`font-mono text-[10.5px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                    z.leadsCount > 0 ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-slate-100 text-slate-500'
                  }`}>
                    {z.leadsCount}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* 3. Compact Capture Telemetry (2x2) */}
      <div className="zsp-card">
        <div className="zsp-kpi-grid">
          <div className="zsp-kpi-cell">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Leads</div>
            <div className="text-sm font-black font-mono text-slate-900">{Number(metrics?.total || 0).toLocaleString()}</div>
          </div>
          <div className="zsp-kpi-cell">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Mobiles</div>
            <div className="text-sm font-black font-mono text-emerald-700">{Number(metrics?.mobiles || 0).toLocaleString()}</div>
          </div>
          <div className="zsp-kpi-cell">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">WhatsApp</div>
            <div className="text-sm font-black font-mono text-sky-700">{Number(metrics?.whatsapps || 0).toLocaleString()}</div>
          </div>
          <div className="zsp-kpi-cell">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Emails</div>
            <div className="text-sm font-black font-mono text-slate-900">{Number(metrics?.emails || 0).toLocaleString()}</div>
          </div>
        </div>
        <div className="mt-2.5 pt-2 border-t border-slate-200/80 flex items-center justify-between text-[10.5px] text-slate-600">
          <span className="inline-flex items-center gap-1 font-semibold" title={`${hw?.cpuCores || 4} CPU cores · ${hw?.ramGb || 8}GB RAM · ${hw?.gpu?.renderer || gpuTag}`}>
            <Cpu size={12} className="text-sky-600" /> User-RAM · {activeLanes} lanes · {hw?.ramGb || 8}GB · {gpuTag}
          </span>
          <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
            <ShieldCheck size={12} /> Instant Save
          </span>
        </div>
      </div>
    </div>
  );
}

export default function ZonesSidePanel({ mobileOpen = false, onCloseMobile, ...props }) {
  return (
    <>
      <ZonesSidePanelInner {...props} />
      {mobileOpen && (
        <div className="zsp-mobile-backdrop lg:hidden" onClick={onCloseMobile}>
          <div className="zsp-mobile-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="zsp-mobile-handle" />
            <ZonesSidePanelInner {...props} onCloseMobile={onCloseMobile} />
          </div>
        </div>
      )}
    </>
  );
}
