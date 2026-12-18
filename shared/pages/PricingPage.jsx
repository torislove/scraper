import React, { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Check, Zap, Globe2, Rocket, Building2, Tag, Cpu, ArrowRight, Server, Coins, Clock, MapPin } from 'lucide-react';
import { usePricingCountry } from '../hooks/usePricingCountry';
import { useSiteConfig } from '../hooks/useSiteConfig';
import { formatPlanPrice, PAY_PER_SCRAPE_PACKS, TIME_PASSES, CITY_SCRAPE_PROOFS } from '../data/pricingModels';
import { API_URL } from '../utils/apiConfig';
import { getDeviceHeaders } from '../utils/deviceFingerprint';
import SingleScreenShell from '../ui/SingleScreenShell';
import OutscraperCostCalculator from '../components/OutscraperCostCalculator';
import SeoHead from '../seo/SeoHead';

const MARKET_NAMES = { IN: 'India', US: 'United States', GB: 'United Kingdom', AU: 'Australia', AE: 'UAE' };

const FALLBACK_PLANS = [
  { id: 'pro', name: 'Pro Growth', priceKey: 'proMonthly', cadence: '/ month', scrapesLabel: '40 Full Scrapes / mo', popular: true, ramLanes: 10, points: ['40 full city scrapes (never per lead)', 'Client + Master unlocked simultaneously', 'Email + Phone + WhatsApp + 10 User-RAM lanes'] },
  { id: 'enterprise', name: 'Enterprise Master', priceKey: 'enterpriseMonthly', cadence: '/ month', scrapesLabel: '150 Full Scrapes / mo', ramLanes: 16, points: ['150 full city/state scrapes (unlimited leads)', 'Client + Master (5 Sovereign Countries)', 'Share Portals + 16 User-RAM lanes'] },
  { id: 'premium_server', name: 'Premium Server Access', priceKey: 'premiumServerMonthly', cadence: '/ month', scrapesLabel: '500 Full Scrapes / mo', ramLanes: 24, points: ['500 scrapes/mo — dedicated server RAM', 'Dedicated Server RAM · Client + Master', 'Priority multi-engine + 24 User-RAM lanes'] }
];

const PLAN_STYLE = {
  starter: { icon: Zap, color: '#0284c7' },
  hourly: { icon: Globe2, color: '#059669' },
  pro: { icon: Rocket, color: '#d97706' },
  enterprise: { icon: Building2, color: 'var(--sc-ink)' },
  premium_server: { icon: Server, color: '#059669' }
};

// Server-managed plans may omit lane metadata; fall back to the plan-tier defaults.
const PLAN_RAM_LANES = { starter: 4, pro: 10, enterprise: 16, premium_server: 24 };

