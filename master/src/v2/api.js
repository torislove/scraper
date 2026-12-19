import axios from 'axios';
import { API_URL, BACKEND_URL, DIRECT_BACKEND_URL, SSE_STREAM_BASE } from '../apiConfig';
import { getToken, withStreamToken, clearSession } from './auth';
import { getDeviceHeaders } from '@shared/utils/deviceFingerprint';
import { attachResilientResponseInterceptor } from '@shared/utils/apiResilience';

const client = axios.create({
  baseURL: API_URL,
  timeout: 30000,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-cache',
    'x-workspace-scope': 'master',
    'x-user-id': 'master'
  }
});

// Optional operator key. Local installs need nothing; a shared engine can set
// MASTER_KEY and the operator pastes it once (stored only in this browser).
client.interceptors.request.use(config => {
  try {
    const key = window.localStorage.getItem('scraper_master_key');
    if (key) config.headers['x-master-key'] = key;
    // A verified master token is stronger than the hardcoded header above: the
    // engine overwrites both headers from the token's claims.
    const token = getToken();
    if (token) config.headers.Authorization = `Bearer ${token}`;
    const devHdr = getDeviceHeaders();
    if (devHdr['x-device-id']) config.headers['x-device-id'] = devHdr['x-device-id'];
    if (devHdr['x-system-sig']) config.headers['x-system-sig'] = devHdr['x-system-sig'];
  } catch (e) {
    /* storage blocked */
  }
  return config;
});

// Edge-triggered online/offline events prevent reconnect storms.
attachResilientResponseInterceptor({
  client,
  apiUrl: API_URL,
  directBackendUrl: DIRECT_BACKEND_URL,
  getToken,
  clearSession
});

export const apiBase = API_URL;

export async function pingHealth() {
  try {
    // The landing is often opened while a sweep is saturating the machine, so
    // 2.5 s was too tight and reported a healthy backend as Offline.
    const { data } = await client.get('/health', { timeout: 6000 });
    return data?.ok === true;
  } catch (e) {
    return false;
  }
}

export async function bindSseSession(sessionId, isMaster = true) {
  if (!sessionId) return false;
  try {
    const { data } = await client.post('/scrape/bind-sse', { sessionId, isMaster }, { timeout: 4000 });
    return Number(data?.bound || 0) > 0;
  } catch (_) {
    return false;
  }
}

export async function getHealth() {
  const { data } = await client.get('/deep-profile/health');
  return data;
}

export async function getFields() {
  const { data } = await client.get('/deep-profile/fields');
  return data;
}

export async function getEstimate(params = {}) {
  const { data } = await client.get('/deep-profile/estimate', {
    params: {
      query: params.query,
      category: params.category,
      location: params.location,
      strategy: params.strategy,
      engines: Array.isArray(params.engines) ? params.engines.join(',') : params.engines,
      targetLeads: params.targetLeads || undefined
    }
  });
  return data;
}

export async function getDeepEstimate(params = {}) {
  const { data } = await client.get('/deep-profile/estimate/deep', { params });
  return data;
}

export async function suggestLocations(q, limit = 8, country = '') {
  const { data } = await client.get('/locations/suggest', {
    params: { q, limit, country: country || undefined }
  });
  return Array.isArray(data) ? data : [];
}

export async function suggestSearch(params = {}, options = {}) {
  const { data } = await client.get('/search/suggest', {
    signal: options.signal,
    params: {
      q: params.q || undefined,
      category: params.category || undefined,
      location: params.location || undefined,
      limit: params.limit || 6,
      isMaster: params.isMaster ?? true,
      skipGeo: params.skipGeo ? '1' : undefined,
      country: params.country || undefined
    }
  });
  return data;
}

export function sendSearchFeedback(payload = {}) {
  try {
    client.post('/search/feedback', payload).catch(() => {});
  } catch (e) {}
}

export async function getGeoStats() {
  const { data } = await client.get('/locations/stats');
  return data;
}

export async function getVendors(params = {}) {
  const query = typeof params === 'number' ? { limit: params } : (params || {});
  const { data } = await client.get('/vendors', { params: query });
  return Array.isArray(data) ? data : [];
}

export async function getSessions() {
  const { data } = await client.get('/sessions/list');
  return Array.isArray(data?.sessions) ? data.sessions : [];
}

export async function getScrapeJobs() {
  const { data } = await client.get('/scrape/jobs');
  return data;
}

export async function startOmni(payload) {
  const { data } = await client.post('/scrape/omni', payload);
  return data;
}

