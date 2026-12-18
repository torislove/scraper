import React, { useEffect, useState, useRef } from 'react';
import { Zap, Cpu, Cloud, CheckCircle2, X } from 'lucide-react';
import { subscribeTurboRuntime } from '../utils/extensionBridge';
import { createTurboWsController } from '../utils/turboWsClient';

/**
 * shared/cockpit/DesktopTurboPill.jsx
 * Pure Obsidian Black Command Center header pill showing live execution mode:
 *  - TURBO · N Workers (Companion MV3 Extension connected + >=25% device RAM)
 *  - CLOUD · N Workers (Desktop Web-Only / Mobile Safe Mode)
 */
export default function DesktopTurboPill({ sessionId = '' }) {
  const [runtime, setRuntime] = useState(null);
  const [wsState, setWsState] = useState({ wsConnected: false, turboActive: false, extensionWorkers: 0 });
  const [open, setOpen] = useState(false);
  const wsCtrlRef = useRef(null);

  useEffect(() => {
    const unsub = subscribeTurboRuntime((snap) => setRuntime(snap));
    wsCtrlRef.current = createTurboWsController({
      onStatus: (patch) => setWsState((prev) => ({ ...prev, ...patch }))
    });
    return () => {
      unsub();
      wsCtrlRef.current?.close();
    };
  }, []);

  useEffect(() => {
    wsCtrlRef.current?.setActiveSession(sessionId || '');
  }, [sessionId]);

  const hw = runtime?.hardware;
  const isTurbo = Boolean(runtime?.turboActive || wsState.turboActive);
  const workerCount = isTurbo
    ? Math.max(Number(runtime?.extension?.concurrency || 12), Number(hw?.workerPoolSize || 4))
    : Number(hw?.workerPoolSize || 2);
  const ramMb = Number(hw?.userRamBudgetMb || 512);
  const ramLabel = ramMb >= 1024 ? `${(ramMb / 1024).toFixed(1)} GB` : `${ramMb} MB`;

  return (
    <div style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={isTurbo
          ? `Desktop Turbo Mode active (${workerCount} parallel workers, ${ramLabel} RAM budget)`
          : `Cloud + ${workerCount} Local Web Workers (${ramLabel} RAM budget — 25% device RAM)`}
        style={{
          height: 28,
          padding: '0 9px',
          borderRadius: 999,
          border: isTurbo ? '1px solid rgba(16, 185, 129, 0.45)' : '1px solid rgba(255, 255, 255, 0.14)',
          background: isTurbo ? 'rgba(16, 185, 129, 0.14)' : 'rgba(15, 23, 42, 0.85)',
          color: isTurbo ? '#34d399' : '#e2e8f0',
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
        {isTurbo ? <Zap size={11} /> : (hw?.isMobile ? <Cloud size={11} /> : <Cpu size={11} />)}
        <span>{isTurbo ? `TURBO · ${workerCount}W` : `CLOUD · ${workerCount}W`}</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Compute & Desktop Turbo Telemetry"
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
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, color: isTurbo ? '#34d399' : '#f59e0b' }}>
              {isTurbo ? <Zap size={13} /> : <Cpu size={13} />}
              {isTurbo ? 'Desktop Turbo Active' : (hw?.isMobile ? 'Mobile Safe Mode' : 'Desktop Web Workers')}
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
              <div style={{ color: '#94a3b8', fontSize: 10 }}>Worker Pool</div>
              <div style={{ fontWeight: 700, color: '#f8fafc' }}>{workerCount} threads</div>
            </div>
            <div style={{ background: 'rgba(255,255,255,0.04)', borderRadius: 8, padding: '7px 9px' }}>
              <div style={{ color: '#94a3b8', fontSize: 10 }}>Local RAM (25%)</div>
              <div style={{ fontWeight: 700, color: '#f8fafc' }}>{ramLabel}</div>
            </div>
            <div style={{ background: 'rgba(255,255,255,0.04)', borderRadius: 8, padding: '7px 9px' }}>
              <div style={{ color: '#94a3b8', fontSize: 10 }}>WSS Keepalive</div>
              <div style={{ fontWeight: 700, color: wsState.wsConnected ? '#34d399' : '#fbbf24' }}>
                {wsState.wsConnected ? '20s Heartbeat' : 'Standby'}
              </div>
            </div>
            <div style={{ background: 'rgba(255,255,255,0.04)', borderRadius: 8, padding: '7px 9px' }}>
              <div style={{ color: '#94a3b8', fontSize: 10 }}>IDB Batch</div>
              <div style={{ fontWeight: 700, color: '#f8fafc' }}>{hw?.idbBatchSize || 500} rows</div>
            </div>
          </div>

          {isTurbo ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#34d399', background: 'rgba(16,185,129,0.1)', borderRadius: 8, padding: '7px 9px' }}>
              <CheckCircle2 size={13} />
              <span>Companion Extension linked ({runtime?.extension?.enrichedCount || 0} contacts enriched locally).</span>
            </div>
          ) : (
            <div style={{ fontSize: 11, lineHeight: 1.45, color: '#cbd5e1', background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.22)', borderRadius: 8, padding: '8px 10px' }}>
              <strong style={{ color: '#fbbf24' }}>Unlock Desktop Turbo:</strong> Load the MV3 Companion Extension in Chrome/Firefox to enrich websites directly on your desktop IP with 12+ parallel workers and zero VPS load.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
