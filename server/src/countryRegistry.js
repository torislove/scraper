'use strict';

/**
 * server/src/countryRegistry.js
 * Admin-Controlled Sovereign Country Governance across all 11 Active Markets:
 * IN, US, GB, AU, AE, CA, DE, FR, IE, NZ, SG.
 * Unknown/unapproved countries are REJECTED; admins may toggle individual countries in AdminCountries.
 */

const fs = require('fs');
const path = require('path');

const PRIMARY_CODES = ['IN', 'US', 'GB', 'AU', 'AE', 'CA', 'DE', 'FR', 'IE', 'NZ', 'SG'];

const COUNTRY_CATALOG = [
  { code: 'IN', name: 'India', flag: '🇮🇳', dialPrefix: '91', currency: 'INR', defaultCity: 'Hyderabad', isPrimary: true, engines: ['Google Maps bulk RPC', 'GMap Direct RPC', 'JustDial Mobile JSON', 'Practo Doctors', 'QLever OSM POI', 'Deep SERP + Social'] },
  { code: 'US', name: 'United States', flag: '🇺🇸', dialPrefix: '1', currency: 'USD', defaultCity: 'Dallas', isPrimary: true, engines: ['Google Maps bulk RPC', 'GMap Direct RPC', 'YellowPages TLS', 'NPPES Registry', 'QLever OSM POI', 'Deep SERP + Social'] },
  { code: 'GB', name: 'United Kingdom', flag: '🇬🇧', dialPrefix: '44', currency: 'GBP', defaultCity: 'London', isPrimary: true, engines: ['Google Maps bulk RPC', 'GMap Direct RPC', 'Doctify / NHS Practitioners', 'QLever OSM POI', 'Deep SERP + Social'] },
  { code: 'AU', name: 'Australia', flag: '🇦🇺', dialPrefix: '61', currency: 'AUD', defaultCity: 'Sydney', isPrimary: true, engines: ['Google Maps bulk RPC', 'GMap Direct RPC', 'HealthEngine / HotDoc', 'QLever OSM POI', 'Deep SERP + Social'] },
  { code: 'AE', name: 'United Arab Emirates', flag: '🇦🇪', dialPrefix: '971', currency: 'AED', defaultCity: 'Dubai', isPrimary: true, engines: ['Google Maps bulk RPC', 'GMap Direct RPC', 'Okadoc Practitioners', 'QLever OSM POI', 'Deep SERP + Social'] },
  { code: 'CA', name: 'Canada', flag: '🇨🇦', dialPrefix: '1', currency: 'CAD', defaultCity: 'Toronto', isPrimary: true, engines: ['Google Maps bulk RPC', 'GMap Direct RPC', 'YellowPages CA', 'RateMDs CA', 'QLever OSM POI', 'Deep SERP + Social'] },
  { code: 'DE', name: 'Germany', flag: '🇩🇪', dialPrefix: '49', currency: 'EUR', defaultCity: 'Berlin', isPrimary: true, engines: ['Google Maps bulk RPC', 'GMap Direct RPC', 'Gelbe Seiten / Directories', 'Jameda DE', 'QLever OSM POI', 'Deep SERP + Social'] },
  { code: 'FR', name: 'France', flag: '🇫🇷', dialPrefix: '33', currency: 'EUR', defaultCity: 'Paris', isPrimary: true, engines: ['Google Maps bulk RPC', 'GMap Direct RPC', 'PagesJaunes / Directories', 'Doctolib FR', 'QLever OSM POI', 'Deep SERP + Social'] },
  { code: 'IE', name: 'Ireland', flag: '🇮🇪', dialPrefix: '353', currency: 'EUR', defaultCity: 'Dublin', isPrimary: true, engines: ['Google Maps bulk RPC', 'GMap Direct RPC', 'GoldenPages / Directories', 'WhatClinic IE', 'QLever OSM POI', 'Deep SERP + Social'] },
  { code: 'NZ', name: 'New Zealand', flag: '🇳🇿', dialPrefix: '64', currency: 'NZD', defaultCity: 'Auckland', isPrimary: true, engines: ['Google Maps bulk RPC', 'GMap Direct RPC', 'Yellow NZ / Directories', 'Healthpoint NZ', 'QLever OSM POI', 'Deep SERP + Social'] },
  { code: 'SG', name: 'Singapore', flag: '🇸🇬', dialPrefix: '65', currency: 'SGD', defaultCity: 'Singapore', isPrimary: true, engines: ['Google Maps bulk RPC', 'GMap Direct RPC', 'YellowPages SG / Directories', 'HealthHub SG', 'QLever OSM POI', 'Deep SERP + Social'] }
];

