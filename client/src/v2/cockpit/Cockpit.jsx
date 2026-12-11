/**
 * cockpit/Cockpit.jsx
 *
 * The world-class white cockpit: live fleet connectivity, lead telemetry,
 * quick launch, and a plain-English explanation of every moving part.
 * Pure white surfaces only — see cockpit.css.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity, ArrowLeft, Cpu, Database, Gauge, Globe2, Play, Radio,
  RefreshCw, Server, ShieldCheck, Square, Users, Wifi, WifiOff, Zap
} from 'lucide-react';
import HeroBrandLockup from '@shared/ui/HeroBrandLockup';
import { useFleetHealth } from './useFleetHealth';
import { useSweepStream } from '../hooks/useSweepStream';
import { getSessions, getGeoStats } from '../api';
import { formatNumber } from '../uiFormatters';
import './cockpit.css';

const COUNTRIES = [
  { code: 'IN', label: 'India' },
  { code: 'US', label: 'United States' },
  { code: 'GB', label: 'United Kingdom' },
  { code: 'AU', label: 'Australia' },
  { code: 'AE', label: 'UAE' }
];

const FEED_LIMIT = 40;

function NodeCard({ name, url, state, icon: Icon }) {
  const cls = state?.status || 'offline';
  const latency = state?.latencyMs != null ? `${state.latencyMs} ms` : '—';
  return (
    <div className={`cp-node is-${cls}`}>
      <div className="cp-node__row">
        <span className="cp-node__name"><Icon size={15} /> {name}</span>
        <span className={`cp-pill is-${cls}`}>{cls}</span>
      </div>
      <div className="cp-node__meta">
        {url} · latency {latency}
        {state?.detail ? ` · ${state.detail}` : ''}
      </div>
      {state?.raw?.ramProfile?.totalMb ? (
        <div className="cp-node__meta">RAM budget {state.raw.ramProfile.totalMb} MB · engines {Object.keys(state.raw.engines || {}).length}</div>
      ) : null}
    </div>
  );
}

export default function Cockpit() {
  const navigate = useNavigate();
  const { fleet, refresh } = useFleetHealth(5000);

  const [feed, setFeed] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [geo, setGeo] = useState(null);
  const [query, setQuery] = useState('');
  const [city, setCity] = useState('');
  const [country, setCountry] = useState('IN');
  const [launchError, setLaunchError] = useState('');
  const feedRef = useRef([]);

  const onVendorReceived = useCallback((vendor) => {
    const name = vendor?.name || vendor?.title || 'Lead';
    const phone = vendor?.phone || vendor?.mobile || vendor?.phoneNumber || '';
    const area = vendor?.area || vendor?.locality || vendor?.address || '';
    const item = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, name, phone, area, at: new Date() };
    feedRef.current = [item, ...feedRef.current].slice(0, FEED_LIMIT);
    setFeed(feedRef.current);
  }, []);

  const sweep = useSweepStream({ onVendorReceived });

  const refreshSessions = useCallback(async () => {
    try {
      const res = await getSessions();
      setSessions(Array.isArray(res) ? res : []);
    } catch (_) { /* server offline */ }
  }, []);

  useEffect(() => {
    refreshSessions();
    getGeoStats().then(setGeo).catch(() => {});
  }, [refreshSessions]);

  useEffect(() => {
    if (sweep.scanning) refreshSessions();
  }, [sweep.scanning, refreshSessions]);

  const totalLeads = useMemo(() => {
    const live = Number(sweep.sweepProgress?.vendorsFound ?? 0);
    const saved = sessions.reduce((sum, s) => sum + Number(s.leadsHarvested || 0), 0);
    return Math.max(live, saved);
  }, [sweep.sweepProgress, sessions]);

  const mobileLeads = useMemo(
    () => sessions.reduce((sum, s) => sum + Number(s.mobileCount || 0), 0),
    [sessions]
  );

  const zonesDone = Number(sweep.sweepProgress?.overallCompletedMandals ?? 0);
  const zonesTotal = Number(sweep.sweepProgress?.totalMandalsAcrossAll ?? 0);
  const pct = zonesTotal > 0 ? Math.min(100, Math.round((zonesDone / zonesTotal) * 100)) : 0;

  const launch = async () => {
    setLaunchError('');
    const q = query.trim();
    const c = city.trim();
    if (!q || !c) {
      setLaunchError('Enter both a trade and a city to launch a sweep.');
      return;
    }
    try {
      await sweep.startSweep({ query: q, city: c, country, zoneMode: 'all', fastSweep: true, sessionName: `${q} in ${c}` });
    } catch (err) {
      setLaunchError(String(err?.response?.data?.error || err?.message || 'Launch failed — is the server running?'));
    }
  };

  const onlineCount = [fleet.server, fleet.engine, fleet.sidecar].filter((n) => n?.status === 'online').length;

  return (
    <div className="cp-root">
      <div className="cp-shell">
        <header className="cp-topbar">
          <div className="cp-topbar__brand">
            <HeroBrandLockup compact />
            <div>
              <div className="cp-topbar__title">Cockpit</div>
              <div className="cp-topbar__sub">Live fleet control · 5 sovereign markets</div>
            </div>
          </div>
          <div className="cp-topbar__actions">
            <button type="button" className="cp-btn" onClick={refresh}><RefreshCw size={13} /> Re-check</button>
            <button type="button" className="cp-btn" onClick={() => navigate('/command')}><ArrowLeft size={13} /> Command Center</button>
          </div>
        </header>

        <section className="cp-hud" aria-label="Key metrics">
          <div className="cp-stat">
            <div className="cp-stat__label">Fleet online</div>
            <div className={`cp-stat__value ${onlineCount === 3 ? 'cp-stat__value--emerald' : 'cp-stat__value--amber'}`}>{onlineCount}/3</div>
            <div className="cp-stat__hint">Server · Local engine · TLS sidecar</div>
          </div>
          <div className="cp-stat">
            <div className="cp-stat__label">Leads harvested</div>
            <div className="cp-stat__value">{formatNumber(totalLeads)}</div>
            <div className="cp-stat__hint">{formatNumber(mobileLeads)} with mobile numbers</div>
          </div>
          <div className="cp-stat">
            <div className="cp-stat__label">Sweep zones</div>
            <div className="cp-stat__value">{zonesTotal > 0 ? `${formatNumber(zonesDone)}/${formatNumber(zonesTotal)}` : formatNumber(zonesDone)}</div>
            <div className="cp-stat__hint">{sweep.scanning ? 'Sweep running' : 'No active sweep'}</div>
          </div>
          <div className="cp-stat">
            <div className="cp-stat__label">Coverage</div>
            <div className="cp-stat__value cp-stat__value--emerald">{geo?.countries ? formatNumber(geo.countries) : '5'}</div>
            <div className="cp-stat__hint">{geo?.cities ? `${formatNumber(geo.cities)} cities indexed` : 'IN · US · GB · AU · AE'}</div>
          </div>
        </section>

        <div className="cp-grid">
          <section className="cp-card cp-card--two-thirds">
            <div className="cp-card__head">
              <span className="cp-card__title"><Radio size={15} /> Quick launch</span>
              <span className={`cp-pill ${sweep.scanning ? 'is-live' : ''}`}>{sweep.scanning ? 'sweeping' : 'idle'}</span>
            </div>
            <p className="cp-card__desc">
              Enter a trade and a city, then launch. The sweep runs zone-by-zone and keeps going even if you leave this page.
            </p>
            <div className="cp-launch">
              <div className="cp-launch__row">
                <label className="cp-field">
                  <span className="cp-field__label">Trade / category</span>
                  <input className="cp-input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="e.g. Paint contractors" />
                </label>
                <label className="cp-field">
                  <span className="cp-field__label">City</span>
                  <input className="cp-input" value={city} onChange={(e) => setCity(e.target.value)} placeholder="e.g. Ahmedabad" />
                </label>
              </div>
              <div className="cp-launch__row">
                <label className="cp-field">
                  <span className="cp-field__label">Country</span>
                  <select className="cp-input" value={country} onChange={(e) => setCountry(e.target.value)}>
                    {COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.label} ({c.code})</option>)}
                  </select>
                </label>
                <div className="cp-launch__actions" style={{ alignSelf: 'end' }}>
                  {!sweep.scanning ? (
                    <button type="button" className="cp-btn cp-btn--primary" onClick={launch}><Play size={14} /> Launch sweep</button>
                  ) : (
                    <button type="button" className="cp-btn cp-btn--danger" onClick={() => sweep.stopSweep()} disabled={sweep.stopping}><Square size={13} /> {sweep.stopping ? 'Stopping…' : 'Stop sweep'}</button>
                  )}
                </div>
              </div>
              {launchError && <div className="cp-launch__note" style={{ color: '#b91c1c' }}>{launchError}</div>}
              {zonesTotal > 0 && (
                <div>
                  <div className="cp-progress"><div className="cp-progress__fill" style={{ width: `${pct}%` }} /></div>
                  <div className="cp-progress-meta">
                    <span>{sweep.activePoint?.name || sweep.sweepProgress?.currentZone || 'Preparing zones…'}</span>
                    <span>{pct}%{sweep.sweepProgress?.speed ? ` · ${sweep.sweepProgress.speed}` : ''}</span>
                  </div>
                </div>
              )}
            </div>
          </section>

          <section className="cp-card cp-card--third">
            <div className="cp-card__head">
              <span className="cp-card__title"><Gauge size={15} /> Live telemetry</span>
              <span className={`cp-pill ${sweep.sseStatus === 'open' ? 'is-online' : 'is-degraded'}`}>
                {sweep.sseStatus === 'open' ? <Wifi size={10} /> : <WifiOff size={10} />} SSE
              </span>
            </div>
            <div className="cp-feed" role="log" aria-label="Incoming leads">
              {feed.length === 0 ? (
                <div className="cp-empty">No leads yet. Launch a sweep to watch contacts stream in live.</div>
              ) : feed.map((item) => (
                <div className="cp-feed__item" key={item.id}>
                  <div style={{ minWidth: 0 }}>
                    <div className="cp-feed__name">{item.name}</div>
                    <div className="cp-feed__meta">{[item.phone, item.area].filter(Boolean).join(' · ') || 'Enriching…'}</div>
                  </div>
                  <span className="cp-feed__badge">{item.at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
                </div>
              ))}
            </div>
          </section>

          <section className="cp-card">
            <div className="cp-card__head">
              <span className="cp-card__title"><Server size={15} /> Fleet connectivity</span>
              <span className={`cp-pill ${onlineCount === 3 ? 'is-online' : onlineCount > 0 ? 'is-degraded' : 'is-offline'}`}>{onlineCount}/3 online</span>
            </div>
            <p className="cp-card__desc">
              Every service this cockpit depends on, checked every 5 seconds. Nothing is hidden — if a node is down you see it here first.
            </p>
            <div className="cp-fleet">
              <NodeCard name="Cloud server" url=":5002 /api/health" state={fleet.server} icon={Server} />
              <NodeCard name="Local engine" url="127.0.0.1:5055" state={fleet.engine} icon={Cpu} />
              <NodeCard name="TLS sidecar" url="127.0.0.1:5003" state={fleet.sidecar} icon={ShieldCheck} />
            </div>
          </section>

          <section className="cp-card cp-card--half">
            <div className="cp-card__head">
              <span className="cp-card__title"><Database size={15} /> Your sessions</span>
              <button type="button" className="cp-btn" onClick={refreshSessions} style={{ minHeight: 30, padding: '0 10px', fontSize: 11 }}><RefreshCw size={11} /> Refresh</button>
            </div>
            <div className="cp-sessions">
              {sessions.length === 0 ? (
                <div className="cp-empty">No sessions yet. Your first sweep will appear here.</div>
              ) : sessions.slice(0, 12).map((s) => (
                <div className="cp-session" key={s.id}>
                  <div style={{ minWidth: 0 }}>
                    <div className="cp-session__name">{s.name || s.query || 'Untitled session'}</div>
                    <div className="cp-session__meta">
                      {[s.city, s.country].filter(Boolean).join(' · ')} · {formatNumber(s.leadsHarvested || 0)} leads · {formatNumber(s.mobileCount || 0)} mobile
                    </div>
                  </div>
                  <span className={`cp-pill ${['running', 'enriching'].includes(String(s.status || '').toLowerCase()) ? 'is-online' : ''}`}>{s.status || 'saved'}</span>
                </div>
              ))}
            </div>
          </section>

          <section className="cp-card cp-card--half">
            <div className="cp-card__head">
              <span className="cp-card__title"><Zap size={15} /> How this works</span>
            </div>
            <div className="cp-explain" style={{ gridTemplateColumns: '1fr' }}>
              <div className="cp-explain__item">
                <div className="cp-explain__title"><Globe2 size={13} /> 5 sovereign markets</div>
                <div className="cp-explain__body">India, United States, United Kingdom, Australia and UAE — every city, area and zone is indexed, so no market is left half-covered.</div>
              </div>
              <div className="cp-explain__item">
                <div className="cp-explain__title"><Cpu size={13} /> Local RAM engine</div>
                <div className="cp-explain__body">Heavy scraping runs on your own machine inside a strict RAM budget. The cloud only receives final clean leads — your hardware does the work.</div>
              </div>
              <div className="cp-explain__item">
                <div className="cp-explain__title"><Users size={13} /> Money-ready contacts</div>
                <div className="cp-explain__body">Proxy numbers are quarantined automatically. Every exported lead carries a verified mobile where one exists, ready to call or sync to your CRM.</div>
              </div>
            </div>
          </section>

          <section className="cp-card">
            <div className="cp-card__head">
              <span className="cp-card__title"><Activity size={15} /> Engine status</span>
            </div>
            <div className="cp-explain">
              <div className="cp-explain__item">
                <div className="cp-explain__title"><Wifi size={13} /> Live stream</div>
                <div className="cp-explain__body">SSE feed {sweep.sseStatus === 'open' ? 'connected' : sweep.sseStatus} — leads, zone progress and telemetry arrive in real time with automatic reconnection.</div>
              </div>
              <div className="cp-explain__item">
                <div className="cp-explain__title"><Radio size={13} /> Current run</div>
                <div className="cp-explain__body">
                  {sweep.scanning
                    ? `Sweeping ${(sweep.currentRun?.query || 'your search')} — ${sweep.activePoint?.name || 'zone resolving'} (${zonesDone}/${zonesTotal || '?'} zones).`
                    : 'Idle. Launch a sweep above or open the Command Center for full search controls.'}
                </div>
              </div>
              <div className="cp-explain__item">
                <div className="cp-explain__title"><ShieldCheck size={13} /> Safety</div>
                <div className="cp-explain__body">Interrupted sweeps resume from the exact zone they stopped at. Jitter, backoff and page caps keep every source healthy.</div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
