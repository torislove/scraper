'use strict';

/**
 * contract.js
 * Standardized Engine Contract & Normalized Lead Schema.
 */

const crypto = require('crypto');
const { parsePhoneDetails, isDummyPhoneDigits, isVirtualProxyInPhone, isCoordinateLikePhone, BLACKLISTED_PHONES } = require('./phoneUtils');
const { parseAddress, normalizeStateForCountry } = require('../services/addressParser');
const { sanitizeSafeUrl } = require('../middleware/security');
const { sanitizeSocialUrl, getRegistrableDomain } = require('../taxonomy/safetyFilter');

function generateLeadId(lead) {
  const parts = [
    lead.name || '',
    lead.phone || lead.mobilePhone || '',
    lead.address || lead.locality || lead.city || '',
    lead.country || ''
  ].map(s => String(s).toLowerCase().replace(/[^a-z0-9]/g, ''));
  return 'lead_' + crypto.createHash('sha256').update(parts.join('_')).digest('hex').slice(0, 16);
}

function buildFallbackMapsLink(raw, name, locality, city) {
  const explicit = String(raw.mapsLink || raw.googleMapsUrl || raw.link || '').trim();
  if (explicit) return explicit.replace(/%26amp%3B/gi, '%26').replace(/&amp;/gi, '&');
  if (raw.place_id || raw.placeId) {
    return `https://www.google.com/maps/place/?q=place_id:${raw.place_id || raw.placeId}`;
  }
  const lat = Number(raw.lat ?? raw.latitude);
  const lng = Number(raw.lng ?? raw.longitude);
  const label = [decodeHtmlEntities(name), decodeHtmlEntities(locality), decodeHtmlEntities(city)].filter(Boolean).join(', ');
  if (label) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(label)}`;
  }
  if (Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)) {
    return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
  }
  return '';
}

const BARE_ADDRESS_TOKEN_RE = /^(?:\d+[a-z]?|cross|road|rd\.?|main|colony|lane|street|st\.?|ave\.?|avenue|block|sector|phase|plot|floor|shop|no\.?|buildings?(?:\s+[a-z0-9]+)?|[a-z]\s+(?:and|&)\s+[a-z]|suite\s*[\w-]*|ste\.?\s*[\w-]*|unit\s*[\w-]*|wing\s*[\w-]*|tower\s*[\w-]*|p\.?\s*o\.?\s*box\s*\d*)$/i;
const ISO_ONLY_LOC_RE = /^(?:IN|US|GB|UK|AU|AE|UAE|CA|DE|FR)$/i;
function sanitizeZoneToken(val = '') {
  const clean = decodeHtmlEntities(val);
  if (!clean || clean.length < 2 || BARE_ADDRESS_TOKEN_RE.test(clean) || ISO_ONLY_LOC_RE.test(clean)) return '';
  return clean;
}

function decodeHtmlEntities(raw = '') {
  let s = String(raw == null ? '' : raw);
  if (!s) return '';
  for (let i = 0; i < 3; i += 1) {
    const prev = s;
    s = s
      .replace(/%26amp%3B/gi, '&')
      .replace(/%26/gi, '&')
      .replace(/&amp;/gi, '&')
      .replace(/&#38;/gi, '&')
      .replace(/&#x26;/gi, '&')
      .replace(/&#x27;|&#39;|&apos;|&rsquo;|&lsquo;/gi, "'")
      .replace(/&quot;|&#34;|&ldquo;|&rdquo;/gi, '"')
      .replace(/&ndash;|&mdash;/gi, '-')
      .replace(/&#(\d+);/g, (_, n) => {
        const cp = Number(n);
        return cp >= 32 && cp <= 0x10ffff ? String.fromCodePoint(cp) : _;
      })
      .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
        const cp = parseInt(hex, 16);
        return cp >= 32 && cp <= 0x10ffff ? String.fromCodePoint(cp) : _;
      })
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&nbsp;/gi, ' ');
    if (s === prev) break;
  }
  return s.replace(/\s+/g, ' ').trim();
}

function unwrapRedirectUrl(rawUrl = '') {
  const s = decodeHtmlEntities(String(rawUrl || '').trim());
  if (!s) return '';
  try {
    if (/^https?:\/\/(?:www\.)?google\.[a-z.]+\/url\?/i.test(s)) {
      const u = new URL(s);
      const dest = u.searchParams.get('q') || u.searchParams.get('url') || '';
      if (/^https?:\/\//i.test(dest)) return dest;
    }
    if (/^https?:\/\/(?:www\.)?bing\.com\/ck\/a/i.test(s)) {
      const enc = new URL(s).searchParams.get('u');
      if (enc && enc.startsWith('a1')) {
        const decoded = Buffer.from(enc.slice(2).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
        if (/^https?:\/\//i.test(decoded)) return decoded;
      }
    }
  } catch (_) {}
  return s;
}

function normalizeLead(raw = {}, source = 'unknown') {
  const cc = String(raw.country || raw.countryCode || 'IN').toUpperCase().trim();
  const cleanName = decodeHtmlEntities(raw.name || raw.title || '');
  const cleanAddress = decodeHtmlEntities(raw.address || '').replace(/^(?:'[-–—,\s]+|[-–—,\s]+)/, '').trim();
  const parsedAddr = parseAddress(cleanAddress, cc, raw.city || '');
  const authenticLocality = sanitizeZoneToken(parsedAddr.area || raw.locality || raw.area || '');
  const cleanLocality = authenticLocality || sanitizeZoneToken(raw.locality || raw.area || '');
  const rawCityClean = decodeHtmlEntities(raw.city || '');
  const safeRawCity = ISO_ONLY_LOC_RE.test(rawCityClean) ? '' : rawCityClean;
  const cleanCity = decodeHtmlEntities(parsedAddr.city || safeRawCity || '');
  const searchZone = sanitizeZoneToken(raw.searchZone || '');
  const effectiveZone = authenticLocality || searchZone || cleanCity;
  const mapsUrl = buildFallbackMapsLink(raw, cleanName, authenticLocality || searchZone, cleanCity);

  const srcName = String(raw.source || source).trim();

  // Multi-phone collection & canonical 10-digit subscriber deduplication
  const rawCandidatePhones = [
    raw.phone,
    raw.mobilePhone,
    raw.landlinePhone,
    raw.landline,
    ...(Array.isArray(raw.phones) ? raw.phones : [])
  ].filter(Boolean).map(x => String(x).trim()).filter(x => !isCoordinateLikePhone(x));

  const phonesMap = new Map();
  let verifiedMobile = '';
  let verifiedLandline = '';

  for (const cand of rawCandidatePhones) {
    if (!cand) continue;
    const compact = cand.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').replace(/[^\d+]/g, '');
    if (cc !== 'IN' && /^\+?91[6-9]\d{9}$/.test(compact)) continue;
    if (cc === 'AE' && /^(?:\+|00)?98\d{7,}$/.test(compact)) continue;
    const info = parsePhoneDetails(cand, cc);
    const d10 = info.primary ? info.primary.replace(/\D/g, '').slice(-10) : cand.replace(/\D/g, '').slice(-10);
    if (!d10 || d10.length < 7 || BLACKLISTED_PHONES.has(d10) || isDummyPhoneDigits(d10)) continue;
    const formatted = info.primary || cand;
    if (!phonesMap.has(d10)) {
      phonesMap.set(d10, formatted);
    }
    if (info.isMobile && !info.isVirtualProxy && !verifiedMobile) {
      verifiedMobile = info.primary || info.mobile || formatted;
    } else if (info.isLandline && !verifiedLandline) {
      verifiedLandline = info.primary || info.landline || formatted;
    }
  }

  const initialPhones = Array.from(phonesMap.values());
  const initialPhone = verifiedMobile || verifiedLandline || initialPhones[0] || '';

  const rawMob = String(raw.mobilePhone || '').trim();
  const rawMobCheck = rawMob ? parsePhoneDetails(rawMob, cc) : null;
  const safeRawMob = (rawMob && rawMobCheck?.isMobile && !isVirtualProxyInPhone(rawMob) && !isDummyPhoneDigits(rawMob)) ? rawMobCheck.primary || rawMob : '';
  const rawLandline = String(raw.landlinePhone || raw.landline || '').trim();
  const safeRawLandline = (rawLandline && !isCoordinateLikePhone(rawLandline) && !isDummyPhoneDigits(rawLandline, { isLandline: true })) ? rawLandline : '';
  const isVirtual = Boolean(raw.isVirtualProxy || isVirtualProxyInPhone(raw.phone || raw.mobilePhone));

  const lead = {
    id: raw.id || '',
    name: cleanName,
    phone: initialPhone,
    mobilePhone: verifiedMobile || safeRawMob,
    mobileVerified: verifiedMobile ? 'Yes' : (safeRawMob && raw.isMobile ? 'Yes' : (isVirtual ? 'Proxy' : 'No')),
    landlinePhone: verifiedLandline || safeRawLandline,
    phones: initialPhones,
    isMobile: Boolean(verifiedMobile || safeRawMob),
    isLandline: Boolean(verifiedLandline || (raw.isLandline && rawCandidatePhones.length > 0) || isVirtual),
    isVirtualProxy: isVirtual,
    whatsappAvailable: Boolean(raw.whatsappAvailable),
    whatsappLink: sanitizeSafeUrl(raw.whatsappLink, { whatsappOnly: true }),
    callUrl: raw.callUrl || '',
    email: String(raw.email || '').trim().toLowerCase(),
    emailVerified: Boolean(raw.emailVerified),
    emails: Array.isArray(raw.emails) ? [...new Set(raw.emails.filter(Boolean).map(e => e.toLowerCase()))] : [],
    website: sanitizeSafeUrl(unwrapRedirectUrl(raw.website || '')),
    instagram: sanitizeSocialUrl(raw.instagram || '', 'instagram'),
    facebook: sanitizeSocialUrl(raw.facebook || '', 'facebook'),
    linkedin: sanitizeSocialUrl(raw.linkedin || '', 'linkedin'),
    twitter: sanitizeSocialUrl(raw.twitter || '', 'twitter'),
    youtube: sanitizeSocialUrl(raw.youtube || '', 'youtube'),
    tiktok: sanitizeSocialUrl(raw.tiktok || '', 'tiktok'),
    instagramFollowers: raw.instagramFollowers || '',
    facebookFollowers: raw.facebookFollowers || '',
    youtubeSubscribers: raw.youtubeSubscribers || '',
    linkedinFollowers: raw.linkedinFollowers || '',
    socialMediaCount: Number(raw.socialMediaCount || 0),
    address: cleanAddress,
    area: decodeHtmlEntities(authenticLocality || parsedAddr.area || raw.area || ''),
    locality: decodeHtmlEntities(authenticLocality || cleanLocality),
    searchZone,
    zone: decodeHtmlEntities(effectiveZone),
    mandal: String(raw.mandal || '').trim(),
    city: decodeHtmlEntities(cleanCity),
    district: decodeHtmlEntities(raw.district || ''),
    state: decodeHtmlEntities(normalizeStateForCountry(ISO_ONLY_LOC_RE.test(String(raw.state || '').trim()) ? (parsedAddr.state || '') : (raw.state || parsedAddr.state || ''), cc)),
    country: cc,
    pincode: String(raw.pincode || raw.postalCode || parsedAddr.postalCode || '').trim(),
    postalCode: String(raw.postalCode || raw.pincode || parsedAddr.postalCode || '').trim(),
    lat: Number.isFinite(Number(raw.lat ?? raw.latitude)) ? Number(raw.lat ?? raw.latitude) : null,
    lng: Number.isFinite(Number(raw.lng ?? raw.longitude)) ? Number(raw.lng ?? raw.longitude) : null,
    category: decodeHtmlEntities(raw.category || ''),
    subcategory: decodeHtmlEntities(raw.subcategory || ''),
    matchedSubcategory: decodeHtmlEntities(raw.matchedSubcategory || raw.subcategory || ''),
    kind: String(raw.kind || '').trim(),
    categoryFamily: String(raw.categoryFamily || '').trim(),
    sourceKind: String(raw.sourceKind || '').trim(),
    specialities: Array.isArray(raw.specialities)
      ? [...new Set(raw.specialities.map((s) => String(s || '').trim()).filter(Boolean))]
      : [],
    query: String(raw.query || '').trim(),
    sessionId: String(raw.sessionId || '').trim(),
    rating: Number.isFinite(Number(raw.rating ?? raw.totalScore)) ? Number(raw.rating ?? raw.totalScore) : null,
    reviewsCount: Number.isFinite(Number(raw.reviewsCount ?? raw.reviews)) ? Number(raw.reviewsCount ?? raw.reviews) : null,
    businessStatus: String(raw.businessStatus || raw.business_status || 'OPERATIONAL').toUpperCase(),
    priceRange: raw.priceRange || '',
    operatingHours: raw.operatingHours || null,
    mapsLink: mapsUrl,
    googleMapsUrl: mapsUrl,
    placeId: String(raw.placeId || raw.place_id || '').trim(),
    photo: String(raw.photo || raw.featured_image || raw.image || raw.thumbnail || '').trim(),
    photos: Array.isArray(raw.photos)
      ? Array.from(new Set(raw.photos.filter((p) => typeof p === 'string' && p.startsWith('http'))))
      : (raw.photo && typeof raw.photo === 'string' && raw.photo.startsWith('http') ? [raw.photo] : []),
    logo: raw.logo || raw.avatar || '',
    entityType: raw.entityType || 'establishment',
    practitionerTitle: String(raw.practitionerTitle || raw.credential || '').trim(),
    clinicAffiliation: String(raw.clinicAffiliation || '').trim(),
    consultationFee: String(raw.consultationFee || '').trim(),
    experience: String(raw.experience || '').trim(),
    decisionMaker: raw.decisionMaker || null,
    npi: String(raw.npi || '').trim(),
    practoUrl: String(raw.practoUrl || '').trim(),
    profileUrl: String(raw.profileUrl || raw.practoUrl || '').trim(),
    verified: Boolean(raw.verified || raw.isMobile),
    aiVerified: Boolean(raw.aiVerified),
    source: srcName,
    sources: Array.isArray(raw.sources) && raw.sources.length ? [...new Set(raw.sources)] : [srcName],
    sourceCount: Number(raw.sourceCount || (Array.isArray(raw.sources) ? new Set(raw.sources).size : 1)),
    qualityScore: Number(raw.qualityScore || 0),
    scrapedAt: raw.scrapedAt || new Date().toISOString()
  };

  if (lead.logo && /google\.com\/s2\/favicons|gstatic\.com\/faviconV2/i.test(lead.logo)) {
    lead.logo = '';
  }
  if (!lead.logo && lead.photo) {
    lead.logo = lead.photo;
  }
  if (!lead.photo && lead.logo && !/google\.com\/s2\/favicons/i.test(lead.logo)) {
    lead.photo = lead.logo;
  }
  if (lead.photo && !lead.photos.includes(lead.photo)) {
    lead.photos = [lead.photo, ...lead.photos];
  }

  if (!lead.id) lead.id = generateLeadId(lead);

  if (cc !== 'IN') {
    const isForeignIn = (v) => /^\+?91[6-9]\d{9}$/.test(String(v || '').replace(/[^\d+]/g, ''));
    lead.phones = lead.phones.filter((p) => !isForeignIn(p));
    if (isForeignIn(lead.mobilePhone)) lead.mobilePhone = '';
    if (isForeignIn(lead.phone)) lead.phone = '';
    if (/^https?:\/\/wa\.me\/91[6-9]\d{9}/i.test(lead.whatsappLink || '')) {
      lead.whatsappLink = '';
      lead.whatsappAvailable = false;
    }
    if (!lead.phone) {
      lead.phone = lead.mobilePhone || lead.landlinePhone || lead.phones[0] || '';
    }
  }

  if (lead.phone) {
    const info = parsePhoneDetails(lead.phone, cc);
    if (info.isVirtualProxy) {
      lead.isVirtualProxy = true;
      lead.isMobile = false;
      lead.isLandline = true;
      lead.mobileVerified = 'Proxy';
      lead.landlinePhone = info.landline || lead.phone;
      lead.mobilePhone = '';
      lead.whatsappAvailable = false;
      lead.whatsappLink = '';
      lead.needsPhoneRescue = true;
    } else if (info.isMobile) {
      lead.isMobile = true;
      lead.isLandline = false;
      lead.mobileVerified = 'Yes';
      lead.mobilePhone = info.primary || info.mobile || lead.mobilePhone;
      lead.phone = info.primary || lead.phone;
      lead.whatsappAvailable = true;
      lead.whatsappLink = info.whatsappLink || lead.whatsappLink;
      lead.verified = true;
    } else if (info.isLandline) {
      lead.isLandline = true;
      lead.landlinePhone = info.primary || info.landline || lead.landlinePhone;
      if (!lead.mobilePhone) {
        lead.isMobile = false;
        lead.mobileVerified = 'No';
        lead.whatsappAvailable = Boolean(lead.whatsappLink);
      }
    } else if (info.mobileVerified === 'Unverified') {
      lead.mobileVerified = 'Unverified';
      lead.phone = info.primary || lead.phone;
      if (!lead.mobilePhone) {
        lead.isMobile = false;
        lead.whatsappAvailable = Boolean(lead.whatsappLink);
      }
    }
  }

  // Ensure verified mobile and landline are always present in lead.phones without duplicates
  if (lead.mobilePhone) {
    const mD10 = lead.mobilePhone.replace(/\D/g, '').slice(-10);
    const existingIdx = lead.phones.findIndex(p => p.replace(/\D/g, '').slice(-10) === mD10);
    if (existingIdx >= 0) lead.phones[existingIdx] = lead.mobilePhone;
    else lead.phones.unshift(lead.mobilePhone);
  }
  if (lead.landlinePhone) {
    const lD10 = lead.landlinePhone.replace(/\D/g, '').slice(-10);
    const existingIdx = lead.phones.findIndex(p => p.replace(/\D/g, '').slice(-10) === lD10);
    if (existingIdx >= 0) lead.phones[existingIdx] = lead.landlinePhone;
    else lead.phones.push(lead.landlinePhone);
  }
  if (!lead.phone && lead.phones.length > 0) {
    lead.phone = lead.mobilePhone || lead.landlinePhone || lead.phones[0];
  }

  if (lead.website) {
    const webLower = lead.website.toLowerCase();
    if (webLower.includes('facebook.com')) {
      if (!lead.facebook) lead.facebook = sanitizeSocialUrl(lead.website, 'facebook');
      lead.website = '';
    } else if (webLower.includes('instagram.com')) {
      if (!lead.instagram) lead.instagram = sanitizeSocialUrl(lead.website, 'instagram');
      lead.website = '';
    } else if (webLower.includes('linkedin.com')) {
      if (!lead.linkedin) lead.linkedin = sanitizeSocialUrl(lead.website, 'linkedin');
      lead.website = '';
    } else if (webLower.includes('youtube.com') || webLower.includes('youtu.be')) {
      if (!lead.youtube) lead.youtube = sanitizeSocialUrl(lead.website, 'youtube');
      lead.website = '';
    } else if (webLower.includes('twitter.com') || webLower.includes('x.com')) {
      if (!lead.twitter) lead.twitter = sanitizeSocialUrl(lead.website, 'twitter');
      lead.website = '';
    }
  }

  const discoveredSocials = [lead.instagram, lead.facebook, lead.linkedin, lead.twitter, lead.youtube, lead.tiktok].filter(Boolean);
  if (discoveredSocials.length > 0 && !lead.socialMediaCount) {
    lead.socialMediaCount = discoveredSocials.length;
  }

  if (lead.isMobile && !lead.whatsappLink && lead.mobilePhone) {
    const digits = lead.mobilePhone.replace(/\D/g, '');
    lead.whatsappAvailable = true;
    lead.whatsappLink = `https://wa.me/${digits}`;
  }
  if (!lead.callUrl && lead.phone) {
    lead.callUrl = `tel:${lead.phone.replace(/\s+/g, '')}`;
  }
  // One quality score for every lead, every country, so "best" is measurable:
  // reachable mobile first, then other contact routes, then trust signals.
  if (!lead.qualityScore) lead.qualityScore = computeQualityScore(lead);
  return lead;
}

function computeQualityScore(lead) {
  let score = 0;
  const hasVerifiedMob = Boolean(lead.mobilePhone && (lead.mobileVerified === 'Yes' || lead.mobileVerified === true || lead.isMobile));
  const hasAnyPhone = Boolean(lead.phone || lead.mobilePhone || lead.landlinePhone);
  if (hasVerifiedMob) score += 30;
  else if (hasAnyPhone) score += 8;
  if (lead.email || (Array.isArray(lead.emails) && lead.emails.length > 0)) score += 20;
  if (lead.website) score += 12;
  const socialsCount = ['instagram', 'facebook', 'linkedin', 'youtube'].filter((k) => Boolean(lead[k])).length;
  score += Math.min(12, socialsCount * 3);
  if (Number(lead.rating) >= 4) score += 6;
  else if (Number(lead.rating) > 0) score += 3;
  if (Number(lead.reviewsCount ?? lead.reviews) >= 10) score += 4;
  if (lead.address && (lead.pincode || lead.postalCode)) score += 8;
  else if (lead.address) score += 4;
  return Math.min(100, score);
}

module.exports = {
  decodeHtmlEntities,
  generateLeadId,
  normalizeLead,
  computeQualityScore
};