export default function PricingPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { country, setCountry, pricing, markets } = usePricingCountry('IN');
  const { config } = useSiteConfig();
  const searchParams = new URLSearchParams(location.search || '');
  const [billingMode, setBillingMode] = useState('subscriptions'); // 'subscriptions' | 'passes' | 'scrapes' | 'proof'
  const [annualBilling, setAnnualBilling] = useState(false);
  const [activatingTrial, setActivatingTrial] = useState(false);
  const [checkoutPlanId, setCheckoutPlanId] = useState('');
  const [checkoutError, setCheckoutError] = useState('');
  const [promoCodeInput, setPromoCodeInput] = useState('');
  const [appliedPromo, setAppliedPromo] = useState(() => {
    try { return JSON.parse(sessionStorage.getItem('lp_active_promo') || 'null'); } catch (_) { return null; }
  });

  const isOnboarding = searchParams.get('onboarding') === '1';
  const isUpgrade = searchParams.get('upgrade') === '1' || searchParams.get('expired') === '1';

  const handleStartFreeTrial = async () => {
    try {
      const raw = localStorage.getItem('scraper.session.v1') || sessionStorage.getItem('scraper.session.v1');
      const parsed = raw ? JSON.parse(raw) : null;
      if (!parsed?.token) {
        navigate('/signup?plan=starter');
        return;
      }
      setActivatingTrial(true);
      const res = await fetch(`${API_URL}/auth/select-plan`, {
        method: 'POST',
        cache: 'no-store',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...getDeviceHeaders(), Authorization: `Bearer ${parsed.token}` },
        body: JSON.stringify({ planId: 'starter' })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCheckoutError(data?.message || data?.error || 'Free trial already used on this device.');
        return;
      }
      const updated = { ...parsed, user: { ...(parsed.user || {}), ...(data.user || {}), planSelected: true } };
      const store = localStorage.getItem('scraper.session.v1') ? localStorage : sessionStorage;
      store.setItem('scraper.session.v1', JSON.stringify(updated));
      window.dispatchEvent(new CustomEvent('scraper:auth-changed', { detail: updated }));
      navigate('/?focus=search');
    } catch (_) {
      navigate('/?focus=search');
    } finally {
      setActivatingTrial(false);
    }
  };

  const handlePaidCheckout = async (planId) => {
    setCheckoutError('');
    const raw = localStorage.getItem('scraper.session.v1') || sessionStorage.getItem('scraper.session.v1');
    const parsed = raw ? JSON.parse(raw) : null;
    if (!parsed?.token) {
      navigate(`/signup?plan=${encodeURIComponent(planId)}&billing=${annualBilling ? 'annual' : 'monthly'}&country=${encodeURIComponent(country)}`);
      return;
    }
    const promo = activePromoForCc?.code || '';
    const billingCycle = annualBilling ? 'annual' : 'monthly';
    try {
      setCheckoutPlanId(planId);
      if (country === 'IN') {
        const ordRes = await fetch(`${API_URL}/payments/razorpay/create-order`, {
          method: 'POST',
          cache: 'no-store',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${parsed.token}` },
          body: JSON.stringify({ planId, country, promoCode: promo, billingCycle })
        });
        const ord = await ordRes.json();
        if (!ordRes.ok || !ord.orderId) throw new Error(ord.error || 'Could not initialize Razorpay checkout.');
        if (!window.Razorpay) {
          await new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = 'https://checkout.razorpay.com/v1/checkout.js';
            s.onload = resolve;
            s.onerror = () => reject(new Error('Failed to load Razorpay SDK'));
            document.head.appendChild(s);
          });
        }
        const rzp = new window.Razorpay({
          key: ord.keyId,
          amount: ord.amount,
          currency: ord.currency,
          name: 'Scraper',
          description: ord.planName || planId,
          order_id: ord.orderId,
          handler: async (resp) => {
            const vRes = await fetch(`${API_URL}/payments/razorpay/verify`, {
              method: 'POST',
              cache: 'no-store',
              credentials: 'include',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${parsed.token}` },
              body: JSON.stringify(resp)
            });
            const vData = await vRes.json();
            if (!vRes.ok || !vData.verified) { setCheckoutError(vData.error || 'Payment verification failed'); return; }
            const updated = { ...parsed, user: { ...(parsed.user || {}), ...(vData.user || {}), planSelected: true } };
            (localStorage.getItem('scraper.session.v1') ? localStorage : sessionStorage).setItem('scraper.session.v1', JSON.stringify(updated));
            window.dispatchEvent(new CustomEvent('scraper:auth-changed', { detail: updated }));
            navigate('/?focus=search');
          }
        });
        rzp.open();
        return;
      }
      const stRes = await fetch(`${API_URL}/payments/stripe/create-session`, {
        method: 'POST',
        cache: 'no-store',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${parsed.token}` },
        body: JSON.stringify({ planId, country, promoCode: promo, billingCycle })
      });
      const st = await stRes.json();
      if (!stRes.ok || !st.url) throw new Error(st.error || 'Could not initialize Stripe checkout.');
      window.location.href = st.url;
    } catch (err) {
      setCheckoutError(err.message || 'Checkout failed.');
    } finally {
      setCheckoutPlanId('');
    }
  };

  const fqCfg = config?.pricing?.freeQuota || { clientScrapes: 1, masterScrapes: 1 };
  const fc = Number(fqCfg.clientScrapes ?? 1);
  const fm = Number(fqCfg.masterScrapes ?? 1);
  const starterCard = (fc > 0 || fm > 0) ? [{
    id: 'starter',
    name: 'Starter Free',
    prices: { IN: 0, US: 0, GB: 0, AU: 0, AE: 0 },
    cadence: '1 per device',
    scrapesLabel: `${fc} Client + ${fm} Master`,
    ramLanes: 4,
    points: [`${fc} Free Client city scrape (all zones)`, `${fm} Free Master District/State scrape`, '1 free trial per computer · Free resume']
  }] : [];
  const rawPlans = Array.isArray(config?.pricing?.plans) && config.pricing.plans.length
    ? config.pricing.plans.filter((p) => p.active !== false)
    : FALLBACK_PLANS;
  const adminPlans = [...starterCard, ...rawPlans];
  const timePasses = Array.isArray(config?.pricing?.timePasses) && config.pricing.timePasses.length
    ? config.pricing.timePasses
    : TIME_PASSES;
  const scrapePacks = Array.isArray(config?.pricing?.payPerScrapePacks) && config.pricing.payPerScrapePacks.length
    ? config.pricing.payPerScrapePacks
    : PAY_PER_SCRAPE_PACKS;
  const offer = config?.pricing?.offerBanner || {};
  const paidComingSoon = config?.pricing?.paidPlansComingSoon !== false;
  const activePromoForCc = appliedPromo && (!appliedPromo.country || appliedPromo.country === 'ALL' || appliedPromo.country === country)
    ? appliedPromo
    : null;
  const discountPct = activePromoForCc && Number(activePromoForCc.discountPct) > 0
    ? Number(activePromoForCc.discountPct)
    : (offer.enabled && Number(offer.discountPct) > 0 ? Number(offer.discountPct) : 0);

  const applyPromoCode = async (e) => {
    e.preventDefault();
    const target = promoCodeInput.trim().toUpperCase();
    if (!target) return;
    try {
      const res = await fetch(`${API_URL}/promo/redeem`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: target, country })
      });
      const data = await res.json();
      if (res.ok && data?.ok) {
        setAppliedPromo(data);
        try { sessionStorage.setItem('lp_active_promo', JSON.stringify(data)); } catch (_) {}
      }
    } catch (_) {}
  };

  const headerRight = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
      <select
        id="pricingMarketSelect"
        name="pricingMarket"
        aria-label="Select pricing market"
        value={country}
        onChange={(e) => setCountry(e.target.value)}
        style={{ height: 32, padding: '0 8px', borderRadius: 8, border: '1px solid var(--sc-border-strong)', background: 'var(--sc-surface)', color: 'var(--sc-ink)', fontSize: 12, fontWeight: 700 }}
      >
        {markets.map((code) => (
          <option key={code} value={code}>{code} · {MARKET_NAMES[code] || code}</option>
        ))}
      </select>
      {billingMode === 'subscriptions' && (
        <button
          type="button"
          className={`lp-btn lp-btn--sm ${annualBilling ? 'lp-btn--emerald' : 'lp-btn--glass'}`}
          onClick={() => setAnnualBilling((v) => !v)}
        >
          {annualBilling ? 'Annual -20% Active' : 'Annual (-20%)'}
        </button>
      )}
    </div>
  );

  const renderScrapeCards = (items, kind) => (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 245px), 1fr))', gap: 14 }}>
      {items.map((item) => {
        const rawAmount = Number(item.prices?.[country] ?? item.prices?.US ?? 0);
        const finalAmount = rawAmount > 0 && discountPct > 0 ? Math.max(1, Math.round(rawAmount * (1 - discountPct / 100))) : rawAmount;
        const perScrape = item.scrapes > 0 ? (finalAmount / item.scrapes) : finalAmount;
        const perScrapeLabel = perScrape >= 10 ? Math.round(perScrape) : Number(perScrape.toFixed(2));
        const Icon = kind === 'passes' ? Clock : Coins;
        return (
          <article key={item.id} className={`sc-obsidian-card${item.popular ? ' is-popular' : ''}`} style={{ borderRadius: 16, padding: 18, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ width: 34, height: 34, borderRadius: 10, background: kind === 'passes' ? 'rgba(6,182,212,0.16)' : 'rgba(16,185,129,0.16)', color: kind === 'passes' ? '#38bdf8' : '#34d399', border: `1px solid ${kind === 'passes' ? 'rgba(56,189,248,0.34)' : 'rgba(52,211,153,0.34)'}`, display: 'grid', placeItems: 'center' }}>
                  <Icon size={17} />
                </span>
                <div>
                  <h2 style={{ margin: 0, fontSize: 15.5, fontWeight: 800, color: '#f8fafc' }}>{item.name}</h2>
                  <div style={{ fontSize: 11.5, color: '#94a3b8' }}>{item.badge || item.cadence}</div>
                </div>
              </div>
              {paidComingSoon && (
                <span style={{ padding: '2px 8px', borderRadius: 999, background: 'rgba(245,158,11,0.16)', border: '1px solid rgba(251,191,36,0.4)', color: '#fde68a', fontSize: 10, fontWeight: 800, whiteSpace: 'nowrap', flexShrink: 0 }}>COMING SOON</span>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
              <span style={{ fontSize: 28, fontWeight: 900, color: '#f8fafc' }}>{formatPlanPrice(finalAmount, country)}</span>
              <span style={{ fontSize: 11.5, fontWeight: 700, color: '#34d399' }}>~{formatPlanPrice(perScrapeLabel, country)} / scrape</span>
            </div>
            <ul style={{ listStyle: 'none', padding: 0, margin: '4px 0 auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
              {(item.points || []).map((pt) => (
                <li key={pt} style={{ display: 'flex', alignItems: 'flex-start', gap: 6, fontSize: 12.5, color: 'var(--sc-ink-2)' }}>
                  <Check size={14} color="#059669" style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>{pt}</span>
                </li>
              ))}
            </ul>
            <button
              type="button"
              disabled={paidComingSoon}
              onClick={() => !paidComingSoon && handlePaidCheckout(item.id)}
              className={`lp-btn lp-btn--md ${paidComingSoon ? 'lp-btn--glass' : (item.popular ? 'lp-btn--amber' : 'lp-btn--primary')}`}
              style={{ marginTop: 6, width: '100%' }}
            >
              <span>{paidComingSoon ? 'Coming Soon' : `Get ${item.name}`}</span>
              {!paidComingSoon && <ArrowRight size={14} />}
            </button>
          </article>
        );
      })}
    </div>
  );

  return (
    <SingleScreenShell
      title="Pricing & Plans"
      badge="Per Scrape · Never Per Lead"
      subtitle="Client + Master included"
      headerRight={headerRight}
    >
      <SeoHead
        title="Per-Scrape & Hourly Pricing — Never Per Lead | Scraper"
        description="We charge per scrape, never per lead. Client and Master included."
        path="/pricing"
      />
      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 10, overflow: 'hidden' }}>
        {(isOnboarding || isUpgrade || (offer.enabled && offer.headline) || activePromoForCc) && (
          <div style={{ padding: '9px 14px', borderRadius: 11, background: 'linear-gradient(90deg, rgba(245,158,11,0.14), rgba(16,185,129,0.11))', border: '1px solid rgba(251,191,36,0.34)', color: '#fde68a', fontSize: 12.5, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Tag size={14} color="#fbbf24" />
              {isUpgrade
                ? 'Your free scrapes (1 Client + 1 Master per device) are used — upgrade or apply a promo code below.'
                : isOnboarding
                  ? 'Step 2 of 2: Start Free (1 Client + 1 Master per device) or pick any Paid Plan below.'
                  : (activePromoForCc ? `Promo ${activePromoForCc.code} active (${discountPct}% off): ${activePromoForCc.headline}` : offer.headline)}
            </span>
            <form onSubmit={applyPromoCode} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <input id="pricing-promo-code" name="pricingPromoCode" aria-label="Promo code" value={promoCodeInput} onChange={(e) => setPromoCodeInput(e.target.value.toUpperCase())} placeholder={offer.couponCode || 'PROMO CODE'} style={{ width: 120, height: 28, padding: '0 9px', borderRadius: 7, border: '1px solid rgba(251,191,36,0.45)', background: '#060b14', color: '#f8fafc', caretColor: '#fbbf24', fontSize: 11, fontFamily: 'monospace', fontWeight: 800 }} />
              <button type="submit" className="lp-btn lp-btn--xs lp-btn--amber">Apply</button>
            </form>
          </div>
        )}
        {checkoutError && (
          <div style={{ padding: '8px 14px', borderRadius: 10, background: 'rgba(244,63,94,0.14)', border: '1px solid rgba(251,113,133,0.38)', color: '#fda4af', fontSize: 12.5, fontWeight: 700 }}>
            {checkoutError}
          </div>
        )}

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, flexShrink: 0, maxWidth: '100%' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, padding: 4, borderRadius: 11, background: 'var(--sc-surface)', border: '1px solid var(--sc-border)', maxWidth: '100%', boxSizing: 'border-box' }}>
            {[
              { id: 'subscriptions', label: 'Monthly Plans', icon: Server },
              { id: 'passes', label: 'Time Passes (1h / 5h / 1w)', icon: Clock },
              { id: 'scrapes', label: 'Pay-Per-Scrape Packs', icon: Coins },
              { id: 'proof', label: 'Real City Cost Proof', icon: MapPin }
            ].map((tab) => {
              const Icon = tab.icon;
              const active = billingMode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setBillingMode(tab.id)}
                  className={`lp-btn lp-btn--xs ${active ? 'lp-btn--primary' : 'lp-btn--ghost'}`}
                >
                  <Icon size={13} /> {tab.label}
                </button>
              );
            })}
          </div>
          <span style={{ fontSize: 12, color: 'var(--sc-ink-2)', fontWeight: 600 }}>
            Currency: <strong>{pricing.currency}</strong> · 1 Scrape = full city territory
          </span>
        </div>

        <div style={{ flex: 1, minHeight: 0, minWidth: 0, overflowY: 'auto', overflowX: 'hidden', paddingRight: 2 }}>
          {billingMode === 'passes' && renderScrapeCards(timePasses, 'passes')}
          {billingMode === 'scrapes' && renderScrapeCards(scrapePacks, 'scrapes')}
          {billingMode === 'subscriptions' && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 235px), 1fr))', gap: 14 }}>
              {adminPlans.map((plan) => {
                const styleMeta = PLAN_STYLE[plan.id] || PLAN_STYLE.pro;
                const Icon = styleMeta.icon;
                const rawMonthly = plan.prices && plan.prices[country] !== undefined ? Number(plan.prices[country]) : (plan.priceKey ? Number(pricing[plan.priceKey] || 0) : 0);
                const isMonthly = rawMonthly > 0 && String(plan.cadence || '').includes('month');
                const rawAmount = isMonthly && annualBilling ? Math.round(rawMonthly * 0.8) : rawMonthly;
                const finalAmount = rawAmount > 0 && discountPct > 0 ? Math.max(1, Math.round(rawAmount * (1 - discountPct / 100))) : rawAmount;
                const lanes = Number(plan.ramLanes || PLAN_RAM_LANES[plan.id] || 4);
                const isFree = plan.id === 'starter' || finalAmount === 0;
                return (
                  <article key={plan.id} className={`sc-obsidian-card${isFree ? ' is-free' : (plan.popular ? ' is-popular' : '')}`} style={{ borderRadius: 16, padding: 18, display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ width: 34, height: 34, borderRadius: 10, background: `${styleMeta.color}26`, color: styleMeta.color === 'var(--sc-ink)' ? '#e2e8f0' : styleMeta.color, border: '1px solid rgba(255,255,255,0.1)', display: 'grid', placeItems: 'center' }}>
                          <Icon size={17} />
                        </span>
                        <div>
                          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 800, color: '#f8fafc' }}>{plan.name}</h2>
                          <div style={{ fontSize: 11, color: '#94a3b8' }}>{plan.scrapesLabel || plan.blurb}</div>
                        </div>
                      </div>
                      {paidComingSoon && !isFree ? (
                        <span style={{ padding: '2px 8px', borderRadius: 999, background: 'rgba(245,158,11,0.16)', border: '1px solid rgba(251,191,36,0.4)', color: '#fde68a', fontSize: 10, fontWeight: 800, whiteSpace: 'nowrap', flexShrink: 0 }}>COMING SOON</span>
                      ) : plan.popular && !isFree && (
                        <span style={{ padding: '2px 8px', borderRadius: 999, background: 'linear-gradient(135deg, #f59e0b, #d97706)', color: '#04070d', fontSize: 10, fontWeight: 900 }}>POPULAR</span>
                      )}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                      <span style={{ fontSize: 28, fontWeight: 900, color: '#f8fafc' }}>{finalAmount === 0 ? 'Free' : formatPlanPrice(finalAmount, country)}</span>
                      <span style={{ fontSize: 11.5, color: '#94a3b8' }}>{plan.cadence}</span>
                    </div>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '4px 8px', borderRadius: 7, background: plan.id === 'premium_server' ? 'rgba(245,158,11,0.16)' : 'rgba(16,185,129,0.14)', border: `1px solid ${plan.id === 'premium_server' ? 'rgba(251,191,36,0.34)' : 'rgba(52,211,153,0.34)'}`, color: plan.id === 'premium_server' ? '#fde68a' : '#6ee7b7', fontSize: 11, fontWeight: 750, width: 'fit-content' }}>
                      {plan.id === 'premium_server' ? <><Server size={12} /> Dedicated Server RAM</> : <><Cpu size={12} /> Up to {lanes} RAM Lanes</>}
                    </div>
                    <ul style={{ listStyle: 'none', padding: 0, margin: '4px 0 auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {(plan.points || []).map((pt) => (
                        <li key={pt} style={{ display: 'flex', alignItems: 'flex-start', gap: 6, fontSize: 12, color: '#cbd5e1', lineHeight: 1.4 }}>
                          <Check size={14} color="#34d399" style={{ flexShrink: 0, marginTop: 2 }} />
                          <span>{pt}</span>
                        </li>
                      ))}
                    </ul>
                    <button
                      type="button"
                      disabled={(finalAmount === 0 && activatingTrial) || (!isFree && (paidComingSoon || checkoutPlanId === plan.id))}
                      onClick={() => {
                        if (finalAmount === 0) handleStartFreeTrial();
                        else if (!paidComingSoon) handlePaidCheckout(plan.id);
                      }}
                      className={`lp-btn lp-btn--md ${(!isFree && paidComingSoon) ? 'lp-btn--glass' : (isFree ? 'lp-btn--emerald' : (plan.popular ? 'lp-btn--amber' : 'lp-btn--primary'))}`}
                      style={{ marginTop: 6, width: '100%' }}
                    >
                      <span>{finalAmount === 0 ? (activatingTrial ? 'Activating...' : `Start Free (${fc} Client + ${fm} Master)`) : (paidComingSoon ? 'Coming Soon · Opening Shortly' : (checkoutPlanId === plan.id ? 'Opening Checkout...' : `Pay via ${country === 'IN' ? 'Razorpay' : 'Stripe'}`))}</span>
                      {(finalAmount === 0 || !paidComingSoon) && <ArrowRight size={14} />}
                    </button>
                  </article>
                );
              })}
            </div>
          )}
          {billingMode === 'proof' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <OutscraperCostCalculator country={country} />
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', gap: 14 }}>
                {CITY_SCRAPE_PROOFS.map((proof) => (
                  <div key={proof.city} style={{ padding: 16, borderRadius: 16, background: 'var(--sc-surface)', border: '1px solid var(--sc-border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                    <div>
                      <div style={{ fontWeight: 800, fontSize: 14, color: 'var(--sc-ink)' }}>{proof.query} in {proof.city}</div>
                      <div style={{ fontSize: 11.5, color: '#047857', fontWeight: 700 }}>{proof.estimatedCount} leads</div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontSize: 16, fontWeight: 900, color: 'var(--sc-ink)' }}>{proof.ourCost[country] || proof.ourCost.US}</div>
                      <div style={{ fontSize: 11, color: '#b91c1c', textDecoration: 'line-through' }}>{proof.competitorCost[country] || proof.competitorCost.US}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </SingleScreenShell>
  );
}
