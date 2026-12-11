/**
 * hud/MissionBar.jsx
 * Top mission bar: brand, deploy controls (DEPLOY SWEEP / ABORT),
 * XP-style Sector Conquest bar, RAM telemetry gauge, SFX + Clean Mode
 * toggles. All state flows in from Hud.jsx — this component owns nothing.
 */

import React from 'react';
import { Play, Square, Volume2, VolumeX, Eye, EyeOff, Radar } from 'lucide-react';
import HeroBrandLockup from '@shared/ui/HeroBrandLockup';
import { sfxTick } from './hudAudio';

const COUNTRIES = [
  { code: 'IN', label: 'India' },
  { code: 'US', label: 'United States' },
  { code: 'GB', label: 'United Kingdom' },
  { code: 'AU', label: 'Australia' },
  { code: 'AE', label: 'UAE' }
];

function RamGauge({ ramMb, budgetMb }) {
  if (!ramMb) {
    return (
      <div className="hud-ram">
        <div className="hud-field__label">RAM Telemetry</div>
        <div className="hud-ram__value" style={{ color: 'var(--hud-muted)' }}>OFFLINE</div>
      </div>
    );
  }
  const pct = budgetMb ? Math.min(100, (ramMb / budgetMb) * 100) : 0;
  const cls = ramMb > 340 ? 'is-red' : ramMb >= 280 ? 'is-amber' : 'is-green';
  const color = ramMb > 340 ? 'var(--hud-crimson)' : ramMb >= 280 ? 'var(--hud-amber)' : 'var(--hud-emerald)';
  return (
    <div className="hud-ram" title={budgetMb ? `Budget ${budgetMb} MB` : 'Local engine RAM'}>
      <div className="hud-field__label">RAM Telemetry</div>
      <div className={`hud-ram__value ${cls}`}>{Math.round(ramMb)} MB{budgetMb ? ` / ${budgetMb}` : ''}</div>
      <div className="hud-ram__track">
        <div className="hud-ram__fill" style={{ width: `${budgetMb ? pct : Math.min(100, (ramMb / 350) * 100)}%`, background: color }} />
      </div>
    </div>
  );
}

export default function MissionBar({
  query, setQuery, city, setCity, country, setCountry,
  scanning, stopping, onDeploy, onAbort,
  done, total, activeName,
  ramMb, ramBudgetMb,
  sfxOn, onToggleSfx, cleanMode, onToggleClean,
  error
}) {
  const pct = total > 0 ? Math.min(100, (done / total) * 100) : 0;
  const ticking = scanning;

  return (
    <header className="hud-panel hud-missionbar">
      <div className="hud-missionbar__brand">
        <HeroBrandLockup compact />
        <div>
          <div className="hud-missionbar__title">Tactical Command</div>
          <div className="hud-missionbar__sub">White Ops Edition · 5 Sovereign Markets</div>
        </div>
      </div>

      <div className="hud-missionbar__controls">
        <label className="hud-field">
          <span className="hud-field__label">Target / Trade</span>
          <input
            className="hud-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && !scanning && onDeploy()}
            placeholder="Paint contractors"
          />
        </label>
        <label className="hud-field">
          <span className="hud-field__label">City</span>
          <input
            className="hud-input"
            value={city}
            onChange={(e) => setCity(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && !scanning && onDeploy()}
            placeholder="Ahmedabad"
          />
        </label>
        <label className="hud-field">
          <span className="hud-field__label">Theater</span>
          <select className="hud-input" value={country} onChange={(e) => setCountry(e.target.value)}>
            {COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
          </select>
        </label>
        {!scanning ? (
          <button type="button" className="hud-btn hud-btn--deploy" onClick={() => { sfxTick(); onDeploy(); }}>
            <Play size={13} /> Deploy Sweep
          </button>
        ) : (
          <button type="button" className="hud-btn hud-btn--abort" onClick={() => { sfxTick(); onAbort(); }} disabled={stopping}>
            <Square size={12} /> {stopping ? 'Aborting…' : 'Abort / Pause'}
          </button>
        )}
      </div>

      <div className="hud-conquest">
        <div className="hud-conquest__row">
          <span><Radar size={11} style={{ verticalAlign: -1 }} /> SECTOR CONQUEST</span>
          <strong className="hud-mono">
            {total > 0 ? `${done} / ${total} CAPTURED — ${pct.toFixed(1)}%` : activeName ? `SCANNING ${activeName}` : 'AWAITING DEPLOYMENT'}
          </strong>
        </div>
        <div className="hud-conquest__track">
          <div className={`hud-conquest__fill ${ticking ? 'is-active' : ''}`} style={{ width: `${total > 0 ? pct : ticking ? 4 : 0}%` }} />
        </div>
        {error && (
          <div className="hud-mono" style={{ fontSize: 10.5, color: 'var(--hud-crimson)', marginTop: 5 }}>
            ⚠ {error}
          </div>
        )}
      </div>

      <RamGauge ramMb={ramMb} budgetMb={ramBudgetMb} />

      <div className="hud-missionbar__toggles">
        <button
          type="button"
          className={`hud-toggle ${sfxOn ? 'is-on' : ''}`}
          onClick={onToggleSfx}
          aria-pressed={sfxOn}
          title="Tactical sound effects (Web Audio, zero assets)"
        >
          {sfxOn ? <Volume2 size={12} /> : <VolumeX size={12} />} SFX {sfxOn ? 'ON' : 'OFF'}
        </button>
        <button
          type="button"
          className={`hud-toggle ${cleanMode ? 'is-on' : ''}`}
          onClick={onToggleClean}
          aria-pressed={cleanMode}
          title="Clean Mode — calmer glow for client demos"
        >
          {cleanMode ? <EyeOff size={12} /> : <Eye size={12} />} {cleanMode ? 'CLEAN' : 'TACTICAL'}
        </button>
      </div>
    </header>
  );
}