import React, { useEffect, useState, useRef, useMemo } from 'react';
import { Cpu, Cloud, ShieldCheck, BellRing, Download, X } from 'lucide-react';
import { resolveUserHardwareProfile } from '../utils/hardwareProfile';
import { createTurboWsController } from '../utils/turboWsClient';
import { canPromptPwaInstall, promptPwaInstall, isStandaloneInstalled } from '../utils/pwaRuntime';
import { getPermissionSnapshot, requestDesktopNotifications, requestPersistentVaultStorage } from '../utils/pwaPermissions';

/**
 * shared/cockpit/DesktopTurboPill.jsx
 * Pure Extension-Free Web-Worker + Direct User-RAM Telemetry Pill.
 * Shows live worker threads, >=25% device RAM budget, Web Lock status, and 20s WSS keepalive.
 */
export default function DesktopTurboPill({ sessionId = '', compact = false }) {
  const hw = useMemo(() => resolveUserHardwareProfile(), []);
  const [wsState, setWsState] = useState({ wsConnected: false });
  const [open, setOpen] = useState(false);
  const [installReady, setInstallReady] = useState(() => canPromptPwaInstall());
  const [perms, setPerms] = useState({ notifications: 'default', persistentStorage: false, wakeLockActive: false });
  const wsCtrlRef = useRef(null);

  useEffect(() => {
    window.__scraperInstallButtonMounted = true;
    const syncPerms = () => { void getPermissionSnapshot().then(setPerms).catch(() => {}); };
    const syncInstall = () => setInstallReady(canPromptPwaInstall());
    syncPerms();
    window.addEventListener('scraper:permissions-updated', syncPerms);
    window.addEventListener('scraper:pwa-install-ready', syncInstall);
    window.addEventListener('scraper:pwa-install-consumed', syncInstall);
    wsCtrlRef.current = createTurboWsController({
      onStatus: (patch) => setWsState((prev) => ({ ...prev, ...patch }))
    });
    return () => {
      window.removeEventListener('scraper:permissions-updated', syncPerms);
      window.removeEventListener('scraper:pwa-install-ready', syncInstall);
      window.removeEventListener('scraper:pwa-install-consumed', syncInstall);
      wsCtrlRef.current?.close();
    };
  }, []);

  useEffect(() => {
    wsCtrlRef.current?.setActiveSession(sessionId || '');
  }, [sessionId]);

  const workerCount = Number(hw?.lanes || hw?.workerPoolSize || 6);
  const ramMb = Number(hw?.userRamBudgetMb || 512);
  const ramLabel = ramMb >= 1024 ? `${(ramMb / 1024).toFixed(1)} GB` : `${ramMb} MB`;
  const lockActive = Boolean(sessionId);

  return (
    <div style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={`Direct User-RAM Web Workers (${workerCount} parallel threads, ${ramLabel} RAM budget — 25% device RAM)`}
        style={{
          height: compact ? 26 : 28,
          padding: compact ? '0 7px' : '0 9px',
          borderRadius: 999,
          border: lockActive ? '1px solid rgba(16, 185, 129, 0.45)' : '1px solid rgba(255, 255, 255, 0.14)',
          background: lockActive ? 'rgba(16, 185, 129, 0.14)' : 'rgba(15, 23, 42, 0.85)',
          color: lockActive ? '#34d399' : '#e2e8f0',
          fontSize: 10.5,
          fontWeight: 700,
          letterSpacing: '0.03em',
          display: 'inline-flex',
          alignItems: 'center',
          gap: 5,
          cursor: 'pointer',
          whiteSpace: 'nowrap'
        }}
      >
        {hw?.isMobile ? <Cloud size={11} /> : <Cpu size={11} />}
        <span>{compact ? `${workerCount}W` : `RAM · ${workerCount}W`}</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Direct User-RAM Web Worker Telemetry"
          style={{
            position: 'absolute',
            top: 'calc(100% + 8px)',
            right: 0,
            width: 296,
            padding: 14,
            borderRadius: 14,
            background: '#0a0f1c',
            border: '1px solid rgba(255, 255, 255, 0.14)',
            boxShadow: '0 20px 50px rgba(0, 0, 0, 0.72)',
            color: '#f8fafc',
            zIndex: 120,
            whiteSpace: 'normal'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, color: lockActive ? '#34d399' : '#f59e0b' }}>
              <Cpu size={13} />
              {hw?.isMobile ? 'Mobile Safe RAM Pool' : 'Direct User-RAM Workers'}
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close telemetry"
              style={{ background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: 2 }}
            >
              <X size={13} />
            </button>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 10, fontSize: 11 }}>
            <div style={{ background: 'rgba(255,255,255,0.04)', borderRadius: 8, padding: '7px 9px' }}>
              <div style={{ color: '#94a3b8', fontSize: 10 }}>Web Workers</div>
              <div style={{ fontWeight: 700, color: '#f8fafc' }}>{workerCount} parallel</div>
            </div>
            <div style={{ background: 'rgba(255,255,255,0.04)', borderRadius: 8, padding: '7px 9px' }}>
              <div style={{ color: '#94a3b8', fontSize: 10 }}>Device RAM (25%)</div>
              <div style={{ fontWeight: 700, color: '#f8fafc' }}>{ramLabel}</div>
            </div>
            <div style={{ background: 'rgba(255,255,255,0.04)', borderRadius: 8, padding: '7px 9px' }}>
              <div style={{ color: '#94a3b8', fontSize: 10 }}>Tab Shield</div>
              <div style={{ fontWeight: 700, color: lockActive || wsState.wsConnected ? '#34d399' : '#fbbf24' }}>
                {lockActive ? 'Web Lock Active' : (wsState.wsConnected ? '20s WSS Ready' : 'Standby')}
              </div>
            </div>
            <div style={{ background: 'rgba(255,255,255,0.04)', borderRadius: 8, padding: '7px 9px' }}>
              <div style={{ color: '#94a3b8', fontSize: 10 }}>IDB Batch</div>
              <div style={{ fontWeight: 700, color: '#f8fafc' }}>{hw?.idbBatchSize || 500} rows</div>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, background: 'rgba(255,255,255,0.04)', borderRadius: 8, padding: '7px 9px', fontSize: 11 }}>
              <span style={{ color: '#cbd5e1', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <BellRing size={12} color={perms.notifications === 'granted' ? '#34d399' : '#fbbf24'} />
                Desktop Alerts
              </span>
              {perms.notifications === 'granted' ? (
                <span style={{ color: '#34d399', fontWeight: 700 }}>Active</span>
              ) : (
                <button
                  type="button"
                  onClick={() => { void requestDesktopNotifications(); }}
                  style={{ padding: '2px 8px', borderRadius: 6, border: '1px solid rgba(251,191,36,0.4)', background: 'rgba(245,158,11,0.16)', color: '#fbbf24', fontSize: 10.5, fontWeight: 700, cursor: 'pointer' }}
                >
                  {perms.notifications === 'denied' ? 'Blocked' : 'Allow'}
                </button>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, background: 'rgba(255,255,255,0.04)', borderRadius: 8, padding: '7px 9px', fontSize: 11 }}>
              <span style={{ color: '#cbd5e1' }}>Persistent Offline Vault</span>
              {perms.persistentStorage ? (
                <span style={{ color: '#34d399', fontWeight: 700 }}>Locked</span>
              ) : (
                <button
                  type="button"
                  onClick={() => { void requestPersistentVaultStorage(); }}
                  style={{ padding: '2px 8px', borderRadius: 6, border: '1px solid rgba(16,185,129,0.4)', background: 'rgba(16,185,129,0.15)', color: '#34d399', fontSize: 10.5, fontWeight: 700, cursor: 'pointer' }}
                >
                  Enable
                </button>
              )}
            </div>
            {installReady && !isStandaloneInstalled() && (
              <button
                type="button"
                onClick={() => { void promptPwaInstall(); }}
                style={{ width: '100%', padding: '7px 10px', borderRadius: 8, border: '1px solid rgba(251,191,36,0.45)', background: 'linear-gradient(135deg, rgba(245,158,11,0.25), rgba(217,119,6,0.2))', color: '#fde68a', fontSize: 11.5, fontWeight: 750, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
              >
                <Download size={12} /> Install Desktop WebApp
              </button>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#34d399', background: 'rgba(16,185,129,0.1)', borderRadius: 8, padding: '7px 9px' }}>
            <ShieldCheck size={13} />
            <span>Zero extensions required — dedup, filtering, sorting &amp; CSV run locally in your RAM.</span>
          </div>
        </div>
      )}
    </div>
  );
}
