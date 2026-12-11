/**
 * hud/leadIntel.js
 * Pure helpers that turn a raw streamed vendor into HUD intel:
 * rarity tier, filter predicates, display strings. No React, no side
 * effects — trivially testable and shared by LootFeed + Hud.
 */

export function pick(v, keys) {
  for (const k of keys) {
    const val = v?.[k];
    if (val != null && String(val).trim() && !/^n\/a$/i.test(String(val).trim())) return String(val).trim();
  }
  return '';
}

export const leadPhone = (v) => pick(v, ['phone', 'mobile', 'phoneNumber', 'phone_number', 'contactNumber', 'contact_number']);
export const leadEmail = (v) => pick(v, ['email', 'emailAddress', 'mail']);
export const leadWebsite = (v) => pick(v, ['website', 'site', 'url', 'webUrl']);
export const leadWhatsapp = (v) => pick(v, ['whatsapp', 'whatsappNumber', 'whatsapp_number']) || leadPhone(v);
export const leadSocial = (v) => pick(v, ['instagram', 'facebook', 'social', 'socials', 'instagramUrl', 'facebookUrl']);
export const leadSource = (v) => pick(v, ['source', 'engine', 'origin']).toLowerCase();
export const leadName = (v) => pick(v, ['name', 'title', 'businessName', 'business_name']);
export const leadArea = (v) => pick(v, ['area', 'locality', 'address', 'city', 'region']);

/** Proxy prefixes quarantined engine-side; a lead matching them is C-tier. */
const PROXY_HINTS = ['99806', '99807', '77956', '90366', '89711', '079479'];

export function isProxyLead(v) {
  const digits = leadPhone(v).replace(/\D/g, '');
  return PROXY_HINTS.some((p) => digits.includes(p));
}

/**
 * Rarity tier:
 *  S = mobile + email + website · A = mobile + (website|social)
 *  B = mobile only · C = proxy or partial contact
 */
export function tierOf(v) {
  const phone = leadPhone(v);
  const email = leadEmail(v);
  const site = leadWebsite(v);
  const social = leadSocial(v);
  if (isProxyLead(v)) return 'C';
  if (phone && email && site) return 'S';
  if (phone && (site || social)) return 'A';
  if (phone) return 'B';
  return 'C';
}

export const TIER_LABEL = { S: 'S-TIER', A: 'A-TIER', B: 'B-TIER', C: 'C-TIER' };

export function matchesFilter(v, filter) {
  const phone = leadPhone(v);
  switch (filter) {
    case 'S': return tierOf(v) === 'S';
    case 'MOBILE': return Boolean(phone) && !isProxyLead(v);
    case 'EMAIL': return Boolean(leadEmail(v));
    case 'WHATSAPP': return Boolean(leadWhatsapp(v));
    case 'JUSTDIAL': return leadSource(v).includes('justdial') || leadSource(v).includes('jd');
    case 'MAPS': return leadSource(v).includes('maps') || leadSource(v).includes('rpc') || leadSource(v).includes('direct');
    default: return true;
  }
}

export function matchesQuery(v, q) {
  if (!q) return true;
  const needle = q.toLowerCase();
  return [leadName(v), leadPhone(v), leadArea(v), leadEmail(v), leadWebsite(v)]
    .some((field) => field.toLowerCase().includes(needle));
}

/** Compact meta line: phone · email · area */
export function metaLine(v) {
  return [leadPhone(v), leadEmail(v), leadArea(v)].filter(Boolean).join(' · ') || 'Enriching…';
}

/** Rolling counter with tabular numerals so digits never jitter. */
export function fmt(n) {
  return Number(n || 0).toLocaleString('en-IN');
}