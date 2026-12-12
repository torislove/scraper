/**
 * components/SavedRunsPanel.jsx
 * "Saved Runs" archive list inside the classic cockpit: session name,
 * location, harvested lead count, and Load / Delete actions.
 */

import React from 'react';
import { FolderArchive, RefreshCw } from 'lucide-react';

export default function SavedRunsPanel({
  sessions = [],
  loadingSessions = false,
  country = '',
  onRefresh,
  onLoad,
  onDelete
}) {
  return (
    <div className="lp-glass-subtle" style={{ flex: 1, overflowY: 'auto', padding: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
        <h2 style={{ margin: 0, fontSize: 14, fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <FolderArchive size={16} color="#d97706" /> Saved Runs ({sessions.length})
        </h2>
        <button type="button" onClick={onRefresh} disabled={loadingSessions} style={{ padding: 6, borderRadius: 8, border: 'none', background: '#f8fafc', cursor: 'pointer' }}>
          <RefreshCw size={14} />
        </button>
      </div>
      {sessions.length === 0 ? (
        <div style={{ padding: 32, textAlign: 'center', fontSize: 12.5, color: 'var(--lp-ink-4)' }}>No saved runs yet.</div>
      ) : (
        sessions.map((s) => (
          <div key={s.id || s.sessionId} style={{ padding: '10px 0', borderBottom: '1px solid rgba(15,23,42,0.06)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div>
              <div style={{ fontSize: 13, fontWeight: 700 }}>{s.name || s.query || 'Saved Run'}</div>
              <div style={{ fontSize: 11.5, color: 'var(--lp-ink-4)' }}>{s.location || s.city || country} · {s.leadsHarvested || 0} leads</div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" onClick={() => onLoad(s)} style={{ padding: '4px 10px', borderRadius: 8, border: '1px solid rgba(217,119,6,0.34)', background: '#fffbeb', color: '#92400e', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>Load</button>
              <button type="button" onClick={() => onDelete(s)} style={{ padding: '4px 10px', borderRadius: 8, border: '1px solid rgba(225,29,72,0.24)', background: '#fff1f2', color: '#be123c', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>Delete</button>
            </div>
          </div>
        ))
      )}
    </div>
  );
}