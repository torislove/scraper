'use strict';

/**
 * server/src/geo/countryPolicyRegistry.js
 * Schema-validated Country Policy & Curated Tier-1 City Hub Registry (IN, US, GB, AU, AE, DEFAULT).
 * Enforces unified 5-level hierarchy labels, postal normalization, rural exclusions, and synthetic label guard.
 */

const fs = require('fs');
const path = require('path');

const POLICIES_DIR = path.resolve(__dirname, '../../config/country_policies');
const HUBS_DIR = path.resolve(__dirname, '../../data/city_hubs');

const _policyCache = new Map();
const _hubCache = new Map();

function normalizeCountryIso(countryCode = '') {
  const cc = String(countryCode || '').trim().toUpperCase();
  if (cc === 'UK') return 'GB';
  return cc || 'DEFAULT';
}

function loadPolicyFile(fileCode) {
  const fp = path.join(POLICIES_DIR, `${fileCode}.json`);
  if (!fs.existsSync(fp)) return null;
  const parsed = JSON.parse(fs.readFileSync(fp, 'utf8'));
  if (!parsed || !parsed.hierarchy_labels || !parsed.urban_boundary_rules || !parsed.postal_rules) {
    throw new Error(`Invalid CountryPolicy schema in ${fp}`);
  }
  return parsed;
}

function getCountryPolicy(countryCode = 'DEFAULT') {
  const iso = normalizeCountryIso(countryCode);
  if (_policyCache.has(iso)) return _policyCache.get(iso);
  const loaded = loadPolicyFile(iso) || loadPolicyFile('DEFAULT');
  const compiled = compilePolicy(loaded, iso);
  _policyCache.set(iso, compiled);
  return compiled;
}

function compilePolicy(raw, requestedIso) {
  const noise = raw.noise_cleanup_rules || {};
  const postal = raw.postal_rules || {};
  const suffixRe = noise.suffix_strip_regex ? new RegExp(noise.suffix_strip_regex, 'gi') : null;
  const postalRe = postal.regex ? new RegExp(postal.regex, 'i') : null;
  const banlist = Array.isArray(noise.synthetic_label_banlist)
    ? noise.synthetic_label_banlist.map((p) => new RegExp(p, 'i'))
    : [];
  const allowedSectorCities = new Set(
    (noise.allowed_real_sector_cities || []).map((s) => String(s).trim().toLowerCase())
  );
  const spellingAliases = noise.spelling_aliases || {};
  const ruralByCity = noise.rural_exclusions_by_city || {};
  const megaBuckets = noise.mega_bucket_splits || {};

  return {
    ...raw,
    requestedIso,
    _compiled: {
      suffixRe,
      postalRe,
      banlist,
      allowedSectorCities,
      spellingAliases,
      ruralByCity,
      megaBuckets,
      invalidPostalSet: new Set((postal.invalid_placeholders || []).map((x) => String(x).toLowerCase()))
    }
  };
}

function loadCuratedCityHub(cityName = '', countryCode = 'IN') {
  const iso = normalizeCountryIso(countryCode);
  const cleanCity = String(cityName || '').split(',')[0].trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
  if (!cleanCity) return null;
  const cacheKey = `${iso}:${cleanCity}`;
  if (_hubCache.has(cacheKey)) return _hubCache.get(cacheKey);

  const isoDir = path.join(HUBS_DIR, iso);
  let matched = null;
  if (fs.existsSync(isoDir)) {
    for (const file of fs.readdirSync(isoDir)) {
      if (!file.endsWith('.json')) continue;
      try {
        const data = JSON.parse(fs.readFileSync(path.join(isoDir, file), 'utf8'));
        const names = [data.city, ...(Array.isArray(data.aliases) ? data.aliases : [])]
          .filter(Boolean)
          .map((n) => String(n).toLowerCase().replace(/[^a-z0-9]+/g, ''));
        if (names.includes(cleanCity)) {
          matched = data;
          break;
        }
      } catch (_) {}
    }
  }
  _hubCache.set(cacheKey, matched);
  return matched;
}

