'use strict';

/**
 * server/src/routes/paymentRoutes.js
 * Strict server-verified Razorpay (IN/Global) & Stripe (US/GB/AU/AE/Global) payment gateways.
 * Paid plans, time passes, and scrape packs ONLY activate after cryptographic signature/webhook verification.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Database = require('better-sqlite3');
const auth = require('../auth');
const siteConfigStore = require('../services/siteConfigStore');
const searchUsage = require('../services/searchUsage');
const { getPaymentProviderForCountry, PAYMENT_PROVIDERS_BY_COUNTRY } = require('../services/paymentConfig');
const { getDeveloperApiPlans } = require('../services/apiPricingCatalog');

const dbRoot = process.env.STORAGE_ROOT
  ? path.resolve(process.env.STORAGE_ROOT, String(process.env.SANDBOX_USER_ID || 'default'), 'db')
  : path.resolve(__dirname, '../../db');
fs.mkdirSync(dbRoot, { recursive: true });
const db = new Database(path.join(dbRoot, 'payments.sqlite'));
db.pragma('journal_mode = WAL');
db.pragma('busy_timeout = 5000');
db.exec(`
  CREATE TABLE IF NOT EXISTS payment_orders (
    order_id TEXT PRIMARY KEY,
    gateway TEXT NOT NULL,
    user_id TEXT NOT NULL,
    plan_id TEXT NOT NULL,
    country TEXT NOT NULL,
    currency TEXT NOT NULL,
    amount_minor INTEGER NOT NULL,
    promo_code TEXT DEFAULT '',
    billing_cycle TEXT DEFAULT 'monthly',
    status TEXT NOT NULL,
    payment_id TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_payment_orders_user ON payment_orders(user_id);
`);
try { db.exec("ALTER TABLE payment_orders ADD COLUMN billing_cycle TEXT DEFAULT 'monthly'"); } catch (_) {}

function findPlanCatalogEntry(planId) {
  const cleanId = String(planId || '').trim().toLowerCase();
  if (!cleanId || cleanId === 'starter') return null;
  const pricing = siteConfigStore.getSiteConfig()?.pricing || {};
  const pools = [
    ...(Array.isArray(pricing.plans) ? pricing.plans : []),
    ...(Array.isArray(pricing.timePasses) ? pricing.timePasses : []),
    ...(Array.isArray(pricing.payPerScrapePacks) ? pricing.payPerScrapePacks : []),
    ...(Array.isArray(pricing.apiPlans) ? pricing.apiPlans : []),
    ...(Array.isArray(pricing.apiCreditPacks) ? pricing.apiCreditPacks : [])
  ];
  return pools.find((p) => String(p?.id || '').trim().toLowerCase() === cleanId) || null;
}

const ANNUAL_SUBSCRIPTION_IDS = new Set(['pro', 'enterprise', 'premium_server', 'api_builder', 'api_scale', 'api_enterprise']);

function applyPromoToAmount(baseAmount, planId, country, promoCode) {
  const cleanPromo = String(promoCode || '').trim().toUpperCase();
  if (!cleanPromo) return { amount: baseAmount, discountAmount: 0, appliedPromo: '', headline: '', valid: false };
  const promos = siteConfigStore.getSiteConfig()?.pricing?.promoCodes || [];
  const isApiPlan = String(planId || '').toLowerCase().startsWith('api_');
  const cc = String(country || 'IN').toUpperCase();
  const match = promos.find((pr) => {
    if (!pr || pr.active === false) return false;
    if (String(pr.code || '').trim().toUpperCase() !== cleanPromo) return false;
    const prCc = String(pr.country || 'ALL').toUpperCase();
    if (prCc !== 'ALL' && prCc !== cc) return false;
    if (pr.expiresAt && Date.parse(pr.expiresAt) <= Date.now()) return false;
    const maxUses = Number(pr.maxUses || 0);
    if (maxUses > 0 && Number(pr.usedCount || 0) >= maxUses) return false;
    const scope = String(pr.appliesTo || 'all').toLowerCase();
    if (scope === 'api' && !isApiPlan) return false;
    if (scope === 'consumer' && isApiPlan) return false;
    return true;
  });
  if (!match) return { amount: baseAmount, discountAmount: 0, appliedPromo: '', headline: '', valid: false };
  let nextAmount = baseAmount;
  const dtype = String(match.discountType || 'percent').toLowerCase();
  if (dtype === 'flat' && Number(match.flatDiscount || 0) > 0) {
    nextAmount = Math.max(1, Math.round((baseAmount - Number(match.flatDiscount)) * 100) / 100);
  } else if (Number(match.discountPct || 0) > 0) {
    const pct = Math.min(90, Math.max(0, Number(match.discountPct)));
    nextAmount = Math.max(1, Math.round(baseAmount * (1 - pct / 100) * 100) / 100);
  }
  const discountAmount = Math.max(0, Math.round((baseAmount - nextAmount) * 100) / 100);
  return { amount: nextAmount, discountAmount, appliedPromo: cleanPromo, headline: String(match.headline || `${match.discountPct || 0}% OFF`), valid: discountAmount > 0 };
}

function resolvePlanOrderAmount(planId, country = 'IN', promoCode = '', billingCycle = 'monthly') {
  const cleanId = String(planId || '').trim().toLowerCase();
  const cc = String(country || 'IN').toUpperCase().trim();
  const cycle = String(billingCycle || 'monthly').toLowerCase() === 'annual' && ANNUAL_SUBSCRIPTION_IDS.has(cleanId) ? 'annual' : 'monthly';
  const devOverrides = siteConfigStore.getSiteConfig()?.pricing?.developerApiPricing || null;
  const devCatalog = getDeveloperApiPlans(cc, devOverrides);
  const devPlan = (devCatalog.plans || []).find((p) => p.id === cleanId);
  if (devPlan) {
    const origAmount = Math.max(1, Number(devPlan.price) || 0);
    const promo = applyPromoToAmount(origAmount, devPlan.id, devCatalog.country, promoCode);
    return {
      planId: devPlan.id,
      planName: devPlan.name,
      country: devCatalog.country,
      currency: devCatalog.currency,
      symbol: devCatalog.symbol || '$',
      billingCycle: 'one_time',
      originalAmount: origAmount,
      discountAmount: promo.discountAmount,
      amountMajor: promo.amount,
      amountMinor: Math.max(100, Math.round(promo.amount * 100)),
      promoCode: promo.appliedPromo || devCatalog.activeOffer?.code || '',
      promoHeadline: promo.headline || ''
    };
  }
  const plan = findPlanCatalogEntry(planId);
  if (!plan) {
    throw Object.assign(new Error(`Unknown or non-billable plan: ${planId}`), { statusCode: 400 });
  }
  const provider = getPaymentProviderForCountry(cc);
  const rawPrice = plan.prices?.[cc] ?? plan.prices?.IN ?? plan.prices?.US ?? Object.values(plan.prices || {})[0];
  const numericPrice = typeof rawPrice === 'object' && rawPrice !== null ? Number(rawPrice.amount) : Number(rawPrice);
  if (!Number.isFinite(numericPrice) || numericPrice <= 0) {
    throw Object.assign(new Error(`Pricing not configured for ${planId} in ${cc}.`), { statusCode: 400 });
  }
  const origAmount = cycle === 'annual' ? Math.round(numericPrice * 12 * 0.8) : numericPrice;
  const currency = String((typeof rawPrice === 'object' && rawPrice?.currency) || provider.currency || 'INR').toUpperCase();
  const promo = applyPromoToAmount(origAmount, plan.id, cc, promoCode);
  return {
    planId: String(plan.id),
    planName: String(plan.name || plan.id),
    country: cc,
    currency,
    symbol: provider.symbol || '$',
    billingCycle: cycle,
    originalAmount: origAmount,
    discountAmount: promo.discountAmount,
    amountMajor: promo.amount,
    amountMinor: Math.max(100, Math.round(promo.amount * 100)),
    promoCode: promo.appliedPromo,
    promoHeadline: promo.headline
  };
}

function verifyRazorpaySignature({ orderId, paymentId, signature, secret }) {
  const key = String(secret || process.env.RAZORPAY_KEY_SECRET || '').trim();
  if (!key || !orderId || !paymentId || !signature) return false;
  const expected = crypto.createHmac('sha256', key).update(`${orderId}|${paymentId}`).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(String(signature).trim(), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function verifyRazorpayWebhookSignature(rawBody, signature, secret) {
  const key = String(secret || process.env.RAZORPAY_WEBHOOK_SECRET || process.env.RAZORPAY_KEY_SECRET || '').trim();
  if (!key || !rawBody || !signature) return false;
  const expected = crypto.createHmac('sha256', key).update(rawBody).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(String(signature).trim(), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function verifyStripeSignature(rawBody, sigHeader, secret) {
  const key = String(secret || process.env.STRIPE_WEBHOOK_SECRET || '').trim();
  if (!key || !rawBody || !sigHeader) return false;
  const parts = Object.fromEntries(
    String(sigHeader).split(',').map((kv) => kv.trim().split('=')).filter(([k, v]) => k && v)
  );
  if (!parts.t || !parts.v1) return false;
  const expected = crypto.createHmac('sha256', key).update(`${parts.t}.${rawBody}`).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(String(parts.v1).trim(), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function activatePaidPlanForUser(userId, planId, orderId = '', paymentId = '', billingCycle = 'monthly') {
  const cleanUserId = String(userId || '').trim();
  const cleanPlanId = String(planId || '').trim().toLowerCase();
  if (!cleanUserId || !cleanPlanId) return null;
  const devPlan = (getDeveloperApiPlans('IN').plans || []).find((p) => p.id === cleanPlanId);
  if (devPlan) {
    const userRec = auth.getUserById(cleanUserId);
    siteConfigStore.createApiKey({
      label: devPlan.name,
      ownerUserId: cleanUserId,
      ownerEmail: userRec?.email || '',
      editionScope: devPlan.edition,
      createdBy: 'admin',
      apiTier: devPlan.id,
      billingWindow: devPlan.window,
      scrapeCredits: devPlan.scrapesIncluded,
      rateLimitPerMin: devPlan.rateLimitPerMin
    });
    if (orderId) {
      db.prepare('UPDATE payment_orders SET status=?, payment_id=?, updated_at=? WHERE order_id=?')
        .run('paid', String(paymentId || ''), new Date().toISOString(), String(orderId));
    }
    return userRec || { id: cleanUserId, plan: cleanPlanId };
  }
  const quotaState = searchUsage.activatePaidPlan(cleanUserId, cleanPlanId, { billingCycle });
  const updated = auth.updateUser(cleanUserId, {
    plan: cleanPlanId,
    planSelected: true,
    requestedPlan: '',
    deviceTrialBlocked: false,
    scrapesRemaining: quotaState?.remaining_scrapes ?? undefined,
    planExpiresAt: quotaState?.expires_at ?? undefined
  });
  if (orderId) {
    db.prepare('UPDATE payment_orders SET status=?, payment_id=?, updated_at=? WHERE order_id=?')
      .run('paid', String(paymentId || ''), new Date().toISOString(), String(orderId));
  }
  return updated;
}

function registerPaymentRoutes(app, { requireAuth } = {}) {
  app.get('/api/payments/config', (req, res) => {
    const rzpKey = String(process.env.RAZORPAY_KEY_ID || '').trim();
    const rzpSecret = String(process.env.RAZORPAY_KEY_SECRET || '').trim();
    const stripeSecret = String(process.env.STRIPE_SECRET_KEY || '').trim();
    res.json({
      ok: true,
      razorpayEnabled: Boolean(rzpKey && rzpSecret),
      razorpayKeyId: rzpKey && rzpSecret ? rzpKey : '',
      stripeEnabled: Boolean(stripeSecret),
      providers: PAYMENT_PROVIDERS_BY_COUNTRY
    });
  });

  app.post('/api/payments/validate-promo', (req, res) => {
    try {
      const { planId, country = 'IN', billingCycle = 'monthly', promoCode = '' } = req.body || {};
      if (!planId || !String(promoCode || '').trim()) {
        return res.status(400).json({ ok: false, valid: false, error: 'planId and promoCode are required.' });
      }
      const quote = resolvePlanOrderAmount(planId, country, promoCode, billingCycle);
      const valid = Boolean(quote.promoCode && quote.discountAmount > 0);
      return res.json({
        ok: true,
        valid,
        planId: quote.planId,
        country: quote.country,
        currency: quote.currency,
        symbol: quote.symbol,
        originalAmount: quote.originalAmount,
        discountAmount: quote.discountAmount,
        finalAmount: quote.amountMajor,
        promoCode: valid ? quote.promoCode : '',
        headline: quote.promoHeadline || '',
        error: valid ? '' : 'Promo code is invalid, expired, or not applicable to this plan.'
      });
    } catch (err) {
      return res.status(err.statusCode || 400).json({ ok: false, valid: false, error: err.message });
    }
  });

  app.get('/api/admin/payments/overview', (req, res) => {
    const actor = req.adminUser || req.user;
    let isAdmin = actor?.role === 'admin' || actor?.role === 'superadmin';
    if (!isAdmin) {
      const hdr = String(req.headers?.authorization || '');
      const tok = hdr.startsWith('Bearer ') ? hdr.slice(7).trim() : '';
      const verified = tok ? auth.verifyToken(tok) : null;
      isAdmin = verified?.role === 'admin' || verified?.role === 'superadmin';
    }
    if (!isAdmin) return res.status(403).json({ ok: false, error: 'Admin access required.' });
    const rzpKey = String(process.env.RAZORPAY_KEY_ID || '').trim();
    const rzpSecret = String(process.env.RAZORPAY_KEY_SECRET || '').trim();
    const rzpWh = String(process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();
    const stripeKey = String(process.env.STRIPE_SECRET_KEY || '').trim();
    const stripeWh = String(process.env.STRIPE_WEBHOOK_SECRET || '').trim();
    const apiBase = String(process.env.PUBLIC_API_URL || 'https://api.scraper.co.in').replace(/\/+$/, '');
    const recentOrders = db.prepare('SELECT * FROM payment_orders ORDER BY created_at DESC LIMIT 50').all();
    const paidRows = db.prepare("SELECT currency, amount_minor, promo_code FROM payment_orders WHERE status='paid'").all();
    const pendingCount = Number(db.prepare("SELECT COUNT(*) AS c FROM payment_orders WHERE status='created'").get()?.c || 0);
    const totalRevenueByCurrency = {};
    let promoRedemptions = 0;
    for (const row of paidRows) {
      const cur = String(row.currency || 'INR').toUpperCase();
      totalRevenueByCurrency[cur] = (totalRevenueByCurrency[cur] || 0) + Math.round((Number(row.amount_minor || 0) / 100) * 100) / 100;
      if (row.promo_code) promoRedemptions += 1;
    }
    res.json({
      ok: true,
      razorpay: {
        configured: Boolean(rzpKey && rzpSecret),
        mode: !rzpKey ? 'missing' : rzpKey.startsWith('rzp_live_') ? 'live' : 'test',
        keyIdMasked: rzpKey ? `${rzpKey.slice(0, 10)}••••${rzpKey.slice(-4)}` : '',
        webhookSecretConfigured: Boolean(rzpWh),
        webhookUrl: `${apiBase}/api/payments/razorpay/webhook`
      },
      stripe: {
        configured: Boolean(stripeKey),
        mode: !stripeKey ? 'missing' : stripeKey.startsWith('sk_live_') ? 'live' : 'test',
        webhookSecretConfigured: Boolean(stripeWh),
        webhookUrl: `${apiBase}/api/payments/stripe/webhook`
      },
      stats: {
        totalPaidOrders: paidRows.length,
        pendingOrders: pendingCount,
        promoRedemptions,
        totalRevenueByCurrency
      },
      recentOrders
    });
  });

  app.post('/api/payments/razorpay/create-order', requireAuth, async (req, res) => {
    try {
      const rzpKey = String(process.env.RAZORPAY_KEY_ID || '').trim();
      const rzpSecret = String(process.env.RAZORPAY_KEY_SECRET || '').trim();
      if (!rzpKey || !rzpSecret) {
        return res.status(503).json({ ok: false, error: 'Razorpay gateway is not configured on this server (missing RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET).' });
      }
      const { planId, country = 'IN', promoCode = '', billingCycle = 'monthly' } = req.body || {};
      const quote = resolvePlanOrderAmount(planId, country, promoCode, billingCycle);
      const authHeader = `Basic ${Buffer.from(`${rzpKey}:${rzpSecret}`).toString('base64')}`;
      const rzpResp = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        headers: { Authorization: authHeader, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: quote.amountMinor,
          currency: quote.currency,
          receipt: `rcpt_${Date.now()}_${req.user.id.slice(-6)}`,
          notes: { userId: req.user.id, planId: quote.planId, country: quote.country, promoCode: quote.promoCode }
        }),
        signal: AbortSignal.timeout(10000)
      });
      const order = await rzpResp.json().catch(() => ({}));
      if (!rzpResp.ok || !order.id) {
        return res.status(502).json({ ok: false, error: order?.error?.description || 'Failed to create Razorpay order.' });
      }
      const now = new Date().toISOString();
      db.prepare(`INSERT OR REPLACE INTO payment_orders
        (order_id, gateway, user_id, plan_id, country, currency, amount_minor, promo_code, billing_cycle, status, payment_id, created_at, updated_at)
        VALUES (?, 'razorpay', ?, ?, ?, ?, ?, ?, ?, 'created', '', ?, ?)`)
        .run(order.id, req.user.id, quote.planId, quote.country, quote.currency, quote.amountMinor, quote.promoCode, quote.billingCycle || 'monthly', now, now);
      return res.json({
        ok: true,
        gateway: 'razorpay',
        keyId: rzpKey,
        orderId: order.id,
        amount: quote.amountMinor,
        currency: quote.currency,
        planId: quote.planId,
        planName: quote.planName
      });
    } catch (err) {
      return res.status(err.statusCode || 500).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/payments/razorpay/verify', requireAuth, (req, res) => {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body || {};
    if (!verifyRazorpaySignature({ orderId: razorpay_order_id, paymentId: razorpay_payment_id, signature: razorpay_signature })) {
      return res.status(403).json({ ok: false, error: 'Invalid Razorpay payment signature.' });
    }
    const order = db.prepare('SELECT * FROM payment_orders WHERE order_id=?').get(String(razorpay_order_id));
    if (!order || order.user_id !== req.user.id) {
      return res.status(404).json({ ok: false, error: 'Payment order not found for this account.' });
    }
    if (order.status === 'paid') {
      return res.json({ ok: true, verified: true, alreadyActive: true, user: auth.getUserById(order.user_id) });
    }
    if (order.status !== 'created') {
      return res.status(409).json({ ok: false, error: 'This payment order is no longer available for verification.' });
    }
    const updated = activatePaidPlanForUser(order.user_id, order.plan_id, order.order_id, razorpay_payment_id, order.billing_cycle || 'monthly');
    return res.json({ ok: true, verified: true, user: updated });
  });

  app.post('/api/payments/razorpay/webhook', (req, res) => {
    const rawBody = typeof req.rawBody === 'string' ? req.rawBody : JSON.stringify(req.body || {});
    if (!verifyRazorpayWebhookSignature(rawBody, req.headers['x-razorpay-signature'])) {
      return res.status(403).json({ ok: false, error: 'Invalid webhook signature.' });
    }
    const ev = req.body || {};
    if (ev.event === 'payment.captured') {
      const entity = ev.payload?.payment?.entity || {};
      const order = entity.order_id ? db.prepare('SELECT * FROM payment_orders WHERE order_id=?').get(String(entity.order_id)) : null;
      if (order && order.status !== 'paid') {
        activatePaidPlanForUser(order.user_id, order.plan_id, order.order_id, entity.id || '', order.billing_cycle || 'monthly');
      }
    }
    return res.json({ ok: true });
  });

  app.post('/api/payments/stripe/create-session', requireAuth, async (req, res) => {
    try {
      const stripeSecret = String(process.env.STRIPE_SECRET_KEY || '').trim();
      if (!stripeSecret) {
        return res.status(503).json({ ok: false, error: 'Stripe gateway is not configured on this server (missing STRIPE_SECRET_KEY).' });
      }
      const { planId, country = 'US', promoCode = '', billingCycle = 'monthly', successUrl = '', cancelUrl = '' } = req.body || {};
      const quote = resolvePlanOrderAmount(planId, country, promoCode, billingCycle);
      const origin = String(req.headers.origin || 'https://scraper.co.in').replace(/\/+$/, '');
      const params = new URLSearchParams({
        mode: 'payment',
        success_url: successUrl || `${origin}/pricing?payment=success&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: cancelUrl || `${origin}/pricing?payment=cancelled`,
        'line_items[0][price_data][currency]': quote.currency.toLowerCase(),
        'line_items[0][price_data][product_data][name]': quote.planName,
        'line_items[0][price_data][unit_amount]': String(quote.amountMinor),
        'line_items[0][quantity]': '1',
        'metadata[userId]': req.user.id,
        'metadata[planId]': quote.planId,
        'metadata[country]': quote.country
      });
      const stResp = await fetch('https://api.stripe.com/v1/checkout/sessions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${stripeSecret}`,
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: params.toString(),
        signal: AbortSignal.timeout(10000)
      });
      const session = await stResp.json().catch(() => ({}));
      if (!stResp.ok || !session.id || !session.url) {
        return res.status(502).json({ ok: false, error: session?.error?.message || 'Failed to create Stripe checkout session.' });
      }
      const now = new Date().toISOString();
      db.prepare(`INSERT OR REPLACE INTO payment_orders
        (order_id, gateway, user_id, plan_id, country, currency, amount_minor, promo_code, billing_cycle, status, payment_id, created_at, updated_at)
        VALUES (?, 'stripe', ?, ?, ?, ?, ?, ?, ?, 'created', '', ?, ?)`)
        .run(session.id, req.user.id, quote.planId, quote.country, quote.currency, quote.amountMinor, quote.promoCode, quote.billingCycle || 'monthly', now, now);
      return res.json({ ok: true, gateway: 'stripe', sessionId: session.id, url: session.url, amount: quote.amountMinor, currency: quote.currency });
    } catch (err) {
      return res.status(err.statusCode || 500).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/payments/stripe/webhook', (req, res) => {
    const rawBody = typeof req.rawBody === 'string' ? req.rawBody : JSON.stringify(req.body || {});
    if (!verifyStripeSignature(rawBody, req.headers['stripe-signature'])) {
      return res.status(403).json({ ok: false, error: 'Invalid Stripe webhook signature.' });
    }
    const ev = req.body || {};
    if (ev.type === 'checkout.session.completed') {
      const sess = ev.data?.object || {};
      const order = sess.id ? db.prepare('SELECT * FROM payment_orders WHERE order_id=?').get(String(sess.id)) : null;
      const paid = sess.payment_status === 'paid' ||
        (Number(order?.amount_minor) === 0 && sess.payment_status === 'no_payment_required');
      if (order && paid && order.status === 'created') {
        activatePaidPlanForUser(order.user_id, order.plan_id, sess.id, sess.payment_intent || '', order.billing_cycle || 'monthly');
      }
    }
    return res.json({ ok: true });
  });
}

module.exports = {
  registerPaymentRoutes,
  resolvePlanOrderAmount,
  verifyRazorpaySignature,
  verifyRazorpayWebhookSignature,
  verifyStripeSignature,
  activatePaidPlanForUser
};
