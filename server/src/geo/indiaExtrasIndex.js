'use strict';

/**
 * server/src/geo/indiaExtrasIndex.js
 * Zero-blocking offline India indexes:
 *   1. pincode_in.json.gz — 19,238 6-digit Indian Postal PIN codes (~367 KB gzipped)
 *   2. in_alpha/<a-z>.json.gz — 555,744 Indian settlements sharded by NFD first letter
 *      loaded asynchronously via zlib.gunzip with per-letter caching (zero main-thread freeze).
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { promisify } = require('util');
const { foldGeoKey, resolveCityAliases } = require('./geoCanonical');

const gunzipAsync = promisify(zlib.gunzip);

const PIN_GZ = path.join(__dirname, 'pincode_in.json.gz');
const ALPHA_DIR = path.join(__dirname, 'in_alpha');

let _pinIndex = null;
let _alphaMeta = null;
let _alphaMetaPending = null;
const _shardCache = new Map();
const _shardPending = new Map();
const DISTRICT_CACHE_DIR = process.env.STORAGE_ROOT
  ? path.resolve(process.env.STORAGE_ROOT, 'cache/india_districts')
  : path.resolve(__dirname, '../../../cache/india_districts');
const _districtCache = new Map();

function loadPinIndex() {
  if (_pinIndex) return _pinIndex;
  const exactMap = new Map();
  const list = [];
  try {
    if (fs.existsSync(PIN_GZ)) {
      const parsed = JSON.parse(zlib.gunzipSync(fs.readFileSync(PIN_GZ)).toString('utf8'));
      const states = Array.isArray(parsed.states) ? parsed.states : [];
      const districts = Array.isArray(parsed.districts) ? parsed.districts : [];
      const rows = Array.isArray(parsed.rows) ? parsed.rows : [];
      for (const r of rows) {
        const pin = String(r[0] || '');
        if (!pin) continue;
        const area = String(r[1] || '');
        const district = r[2] >= 0 ? (districts[r[2]] || '') : '';
        const state = r[3] >= 0 ? (states[r[3]] || '') : '';
        const lat = Number(r[4]);
        const lng = Number(r[5]);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        const obj = { pin, area, district, state, country: 'IN', lat, lng };
        exactMap.set(pin, obj);
        list.push(obj);
      }
    }
  } catch (_) {}
  _pinIndex = { exactMap, list };
  return _pinIndex;
}

function lookupIndiaPin(rawPin) {
  const digits = String(rawPin || '').replace(/\D/g, '');
  if (digits.length !== 6) return null;
  const { exactMap } = loadPinIndex();
  return exactMap.get(digits) || null;
}

function lookupIndiaPinPrefix(rawPrefix, limit = 8) {
  const digits = String(rawPrefix || '').replace(/\D/g, '');
  if (digits.length < 3 || digits.length > 6) return [];
  const { list } = loadPinIndex();
  const out = [];
  for (const row of list) {
    if (row.pin.startsWith(digits)) {
      out.push(row);
      if (out.length >= limit) break;
    }
  }
  return out;
}

async function loadAlphaMeta() {
  if (_alphaMeta) return _alphaMeta;
  if (_alphaMetaPending) return _alphaMetaPending;
  _alphaMetaPending = (async () => {
    try {
      const fp = path.join(ALPHA_DIR, '_meta.json.gz');
      if (!fs.existsSync(fp)) return { states: [], districts: [] };
      const buf = await fs.promises.readFile(fp);
      const raw = await gunzipAsync(buf);
      const parsed = JSON.parse(raw.toString('utf8'));
      _alphaMeta = {
        states: Array.isArray(parsed.states) ? parsed.states : [],
        districts: Array.isArray(parsed.districts) ? parsed.districts : []
      };
      return _alphaMeta;
    } catch (_) {
      return { states: [], districts: [] };
    } finally {
      _alphaMetaPending = null;
    }
  })();
  return _alphaMetaPending;
}

async function loadAlphaShard(letterKey) {
  const ch = letterKey >= 'a' && letterKey <= 'z' ? letterKey : '_';
  if (_shardCache.has(ch)) return _shardCache.get(ch);
  if (_shardPending.has(ch)) return _shardPending.get(ch);

  const job = (async () => {
    try {
      const fp = path.join(ALPHA_DIR, `${ch}.json.gz`);
      if (!fs.existsSync(fp)) return { byKey: new Map(), rows: [] };
      const [meta, gzBuf] = await Promise.all([loadAlphaMeta(), fs.promises.readFile(fp)]);
      const jsonBuf = await gunzipAsync(gzBuf);
      const rawRows = JSON.parse(jsonBuf.toString('utf8'));
      const byKey = new Map();
      const rows = [];
      for (const r of rawRows) {
        const key = r[0];
        const fcType = Number(r[7] || 0);
        const fcode = fcType === 1 ? 'ADM3' : fcType === 2 ? 'PPLA' : fcType === 3 ? 'PPLX' : 'PPL';
        const obj = {
          key,
          name: r[1],
          state: r[2] >= 0 ? (meta.states[r[2]] || '') : '',
          district: r[3] >= 0 ? (meta.districts[r[3]] || '') : '',
          country: 'IN',
          lat: Number(r[4]),
          lng: Number(r[5]),
          pop: Number(r[6] || 0),
          fcode
        };
        rows.push(obj);
        let list = byKey.get(key);
        if (!list) {
          list = [];
          byKey.set(key, list);
        }
        list.push(obj);
      }
      const shard = { byKey, rows };
      // Retain 3 shards in compact 512 MB cloud containers; cache all 27 shards on high-RAM hosts.
      const envMb = Number(process.env.MEMORY_LIMIT_MB || 0);
      let shardLimit = 3;
      if (envMb > 768) shardLimit = 27;
      else if (!envMb) {
        try {
          if (require('os').totalmem() > 1536 * 1024 * 1024) shardLimit = 27;
        } catch (_) {}
      }
      if (_shardCache.size >= shardLimit) {
        const oldestKey = _shardCache.keys().next().value;
        _shardCache.delete(oldestKey);
      }
      _shardCache.set(ch, shard);
      return shard;
    } catch (_) {
      return { byKey: new Map(), rows: [] };
    } finally {
      _shardPending.delete(ch);
    }
  })();

  _shardPending.set(ch, job);
  return job;
}

async function lookupIndiaAlphaExact(placeName, stateQualifier = '', limit = 10) {
  const key = foldGeoKey(placeName);
  if (!key || key.length < 2) return [];
  const shard = await loadAlphaShard(key[0]);
  const list = shard.byKey.get(key) || [];
  if (!list.length) return [];
  const qNorm = foldGeoKey(stateQualifier);
  const filtered = qNorm
    ? list.filter((r) => foldGeoKey(r.state).includes(qNorm) || foldGeoKey(r.district).includes(qNorm))
    : list;
  const pool = filtered.length > 0 ? filtered : list;
  return pool.slice(0, limit);
}

async function lookupIndiaAlphaMany(names, stateQualifier = '', limit = 10) {
  const groups = new Map();
  for (const name of names || []) {
    const key = foldGeoKey(name);
    if (!key || key.length < 2) continue;
    const first = key[0];
    if (!groups.has(first)) groups.set(first, []);
    groups.get(first).push([name, key]);
  }
  const out = new Map();
  const qNorm = foldGeoKey(stateQualifier);
  for (const [first, requests] of groups) {
    const shard = await loadAlphaShard(first);
    for (const [name, key] of requests) {
      const list = shard.byKey.get(key) || [];
      const filtered = qNorm ? list.filter((row) => foldGeoKey(row.state).includes(qNorm) || foldGeoKey(row.district).includes(qNorm)) : list;
      out.set(name, (filtered.length ? filtered : list).slice(0, limit));
    }
  }
  return out;
}

async function lookupIndiaAlphaPrefix(prefix, limit = 8) {
  const key = foldGeoKey(prefix);
  if (!key || key.length < 3) return [];
  const shard = await loadAlphaShard(key[0]);
  const matches = [];
  for (const r of shard.rows) {
    if (r.key.startsWith(key)) {
      matches.push(r);
      if (matches.length >= 60) break;
    }
  }
  matches.sort((a, b) => {
    const aExact = a.key === key ? 1 : 0;
    const bExact = b.key === key ? 1 : 0;
    if (aExact !== bExact) return bExact - aExact;
    const aAdm = a.fcode === 'ADM3' || a.fcode === 'PPLX' || a.fcode.startsWith('PPLA') ? 1 : 0;
    const bAdm = b.fcode === 'ADM3' || b.fcode === 'PPLX' || b.fcode.startsWith('PPLA') ? 1 : 0;
    if (aAdm !== bAdm) return bAdm - aAdm;
    return (b.pop || 0) - (a.pop || 0);
  });
  // Deduplicate by name + state so 8 village homonyms across districts show distinct variants
  const out = [];
  const seen = new Set();
  for (const m of matches) {
    const sk = `${m.key}:${foldGeoKey(m.district || m.state)}`;
    if (seen.has(sk)) continue;
    seen.add(sk);
    out.push(m);
    if (out.length >= limit) break;
  }
  return out;
}

function _normAdminName(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(district|dist\.?|zilla|mandal|taluk|tehsil|state)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function _inBounds(lat, lng, bounds) {
  if (!bounds || !Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  return lat >= bounds.minLat && lat <= bounds.maxLat && lng >= bounds.minLng && lng <= bounds.maxLng;
}

/**
 * Offline district-level settlement lookup across all-India GeoNames alpha shards
 * and PIN code centroids. Returns { mandals, towns, villages }.
 */
