'use strict';

/**
 * server/src/services/leadEnricher.js
 * Three-Priority Zero-Timeout Contact & Mobile Rescue Engine:
 * 1. Fast Website Lane (up to 48 workers): homepage + /contact + /about crawl + TLS fallback.
 * 2. Priority Phone Rescue Lane (16 workers): rescues missing/0-prefixed mobiles via Google Place,
 *    JustDial (IN), and Bing TLS BEFORE spending cycles on social-only lookups.
 * 3. Social Enrichment Lane (8 workers): Bing ck/a-unwrapped Instagram/Facebook/LinkedIn/Email enrichment.
 */

const https = require('https');
const http = require('http');
const store = require('../store');
const sse = require('../sse');
const HardwareSafetyEngine = require('./hardwareSafety');
const { localHttpAgent, sharedHttpsAgent } = require('./concurrency');
const { extractDeepBusinessContacts, extractBatchBusinessContacts } = require('../engines/contactExtractor');
const { parsePhoneDetails, extractPhonesFromText, BLACKLISTED_PHONES, isDummyPhoneDigits } = require('../engines/phoneUtils');
const { isValidBusinessEmail, namesMatchLoosely, checkDomainMx, getRegistrableDomain, sanitizeSocialUrl, isSharedDirectoryHost } = require('../taxonomy/safetyFilter');
const { extractStreetToken, parseAddress } = require('./addressParser');
const { lookupBusinessInJustdial } = require('../engines/justdial');
const { lookupPlaceInGoogleMaps } = require('../engines/gmapDirect');
const { isTlsSidecarHealthy } = require('../engines/tlsSidecar');
const { searchSerpCards, unwrapSerpUrl, NON_OFFICIAL_WEBSITE_HOSTS_RE } = require('../engines/serp');
const { recordEngineResult } = require('./engineHealthRegistry');

const SOCIAL_SITE_RE = /(?:instagram\.com|facebook\.com|linkedin\.com|youtube\.com|twitter\.com|x\.com|tiktok\.com|threads\.(?:net|com)|wikipedia\.org|wikidata\.org|reddit\.com|quora\.com)/i;
const JUNK_SERP_HOST_RE = /(?:apollo\.io|zoominfo\.com|business\.facebook\.com|l\.facebook\.com|dnb\.com|rocketreach\.co|lusha\.com|signalhire\.com)/i;

const SOCIAL_NOISE_TERM_RE = /\b(?:music|musicby|singer|song|lyrics|actor|actress|comedian|politician|congress|senator|president|news|cricket|movie|film|films|bollywood|tollywood|kollywood|bts|kpop|cartoon|netflix|nickelodeon|wikipedia|imdb|biography|net\s*worth|motivational\s*speaker|filmography)\b/i;
const BRAND_GENERIC_TOKENS = new Set([
  'the', 'and', 'for', 'with', 'sri', 'sree', 'sai', 'new', 'best', 'top', 'super',
  'multi', 'multispeciality', 'multispecialty', 'speciality', 'specialty',
  'care', 'centre', 'center', 'clinic', 'clinics', 'hospital', 'hospitals', 'dental', 'dentist',
  'doctors', 'doctor', 'dr', 'implant', 'implants', 'skin', 'hair', 'eye', 'ortho', 'ent',
  'services', 'service', 'india', 'private', 'limited', 'ltd', 'llc', 'inc', 'works',
  'enterprises', 'solutions', 'associates', 'traders', 'store', 'stores', 'shop', 'shops',
  'group', 'trust', 'foundation', 'studio', 'studios', 'salon', 'academy', 'college', 'school'
]);

