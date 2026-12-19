'use strict';

/**
 * server/src/engines/contactExtractor/index.js
 * High-Speed Pure HTTP + JSON-LD + Microdata Business Contact & Social Extractor.
 * Zero in-process Chromium. Follows bounded same-origin contact/about links, parses page text,
 * tel:/mailto:/JSON-LD signals, then degrades through two optional sidecars:
 *   1. ScraperPanda JS renderer (only when plain HTTP returns empty / anti-bot),
 *   2. TLS Sidecar crawler (last resort for stubborn pages).
 */

const http = require('http');
const https = require('https');
const { URL } = require('url');
const { crawlWebsiteContactsTls, crawlWebsiteContactsBatchTls, isTlsSidecarHealthy } = require('../tlsSidecar');
const { renderPageScraperpanda } = require('../scraperpanda');
const { parsePhoneDetails, extractPhonesFromText, BLACKLISTED_PHONES } = require('../phoneUtils');
const { isValidBusinessEmail, checkDomainMx, getRegistrableDomain, sanitizeSocialUrl, isSharedDirectoryHost } = require('../../taxonomy/safetyFilter');
const { resolveSafePublicHost } = require('../../middleware/security');

const IGNORE_IG = new Set(['p', 'reel', 'reels', 'stories', 'explore', 'popular', 'tags', 'hashtag', 'directory', 'search', 'about', 'legal', 'accounts', 'developer', 'o1', 'whatsapp', 'bdthemes', 'elementor', 'wordpress', 'shopify', 'woocommerce']);
const IGNORE_FB = new Set(['2008', 'people', 'p', 'sharer', 'sharer.php', 'share', 'share.php', 'wordpresscom', 'groups', 'events', 'help', 'pages', 'tr', 'plugins', 'dialog', 'privacy', 'policies', 'login', 'recover', 'watch', 'marketplace', 'pg', 'directory', 'hashtag', 'search', 'whatsapp', 'bdthemes', 'elementor', 'home.php', 'l.php', 'profile.php', 'business', 'meta']);
const IGNORE_EMAIL_RE = /\.(png|jpe?g|webp|gif|svg|css|js)$|sentry|example\.com|example@mail\.com|^xxx@|@qq\.com$|latofonts\.com|impallari@gmail\.com|wixpress|domain\.com|noreply@|john@email\.com|robert@broofa\.com|@broofa\.com|@email\.com|@crazygames\.com|@test\.com|@yourdomain|@company\.com/i;

function normalizeUrl(targetUrl) {
  if (!targetUrl) return '';
  let u = String(targetUrl).trim();
  if (!u.startsWith('http://') && !u.startsWith('https://')) u = 'https://' + u;
  return u;
}

async function fetchText(targetUrl, timeoutMs = 3000, hops = 0) {
  if (hops > 3 || timeoutMs < 400) return '';
  let parsed;
  try {
    const u = normalizeUrl(targetUrl);
    if (!u) return '';
    parsed = new URL(u);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    const isPublic = await resolveSafePublicHost(parsed.hostname);
    if (!isPublic) return '';
  } catch (_) {
    return '';
  }

  return new Promise((resolve) => {
    try {
      const transport = parsed.protocol === 'https:' ? https : http;
      const req = transport.get(parsed, {
        timeout: timeoutMs,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
          'Accept': 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8'
        }
      }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          try {
            const redirectUrl = new URL(res.headers.location, parsed).toString();
            return fetchText(redirectUrl, timeoutMs - 400, hops + 1).then(resolve);
          } catch (_) { return resolve(''); }
        }
        if (res.statusCode !== 200) { res.resume(); return resolve(''); }
        let data = '';
        res.setEncoding('utf8');
        res.on('data', chunk => {
          data += chunk;
          if (data.length > 220000) { res.destroy(); resolve(data); }
        });
        res.on('end', () => resolve(data));
        res.on('error', () => resolve(data || ''));
      });
      req.on('error', () => resolve(''));
      req.on('timeout', () => { req.destroy(); resolve(''); });
    } catch (_) { resolve(''); }
  });
}