const CATALOG_MAP = new Map(COUNTRY_CATALOG.map((c) => [c.code, c]));

const SANDBOX_SLUG = String(process.env.SANDBOX_USER_ID || '').replace(/[^a-zA-Z0-9_-]/g, '');
const DATA_DIR = process.env.STORAGE_ROOT
  ? path.resolve(process.env.STORAGE_ROOT, SANDBOX_SLUG || 'default', 'data')
  : path.resolve(__dirname, '../data');
const SETTINGS_FILE = path.join(DATA_DIR, 'country_settings.json');

let enabledSet = new Set(PRIMARY_CODES);

function normalizeCode(raw) {
  const c = String(raw || '').trim().toUpperCase();
  return c === 'UK' ? 'GB' : c;
}

const COUNTRY_SCHEMA_VERSION = 2;
const LEGACY_5_SET = new Set(['IN', 'US', 'GB', 'AU', 'AE']);

function loadSettings() {
  try {
    if (!fs.existsSync(SETTINGS_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
    if (Array.isArray(raw?.enabledCountries) && raw.enabledCountries.length > 0) {
      const valid = raw.enabledCountries.map(normalizeCode).filter((c) => CATALOG_MAP.has(c));
      if (valid.length > 0) {
        // Automatically promote legacy 5-country settings files to full 11-country default on upgrade
        if (Number(raw?.schemaVersion || 1) < COUNTRY_SCHEMA_VERSION && valid.every((c) => LEGACY_5_SET.has(c))) {
          enabledSet = new Set(PRIMARY_CODES);
          persistSettings();
        } else {
          enabledSet = new Set(valid);
        }
      }
    }
  } catch (_) {}
}

function persistSettings() {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${SETTINGS_FILE}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({
      schemaVersion: COUNTRY_SCHEMA_VERSION,
      enabledCountries: Array.from(enabledSet),
      updatedAt: Date.now()
    }, null, 2), 'utf8');
    fs.renameSync(tmp, SETTINGS_FILE);
  } catch (_) {}
}

loadSettings();

function getEnabledCountryCodes() {
  return Array.from(enabledSet);
}

function isCountryEnabled(code) {
  return enabledSet.has(normalizeCode(code));
}

function assertCountryEnabled(code) {
  const cc = normalizeCode(code);
  if (!cc || !enabledSet.has(cc)) {
    const err = new Error(`Country "${cc || 'UNKNOWN'}" is not enabled. Only admin-approved countries (${getEnabledCountryCodes().join(', ')}) are active.`);
    err.statusCode = 400;
    err.countryDisabled = true;
    throw err;
  }
  return cc;
}

function setCountryEnabled(code, enabled) {
  const cc = normalizeCode(code);
  if (!CATALOG_MAP.has(cc)) {
    throw new Error(`Unsupported country code: ${cc}`);
  }
  if (enabled) {
    enabledSet.add(cc);
  } else {
    if (enabledSet.size <= 1 && enabledSet.has(cc)) {
      throw new Error('At least one sovereign country must remain active.');
    }
    enabledSet.delete(cc);
  }
  persistSettings();
  return getEnabledCountryCodes();
}

function getCountrySpec(code) {
  return CATALOG_MAP.get(normalizeCode(code)) || null;
}

function listAllManagedCountries() {
  return COUNTRY_CATALOG.map(({ engines, ...publicSpec }) => ({
    ...publicSpec,
    enabled: enabledSet.has(publicSpec.code)
  }));
}

module.exports = {
  PRIMARY_CODES,
  COUNTRY_CATALOG,
  normalizeCode,
  getEnabledCountryCodes,
  isCountryEnabled,
  assertCountryEnabled,
  setCountryEnabled,
  getCountrySpec,
  listAllManagedCountries
};
