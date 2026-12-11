/**
 * shared/utils/geoDetect.js
 * Instant zero-key location detection for the search bar across all 5 markets.
 * Priority: URL param > manual user pick (locked) > recent detection cache >
 * edge-header IP detection (/api/geo/ip) > built-in default (IN).
 * Detection is best-effort: any failure silently keeps the current country.
 */

import { useEffect, useRef } from 'react';
import { API_URL } from './apiConfig';
import { COUNTRIES } from '../data/countries';

const LOCK_KEY = 'scraper.country.lock';
const PREF_KEY = 'scraper.country.pref';
const PREF_TTL_MS = 60 * 60 * 1000; // 1h — reuse last detection for instant boot

function safeLocalGet(key) {
  try { return window.localStorage.getItem(key); } catch (_) { return null; }
}
function safeLocalSet(key, value) {
  try { window.localStorage.setItem(key, value); } catch (_) { /* private mode */ }
}
function safeLocalRemove(key) {
  try { window.localStorage.removeItem(key); } catch (_) { /* private mode */ }
}

/** True when the user manually picked a market — detection must never override. */
export function hasCountryLock() {
  if (typeof window === 'undefined') return false;
  return Boolean(safeLocalGet(LOCK_KEY));
}

/** Call when the user explicitly picks a country (pins the choice forever). */
export function lockCountry(code) {
  if (typeof window === 'undefined' || !code) return;
  safeLocalSet(LOCK_KEY, String(code).toUpperCase());
}

/** Admin/test escape hatch: forget the manual pin so detection works again. */
export function clearCountryLock() {
  safeLocalRemove(LOCK_KEY);
}

function readCachedPref() {
  if (typeof window === 'undefined') return null;
  const raw = safeLocalGet(PREF_KEY);
  if (!raw) return null;
  try {
    const pref = JSON.parse(raw);
    if (!pref?.code || typeof pref.ts !== 'number') return null;
    if (Date.now() - pref.ts > PREF_TTL_MS) return null;
    return pref;
  } catch (_) {
    return null;
  }
}

/**
 * Detect the visitor's market via the server edge-header endpoint.
 * Resolves { code, city, source } or null when undetectable/offline.
 * Uses a 2.5s timeout and a 1h localStorage cache so repeat loads are instant.
 */
async function detectFromEdgeHeader(apiBase, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${apiBase}/geo/ip`, { signal: controller.signal });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data?.detected || !data.country) return null;
    const pref = { code: data.country, city: data.city || '', ts: Date.now() };
    safeLocalSet(PREF_KEY, JSON.stringify(pref));
    return { code: pref.code, city: pref.city, source: data.source || 'edge-header' };
  } catch (_) {
    return null; // offline / blocked / timeout — fall through to GPS
  } finally {
    clearTimeout(timer);
  }
}

const GPS_KEY = 'scraper.geo.gps';
const GPS_TTL_MS = 24 * 60 * 60 * 1000; // 24h — coordinates rarely change enough to matter
const MAX_CENTER_KM = 2500; // beyond this, centroid mapping is too speculative

function readGpsCache() {
  const raw = safeLocalGet(GPS_KEY);
  if (!raw) return null;
  try {
    const hit = JSON.parse(raw);
    if (typeof hit?.lat !== 'number' || typeof hit?.lng !== 'number') return null;
    if (Date.now() - hit.ts > GPS_TTL_MS) return null;
    return hit;
  } catch (_) {
    return null;
  }
}

function haversineKm(a, b) {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s = Math.sin(dLat / 2) ** 2
    + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

/** Map raw coordinates to the nearest supported market (local math, zero keys). */
function countryFromCoords(lat, lng) {
  let best = null;
  for (const c of COUNTRIES) {
    if (!c.centroid) continue;
    const d = haversineKm({ lat, lng }, c.centroid);
    if (!best || d < best.d) best = { code: c.code, city: c.defaultCity || '', d };
  }
  if (!best || best.d > MAX_CENTER_KM) return null;
  return { code: best.code, city: best.city };
}

/**
 * Optional GPS refinement — ONLY when the browser already has geolocation
 * permission granted (never prompts on the landing page). 2s timeout,
 * 24h coordinate cache. Resolves { code, city, source } or null.
 */
async function detectFromGps() {
  if (typeof navigator === 'undefined' || !navigator.geolocation) return null;
  if (navigator.permissions?.query) {
    try {
      const status = await navigator.permissions.query({ name: 'geolocation' });
      if (status.state !== 'granted') return null; // no prompt: skip silently
    } catch (_) {
      return null; // permissions API unsupported/blocked
    }
  }
  const cached = readGpsCache();
  const coords = cached || await new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => resolve(null),
      { timeout: 2000, maximumAge: 600000, enableHighAccuracy: false }
    );
  });
  if (!coords) return null;
  safeLocalSet(GPS_KEY, JSON.stringify({ ...coords, ts: Date.now() }));
  const hit = countryFromCoords(coords.lat, coords.lng);
  if (!hit) return null;
  const pref = { code: hit.code, city: hit.city, ts: Date.now() };
  safeLocalSet(PREF_KEY, JSON.stringify(pref));
  return { code: hit.code, city: hit.city, source: 'gps' };
}

/**
 * Full detection pass: 1h pref cache → edge-header IP → granted-permission GPS.
 * Resolves { code, city, source } or null when nothing is detectable.
 */
export async function detectCountry({ apiBase = API_URL, timeoutMs = 2500, force = false } = {}) {
  if (typeof window === 'undefined') return null;
  if (!force) {
    const cached = readCachedPref();
    if (cached) return { code: cached.code, city: cached.city || '', source: 'cache' };
  }
  const edge = await detectFromEdgeHeader(apiBase, timeoutMs);
  if (edge) return edge;
  return detectFromGps();
}

/**
 * React hook: run one silent detection pass on mount and apply the result.
 * Skips entirely when a country came from the URL, the user locked a market,
 * or detection is disabled. Never throws; safe for SSR/desktop shells.
 *
 * @param {object} opts
 * @param {(code:string)=>void} opts.setCountry  state setter for the market code
 * @param {(city:string)=>void} [opts.setCity]   optional city prefill setter
 * @param {boolean} [opts.fillCity]              prefill city only when city is empty
 * @param {boolean} [opts.countryFromUrl]        skip when URL already carries ?country=
 * @param {boolean} [opts.disabled]              skip detection entirely
 */
export function useAutoCountryDetect({
  setCountry,
  setCity,
  fillCity = false,
  countryFromUrl = false,
  disabled = false
} = {}) {
  const ranRef = useRef(false);
  useEffect(() => {
    if (ranRef.current) return;
    ranRef.current = true;
    if (disabled || countryFromUrl || hasCountryLock()) return;
    let alive = true;
    detectCountry()
      .then((hit) => {
        if (!alive || !hit?.code) return;
        if (typeof setCountry === 'function') setCountry(hit.code);
        if (fillCity && typeof setCity === 'function') setCity(hit.city || '');
      })
      .catch(() => { /* detection is best-effort */ });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
