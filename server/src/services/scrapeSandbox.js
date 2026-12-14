'use strict';

/**
 * server/src/services/scrapeSandbox.js
 * Isolates every scrape run inside a dedicated per-user / per-session sandbox
 * directory & manifest so execution (User-RAM OR Server-Sandboxed) is cleanly
 * partitioned, auditable, abortable, and safe across multi-tenant servers.
 */

const fs = require('fs');
const path = require('path');

const SANDBOX_ROOT = process.env.STORAGE_ROOT
  ? path.resolve(process.env.STORAGE_ROOT, 'sandboxes')
  : path.resolve(__dirname, '../../data/sandboxes');

const activeSandboxes = new Map(); // sessionId -> manifest

function safeSlug(val, fallback = 'default') {
  const s = String(val || '').toLowerCase().replace(/[^a-z0-9_-]/g, '_').replace(/^_+|_+$/g, '').slice(0, 48);
  return s || fallback;
}

function sandboxDirFor(ownerUserId, sessionId) {
  return path.join(SANDBOX_ROOT, safeSlug(ownerUserId, 'default'), safeSlug(sessionId, 'run'));
}

function createScrapeSandbox({
  ownerUserId = 'default',
  sessionId = '',
  folderId = '',
  query = '',
  location = '',
  country = 'IN',
  isMaster = false,
  totalZones = 0,
  executionMode = 'user_ram'
} = {}) {
  const sid = String(sessionId || `sbx_${Date.now().toString(36)}`).trim();
  const uid = String(ownerUserId || 'default').trim();
  const dir = sandboxDirFor(uid, sid);
  const sandboxId = `sbx_${safeSlug(uid, 'u').slice(0, 14)}_${safeSlug(sid, 's').slice(0, 20)}`;
  const manifest = {
    sandboxId,
    sessionId: sid,
    folderId: String(folderId || '').trim(),
    ownerUserId: uid,
    query: String(query || '').trim(),
    location: String(location || '').trim(),
    country: String(country || 'IN').toUpperCase(),
    isMaster: Boolean(isMaster),
    totalZones: Number(totalZones || 0),
    executionMode: executionMode === 'sandbox_server' ? 'sandbox_server' : 'user_ram',
    dir,
    status: 'running',
    createdAt: new Date().toISOString()
  };

  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  } catch (_) {
    // Non-fatal if ephemeral fs is read-only; in-memory registry still isolates session
  }

  if (activeSandboxes.size > 400) {
    const oldest = activeSandboxes.keys().next().value;
    if (oldest) activeSandboxes.delete(oldest);
  }
  activeSandboxes.set(sid, manifest);
  return manifest;
}

function getScrapeSandbox(sessionId) {
  return activeSandboxes.get(String(sessionId || '').trim()) || null;
}

function finalizeScrapeSandbox(sessionId, status = 'completed') {
  const sid = String(sessionId || '').trim();
  const entry = activeSandboxes.get(sid);
  if (!entry) return null;
  entry.status = String(status || 'completed');
  entry.updatedAt = new Date().toISOString();
  try {
    if (fs.existsSync(entry.dir)) {
      fs.writeFileSync(path.join(entry.dir, 'manifest.json'), JSON.stringify(entry, null, 2), 'utf8');
    }
  } catch (_) {}
  if (entry.status !== 'running') activeSandboxes.delete(sid);
  return entry;
}

function listActiveSandboxes(ownerUserId = '') {
  const list = Array.from(activeSandboxes.values());
  if (!ownerUserId) return list;
  return list.filter((s) => s.ownerUserId === String(ownerUserId));
}

async function launchServerSandboxSweep({
  ownerUserId,
  folderId,
  query,
  location,
  country,
  scope,
  zoneMode,
  subcategories,
  isMaster
} = {}) {
  if (isMaster || scope === 'state' || scope === 'district') {
    const { startMasterSweep } = require('../master/masterOrchestrator');
    return startMasterSweep({
      query,
      location,
      country,
      subcategories,
      zoneMode,
      resumeFolderId: folderId || undefined,
      ownerUserId
    });
  }
  const orchestrator = require('../orchestrator');
  return orchestrator.startSweep({
    query,
    location,
    country,
    zoneMode,
    subcategories,
    resumeFolderId: folderId || undefined,
    ownerUserId
  });
}

module.exports = {
  SANDBOX_ROOT,
  createScrapeSandbox,
  getScrapeSandbox,
  finalizeScrapeSandbox,
  listActiveSandboxes,
  launchServerSandboxSweep
};
