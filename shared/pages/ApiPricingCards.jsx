import React, { useEffect, useState } from 'react';
import { Check, Globe, Sparkles, Tag } from 'lucide-react';
import LiquidButton from '../ui/LiquidButton';

const COUNTRIES = [
  { code: 'IN', label: 'India (INR ₹)' },
  { code: 'US', label: 'United States (USD $)' },
  { code: 'GB', label: 'United Kingdom (GBP £)' },
  { code: 'AU', label: 'Australia (AUD A$)' },
  { code: 'AE', label: 'UAE (AED)' },
  { code: 'CA', label: 'Canada (CAD C$)' },
  { code: 'DE', label: 'Germany / EU (EUR €)' },
  { code: 'SG', label: 'Singapore (SGD S$)' },
  { code: 'NZ', label: 'New Zealand (NZD NZ$)' }
];

const FALLBACK_RATES = {
  IN: { symbol: '₹', clientDay: 1499, clientWeek: 6999, masterDay: 3499, masterWeek: 14999, rails: ['UPI / QR', 'Razorpay', 'Cards'] },
  US: { symbol: '$', clientDay: 29, clientWeek: 149, masterDay: 69, masterWeek: 349, rails: ['Stripe', 'Apple Pay', 'Cards'] },
  GB: { symbol: '£', clientDay: 24, clientWeek: 119, masterDay: 55, masterWeek: 279, rails: ['Stripe', 'Apple Pay', 'Cards'] },
  AU: { symbol: 'A$', clientDay: 45, clientWeek: 229, masterDay: 99, masterWeek: 499, rails: ['Stripe', 'Apple Pay', 'Cards'] },
  AE: { symbol: 'AED ', clientDay: 109, clientWeek: 549, masterDay: 249, masterWeek: 1249, rails: ['Stripe', 'Apple Pay', 'Cards'] },
  CA: { symbol: 'C$', clientDay: 39, clientWeek: 199, masterDay: 89, masterWeek: 449, rails: ['Interac', 'Stripe', 'Cards'] },
  DE: { symbol: '€', clientDay: 27, clientWeek: 139, masterDay: 64, masterWeek: 319, rails: ['SEPA', 'iDEAL', 'Cards'] },
  SG: { symbol: 'S$', clientDay: 39, clientWeek: 199, masterDay: 89, masterWeek: 449, rails: ['PayNow', 'Stripe', 'Cards'] },
  NZ: { symbol: 'NZ$', clientDay: 49, clientWeek: 249, masterDay: 109, masterWeek: 549, rails: ['Stripe', 'Apple Pay', 'Cards'] }
};

function buildFallbackPlans(cc) {
  const r = FALLBACK_RATES[cc] || FALLBACK_RATES.IN;
  const fmt = (n) => `${r.symbol}${Number(n).toLocaleString('en-US')}`;
  return {
    rails: r.rails,
    activeOffer: null,
    plans: [
      { id: 'api_client_day', edition: 'client', window: 'day', name: 'Client API · Day Pass', formattedPrice: fmt(r.clientDay), scrapesIncluded: 5, rateLimitPerMin: 60, features: ['5 full city scrapes / day (1 active at a time · free resume)', 'Unlimited Taxonomies & Zones API lookups', '60 req/min · Live SSE + CSV/JSON/vCard + CRM Sync'] },
      { id: 'api_client_week', edition: 'client', window: 'week', badge: 'Popular', name: 'Client API · Week Pass', formattedPrice: fmt(r.clientWeek), scrapesIncluded: 30, rateLimitPerMin: 90, features: ['30 full city scrapes / week (1 active at a time · free resume)', 'Unlimited Taxonomies & Zones API lookups', '90 req/min · Live SSE + CSV/JSON/vCard + CRM Auto-Sync'] },
      { id: 'api_master_day', edition: 'master', window: 'day', name: 'Master API · Day Pass', formattedPrice: fmt(r.masterDay), scrapesIncluded: 1, rateLimitPerMin: 120, features: ['1 District/State scrape / day (1 active at a time · free resume)', 'Unlimited Master Taxonomies & Territories/Zones API', '120 req/min · Multi-city resume + Priority CRM Sync'] },
      { id: 'api_master_week', edition: 'master', window: 'week', badge: 'Best Value', name: 'Master API · Week Pass', formattedPrice: fmt(r.masterWeek), scrapesIncluded: 5, rateLimitPerMin: 180, features: ['5 District/State scrapes / week (1 active at a time · free resume)', 'Unlimited Master Taxonomies & Territories/Zones API', '180 req/min · Multi-city resume + Priority CRM Auto-Sync'] }
    ]
  };
}

