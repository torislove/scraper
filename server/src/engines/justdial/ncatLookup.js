'use strict';

/**
 * engines/justdial/ncatLookup.js
 * JustDial ncat taxonomy resolution (city+category -> ncatid) with
 * positive/negative caching, compound-phrase fallback, and prewarm.
 * Split out of index.js (all-area upgrade Step 1) — behavior identical.
 */

const { httpsGet, tlsSidecarFetchText } = require('./mobileFetch');

const DEVICE_ID = '59e8afb06077a1793194377810Fgs4xk4vux6lnhiElsq4Bu33nFnp4E4wrACo';
const SUGGEST_URL = 'https://www.justdial.com/webmain/ftxt.php';

const NCAT_CACHE = new Map();
const NCAT_NEG_CACHE = new Map();

async function lookupSingleNcatId(cleanCat, cleanCity) {
  const cacheKey = `${cleanCity.toLowerCase()}::${cleanCat.toLowerCase()}`;
  if (NCAT_CACHE.has(cacheKey)) return NCAT_CACHE.get(cacheKey);
  if ((NCAT_NEG_CACHE.get(cacheKey) || 0) > Date.now()) return null;

  const params = new URLSearchParams({
    source: '77',
    wap: '77',
    version: '2.9',
    user: '1',
    search: cleanCat,
    city: cleanCity,
    deviceId: DEVICE_ID,
    freetext: '1',
    case: 'auto_search',
    format: '1'
  });

  const targetUrl = `${SUGGEST_URL}?${params.toString()}`;
  let data = await httpsGet(targetUrl);
  if (!data || !Array.isArray(data.results)) {
    const sidecarTxt = await tlsSidecarFetchText(targetUrl, 2);
    if (sidecarTxt) {
      try { data = JSON.parse(sidecarTxt); } catch (_) { data = null; }
    }
  }
  if (!data || !Array.isArray(data.results)) {
    if (NCAT_NEG_CACHE.size > 1500) NCAT_NEG_CACHE.clear();
    NCAT_NEG_CACHE.set(cacheKey, Date.now() + 10 * 60 * 1000);
    return null;
  }

  const valid = data.results.find(r => r && r.id && (r.type === 1 || r.ncatid));
  const resolved = valid ? Number(valid.id || valid.ncatid) : null;
  if (resolved) {
    if (NCAT_CACHE.size > 1500) NCAT_CACHE.clear();
    NCAT_CACHE.set(cacheKey, resolved);
  } else {
    if (NCAT_NEG_CACHE.size > 1500) NCAT_NEG_CACHE.clear();
    NCAT_NEG_CACHE.set(cacheKey, Date.now() + 10 * 60 * 1000);
  }
  return resolved;
}

async function lookupNcatId(category, city) {
  const cleanCat = String(category || '').replace(/\s+in\s+.*$/i, '').trim();
  const cleanCity = String(city || '').trim();
  if (!cleanCat || !cleanCity) return null;

  const direct = await lookupSingleNcatId(cleanCat, cleanCity);
  if (direct) return direct;

  // Compound phrase fallback ("Dentists & Dental Hospitals" -> "Dentists" / "Dental Hospitals", "Water Tank & Sump Cleaning" -> "Water Tank Cleaning")
  const parts = cleanCat.split(/\s*(?:&|\/|\band\b|,)\s*/i).map((p) => p.trim()).filter(Boolean);
  for (const part of parts) {
    if (part.toLowerCase() === cleanCat.toLowerCase()) continue;
    const hit = await lookupSingleNcatId(part, cleanCity);
    if (hit) return hit;
  }
  const headWords = cleanCat.split(/\s+/).filter((w) => w.length >= 4);
  if (headWords.length >= 2) {
    const shortHit = await lookupSingleNcatId(headWords.slice(0, 2).join(' '), cleanCity);
    if (shortHit) return shortHit;
  }
  return null;
}

async function prewarmNcatIds(categories = [], city = '') {
  const expanded = [];
  for (const c of categories) {
    const clean = String(c || '').trim();
    if (!clean) continue;
    expanded.push(clean);
    for (const part of clean.split(/\s*(?:&|\/|\band\b|,)\s*/i)) {
      if (part.trim()) expanded.push(part.trim());
    }
  }
  const unique = Array.from(new Set(expanded));
  await Promise.all(unique.map((cat) => lookupNcatId(cat, city).catch(() => null)));
}

module.exports = {
  NCAT_CACHE,
  lookupSingleNcatId,
  lookupNcatId,
  prewarmNcatIds
};