/**
 * hud/LootFeed.jsx
 * Ranked loot table: rarity badges, instant filters, search, and
 * one-click WhatsApp / Maps / Copy actions. The parent (Hud.jsx) does
 * the requestAnimationFrame batching and windowing — this component
 * renders at most `limit` rows so 10,000 leads never lag the UI.
 */

import React, { useMemo } from 'react';
import { Copy, Download, MapPin, MessageCircle, Search } from 'lucide-react';
import {
  TIER_LABEL, tierOf, matchesFilter, matchesQuery, metaLine, leadName,
  leadPhone, leadWebsite, fmt
} from './leadIntel';
import { sfxTick, sfxMilestone } from './hudAudio';

export const FILTERS = [
  { id: 'ALL', label: 'All' },
  { id: 'S', label: 'S-Tier' },
  { id: 'MOBILE', label: 'Verified Mobile' },
  { id: 'EMAIL', label: 'Has Email' },
  { id: 'WHATSAPP', label: 'Has WhatsApp' },
  { id: 'JUSTDIAL', label: 'JustDial' },
  { id: 'MAPS', label: 'Maps RPC' }
];

function waLink(v) {
  const digits = String(leadPhone(v) || '').replace(/\D/g, '');
  return digits.length >= 10 ? `https://wa.me/${digits}` : null;
}

function mapsLink(v) {
  const name = leadName(v);
  const area = metaLine(v);
  const q = encodeURIComponent([name, area].filter(Boolean).join(', '));
  return `https://www.google.com/maps/search/?api=1&query=${q}`;
}

async function copyLead(v) {
  const text = [leadName(v), leadPhone(v), metaLine(v)].filter(Boolean).join('\n');
  try { await navigator.clipboard.writeText(text); } catch (_) { /* clipboard blocked */ }
}

function LootRow({ v, fresh }) {
  const tier = tierOf(v);
  const wa = waLink(v);
  return (
    <div className="hud-loot__row" key={v.__hudId || v.id || v.sessionId + v.name}>
      <span className={`hud-tier hud-tier--${tier.toLowerCase()}`} title={`Rarity tier ${TIER_LABEL[tier]}`}>
        {TIER_LABEL[tier]}
      </span>
      <div className="hud-loot__body">
        <div className="hud-loot__name">{leadName(v) || 'Unnamed contact'}</div>
        <div className="hud-loot__meta">{metaLine(v)}</div>
      </div>
      <div className="hud-loot__actions">
        {wa && (
          <a className="hud-iconbtn" href={wa} target="_blank" rel="noopener noreferrer" title="WhatsApp" onClick={() => sfxTick()}>
            <MessageCircle size={14} />
          </a>
        )}
        <a className="hud-iconbtn" href={mapsLink(v)} target="_blank" rel="noopener noreferrer" title="Open in Maps" onClick={() => sfxTick()}>
          <MapPin size={14} />
        </a>
        <button type="button" className="hud-iconbtn" title="Copy contact" onClick={() => { sfxTick(); copyLead(v); }}>
          <Copy size={13} />
        </button>
      </div>
      {fresh ? null : null}
    </div>
  );
}

export default function LootFeed({ leads, filter, setFilter, search, setSearch, limit = 250, exportUrl = '' }) {
  const rows = useMemo(() => {
    const out = [];
    for (let i = leads.length - 1; i >= 0 && out.length < limit; i -= 1) {
      const v = leads[i];
      if (matchesFilter(v, filter) && matchesQuery(v, search)) out.push(v);
    }
    return out;
  }, [leads, filter, search, limit]);

  const counts = useMemo(() => {
    let s = 0, mobile = 0, email = 0;
    for (const v of leads) {
      const t = tierOf(v);
      if (t === 'S') s += 1;
      if (leadPhone(v)) mobile += 1;
      if (matchesFilter(v, 'EMAIL')) email += 1;
    }
    return { s, mobile, email };
  }, [leads]);

  return (
    <section className="hud-panel">
      <div className="hud-panel__head">
        <span className="hud-panel__title">Loot Feed — Ranked Contacts</span>
        <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span className="hud-mono" style={{ fontSize: 10.5, color: 'var(--hud-muted)' }}>
            SHOWING {fmt(rows.length)} / {fmt(leads.length)}
          </span>
          {exportUrl && leads.length > 0 && (
            <a className="hud-btn hud-btn--extract hud-btn--sm" href={exportUrl} onClick={() => sfxMilestone()}>
              <Download size={12} /> Extract CSV
            </a>
          )}
        </span>
      </div>

      <div className="hud-combo">
        <div className="hud-combo__cell">
          <div className="hud-combo__label">Total Leads</div>
          <div className="hud-combo__value hud-combo__value--cyan">{fmt(leads.length)}</div>
        </div>
        <div className="hud-combo__cell">
          <div className="hud-combo__label">S-Tier Drops</div>
          <div className="hud-combo__value hud-combo__value--emerald">{fmt(counts.s)}</div>
        </div>
        <div className="hud-combo__cell">
          <div className="hud-combo__label">Mobile %</div>
          <div className="hud-combo__value">{leads.length ? Math.round((counts.mobile / leads.length) * 100) : 0}%</div>
        </div>
        <div className="hud-combo__cell">
          <div className="hud-combo__label">Emails</div>
          <div className="hud-combo__value hud-combo__value--amber">{fmt(counts.email)}</div>
        </div>
      </div>

      <div className="hud-filters">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            className={`hud-filter ${filter === f.id ? 'is-on' : ''}`}
            onClick={() => { sfxTick(); setFilter(f.id); }}
          >
            {f.label}
          </button>
        ))}
        <label style={{ position: 'relative', flex: '1 1 160px', minWidth: 0 }}>
          <Search size={13} style={{ position: 'absolute', left: 9, top: 8, color: '#94a3b8' }} />
          <input
            className="hud-input"
            style={{ width: '100%', paddingLeft: 28, minHeight: 28, fontSize: 11.5 }}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, phone, area…"
          />
        </label>
      </div>

      <div className="hud-loot" role="log" aria-label="Live lead loot feed">
        {rows.length === 0 ? (
          <div className="hud-empty">
            {leads.length === 0
              ? 'NO LOOT YET — deploy a sweep and contacts drop here in real time.'
              : 'NO CONTACTS MATCH THIS FILTER.'}
          </div>
        ) : (
          rows.map((v) => <LootRow v={v} key={v.__hudId || `${v.id || 'r'}-${leadName(v)}-${leadPhone(v)}`} />)
        )}
      </div>
    </section>
  );
}