/**
 * hud/EnginePods.jsx
 * Six engine squadron pods. Status LEDs bind to the local-engine /health
 * engines probe when available; lead badges count streamed vendors per
 * source. Throughput bar animates with each captured lead.
 */

import React, { useMemo } from 'react';
import { Cpu } from 'lucide-react';
import { leadSource } from './leadIntel';

const PODS = [
  { id: 'maps', label: 'Direct Maps RPC', match: ['maps', 'rpc', 'direct', 'google'] },
  { id: 'justdial', label: 'JustDial', match: ['justdial', 'jd'] },
  { id: 'instagram', label: 'Instagram', match: ['instagram', 'insta'] },
  { id: 'osm', label: 'OpenStreetMap', match: ['osm', 'openstreetmap'] },
  { id: 'web', label: 'Web Discovery', match: ['web', 'discovery', 'website'] },
  { id: 'sulekha', label: 'Sulekha', match: ['sulekha'] }
];

export default function EnginePods({ engineRaw, leads }) {
  const engineInfo = engineRaw?.engines || null;
  const engineKeys = engineInfo && typeof engineInfo === 'object' ? Object.keys(engineInfo) : [];

  const counts = useMemo(() => {
    const map = Object.fromEntries(PODS.map((p) => [p.id, 0]));
    for (const v of leads) {
      const src = leadSource(v);
      for (const pod of PODS) {
        if (pod.match.some((m) => src.includes(m))) { map[pod.id] += 1; break; }
      }
    }
    return map;
  }, [leads]);

  const maxCount = Math.max(1, ...Object.values(counts));

  return (
    <div className="hud-panel">
      <div className="hud-panel__head">
        <span className="hud-panel__title"><Cpu size={13} /> Engine Squadron</span>
        <span className="hud-mono" style={{ fontSize: 10, color: 'var(--hud-muted)' }}>
          {engineKeys.length ? `${engineKeys.length} ACTIVE` : 'STANDBY'}
        </span>
      </div>
      <div className="hud-pods">
        {PODS.map((pod) => {
          const probe = engineInfo ? engineInfo[pod.id] ?? engineInfo[pod.label] : null;
          const live = probe === true || probe === 'up' || probe === 'running' || (probe && typeof probe === 'object' && probe.status === 'up');
          const count = counts[pod.id];
          return (
            <div className={`hud-pod ${live ? 'is-live' : ''}`} key={pod.id} title={pod.label}>
              <div className="hud-pod__row">
                <span className={`hud-pod__led ${live ? 'is-live' : engineKeys.length ? 'is-ready' : ''}`} />
                <span className="hud-pod__name">{pod.label}</span>
                <span className="hud-pod__count">{count ? `+${count}` : '—'}</span>
              </div>
              <div className="hud-pod__bar">
                <div className="hud-pod__fill" style={{ width: `${Math.min(100, (count / maxCount) * 100)}%` }} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}