export async function startAuto(payload) {
  const { data } = await client.post('/scrape/auto', payload);
  return data;
}

export async function startMasterSweep(payload) {
  const { data } = await client.post('/scrape/master-sweep', payload);
  return data;
}

/** Dry-run: exact zone count, local unit names and coverage before launching. */
export async function previewMasterSweep(payload) {
  const { data } = await client.post('/scrape/master-sweep/preview', payload);
  return data;
}

export async function getEngineStatus() {
  const { data } = await client.get('/scrape/engines/status');
  return data;
}

export async function getLearnedTaxonomy() {
  const { data } = await client.get('/search/taxonomy');
  return data;
}

export async function getLearnedCatalog(options = {}) {
  const { data } = await client.get('/search/learned', {
    timeout: options.timeout ?? 8000,
    params: { limit: options.limit || 200 }
  });
  return data;
}

export async function resetEngineHealth(engine = '') {
  const { data } = await client.post('/scrape/engines/reset', { engine });
  return data;
}

export async function getAllMasterSessions(clientFilter = 'all') {
  const { data } = await client.get('/sessions/master/all', { params: { client: clientFilter } });
  return data;
}

export async function getMasterClientList() {
  const { data } = await client.get('/sessions/master/clients');
  return data?.clients || [];
}

export async function classifySearchLocation(q) {
  const { data } = await client.get('/search/classify', { params: { q } });
  return data?.classification || null;
}

export async function stopAllScrapes(sessionId) {
  const { data } = await client.post('/scrape/jobs/stop-all', sessionId ? { sessionId } : {});
  return data;
}

export async function resumeScrape(sessionId) {
  const { data } = await client.post('/scrape/resume', { sessionId });
  return data;
}

export async function getVendorProfile(vendorId) {
  const { data } = await client.get(`/deep-profile/vendor/${encodeURIComponent(vendorId)}`);
  return data?.profile || null;
}

export async function deepEnrichVendor(vendorId) {
  const { data } = await client.post(`/vendors/${encodeURIComponent(vendorId)}/deep-enrich`);
  return data;
}

export async function aggressiveEnrichSession(sessionId) {
  const { data } = await client.post(`/sessions/${encodeURIComponent(sessionId)}/aggressive-enrich`);
  return data;
}

export async function deepExtractVendor(vendorId, options = {}) {
  const { data } = await client.post(`/deep-profile/vendor/${encodeURIComponent(vendorId)}`, options);
  return data;
}

export async function getDeepJobs() {
  const { data } = await client.get('/deep-profile/jobs');
  return Array.isArray(data?.jobs) ? data.jobs : [];
}

export async function getDeepJob(jobId) {
  const { data } = await client.get(`/deep-profile/jobs/${encodeURIComponent(jobId)}`);
  return data?.job || null;
}

export async function startDeepBatch(payload = {}) {
  const { data } = await client.post('/deep-profile/run', payload);
  return data;
}

export async function stopDeepJob(jobId) {
  const { data } = await client.post(`/deep-profile/jobs/${encodeURIComponent(jobId)}/stop`);
  return data?.job || null;
}

export async function resumeDeepJob(jobId) {
  const { data } = await client.post(`/deep-profile/jobs/${encodeURIComponent(jobId)}/resume`);
  return data?.job || null;
}

export async function getSessionVault(sessionId) {
  const { data } = await client.get(`/sessions/${encodeURIComponent(sessionId)}`);
  return data?.session || null;
}

export async function deleteSession(sessionId) {
  const { data } = await client.delete(`/sessions/${encodeURIComponent(sessionId)}`);
  return data;
}

export async function renameSession(sessionId, payload = {}) {
  const { data } = await client.patch('/sessions/rename', { sessionId, ...payload });
  return data;
}

export async function mergeSessions(sessionIds, newName, tags = [], color = 'purple') {
  const { data } = await client.post('/sessions/merge', { sessionIds, newName, tags, color });
  return data;
}

export async function batchDeleteSessions(sessionIds) {
  const { data } = await client.post('/sessions/batch-delete', { sessionIds });
  return data;
}

export async function getTrash(limit = 50) {
  const { data } = await client.get('/sessions/trash', { params: { limit } });
  return data;
}

export async function restoreTrash(ids, sessionId = '') {
  const { data } = await client.post('/sessions/trash/restore', { ids, sessionId });
  return data;
}

