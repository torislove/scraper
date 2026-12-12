/**
 * hud/Hud.jsx
 * Tactical Command — White Ops Edition.
 * The game-HUD command deck: mission bar on top, radar + system status +
 * comms on the left, ranked loot feed on the right. All data flows from
 * three existing contracts (zero backend changes):
 *   - useSweepStream  → SSE vendors / progress / activePoint / status
 *   - useFleetHealth  → server :5002, local-engine :5055, sidecar :5003
 *   - getSessions     → operations archive + CSV/vCard export links
 * Lead rendering is rAF-batched and windowed so 5k–10k leads stay at 60 FPS.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Archive, Download, Radar as RadarIcon, Activity } from 'lucide-react';
import { useSweepStream } from '../hooks/useSweepStream';
import { useFleetHealth } from '../cockpit/useFleetHealth';
import { getSessions, sessionExportUrl } from '../api';
import { setSfxEnabled, sfxMilestone, sfxSector, sfxSTier, sfxWarn } from './hudAudio';
import { tierOf } from './leadIntel';
import MissionBar from './MissionBar';
import SectorRadar from './SectorRadar';
import CommsLog from './CommsLog';
import LootFeed from './LootFeed';
import './hudDesign.css';

const LEAD_CAP = 20000;
const MILESTONE_STEP = 250;
const COMMS_CAP = 80;

const LS_SFX = 'hud.sfx';
const LS_CLEAN = 'hud.clean';

let uid = 0;
const nextId = () => `hud-${Date.now()}-${(uid += 1)}`;

function clockStamp() {
  return new Date().toLocaleTimeString('en-GB', { hour12: false });
}

function readFlag(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw == null ? fallback : raw === '1';
  } catch (_) { return fallback; }
}

export default function Hud() {
  // ---- operator controls -------------------------------------------------
  const [query, setQuery] = useState('');
  const [city, setCity] = useState('');
  const [country, setCountry] = useState('IN');
  const [filter, setFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [sfxOn, setSfxOn] = useState(() => readFlag(LS_SFX, false));
  const [cleanMode, setCleanMode] = useState(() => readFlag(LS_CLEAN, false));

  // ---- telemetry + feed state --------------------------------------------
  const [leads, setLeads] = useState([]);
  const [comms, setComms] = useState([]);
  const [toasts, setToasts] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [deployError, setDeployError] = useState('');

  const pendingRef = useRef([]);
  const rafRef = useRef(0);
  const commsIdRef = useRef(0);
  const milestoneRef = useRef(0);
  const sTierCountRef = useRef(0);
  const toastTimersRef = useRef(new Set());

  const pushComms = useCallback((text, tone = '') => {
    commsIdRef.current += 1;
    const line = { id: commsIdRef.current, t: clockStamp(), text, tone };
    setComms((prev) => {
      const next = [...prev, line];
      return next.length > COMMS_CAP ? next.slice(next.length - COMMS_CAP) : next;
    });
  }, []);

  const pushToast = useCallback((text, tone = '') => {
    const id = nextId();
    setToasts((prev) => [...prev.slice(-3), { id, text, tone }]);
    const timer = setTimeout(() => {
      toastTimersRef.current.delete(timer);
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
    toastTimersRef.current.add(timer);
  }, []);

  // ---- rAF-batched lead intake -------------------------------------------
  const handleVendor = useCallback((vendor) => {
    if (!vendor || typeof vendor !== 'object') return;
    pendingRef.current.push(vendor);
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      const batch = pendingRef.current;
      pendingRef.current = [];
      if (!batch.length) return;
      setLeads((prev) => {
        const stamped = batch.map((v, i) => ({
          ...v,
          __hudId: `${prev.length + i}-${v.id || v.sessionId || ''}-${Math.random().toString(36).slice(2, 7)}`
        }));
        const next = prev.concat(stamped);
        return next.length > LEAD_CAP ? next.slice(next.length - LEAD_CAP) : next;
      });
    });
  }, []);

  const sweep = useSweepStream({ onVendorReceived: handleVendor });
  const {
    sseStatus, scanning, stopping, activePoint, sweepProgress,
    startSweep, stopSweep
  } = sweep;

  // ---- fleet probes (RAM telemetry + engine LEDs) -------------------------
  const { fleet } = useFleetHealth(5000);
  const engineRaw = fleet.engine?.raw || null;
  const ramMb = Number(engineRaw?.rssMb || 0);
  const ramBudgetMb = Number(engineRaw?.heapTargetMb || 0);

  // ---- SFX gate ------------------------------------------------------------
  useEffect(() => {
    setSfxEnabled(sfxOn);
    try { localStorage.setItem(LS_SFX, sfxOn ? '1' : '0'); } catch (_) {}
  }, [sfxOn]);

  useEffect(() => {
    try { localStorage.setItem(LS_CLEAN, cleanMode ? '1' : '0'); } catch (_) {}
  }, [cleanMode]);

  useEffect(() => () => {
    toastTimersRef.current.forEach(clearTimeout);
    toastTimersRef.current.clear();
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
  }, []);

  // ---- comms: SSE link state ------------------------------------------------
  const lastSseRef = useRef('');
  useEffect(() => {
    if (sseStatus === lastSseRef.current) return;
    lastSseRef.current = sseStatus;
    if (sseStatus === 'open') pushComms('UPLINK ESTABLISHED — telemetry channel live.', 'good');
    else if (sseStatus === 'error') pushComms('UPLINK LOST — retrying connection…', 'bad');
    else if (sseStatus === 'connecting') pushComms('Opening uplink to command server…');
  }, [sseStatus, pushComms]);

  // ---- comms: fleet probe transitions ---------------------------------------
  const lastFleetRef = useRef('');
  useEffect(() => {
    const key = `${fleet.server.status}|${fleet.engine.status}|${fleet.sidecar.status}`;
    if (key === lastFleetRef.current) return;
    const first = lastFleetRef.current === '';
    lastFleetRef.current = key;
    if (first) return; // initial probe, stay quiet until something changes
    const dead = [
      ['server', fleet.server], ['local-engine', fleet.engine], ['sidecar', fleet.sidecar]
    ].filter(([, s]) => s.status !== 'online');
    if (dead.length) pushComms(`FLEET: ${dead.map(([n, s]) => `${n} ${s.detail || s.status}`).join(', ')}`, 'warn');
    else pushComms('FLEET: all systems online.', 'good');
  }, [fleet, pushComms]);

  // ---- milestones + S-tier chimes -------------------------------------------
  useEffect(() => {
    const total = leads.length;
    if (total >= MILESTONE_STEP && Math.floor(total / MILESTONE_STEP) > milestoneRef.current) {
      milestoneRef.current = Math.floor(total / MILESTONE_STEP);
      const reached = milestoneRef.current * MILESTONE_STEP;
      pushToast(`⚡ ${reached.toLocaleString('en-IN')} LEADS SECURED — combo x${milestoneRef.current}`, 'good');
      pushComms(`MILESTONE: ${reached} leads banked.`, 'good');
      sfxMilestone();
    }
    let sCount = 0;
    for (let i = Math.max(0, total - 400); i < total; i += 1) {
      if (tierOf(leads[i]) === 'S') sCount += 1;
    }
    if (sCount > sTierCountRef.current) {
      sfxSTier();
      sTierCountRef.current = sCount;
    }
  }, [leads, pushToast, pushComms]);

  // ---- operations archive -----------------------------------------------------
  const refreshSessions = useCallback(async () => {
    try {
      const list = await getSessions();
      setSessions(Array.isArray(list) ? list.slice(0, 5) : []);
    } catch (_) { /* archive offline — non-fatal */ }
  }, []);

  useEffect(() => { refreshSessions(); }, [refreshSessions]);

  // ---- sweep finish ------------------------------------------------------------
  const lastFinishRef = useRef('');
  useEffect(() => {
    const status = String(sweepProgress?.status || '').toLowerCase();
    if (!['complete', 'completed', 'target_reached', 'stopped', 'error'].includes(status)) return;
    const sid = String(sweepProgress?.sessionId || '');
    const key = `${sid}:${status}`;
    if (key === lastFinishRef.current) return;
    lastFinishRef.current = key;
    if (status === 'error') { sfxWarn(); pushComms('SWEEP TERMINATED WITH ERROR — check comms for details.', 'bad'); }
    else { sfxSector(); pushComms(`SWEEP ${status.toUpperCase()} — operation debrief ready.`, status === 'stopped' ? 'warn' : 'good'); }
    refreshSessions();
  }, [sweepProgress, pushComms, refreshSessions]);

  // ---- deploy / abort -----------------------------------------------------------
  const onDeploy = useCallback(async () => {
    const q = query.trim();
    if (!q) { setDeployError('Enter a target trade first (e.g. "paint contractors").'); return; }
    setDeployError('');
    milestoneRef.current = 0;
    pushComms(`DEPLOY ORDER: "${q}"${city.trim() ? ` in ${city.trim()}` : ''} · theater ${country}.`, 'good');
    try {
      await startSweep({
        query: q,
        city: city.trim(),
        country,
        zoneMode: 'all',
        fastSweep: true,
        sessionName: `${q}${city.trim() ? ` · ${city.trim()}` : ''}`
      });
    } catch (err) {
      const msg = String(err?.response?.data?.error || err?.message || err);
      setDeployError(msg);
      sfxWarn();
      pushComms(`DEPLOY FAILED: ${msg}`, 'bad');
    }
  }, [query, city, country, startSweep, pushComms]);

  const onAbort = useCallback(async () => {
    pushComms('ABORT ORDER SENT — winding down workers…', 'warn');
    try { await stopSweep(); } catch (err) {
      pushComms(`ABORT FAILED: ${err?.message || err}`, 'bad');
      sfxWarn();
    }
  }, [stopSweep, pushComms]);

  // ---- derived progress -----------------------------------------------------------
  const done = Number(
    sweepProgress?.overallCompletedMandals
    ?? activePoint?.completedZones
    ?? sweepProgress?.current
    ?? 0
  );
  const total = Number(
    sweepProgress?.totalMandalsAcrossAll
    ?? activePoint?.totalZones
    ?? sweepProgress?.total
    ?? 0
  );
  const activeName = activePoint?.name || sweepProgress?.currentZone || '';
  const recentZones = activePoint?.recentZones || sweepProgress?.recentZones || [];
  const exportHref = useMemo(
    () => (sweep.currentRun?.sessionId ? sessionExportUrl(sweep.currentRun.sessionId, 'csv') : ''),
    [sweep.currentRun]
  );

  return (
    <div className={`hud-root ${cleanMode ? 'hud-clean' : ''}`}>
      <div className="hud-shell">
        <MissionBar
          query={query} setQuery={setQuery}
          city={city} setCity={setCity}
          country={country} setCountry={setCountry}
          scanning={scanning} stopping={stopping}
          onDeploy={onDeploy} onAbort={onAbort}
          done={done} total={total} activeName={activeName}
          ramMb={ramMb} ramBudgetMb={ramBudgetMb}
          sfxOn={sfxOn} onToggleSfx={() => setSfxOn((v) => !v)}
          cleanMode={cleanMode} onToggleClean={() => setCleanMode((v) => !v)}
          error={deployError || (sseStatus === 'error' ? 'Uplink down — retrying…' : '')}
        />

        <div className="hud-deck">
          <aside style={{ display: 'grid', gap: 14, alignContent: 'start' }}>
            <div className="hud-panel">
              <div className="hud-panel__head">
                <span className="hud-panel__title"><RadarIcon size={13} /> Sector Radar</span>
              </div>
              <SectorRadar total={total} done={done} activeName={activeName} recentZones={recentZones} />
            </div>
            <div className="hud-panel">
              <div className="hud-panel__head">
                <span className="hud-panel__title"><Activity size={13} /> System Status</span>
                <span className="hud-mono" style={{ fontSize: 10, color: 'var(--hud-muted)' }}>
                  {fleet.server.status === 'online' ? 'UPLINK ONLINE' : 'UPLINK DOWN'}
                </span>
              </div>
              <div style={{ display: 'grid', gap: 8, fontSize: 11 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--hud-muted)' }}>
                  <span>RAM USAGE</span>
                  <span className="hud-mono">{ramMb} MB{ramBudgetMb ? ` / ${ramBudgetMb} MB` : ''}</span>
                </div>
                <div style={{ height: 6, borderRadius: 999, background: 'rgba(148,163,184,0.18)', overflow: 'hidden' }}>
                  <div
                    style={{
                      height: '100%',
                      width: `${ramBudgetMb ? Math.min(100, Math.round((ramMb / ramBudgetMb) * 100)) : 0}%`,
                      background: 'var(--hud-cyan, #22d3ee)'
                    }}
                  />
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--hud-muted)' }}>
                  <span>LEADS CAPTURED</span>
                  <span className="hud-mono">{leads.length.toLocaleString()}</span>
                </div>
              </div>
            </div>
            <CommsLog lines={comms} />
            {sessions.length > 0 && (
              <div className="hud-panel">
                <div className="hud-panel__head">
                  <span className="hud-panel__title"><Archive size={13} /> Operations Archive</span>
                </div>
                <div style={{ display: 'grid', gap: 6 }}>
                  {sessions.map((s) => (
                    <div
                      key={s.id || s.sessionId}
                      className="hud-mono"
                      style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 11, color: 'var(--hud-muted)' }}
                    >
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {s.name || s.query || 'Unnamed op'}
                      </span>
                      <a
                        href={sessionExportUrl(s.sessionId || s.id, 'csv')}
                        style={{ color: 'var(--hud-cyan)', textDecoration: 'none', fontWeight: 700 }}
                        title="Export this operation as CSV"
                      >
                        <Download size={12} style={{ verticalAlign: -1 }} /> CSV
                      </a>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </aside>

          <main>
            <LootFeed
              leads={leads}
              filter={filter} setFilter={setFilter}
              search={search} setSearch={setSearch}
              exportUrl={exportHref}
            />
          </main>
        </div>
      </div>

      <div className="hud-toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`hud-toast ${t.tone ? `is-${t.tone}` : ''}`}>{t.text}</div>
        ))}
      </div>
    </div>
  );
}