async function getDistrictSettlementsFromIndiaExtras(districtName, stateName = '', bounds = null) {
  const targetDist = _normAdminName(districtName);
  const targetState = _normAdminName(stateName);
  const boundsKey = bounds ? [bounds.minLat, bounds.maxLat, bounds.minLng, bounds.maxLng].map((n) => Number(n).toFixed(3)).join(':') : '';
  const cacheKey = crypto.createHash('sha1').update(`${targetDist}|${targetState}|${boundsKey}`).digest('hex');
  if (_districtCache.has(cacheKey)) return _districtCache.get(cacheKey);
  const cacheFile = path.join(DISTRICT_CACHE_DIR, `${cacheKey}.json`);
  try {
    const cached = JSON.parse(await fs.promises.readFile(cacheFile, 'utf8'));
    if (cached.version === 1 && cached.data && Array.isArray(cached.data.villages)) {
      _districtCache.set(cacheKey, cached.data);
      if (_districtCache.size > 8) _districtCache.delete(_districtCache.keys().next().value);
      return cached.data;
    }
  } catch (_) { /* Build the district on the first lookup. */ }
  const mandals = [];
  const towns = [];
  const villages = [];
  if (!targetDist && !bounds) return { mandals, towns, villages };

  const seenMandal = new Set();
  const seenTown = new Set();
  const seenVillage = new Set();

  const matchesRow = (rowDist, rowState, lat, lng) => {
    const nd = _normAdminName(rowDist);
    // Strict district isolation: if a settlement/PIN record explicitly names a district,
    // NEVER fall back to bounding-box matching (prevents neighboring district leakage).
    if (targetDist && nd) {
      return nd === targetDist || nd.includes(targetDist) || targetDist.includes(nd);
    }
    if (bounds && _inBounds(lat, lng, bounds)) {
      if (!targetState) return true;
      const ns = _normAdminName(rowState);
      return !ns || ns === targetState || ns.includes(targetState);
    }
    return false;
  };

  const shardChars = [...'abcdefghijklmnopqrstuvwxyz', '_'];
  for (const ch of shardChars) {
    const shard = await loadAlphaShard(ch);
    if (!shard || !Array.isArray(shard.rows)) continue;
    for (const row of shard.rows) {
      if (!Number.isFinite(row.lat) || !Number.isFinite(row.lng)) continue;
      if (!matchesRow(row.district, row.state, row.lat, row.lng)) continue;
      const nk = _normAdminName(row.name);
      if (!nk) continue;
      const entry = {
        name: row.name,
        lat: row.lat,
        lng: row.lng,
        fcode: row.fcode || 'PPL',
        pop: row.pop || 0
      };
      if (row.fcode === 'ADM3') {
        if (!seenMandal.has(nk)) {
          seenMandal.add(nk);
          mandals.push(entry);
        }
      } else if (row.fcode === 'PPLA' || row.fcode === 'PPLA2' || row.fcode === 'PPLA3' || (row.pop || 0) >= 20000) {
        if (!seenTown.has(nk)) {
          seenTown.add(nk);
          towns.push(entry);
        }
      } else if (!seenVillage.has(nk)) {
        seenVillage.add(nk);
        villages.push(entry);
      }
    }
  }

  const pinIdx = loadPinIndex();
  if (pinIdx && Array.isArray(pinIdx.list)) {
    for (const row of pinIdx.list) {
      if (!Number.isFinite(row.lat) || !Number.isFinite(row.lng)) continue;
      if (!matchesRow(row.district, row.state, row.lat, row.lng)) continue;
      const area = String(row.area || '').trim();
      const nk = _normAdminName(area);
      if (!nk || seenMandal.has(nk) || seenTown.has(nk) || seenVillage.has(nk)) continue;
      seenVillage.add(nk);
      villages.push({
        name: area,
        lat: row.lat,
        lng: row.lng,
        fcode: 'PIN',
        pin: row.pin || '',
        pop: 0
      });
    }
  }

  const result = { mandals, towns, villages };
  _districtCache.set(cacheKey, result);
  if (_districtCache.size > 8) _districtCache.delete(_districtCache.keys().next().value);
  try {
    await fs.promises.mkdir(DISTRICT_CACHE_DIR, { recursive: true });
    const tmp = `${cacheFile}.${process.pid}.tmp`;
    await fs.promises.writeFile(tmp, JSON.stringify({ version: 1, data: result }));
    await fs.promises.rename(tmp, cacheFile);
  } catch (_) { /* Disk cache is optional. */ }
  return result;
}

