import React, { useState } from 'react';
import { Calculator, Sparkles, TrendingDown } from 'lucide-react';

const LEAD_TIERS = [1000, 5000, 10000, 25000, 50000];

/**
 * Interactive flat-rate (Scraper) vs metered per-lead (Outscraper) cost comparison widget.
 * Helps visitors compare 1-Scrape flat pricing against per-1k enriched credit costs.
 */
export default function OutscraperCostCalculator({ country = 'IN' }) {
  const [leads, setLeads] = useState(10000);
  const cc = String(country || 'IN').toUpperCase();
  const isIn = cc === 'IN';

  // Flat Scraper cost: ~1 city/district scrape per 10k leads vs Outscraper ~$21 / 1,000 enriched leads
  const scrapesNeeded = Math.max(1, Math.ceil(leads / 10000));
  const scraperUnit = isIn ? 299 : cc === 'GB' ? 7 : cc === 'AU' ? 14 : cc === 'AE' ? 33 : 9;
  const scraperCost = scrapesNeeded * scraperUnit;
  const outscraperUsdPer1k = 21;
  const rateMap = { IN: 84, US: 1, GB: 0.79, AU: 1.54, AE: 3.67 };
  const symMap = { IN: '₹', US: '$', GB: '£', AU: 'A$', AE: 'AED ' };
  const outscraperCost = Math.round((leads / 1000) * outscraperUsdPer1k * (rateMap[cc] || 1));
  const savings = Math.max(0, outscraperCost - scraperCost);
  const pctSaved = outscraperCost > 0 ? Math.round((savings / outscraperCost) * 100) : 95;
  const sym = symMap[cc] || '$';
  const fmt = (n) => `${sym}${n.toLocaleString(isIn ? 'en-IN' : 'en-US')}`;

  return (
    <section
      aria-label="Scraper vs Outscraper Cost Calculator"
      style={{
        background: 'linear-gradient(135deg, #ffffff 0%, #f0fdf4 100%)',
        border: '1px solid #cbd5e1',
        borderRadius: 18,
        padding: '18px 20px',
        display: 'flex',
        flexDirection: 'column',
        gap: 14
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 850, fontSize: 15, color: '#0b1220' }}>
          <span style={{ width: 32, height: 32, borderRadius: 9, background: '#ecfdf5', color: '#059669', display: 'grid', placeItems: 'center' }}>
            <Calculator size={16} />
          </span>
          Scraper vs. Outscraper Interactive Cost Calculator
        </div>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5, fontWeight: 800, color: '#047857', background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: 999, padding: '4px 10px' }}>
          <TrendingDown size={13} /> Save up to {pctSaved}% ({fmt(savings)})
        </span>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7, alignItems: 'center' }}>
        <span style={{ fontSize: 12, fontWeight: 700, color: '#475569', marginRight: 4 }}>Target Leads:</span>
        {LEAD_TIERS.map((tier) => {
          const active = leads === tier;
          return (
            <button
              key={tier}
              type="button"
              onClick={() => setLeads(tier)}
              style={{
                padding: '6px 12px',
                borderRadius: 999,
                border: `1px solid ${active ? '#059669' : '#cbd5e1'}`,
                background: active ? '#059669' : '#ffffff',
                color: active ? '#ffffff' : '#334155',
                fontSize: 12,
                fontWeight: 750,
                cursor: 'pointer'
              }}
            >
              {tier.toLocaleString()} leads
            </button>
          );
        })}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12 }}>
        <div style={{ padding: 14, borderRadius: 14, background: '#ffffff', border: '1.5px solid #10b981' }}>
          <div style={{ fontSize: 11, fontWeight: 800, color: '#047857', display: 'flex', alignItems: 'center', gap: 5 }}>
            <Sparkles size={12} /> SCRAPER ({scrapesNeeded} SCRAPE{scrapesNeeded > 1 ? 'S' : ''})
          </div>
          <div style={{ fontSize: 24, fontWeight: 900, color: '#0b1220', marginTop: 4 }}>{fmt(scraperCost)}</div>
          <div style={{ fontSize: 11.5, color: '#475569', marginTop: 2 }}>
            Flat per-scrape · Phone + WhatsApp + Email + Free Resume
          </div>
        </div>

        <div style={{ padding: 14, borderRadius: 14, background: '#fff1f2', border: '1px solid #fecdd3' }}>
          <div style={{ fontSize: 11, fontWeight: 800, color: '#be123c' }}>OUTSCRAPER (~${outscraperUsdPer1k}/1k ENRICHED)</div>
          <div style={{ fontSize: 24, fontWeight: 900, color: '#64748b', textDecoration: 'line-through', marginTop: 4 }}>{fmt(outscraperCost)}</div>
          <div style={{ fontSize: 11.5, color: '#881337', marginTop: 2 }}>
            Metered per row + add-on email/enrichment fees
          </div>
        </div>
      </div>
    </section>
  );
}
