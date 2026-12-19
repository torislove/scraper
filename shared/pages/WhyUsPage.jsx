import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CheckCircle2, XCircle, Cpu, Zap, ArrowRight, Server, DollarSign, Layers, Search, Gauge
} from 'lucide-react';
import { CompetitorBadge, COMPETITOR_LIST } from '../components/CompetitorBadges';
import OutscraperCostCalculator from '../components/OutscraperCostCalculator';
import SingleScreenShell from '../ui/SingleScreenShell';
import SeoHead from '../seo/SeoHead';

const SOLVED_PAINS = [
  {
    icon: Search,
    color: '#059669',
    title: 'Zero Config — Type Plain English',
    problem: 'Apify & PhantomBuster force complex JSON Actors, cookies, and CSS selectors.',
    solution: 'Type "paint store in Chilakaluripet". Our geo engine splits 29+ zones, entities, and subcategories automatically.'
  },
  {
    icon: Cpu,
    color: '#0284c7',
    title: '40x Lighter RAM (~80 MB vs 3.2 GB)',
    problem: 'Headless Chromium scrapers consume 2–4 GB RAM per worker and trigger heavy cloud fees.',
    solution: 'Zero-Chromium multi-engine runs in ~80 MB RAM directly on your device System RAM, with a Dedicated Server RAM tier for fleets.'
  },
  {
    icon: DollarSign,
    color: '#d97706',
    title: 'Pay Per Scrape — Never Per Lead',
    problem: 'Outscraper & Apollo charge per lead + extra for email enrichment across full city sweeps.',
    solution: '1 Scrape = 1 full city sweep with phones, emails, WhatsApp, custom-domain CSV sharing, Google Sheets, and vCard export included.'
  },
  {
    icon: Server,
    color: 'var(--sc-ink)',
    title: 'Made in India · True Zone & Village Depth',
    problem: 'Foreign tools cap Google Maps to top 20 results per city and miss Indian towns, mandals, and panchayats.',
    solution: 'Engineered in India for global scale: auto-splits every city & district into HQ Wards, Towns, Mandals & Villages across IN, US, UK, AU & UAE — with 100% free checkpoint resumes.'
  }
];

const RAM_BENCHMARKS = [
  { brand: 'scraper', label: 'Scraper (Zero-Chromium Engine)', mb: 82, maxMb: 3400, color: '#10b981', tag: '40x LIGHTER' },
  { brand: 'instantdata', label: 'Browser Tab Automation (DOM)', mb: 950, maxMb: 3400, color: 'var(--sc-ink-muted)', tag: 'SINGLE TAB' },
  { brand: 'phantombuster', label: 'PhantomBuster Cloud Browser', mb: 1850, maxMb: 3400, color: '#f97316', tag: 'CLOUD QUEUE' },
  { brand: 'apify', label: 'Apify Playwright / Puppeteer', mb: 2650, maxMb: 3400, color: '#14b8a6', tag: 'HIGH COMPUTE' },
  { brand: 'outscraper', label: 'Legacy Headless Chrome Farms', mb: 3400, maxMb: 3400, color: '#0ea5e9', tag: '40x HEAVIER' }
];

const COMPARISON_ROWS = [
  { brand: 'scraper', highlight: true, price: '1 Free + From ₹299 / $9', per1k: 'Per Scrape (Unlimited leads)', ram: '~80 MB (Zero Chromium)', freshness: 'Live Multi-Engine SSE', enrichment: 'Phone + WhatsApp + Email + CSV + vCard', zeroInstall: 'Yes (User RAM Web Workers)' },
  { brand: 'outscraper', price: 'Metered + $299+ agency', per1k: '$20–$22 / 1k enriched', ram: '3.4 GB Heavy Chrome Farm', freshness: 'Batch queue wait', enrichment: 'Paid add-on per field', zeroInstall: 'Cloud queue only' },
  { brand: 'apify', price: '$49 – $999/mo', per1k: 'Compute + Proxy fees', ram: '2.6 GB+ Playwright', freshness: 'Actor-dependent', enrichment: 'Separate Actors', zeroInstall: 'Cloud actors only' },
  { brand: 'apollo', price: '$99 – $447+/mo', per1k: 'Credit-gated seats', ram: 'Static DB (Stale)', freshness: 'Months-old DB', enrichment: 'Extra export credits', zeroInstall: 'Web only (no live zones)' },
  { brand: 'phantombuster', price: '$69 – $439/mo', per1k: 'Time-slot limited', ram: '1.8 GB+ Cloud Chrome', freshness: 'Slot-throttled', enrichment: '3rd-party', zeroInstall: 'Needs session cookies' },
  { brand: 'octoparse', price: '$89 – $249+/mo', per1k: 'XPath Workflow Templates', ram: 'Heavy Desktop Electron', freshness: 'Brittle DOM Breakage', enrichment: 'Manual RegEx cleanup', zeroInstall: 'Requires Desktop App' },
  { brand: 'brightdata', price: '$500+ proxy minimums', per1k: 'Raw Proxy / Unlocker GB', ram: 'Custom Code Required', freshness: 'Raw HTML payloads', enrichment: 'Build parser yourself', zeroInstall: 'Infra-only SDKs' },
  { brand: 'instantdata', price: 'Free / Manual', per1k: 'Single viewport tab', ram: '950 MB+ Local Tab', freshness: 'Manual scrolling', enrichment: 'None (raw DOM)', zeroInstall: 'Chrome extension only' },
  { brand: 'justdial', price: 'Single-site plugin', per1k: 'India directory only', ram: 'Dom-locked browser plugin', freshness: 'No multi-engine fusion', enrichment: 'No global/state clipping', zeroInstall: 'Chrome extension only' }
];

