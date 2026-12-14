import React, { useEffect, useState } from 'react';
import { Check, CreditCard, Globe, Sparkles, Tag } from 'lucide-react';
import LiquidButton from '../ui/LiquidButton';

const COUNTRIES = [
  { code: 'IN', label: 'India (INR ₹)' },
  { code: 'US', label: 'US (USD $)' },
  { code: 'GB', label: 'UK (GBP £)' },
  { code: 'AU', label: 'Australia (AUD A$)' },
  { code: 'AE', label: 'UAE (AED)' },
  { code: 'CA', label: 'Canada (CAD C$)' },
  { code: 'DE', label: 'EU (EUR €)' },
  { code: 'SG', label: 'Singapore (SGD S$)' },
  { code: 'NZ', label: 'NZ (NZD NZ$)' }
];

const FALLBACK_RATES = {
  IN: { symbol: '₹', clientDay: 1499, clientWeek: 6999, masterDay: 3499, masterWeek: 14999, builder: 4999, scale: 14999, ent: 39999, p25: 2499, p100: 7999, rails: ['UPI / QR', 'Razorpay', 'Cards'] },
  US: { symbol: '$', clientDay: 29, clientWeek: 149, masterDay: 69, masterWeek: 349, builder: 69, scale: 199, ent: 499, p25: 39, p100: 119, rails: ['Stripe', 'Apple Pay', 'Cards'] },
  GB: { symbol: '£', clientDay: 24, clientWeek: 119, masterDay: 55, masterWeek: 279, builder: 55, scale: 159, ent: 399, p25: 31, p100: 95, rails: ['Stripe', 'Apple Pay', 'Cards'] },
  AU: { symbol: 'A$', clientDay: 45, clientWeek: 229, masterDay: 99, masterWeek: 499, builder: 105, scale: 299, ent: 749, p25: 59, p100: 179, rails: ['Stripe', 'Apple Pay', 'Cards'] },
  AE: { symbol: 'AED ', clientDay: 109, clientWeek: 549, masterDay: 249, masterWeek: 1249, builder: 249, scale: 729, ent: 1849, p25: 145, p100: 439, rails: ['Stripe', 'Apple Pay', 'Cards'] }
};

function buildFallbackPlans(cc) {
  const r = FALLBACK_RATES[cc] || FALLBACK_RATES.US;
  const fmt = (n) => `${r.symbol}${Number(n).toLocaleString('en-US')}`;
  return {
    rails: r.rails,
    activeOffer: null,
    plans: [
      { id: 'api_client_day', edition: 'client', window: 'day', name: 'Client API · Day Pass', formattedPrice: fmt(r.clientDay), features: ['5 city scrapes / 24h · Free resume', '60 req/min · All 3 Client APIs'] },
      { id: 'api_client_week', edition: 'client', window: 'week', badge: 'Popular', name: 'Client API · Week Pass', formattedPrice: fmt(r.clientWeek), features: ['30 city scrapes / 7d · Free resume', '90 req/min · CRM Auto-Sync'] },
      { id: 'api_master_day', edition: 'master', window: 'day', name: 'Master API · Day Pass', formattedPrice: fmt(r.masterDay), features: ['1 District/State scrape / 24h', '120 req/min · All 3 Master APIs'] },
      { id: 'api_master_week', edition: 'master', window: 'week', badge: 'Best Value', name: 'Master API · Week Pass', formattedPrice: fmt(r.masterWeek), features: ['5 District/State scrapes / 7d', '180 req/min · Priority CRM Sync'] }
    ],
    monthlyPlans: [
      { id: 'api_builder', edition: 'client', window: 'month', name: 'API Builder (Monthly)', formattedPrice: fmt(r.builder), features: ['50 scrapes/mo · 30 req/min · 3 jobs'] },
      { id: 'api_scale', edition: 'master', window: 'month', badge: 'Popular', name: 'API Scale (Monthly)', formattedPrice: fmt(r.scale), features: ['150 scrapes/mo · 90 req/min · 8 jobs'] },
      { id: 'api_enterprise', edition: 'master', window: 'month', name: 'API Enterprise Fleet', formattedPrice: fmt(r.ent), features: ['620 scrapes/mo · 240 req/min · 20 jobs'] }
    ],
    creditPacks: [
      { id: 'api_pack_25', edition: 'both', window: 'pack', name: 'API 25-Scrape Pack', formattedPrice: fmt(r.p25), features: ['25 scrapes · 12-month validity (Client + Master)'] },
      { id: 'api_pack_100', edition: 'both', window: 'pack', badge: 'Best Pack', name: 'API 100-Scrape Pack', formattedPrice: fmt(r.p100), features: ['100 scrapes · 12-month validity (Client + Master)'] }
    ]
  };
}