const CONTACT_PATHS = [
  ['/contact', 1], ['/contact-us', 1], ['/about', 1],
  ['/reservations', 1], ['/booking', 1], ['/bookings', 1], ['/enquire', 1], ['/enquiry', 1],
  ['/contactme', 2], ['/contact-me', 2], ['/contact_us', 2], ['/contactus', 2],
  ['/contactenos', 2], ['/contacto', 2], ['/contacter', 2], ['/contatto', 2],
  ['/contato', 2], ['/get-in-touch', 2], ['/reach-us', 2], ['/reach-out', 2],
  ['/nous-contacter', 2], ['/fale-conosco', 2], ['/kontakt', 2],
  ['/concierge', 2], ['/travel-desk', 2], ['/tours', 2], ['/packages', 2], ['/tariff', 2],
  ['/about-us', 3], ['/team', 3], ['/staff', 3], ['/doctors', 3],
  ['/appointments', 3], ['/locations', 3]
];
const CONTACT_LINK_RE = /contact|reach[\s_-]*(?:us|out)|get[\s_-]*in[\s_-]*touch|talk[\s_-]*to[\s_-]*us|speak[\s_-]*to[\s_-]*us|write[\s_-]*to[\s_-]*us|email[\s_-]*us|call[\s_-]*us|phone[\s_-]*us|message[\s_-]*us|send[\s_-]*(?:us[\s_-]*)?(?:a[\s_-]*)?message|(?:enquir|inquir)[ye]|customer[\s_-]*(?:care|support|service)|support[\s_-]*us|appointment|book(?:ing|[\s_-]*(?:now|a))|reserv(?:ation|e)|concierge|travel[\s_-]*desk|tariff|tours?|packages?|request[\s_-]*a[\s_-]*call|find[\s_-]*us|cont[aá]ct|cont[aá]ctenos|contacto|contacter|contatto|contato|fale[\s_-]*conosco|nous[\s_-]*contacter|kontakt/i;
const RELATED_LINK_RE = /about|team|staff|doctor|appointment|location|branch|clinic|office|tour|package|resort|hotel/i;
const HOSPITALITY_EMAIL_PREFIX_RE = /^(?:reservations?|bookings?|frontdesk|concierge|tours?|holidays?|travel|packages?|desk|gm|info|contact|hello|sales|support|enquir(?:y|ies))@/i;
const INTERNAL_PAGE_SKIP_RE = /\.(pdf|jpg|jpeg|png|gif|svg|css|js|zip|woff2?|ttf|ico|mp4|mp3)$/i;

function discoverContactSubpages(homeHtml, baseUrl) {
  let base;
  try { base = new URL(baseUrl); } catch (_) { return []; }
  const root = base.origin;
  const candidates = new Map();
  const add = (rawUrl, priority = 1) => {
    try {
      const url = new URL(String(rawUrl).replace(/&amp;/gi, '&'), base);
      if (url.origin !== root || !/^https?:$/.test(url.protocol) || INTERNAL_PAGE_SKIP_RE.test(url.pathname)) return;
      url.hash = '';
      const normalized = url.toString().replace(/\/$/, '') || root;
      candidates.set(normalized, Math.min(priority, candidates.get(normalized) ?? priority));
    } catch (_) { }
  };

  // Contact details for deep profile URLs are commonly published at the root.
  if (base.pathname.split('/').filter(Boolean).length > 0) {
    for (const path of ['/contact', '/contact-us', '/about']) add(`${root}${path}`, 0);
  }
  for (const [path, priority] of CONTACT_PATHS) add(`${root}${path}`, priority);

  const anchorRe = /<a\b([^>]*?)href=["']([^"']+)["']([^>]*)>([\s\S]*?)<\/a>/gi;
  let match;
  while (homeHtml && (match = anchorRe.exec(homeHtml)) !== null) {
    const attributes = `${match[1]} ${match[3]}`;
    const href = match[2];
    const label = match[4].replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ').replace(/\s+/g, ' ');
    if (CONTACT_LINK_RE.test(`${href} ${attributes} ${label}`)) add(href, 0);
    else if (RELATED_LINK_RE.test(`${href} ${attributes} ${label}`)) add(href, 3);
    else add(href, 4);
  }

  return [...candidates.entries()]
    .sort((a, b) => a[1] - b[1])
    .slice(0, 10)
    .map(([url]) => url);
}

// Decode Cloudflare's data-cfemail obfuscation.
function decodeCfEmail(hex) {
  try {
    const key = parseInt(String(hex).slice(0, 2), 16);
    const bytes = [];
    for (let i = 2; i < String(hex).length; i += 2) bytes.push(parseInt(String(hex).slice(i, i + 2), 16) ^ key);
    return Buffer.from(bytes).toString('utf8');
  } catch (_) { return ''; }
}

