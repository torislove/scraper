/**
 * deploy/extensions/scraper-turbo-mv3/offscreen.js
 * MV3 Offscreen Document (`DOM_PARSER`) — extracts emails (mailto, data-cfemail, JSON-LD, text),
 * phones (tel:, E.164), WhatsApp links, and all 6 socials without opening visible tabs.
 */

const EMAIL_RE = /\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,12}\b/gi;
const IGNORE_EMAIL_RE = /\b(?:example\.com|sentry\.io|wixpress\.com|schema\.org|w3\.org|gravatar\.com|noreply@|no-reply@|donotreply@|\.png$|\.jpg$|\.svg$|\.webp$)\b/i;

function decodeCfEmail(hex) {
  try {
    const key = parseInt(hex.slice(0, 2), 16);
    let out = '';
    for (let i = 2; i < hex.length; i += 2) {
      out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key);
    }
    return out;
  } catch (_) {
    return '';
  }
}

function classifySocial(href, out) {
  const s = String(href || '').trim();
  if (!/^https?:\/\//i.test(s)) return;
  const low = s.toLowerCase();
  if (!out.instagram && /instagram\.com\/(?!p\/|reel\/|explore\/|accounts\/)[a-z0-9._-]{2,}/i.test(low)) out.instagram = s.split('?')[0];
  else if (!out.facebook && /facebook\.com\/(?!sharer|share\.php|dialog|tr|home\.php)[a-z0-9._-]{2,}/i.test(low)) out.facebook = s.split('?')[0];
  else if (!out.linkedin && /(?:[a-z]{2,3}\.)?linkedin\.com\/(?:company|in|school)\/[a-z0-9._%-]{2,}/i.test(low)) out.linkedin = s.split('?')[0];
  else if (!out.youtube && /youtube\.com\/(?:@|channel\/|c\/|user\/)[a-z0-9._%-]{2,}/i.test(low)) out.youtube = s.split('?')[0];
  else if (!out.twitter && /(?:twitter\.com|x\.com)\/(?!intent\/|share|home|search)[a-z0-9_]{2,}/i.test(low)) out.twitter = s.split('?')[0];
  else if (!out.tiktok && /tiktok\.com\/@[a-z0-9._-]{2,}/i.test(low)) out.tiktok = s.split('?')[0];
  else if (!out.whatsappLink && /(?:wa\.me|api\.whatsapp\.com)\//i.test(low)) out.whatsappLink = s;
}

function parseHtmlDocument(html, baseUrl) {
  const out = {
    emails: [],
    mobilePhone: '',
    landlinePhone: '',
    whatsappLink: '',
    instagram: '',
    facebook: '',
    linkedin: '',
    youtube: '',
    twitter: '',
    tiktok: '',
    contactPaths: []
  };
  if (!html) return out;

  const doc = new DOMParser().parseFromString(html, 'text/html');
  const emailSet = new Set();

  // 1. Anchors: mailto, tel, wa.me, socials, contact/about links
  for (const a of doc.querySelectorAll('a[href]')) {
    const href = (a.getAttribute('href') || '').trim();
    if (!href) continue;
    if (/^mailto:/i.test(href)) {
      const addr = href.replace(/^mailto:/i, '').split('?')[0].trim().toLowerCase();
      if (addr && !IGNORE_EMAIL_RE.test(addr)) emailSet.add(addr);
      continue;
    }
    if (/^tel:/i.test(href)) {
      const ph = href.replace(/^tel:/i, '').trim();
      const digits = ph.replace(/\D/g, '');
      if (digits.length >= 10 && !out.mobilePhone) out.mobilePhone = ph;
      else if (digits.length >= 8 && !out.landlinePhone) out.landlinePhone = ph;
      continue;
    }
    classifySocial(href, out);
    if (out.contactPaths.length < 3 && /\/(?:contact|about|reach|connect|support)/i.test(href)) {
      try {
        const resolved = new URL(href, baseUrl).href;
        if (!out.contactPaths.includes(resolved)) out.contactPaths.push(resolved);
      } catch (_) {}
    }
  }

  // 2. Cloudflare obfuscated emails
  for (const el of doc.querySelectorAll('[data-cfemail]')) {
    const decoded = decodeCfEmail(el.getAttribute('data-cfemail') || '').toLowerCase();
    if (decoded && decoded.includes('@') && !IGNORE_EMAIL_RE.test(decoded)) emailSet.add(decoded);
  }

  // 3. JSON-LD blocks
  for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
    const raw = script.textContent || '';
    const matches = raw.match(EMAIL_RE) || [];
    for (const m of matches) {
      const low = m.toLowerCase();
      if (!IGNORE_EMAIL_RE.test(low)) emailSet.add(low);
    }
    const urls = raw.match(/https?:\/\/[^\s"'<>]+/g) || [];
    for (const u of urls) classifySocial(u, out);
  }

  // 4. Visible body text fallback
  const bodyText = (doc.body?.textContent || '').slice(0, 120000);
  for (const m of (bodyText.match(EMAIL_RE) || [])) {
    const low = m.toLowerCase();
    if (!IGNORE_EMAIL_RE.test(low)) emailSet.add(low);
  }

  out.emails = Array.from(emailSet).slice(0, 6);
  return out;
}

if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.target === 'offscreen' && msg?.action === 'PARSE_HTML') {
      try {
        const parsed = parseHtmlDocument(msg.html || '', msg.baseUrl || '');
        sendResponse({ ok: true, result: parsed });
      } catch (err) {
        sendResponse({ ok: false, error: String(err?.message || err) });
      }
      return true;
    }
    return false;
  });
}