/**
 * shared/pages/ApiPricingCards.jsx
 * Live Admin-controlled Per-Day & Per-Week Developer API Pricing (Client & Master · All Countries).
 */
export default function ApiPricingCards({ edition = 'client', origin = '', onSelectPlan }) {
  const [country, setCountry] = useState('IN');
  const [data, setData] = useState(() => buildFallbackPlans('IN'));

  useEffect(() => {
    let active = true;
    setData(buildFallbackPlans(country));
    if (!origin) return undefined;
    fetch(`${origin}/api/v1/pricing?country=${encodeURIComponent(country)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (active && json?.ok && Array.isArray(json.plans)) setData(json);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [country, origin]);

  const visible = (data.plans || []).filter((p) => p.edition === edition);

  return (
    <section className="rounded-3xl border border-slate-200/80 bg-white/75 backdrop-blur-xl shadow-sm p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-700 bg-emerald-50 border border-emerald-200/80 rounded-full px-3 py-1">
            <Sparkles size={12} /> {edition === 'master' ? 'Master' : 'Client'} Developer API Passes · Per Day & Per Week
          </span>
          <h3 className="text-lg font-extrabold text-slate-900 mt-2">
            Flexible Day & Week API Pricing Across All Countries
          </h3>
          <p className="text-sm text-slate-600">
            Admin-controlled live rates & offers · Payment rails: {(data.rails || []).join(' · ')}
          </p>
        </div>
        <label className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-white/90 px-3 py-2 text-xs font-semibold text-slate-700 shadow-sm">
          <Globe size={14} className="text-sky-600" />
          <select
            aria-label="Select pricing country"
            value={country}
            onChange={(e) => setCountry(e.target.value)}
            className="bg-transparent outline-none text-slate-900 font-bold"
          >
            {COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
          </select>
        </label>
      </div>

      {data.activeOffer?.label && (
        <div className="mb-4 inline-flex items-center gap-2 rounded-2xl border border-amber-200 bg-amber-50/90 px-3.5 py-2 text-xs font-bold text-amber-800">
          <Tag size={13} /> Active Offer: {data.activeOffer.label}
          {data.activeOffer.code ? ` · Code: ${data.activeOffer.code}` : ''}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {visible.map((plan) => (
          <article
            key={plan.id}
            className={`rounded-2xl border p-5 flex flex-col justify-between backdrop-blur-md transition-all ${
              plan.window === 'week'
                ? 'border-sky-300 bg-gradient-to-br from-sky-50/80 via-white to-emerald-50/60 shadow-md'
                : 'border-slate-200/90 bg-white/85 shadow-sm'
            }`}
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-base font-extrabold text-slate-900">{plan.name}</h4>
                {plan.badge && (
                  <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-sky-600 text-white">
                    {plan.badge}
                  </span>
                )}
              </div>
              <div className="mt-3 flex items-baseline gap-2">
                <span className="text-3xl font-black text-slate-900">{plan.formattedPrice}</span>
                {plan.formattedOriginalPrice && (
                  <span className="text-sm font-semibold text-slate-400 line-through">{plan.formattedOriginalPrice}</span>
                )}
                <span className="text-xs font-semibold text-slate-500">/ {plan.window === 'day' ? '24 hours' : '7 days'}</span>
              </div>
              <ul className="mt-4 space-y-2 text-xs text-slate-700">
                {(plan.features || []).map((f) => (
                  <li key={f} className="flex items-start gap-2">
                    <Check size={14} className="text-emerald-600 shrink-0 mt-0.5" />
                    <span>{f}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="mt-5">
              <LiquidButton
                variant={plan.window === 'week' ? 'primary' : 'glass'}
                size="md"
                className="w-full"
                onClick={() => onSelectPlan?.(plan, country)}
              >
                Activate {plan.window === 'day' ? 'Day Pass' : 'Week Pass'}
              </LiquidButton>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