// Decode "name [at] domain [dot] com" style obfuscation.
function decodeObfuscatedEmails(text) {
  if (!text) return [];
  const deob = String(text)
    .replace(/\s*[\(\[\{]\s*at\s*[\)\]\}]\s*/gi, '@')
    .replace(/\s*[\(\[\{]\s*dot\s*[\)\]\}]\s*/gi, '.')
    .replace(/&#64;|&commat;/gi, '@')
    .replace(/%40/gi, '@')
    .replace(/\s+@\s+/g, '@')
    .replace(/\s*\.\s*/g, '.');
  return (deob.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,15}/g) || []).map((e) => e.toLowerCase());
}

function extractJsonLdSignals(html, signals) {
  const ldRe = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = ldRe.exec(html)) !== null) {
    try {
      const raw = JSON.parse(m[1]);
      const items = Array.isArray(raw) ? raw : [raw];
      for (const obj of items) {
        if (!obj || typeof obj !== 'object') continue;
        signals.objects.push(obj);
        if (obj.telephone) signals.phones.push(String(obj.telephone));
        if (obj.email) signals.emails.push(String(obj.email).replace(/^mailto:/i, '').trim().toLowerCase());
        if (obj.logo) {
          const lUrl = typeof obj.logo === 'string' ? obj.logo : (obj.logo?.url || '');
          if (lUrl) signals.logos.push(String(lUrl).trim());
        }
        if (obj.image) {
          const iUrl = typeof obj.image === 'string' ? obj.image : (obj.image?.url || (Array.isArray(obj.image) ? obj.image[0] : ''));
          if (iUrl) signals.photos.push(String(iUrl).trim());
        }
        const sameAs = Array.isArray(obj.sameAs) ? obj.sameAs : (obj.sameAs ? [obj.sameAs] : []);
        for (const s of sameAs) signals.links.push(String(s));
      }
    } catch (_) { }
  }
}

