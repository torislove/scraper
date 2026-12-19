import React, { useEffect, useState } from 'react';
import { Activity, RefreshCw } from 'lucide-react';
import { adminFetch } from '../apiConfig';

const STATUS_STYLE = {
  healthy: { bg: 'rgba(16,185,129,0.12)', color: '#047857', label: 'Healthy' },
  degraded: { bg: 'rgba(245,158,11,0.14)', color: '#b45309', label: 'Low Yield' },
  circuit_open: { bg: 'rgba(239,68,68,0.12)', color: '#b91c1c', label: 'Paused' },
  idle: { bg: 'rgba(100,116,139,0.12)', color: '#475569', label: 'Idle' }
};

export default function EngineHealthCard() {
  const [engines, setEngines] = useState([]);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const res = await adminFetch('/api/admin/engines/health');
      if (res.ok) {
        const json = await res.json();
        setEngines(Array.isArray(json.engines) ? json.engines : []);
      }
    } catch (_) {
      /* keep last snapshot */
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    const id = window.setInterval(load, 30000);
    return () => window.clearInterval(id);
  }, []);

  return (
    <article className="ac-card ac-deck-panel" style={{ gridColumn: '1 / -1' }}>
      <div className="ac-deck-head">
        <div>
          <span className="ac-deck-kicker"><Activity size={12} /> Engine diagnostics</span>
          <h2>Live Engine Health & Circuit Breakers</h2>
        </div>
        <button type="button" className="ac-icon-text-btn" onClick={load} disabled={loading}>
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> Refresh
        </button>
      </div>
      {engines.length === 0 ? (
        <div style={{ fontSize: 12, color: '#64748b', padding: '8px 0' }}>
          No engine telemetry recorded yet since last restart. Run a Client or Master sweep to populate live per-country engine metrics.
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 8 }}>
          {engines.map((row) => {
            const st = STATUS_STYLE[row.status] || STATUS_STYLE.idle;
            return (
              <div
                key={`${row.engine}::${row.country}`}
                style={{ padding: '10px 12px', borderRadius: 10, border: '1px solid rgba(15,23,42,0.08)', background: '#fff', fontSize: 12 }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                  <strong style={{ color: '#0f172a' }}>{row.engine}</strong>
                  <span style={{ fontSize: 10, fontWeight: 700, padding: '2px 7px', borderRadius: 999, background: st.bg, color: st.color }}>
                    {row.country} · {st.label}
                  </span>
                </div>
                <div style={{ marginTop: 6, color: '#475569', fontSize: 11, display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                  <span>Leads: <b>{row.totalLeads}</b></span>
                  <span>Mobile: <b>{row.phoneRatePct || 0}%</b></span>
                  <span>Avg: <b>{row.avgLatencyMs}ms</b></span>
                  {row.errors > 0 && <span style={{ color: '#b91c1c' }}>Err: <b>{row.errors}</b></span>}
                  {row.circuitRetryInSec > 0 && <span>Retry: <b>{row.circuitRetryInSec}s</b></span>}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </article>
  );
}