export default function ApiPricingCards({ edition = 'client', origin = '', checkoutPlanId = '', onSelectPlan }) {
  const [country, setCountry] = useState('IN');
  const [tierTab, setTierTab] = useState('passes');
  const [data, setData] = useState(() => buildFallbackPlans('IN'));
  const [promoInput, setPromoInput] = useState('');
  const [appliedPromo, setAppliedPromo] = useState(null);
  const [promoMsg, setPromoMsg] = useState('');
  const [validatingPromo, setValidatingPromo] = useState(false);

  const applyPromoCode = async () => {
    const code = promoInput.trim().toUpperCase();
    if (!code) { setAppliedPromo(null); setPromoMsg(''); return; }
    setValidatingPromo(true);
    setPromoMsg('');
    try {
      const samplePlan = items[0] || passes[0];
      const res = await fetch(`${origin || ''}/api/payments/validate-promo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ planId: samplePlan?.id || 'api_client_day', country, promoCode: code })
      });
      const json = await res.json();
      if (json?.ok && json?.valid) {
        setAppliedPromo({ code: json.promoCode, headline: json.headline, pct: Math.round((json.discountAmount / Math.max(1, json.originalAmount)) * 100) });
        setPromoMsg(`Applied ${json.promoCode} (${json.headline || 'Discount active'})`);
      } else {
        setAppliedPromo(null);
        setPromoMsg(json?.error || 'Invalid promo code.');
      }
    } catch (_) {
      setPromoMsg('Could not verify promo code.');
    } finally {
      setValidatingPromo(false);
    }
  };

  useEffect(() => {
    let active = true;
    const loadPricing = () => {
      if (!origin) return;
      fetch(`${origin}/api/v1/pricing?country=${encodeURIComponent(country)}`, { cache: 'no-store' })
        .then((res) => (res.ok ? res.json() : null))
        .then((json) => {
          if (active && json?.ok && Array.isArray(json.plans)) setData((prev) => ({ ...prev, ...json }));
        })
        .catch(() => {});
    };
    setData(buildFallbackPlans(country));
    if (!origin) return undefined;
    loadPricing();

    let es = null;
    const onFocus = () => loadPricing();
    window.addEventListener('focus', onFocus);
    if (typeof EventSource !== 'undefined') {
      try {
        es = new EventSource(`${origin}/api/public/live-events`);
        es.addEventListener('pricing_updated', loadPricing);
        es.addEventListener('site_config_updated', loadPricing);
      } catch (_) {}
    }
    return () => {
      active = false;
      window.removeEventListener('focus', onFocus);
      try { es?.close(); } catch (_) {}
    };
  }, [country, origin]);

  const passes = (data.plans || []).filter((p) => p.edition === edition);
  const monthly = (data.monthlyPlans || []).filter((p) => p.edition === edition);
  const packs = data.creditPacks || [];
  const items = tierTab === 'monthly' ? monthly : tierTab === 'packs' ? packs : passes;

  return (
    <section className="dap-glass-card p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-full px-2.5 py-0.5">
            <Sparkles size={11} /> Paid {edition === 'master' ? 'Master' : 'Client'} API Plans
          </span>
          <div className="text-[11px] text-slate-500 mt-1">
            Rails: {(data.rails || []).join(' · ')} · 0 free scrapes
          </div>
        </div>
        <label className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-800">
          <Globe size={12} className="text-sky-600" />
          <select aria-label="Select pricing country" value={country} onChange={(e) => setCountry(e.target.value)} className="bg-transparent outline-none">
            {COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
          </select>
        </label>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {[['passes', 'Day & Week'], ['monthly', 'Monthly'], ['packs', 'Credit Packs']].map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTierTab(id)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors ${
                tierTab === id ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <input
            type="text"
            value={promoInput}
            onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
            placeholder="Promo code (e.g. WELCOME20)"
            className="w-36 rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-mono text-slate-900"
          />
          <LiquidButton variant="glass" size="xs" loading={validatingPromo} onClick={applyPromoCode}>Apply</LiquidButton>
        </div>
      </div>
      {promoMsg && (
        <div className={`text-[11px] font-bold ${appliedPromo ? 'text-emerald-700' : 'text-rose-700'}`}>
          {promoMsg}
        </div>
      )}

      {data.activeOffer?.label && (
        <div className="inline-flex items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-800">
          <Tag size={12} /> {data.activeOffer.label}{data.activeOffer.code ? ` · ${data.activeOffer.code}` : ''}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {items.map((plan) => (
          <article key={plan.id} className="rounded-2xl border border-slate-200/90 bg-white/95 p-3.5 flex flex-col justify-between gap-2.5">
            <div>
              <div className="flex items-center justify-between gap-1.5">
                <h4 className="text-xs font-extrabold text-slate-900">{plan.name}</h4>
                {plan.badge && (
                  <span className="text-[9.5px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-sky-600 text-white shrink-0">
                    {plan.badge}
                  </span>
                )}
              </div>
              <div className="mt-1.5 flex items-baseline gap-1.5">
                <span className="text-xl font-black text-slate-900">{plan.formattedPrice}</span>
                {plan.formattedOriginalPrice && (
                  <span className="text-[11px] text-slate-400 line-through">{plan.formattedOriginalPrice}</span>
                )}
                <span className="text-[10.5px] font-semibold text-slate-500">
                  / {plan.window === 'day' ? '24h' : plan.window === 'week' ? '7d' : plan.window === 'month' ? 'mo' : '12mo'}
                </span>
              </div>
              <ul className="mt-2 space-y-1 text-[11px] text-slate-700">
                {(plan.features || []).slice(0, 3).map((f) => (
                  <li key={f} className="flex items-start gap-1.5">
                    <Check size={12} className="text-emerald-600 shrink-0 mt-0.5" />
                    <span>{f}</span>
                  </li>
                ))}
              </ul>
            </div>
            <LiquidButton
              variant={plan.badge ? 'primary' : 'glass'}
              size="sm"
              className="w-full"
              icon={CreditCard}
              loading={checkoutPlanId === plan.id}
              onClick={() => onSelectPlan?.(plan, country, appliedPromo?.code || '')}
            >
              {country === 'IN' ? 'Pay via Razorpay' : 'Pay via Stripe'}
            </LiquidButton>
          </article>
        ))}
      </div>
    </section>
  );
}