function matchSocialHandle(html, extraLinksText, regex, ignoredSet) {
  const combined = `${extraLinksText}\n${html}`;
  let m;
  while ((m = regex.exec(combined)) !== null) {
    const handle = String(m[1] || '').replace(/[/?#].*$/, '').trim();
    if (handle && handle.length >= 3 && !ignoredSet.has(handle.toLowerCase())) {
      return handle;
    }
  }
  return '';
}

function parseContactDataFromHtml(html, countryCode = 'IN') {
  if (!html) return null;
  const ldSignals = { phones: [], emails: [], links: [], objects: [], logos: [], photos: [] };
  extractJsonLdSignals(html, ldSignals);

  const mailtoMatches = [];
  const mailRe = /href=["']mailto:([^"'?#\s>]+)/gi;
  let mm;
  while ((mm = mailRe.exec(html)) !== null) {
    try { mailtoMatches.push(decodeURIComponent(mm[1]).trim().toLowerCase()); } catch (_) { mailtoMatches.push(mm[1].trim().toLowerCase()); }
  }

  const telMatches = [];
  const telRe = /href=["']tel:([^"'>]+)["']/gi;
  let tm;
  while ((tm = telRe.exec(html)) !== null) {
    try { telMatches.push(decodeURIComponent(tm[1]).trim()); } catch (_) { telMatches.push(tm[1].trim()); }
  }

  const htmlWithoutCommentsAndStyles = html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, ' ')
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');
  const strippedText = htmlWithoutCommentsAndStyles.replace(/<[^>]+>/g, ' ');

  const textEmails = (strippedText.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,15}/g) || []).map(e => e.toLowerCase());
  const cfEmails = [];
  const cfRe = /data-cfemail=["']([0-9a-f]+)["']/gi;
  let cfM;
  while ((cfM = cfRe.exec(html)) !== null) {
    const decoded = decodeCfEmail(cfM[1]);
    if (decoded) cfEmails.push(decoded.toLowerCase());
  }
  const obfuscatedEmails = decodeObfuscatedEmails(strippedText);
  const emails = Array.from(new Set([...ldSignals.emails, ...mailtoMatches, ...textEmails, ...cfEmails, ...obfuscatedEmails]))
    .filter((e) => !IGNORE_EMAIL_RE.test(e) && isValidBusinessEmail(e))
    .slice(0, 6);

  let mobilePhone = null;
  let landlinePhone = null;
  let whatsappLink = null;

  for (const rawTel of [...ldSignals.phones, ...telMatches]) {
    const info = parsePhoneDetails(rawTel, countryCode);
    if (info.mobile && !mobilePhone) {
      mobilePhone = info.mobile;
      whatsappLink = info.whatsappLink;
    } else if (info.landline && !landlinePhone) {
      landlinePhone = info.landline;
    }
  }

  const fromText = extractPhonesFromText(`${strippedText}\n${html.match(/wa\.me\/[^\s"'<>]+|api\.whatsapp\.com[^\s"'<>]+/gi)?.join(' ') || ''}`, countryCode);
  if (!mobilePhone && fromText.mobilePhone) {
    mobilePhone = fromText.mobilePhone;
    whatsappLink = fromText.whatsappLink;
  }
  if (!landlinePhone && fromText.landlinePhone) landlinePhone = fromText.landlinePhone;
  if (!whatsappLink && fromText.whatsappLink) whatsappLink = fromText.whatsappLink;

  let decisionMaker = null;
  for (const obj of ldSignals.objects || []) {
    if (obj['@type'] === 'Person' || obj.founder || obj.director) {
      const p = obj.founder || obj.director || (obj['@type'] === 'Person' ? obj : null);
      if (p && (p.name || typeof p === 'string')) {
        decisionMaker = {
          name: String(p.name || p).trim(),
          title: String(p.jobTitle || 'Founder / Director').trim(),
          source: 'json-ld'
        };
        break;
      }
    }
  }

  if (!decisionMaker) {
    const titleRe = /\b(proprietor|founder|co-founder|owner|managing\s+director|general\s+manager|front\s+office\s+manager|reservation\s+manager|hotel\s+manager|tour\s+(?:director|manager|coordinator)|travel\s+(?:consultant|manager)|director|ceo|principal)\b/ig;
    let tm;
    while ((tm = titleRe.exec(strippedText)) !== null) {
      const afterTitle = strippedText.slice(tm.index + tm[0].length, tm.index + tm[0].length + 60);
      const nameMatch = afterTitle.match(/^[ \t]*(?::|-|–|—|\bis\b)?[ \t]*([A-Z][a-z]{1,18}(?:[ \t]+[A-Z][a-z]{1,18}){1,3})\b/);
      if (nameMatch && nameMatch[1] && nameMatch[1].length < 35 && !/^(about|contact|our|the|team|services|home|privacy|of|is|apartment|hotel|company|building)\b/i.test(nameMatch[1])) {
        decisionMaker = {
          name: nameMatch[1].trim(),
          title: tm[1].toUpperCase(),
          source: 'page-text'
        };
        break;
      }
    }
  }

  const extraLinksText = ldSignals.links.join('\n');
  const socialSource = `${extraLinksText}\n${htmlWithoutCommentsAndStyles}`;
  const igHandle = matchSocialHandle(htmlWithoutCommentsAndStyles, extraLinksText, /instagram\.com\/([a-zA-Z0-9_.-]+)/gi, IGNORE_IG);
  const fbHandle = matchSocialHandle(htmlWithoutCommentsAndStyles, extraLinksText, /(?:www\.|m\.|mbasic\.)?(?:facebook|fb)\.com\/([a-zA-Z0-9_.-]+)/gi, IGNORE_FB);
  const liMatch = socialSource.match(/(?:[a-z]{2,3}\.)?linkedin\.com\/((?:company|in)\/[a-zA-Z0-9_.-]+)/i);
  const twMatch = socialSource.match(/(?:twitter|x)\.com\/([a-zA-Z0-9_]{2,})/i);
  const ytMatch = socialSource.match(/youtube\.com\/((?:@[a-zA-Z0-9_.-]+|(?:channel|c|user)\/[a-zA-Z0-9_.-]+))/i);
  const ttMatch = socialSource.match(/tiktok\.com\/(@[a-zA-Z0-9_.-]+)/i);
  const thMatch = socialSource.match(/threads\.(?:net|com)\/(@[a-zA-Z0-9_.-]+)/i);

  const ogM = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)
    || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
  const ogImage = ogM ? ogM[1].trim() : '';
  const descM = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i)
    || html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i);
  const description = descM ? descM[1].trim().slice(0, 300) : '';

  const photoCandidate = ldSignals.photos[0] || ogImage || '';
  const logoCandidate = ldSignals.logos[0] || '';

  return {
    emails,
    mobilePhone,
    landlinePhone,
    whatsappLink,
    decisionMaker,
    description,
    photo: photoCandidate,
    logo: logoCandidate,
    instagram: igHandle ? sanitizeSocialUrl(`https://instagram.com/${igHandle}`, 'instagram') || null : null,
    facebook: fbHandle ? sanitizeSocialUrl(`https://facebook.com/${fbHandle}`, 'facebook') || null : null,
    linkedin: liMatch ? sanitizeSocialUrl(`https://linkedin.com/${liMatch[1]}`, 'linkedin') || null : null,
    twitter: twMatch && !['intent', 'share', 'home'].includes(twMatch[1].toLowerCase()) ? sanitizeSocialUrl(`https://x.com/${twMatch[1]}`, 'twitter') || null : null,
    youtube: ytMatch ? sanitizeSocialUrl(`https://youtube.com/${ytMatch[1]}`, 'youtube') || null : null,
    tiktok: ttMatch ? sanitizeSocialUrl(`https://www.tiktok.com/${ttMatch[1]}`, 'tiktok') || null : null,
    threads: thMatch ? sanitizeSocialUrl(`https://www.threads.net/${thMatch[1]}`, 'threads') || null : null
  };
}

