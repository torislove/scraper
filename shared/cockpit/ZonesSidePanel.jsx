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
      .replace(/^[^·]+·\s*/, '')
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
  onSweepZone,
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
  const hw = useMemo(() => sweepProgress?.hardwareProfile || resolveUserHardwareProfile({ localEngineAvailable: false, isMaster }), [sweepProgress?.hardwareProfile, isMaster]);
  const activeLanes = scanning && activeItems.length > 0 ? activeItems.length : (hw?.lanes || 4);
  const ramPct = hw?.ramBudgetPercent || (isMaster ? 35 : 25);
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
        <div className="zsp-head">
          <div className="zsp-head__left">
            <MapPin size={14} color={isMaster ? '#fbbf24' : '#34d399'} style={{ flexShrink: 0 }} />
            <span className="zsp-head__title">
              {city ? `${city} Zones` : (isMaster ? 'Territory Zones' : 'City Zones')}
            </span>
            <span className={`zsp-edition-pill${isMaster ? ' is-master' : ''}`}>
              {isMaster ? 'Master' : 'Client'}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            <span className={`zsp-status-pill${scanning ? ' is-live' : (uplinkOnline ? ' is-ready' : '')}`}>
              <span className="zsp-status-dot" />
              {scanning ? `Live (${activeItems.length || 1})` : (uplinkOnline ? 'Ready' : 'Sync')}
            </span>
            {onCloseMobile && (
              <button type="button" onClick={onCloseMobile} aria-label="Close zones drawer" className="zsp-close-btn">
                <X size={15} />
              </button>
            )}
          </div>
        </div>

        <div className="zsp-progress-meta">
          <span>{done.toLocaleString()} / {total.toLocaleString()} zones</span>
          <span className={`zsp-progress-pct${isMaster ? ' is-master' : ''}`}>{pct}%</span>
        </div>
        <div className="zsp-progress-track">
          <div
            className="zsp-progress-fill"
            style={{
              width: `${pct}%`,
              background: isMaster
                ? 'linear-gradient(90deg, #f59e0b, #fbbf24)'
                : 'linear-gradient(90deg, #06b6d4, #10b981)'
            }}
          />
        </div>

        <div className="zsp-action-row">
          <span className="zsp-action-hint" title={activeHeadline}>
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
        <div className="zsp-section-head">
          <span className="zsp-section-title">Zones ({filtered.length.toLocaleString()})</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {!scanning && selectedZone && typeof onSweepZone === 'function' && (
              <button
                type="button"
                onClick={() => onSweepZone(selectedZone)}
                className="zsp-reset-btn"
                style={{ color: '#34d399', borderColor: 'rgba(52,211,153,0.35)' }}
                title={`Scrape only ${selectedZone}`}
              >
                <Play size={10} /> Sweep Zone
              </button>
            )}
            {selectedZone && onSelectZone && (
              <button type="button" onClick={() => onSelectZone('')} className="zsp-reset-btn">
                <RotateCcw size={11} /> All Zones
              </button>
            )}
          </div>
        </div>

        {activeItems.length > 0 && (
          <div className="zsp-live-strip" aria-label="Currently scraping zones">
            <div className="zsp-live-strip__label">
              <Activity size={11} color="#34d399" className="animate-pulse" />
              Scraping Now ({activeItems.length})
            </div>
            <div className="zsp-live-chips">
              {activeItems.slice(0, 6).map((w) => (
                <button
                  key={`live-${w.index}-${w.name}`}
                  type="button"
                  onClick={() => onSelectZone?.(w.name)}
                  className="zsp-live-chip"
                  title={w.activeSubcategory ? `${w.name} — ${w.activeSubcategory}` : w.name}
                >
                  <span style={{ maxWidth: 112, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{w.name}</span>
                  {w.leadsCount > 0 && <span className="zsp-live-chip__count">· {w.leadsCount}</span>}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="zsp-search-wrap">
          <Search size={13} color="#64748b" style={{ flexShrink: 0 }} />
          <input
            id="zones-panel-filter"
            name="zonesFilter"
            aria-label="Filter zones"
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter zones..."
            className="zsp-search-input"
          />
        </div>

        <div className="zsp-filter-row">
          {STATUS_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setStatusFilter(f.id)}
              className={`zsp-filter-pill${statusFilter === f.id ? ' is-active' : ''}`}
            >
              {f.label} ({counts[f.id] ?? 0})
            </button>
          ))}
          {emptyDoneCount > 0 && (
            <button
              type="button"
              onClick={() => setShowEmptyZones((v) => !v)}
              className={`zsp-filter-pill${showEmptyZones ? ' is-active' : ''}`}
            >
              {showEmptyZones ? 'Hide empty' : `0-lead (${emptyDoneCount})`}
            </button>
          )}
        </div>

        <div className="zsp-zones-list">
          {filtered.length === 0 ? (
            <div className="zsp-empty">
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
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                      {z.status === 'done' ? (
                        <CheckCircle2 size={13} color="#34d399" style={{ flexShrink: 0 }} />
                      ) : z.status === 'active' ? (
                        <Activity size={13} color="#34d399" className="animate-pulse" style={{ flexShrink: 0 }} />
                      ) : (
                        <Clock size={13} color="#64748b" style={{ flexShrink: 0 }} />
                      )}
                      <span className="zsp-zone-name">{z.name}</span>
                      {z.status === 'retrying' && <span className="zsp-retry-tag">Retrying</span>}
                    </div>
                    {z.status === 'active' && z.activeSubcategory ? (
                      <div className="zsp-zone-sub">{z.activeSubcategory}</div>
                    ) : z.corridor ? (
                      <div className="zsp-zone-sub">{z.corridor}</div>
                    ) : null}
                  </div>
                  <span className={`zsp-zone-count${z.leadsCount > 0 ? ' has-leads' : ''}`}>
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
          <div className="zsp-kpi-cell" style={{ '--zsp-accent': '#fbbf24' }}>
            <div className="zsp-kpi-cell__label">Leads</div>
            <div className="zsp-kpi-cell__val is-amber">{Number(metrics?.total || 0).toLocaleString()}</div>
          </div>
          <div className="zsp-kpi-cell" style={{ '--zsp-accent': '#34d399' }} title={`${Number(metrics?.mobiles || 0).toLocaleString()} Mobiles + ${Number(metrics?.landlines || 0).toLocaleString()} STD Landlines`}>
            <div className="zsp-kpi-cell__label">Contacts</div>
            <div className="zsp-kpi-cell__val is-emerald">{Number(metrics?.withPhone ?? metrics?.mobiles ?? 0).toLocaleString()}</div>
          </div>
          <div className="zsp-kpi-cell" style={{ '--zsp-accent': '#38bdf8' }}>
            <div className="zsp-kpi-cell__label">WhatsApp</div>
            <div className="zsp-kpi-cell__val is-cyan">{Number(metrics?.whatsapps || 0).toLocaleString()}</div>
          </div>
          <div className="zsp-kpi-cell" style={{ '--zsp-accent': '#fbbf24' }}>
            <div className="zsp-kpi-cell__label">Emails</div>
            <div className="zsp-kpi-cell__val">{Number(metrics?.emails || 0).toLocaleString()}</div>
          </div>
        </div>
        <div className="zsp-foot">
          <span className="zsp-foot__hw" title={`${hw?.cpuCores || 4} CPU cores · ${hw?.ramGb || 8}GB RAM (${ramPct}% User-RAM) · ${hw?.gpu?.renderer || gpuTag}`}>
            <Cpu size={12} color="#38bdf8" /> {activeLanes} lanes · {ramPct}% RAM · {gpuTag}
          </span>
          <span className="zsp-foot__safe">
            <ShieldCheck size={12} /> Auto-Save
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
