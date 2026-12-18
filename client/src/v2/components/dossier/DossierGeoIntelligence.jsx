import React, { useState } from 'react';
import { MapPin, Navigation, Layers, Copy, Check } from 'lucide-react';

const CARD_STYLE = {
  padding: 14, borderRadius: 14, background: '#0b1220',
  border: '1px solid rgba(255,255,255,0.09)',
  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.05), 0 8px 20px -14px rgba(0,0,0,0.8)'
};

const LABEL_STYLE = {
  fontSize: 10, fontWeight: 800, color: '#94a3b8', textTransform: 'uppercase',
  letterSpacing: '0.07em', display: 'inline-flex', alignItems: 'center', gap: 5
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
        <div style={{ ...LABEL_STYLE, marginBottom: 7 }}><MapPin size={13} color="#fb7185" /> Address &amp; Coordinates</div>
        <p style={{ margin: '0 0 10px', fontSize: 12.5, fontWeight: 600, color: '#e2e8f0', lineHeight: 1.5 }}>
          {vendor.address || vendor.formatted_address || 'Address unindexed'}
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {coordStr && (
            <button type="button" onClick={() => copyVal(coordStr, 'coords')} style={{ padding: '4px 10px', borderRadius: 8, border: '1px solid rgba(56,189,248,0.34)', background: 'rgba(6,182,212,0.14)', color: '#67e8f9', fontSize: 11, fontFamily: 'var(--lp-font-mono)', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
              <Navigation size={11} /> {coordStr}
              {copiedKey === 'coords' ? <Check size={11} color="#34d399" /> : <Copy size={11} />}
            </button>
          )}
          {vendor.placeId && (
            <button type="button" onClick={() => copyVal(vendor.placeId, 'pid')} style={{ padding: '4px 10px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.12)', background: '#060b14', color: '#cbd5e1', fontSize: 11, fontFamily: 'var(--lp-font-mono)', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
              <span>Place ID: {String(vendor.placeId).slice(0, 16)}…</span>
              {copiedKey === 'pid' ? <Check size={11} color="#34d399" /> : <Copy size={11} />}
            </button>
          )}
        </div>
      </div>

      {/* Full Extracted Metadata Matrix */}
      <div style={CARD_STYLE}>
        <div style={{ ...LABEL_STYLE, marginBottom: 9 }}><Layers size={13} color="#fbbf24" /> All Extracted Intelligence</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '8px 12px' }}>
          {rows.map(([k, v]) => (
            <div key={k} style={{ paddingBottom: 6, borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
              <div style={{ fontSize: 9.5, fontWeight: 750, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.06em' }}>{k}</div>
              <div style={{ fontSize: 12, fontWeight: 700, color: '#f8fafc', wordBreak: 'break-word', marginTop: 1 }}>{v}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