export default function WhyUsPage() {
  const navigate = useNavigate();
  const [tab, setTab] = useState('pains'); // 'pains' | 'ram' | 'compare'

  return (
    <SingleScreenShell
      title="Why Scraper (Made in India)"
      badge="Zero-Chromium ~80 MB RAM · 40x Lighter"
      subtitle="Full India & Global 11-Country zone scale vs Apollo, Outscraper, Apify & PhantomBuster"
      headerRight={(
        <button
          type="button"
          onClick={() => navigate('/command')}
          style={{ height: 32, padding: '0 12px', borderRadius: 8, border: 'none', background: '#059669', color: '#ffffff', fontSize: 12, fontWeight: 750, display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}
        >
          <Zap size={13} /> Launch Cockpit
        </button>
      )}
    >
      <SeoHead
        title="Why Scraper (Made in India) vs Apollo, Outscraper, Apify & PhantomBuster"
        description="Built in India for global B2B extraction scale: compare ~80 MB zero-Chromium speed, 100% free zone resumes, full ward/town/mandal/village coverage, and per-scrape economics against Apollo.io, Outscraper, Apify & PhantomBuster."
        path="/why-us"
      />
      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 12, overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, flexShrink: 0 }}>
          <div style={{ display: 'inline-flex', gap: 4, padding: 4, borderRadius: 11, background: 'var(--sc-surface)', border: '1px solid var(--sc-border)' }}>
            {[
              { id: 'pains', label: 'Key Advantages', icon: Search },
              { id: 'ram', label: 'RAM Benchmark', icon: Gauge },
              { id: 'compare', label: 'Competitor Table', icon: Layers }
            ].map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  style={{ height: 30, padding: '0 12px', borderRadius: 8, border: active ? '1px solid rgba(251,191,36,0.45)' : '1px solid transparent', background: active ? 'rgba(245,158,11,0.18)' : 'transparent', color: active ? '#fde68a' : '#cbd5e1', fontSize: 12, fontWeight: 750, display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}
                >
                  <Icon size={13} /> {item.label}
                </button>
              );
            })}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <CompetitorBadge brand="scraper" size={24} compact />
            <span style={{ fontSize: 11, fontWeight: 800, color: '#b45309' }}>VS</span>
            {COMPETITOR_LIST.slice(0, 4).map((slug) => (
              <span key={slug} style={{ padding: '2px 7px', borderRadius: 8, background: 'var(--sc-surface)', border: '1px solid var(--sc-border)' }}>
                <CompetitorBadge brand={slug} size={20} compact />
              </span>
            ))}
          </div>
        </div>

        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', paddingRight: 2 }}>
          {tab === 'pains' && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(270px, 1fr))', gap: 14 }}>
              {SOLVED_PAINS.map((item) => {
                const Icon = item.icon;
                return (
                  <article key={item.title} style={{ background: 'var(--sc-surface)', borderRadius: 16, padding: 18, border: '1px solid var(--sc-border)', display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <span style={{ width: 38, height: 38, borderRadius: 11, background: `${item.color}16`, color: item.color, display: 'grid', placeItems: 'center' }}>
                      <Icon size={18} />
                    </span>
                    <h2 style={{ margin: 0, fontSize: 15.5, fontWeight: 800, color: 'var(--sc-ink)' }}>{item.title}</h2>
                    <div style={{ fontSize: 12, color: '#fecdd3', background: 'rgba(244,63,94,0.14)', border: '1px solid rgba(251,113,133,0.28)', padding: '8px 10px', borderRadius: 9, lineHeight: 1.45 }}>
                      <strong>Old way:</strong> {item.problem}
                    </div>
                    <div style={{ fontSize: 12.5, color: '#6ee7b7', background: 'rgba(16,185,129,0.14)', border: '1px solid rgba(52,211,153,0.28)', padding: '9px 11px', borderRadius: 9, lineHeight: 1.5, marginTop: 'auto' }}>
                      <strong>Scraper:</strong> {item.solution}
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          {tab === 'ram' && (
            <section style={{ background: 'var(--sc-surface)', borderRadius: 16, border: '1px solid var(--sc-border)', padding: 20 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, flexWrap: 'wrap', gap: 8 }}>
                <h2 style={{ margin: 0, fontSize: 17, fontWeight: 850, color: 'var(--sc-ink)' }}>RAM Consumption Per Active Extraction Worker</h2>
                <span style={{ fontSize: 12, fontWeight: 700, color: '#047857' }}>Lower RAM = Massive Parallel Zone Sweeps</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                {RAM_BENCHMARKS.map((row) => {
                  const pct = Math.max(4, Math.round((row.mb / row.maxMb) * 100));
                  return (
                    <div key={row.label} style={{ display: 'grid', gridTemplateColumns: 'minmax(180px, 240px) 1fr auto', gap: 12, alignItems: 'center' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <CompetitorBadge brand={row.brand} size={24} showLabel={false} />
                        <span style={{ fontSize: 12.5, fontWeight: row.brand === 'scraper' ? 800 : 600, color: 'var(--sc-ink)' }}>{row.label}</span>
                      </div>
                      <div style={{ height: 13, borderRadius: 999, background: 'var(--sc-surface-2)', overflow: 'hidden' }}>
                        <div style={{ width: `${pct}%`, height: '100%', borderRadius: 999, background: row.color }} />
                      </div>
                      <div style={{ textAlign: 'right', minWidth: 105 }}>
                        <strong style={{ fontSize: 13, color: row.brand === 'scraper' ? '#047857' : '#334155' }}>{row.mb.toLocaleString()} MB</strong>
                        <div style={{ fontSize: 10, fontWeight: 800, color: row.brand === 'scraper' ? '#059669' : '#64748b' }}>{row.tag}</div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {tab === 'compare' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <OutscraperCostCalculator country="IN" />
            <section style={{ background: 'var(--sc-surface)', borderRadius: 16, border: '1px solid var(--sc-border)', padding: 16, overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 780, fontSize: 12.5 }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid rgba(255,255,255,0.12)', textAlign: 'left', color: '#94a3b8', fontSize: 11, textTransform: 'uppercase' }}>
                    <th style={{ padding: '10px 8px' }}>Platform</th>
                    <th style={{ padding: '10px 8px' }}>Monthly Price</th>
                    <th style={{ padding: '10px 8px' }}>Model</th>
                    <th style={{ padding: '10px 8px' }}>RAM Footprint</th>
                    <th style={{ padding: '10px 8px' }}>Freshness</th>
                    <th style={{ padding: '10px 8px' }}>Included Stack</th>
                    <th style={{ padding: '10px 8px' }}>Zero-Install</th>
                  </tr>
                </thead>
                <tbody>
                  {COMPARISON_ROWS.map((row) => (
                    <tr key={row.brand} style={{ borderBottom: '1px solid rgba(255,255,255,0.06)', background: row.highlight ? 'rgba(16,185,129,0.11)' : 'transparent', fontWeight: row.highlight ? 750 : 500 }}>
                      <td style={{ padding: '11px 8px' }}><CompetitorBadge brand={row.brand} size={26} compact /></td>
                      <td style={{ padding: '11px 8px', color: row.highlight ? '#6ee7b7' : '#e2e8f0' }}>{row.price}</td>
                      <td style={{ padding: '11px 8px', color: row.highlight ? '#6ee7b7' : '#cbd5e1' }}>{row.per1k}</td>
                      <td style={{ padding: '11px 8px', color: row.highlight ? '#6ee7b7' : '#cbd5e1' }}>{row.ram}</td>
                      <td style={{ padding: '11px 8px', color: row.highlight ? '#6ee7b7' : '#cbd5e1' }}>{row.freshness}</td>
                      <td style={{ padding: '11px 8px', color: row.highlight ? '#6ee7b7' : '#cbd5e1' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          {row.highlight ? <CheckCircle2 size={13} color="#34d399" /> : <XCircle size={13} color="#64748b" />}
                          {row.enrichment}
                        </span>
                      </td>
                      <td style={{ padding: '11px 8px', color: row.highlight ? '#fde68a' : '#94a3b8' }}>{row.zeroInstall}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
            </div>
          )}
        </div>

        <div style={{ background: 'var(--sc-surface)', border: '1px solid var(--sc-border)', borderRadius: 12, padding: '10px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, flexShrink: 0 }}>
          <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--sc-ink)' }}>
            Made in India · 1 Free Client + 1 Free Master Scrape (1 per device) · 100% Free Checkpointed Resumes · Razorpay &amp; Stripe Live
          </span>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => navigate('/signup')}
              style={{ height: 32, padding: '0 14px', borderRadius: 8, border: 'none', background: '#059669', color: '#ffffff', fontSize: 12, fontWeight: 750, display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}
            >
              Start 1 Free Scrape <ArrowRight size={13} />
            </button>
            <button
              type="button"
              onClick={() => navigate('/pricing')}
              style={{ height: 32, padding: '0 14px', borderRadius: 8, border: '1px solid var(--sc-border-strong)', background: 'var(--sc-surface-2)', color: 'var(--sc-ink)', fontSize: 12, fontWeight: 750, display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}
            >
              Compare Pricing
            </button>
            <button
              type="button"
              onClick={() => navigate('/contact')}
              style={{ height: 32, padding: '0 14px', borderRadius: 8, border: '1px solid var(--sc-border-strong)', background: 'var(--sc-surface)', color: 'var(--sc-ink)', fontSize: 12, fontWeight: 750, display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}
            >
              Contact Sales
            </button>
          </div>
        </div>
      </div>
    </SingleScreenShell>
  );
}
