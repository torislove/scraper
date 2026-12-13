'use strict';

/**
 * server/src/services/apiPricingCatalog.js
 * Localized Per-Day & Per-Week Developer API Pricing Plans for Client & Master
 * across all sovereign & PPP countries (zero external calls).
 */

const COUNTRY_RATES = {
  IN: { currency: 'INR', symbol: '₹', clientDay: 1499, clientWeek: 6999, masterDay: 3499, masterWeek: 14999, rails: ['UPI / QR', 'Razorpay', 'Cards'] },
  US: { currency: 'USD', symbol: '$', clientDay: 29, clientWeek: 149, masterDay: 69, masterWeek: 349, rails: ['Stripe', 'Apple Pay', 'Cards'] },
  GB: { currency: 'GBP', symbol: '£', clientDay: 24, clientWeek: 119, masterDay: 55, masterWeek: 279, rails: ['Stripe', 'Apple Pay', 'Cards'] },
  AU: { currency: 'AUD', symbol: 'A$', clientDay: 45, clientWeek: 229, masterDay: 99, masterWeek: 499, rails: ['Stripe', 'Apple Pay', 'Cards'] },
  AE: { currency: 'AED', symbol: 'AED ', clientDay: 109, clientWeek: 549, masterDay: 249, masterWeek: 1249, rails: ['Stripe', 'Apple Pay', 'Cards'] },
  CA: { currency: 'CAD', symbol: 'C$', clientDay: 39, clientWeek: 199, masterDay: 89, masterWeek: 449, rails: ['Interac', 'Stripe', 'Cards'] },
  EU: { currency: 'EUR', symbol: '€', clientDay: 27, clientWeek: 139, masterDay: 64, masterWeek: 319, rails: ['SEPA', 'iDEAL', 'Cards'] },
  SG: { currency: 'SGD', symbol: 'S$', clientDay: 39, clientWeek: 199, masterDay: 89, masterWeek: 449, rails: ['PayNow', 'Stripe', 'Cards'] },
  NZ: { currency: 'NZD', symbol: 'NZ$', clientDay: 49, clientWeek: 249, masterDay: 109, masterWeek: 549, rails: ['Stripe', 'Apple Pay', 'Cards'] },
  BR: { currency: 'BRL', symbol: 'R$', clientDay: 149, clientWeek: 749, masterDay: 349, masterWeek: 1699, rails: ['Pix', 'Stripe', 'Cards'] },
  ZA: { currency: 'ZAR', symbol: 'R', clientDay: 549, clientWeek: 2699, masterDay: 1249, masterWeek: 5999, rails: ['PayFast', 'Stripe', 'Cards'] },
  SA: { currency: 'SAR', symbol: 'SAR ', clientDay: 109, clientWeek: 549, masterDay: 259, masterWeek: 1299, rails: ['Mada', 'Stripe', 'Cards'] }
};

const EUROZONE = new Set(['DE', 'FR', 'IT', 'ES', 'NL', 'BE', 'AT', 'PT', 'FI', 'IE', 'GR']);

function resolveCountryRate(countryCode = 'IN') {
  const cc = String(countryCode || 'IN').toUpperCase().trim();
  if (COUNTRY_RATES[cc]) return { country: cc, ...COUNTRY_RATES[cc] };
  if (EUROZONE.has(cc)) return { country: cc, ...COUNTRY_RATES.EU };
  return { country: cc || 'US', ...COUNTRY_RATES.US };
}

function applyOffer(basePrice, offer) {
  const cleanBase = Math.max(0, Number(basePrice) || 0);
  if (!offer || !offer.active) return { price: cleanBase, originalPrice: cleanBase, discountLabel: '' };
  const pct = Math.max(0, Math.min(90, Number(offer.discountPercent || 0)));
  const flat = Math.max(0, Number(offer.flatDiscount || 0));
  let finalPrice = cleanBase;
  let label = '';
  if (pct > 0) {
    finalPrice = Math.max(1, Math.round(cleanBase * (1 - pct / 100)));
    label = offer.label || `${pct}% OFF`;
  } else if (flat > 0) {
    finalPrice = Math.max(1, Math.round(cleanBase - flat));
    label = offer.label || 'SPECIAL OFFER';
  }
  return { price: finalPrice, originalPrice: cleanBase, discountLabel: label };
}