async function mergeParsedContacts(lead, parsed, countryCode) {
  let changed = false;
  if (!parsed) return false;
  if (parsed.emails?.length > 0) {
    const siteHost = getRegistrableDomain(lead.website || '');
    const checked = [];
    for (const em of parsed.emails) {
      if (!isValidBusinessEmail(em)) continue;
      const mx = await checkDomainMx(em);
      if (mx === false) continue;
      checked.push({
        email: em.toLowerCase(),
        verified: mx === true,
        sameDomain: Boolean(siteHost && em.toLowerCase().endsWith(siteHost)),
        hospPriority: HOSPITALITY_EMAIL_PREFIX_RE.test(em)
      });
    }
    checked.sort((a, b) => Number(b.sameDomain) - Number(a.sameDomain) || Number(b.verified) - Number(a.verified) || Number(b.hospPriority) - Number(a.hospPriority));
    const orderedEmails = checked.map((x) => x.email);
    const mergedEmails = Array.from(new Set([...(lead.emails || []).filter(isValidBusinessEmail), ...orderedEmails]));
    if (orderedEmails.length > 0 && (!lead.email || !isValidBusinessEmail(lead.email) || mergedEmails.length > (lead.emails?.length || 0))) {
      if (!lead.email || !isValidBusinessEmail(lead.email) || (checked[0].sameDomain && !lead.email.endsWith(siteHost))) {
        lead.email = checked[0].email;
        if (checked[0].verified) lead.emailVerified = true;
      }
      lead.emails = mergedEmails;
      changed = true;
    }
  }
  if (parsed.mobilePhone && !lead.mobilePhone) {
    const d10 = parsed.mobilePhone.replace(/\D/g, '').slice(-10);
    if (!BLACKLISTED_PHONES.has(d10)) {
      lead.mobilePhone = parsed.mobilePhone;
      if (!lead.phone) lead.phone = countryCode === 'IN' ? `+91 ${d10.slice(0, 5)} ${d10.slice(5)}` : parsed.mobilePhone;
      lead.isMobile = true;
      lead.verified = true;
      lead.whatsappAvailable = true;
      lead.whatsappLink = parsed.whatsappLink || `https://wa.me/${parsed.mobilePhone.replace(/\D/g, '')}`;
      changed = true;
    }
  }
  if (parsed.landlinePhone && !lead.landlinePhone) {
    lead.landlinePhone = parsed.landlinePhone;
    if (!lead.phone) lead.phone = parsed.landlinePhone;
    lead.isLandline = true;
    changed = true;
  }
  if (parsed.whatsappLink && !lead.whatsappLink) {
    lead.whatsappLink = parsed.whatsappLink;
    lead.whatsappAvailable = true;
    changed = true;
  }
  if (!lead.mobilePhone && (parsed.whatsappLink || lead.whatsappLink)) {
    const waInfo = extractPhonesFromText(parsed.whatsappLink || lead.whatsappLink, countryCode);
    const waMob = waInfo.mobilePhone || waInfo.primaryPhone || '';
    const d10 = waMob.replace(/\D/g, '').slice(-10);
    if (d10.length === 10 && !BLACKLISTED_PHONES.has(d10)) {
      lead.mobilePhone = countryCode === 'IN' ? `+91 ${d10.slice(0, 5)} ${d10.slice(5)}` : waMob;
      if (!lead.phone) lead.phone = lead.mobilePhone;
      lead.isMobile = true;
      lead.verified = true;
      changed = true;
    }
  }
  if (parsed.decisionMaker && !lead.decisionMaker) {
    lead.decisionMaker = parsed.decisionMaker;
    changed = true;
  }
  for (const metaField of ['description', 'openingHours', 'registrationId', 'postalCode']) {
    if (parsed[metaField] && !lead[metaField]) {
      lead[metaField] = parsed[metaField];
      changed = true;
    }
  }
  if (parsed.photo && !lead.photo) {
    lead.photo = parsed.photo;
    changed = true;
  }
  if (parsed.logo && !lead.logo) {
    lead.logo = parsed.logo;
    changed = true;
  }
  for (const field of ['instagram', 'facebook', 'linkedin', 'twitter', 'youtube', 'tiktok', 'threads']) {
    if (parsed[field] && !lead[field]) {
      lead[field] = parsed[field];
      changed = true;
    }
  }
  return changed;
}