function extractDistinctiveBrandTokens(name = '', city = '') {
  const cityLow = String(city || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return String(name || '')
    .toLowerCase()
    .replace(/['’]s\b/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !BRAND_GENERIC_TOKENS.has(t) && t !== cityLow);
}

function serpSocialUrlMatchesBrand(socialUrl = '', lead = {}, snippetContext = '') {
  if (!socialUrl) return false;
  const slug = String(socialUrl).toLowerCase().replace(/^https?:\/\/(?:www\.|[a-z]{2,3}\.)?(?:instagram|facebook|fb|linkedin|youtube|twitter|x|tiktok|threads)\.(?:com|net)\/(?:@|company\/|in\/|channel\/|c\/|user\/)?/i, '').split(/[/?#]/)[0] || '';
  const slugCompact = slug.replace(/[^a-z0-9]/g, '');
  if (!slugCompact || slugCompact.length < 4 || SOCIAL_NOISE_TERM_RE.test(slug)) return false;
  const ctxLower = String(snippetContext || '').toLowerCase();
  const leadPhoneDigits = String(lead.mobilePhone || lead.phone || '').replace(/\D/g, '').slice(-10);
  const phoneInCtx = Boolean(leadPhoneDigits.length >= 8 && ctxLower.replace(/\D/g, '').includes(leadPhoneDigits));
  let domainMatch = false;
  let hostStem = '';
  if (lead.website) {
    try {
      hostStem = new URL(/^https?:\/\//i.test(lead.website) ? lead.website : `https://${lead.website}`).hostname.replace(/^www\./, '').split('.')[0].replace(/[^a-z0-9]/g, '');
      if (hostStem.length >= 5 && (slugCompact.includes(hostStem) || hostStem.includes(slugCompact))) domainMatch = true;
    } catch (_) {}
  }
  const domainInCtx = Boolean(hostStem.length >= 5 && ctxLower.includes(hostStem));
  if (domainMatch || phoneInCtx) return true;
  const tokens = extractDistinctiveBrandTokens(lead.name || '', lead.city || '');
  if (tokens.length === 0) return false;
  const matchedBrand = tokens.filter((t) => slugCompact.includes(t));
  const acronym = tokens.length >= 2 ? tokens.map((t) => t[0]).join('') : '';
  const acronymMatch = Boolean(acronym.length >= 3 && slugCompact.includes(acronym));
  if (matchedBrand.length === 0 && !acronymMatch) return false;
  const cityCompact = String(lead.city || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const hasCatInSlug = /(?:dental|dentist|hospital|clinic|care|ortho|skin|hair|college|school|studio|store|shop|hotel|cafe|restaurant|law|ca|tax|pharma|lab|physio|bar|pub|salon|auto|tech|realty)/i.test(slugCompact);
  const hasCityInSlug = Boolean(cityCompact && cityCompact.length >= 4 && slugCompact.includes(cityCompact));
  if (matchedBrand.length >= 1 && domainInCtx) return true;
  if (tokens.length >= 2 && matchedBrand.length >= 2) return true;
  if ((matchedBrand.length >= 1 || acronymMatch) && (hasCatInSlug || hasCityInSlug)) return true;
  return false;
}

function parseSerpCardsForLead(cards = [], lead = {}, country = 'IN') {
  const cc = String(country || lead.country || 'IN').toUpperCase();
  const out = { phones: [], emails: [] };
  const phonesMap = new Map();
  const emailsSet = new Set();

  for (const card of cards) {
    const url = unwrapSerpUrl(String(card?.url || card?.rawUrl || '').trim());
    const title = String(card?.title || '').trim();
    const snippet = String(card?.snippet || '').trim();
    const combined = `${title} ${snippet} ${url}`;
    if (url && JUNK_SERP_HOST_RE.test(url)) continue;
    if (SOCIAL_NOISE_TERM_RE.test(combined)) continue;
    if (!bingMatchesLeadIdentity(combined, lead)) continue;

    if (!out.website && /^https?:\/\//i.test(url)) {
      try {
        const u = new URL(url);
        if (!NON_OFFICIAL_WEBSITE_HOSTS_RE.test(u.hostname) && !SOCIAL_SITE_RE.test(u.hostname) && !isSharedDirectoryHost(u.hostname) && !JUNK_SERP_HOST_RE.test(u.hostname)) {
          out.website = u.origin;
        }
      } catch (_) {}
    }

    const socialHay = `${url}\n${snippet}`;
    const acceptSoc = (cand, platform) => {
      const clean = sanitizeSocialUrl(cand, platform, { isSerpDiscovered: true }) || '';
      if (!clean) return '';
      return serpSocialUrlMatchesBrand(clean, lead, combined) ? clean : '';
    };
    if (!out.instagram) {
      const ig = socialHay.match(/https?:\/\/(?:www\.)?instagram\.com\/([a-zA-Z0-9_.-]+)/i);
      if (ig && !/^(?:popular|explore|hashtag|tags|p|reel|reels|stories|about|legal|accounts)$/i.test(ig[1])) {
        out.instagram = acceptSoc(`https://instagram.com/${ig[1]}`, 'instagram');
      }
    }
    if (!out.facebook) {
      const fb = socialHay.match(/https?:\/\/(?:www\.|m\.|mbasic\.)?(?:facebook|fb)\.com\/([a-zA-Z0-9_.-]+)/i);
      if (fb && !/^(?:popular|explore|hashtag|tags|groups|events|pages|sharer|share|login|watch|marketplace|directory|search|home\.php|l\.php|profile\.php|business|meta)$/i.test(fb[1])) {
        out.facebook = acceptSoc(`https://facebook.com/${fb[1]}`, 'facebook');
      }
    }
    if (!out.linkedin) {
      const li = socialHay.match(/https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/((?:company|in)\/[a-zA-Z0-9_.-]+)/i);
      if (li) out.linkedin = acceptSoc(`https://www.linkedin.com/${li[1]}`, 'linkedin');
    }
    if (!out.youtube) {
      const yt = socialHay.match(/https?:\/\/(?:www\.)?youtube\.com\/((?:@[a-zA-Z0-9_.-]+|(?:channel|c|user)\/[a-zA-Z0-9_.-]+))/i);
      if (yt) out.youtube = acceptSoc(`https://youtube.com/${yt[1]}`, 'youtube');
    }
    if (!out.twitter) {
      const tw = socialHay.match(/https?:\/\/(?:www\.)?(?:twitter|x)\.com\/([a-zA-Z0-9_]{2,})/i);
      if (tw && !/^(?:intent|share|home|search|explore|hashtag|i)$/i.test(tw[1])) {
        out.twitter = acceptSoc(`https://x.com/${tw[1]}`, 'twitter');
      }
    }
    if (!out.tiktok) {
      const tt = socialHay.match(/https?:\/\/(?:www\.)?tiktok\.com\/(@[a-zA-Z0-9_.-]+)/i);
      if (tt) out.tiktok = acceptSoc(`https://www.tiktok.com/${tt[1]}`, 'tiktok');
    }
    if (!out.threads) {
      const th = socialHay.match(/https?:\/\/(?:www\.)?threads\.(?:net|com)\/(@[a-zA-Z0-9_.-]+)/i);
      if (th) out.threads = acceptSoc(`https://www.threads.net/${th[1]}`, 'threads');
    }

    const emailMatches = `${title} ${snippet}`.match(/[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z]{2,15}/g) || [];
    for (const em of emailMatches) {
      const cleanEm = em.toLowerCase();
      if (isValidBusinessEmail(cleanEm)) emailsSet.add(cleanEm);
    }

    const phoneInfo = extractPhonesFromText(`${title} ${snippet}`, cc);
    for (const p of [phoneInfo.mobilePhone, phoneInfo.landlinePhone, ...(phoneInfo.phones || [])].filter(Boolean)) {
      const info = parsePhoneDetails(p, cc);
      const d10 = info.primary ? info.primary.replace(/\D/g, '').slice(-10) : String(p).replace(/\D/g, '').slice(-10);
      if (d10 && !BLACKLISTED_PHONES.has(d10) && !isDummyPhoneDigits(d10) && !phonesMap.has(d10)) {
        phonesMap.set(d10, info.primary || p);
      }
      if (info.isMobile && !info.isVirtualProxy && !out.mobilePhone) {
        out.mobilePhone = info.mobile || p;
        out.isMobile = true;
        out.whatsappAvailable = true;
        out.whatsappLink = phoneInfo.whatsappLink || info.whatsappLink || `https://wa.me/${String(out.mobilePhone).replace(/\D/g, '')}`;
      } else if (info.isLandline && !out.landlinePhone) {
        out.landlinePhone = info.landline || p;
        out.isLandline = true;
      }
    }
  }

  out.emails = Array.from(emailsSet);
  out.email = out.emails[0] || '';
  out.phones = Array.from(phonesMap.values());
  out.phone = out.mobilePhone || out.landlinePhone || out.phones[0] || '';
  return out;
}

async function rescueEmailAndWebsiteViaSerp(lead, country = 'IN') {
  if (!lead?.name) return {};
  const cc = String(country || lead.country || 'IN').toUpperCase();
  const city = String(lead.city || lead.locality || '').trim();
  const qSocial = `"${lead.name}" ${city ? `"${city}"` : ''} (site:instagram.com OR site:facebook.com OR site:linkedin.com OR site:youtube.com OR site:x.com OR site:tiktok.com OR site:threads.net)`.replace(/\s+/g, ' ').trim();
  let domainHost = '';
  if (lead.website && !isSharedDirectoryHost(lead.website)) {
    try { domainHost = new URL(/^https?:\/\//i.test(lead.website) ? lead.website : `https://${lead.website}`).hostname.replace(/^www\./, ''); } catch (_) {}
  }
  const qContact = (domainHost && !lead.email)
    ? `site:${domainHost} (email OR contact OR "@${domainHost}")`
    : `"${lead.name}" ${city ? `"${city}"` : ''} (contact OR email OR official website)`.replace(/\s+/g, ' ').trim();
  const [socialCards, contactCards] = await Promise.all([
    searchSerpCards(qSocial, 0).catch(() => []),
    (!lead.website || !lead.email) ? searchSerpCards(qContact, 0).catch(() => []) : Promise.resolve([])
  ]);
  const parsed = parseSerpCardsForLead([...(socialCards || []), ...(contactCards || [])], lead, cc);
  if (parsed.email) {
    const mxOk = await checkDomainMx(parsed.email);
    if (mxOk === false) {
      parsed.email = '';
      parsed.emails = [];
    } else if (mxOk === true) {
      parsed.emailVerified = true;
    }
  }
  return parsed;
}

function postJson(url, payload, timeoutMs = 5500) {
  return new Promise((resolve) => {
    try {
      const u = new URL(url);
      const data = JSON.stringify(payload);
      const req = http.request({
        hostname: u.hostname,
        port: u.port,
        path: u.pathname,
        method: 'POST',
        agent: localHttpAgent,
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) },
        timeout: timeoutMs
      }, (res) => {
        let body = '';
        res.on('data', chunk => {
          body += chunk;
          if (body.length > 1024 * 1024) {
            res.destroy();
            resolve(null);
          }
        });
        res.on('end', () => { try { resolve(JSON.parse(body)); } catch (_) { resolve(null); } });
      });
      req.on('error', () => resolve(null));
      req.on('timeout', () => { req.destroy(); resolve(null); });
      req.write(data);
      req.end();
    } catch (_) { resolve(null); }
  });
}

async function httpsGetText(url, timeoutMs = 4000) {
  try {
    if (await isTlsSidecarHealthy().catch(() => false)) {
      const { postSidecarJson } = require('../engines/sidecarPost');
      const data = await postSidecarJson('/fetch', { url, timeout: Math.max(2, Math.ceil(timeoutMs / 1000)), unwrap: true }, timeoutMs + 1000);
      if (data && data.status_code >= 200 && data.status_code < 400 && data.text) return String(data.text);
    }
  } catch (_) {}
  return new Promise((resolve) => {
    try {
      const req = https.get(url, {
        agent: sharedHttpsAgent,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
          'Accept': 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8'
        },
        timeout: timeoutMs
      }, (res) => {
        if (res.statusCode !== 200) { res.resume(); return resolve(''); }
        let d = '';
        res.on('data', chunk => { d += chunk; if (d.length > 220000) { res.destroy(); resolve(d); } });
        res.on('end', () => resolve(d));
        res.on('error', () => resolve(d || ''));
      });
      req.on('error', () => resolve(''));
      req.on('timeout', () => { req.destroy(); resolve(''); });
    } catch (_) { resolve(''); }
  });
}

function unwrapBingHtml(html) {
  if (!html || !html.includes('bing.com/ck/a')) return html || '';
  return html.replace(/https?:\/\/(?:www\.)?bing\.com\/ck\/a\?[^"'\s<>]+/gi, (raw) => {
    try {
      const u = new URL(raw.replace(/&amp;/gi, '&')).searchParams.get('u');
      if (u && u.startsWith('a1')) {
        const decoded = Buffer.from(u.slice(2).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
        if (/^https?:\/\//i.test(decoded)) return decoded;
      }
    } catch (_) {}
    return raw;
  });
}

function parseDossierHtml(rawHtml, country = 'IN', lead = {}) {
  if (!rawHtml) return {};
  const html = unwrapBingHtml(rawHtml);
  const cleanText = html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, ' ')
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, ' ')
    .replace(/<noscript\b[^<]*(?:(?!<\/noscript>)<[^<]*)*<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');

  const result = {};
  const phoneInfo = extractPhonesFromText(cleanText, country);
  if (phoneInfo.mobilePhone) {
    result.mobilePhone = phoneInfo.mobilePhone;
    const p = parsePhoneDetails(phoneInfo.mobilePhone, country);
    result.phone = p.primary || phoneInfo.mobilePhone;
    result.isMobile = true;
    result.whatsappLink = phoneInfo.whatsappLink;
    result.whatsappAvailable = true;
  } else if (phoneInfo.landlinePhone) {
    result.landlinePhone = phoneInfo.landlinePhone;
    result.phone = phoneInfo.landlinePhone;
    result.isLandline = true;
  }

  const emailMatches = cleanText.match(/[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z]{2,15}/g) || [];
  const validEmails = emailMatches.filter((e) => !/(bing\.com|duckduckgo|microsoft)/i.test(e) && isValidBusinessEmail(e));
  if (validEmails.length > 0) result.email = validEmails[0].toLowerCase();

  const ig = html.match(/https?:\/\/(?:www\.)?instagram\.com\/([a-zA-Z0-9_.-]+)/i);
  if (ig) {
    const cleanIg = sanitizeSocialUrl(`https://instagram.com/${ig[1]}`, 'instagram', { isSerpDiscovered: true });
    if (cleanIg && serpSocialUrlMatchesBrand(cleanIg, lead)) result.instagram = cleanIg;
  }
  const fb = html.match(/https?:\/\/(?:www\.)?facebook\.com\/([a-zA-Z0-9_.-]+)/i);
  if (fb) {
    const cleanFb = sanitizeSocialUrl(`https://facebook.com/${fb[1]}`, 'facebook', { isSerpDiscovered: true });
    if (cleanFb && serpSocialUrlMatchesBrand(cleanFb, lead)) result.facebook = cleanFb;
  }
  const li = html.match(/https?:\/\/(?:www\.)?linkedin\.com\/(?:company|in)\/([a-zA-Z0-9_.-]+)/i);
  if (li) {
    const cleanLi = sanitizeSocialUrl(`https://linkedin.com/${li[0].includes('/in/') ? 'in' : 'company'}/${li[1]}`, 'linkedin', { isSerpDiscovered: true });
    if (cleanLi && serpSocialUrlMatchesBrand(cleanLi, lead)) result.linkedin = cleanLi;
  }
  const yt = html.match(/https?:\/\/(?:www\.)?youtube\.com\/(?:@|channel\/|c\/)([a-zA-Z0-9_.-]+)/i);
  if (yt) {
    const cleanYt = sanitizeSocialUrl(`https://youtube.com/@${yt[1]}`, 'youtube', { isSerpDiscovered: true });
    if (cleanYt && serpSocialUrlMatchesBrand(cleanYt, lead)) result.youtube = cleanYt;
  }
  return result;
}

function bingMatchesLeadIdentity(rawHtml, lead = {}) {
  if (!rawHtml) return false;
  const hay = rawHtml.toLowerCase();
  const phoneDigits = String(lead.phone || lead.mobilePhone || '').replace(/\D/g, '').slice(-10);
  if (phoneDigits.length >= 8 && hay.replace(/\D/g, '').includes(phoneDigits)) return true;
  const parsedAddr = parseAddress(lead.address || '', lead.country || 'IN', lead.city || '');
  const zip = String(lead.postalCode || lead.pincode || parsedAddr.postalCode || '').trim().toLowerCase();
  const street = extractStreetToken(lead.address || '');
  if (zip && street && hay.includes(zip) && hay.includes(street)) return true;

  // Name + City/Domain identity match so zero-phone dossier rescues & Python /enrich/lead responses aren't discarded.
  // Reject celebrity/entertainment social profiles matched solely on a single common first name (e.g. Tarun, Manoj, Raju, Sandeep).
  if (/\b(?:actor|actress|comedian|cartoon|netflix|nickelodeon|wikipedia|imdb|biography|net\s*worth|motivational\s*speaker|filmography|movies?)\b/i.test(hay)) {
    return false;
  }
  const cleanName = String(lead.name || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').trim();
  const nameTokens = cleanName.split(/\s+/).filter((t) => t.length >= 3 && !/^(?:clinic|hospital|centre|center|services|india|private|limited|ltd|llc|inc|dr|works|enterprises|solutions|associates|traders|store|stores|shop|shops)$/.test(t));
  const cleanCity = String(lead.city || lead.locality || '').toLowerCase().trim();
  const catTokens = String(lead.category || lead.matchedSubcategory || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 4 && !/^(?:service|services|shop|store|company)$/.test(t));
  const hasTradeOrDomain = (catTokens.some((t) => hay.includes(t)))
    || (lead.website && (() => { try { return hay.includes(new URL(lead.website).hostname.replace(/^www\./, '').toLowerCase()); } catch (_) { return false; } })());
  const matchedTokens = nameTokens.filter((t) => hay.includes(t));
  if (nameTokens.length >= 2 && matchedTokens.length >= 2 && (!cleanCity || hay.includes(cleanCity)) && (hasTradeOrDomain || matchedTokens.length >= nameTokens.length)) return true;
  if (nameTokens.length === 1 && cleanName.length >= 5 && hay.includes(cleanName) && cleanCity && hay.includes(cleanCity) && hasTradeOrDomain) return true;
  return false;
}

async function rescuePhoneAndBasics(lead, country = 'IN') {
  if (!lead) return {};
  const name = lead.name || '';
  const locality = lead.locality || lead.zone || '';
  const city = lead.city || '';
  const placeId = lead.placeId || '';
  const cc = String(country || lead.country || 'IN').toUpperCase();

  const needsRescue = !lead.mobilePhone || lead.isVirtualProxy || !lead.isMobile;
  const skipGmapLookup = (lead.source === 'gmap_direct_rpc' && Boolean(lead.phone) && !lead.isVirtualProxy) || lead.source === 'deep_web_serp';
  const [gmapPlace, jdMatch] = await Promise.all([
    (needsRescue && !skipGmapLookup && (placeId || name))
      ? lookupPlaceInGoogleMaps({ name, locality, city, lat: lead.lat, lng: lead.lng, country: cc, placeId }).catch(() => null)
      : Promise.resolve(null),
    (cc === 'IN' && !lead.mobilePhone && !lead.isVirtualProxy && lead.source !== 'deep_web_serp' && name && city)
      ? lookupBusinessInJustdial(name, locality, city).catch(() => null)
      : Promise.resolve(null)
  ]);

  const res = { phones: [] };
  const phonesMap = new Map();

  for (const hit of [gmapPlace, jdMatch]) {
    if (!hit) continue;
    if (!placeId && hit.name && !namesMatchLoosely(name, hit.name)) continue;

    const hitCandidates = [
      hit.phone, hit.mobilePhone, hit.landlinePhone,
      ...(Array.isArray(hit.phones) ? hit.phones : [])
    ].filter(Boolean).map(x => String(x).trim());

    for (const cand of hitCandidates) {
      const pInfo = parsePhoneDetails(cand, cc);
      const d10 = pInfo.primary ? pInfo.primary.replace(/\D/g, '').slice(-10) : cand.replace(/\D/g, '').slice(-10);
      if (d10 && !BLACKLISTED_PHONES.has(d10) && !isDummyPhoneDigits(d10) && !phonesMap.has(d10)) {
        phonesMap.set(d10, pInfo.primary || cand);
      }
      if (pInfo.isMobile && !pInfo.isVirtualProxy && !res.mobilePhone) {
        res.mobilePhone = pInfo.mobile || cand;
        res.isMobile = true;
        res.isVirtualProxy = false;
        res.mobileVerified = 'Yes';
        res.whatsappLink = pInfo.whatsappLink || `https://wa.me/${String(res.mobilePhone).replace(/\D/g, '')}`;
        res.whatsappAvailable = true;
      } else if (pInfo.isLandline && !res.landlinePhone) {
        res.landlinePhone = pInfo.landline || cand;
        res.isLandline = true;
      }
    }

    if (hit.website && !res.website) res.website = hit.website;
    if (hit.mapsLink && !res.mapsLink) res.mapsLink = hit.mapsLink;
    if (hit.placeId && !res.placeId) res.placeId = hit.placeId;
    if (hit.rating && !res.rating) res.rating = hit.rating;
    if (hit.reviewsCount && !res.reviewsCount) res.reviewsCount = hit.reviewsCount;
  }

  res.phones = Array.from(phonesMap.values());
  res.phone = res.mobilePhone || res.landlinePhone || res.phones[0] || '';

  // Extract contact bio/about details directly from existing social profiles & handle SERP if mobilePhone is still missing
  const SOCIAL_PLATFORMS = ['instagram', 'facebook', 'linkedin', 'youtube', 'twitter', 'tiktok', 'threads'];
  if (!res.mobilePhone && SOCIAL_PLATFORMS.some((k) => Boolean(lead[k]))) {
    const socRes = await rescueMobileFromSocialProfiles(lead, cc).catch(() => null);
    if (socRes) {
      if (socRes.mobilePhone && !res.mobilePhone) {
        res.mobilePhone = socRes.mobilePhone;
        res.isMobile = true;
        res.isVirtualProxy = false;
        res.mobileVerified = 'Yes';
        res.whatsappLink = res.whatsappLink || socRes.whatsappLink || `https://wa.me/${String(res.mobilePhone).replace(/\D/g, '')}`;
        res.whatsappAvailable = true;
      }
      if (socRes.landlinePhone && !res.landlinePhone) { res.landlinePhone = socRes.landlinePhone; res.isLandline = true; }
      if (socRes.email && !res.email) { res.email = socRes.email; res.emails = socRes.emails || [socRes.email]; }
      for (const p of (socRes.phones || [])) {
        const d10 = String(p).replace(/\D/g, '').slice(-10);
        if (d10 && !phonesMap.has(d10)) phonesMap.set(d10, p);
      }
      res.phones = Array.from(phonesMap.values());
      res.phone = res.mobilePhone || res.landlinePhone || res.phones[0] || '';
      if (res.mobilePhone) return res;
    }
  }

  // Never skip SERP mobile rescue when a website exists but returned 0 mobile numbers (keep deep_web_serp skip)
  if (res.mobilePhone || lead.source === 'deep_web_serp') return res;

  let siteDomain = '';
  if (lead.website && !isSharedDirectoryHost(lead.website)) {
    try {
      const u = /^https?:\/\//i.test(lead.website) ? lead.website : `https://${lead.website}`;
      siteDomain = new URL(u).hostname.replace(/^www\./i, '').toLowerCase();
    } catch (_) {}
  }
  const qPhone = siteDomain
    ? `(site:${siteDomain} OR "${name}") ${city} mobile OR whatsapp OR phone OR contact`
    : `"${name}" ${city} phone OR mobile OR contact`;
  const phoneCards = await searchSerpCards(qPhone, 0).catch(() => []);
  if (phoneCards.length > 0) {
    const parsed = parseSerpCardsForLead(phoneCards, lead, cc);
    if (parsed.phone || parsed.mobilePhone || parsed.instagram || parsed.facebook || parsed.email) {
      const mergedPhones = Array.from(new Set([...(res.phones || []), ...(parsed.phones || [])]));
      const phone = res.mobilePhone || res.landlinePhone || res.phone || parsed.mobilePhone || parsed.phone || mergedPhones[0] || '';
      return {
        ...parsed,
        ...res,
        phones: mergedPhones,
        phone,
        mobilePhone: res.mobilePhone || parsed.mobilePhone || '',
        landlinePhone: res.landlinePhone || parsed.landlinePhone || '',
        whatsappLink: res.whatsappLink || parsed.whatsappLink || ''
      };
    }
  }
  const bingHtml = await httpsGetText(`https://www.bing.com/search?adlt=strict&q=${encodeURIComponent(qPhone)}`, 3800);
  if (bingHtml && !/lowyat\.net|answers\.microsoft\.com/i.test(bingHtml) && bingMatchesLeadIdentity(bingHtml, lead)) {
    const parsed = parseDossierHtml(bingHtml, cc, { ...leadContext, name, city, country: cc });
    const mergedPhones = Array.from(new Set([...(res.phones || []), ...(parsed.phones || [])]));
    const phone = res.mobilePhone || res.landlinePhone || res.phone || parsed.mobilePhone || parsed.phone || mergedPhones[0] || '';
    return {
      ...parsed,
      ...res,
      phones: mergedPhones,
      phone,
      mobilePhone: res.mobilePhone || parsed.mobilePhone || '',
      landlinePhone: res.landlinePhone || parsed.landlinePhone || '',
      whatsappLink: res.whatsappLink || parsed.whatsappLink || ''
    };
  }
  return res;
}

async function huntOnlineDossier(name, locality, city, country = 'IN', website = '', placeId = '', leadContext = {}) {
  const cc = String(country || 'IN').toUpperCase();
  const safeSite = website && !isSharedDirectoryHost(website) ? website : '';
  // Run fast Node SERP (Yahoo + DDG Lite, ~2s) in parallel with Google Maps & JustDial — never stall 8.5s on blocked Python sidecar
  const [serpFast, gmapPlace, jdMatch] = await Promise.all([
    rescueEmailAndWebsiteViaSerp({ ...leadContext, name, city, website: safeSite, country: cc }, cc).catch(() => ({})),
    lookupPlaceInGoogleMaps({ name, locality, city, country: cc, placeId }).catch(() => null),
    cc === 'IN' ? lookupBusinessInJustdial(name, locality, city).catch(() => null) : Promise.resolve(null)
  ]);

  const res = { phones: [] };
  const phonesMap = new Map();

  for (const hit of [gmapPlace, jdMatch, serpFast]) {
    if (!hit) continue;
    if (!placeId && hit.name && !namesMatchLoosely(name, hit.name)) continue;

    const hitCandidates = [
      hit.phone, hit.mobilePhone, hit.landlinePhone,
      ...(Array.isArray(hit.phones) ? hit.phones : [])
    ].filter(Boolean).map(x => String(x).trim());

    for (const cand of hitCandidates) {
      const pInfo = parsePhoneDetails(cand, cc);
      const d10 = pInfo.primary ? pInfo.primary.replace(/\D/g, '').slice(-10) : cand.replace(/\D/g, '').slice(-10);
      if (d10 && !BLACKLISTED_PHONES.has(d10) && !isDummyPhoneDigits(d10) && !phonesMap.has(d10)) {
        phonesMap.set(d10, pInfo.primary || cand);
      }
      if (pInfo.isMobile && !pInfo.isVirtualProxy && !res.mobilePhone) {
        res.mobilePhone = pInfo.mobile || cand;
        res.isMobile = true;
        res.whatsappLink = pInfo.whatsappLink || `https://wa.me/${String(res.mobilePhone).replace(/\D/g, '')}`;
        res.whatsappAvailable = true;
      } else if (pInfo.isLandline && !res.landlinePhone) {
        res.landlinePhone = pInfo.landline || cand;
        res.isLandline = true;
      }
    }

    if (hit.website && !res.website) res.website = hit.website;
    if (hit.mapsLink && !res.mapsLink) res.mapsLink = hit.mapsLink;
    if (hit.rating && !res.rating) res.rating = hit.rating;
    if (hit.reviewsCount && !res.reviewsCount) res.reviewsCount = hit.reviewsCount;
    if (hit.email && isValidBusinessEmail(hit.email) && !res.email) res.email = hit.email;
    for (const sk of ['instagram', 'facebook', 'linkedin', 'youtube', 'twitter', 'tiktok']) {
      if (hit[sk] && !res[sk]) res[sk] = hit[sk];
    }
  }

  // If website is known/discovered and we still lack email or socials, crawl website directly (~1.5s)
  const targetSite = safeSite || (res.website && !isSharedDirectoryHost(res.website) ? res.website : '');
  if (targetSite && (!res.email || !res.instagram || !res.facebook || !res.linkedin || !res.youtube || !res.twitter)) {
    const tmpLead = { name, city, country: cc, website: targetSite, email: res.email || '', instagram: res.instagram || '', facebook: res.facebook || '', linkedin: res.linkedin || '', youtube: res.youtube || '', twitter: res.twitter || '', tiktok: res.tiktok || '' };
    await extractDeepBusinessContacts(tmpLead, cc).catch(() => false);
    if (tmpLead.email && !res.email) { res.email = tmpLead.email; res.emails = tmpLead.emails || [tmpLead.email]; }
    for (const sk of ['instagram', 'facebook', 'linkedin', 'youtube', 'twitter', 'tiktok']) {
      if (tmpLead[sk] && !res[sk]) res[sk] = tmpLead[sk];
    }
    if (tmpLead.mobilePhone && !res.mobilePhone) { res.mobilePhone = tmpLead.mobilePhone; res.isMobile = true; res.whatsappLink = tmpLead.whatsappLink || ''; res.whatsappAvailable = Boolean(tmpLead.whatsappLink); }
    if (tmpLead.landlinePhone && !res.landlinePhone) { res.landlinePhone = tmpLead.landlinePhone; res.isLandline = true; }
  }

  res.phones = Array.from(phonesMap.values());
  res.phone = res.mobilePhone || res.landlinePhone || res.phones[0] || '';

  if (res.email && isValidBusinessEmail(res.email)) {
    const mxOk = await checkDomainMx(res.email);
    if (mxOk === false) res.email = '';
    else if (mxOk === true) res.emailVerified = true;
  }

  if (res.instagram || res.facebook || res.linkedin || res.youtube || res.twitter || res.tiktok || res.email || res.website || res.mobilePhone) {
    return res;
  }

  const serpRes = serpFast || {};
  const mergedPhones = Array.from(new Set([...(res.phones || []), ...(serpRes.phones || [])]));
  const phone = res.mobilePhone || res.landlinePhone || res.phone || serpRes.mobilePhone || serpRes.phone || mergedPhones[0] || '';
  if (serpRes.instagram || serpRes.facebook || serpRes.linkedin || serpRes.youtube || serpRes.twitter || serpRes.tiktok || serpRes.email || serpRes.website || serpRes.mobilePhone) {
    return {
      ...serpRes,
      ...res,
      phones: mergedPhones,
      phone,
      mobilePhone: res.mobilePhone || serpRes.mobilePhone || '',
      landlinePhone: res.landlinePhone || serpRes.landlinePhone || '',
      whatsappLink: res.whatsappLink || serpRes.whatsappLink || ''
    };
  }

  const queryStr = `"${name}" ${city} (instagram OR facebook OR linkedin OR phone)`;
  const bingHtml = await httpsGetText(`https://www.bing.com/search?adlt=strict&q=${encodeURIComponent(queryStr)}`, 3800);
  if (bingHtml && !/lowyat\.net|answers\.microsoft\.com/i.test(bingHtml) && bingMatchesLeadIdentity(bingHtml, { ...leadContext, name, city, country: cc, phone: res.phone || leadContext.phone })) {
    const parsed = parseDossierHtml(bingHtml, cc, { ...leadContext, name, city, country: cc });
    const allMergedPhones = Array.from(new Set([...mergedPhones, ...(parsed.phones || [])]));
    const bestPhone = phone || parsed.mobilePhone || parsed.phone || allMergedPhones[0] || '';
    return {
      ...parsed,
      ...serpRes,
      ...res,
      phones: allMergedPhones,
      phone: bestPhone,
      mobilePhone: res.mobilePhone || serpRes.mobilePhone || parsed.mobilePhone || '',
      landlinePhone: res.landlinePhone || serpRes.landlinePhone || parsed.landlinePhone || '',
      whatsappLink: res.whatsappLink || serpRes.whatsappLink || parsed.whatsappLink || ''
    };
  }
  return {
    ...serpRes,
    ...res,
    phones: mergedPhones,
    phone,
    mobilePhone: res.mobilePhone || serpRes.mobilePhone || '',
    landlinePhone: res.landlinePhone || serpRes.landlinePhone || '',
    whatsappLink: res.whatsappLink || serpRes.whatsappLink || ''
  };
}

function applyHuntedToLead(lead, hunted) {
  let changed = false;
  if (!hunted) return false;
  const cc = String(lead.country || 'IN').toUpperCase();

  const allHuntedCands = [
    hunted.phone, hunted.mobilePhone, hunted.landlinePhone,
    ...(Array.isArray(hunted.phones) ? hunted.phones : [])
  ].filter(Boolean).map(x => String(x).trim());

  if (allHuntedCands.length > 0) {
    const existingList = [
      lead.phone, lead.mobilePhone, lead.landlinePhone,
      ...(Array.isArray(lead.phones) ? lead.phones : [])
    ].filter(Boolean).map(x => String(x).trim());

    const phonesMap = new Map();
    for (const p of existingList) {
      const pInfo = parsePhoneDetails(p, cc);
      const d10 = pInfo.primary ? pInfo.primary.replace(/\D/g, '').slice(-10) : p.replace(/\D/g, '').slice(-10);
      if (d10 && !BLACKLISTED_PHONES.has(d10) && !isDummyPhoneDigits(d10) && !phonesMap.has(d10)) {
        phonesMap.set(d10, pInfo.primary || p);
      }
    }

    const prevCount = phonesMap.size;
    for (const p of allHuntedCands) {
      const pInfo = parsePhoneDetails(p, cc);
      const d10 = pInfo.primary ? pInfo.primary.replace(/\D/g, '').slice(-10) : p.replace(/\D/g, '').slice(-10);
      if (d10 && !BLACKLISTED_PHONES.has(d10) && !isDummyPhoneDigits(d10) && !phonesMap.has(d10)) {
        phonesMap.set(d10, pInfo.primary || p);
      }
      if (pInfo.isMobile && !pInfo.isVirtualProxy && (!lead.mobilePhone || lead.mobileVerified !== 'Yes')) {
        lead.mobilePhone = pInfo.mobile || p;
        lead.isMobile = true;
        lead.isVirtualProxy = false;
        lead.verified = true;
        lead.whatsappAvailable = true;
        lead.whatsappLink = pInfo.whatsappLink || `https://wa.me/${String(lead.mobilePhone).replace(/\D/g, '')}`;
        lead.mobileVerified = 'Yes';
        changed = true;
      } else if (pInfo.isLandline && !lead.landlinePhone) {
        lead.landlinePhone = pInfo.landline || p;
        lead.isLandline = true;
        changed = true;
      }
    }

    if (phonesMap.size > prevCount) {
      lead.phones = Array.from(phonesMap.values());
      changed = true;
    }
  }

  if (!lead.phone || (lead.mobilePhone && lead.phone !== lead.mobilePhone && !lead.landlinePhone)) {
    lead.phone = lead.mobilePhone || lead.landlinePhone || lead.phones?.[0] || lead.phone || '';
  }
  if (hunted.website && !lead.website) { lead.website = hunted.website; changed = true; }
  if (hunted.placeId && !lead.placeId) { lead.placeId = hunted.placeId; changed = true; }
  if (hunted.email && isValidBusinessEmail(hunted.email) && (!lead.email || !isValidBusinessEmail(lead.email))) {
    lead.email = hunted.email.toLowerCase();
    lead.emails = Array.from(new Set([...(lead.emails || []).filter(isValidBusinessEmail), lead.email]));
    changed = true;
  }
  for (const k of ['instagram', 'facebook', 'linkedin', 'twitter', 'youtube', 'tiktok', 'threads', 'mapsLink']) {
    if (hunted[k] && !lead[k]) { lead[k] = hunted[k]; changed = true; }
  }
  for (const mk of ['description', 'openingHours', 'registrationId', 'postalCode']) {
    if (hunted[mk] && !lead[mk]) { lead[mk] = hunted[mk]; changed = true; }
  }
  if (hunted.decisionMaker && !lead.decisionMaker) { lead.decisionMaker = hunted.decisionMaker; changed = true; }
  if (hunted.mapsLink && !lead.googleMapsUrl) { lead.googleMapsUrl = hunted.mapsLink; changed = true; }
  if (hunted.rating && !lead.rating) { lead.rating = hunted.rating; changed = true; }
  if (hunted.reviewsCount && !lead.reviewsCount) { lead.reviewsCount = hunted.reviewsCount; changed = true; }
  if (hunted.address && (!lead.address || lead.address === lead.city)) {
    const cityLow = String(lead.city || '').toLowerCase();
    const huntedLow = String(hunted.address || '').toLowerCase();
    const outOfDelhiState = /\bdelhi\b/.test(cityLow) && /\b(?:andhra\s+pradesh|vijayawada|maharashtra|mumbai|karnataka|bengaluru|tamil\s+nadu|chennai|telangana|hyderabad|gujarat|kerala|west\s+bengal|kolkata)\b/i.test(huntedLow);
    if (!outOfDelhiState) {
      lead.address = hunted.address;
      changed = true;
    }
  }
  return changed;
}

const _lastEnrichEmit = new Map();
function finalizeEnrichedLead(lead, sessionId) {
  const socials = [lead.instagram, lead.facebook, lead.linkedin, lead.twitter, lead.youtube, lead.tiktok, lead.threads].filter(Boolean);
  lead.socialMediaCount = socials.length;
  lead._socialCount = socials.length;
  store.saveVendor(lead, sessionId);
  const sid = sessionId || lead.sessionId || null;
  sse.broadcastVendor(lead, sid);
  if (sid) {
    const now = Date.now();
    if (_lastEnrichEmit.size > 200) _lastEnrichEmit.clear();
    if (now - (_lastEnrichEmit.get(sid) || 0) >= 1800) {
      _lastEnrichEmit.set(sid, now);
      const sessIdsCount = typeof store.getSessionLeadCount === 'function' ? store.getSessionLeadCount(sid) : 0;
      if (sessIdsCount > 1000) {
        sse.broadcastProgress({ sessionId: sid, status: 'running', vendorsFound: sessIdsCount, enrichedHeartbeat: true }, sid);
        return;
      }
      const sessLeads = store.getVendorsBySession(sid);
      let phonesFound = 0, mobilesFound = 0, landlinesFound = 0, emailsFound = 0;
      for (const l of sessLeads) {
        if (l.mobilePhone || l.isMobile) { mobilesFound++; phonesFound++; }
        else if (l.phone || l.landlinePhone) { landlinesFound++; phonesFound++; }
        if (l.email || (Array.isArray(l.emails) && l.emails.length > 0)) emailsFound++;
      }
      sse.broadcastProgress({ sessionId: sid, status: 'running', vendorsFound: sessLeads.length, phonesFound, mobilesFound, landlinesFound, emailsFound }, sid);
    }
  }
}

async function enrichVendor(vendorId) {
  const lead = store.getVendorById(vendorId);
  if (!lead) return { ok: false, message: 'Vendor not found in active store' };
  const country = lead.country || 'IN';
  if (lead.website && !isSharedDirectoryHost(lead.website)) { try { await extractDeepBusinessContacts(lead, country); } catch (_) {} }
  if (!lead.phone || !lead.mobilePhone || !lead.instagram || !lead.facebook || !lead.email) {
    try {
      const hunted = await huntOnlineDossier(lead.name, lead.locality, lead.city, country, lead.website, lead.placeId);
      applyHuntedToLead(lead, hunted);
    } catch (_) {}
  }
  finalizeEnrichedLead(lead, lead.sessionId);
  return { ok: true, success: true, vendor: lead };
}

const websiteQueue = [];
const zeroPhoneRescueQueue = [];
const phoneRescueQueue = [];
const socialEnrichQueue = [];
const stoppedSessions = new Set();
let activeWebWorkers = 0;
let activeRescueWorkers = 0;
let activeSocialWorkers = 0;

function abortSessionEnrichment(sessionId) {
  if (!sessionId) return;
  stoppedSessions.add(sessionId);
  if (stoppedSessions.size > 40) {
    const first = stoppedSessions.values().next().value;
    stoppedSessions.delete(first);
  }
  const keep = (item) => item && item.sessionId !== sessionId;
  for (const q of [websiteQueue, zeroPhoneRescueQueue, phoneRescueQueue, socialEnrichQueue]) {
    const filtered = q.filter(keep);
    q.length = 0;
    q.push(...filtered);
  }
}

function getWorkerLimits() {
  const prof = HardwareSafetyEngine.getProfile();
  return {
    maxWeb: prof.isThrottled ? 2 : Math.max(2, Math.min(16, Number(prof.webEnrichWorkers) || 4)),
    maxRescue: Math.max(1, Math.min(10, Number(prof.huntWorkers) || 1)),
    maxSocial: prof.isThrottled ? 1 : Math.max(1, Math.min(6, Number(prof.huntWorkers) || 1))
  };
}

function getQueueLimits(profOverride = null) {
  const prof = profOverride || HardwareSafetyEngine.getProfile();
  const gb = Number(prof.totalGb) || 1;
  if (gb <= 1.2 || prof.isThrottled) {
    return {
      maxWeb: 400,
      maxZeroPhone: 300,
      maxUpgradePhone: 150,
      maxSocial: 150,
      socialDeferZeroThreshold: 180
    };
  }
  if (gb <= 2.5) {
    return {
      maxWeb: 3000,
      maxZeroPhone: 1500,
      maxUpgradePhone: 800,
      maxSocial: 1000,
      socialDeferZeroThreshold: 250
    };
  }
  return {
    maxWeb: 10000,
    maxZeroPhone: 4000,
    maxUpgradePhone: 2000,
    maxSocial: 4000,
    socialDeferZeroThreshold: 600
  };
}

function getEnricherStats() {
  return {
    activeWebWorkers,
    activeRescueWorkers,
    activeSocialWorkers,
    activeHuntWorkers: activeRescueWorkers + activeSocialWorkers,
    websiteQueue: websiteQueue.length,
    hunterQueue: zeroPhoneRescueQueue.length + phoneRescueQueue.length + socialEnrichQueue.length
  };
}

function enqueuePhoneRescue(item, lead) {
  if (!item || !lead) return;
  const limits = getQueueLimits();
  const hasAnyPhone = Boolean(lead.phone || lead.mobilePhone || lead.landlinePhone);
  if (!hasAnyPhone) {
    if (zeroPhoneRescueQueue.length < limits.maxZeroPhone) {
      zeroPhoneRescueQueue.push(item);
      pumpPhoneRescueQueue();
    }
    return;
  }
  if (!lead.mobilePhone && phoneRescueQueue.length < limits.maxUpgradePhone) {
    phoneRescueQueue.push(item);
    pumpPhoneRescueQueue();
  }
}

const ALL_SOCIAL_FIELDS = ['instagram', 'facebook', 'linkedin', 'youtube', 'twitter', 'tiktok', 'threads'];

function hasAnySocialUrl(lead) {
  return Boolean(lead && ALL_SOCIAL_FIELDS.some((k) => Boolean(lead[k])));
}

function hasAllSocialsAndEmail(lead) {
  return Boolean(lead && lead.email && ALL_SOCIAL_FIELDS.every((k) => Boolean(lead[k])));
}

function parseSocialHostAndHandle(rawUrl = '') {
  try {
    const u = new URL(/^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`);
    const host = u.hostname.replace(/^(?:www\.|m\.|mbasic\.)/i, '').toLowerCase();
    const seg = u.pathname.replace(/^\/+|\/+$/g, '');
    return { host, seg, url: u.origin + u.pathname };
  } catch (_) {
    return null;
  }
}

async function rescueMobileFromSocialProfiles(lead, country = 'IN') {
  if (!lead || !hasAnySocialUrl(lead)) return null;
  const tSoc0 = Date.now();
  const cc = String(country || lead.country || 'IN').toUpperCase();
  const profileUrls = ALL_SOCIAL_FIELDS.map((k) => lead[k]).filter(Boolean).slice(0, 4);
  if (profileUrls.length === 0) return null;

  const out = { phones: [] };
  const phonesMap = new Map();
  const absorbCandidate = (cand = '', isWa = false) => {
    const pInfo = parsePhoneDetails(cand, cc);
    const d10 = pInfo.primary ? pInfo.primary.replace(/\D/g, '').slice(-10) : String(cand).replace(/\D/g, '').slice(-10);
    if (!d10 || d10.length < 7 || BLACKLISTED_PHONES.has(d10) || isDummyPhoneDigits(d10)) return;
    if (!phonesMap.has(d10)) phonesMap.set(d10, pInfo.primary || cand);
    if ((pInfo.isMobile || (isWa && d10.length === 10)) && !pInfo.isVirtualProxy && !out.mobilePhone) {
      out.mobilePhone = pInfo.mobile || (cc === 'IN' && d10.length === 10 && /^[6-9]/.test(d10) ? `+91${d10}` : cand);
      out.isMobile = true;
      out.isVirtualProxy = false;
      out.mobileVerified = 'Yes';
      out.whatsappLink = pInfo.whatsappLink || `https://wa.me/${String(out.mobilePhone).replace(/\D/g, '')}`;
      out.whatsappAvailable = true;
    } else if (pInfo.isLandline && !out.landlinePhone) {
      out.landlinePhone = pInfo.landline || cand;
      out.isLandline = true;
    }
  };

  // 1. Fetch public social pages directly via TLS sidecar / HTTPS for meta bios & wa.me links (up to 3 profiles)
  const htmlPages = await Promise.all(
    profileUrls.slice(0, 3).map((su) => httpsGetText(su, 3500).catch(() => ''))
  );
  for (const html of htmlPages) {
    if (!html || html.length < 60) continue;
    const waMatches = html.match(/(?:https?:)?\/\/(?:wa\.me\/|api\.whatsapp\.com\/send\?[^"'\s<>]*phone=)([0-9+]{8,16})/gi) || [];
    for (const wm of waMatches) absorbCandidate(wm.replace(/\D/g, ''), true);
    const parsed = parseDossierHtml(html, cc, lead);
    if (parsed.whatsappLink) absorbCandidate(parsed.whatsappLink, true);
    for (const p of [parsed.mobilePhone, parsed.phone, parsed.landlinePhone, ...(parsed.phones || [])].filter(Boolean)) {
      absorbCandidate(p, false);
    }
    if (parsed.email && isValidBusinessEmail(parsed.email) && !out.email) {
      out.email = parsed.email;
      out.emails = [parsed.email];
    }
  }

  // 2. Targeted SERP across known social handles + wa.me if public profile page is login-walled or lacked mobile
  if (!out.mobilePhone) {
    const siteClauses = [];
    for (const pu of profileUrls.slice(0, 3)) {
      const info = parseSocialHostAndHandle(pu);
      if (info && info.host && info.seg) siteClauses.push(`site:${info.host}/${info.seg}`);
    }
    const nameStr = String(lead.name || '').trim();
    const cityStr = String(lead.city || lead.locality || '').trim();
    const sitePart = siteClauses.length ? `(${siteClauses.join(' OR ')} OR site:wa.me)` : '';
    const qSocMob = `${nameStr ? `"${nameStr}"` : ''} ${cityStr} ${sitePart} mobile OR whatsapp OR phone OR contact`.replace(/\s+/g, ' ').trim();
    const cards = await searchSerpCards(qSocMob, 0).catch(() => []);
    if (cards.length > 0) {
      const serpParsed = parseSerpCardsForLead(cards, lead, cc);
      for (const p of [serpParsed.mobilePhone, serpParsed.phone, serpParsed.landlinePhone, ...(serpParsed.phones || [])].filter(Boolean)) {
        absorbCandidate(p, Boolean(serpParsed.whatsappLink));
      }
      if (serpParsed.whatsappLink) {
        absorbCandidate(serpParsed.whatsappLink, true);
        if (!out.whatsappLink) out.whatsappLink = serpParsed.whatsappLink;
      }
      if (serpParsed.email && isValidBusinessEmail(serpParsed.email) && !out.email) {
        out.email = serpParsed.email;
        out.emails = serpParsed.emails || [serpParsed.email];
      }
    }
  }

  out.phones = Array.from(phonesMap.values());
  out.phone = out.mobilePhone || out.landlinePhone || out.phones[0] || '';
  const hasOutput = Boolean(out.mobilePhone || out.landlinePhone || out.email || out.whatsappLink);
  recordEngineResult({
    engine: 'social_mobile_extractor',
    country: cc,
    latencyMs: Date.now() - tSoc0,
    leads: hasOutput ? 1 : 0,
    phones: out.mobilePhone ? 1 : 0,
    tripCircuitOnEmpty: false
  });
  return hasOutput ? out : null;
}

function handlePostWebItem(item) {
  if (!item || stoppedSessions.has(item.sessionId)) return;
  const { lead } = item;
  const limits = getQueueLimits();
  if (!lead.mobilePhone) enqueuePhoneRescue(item, lead);
  if ((!hasAllSocialsAndEmail(lead) || (!lead.mobilePhone && hasAnySocialUrl(lead))) && socialEnrichQueue.length < limits.maxSocial) {
    socialEnrichQueue.push(item);
    pumpSocialQueue();
  }
}

function pumpWebsiteQueue() {
  const { maxWeb } = getWorkerLimits();
  while (activeWebWorkers < maxWeb && websiteQueue.length > 0) {
    if (websiteQueue.length >= 3) {
      const batch = [];
      while (batch.length < 10 && websiteQueue.length > 0) {
        const nextItem = websiteQueue.shift();
        if (nextItem && !stoppedSessions.has(nextItem.sessionId)) batch.push(nextItem);
      }
      if (!batch.length) continue;
      activeWebWorkers++;
      (async () => {
        try {
          const updatedLeads = await extractBatchBusinessContacts(batch.map((b) => b.lead), batch[0].country);
          const updatedSet = new Set(updatedLeads);
          for (const item of batch) {
            if (stoppedSessions.has(item.sessionId)) continue;
            if (updatedSet.has(item.lead)) finalizeEnrichedLead(item.lead, item.sessionId);
            handlePostWebItem(item);
          }
        } catch (_) {
        } finally {
          activeWebWorkers--;
          pumpWebsiteQueue();
        }
      })();
      continue;
    }
    const item = websiteQueue.shift();
    if (!item || stoppedSessions.has(item.sessionId)) continue;
    activeWebWorkers++;
    (async () => {
      try {
        const { lead, sessionId, country } = item;
        const changed = await extractDeepBusinessContacts(lead, country);
        if (stoppedSessions.has(sessionId)) return;
        if (changed) finalizeEnrichedLead(lead, sessionId);
        handlePostWebItem(item);
      } catch (_) {} finally {
        activeWebWorkers--;
        pumpWebsiteQueue();
      }
    })();
  }
}

function pumpPhoneRescueQueue() {
  const { maxRescue } = getWorkerLimits();
  while (activeRescueWorkers < maxRescue && (zeroPhoneRescueQueue.length > 0 || phoneRescueQueue.length > 0)) {
    // Priority Tier 1: Leads with zero phone (!phone && !mobilePhone && !landlinePhone) ALWAYS drain first
    const item = zeroPhoneRescueQueue.length > 0 ? zeroPhoneRescueQueue.shift() : phoneRescueQueue.shift();
    if (!item || stoppedSessions.has(item.sessionId)) continue;
    activeRescueWorkers++;
    (async () => {
      try {
        const { lead, sessionId, country } = item;
        if (!lead.mobilePhone && !stoppedSessions.has(sessionId)) {
          const rescued = await rescuePhoneAndBasics(lead, country);
          if (!stoppedSessions.has(sessionId) && applyHuntedToLead(lead, rescued)) {
            finalizeEnrichedLead(lead, sessionId);
          }
        }
        if (!stoppedSessions.has(sessionId)) {
          const limits = getQueueLimits();
          const missingAnySocialOrEmail = !hasAllSocialsAndEmail(lead);
          if (lead.website && !isSharedDirectoryHost(lead.website) && (!lead.mobilePhone || missingAnySocialOrEmail) && websiteQueue.length < limits.maxWeb) {
            websiteQueue.push(item);
            pumpWebsiteQueue();
          } else if ((missingAnySocialOrEmail || (!lead.mobilePhone && hasAnySocialUrl(lead))) && socialEnrichQueue.length < limits.maxSocial) {
            socialEnrichQueue.push(item);
            pumpSocialQueue();
          }
        }
      } catch (_) {} finally {
        activeRescueWorkers--;
        pumpPhoneRescueQueue();
        const limits = getQueueLimits();
        if (zeroPhoneRescueQueue.length === 0 && phoneRescueQueue.length < Math.min(150, limits.maxUpgradePhone)) pumpSocialQueue();
      }
    })();
  }
}

function pumpSocialQueue() {
  const limits = getQueueLimits();
  const { maxSocial } = getWorkerLimits();
  // Never completely starve social enrichment when zero-phone rescue backlog builds up
  const limit = zeroPhoneRescueQueue.length > limits.socialDeferZeroThreshold
    ? 1
    : (phoneRescueQueue.length > 80 ? Math.min(2, maxSocial) : maxSocial);
  while (activeSocialWorkers < limit && socialEnrichQueue.length > 0) {
    const item = socialEnrichQueue.shift();
    if (!item || stoppedSessions.has(item.sessionId)) continue;
    activeSocialWorkers++;
    (async () => {
      try {
        const { lead, sessionId, country } = item;
        const missingSocialOrEmail = !lead.website || !hasAllSocialsAndEmail(lead);
        const needsSocialMobileRescue = !lead.mobilePhone && hasAnySocialUrl(lead);
        if ((missingSocialOrEmail || needsSocialMobileRescue) && !stoppedSessions.has(sessionId)) {
          const hadWebsite = Boolean(lead.website);
          let updated = false;
          if (!lead.mobilePhone && hasAnySocialUrl(lead) && !stoppedSessions.has(sessionId)) {
            const socHunted = await rescueMobileFromSocialProfiles(lead, country).catch(() => null);
            if (!stoppedSessions.has(sessionId) && socHunted && applyHuntedToLead(lead, socHunted)) {
              updated = true;
            }
          }
          if (missingSocialOrEmail && !stoppedSessions.has(sessionId)) {
            const serpHunted = await rescueEmailAndWebsiteViaSerp(lead, country).catch(() => null);
            if (!stoppedSessions.has(sessionId) && serpHunted && applyHuntedToLead(lead, serpHunted)) updated = true;
          }
          if (!hadWebsite && lead.website && !stoppedSessions.has(sessionId)) {
            if (await extractDeepBusinessContacts(lead, country).catch(() => false)) updated = true;
          }
          if ((!lead.mobilePhone && hasAnySocialUrl(lead)) && !stoppedSessions.has(sessionId)) {
            const postSoc = await rescueMobileFromSocialProfiles(lead, country).catch(() => null);
            if (!stoppedSessions.has(sessionId) && postSoc && applyHuntedToLead(lead, postSoc)) updated = true;
          }
          if ((!hasAllSocialsAndEmail(lead) || !lead.mobilePhone) && !stoppedSessions.has(sessionId) && (await isTlsSidecarHealthy())) {
            const safeSite = lead.website && !isSharedDirectoryHost(lead.website) ? lead.website : '';
            const { postSidecarJson } = require('../engines/sidecarPost');
            const hunted = await postSidecarJson('/enrich/lead', {
              name: lead.name, locality: lead.locality, city: lead.city, country, website: safeSite
            }, 20000);
            if (!stoppedSessions.has(sessionId) && hunted?.success && hunted.lead && bingMatchesLeadIdentity(JSON.stringify(hunted.lead), lead) && applyHuntedToLead(lead, hunted.lead)) {
              updated = true;
            }
          }
          if (updated && !stoppedSessions.has(sessionId)) finalizeEnrichedLead(lead, sessionId);
        }
      } catch (_) {} finally {
        activeSocialWorkers--;
        pumpSocialQueue();
      }
    })();
  }
}

function queueLeadEnrichment(lead, sessionId, country = 'IN') {
  if (!lead || stoppedSessions.has(sessionId)) return;
  const limits = getQueueLimits();
  const hasAnyPhone = Boolean(lead.phone || lead.mobilePhone || lead.landlinePhone);
  const hasOfficialWebsite = Boolean(lead.website && !isSharedDirectoryHost(lead.website));
  const missingAnySocialOrEmail = !hasAllSocialsAndEmail(lead);
  const needsWeb = hasOfficialWebsite && (!lead.mobilePhone || !lead.whatsappLink || missingAnySocialOrEmail);
  if (needsWeb && websiteQueue.length < limits.maxWeb) {
    websiteQueue.push({ lead, sessionId, country });
    pumpWebsiteQueue();
    return;
  }
  if (!hasAnyPhone || !lead.mobilePhone) {
    enqueuePhoneRescue({ lead, sessionId, country }, lead);
    return;
  }
  if ((missingAnySocialOrEmail || (!lead.mobilePhone && hasAnySocialUrl(lead))) && socialEnrichQueue.length < limits.maxSocial) {
    socialEnrichQueue.push({ lead, sessionId, country });
    pumpSocialQueue();
  }
}

async function drainSessionEnrichment(sessionId, timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const hasZero = zeroPhoneRescueQueue.some((i) => i.sessionId === sessionId);
    const hasUpgrade = phoneRescueQueue.some((i) => i.sessionId === sessionId);
    const hasWeb = websiteQueue.some((i) => i.sessionId === sessionId);
    const hasSocial = socialEnrichQueue.some((i) => i.sessionId === sessionId);
    const activeTotal = activeRescueWorkers + activeWebWorkers + activeSocialWorkers;
    if (!hasZero && !hasUpgrade && !hasWeb && !hasSocial && activeTotal === 0) break;
    await new Promise((r) => setTimeout(r, 250));
  }
}

async function drainPhoneRescue(sessionId, timeoutMs = 18000) {
  return drainSessionEnrichment(sessionId, timeoutMs);
}

async function enrichBatchLeads(ids = [], sessionId = null) {
  const limits = getQueueLimits();
  const idList = Array.isArray(ids) ? ids.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 250) : [];
  let queuedWeb = 0;
  let queuedHunt = 0;
  for (const id of idList) {
    const lead = store.getVendorById(id) || store.vendors?.get?.(id);
    if (!lead) continue;
    const country = lead.country || 'IN';
    const sid = lead.sessionId || sessionId || null;
    if (lead.website && !isSharedDirectoryHost(lead.website) && websiteQueue.length < limits.maxWeb) {
      websiteQueue.push({ lead, sessionId: sid, country });
      queuedWeb++;
    } else if (!lead.mobilePhone && phoneRescueQueue.length < limits.maxUpgradePhone) {
      phoneRescueQueue.push({ lead, sessionId: sid, country });
      queuedHunt++;
    } else if (socialEnrichQueue.length < limits.maxSocial) {
      socialEnrichQueue.push({ lead, sessionId: sid, country });
      queuedHunt++;
    }
  }
  if (queuedWeb > 0) pumpWebsiteQueue();
  if (queuedHunt > 0) { pumpPhoneRescueQueue(); pumpSocialQueue(); }
  return { ok: true, queued: queuedWeb + queuedHunt, queuedWeb, queuedHunt, stats: getEnricherStats() };
}

async function drainWebsiteBatchForExport(leads = [], country = 'IN', maxLeads = 48, timeoutMs = 4500) {
  if (!Array.isArray(leads) || leads.length === 0) return 0;
  const needsContact = (l) => Boolean(l && (!l.mobilePhone || (!l.email && !(Array.isArray(l.emails) && l.emails.length > 0))));
  const webTargets = leads
    .filter((l) => l && l.website && !isSharedDirectoryHost(l.website) && needsContact(l))
    .slice(0, maxLeads);
  const socialOnlyTargets = leads
    .filter((l) => l && (!l.website || isSharedDirectoryHost(l.website)) && !l.mobilePhone && hasAnySocialUrl(l))
    .slice(0, Math.max(8, Math.floor(maxLeads / 2)));
  if (webTargets.length === 0 && socialOnlyTargets.length === 0) return 0;
  let updatedCount = 0;
  const deadline = Date.now() + Math.max(500, Number(timeoutMs) || 4500);

  if (webTargets.length > 0) {
    try {
      const tlsUpdated = await Promise.race([
        extractBatchBusinessContacts(webTargets, country || webTargets[0]?.country || 'IN'),
        new Promise((r) => setTimeout(() => r([]), Math.max(400, deadline - Date.now())))
      ]);
      for (const lead of tlsUpdated) {
        updatedCount += 1;
        store.saveVendor?.(lead, lead.sessionId);
      }
    } catch (_) {}
  }

  const remainingWeb = webTargets.filter(needsContact);
  const remainingSocial = Array.from(new Set([
    ...webTargets.filter((l) => !l.mobilePhone && hasAnySocialUrl(l)),
    ...socialOnlyTargets
  ]));
  const remaining = Array.from(new Set([...remainingWeb, ...remainingSocial]));
  if (remaining.length === 0 || Date.now() >= deadline) return updatedCount;

  let idx = 0;
  const runWorker = async () => {
    while (idx < remaining.length && Date.now() < deadline) {
      const lead = remaining[idx++];
      if (!lead) continue;
      const cc = country || lead.country || 'IN';
      try {
        if (lead.website && !isSharedDirectoryHost(lead.website) && needsContact(lead)) {
          const changed = await Promise.race([
            extractDeepBusinessContacts(lead, cc),
            new Promise((r) => setTimeout(() => r(false), Math.max(250, deadline - Date.now())))
          ]);
          if (changed) {
            updatedCount += 1;
            store.saveVendor?.(lead, lead.sessionId);
          }
        }
        if (!lead.mobilePhone && hasAnySocialUrl(lead) && Date.now() < deadline) {
          const socHunted = await Promise.race([
            rescueMobileFromSocialProfiles(lead, cc),
            new Promise((r) => setTimeout(() => r(null), Math.max(250, deadline - Date.now())))
          ]);
          if (socHunted && applyHuntedToLead(lead, socHunted)) {
            updatedCount += 1;
            store.saveVendor?.(lead, lead.sessionId);
          }
        }
      } catch (_) {}
    }
  };
  await Promise.all(Array.from({ length: Math.min(8, remaining.length) }, () => runWorker()));
  return updatedCount;
}

module.exports = {
  enrichVendor,
  huntOnlineDossier,
  rescuePhoneAndBasics,
  rescueMobileFromSocialProfiles,
  rescueEmailAndWebsiteViaSerp,
  parseSerpCardsForLead,
  serpSocialUrlMatchesBrand,
  queueLeadEnrichment,
  drainPhoneRescue,
  drainSessionEnrichment,
  drainWebsiteBatchForExport,
  abortSessionEnrichment,
  enrichBatchLeads,
  getEnricherStats,
  getQueueLimits
};