export function sessionExportUrl(sessionId, format = 'csv', options = {}) {
  const actualFormat = format === 'area-csv' ? 'csv' : format;
  let url = `${API_URL}/sessions/export?sessionId=${encodeURIComponent(sessionId)}&format=${actualFormat}`;
  if (format === 'area-csv' || options?.divided) url += '&divided=true';
  if (options && options.area && options.area !== 'all') url += `&area=${encodeURIComponent(options.area)}`;
  return url;
}

export function getUserId() {
  try {
    return window.localStorage.getItem('scraper_master_user_id') || 'master';
  } catch (e) {
    return 'master';
  }
}

import {
  setActiveStreamSessionId as setSharedStreamSessionId,
  getActiveStreamSessionId as getSharedStreamSessionId,
  buildStreamUrl,
  buildFallbackStreamUrl,
  buildSessionStreamUrl
} from '@shared/utils/streamSession';

export function setActiveStreamSessionId(sessionId) {
  return setSharedStreamSessionId(sessionId, true);
}

export function getActiveStreamSessionId() {
  return getSharedStreamSessionId(true);
}

export function streamUrl() {
  return buildStreamUrl({ sseBase: SSE_STREAM_BASE, withStreamToken, isMaster: true, uid: getUserId() || 'master' });
}

export function fallbackStreamUrl() {
  return buildFallbackStreamUrl({
    sseBase: SSE_STREAM_BASE,
    apiUrl: API_URL,
    directBackendUrl: DIRECT_BACKEND_URL,
    backendUrl: BACKEND_URL,
    withStreamToken,
    isMaster: true,
    uid: getUserId() || 'master'
  });
}

export function sessionStreamUrl(sessionId) {
  return buildSessionStreamUrl({
    sseBase: SSE_STREAM_BASE,
    withStreamToken,
    sessionId,
    isMaster: true,
    uid: getUserId() || 'master'
  });
}

export async function getGeoHierarchy(params = {}) {
  const { data } = await client.get('/locations/hierarchy', { params });
  return data;
}

/* -------------------------------------------------------- master operators */

export const getMasterOverview = async () => (await client.get('/master/overview')).data;
export const getMasterClients = async () => { const { data } = await client.get('/master/clients'); return { clients: data?.clients || [], plans: data?.plans || {} }; };
export const createMasterClient = async (payload) => (await client.post('/master/clients', payload)).data?.client || null;
export const updateMasterClient = async (id, payload) => (await client.patch(`/master/clients/${encodeURIComponent(id)}`, payload)).data?.client || null;
export const deleteMasterClient = async (id) => (await client.delete(`/master/clients/${encodeURIComponent(id)}`)).data;
export const getClientSessions = async (id) => { const { data } = await client.get(`/master/clients/${encodeURIComponent(id)}/sessions`); return Array.isArray(data?.sessions) ? data.sessions : []; };
export const importClientSessions = async (id, sessionIds, mode = 'separate') => (await client.post(`/master/clients/${encodeURIComponent(id)}/import`, { sessionIds, mode })).data;
export const getMasterNotifications = async () => { const { data } = await client.get('/master/notifications'); return Array.isArray(data?.notifications) ? data.notifications : []; };
export const getMasterLeads = async (params = {}) => (await client.get('/master/leads', { params })).data;
export const sendMasterNotification = async (payload) => (await client.post('/master/notifications', payload)).data?.notification || null;
export const deleteMasterNotification = async (id) => (await client.delete(`/master/notifications/${encodeURIComponent(id)}`)).data;

/* â”€â”€ Master Client Auth Provisioning â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */

export const setMasterClientCredentials = async (id, payload) => (await client.post(`/master/clients/${encodeURIComponent(id)}/credentials`, payload)).data;
export const createMasterClientResetCode = async (id) => (await client.post(`/master/clients/${encodeURIComponent(id)}/reset-code`)).data;
export const revokeMasterClientSessions = async (id) => (await client.post(`/master/clients/${encodeURIComponent(id)}/revoke-sessions`)).data;
export const huntMissingPhones = async (payload = {}) => (await client.post('/scrape/enrich-now', payload)).data;
export const getPhoneHuntStatus = async (sessionId = '') => (await client.get('/scrape/hunt-status', { params: sessionId ? { sessionId } : {} })).data;
export const stopPhoneHunt = async () => (await client.post('/scrape/hunt-stop')).data;

export {
  resolveCityZones, getCountriesOverview, getScrapedFolders,
  getFolderLeads, getFolderExportUrl, resumeScrapedFolder, deleteScrapedFolder
} from '@shared/utils/foldersGeoApi';
