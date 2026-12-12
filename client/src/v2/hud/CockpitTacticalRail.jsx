/**
 * hud/CockpitTacticalRail.jsx
 * Right-rail tactical deck for the classic cockpit (`.lp-cockpit-right`).
 * Reuses the SectorRadar canvas + fleet telemetry so the operator watches
 * the sweep live without leaving /command, and acts as the gateway into
 * the full Tactical Command HUD (/hud). All data flows in from
 * CommandCenter — this component owns no sweep state.
 */

import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Radar as RadarIcon, Gamepad2, Activity } from 'lucide-react';
import SectorRadar from './SectorRadar';
import { useFleetHealth } from '../cockpit/useFleetHealth';

const INK = '#0b1220';
const MUTED = '#64748b';
const LINE = '#e2e8f0';
const LED = { online: '#059669', degraded: '#d97706', offline: '#94a3b8' };

function PanelHead({ icon: Icon, title, right = null }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, fontWeight: 800, letterSpacing: '0.06em', color: INK }}>
        <Icon size={13} color="#0891b2" /> {title}
      </span>
      {right}
    </div>
  );
}

function StatCell({ label, value }) {
  return (
    <div style={{ background: '#f8fafc', border: `1px solid ${LINE}`, borderRadius: 10, padding: '7px 9px' }}>
      <div style={{ fontSize: 9.5, fontWeight: 700, letterSpacing: '0.05em', color: MUTED }}>{label}</div>
      <div style={{ fontSize: 15, fontWeight: 800, color: INK, fontFamily: 'monospace' }}>{value}</div>
    </div>
  );
}

function Led({ status }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 9.5, fontWeight: 700, color: MUTED }}>
      <span style={{ width: 7, height: 7, borderRadius: 999, background: LED[status] || LED.offline, boxShadow: status === 'online' ? '0 0 6px rgba(5,150,105,0.7)' : 'none' }} />
      {status.toUpperCase()}
    </span>
  );
}

export default function CockpitTacticalRail({ sweepProgress, activePoint, sseStatus, scanning, metrics }) {
  const navigate = useNavigate();
  const { fleet } = useFleetHealth(5000);

  const done = Number(sweepProgress?.overallCompletedMandals ?? activePoint?.completedZones ?? sweepProgress?.current ?? 0);
  const total = Number(sweepProgress?.totalMandalsAcrossAll ?? activePoint?.totalZones ?? sweepProgress?.total ?? 0);
  const activeName = activePoint?.name || sweepProgress?.currentZone || '';
  const recentZones = activePoint?.recentZones || sweepProgress?.recentZones || [];
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  const ramMb = Number(fleet.engine?.raw?.rssMb || 0);
  const ramBudgetMb = Number(fleet.engine?.raw?.heapTargetMb || 0);
  const ramPct = ramBudgetMb ? Math.min(100, Math.round((ramMb / ramBudgetMb) * 100)) : 0;
  const uplink = sseStatus === 'open' ? 'LIVE' : sseStatus === 'connecting' ? 'SYNC' : 'DOWN';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 11, height: '100%', overflowY: 'auto' }}>
      <PanelHead
        icon={RadarIcon}
        title="TACTICAL DECK"
        right={
          <span style={{ fontSize: 9.5, fontWeight: 800, letterSpacing: '0.06em', padding: '2px 8px', borderRadius: 999, border: `1px solid ${LINE}`, background: uplink === 'LIVE' ? '#ecfdf5' : '#f8fafc', color: uplink === 'LIVE' ? '#047857' : MUTED }}>
            {uplink}
          </span>
        }
      />

      <button
        type="button"
        onClick={() => navigate('/hud')}
        style={{
          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
          height: 42, borderRadius: 12, border: 'none', cursor: 'pointer',
          background: 'linear-gradient(135deg, #0e7490 0%, #059669 100%)',
          color: '#ffffff', fontSize: 12.5, fontWeight: 800, letterSpacing: '0.05em',
          boxShadow: '0 10px 24px -12px rgba(5,150,105,0.65)'
        }}
        title="Open the full Tactical Command HUD — mission bar, sector radar, loot feed & SFX"
      >
        <Gamepad2 size={16} /> ENTER TACTICAL HUD
      </button>

      <div style={{ background: '#ffffff', border: `1px solid ${LINE}`, borderRadius: 12, padding: 10 }}>
        <PanelHead
          icon={RadarIcon}
          title="SECTOR CONQUEST"
          right={<span style={{ fontSize: 10.5, fontWeight: 800, color: '#0891b2', fontFamily: 'monospace' }}>{pct}%</span>}
        />
        <div style={{ height: 6, borderRadius: 999, background: '#f1f5f9', overflow: 'hidden', marginBottom: 9 }}>
          <div style={{ height: '100%', width: `${pct}%`, background: 'linear-gradient(90deg, #0891b2, #059669)', transition: 'width 0.4s ease' }} />
        </div>
        <SectorRadar total={total} done={done} activeName={activeName} recentZones={recentZones} />
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8, fontSize: 10.5, color: MUTED }}>
          <span style={{ width: 7, height: 7, borderRadius: 999, background: scanning ? '#0891b2' : '#cbd5e1', boxShadow: scanning ? '0 0 6px rgba(8,145,178,0.8)' : 'none', flexShrink: 0 }} />
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {scanning ? (activeName || 'Scanning sectors…') : 'Standby — deploy a sweep to begin conquest'}
          </span>
        </div>
      </div>

      <div style={{ background: '#ffffff', border: `1px solid ${LINE}`, borderRadius: 12, padding: 10 }}>
        <PanelHead icon={Activity} title="CAPTURE TELEMETRY" />
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 7 }}>
          <StatCell label="LEADS" value={Number(metrics?.total || 0).toLocaleString()} />
          <StatCell label="MOBILES" value={Number(metrics?.mobiles || 0).toLocaleString()} />
          <StatCell label="WHATSAPP" value={Number(metrics?.whatsapps || 0).toLocaleString()} />
          <StatCell label="EMAILS" value={Number(metrics?.emails || 0).toLocaleString()} />
        </div>
      </div>

      <div style={{ background: '#ffffff', border: `1px solid ${LINE}`, borderRadius: 12, padding: 10 }}>
        <PanelHead
          icon={Activity}
          title="ENGINE RAM"
          right={<span style={{ fontSize: 10.5, fontWeight: 800, color: ramPct > 85 ? '#be123c' : '#047857', fontFamily: 'monospace' }}>{ramMb ? `${ramMb} MB` : 'OFFLINE'}</span>}
        />
        <div style={{ height: 6, borderRadius: 999, background: '#f1f5f9', overflow: 'hidden' }}>
          <div style={{ height: '100%', width: `${ramPct}%`, background: ramPct > 85 ? '#e11d48' : '#059669', transition: 'width 0.4s ease' }} />
        </div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginTop: 9 }}>
          <Led status={fleet.server.status} />
          <Led status={fleet.engine.status} />
          <Led status={fleet.sidecar.status} />
        </div>
      </div>

      <div style={{ fontSize: 10, lineHeight: 1.5, color: MUTED, padding: '0 2px 4px' }}>
        Full mission bar, ranked loot feed, comms log &amp; SFX live inside the Tactical HUD.
      </div>
    </div>
  );
}