/**
 * hud/CommsLog.jsx
 * Rolling transmission log: SSE link state, deploy/abort orders,
 * milestone drops, fleet probe failures. Newest at the bottom,
 * capped by the parent so memory stays flat during long sweeps.
 */

import React from 'react';
import { Radio } from 'lucide-react';

export default function CommsLog({ lines }) {
  return (
    <div className="hud-panel">
      <div className="hud-panel__head">
        <span className="hud-panel__title"><Radio size={13} /> Comms Log</span>
        <span className="hud-mono" style={{ fontSize: 10, color: 'var(--hud-muted)' }}>
          {lines.length} EVENTS
        </span>
      </div>
      <div className="hud-comms" role="log" aria-label="Mission communications log">
        {lines.length === 0 ? (
          <div className="hud-empty" style={{ padding: '14px 10px' }}>
            AWAITING TRANSMISSIONS — deploy a sweep to open the channel.
          </div>
        ) : (
          lines.map((l) => (
            <div
              key={l.id}
              className={`hud-comms__line ${l.tone ? `is-${l.tone}` : ''}`}
            >
              <b>[{l.t}]</b> {l.text}
            </div>
          ))
        )}
      </div>
    </div>
  );
}