/**
 * Single-pass offline lookup of settlements & PINs across ALL districts of an
 * Indian state in <250ms while keeping the 3-shard RAM budget intact.
 */
async function getStateDistrictSettlementsMap(stateName, districtNames = []) {
  const targetState = _normAdminName(stateName);
  const byNorm = new Map();
  const normList = [];
  for (const d of (districtNames || [])) {
    const nd = _normAdminName(d);
    if (!nd || byNorm.has(nd)) continue;
    const rec = {
      mandals: [], towns: [], villages: [],
      seenMandal: new Set(), seenTown: new Set(), seenVillage: new Set()
    };
    byNorm.set(nd, rec);
    normList.push(nd);
  }
  if (normList.length === 0) return byNorm;

  const findBucket = (rowDist, rowState) => {
    const ns = _normAdminName(rowState);
    if (targetState && ns && ns !== targetState && !ns.includes(targetState) && !targetState.includes(ns)) {
      return null;
    }
    const nd = _normAdminName(rowDist);
    if (!nd) return null;
    if (byNorm.has(nd)) return byNorm.get(nd);
    for (const k of normList) {
      if (nd.includes(k) || k.includes(nd)) return byNorm.get(k);
    }
    return null;
  };

  for (const ch of [...'abcdefghijklmnopqrstuvwxyz', '_']) {
    const shard = await loadAlphaShard(ch);
    if (!shard || !Array.isArray(shard.rows)) continue;
    for (const row of shard.rows) {
      if (!Number.isFinite(row.lat) || !Number.isFinite(row.lng)) continue;
      const bucket = findBucket(row.district, row.state);
      if (!bucket) continue;
      const nk = _normAdminName(row.name);
      if (!nk) continue;
      const entry = { name: row.name, lat: row.lat, lng: row.lng, fcode: row.fcode || 'PPL', pop: row.pop || 0 };
      if (row.fcode === 'ADM3') {
        if (!bucket.seenMandal.has(nk)) { bucket.seenMandal.add(nk); bucket.mandals.push(entry); }
      } else if (row.fcode === 'PPLA' || row.fcode === 'PPLA2' || row.fcode === 'PPLA3' || (row.pop || 0) >= 20000) {
        if (!bucket.seenTown.has(nk)) { bucket.seenTown.add(nk); bucket.towns.push(entry); }
      } else if (!bucket.seenVillage.has(nk)) {
        bucket.seenVillage.add(nk);
        bucket.villages.push(entry);
      }
    }
  }

  const pinIdx = loadPinIndex();
  if (pinIdx && Array.isArray(pinIdx.list)) {
    for (const row of pinIdx.list) {
      if (!Number.isFinite(row.lat) || !Number.isFinite(row.lng)) continue;
      const bucket = findBucket(row.district, row.state);
      if (!bucket) continue;
      const area = String(row.area || '').trim();
      const nk = _normAdminName(area);
      if (!nk || bucket.seenMandal.has(nk) || bucket.seenTown.has(nk) || bucket.seenVillage.has(nk)) continue;
      bucket.seenVillage.add(nk);
      bucket.villages.push({ name: area, lat: row.lat, lng: row.lng, fcode: 'PIN', pin: row.pin || '', pop: 0 });
    }
  }

  const out = new Map();
  for (const [k, v] of byNorm.entries()) {
    out.set(k, { mandals: v.mandals, towns: v.towns, villages: v.villages });
  }
  return out;
}