const { getCachedDomainContacts, setCachedDomainContacts, TTL_MS: DOMAIN_EMAIL_TTL_MS } = require('../../services/domainContactCache');
const { recordEngineResult } = require('../../services/engineHealthRegistry');

function setDomainEmailCache(domain, entry) {
  if (!domain) return;
  setCachedDomainContacts(domain, entry);
}

function adaptTlsContacts(tlsRes, countryCode) {
  if (!tlsRes) return null;
  const phoneJoined = Array.isArray(tlsRes.phones) ? tlsRes.phones.join(' , ') : '';
  const phoneInfo = extractPhonesFromText(phoneJoined, countryCode);
  let mobilePhone = phoneInfo.mobilePhone || null;
  if (!mobilePhone && tlsRes.whatsapp) {
    const waInfo = extractPhonesFromText(String(tlsRes.whatsapp), countryCode);
    mobilePhone = waInfo.mobilePhone || null;
  }
  return {
    emails: tlsRes.emails || [],
    mobilePhone,
    landlinePhone: phoneInfo.landlinePhone || null,
    whatsappLink: tlsRes.whatsapp || phoneInfo.whatsappLink || null,
    decisionMaker: tlsRes.decisionMaker || null,
    description: tlsRes.description || '',
    openingHours: tlsRes.openingHours || '',
    registrationId: tlsRes.registrationId || '',
    postalCode: tlsRes.postalCode || '',
    instagram: tlsRes.socials?.instagram || null,
    facebook: tlsRes.socials?.facebook || null,
    linkedin: tlsRes.socials?.linkedin || null,
    twitter: tlsRes.socials?.twitter || null,
    youtube: tlsRes.socials?.youtube || null,
    tiktok: tlsRes.socials?.tiktok || null,
    threads: tlsRes.socials?.threads || null
  };
}

function canonicalSiteKey(rawUrl = '') {
  try {
    const u = new URL(normalizeUrl(rawUrl));
    const host = u.hostname.replace(/^www\./i, '').toLowerCase();
    const p = u.pathname.replace(/\/+$/, '');
    return `${host}${p}`;
  } catch (_) {
    return String(rawUrl || '').trim().toLowerCase().replace(/^https?:\/\/(?:www\.)?/, '').replace(/\/+$/, '');
  }
}

