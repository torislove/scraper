import React from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ArrowRight, Check, Sparkles, Zap, Rocket, Building2 } from 'lucide-react';
import LiquidButton from '../ui/LiquidButton';
import { FlagSphere } from '../ui/FlagChip';
import { useSiteConfig } from '../hooks/useSiteConfig';
import { usePricingCountry } from '../hooks/usePricingCountry';
import { formatPlanPrice } from '../data/pricingModels';

const DEFAULT_PLANS = [
  {
    id: 'starter',
    name: 'Starter',
    price: 'Free',
    cadence: '1 Client + 1 Master',
    icon: Zap,
    tone: '#0ea5e9',
    isPaid: false,
    points: ['1 Free Client city scrape (1 per device)', '1 Free Master District/State scrape', 'Free checkpointed resume across all zones']
  },
  {
    id: 'pro',
    name: 'Pro Growth',
    price: 'Local currency',
    cadence: '40 Scrapes / mo',
    icon: Rocket,
    tone: '#d97706',
    isPaid: true,
    points: ['Client + Master workspace', 'Monthly per-scrape allowance', 'Full Zone & CSV/vCard Exports']
  },
  {
    id: 'enterprise',
    name: 'Enterprise Master',
    price: 'Full Suite',
    cadence: '150 Scrapes / mo',
    icon: Building2,
    tone: '#0f172a',
    isPaid: true,
    points: ['Client + Master 5 Markets', 'Unlimited zone coverage', 'Dedicated priority server RAM']
  }
];

const MARKET_CODES = ['IN', 'US', 'GB', 'AU', 'AE'];

export default function PricingSection() {
  const { config } = useSiteConfig();
  const { country } = usePricingCountry('IN');
  const paidComingSoon = config?.pricing?.paidPlansComingSoon !== false;
  const fq = config?.pricing?.freeQuota || { clientScrapes: 1, masterScrapes: 1 };
  const livePlans = Array.isArray(config?.pricing?.plans) ? config.pricing.plans.filter((p) => p?.active !== false) : [];
  const pack1 = Array.isArray(config?.pricing?.payPerScrapePacks)
    ? config.pricing.payPerScrapePacks.find((p) => Number(p?.scrapes) === 1 || p?.id === 'pack_1_scrape')
    : null;
  const pack1Price = pack1?.prices?.[country] != null ? formatPlanPrice(pack1.prices[country], country) : '';

  const PLANS = DEFAULT_PLANS.map((base) => {
    if (base.id === 'starter') {
      const c = Number(fq.clientScrapes ?? 1);
      const m = Number(fq.masterScrapes ?? 1);
      return {
        ...base,
        price: c > 0 || m > 0 ? 'Free Trial' : (pack1Price || base.price),
        cadence: c > 0 || m > 0 ? `${c} Client + ${m} Master` : '1-Scrape Pack',
        points: c > 0 || m > 0
          ? [`${c} Free Client city scrape (1 per device)`, `${m} Free Master District/State scrape`, 'Free checkpointed resume across all zones']
          : ['Start with a 1-Scrape Pack (never expires)', 'Zero subscriptions required to try', 'Free checkpointed resume across all zones']
      };
    }
    const remote = livePlans.find((p) => p.id === base.id);
    if (!remote) return base;
    const rawVal = remote.prices?.[country];
    return {
      ...base,
      name: remote.name || base.name,
      price: rawVal != null ? formatPlanPrice(rawVal, country) : base.price,
      cadence: remote.cadence || base.cadence,
      points: [
        `${remote.ramLanes || (base.id === 'pro' ? 10 : 16)} User-RAM parallel lanes`,
        ...base.points.slice(0, 2)
      ]
    };
  });

  return (
    <section className="lv-section" id="pricing">
      <motion.div
        initial={{ y: 14 }}
        whileInView={{ y: 0 }}
        viewport={{ once: true, amount: 0.1 }}
        transition={{ duration: 0.45 }}
      >
        <span className="lv-eyebrow"><Sparkles size={12} /> Pricing</span>
        <h2 className="lv-title">{paidComingSoon ? 'Start free. Paid tiers opening soon.' : 'Start free. Upgrade securely via Razorpay or Stripe.'}</h2>
        <p className="lv-sub">
          Transparent local pricing for India, the US, the UK, Australia and the UAE.
          {paidComingSoon
            ? ' Paid plans are being enabled shortly.'
            : ' Start with a 1-Scrape Pack (₹299 / $9) or choose a Pass or Subscription plan. All sales are final and strictly non-refundable — cancel renewal anytime.'}
        </p>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 16 }} aria-label="Supported markets">
          {MARKET_CODES.map((code) => <FlagSphere key={code} code={code} size={22} />)}
        </div>
      </motion.div>

      <div className="lv-grid" style={{ marginTop: 24 }}>
        {PLANS.map((plan, index) => {
          const Icon = plan.icon;
          const badge = plan.isPaid && paidComingSoon ? 'Coming Soon' : plan.cadence;
          return (
            <motion.article
              className="lv-card"
              key={plan.id}
              initial={{ y: 16 }}
              whileInView={{ y: 0 }}
              viewport={{ once: true, amount: 0.1 }}
              transition={{ duration: 0.4, delay: index * 0.08 }}
              whileHover={{ y: -5 }}
              style={{ borderTop: `3px solid ${plan.tone}` }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span className="lv-icon" style={{ color: plan.tone }}><Icon size={17} /></span>
                {plan.isPaid && paidComingSoon && (
                  <span style={{ padding: '2px 8px', borderRadius: 999, background: '#fffbeb', border: '1px solid #fde68a', color: '#b45309', fontSize: 10, fontWeight: 800 }}>
                    COMING SOON
                  </span>
                )}
              </div>
              <h3>{plan.name}</h3>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, margin: '2px 0 8px' }}>
                <strong style={{ fontSize: 24 }}>{plan.price}</strong>
                <span style={{ fontSize: 12, opacity: 0.7 }}>{badge}</span>
              </div>
              <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 7 }}>
                {plan.points.map((point) => (
                  <li key={point} style={{ display: 'flex', gap: 7, alignItems: 'center', fontSize: 13 }}>
                    <Check size={13} style={{ color: plan.tone }} /> {point}
                  </li>
                ))}
              </ul>
            </motion.article>
          );
        })}
      </div>

      <div style={{ display: 'flex', justifyContent: 'center', marginTop: 26 }}>
        <Link to="/pricing" style={{ textDecoration: 'none' }}>
          <LiquidButton variant="gold" size="lg" icon={ArrowRight}>
            Compare all plans
          </LiquidButton>
        </Link>
      </div>
    </section>
  );
}