function isSyntheticBanlistedLabel(label = '', countryCode = 'IN', cityName = '') {
  const raw = String(label || '').trim();
  if (!raw) return true;
  const low = raw.toLowerCase();
  const cityLow = String(cityName || '').split(',')[0].trim().toLowerCase();
  const policy = getCountryPolicy(countryCode);
  const c = policy._compiled;

  if (/\bsector\s*\d+\b/i.test(raw) && !/\b(?:north|south|east|west|central|grid)\b/i.test(raw)) {
    if (c.allowedSectorCities.has(cityLow) || c.allowedSectorCities.has(low)) return false;
    // Allow explicit numbered urban sectors like "Sector 18" when not directional/grid
    return /\bgrid\b/i.test(raw);
  }
  return c.banlist.some((re) => re.test(raw));
}

function cleanZoneLocalityName(rawName = '', countryCode = 'IN', cityName = '') {
  const policy = getCountryPolicy(countryCode);
  const c = policy._compiled;
  let clean = String(rawName || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .trim();
  const lowPre = clean.toLowerCase();
  if (c.spellingAliases[lowPre]) {
    clean = c.spellingAliases[lowPre];
  }
  if (c.suffixRe) {
    clean = clean.replace(c.suffixRe, ' ').replace(/\s{2,}/g, ' ').replace(/^[,.\-\s]+|[,.\-\s]+$/g, '').trim();
  }
  const lowPost = clean.toLowerCase();
  if (c.spellingAliases[lowPost]) {
    clean = c.spellingAliases[lowPost];
  }
  if (cityName && isSyntheticBanlistedLabel(clean, countryCode, cityName)) {
    return '';
  }
  return clean;
}

function isExcludedRuralPlace(name = '', countryCode = 'IN', cityName = '', includeOutskirts = false) {
  if (includeOutskirts) return false;
  const policy = getCountryPolicy(countryCode);
  const cityKey = String(cityName || '').split(',')[0].trim().toLowerCase();
  const list = policy._compiled.ruralByCity[cityKey];
  if (!Array.isArray(list) || list.length === 0) return false;
  const low = String(name || '').toLowerCase().trim();
  return list.some((r) => low === r || low.startsWith(`${r} `) || low.endsWith(` ${r}`));
}

function normalizePostalForCountry(rawPostal = '', countryCode = 'DEFAULT') {
  const policy = getCountryPolicy(countryCode);
  const pr = policy.postal_rules || {};
  const raw = String(rawPostal || '').trim();
  if (!raw || pr.postal_system === 'none') {
    const invalid = policy._compiled.invalidPostalSet;
    if (!raw || invalid.has(raw.toLowerCase())) return '';
    return raw;
  }
  if (policy._compiled.invalidPostalSet.has(raw.toLowerCase())) return '';
  if (['postcode_uk', 'postal_ca', 'eircode_ie'].includes(pr.postal_system) && policy._compiled.postalRe) {
    const m = raw.toUpperCase().match(policy._compiled.postalRe);
    if (m && m[1] && m[2]) return `${m[1]} ${m[2]}`;
  }
  if (policy._compiled.postalRe) {
    const m = raw.match(policy._compiled.postalRe);
    if (m) return pr.normalize_upper ? m[0].toUpperCase() : m[0];
  }
  return pr.normalize_upper ? raw.toUpperCase() : raw;
}

function getClientHierarchyLabels(countryCode = 'IN') {
  return getCountryPolicy(countryCode).hierarchy_labels;
}

module.exports = {
  normalizeCountryIso,
  getCountryPolicy,
  loadCuratedCityHub,
  cleanZoneLocalityName,
  isSyntheticBanlistedLabel,
  isExcludedRuralPlace,
  normalizePostalForCountry,
  getClientHierarchyLabels
};