async function extractBatchBusinessContacts(leads = [], countryCode = 'IN') {
  const tCrawl0 = Date.now();
  const targets = (Array.isArray(leads) ? leads : []).filter((l) => l?.website && !isSharedDirectoryHost(l.website));
  if (!targets.length) return [];
  const updatedSet = new Set();
  const sidecarUp = await isTlsSidecarHealthy().catch(() => false);
  const unresolved = [];

  if (sidecarUp) {
    for (let i = 0; i < targets.length; i += 8) {
      const chunk = targets.slice(i, i + 8);
      const urls = Array.from(new Set(chunk.map((l) => normalizeUrl(l.website).replace(/\/$/, ''))));
      const map = await crawlWebsiteContactsBatchTls(urls, 6, 8).catch(() => ({}));
      const byCanon = new Map();
      for (const [k, val] of Object.entries(map || {})) {
        if (val && typeof val === 'object') byCanon.set(canonicalSiteKey(k), val);
      }
      for (const lead of chunk) {
        const normUrl = normalizeUrl(lead.website).replace(/\/$/, '');
        const tlsRes = map[normUrl] || map[lead.website] || map[`${normUrl}/`] || byCanon.get(canonicalSiteKey(normUrl));
        const adapted = adaptTlsContacts(tlsRes, lead.country || countryCode);
        const hasSignal = Boolean(adapted && (adapted.emails?.length || adapted.mobilePhone || adapted.landlinePhone || adapted.instagram || adapted.facebook || adapted.linkedin || adapted.youtube || adapted.twitter || adapted.tiktok || adapted.threads || adapted.decisionMaker || adapted.openingHours || adapted.registrationId || adapted.description));
        if (hasSignal && await mergeParsedContacts(lead, adapted, lead.country || countryCode)) {
          const dom = getRegistrableDomain(normUrl);
          if (dom && (lead.email || lead.mobilePhone || lead.instagram || lead.facebook)) {
            setDomainEmailCache(dom, {
              emails: lead.emails?.slice(0, 6) || (lead.email ? [lead.email] : []),
              mobilePhone: lead.mobilePhone || '',
              landlinePhone: lead.landlinePhone || '',
              whatsappLink: lead.whatsappLink || '',
              instagram: lead.instagram || '',
              facebook: lead.facebook || '',
              linkedin: lead.linkedin || '',
              youtube: lead.youtube || '',
              twitter: lead.twitter || '',
              tiktok: lead.tiktok || '',
              threads: lead.threads || '',
              expiresAt: Date.now() + DOMAIN_EMAIL_TTL_MS
            });
          }
          updatedSet.add(lead);
        }
        if (!lead.mobilePhone || !lead.email || (!lead.instagram && !lead.facebook)) {
          unresolved.push(lead);
        }
      }
    }
  } else {
    unresolved.push(...targets);
  }

  // Bounded pure-HTTP fallback for sites where the TLS batch returned empty (e.g. HTTP->HTTPS redirects)
  const fallbackTargets = unresolved.slice(0, 12);
  if (fallbackTargets.length > 0) {
    let idx = 0;
    const runFallback = async () => {
      while (idx < fallbackTargets.length) {
        const lead = fallbackTargets[idx++];
        try {
          const baseUrl = normalizeUrl(lead.website).replace(/\/$/, '');
          const homeHtml = await fetchText(baseUrl, 4000);
          if (!homeHtml) continue;
          const subPages = discoverContactSubpages(homeHtml, baseUrl).slice(0, 4);
          const subHtmls = await Promise.all(subPages.map((u) => fetchText(u, 3000).catch(() => '')));
          const parsed = parseContactDataFromHtml([homeHtml, ...subHtmls].filter(Boolean).join('\n'), lead.country || countryCode);
          if (parsed && await mergeParsedContacts(lead, parsed, lead.country || countryCode)) {
            const dom = getRegistrableDomain(baseUrl);
            if (dom && (lead.email || lead.mobilePhone)) {
              setDomainEmailCache(dom, {
                emails: lead.emails?.slice(0, 6) || (lead.email ? [lead.email] : []),
                mobilePhone: lead.mobilePhone || '',
                landlinePhone: lead.landlinePhone || '',
                whatsappLink: lead.whatsappLink || '',
                instagram: lead.instagram || '',
                facebook: lead.facebook || '',
                linkedin: lead.linkedin || '',
                youtube: lead.youtube || '',
                twitter: lead.twitter || '',
                tiktok: lead.tiktok || '',
                threads: lead.threads || '',
                expiresAt: Date.now() + DOMAIN_EMAIL_TTL_MS
              });
            }
            updatedSet.add(lead);
          }
        } catch (_) {}
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, fallbackTargets.length) }, () => runFallback()));
  }

  const updatedArr = Array.from(updatedSet);
  const phonesExtracted = updatedArr.filter((l) => Boolean(l?.mobilePhone)).length;
  recordEngineResult({
    engine: 'website_mobile_crawler',
    country: countryCode,
    latencyMs: Date.now() - tCrawl0,
    leads: updatedArr.length,
    phones: phonesExtracted,
    websites: targets.length,
    tripCircuitOnEmpty: false
  });
  return updatedArr;
}

