import React, { useState } from 'react';
import { MapPin, Navigation, Layers, Copy, Check } from 'lucide-react';

const CARD_STYLE = {
  padding: 14, borderRadius: 16, background: '#ffffff',
  border: '1px solid rgba(15,23,42,0.09)',
  boxShadow: 'inset 0 1px 0 #ffffff, 0 4px 12px -4px rgba(15,23,42,0.06)'
};

const LABEL_STYLE = {
  fontSize: 10.5, fontWeight: 800, color: '#64748b', textTransform: 'uppercase',
  letterSpacing: '0.05em', display: 'inline-flex', alignItems: 'center', gap: 5
};

export default function DossierGeoIntelligence({ vendor, country = 'IN' }) {
  const [copiedKey, setCopiedKey] = useState('');

  if (!vendor) return null;

  const lat = vendor.lat ?? vendor.latitude;
  const lng = vendor.lng ?? vendor.longitude;
  const hasCoords = lat != null && lng != null && (Number(lat) !== 0 || Number(lng) !== 0);
  const coordStr = hasCoords ? `${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)}` : '';

  const copyVal = (txt, k) => {
    if (!txt) return;
    navigator.clipboard?.writeText(txt);
    setCopiedKey(k);
    setTimeout(() => setCopiedKey(''), 1800);
  };

  const rows = [
    ['Query', vendor.query],
    ['Locality', vendor.locality || vendor.area],
    ['District', vendor.district],
    ['City / Town', vendor.city],
    ['State', vendor.state],
    ['Pincode', vendor.pincode],
    ['Country', vendor.country || country],
    ['Folder / Session', vendor.sessionId]
  ].filter(([, val]) => Boolean(val));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {/* Location & Complete Geo Card */}
      <div style={CARD_STYLE}>
        <div style={{ ...LABEL_STYLE, marginBottom: 6 }}><MapPin size={13} color="#e11d48" /> Address &amp; Coordinates</div>
        <p style={{ margin: '0 0 8px', fontSize: 12.5, fontWeight: 600, color: '#1e293b', lineHeight: 1.45 }}>
          {vendor.address || vendor.formatted_address || 'Address unindexed'}
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {coordStr && (
            <button type="button" onClick={() => copyVal(coordStr, 'coords')} style={{ padding: '4px 9px', borderRadius: 8, border: '1px solid rgba(2,132,199,0.22)', background: '#f0f9ff', color: '#0369a1', fontSize: 11, fontFamily: 'var(--lp-font-mono)', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
              <Navigation size={11} /> {coordStr}
              {copiedKey === 'coords' ? <Check size={11} /> : <Copy size={11} />}
            </button>
          )}
          {vendor.placeId && (
            <button type="button" onClick={() => copyVal(vendor.placeId, 'pid')} style={{ padding: '4px 9px', borderRadius: 8, border: '1px solid rgba(15,23,42,0.1)', background: '#f8fafc', color: '#475569', fontSize: 11, fontFamily: 'var(--lp-font-mono)', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
              <span>Place ID: {String(vendor.placeId).slice(0, 16)}…</span>
              {copiedKey === 'pid' ? <Check size={11} color="#059669" /> : <Copy size={11} />}
            </button>
          )}
        </div>
      </div>

      {/* Full Extracted Metadata Matrix */}
      <div style={CARD_STYLE}>
        <div style={{ ...LABEL_STYLE, marginBottom: 8 }}><Layers size={13} color="#d97706" /> All Extracted Intelligence</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '6px 12px' }}>
          {rows.map(([k, v]) => (
            <div key={k} style={{ paddingBottom: 5, borderBottom: '1px solid rgba(15,23,42,0.05)' }}>
              <div style={{ fontSize: 10, fontWeight: 750, color: '#94a3b8', textTransform: 'uppercase' }}>{k}</div>
              <div style={{ fontSize: 12, fontWeight: 700, color: '#0f172a', wordBreak: 'break-word' }}>{v}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