const TOWN_FCODES = new Set(['PPLA', 'PPLA2', 'PPLA3', 'PPLA4', 'PPLC', 'PPLX']);
const MIN_CITY_PLACES = 20;

/**
 * Settlements inside a city bounding box.
 * A city bbox is often the whole district (Agra returned 1,716 km2 and 985
 * villages). Villages are not city zones: they produced 900+ fake zones, slow
 * sweeps and leads from neighbouring towns. Towns, PIN-code localities and OSM
 * quarters are real zones; villages only fill in when a town has too few of them.
 */
async function getIndiaSettlementsInBbox(bounds) {
  if (!bounds) return [];
  const towns = [];
  const villages = [];
  const seen = new Set();
  const push = (list, row, { name, lat, lng, placeTag, weight, fcode, pop }) => {
    const nk = _normAdminName(name);
    if (!nk || seen.has(nk)) return;
    seen.add(nk);
    list.push({ name, lat, lng, placeTag, source: row.source, weight, fcode, pop });
  };
  const shardChars = [...'abcdefghijklmnopqrstuvwxyz', '_'];
  for (const ch of shardChars) {
    const shard = await loadAlphaShard(ch);
    if (!shard || !Array.isArray(shard.rows)) continue;
    for (const row of shard.rows) {
      if (!_inBounds(row.lat, row.lng, bounds)) continue;
      const fcode = row.fcode || 'PPL';
      const pop = row.pop || 0;
      const isTown = TOWN_FCODES.has(fcode) || pop >= 20000;
      const placeTag = isTown ? (pop >= 25000 ? 'suburb' : 'ward') : 'neighbourhood';
      push(isTown ? towns : villages, { source: 'in_extras' }, {
        name: row.name, lat: row.lat, lng: row.lng, placeTag,
        weight: isTown ? 88 : 84, fcode, pop
      });
    }
  }
  const pinIdx = loadPinIndex();
  if (pinIdx && Array.isArray(pinIdx.list)) {
    for (const row of pinIdx.list) {
      if (!_inBounds(row.lat, row.lng, bounds)) continue;
      const areaRaw = String(row.area || '').trim();
      if (!areaRaw) continue;
      // Split comma/slash-delimited Indian PIN localities ("Bellary Patel Nagar, Bellary Satyanarayanapet")
      const distToken = String(row.district || '').trim();
      const distAliases = distToken ? resolveCityAliases(distToken) : [];
      const parts = areaRaw.split(/\s*[,/]\s*/).map((s) => s.trim()).filter(Boolean);
      const segments = parts.length > 0 ? parts : [areaRaw];
      for (const seg of segments) {
        let label = seg;
        const labelLow = label.toLowerCase();
        for (const al of [distToken.toLowerCase(), ...distAliases].filter((a) => a.length >= 4)) {
          if (labelLow.startsWith(`${al} `)) {
            const trimmed = label.slice(al.length).trim();
            if (trimmed.length >= 5) { label = trimmed; break; }
          }
        }
        // PIN areas are named localities, so they count as real places.
        push(towns, { source: 'in_pin' }, {
          name: label, lat: row.lat, lng: row.lng, placeTag: 'neighbourhood',
          weight: 86, fcode: 'PIN', pop: 0
        });
      }
    }
  }
  if (towns.length >= MIN_CITY_PLACES) return towns;
  villages.sort((a, b) => (b.pop || 0) - (a.pop || 0));
  const fill = Math.max(0, MIN_CITY_PLACES - towns.length) * 3;
  return [...towns, ...villages.slice(0, fill)];
}

module.exports = {
  lookupIndiaPin,
  lookupIndiaPinPrefix,
  lookupIndiaAlphaExact,
  lookupIndiaAlphaMany,
  lookupIndiaAlphaPrefix,
  getDistrictSettlementsFromIndiaExtras,
  getStateDistrictSettlementsMap,
  getIndiaSettlementsInBbox
};