async function extractDeepBusinessContacts(lead, countryCode = 'IN', opts = {}) {
  if (!lead || !lead.website) return false;
  const baseUrl = normalizeUrl(lead.website).replace(/\/$/, '');
  if (isSharedDirectoryHost(baseUrl)) return false;
  const domain = getRegistrableDomain(baseUrl);
  const cached = domain && getCachedDomainContacts(domain);
  let changed = false;

  // Shared-domain reuse: a hospital site with 40 doctors is crawled once (persisted 7d in SQLite).
  if (cached && cached.expiresAt > Date.now()) {
    if (await mergeParsedContacts(lead, cached, countryCode)) changed = true;
    if (opts.emailOnly || ((lead.mobilePhone || cached.mobilePhone) && cached.emails?.length && (cached.instagram || cached.facebook || !opts.needSocials))) return changed;
  }

  // Fast TLS-first 2-3 request crawl (curl_cffi + JSON-LD + cfemail + mailto) before plain HTTP fallback
  if (await isTlsSidecarHealthy().catch(() => false)) {
    try {
      const adapted = adaptTlsContacts(await crawlWebsiteContactsTls(baseUrl, 4.5), countryCode);
      if (adapted && await mergeParsedContacts(lead, adapted, countryCode)) {
        changed = true;
        if (domain && (adapted.emails?.length || adapted.mobilePhone || adapted.instagram || adapted.facebook)) {
          setDomainEmailCache(domain, {
            emails: (adapted.emails || []).slice(0, 6),
            mobilePhone: adapted.mobilePhone || lead.mobilePhone || '',
            landlinePhone: adapted.landlinePhone || lead.landlinePhone || '',
            whatsappLink: adapted.whatsappLink || lead.whatsappLink || '',
            instagram: adapted.instagram || lead.instagram || '',
            facebook: adapted.facebook || lead.facebook || '',
            linkedin: adapted.linkedin || lead.linkedin || '',
            youtube: adapted.youtube || lead.youtube || '',
            twitter: adapted.twitter || lead.twitter || '',
            tiktok: adapted.tiktok || lead.tiktok || '',
            threads: adapted.threads || lead.threads || '',
            expiresAt: Date.now() + DOMAIN_EMAIL_TTL_MS
          });
        }
        if (lead.mobilePhone && lead.email && (!opts.needSocials || (lead.instagram && lead.facebook))) return changed;
      }
    } catch (_) { }
  }

  // Fetch & parse the business website directly (ScraperPanda JS-render
  // fallback kicks in below when plain HTTP is blocked).
  try {
    let homeHtml = await fetchText(baseUrl, 4000);
    if (!homeHtml.trim()) {
      // Plain HTTP was blocked / anti-bot: try our own JS renderer (optional
      // sidecar; renderPageScraperpanda returns '' instantly when unconfigured).
      homeHtml = await renderPageScraperpanda(baseUrl, { timeout: 8000 });
    }
    const subPages = discoverContactSubpages(homeHtml, baseUrl);
    const subHtmls = await Promise.all(subPages.map((u) => fetchText(u, 3000).catch(() => '')));
    const visited = new Set([baseUrl, ...subPages].map((u) => { try { return new URL(u).toString().replace(/\/$/, ''); } catch (_) { return u; } }));
    const nestedContactPages = subHtmls.flatMap((html, index) => {
      if (!html) return [];
      return discoverContactSubpages(html, subPages[index]).filter((url) => {
        try {
          const normalized = new URL(url).toString().replace(/\/$/, '');
          if (visited.has(normalized)) return false;
          visited.add(normalized);
          return true;
        } catch (_) { return false; }
      });
    }).slice(0, 4);
    const nestedHtmls = await Promise.all(nestedContactPages.map((u) => fetchText(u, 2500).catch(() => '')));
    const combinedHtml = [homeHtml, ...subHtmls, ...nestedHtmls].filter(Boolean).join('\n');
    if (combinedHtml.trim()) {
      const parsed = parseContactDataFromHtml(combinedHtml, countryCode);
      if (parsed?.emails?.length && domain) {
        setDomainEmailCache(domain, { emails: parsed.emails.slice(0, 6), expiresAt: Date.now() + DOMAIN_EMAIL_TTL_MS });
      }
      if (await mergeParsedContacts(lead, parsed, countryCode)) changed = true;
      if (opts.emailOnly && lead.email) return changed;
    }
  } catch (_) { }

  if (!lead.email || !lead.mobilePhone || !lead.instagram || !lead.facebook || !lead.linkedin || !lead.youtube) {
    try {
      const adapted = adaptTlsContacts(await crawlWebsiteContactsTls(baseUrl, 3), countryCode);
      if (adapted && await mergeParsedContacts(lead, adapted, countryCode)) changed = true;
    } catch (_) { }
  }

  if (domain && !getCachedDomainContacts(domain)) {
    setDomainEmailCache(domain, {
      emails: lead.email && isValidBusinessEmail(lead.email) ? [lead.email] : [],
      mobilePhone: lead.mobilePhone || '',
      landlinePhone: lead.landlinePhone || '',
      whatsappLink: lead.whatsappLink || '',
      instagram: lead.instagram || '',
      facebook: lead.facebook || '',
      linkedin: lead.linkedin || '',
      youtube: lead.youtube || '',
      expiresAt: Date.now() + DOMAIN_EMAIL_TTL_MS
    });
  }
  return changed;
}

module.exports = {
  extractDeepBusinessContacts,
  extractBatchBusinessContacts,
  parseContactDataFromHtml,
  discoverContactSubpages,
  normalizeUrl
};
