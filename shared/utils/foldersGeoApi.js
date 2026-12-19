import axios from 'axios';
import { API_URL, getAuthToken } from './apiConfig';
import { getDeviceHeaders } from './deviceFingerprint';

export function getLocalClientHeaders() {
  const out = {};
  try {
    let token = getAuthToken();
    if (!token && typeof localStorage !== 'undefined') {
      const sessRaw = localStorage.getItem('scraper.session.v1');
      if (sessRaw) token = JSON.parse(sessRaw)?.token || '';
    }
    if (token) out.Authorization = `Bearer ${token}`;
    if (typeof localStorage !== 'undefined') {
      const uid = localStorage.getItem('lh_user_id') || localStorage.getItem('scraper_user_id') || '';
      if (uid) out['x-user-id'] = uid;
    }
    Object.assign(out, getDeviceHeaders());
  } catch (_) {}
  return out;
}

const api = axios.create({ baseURL: API_URL, timeout: 25000, withCredentials: true, headers: { 'Cache-Control': 'no-cache' } });
api.interceptors.request.use((config) => {
  try {
    const hdrs = getLocalClientHeaders();
    for (const [k, v] of Object.entries(hdrs)) {
      if (v && !config.headers[k]) config.headers[k] = v;
    }
  } catch (_) {}
  return config;
});

export async function resolveCityZones(city, country = 'IN', zoneMode = 'all', options = {}) {
  const { data } = await api.get('/geo/resolve', {
    signal: options.signal,
    params: { city, country, zoneMode }
  });
  return data;
}

export async function getCountriesOverview() {
  const { data } = await api.get('/geo/countries-overview', { timeout: 10000 });
  return data?.countries || {};
}

export async function withTransientRetry(fn, retries = 1, delayMs = 600) {
  let lastErr;
  for (let i = 0; i <= retries; i += 1) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const st = Number(err?.response?.status || 0);
      const transient = !err?.response || st === 502 || st === 503 || st === 504 || err?.code === 'ECONNABORTED';
      if (!transient || i >= retries) break;
      await new Promise((r) => setTimeout(r, delayMs * (i + 1)));
    }
  }
  throw lastErr;
}

export async function getScrapedFolders() {
  return withTransientRetry(async () => {
    const { data } = await api.get('/folders', { timeout: 12000 });
    if (data?.vaultEpoch && typeof localStorage !== 'undefined') {
      const prevEpoch = localStorage.getItem('scraper.vaultEpoch.v1');
      const nextEpoch = String(data.vaultEpoch);
      if (prevEpoch && prevEpoch !== nextEpoch) {
        window.dispatchEvent(new CustomEvent('scraper:vault-epoch-changed', { detail: { epoch: nextEpoch } }));
      }
      localStorage.setItem('scraper.vaultEpoch.v1', nextEpoch);
    }
    return Array.isArray(data?.folders) ? data.folders : [];
  });
}

import { rehydrateClientLeads } from './idbEviction.js';

export async function getFolderLeads(
  folderId,
  {
    subcategory = '',
    sublocation = '',
    segment = '',
    runSessionId = '',
    cursor = '',
    limit = 0,
    updatedAfter = '',
    etag = '',
    slim = true,
    includeZones = true
  } = {}
) {
  const headers = {};
  if (etag) headers['If-None-Match'] = etag;
  const res = await api.get(`/folders/${encodeURIComponent(folderId)}/leads`, {
    headers,
    validateStatus: (s) => (s >= 200 && s < 300) || s === 304,
    params: {
      subcategory: subcategory || undefined,
      sublocation: sublocation || undefined,
      segment: segment || undefined,
      runSessionId: runSessionId || undefined,
      cursor: cursor || undefined,
      limit: limit > 0 ? limit : undefined,
      updated_after: updatedAfter || undefined,
      slim: slim ? '1' : undefined,
      include_zones: includeZones ? undefined : '0'
    }
  });
  if (res.status === 304) {
    return { ok: true, notModified: true, etag: etag || '' };
  }
  const data = res.data || {};
  if (data.slim && Array.isArray(data.leads)) {
    data.leads = rehydrateClientLeads(data.leads);
  }
  data.etag = res.headers?.etag || '';
  return data;
}

export function getFolderExportUrl(folderId, { subcategory = '', sublocation = '', segment = '', runSessionId = '' } = {}) {
  const qs = new URLSearchParams();
  if (subcategory) qs.set('subcategory', subcategory);
  if (sublocation) qs.set('sublocation', sublocation);
  if (segment) qs.set('segment', segment);
  if (runSessionId) qs.set('runSessionId', runSessionId);
  const query = qs.toString();
  return `${API_URL}/folders/${encodeURIComponent(folderId)}/export${query ? `?${query}` : ''}`;
}

export async function resumeScrapedFolder(folderId) {
  const { data } = await api.post(`/folders/${encodeURIComponent(folderId)}/resume`);
  return data;
}

export async function deleteScrapedFolder(folderId) {
  const { data } = await api.delete(`/folders/${encodeURIComponent(folderId)}`);
  return data;
}

export async function deleteAllScrapedFolders() {
  const { data } = await api.delete('/folders');
  return data;
}