/**
 * Returns live Developer API Day & Week plans for any country, merging
 * Admin-configured country price overrides and active promotional offers.
 */
function getDeveloperApiPlans(countryCode = 'IN', adminOverrides = null) {
  const base = resolveCountryRate(countryCode);
  const overrides = (adminOverrides && typeof adminOverrides === 'object') ? adminOverrides : {};
  const countryOv = (overrides.countryRates && overrides.countryRates[base.country]) || {};
  const rate = {
    ...base,
    clientDay: Number(countryOv.clientDay) > 0 ? Number(countryOv.clientDay) : base.clientDay,
    clientWeek: Number(countryOv.clientWeek) > 0 ? Number(countryOv.clientWeek) : base.clientWeek,
    masterDay: Number(countryOv.masterDay) > 0 ? Number(countryOv.masterDay) : base.masterDay,
    masterWeek: Number(countryOv.masterWeek) > 0 ? Number(countryOv.masterWeek) : base.masterWeek
  };
  const globalOffer = overrides.offer && overrides.offer.active ? overrides.offer : null;
  const planOffer = (id) => (overrides.planOffers && overrides.planOffers[id]?.active) ? overrides.planOffers[id] : globalOffer;
  const fmt = (n) => `${rate.symbol}${Number(n).toLocaleString('en-US')}`;

  const mkPlan = (id, edition, window, durationHours, name, badge, basePrice, scrapesIncluded, rateLimitPerMin, scopeLabel, features) => {
    const priced = applyOffer(basePrice, planOffer(id));
    return {
      id,
      edition,
      window,
      durationHours,
      name,
      badge: priced.discountLabel || badge || '',
      price: priced.price,
      originalPrice: priced.originalPrice,
      formattedPrice: fmt(priced.price),
      formattedOriginalPrice: priced.price < priced.originalPrice ? fmt(priced.originalPrice) : '',
      hasOffer: priced.price < priced.originalPrice,
      scrapesIncluded,
      rateLimitPerMin,
      scopeLabel,
      features
    };
  };

  return {
    country: rate.country,
    currency: rate.currency,
    symbol: rate.symbol,
    rails: rate.rails,
    activeOffer: globalOffer ? { label: globalOffer.label || '', code: globalOffer.code || '', discountPercent: Number(globalOffer.discountPercent || 0) } : null,
    adminControlled: true,
    plans: [
      mkPlan('api_client_day', 'client', 'day', 24, 'Client API · Day Pass', '', rate.clientDay, 5, 600, 'City-level · All 3 Client APIs', [
        '5 full city scrapes / day (1 active at a time · free resume)',
        'Unlimited Taxonomies & Zones API lookups',
        '600 requests / min · Live SSE stream + CSV/JSON/vCard',
        'Universal CRM sync & HMAC-SHA256 webhooks'
      ]),
      mkPlan('api_client_week', 'client', 'week', 168, 'Client API · Week Pass', 'Popular', rate.clientWeek, 30, 1200, 'City-level · All 3 Client APIs', [
        '30 full city scrapes / week (1 active at a time · free resume)',
        'Unlimited Taxonomies & Zones API lookups',
        '1,200 requests / min · Live SSE stream + CSV/JSON/vCard',
        'Universal CRM auto-sync & HMAC-SHA256 webhooks'
      ]),
      mkPlan('api_master_day', 'master', 'day', 24, 'Master API · Day Pass', '', rate.masterDay, 1, 1200, 'District, County, Emirate & State · All 3 Master APIs', [
        '1 full District/State scrape / day (1 active at a time · free resume)',
        'Unlimited Master Taxonomies & Territories/Zones API',
        '1,200 requests / min · Multi-city checkpointed resume',
        'Priority CRM sync, bulk exports & HMAC webhooks'
      ]),
      mkPlan('api_master_week', 'master', 'week', 168, 'Master API · Week Pass', 'Best Value', rate.masterWeek, 5, 2400, 'District, County, Emirate & State · All 3 Master APIs', [
        '5 full District/State scrapes / week (1 active at a time · free resume)',
        'Unlimited Master Taxonomies & Territories/Zones API',
        '2,400 requests / min · Multi-city checkpointed resume',
        'Priority CRM auto-sync, bulk exports & HMAC webhooks'
      ])
    ]
  };
}

module.exports = {
  COUNTRY_RATES,
  resolveCountryRate,
  getDeveloperApiPlans
};
