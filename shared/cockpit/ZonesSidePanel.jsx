import React, { useMemo, useState } from 'react';
import { Activity, CheckCircle2, Clock, Cpu, MapPin, Pause, Play, RotateCcw, Search, ShieldCheck, X } from 'lucide-react';
import LiquidButton from '../ui/LiquidButton';
import './zonesSidePanel.css';

const STATUS_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'Active' },
  { id: 'done', label: 'Done' },
  { id: 'pending', label: 'Pending' }
];

function normalizeZoneList(zones = [], sweepProgress = null, activePoint = null, leads = []) {
  const leadCounts = new Map();
  for (const l of leads || []) {
    const z = String(l?.zone || l?.area || l?.locality || '').trim().toLowerCase();
    if (z) leadCounts.set(z, (leadCounts.get(z) || 0) + 1);
  }
  const doneSet = new Set(Array.isArray(sweepProgress?.completedZoneIndices) ? sweepProgress.completedZoneIndices.map(Number) : []);
  const doneCount = Number(sweepProgress?.overallCompletedMandals ?? activePoint?.completedZones ?? sweepProgress?.current ?? 0);
  const activeName = String(activePoint?.name || sweepProgress?.currentZone || '').trim().toLowerCase();
  const baseList = Array.isArray(zones) && zones.length > 0
    ? zones
    : (Array.isArray(activePoint?.recentZones) ? activePoint.recentZones : []).map((n) => (typeof n === 'string' ? { name: n } : n));

  return baseList.map((z, idx) => {
    const name = String(typeof z === 'string' ? z : (z?.name || z?.label || `Zone ${idx + 1}`)).trim();
    const low = name.toLowerCase();
    const isActive = Boolean(activeName && low === activeName);
    const isDone = doneSet.has(idx) || (!isActive && idx < doneCount);
    const status = isActive ? 'active' : isDone ? 'done' : 'pending';
    return {
      index: idx,
      name,
      status,
      leadsCount: leadCounts.get(low) || Number(z?.leadsCount || 0)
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
  metrics = {},
  selectedZone = '',
  onSelectZone,
  onStopSweep,
  onResumeSweep,
  onCloseMobile
}) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  const items = useMemo(
    () => normalizeZoneList(zones, sweepProgress, activePoint, leads),
    [zones, sweepProgress, activePoint, leads]
  );

  const done = Number(sweepProgress?.overallCompletedMandals ?? activePoint?.completedZones ?? sweepProgress?.current ?? 0);
  const total = Math.max(items.length, Number(sweepProgress?.totalMandalsAcrossAll ?? activePoint?.totalZones ?? sweepProgress?.total ?? 0));
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  const activeName = activePoint?.name || sweepProgress?.currentZone || '';
  const uplinkOnline = sseStatus === 'open';
  const cores = typeof navigator !== 'undefined' ? (navigator.hardwareConcurrency || 4) : 4;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((z) => {
      if (statusFilter !== 'all' && z.status !== statusFilter) return false;
      if (q && !z.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [items, search, statusFilter]);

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
              uplinkOnline ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-600 border-slate-200'
            }`}>
              <span className={`w-1.5 h-1.5 rounded-full ${uplinkOnline ? 'bg-emerald-500' : 'bg-slate-400'}`} />
              {scanning ? 'Live' : (uplinkOnline ? 'Ready' : 'Sync')}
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

        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="text-[11px] text-slate-600 truncate">
            {scanning ? (activeName || 'Scanning active zones...') : (total > 0 ? 'All leads auto-saved to server' : 'Start a search to load zones')}
          </span>
          {scanning && onStopSweep ? (
            <LiquidButton variant="danger" size="xs" icon={Pause} onClick={onStopSweep}>Stop</LiquidButton>
          ) : (!scanning && onResumeSweep && total > 0 && done < total) ? (
            <LiquidButton variant="primary" size="xs" icon={Play} onClick={onResumeSweep}>Resume</LiquidButton>
          ) : null}
        </div>
      </div>

      {/* 2. Interactive All-Zones Explorer */}
      <div className="zsp-card zsp-zones-box">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-700">
            All Zones ({filtered.length})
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

        <div className="mt-2 flex items-center gap-1">
          {STATUS_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setStatusFilter(f.id)}
              className={`px-2 py-0.5 rounded-lg text-[10.5px] font-bold transition-colors ${
                statusFilter === f.id ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="zsp-zones-list">
          {filtered.length === 0 ? (
            <div className="text-center py-6 text-xs text-slate-500">
              {items.length === 0 ? 'Zones appear here as soon as a city or territory is selected.' : 'No zones match this filter.'}
            </div>
          ) : (
            filtered.slice(0, 300).map((z) => {
              const isSelected = selectedZone && selectedZone.toLowerCase() === z.name.toLowerCase();
              return (
                <button
                  key={`${z.index}-${z.name}`}
                  type="button"
                  onClick={() => onSelectZone?.(isSelected ? '' : z.name)}
                  className={`zsp-zone-row ${isSelected ? 'is-selected' : z.status === 'active' ? 'is-active' : ''}`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {z.status === 'done' ? (
                      <CheckCircle2 size={13} className="text-emerald-600 shrink-0" />
                    ) : z.status === 'active' ? (
                      <Activity size={13} className="text-sky-600 shrink-0 animate-pulse" />
                    ) : (
                      <Clock size={13} className="text-slate-400 shrink-0" />
                    )}
                    <span className="text-xs font-semibold text-slate-800 truncate">{z.name}</span>
                  </div>
                  {z.leadsCount > 0 && (
                    <span className="font-mono text-[10.5px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 shrink-0">
                      {z.leadsCount}
                    </span>
                  )}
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
          <span className="inline-flex items-center gap-1 font-semibold">
            <Cpu size={12} className="text-sky-600" /> User-RAM · {cores} threads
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
