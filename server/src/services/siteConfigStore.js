'use strict';

/**
 * server/src/services/siteConfigStore.js
 * Persistent, Railway-volume-safe Admin Site Control Store:
 *   - Popups & live push campaigns
 *   - 5-market Pricing plans, active offers/coupons
 *   - Developer API interest leads & hashed API keys with per-minute rate limiting
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const STORAGE_DIR = process.env.STORAGE_ROOT
  ? path.resolve(process.env.STORAGE_ROOT)
  : path.resolve(__dirname, '../../data');
const CONFIG_FILE = path.join(STORAGE_DIR, 'site_config.json');

function buildDefaultConfig() {
  return {
    popups: [],
    pricing: {
      pricingVersion: 7,
      strictQuotaMode: true,
      paidPlansComingSoon: false,
      freeQuota: { clientScrapes: 1, masterScrapes: 1 },
      offerBanner: {
        enabled: true,
        headline: 'Save 20% across India, US, UK, AU & UAE with promo WELCOME20',
        discountPct: 20,
        couponCode: 'WELCOME20',
        expiresAt: '',
        ctaLabel: 'Apply Offer',
        ctaUrl: '/pricing'
      },
      promoCodes: [
        {
          id: 'prm_welcome20',
          code: 'WELCOME20',
          headline: '20% Off All Plans & Packs',
          country: 'ALL',
          discountPct: 20,
          bonusClientScrapes: 0,
          bonusMasterScrapes: 0,
          expiresAt: '',
          active: true,
          usedCount: 0,
          redeemedBy: []
        }
      ],
      plans: [
        {
          id: 'pro',
          name: 'Pro Growth',
          cadence: '/ month',
          blurb: '40 Full Scrapes / mo — unlimited leads inside each scrape',
          active: true,
          popular: true,
          scrapesLabel: '40 Full Scrapes / mo',
          points: ['40 full city/territory scrapes (never per lead)', 'Client + Master unlocked simultaneously', 'Email + Phone + WhatsApp + 10 User-RAM lanes'],
          prices: { IN: 3999, US: 69, GB: 55, AU: 105, AE: 249 }
        },
        {
          id: 'enterprise',
          name: 'Enterprise Master',
          cadence: '/ month',
          blurb: '150 Full Scrapes / mo — state-wide scale with zero per-lead tax',
          active: true,
          popular: false,
          scrapesLabel: '150 Full Scrapes / mo',
          points: ['150 full city/state scrapes (unlimited leads)', 'Client + Master simultaneously (5 Sovereign Countries)', 'Developer API v1 + up to 16 User-RAM lanes'],
          prices: { IN: 9999, US: 179, GB: 139, AU: 269, AE: 649 }
        },
        {
          id: 'premium_server',
          name: 'Premium Server Access',
          cadence: '/ month',
          blurb: '500 Full Scrapes / mo — Dedicated Server RAM, zero setup',
          active: true,
          popular: false,
          scrapesLabel: '500 Full Scrapes / mo',
          points: [
            '500 full scrapes/mo — zero queue, dedicated compute',
            'Client + Master simultaneously on Dedicated Server RAM',
            'Zero-queue priority multi-engine speed + 120 req/min API v1'
          ],
          prices: { IN: 19999, US: 349, GB: 279, AU: 529, AE: 1299 }
        }
      ],
      timePasses: [
        {
          id: 'pass_1h',
          name: '1-Hour Power Pass',
          windowLabel: 'Valid for 1 hour',
          scrapes: 5,
          badge: 'INSTANT SPRINT',
          blurb: '5 full city/district scrapes — unlimited leads inside each',
          points: ['5 full scrapes (never charged per lead)', 'Client + Master unlocked simultaneously', 'All Phone + Email + WhatsApp + CSV exports'],
          prices: { IN: 399, US: 12, GB: 9, AU: 18, AE: 45 }
        },
        {
          id: 'pass_5h',
          name: '5-Hour Sprint Pass',
          windowLabel: 'Valid for 5 hours',
          scrapes: 20,
          badge: 'MOST POPULAR',
          popular: true,
          blurb: '20 full scrapes in a 5-hour power window — zero per-lead cap',
          points: ['20 full city/district scrapes (unlimited leads)', 'Client + Master unlocked simultaneously', 'Instant CSV/JSON exports + priority enrichment'],
          prices: { IN: 999, US: 29, GB: 23, AU: 44, AE: 109 }
        },
        {
          id: 'pass_1w',
          name: '1-Week Growth Pass',
          windowLabel: 'Valid for 7 days',
          scrapes: 80,
          badge: 'FULL WEEK',
          blurb: '80 full scrapes across 7 days for campaigns & agencies',
          points: ['80 full city/state scrapes (unlimited leads)', 'Client + Master unlocked simultaneously', 'Priority enrichment + full territory exports'],
          prices: { IN: 2499, US: 59, GB: 47, AU: 89, AE: 219 }
        }
      ],
      payPerScrapePacks: [
        {
          id: 'pack_1_scrape',
          name: '1 Scrape Starter Pack',
          scrapes: 1,
          badge: 'TRY 1 FULL SCRAPE',
          blurb: '1 complete city/territory scrape — unlimited leads inside, never expires',
          points: ['1 full city/territory scrape (all zones & subcategories)', 'Client + Master unlocked · Free checkpointed resume', 'Phone + Email + WhatsApp + CSV/CRM export · Never expires'],
          prices: { IN: 299, US: 9, GB: 7, AU: 14, AE: 33 }
        },
        {
          id: 'pack_5_scrapes',
          name: '5 Scrapes Pack',
          scrapes: 5,
          badge: 'NEVER EXPIRES',
          blurb: 'Pay per scrape, never per lead — Client + Master together',
          points: ['5 full city/territory scrapes (unlimited leads each)', 'Client + Master unlocked simultaneously', 'Phone + Email + WhatsApp included · Never expires'],
          prices: { IN: 1199, US: 29, GB: 23, AU: 44, AE: 109 }
        },
        {
          id: 'pack_20_scrapes',
          name: '20 Scrapes Pack',
          scrapes: 20,
          badge: 'BEST VALUE',
          popular: true,
          blurb: '20 full scrapes — save 90%+ vs per-lead competitors',
          points: ['20 full city/district scrapes (unlimited leads each)', 'Client + Master unlocked simultaneously', 'Priority enrichment + CSV/JSON exports · Never expires'],
          prices: { IN: 3499, US: 89, GB: 71, AU: 135, AE: 329 }
        },
        {
          id: 'pack_100_scrapes',
          name: '100 Agency Scrapes Pack',
          scrapes: 100,
          badge: 'AGENCY BULK',
          blurb: 'Lowest cost per scrape for outbound teams & agencies',
          points: ['100 full city/state scrapes (unlimited leads each)', 'Client + Master simultaneously · Unlimited CSV exports', 'Priority server compute lane · Never expires'],
          prices: { IN: 11999, US: 299, GB: 239, AU: 449, AE: 1099 }
        }
      ]
    },
    updatedAt: new Date().toISOString()
  };
}

let state = buildDefaultConfig();

function mergeWithDefaults(parsed) {
  const def = buildDefaultConfig();
  if (!parsed || typeof parsed !== 'object') return def;
  const isV5 = Number(parsed.pricing?.pricingVersion || 0) >= 5;
  let plans = isV5 && Array.isArray(parsed.pricing?.plans) && parsed.pricing.plans.length
    ? parsed.pricing.plans.filter((p) => String(p?.id || '').toLowerCase() !== 'starter')
    : [...def.pricing.plans];
  const defaultPremium = def.pricing.plans.find((p) => p.id === 'premium_server');
  if (defaultPremium && !plans.some((p) => p.id === 'premium_server')) {
    plans.push(defaultPremium);
  }
  const timePasses = isV5 && Array.isArray(parsed.pricing?.timePasses) && parsed.pricing.timePasses.length
    ? parsed.pricing.timePasses
    : def.pricing.timePasses;
  const payPerScrapePacks = isV5 && Array.isArray(parsed.pricing?.payPerScrapePacks) && parsed.pricing.payPerScrapePacks.length
    ? [...parsed.pricing.payPerScrapePacks]
    : [...def.pricing.payPerScrapePacks];
  const defaultPack1 = def.pricing.payPerScrapePacks.find((p) => p.id === 'pack_1_scrape');
  if (defaultPack1 && !payPerScrapePacks.some((p) => p.id === 'pack_1_scrape')) {
    payPerScrapePacks.unshift(defaultPack1);
  }
  const promoCodes = Array.isArray(parsed.pricing?.promoCodes) && parsed.pricing.promoCodes.length
    ? parsed.pricing.promoCodes
    : def.pricing.promoCodes;
  const isV7 = Number(parsed.pricing?.pricingVersion || 0) >= 7;
  const rawFreeClient = Number(parsed.pricing?.freeQuota?.clientScrapes);
  const rawFreeMaster = Number(parsed.pricing?.freeQuota?.masterScrapes);
  const isLegacyUnmigrated = !isV7 && ((rawFreeClient === 0 && rawFreeMaster === 0) || (rawFreeClient === 5 && rawFreeMaster === 1));
  const freeQuota = isLegacyUnmigrated
    ? { ...def.pricing.freeQuota }
    : {
        clientScrapes: Math.max(0, Number(parsed.pricing?.freeQuota?.clientScrapes ?? def.pricing.freeQuota.clientScrapes)),
        masterScrapes: Math.max(0, Number(parsed.pricing?.freeQuota?.masterScrapes ?? def.pricing.freeQuota.masterScrapes))
      };
  const savedPopups = Array.isArray(parsed.popups) ? parsed.popups : [];
  const popups = savedPopups.length > 0 ? savedPopups : def.popups;
  return {
    popups,
    pricing: {
      pricingVersion: 7,
      strictQuotaMode: parsed.pricing?.strictQuotaMode !== undefined ? Boolean(parsed.pricing.strictQuotaMode) : true,
      paidPlansComingSoon: parsed.pricing?.paidPlansComingSoon !== undefined ? Boolean(parsed.pricing.paidPlansComingSoon) : false,
      freeQuota,
      offerBanner: { ...def.pricing.offerBanner, ...(parsed.pricing?.offerBanner || {}) },
      promoCodes,
      plans,
      timePasses,
      payPerScrapePacks
    },
    updatedAt: parsed.updatedAt || def.updatedAt
  };
}

function loadFromDisk() {
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      const raw = fs.readFileSync(CONFIG_FILE, 'utf8');
      state = mergeWithDefaults(JSON.parse(raw));
    }
  } catch (err) {
    console.error('[siteConfigStore] Failed to load config, using defaults:', err.message);
    state = buildDefaultConfig();
  }
}

function persistToDisk() {
  state.updatedAt = new Date().toISOString();
  try {
    if (!fs.existsSync(STORAGE_DIR)) fs.mkdirSync(STORAGE_DIR, { recursive: true });
    const tmp = `${CONFIG_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
    try {
      fs.renameSync(tmp, CONFIG_FILE);
    } catch (_) {
      fs.writeFileSync(CONFIG_FILE, JSON.stringify(state, null, 2), 'utf8');
      try { fs.unlinkSync(tmp); } catch (__) {}
    }
  } catch (err) {
    console.error('[siteConfigStore] Persist error:', err.message);
  }
}

loadFromDisk();

function sha256(val) {
  return crypto.createHash('sha256').update(String(val || '')).digest('hex');
}

function sanitizePopup(raw = {}) {
  const allowedFormats = new Set(['modal', 'sticky', 'slidein', 'widget', 'welcomemat']);
  const allowedThemes = new Set(['emerald', 'ocean', 'amber', 'midnight', 'clean']);
  const allowedTriggers = new Set(['immediate', 'delay', 'exit_intent', 'scroll']);
  const allowedFreq = new Set(['session', 'always', 'daily']);
  const allowedEditions = new Set(['all', 'client', 'master']);

  return {
    id: String(raw.id || `pop_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`),
    enabled: raw.enabled !== false,
    format: allowedFormats.has(raw.format) ? raw.format : 'modal',
    title: String(raw.title || '').trim().slice(0, 140),
    message: String(raw.message || '').trim().slice(0, 500),
    badgeText: String(raw.badgeText || '').trim().slice(0, 48),
    ctaLabel: String(raw.ctaLabel || '').trim().slice(0, 48),
    ctaUrl: String(raw.ctaUrl || '').trim().slice(0, 300),
    theme: allowedThemes.has(raw.theme) ? raw.theme : 'emerald',
    targetPages: Array.isArray(raw.targetPages) && raw.targetPages.length
      ? raw.targetPages.map((p) => String(p).trim()).filter(Boolean).slice(0, 12)
      : ['all'],
    edition: allowedEditions.has(raw.edition) ? raw.edition : 'all',
    trigger: allowedTriggers.has(raw.trigger) ? raw.trigger : 'delay',
    delaySec: Math.max(0, Math.min(120, Number(raw.delaySec) || 0)),
    frequency: allowedFreq.has(raw.frequency) ? raw.frequency : 'session',
    startsAt: raw.startsAt ? String(raw.startsAt) : '',
    endsAt: raw.endsAt ? String(raw.endsAt) : '',
    updatedAt: new Date().toISOString()
  };
}

function isPopupScheduledNow(popup, nowMs = Date.now()) {
  if (!popup || popup.enabled === false) return false;
  if (popup.startsAt) {
    const startMs = Date.parse(popup.startsAt);
    if (Number.isFinite(startMs) && nowMs < startMs) return false;
  }
  if (popup.endsAt) {
    const endMs = Date.parse(popup.endsAt);
    if (Number.isFinite(endMs) && nowMs > endMs) return false;
  }
  return true;
}

function getSiteConfig() {
  return { ...state };
}

function getPublicSiteConfig() {
  const now = Date.now();
  return {
    popups: state.popups.filter((p) => isPopupScheduledNow(p, now)),
    pricing: state.pricing,
    updatedAt: state.updatedAt
  };
}

function upsertPopup(raw) {
  const clean = sanitizePopup(raw);
  const idx = state.popups.findIndex((p) => p.id === clean.id);
  if (idx >= 0) state.popups[idx] = clean;
  else state.popups.unshift(clean);
  state.popups = state.popups.slice(0, 50);
  persistToDisk();
  return clean;
}

function deletePopup(id) {
  const before = state.popups.length;
  state.popups = state.popups.filter((p) => p.id !== String(id));
  if (state.popups.length !== before) persistToDisk();
  return before !== state.popups.length;
}

function resetPopups() {
  state.popups = [];
  persistToDisk();
}

function normalizePricesObj(prices = {}) {
  return {
    IN: Math.max(0, Number(prices?.IN ?? 0)),
    US: Math.max(0, Number(prices?.US ?? 0)),
    GB: Math.max(0, Number(prices?.GB ?? 0)),
    AU: Math.max(0, Number(prices?.AU ?? 0)),
    AE: Math.max(0, Number(prices?.AE ?? 0))
  };
}

function sanitizePromo(raw = {}) {
  const code = String(raw.code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24);
  const cc = String(raw.country || 'ALL').trim().toUpperCase();
  const allowedCc = new Set(['ALL', 'IN', 'US', 'GB', 'AU', 'AE']);
  return {
    id: String(raw.id || `prm_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`),
    code: code || `PROMO${Date.now().toString(36).slice(-4).toUpperCase()}`,
    headline: String(raw.headline || 'Special Promo Offer').trim().slice(0, 120),
    country: allowedCc.has(cc) ? cc : 'ALL',
    discountPct: Math.max(0, Math.min(95, Number(raw.discountPct) || 0)),
    bonusClientScrapes: Math.max(0, Math.min(500, Math.floor(Number(raw.bonusClientScrapes) || 0))),
    bonusMasterScrapes: Math.max(0, Math.min(100, Math.floor(Number(raw.bonusMasterScrapes) || 0))),
    expiresAt: String(raw.expiresAt || '').trim().slice(0, 64),
    active: raw.active !== false,
    usedCount: Math.max(0, Number(raw.usedCount || 0)),
    redeemedBy: Array.isArray(raw.redeemedBy) ? raw.redeemedBy.slice(0, 500) : []
  };
}

function updatePricing(patch = {}) {
  if (patch.strictQuotaMode !== undefined) {
    state.pricing.strictQuotaMode = Boolean(patch.strictQuotaMode);
  }
  if (patch.paidPlansComingSoon !== undefined) {
    state.pricing.paidPlansComingSoon = Boolean(patch.paidPlansComingSoon);
  }
  if (patch.freeQuota && typeof patch.freeQuota === 'object') {
    state.pricing.freeQuota = {
      clientScrapes: Math.max(0, Math.floor(Number(patch.freeQuota.clientScrapes ?? 1))),
      masterScrapes: Math.max(0, Math.floor(Number(patch.freeQuota.masterScrapes ?? 1)))
    };
  }
  if (patch.offerBanner && typeof patch.offerBanner === 'object') {
    state.pricing.offerBanner = {
      ...state.pricing.offerBanner,
      enabled: Boolean(patch.offerBanner.enabled),
      headline: String(patch.offerBanner.headline || '').trim().slice(0, 180),
      discountPct: Math.max(0, Math.min(90, Number(patch.offerBanner.discountPct) || 0)),
      couponCode: String(patch.offerBanner.couponCode || '').trim().toUpperCase().slice(0, 32),
      expiresAt: String(patch.offerBanner.expiresAt || '').trim().slice(0, 64),
      ctaLabel: String(patch.offerBanner.ctaLabel || 'View Pricing').trim().slice(0, 48),
      ctaUrl: String(patch.offerBanner.ctaUrl || '/pricing').trim().slice(0, 200)
    };
  }
  if (Array.isArray(patch.plans) && patch.plans.length) {
    state.pricing.plans = patch.plans.slice(0, 8).map((pl) => ({
      ...pl,
      id: String(pl.id || 'custom').trim().toLowerCase().slice(0, 32),
      name: String(pl.name || 'Plan').trim().slice(0, 48),
      cadence: String(pl.cadence || '/ month').trim().slice(0, 40),
      blurb: String(pl.blurb || '').trim().slice(0, 140),
      scrapesLabel: String(pl.scrapesLabel || '').trim().slice(0, 64),
      active: pl.active !== false,
      popular: Boolean(pl.popular),
      points: Array.isArray(pl.points) ? pl.points.map((x) => String(x).trim()).filter(Boolean).slice(0, 8) : [],
      prices: normalizePricesObj(pl.prices)
    }));
  }
  if (Array.isArray(patch.timePasses) && patch.timePasses.length) {
    state.pricing.timePasses = patch.timePasses.slice(0, 8).map((tp) => ({
      ...tp,
      name: String(tp.name || 'Time Pass').trim().slice(0, 48),
      scrapes: Math.max(1, Math.floor(Number(tp.scrapes || 5))),
      prices: normalizePricesObj(tp.prices)
    }));
  }
  if (Array.isArray(patch.payPerScrapePacks) && patch.payPerScrapePacks.length) {
    state.pricing.payPerScrapePacks = patch.payPerScrapePacks.slice(0, 8).map((pk) => ({
      ...pk,
      name: String(pk.name || 'Scrape Pack').trim().slice(0, 48),
      scrapes: Math.max(1, Math.floor(Number(pk.scrapes || 5))),
      prices: normalizePricesObj(pk.prices)
    }));
  }
  if (Array.isArray(patch.promoCodes)) {
    state.pricing.promoCodes = patch.promoCodes.slice(0, 30).map(sanitizePromo);
  }
  persistToDisk();
  return state.pricing;
}

function getPromosForCountry(countryCode = 'IN') {
  const cc = String(countryCode || 'IN').trim().toUpperCase();
  const now = Date.now();
  return (state.pricing?.promoCodes || [])
    .filter((p) => {
      if (!p || p.active === false) return false;
      if (p.country && p.country !== 'ALL' && p.country !== cc) return false;
      if (p.expiresAt) {
        const exp = Date.parse(p.expiresAt);
        if (Number.isFinite(exp) && exp <= now) return false;
      }
      return true;
    })
    .map(({ redeemedBy, ...safe }) => safe);
}

function upsertPromoCode(raw) {
  const clean = sanitizePromo(raw);
  const list = Array.isArray(state.pricing.promoCodes) ? [...state.pricing.promoCodes] : [];
  const idx = list.findIndex((p) => p.id === clean.id || p.code === clean.code);
  if (idx >= 0) list[idx] = { ...list[idx], ...clean, usedCount: list[idx].usedCount || 0, redeemedBy: list[idx].redeemedBy || [] };
  else list.unshift(clean);
  state.pricing.promoCodes = list.slice(0, 30);
  persistToDisk();
  return clean;
}

function deletePromoCode(idOrCode) {
  const target = String(idOrCode || '').trim().toUpperCase();
  const before = (state.pricing.promoCodes || []).length;
  state.pricing.promoCodes = (state.pricing.promoCodes || []).filter(
    (p) => String(p.id).toUpperCase() !== target && String(p.code).toUpperCase() !== target
  );
  if (state.pricing.promoCodes.length !== before) persistToDisk();
  return state.pricing.promoCodes.length !== before;
}

function redeemPromoCode({ code, country = 'IN', userId = '' } = {}) {
  const cleanCode = String(code || '').trim().toUpperCase();
  const cc = String(country || 'IN').trim().toUpperCase();
  if (!cleanCode) return { ok: false, statusCode: 400, error: 'Enter a promo code.' };
  const promo = (state.pricing?.promoCodes || []).find((p) => String(p.code).toUpperCase() === cleanCode);
  if (!promo || promo.active === false) {
    return { ok: false, statusCode: 404, error: `Promo code "${cleanCode}" is invalid or inactive.` };
  }
  if (promo.country && promo.country !== 'ALL' && promo.country !== cc) {
    return { ok: false, statusCode: 400, error: `Promo "${cleanCode}" is only valid for ${promo.country}.` };
  }
  if (promo.expiresAt && Number.isFinite(Date.parse(promo.expiresAt)) && Date.parse(promo.expiresAt) <= Date.now()) {
    return { ok: false, statusCode: 400, error: `Promo "${cleanCode}" has expired.` };
  }
  const uid = String(userId || '').trim();
  const alreadyRedeemed = Boolean(uid && Array.isArray(promo.redeemedBy) && promo.redeemedBy.includes(uid));
  const hasBonus = Number(promo.bonusClientScrapes || 0) > 0 || Number(promo.bonusMasterScrapes || 0) > 0;
  if (hasBonus && uid && !alreadyRedeemed) {
    promo.redeemedBy = [...(promo.redeemedBy || []), uid].slice(-500);
    promo.usedCount = Number(promo.usedCount || 0) + 1;
    persistToDisk();
  } else if (!hasBonus) {
    promo.usedCount = Number(promo.usedCount || 0) + 1;
    persistToDisk();
  }
  return {
    ok: true,
    code: promo.code,
    country: promo.country,
    headline: promo.headline,
    discountPct: Number(promo.discountPct || 0),
    bonusClientScrapes: alreadyRedeemed ? 0 : Number(promo.bonusClientScrapes || 0),
    bonusMasterScrapes: alreadyRedeemed ? 0 : Number(promo.bonusMasterScrapes || 0),
    alreadyRedeemed
  };
}

module.exports = {
  getSiteConfig,
  getPublicSiteConfig,
  upsertPopup,
  deletePopup,
  resetPopups,
  updatePricing,
  getPromosForCountry,
  upsertPromoCode,
  deletePromoCode,
  redeemPromoCode,
  sanitizePopup,
  loadFromDisk
};
