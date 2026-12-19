/**
 * shared/utils/idbLeadVault.js
 * Local-first IndexedDB v3 vault allocating >= 25% device RAM budget safely across
 * folder metadata, multi-facet indexed leads, WAL durability, and resume checkpoints.
 */

import { resolveUserHardwareProfile } from './hardwareProfile.js';
import { rehydrateClientLead, evictOldFoldersIfNeeded } from './idbEviction.js';

export { rehydrateClientLead, rehydrateClientLeads } from './idbEviction.js';

const DB_NAME = 'scraper_mobile_vault_v1';
const STORE_NAME = 'leads_overflow';
const WAL_STORE = 'unsynced_wal';
const CHECKPOINT_STORE = 'job_checkpoints';
const META_STORE = 'folder_meta';
const DB_VERSION = 3;

function openVaultDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('indexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      const tx = req.transaction;
      let store;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        store = db.createObjectStore(STORE_NAME, { keyPath: 'vaultKey' });
      } else {
        store = tx.objectStore(STORE_NAME);
      }
      if (!store.indexNames.contains('by_folder')) store.createIndex('by_folder', 'folderKey', { unique: false });
      if (!store.indexNames.contains('by_folder_zone')) store.createIndex('by_folder_zone', ['folderKey', 'zone'], { unique: false });
      if (!store.indexNames.contains('by_folder_score')) store.createIndex('by_folder_score', ['folderKey', 'qualityScore'], { unique: false });
      if (!store.indexNames.contains('by_folder_phone')) store.createIndex('by_folder_phone', ['folderKey', 'hasPhone'], { unique: false });
      if (!store.indexNames.contains('by_folder_email')) store.createIndex('by_folder_email', ['folderKey', 'hasEmail'], { unique: false });
      if (!store.indexNames.contains('by_saved_at')) store.createIndex('by_saved_at', 'savedAt', { unique: false });

      if (!db.objectStoreNames.contains(WAL_STORE)) {
        const wal = db.createObjectStore(WAL_STORE, { keyPath: 'walKey' });
        wal.createIndex('by_session', 'sessionId', { unique: false });
      }
      if (!db.objectStoreNames.contains(CHECKPOINT_STORE)) {
        db.createObjectStore(CHECKPOINT_STORE, { keyPath: 'folderId' });
      }
      if (!db.objectStoreNames.contains(META_STORE)) {
        const meta = db.createObjectStore(META_STORE, { keyPath: 'folderId' });
        meta.createIndex('by_accessed', 'lastAccessedAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('indexedDB open failed'));
  });
}

function toIndexedRecord(fk, rawLead, now = Date.now()) {
  const lead = rehydrateClientLead(rawLead);
  const leadId = String(lead?.id || lead?.placeId || lead?.phone || lead?.name || Math.random().toString(36).slice(2));
  const zone = String(lead?.zone || lead?.zoneName || lead?.locality || lead?.area || '').trim().toLowerCase();
  const qualityScore = Number(lead?.quality_score ?? lead?.qualityScore ?? 0);
  const hasPhone = (lead?.mobilePhone || lead?.phone || lead?.landlinePhone) ? 1 : 0;
  const hasEmail = (lead?.email || (Array.isArray(lead?.emails) && lead.emails.length > 0)) ? 1 : 0;
  return {
    vaultKey: `${fk}::${leadId}`,
    folderKey: fk,
    zone,
    qualityScore,
    hasPhone,
    hasEmail,
    savedAt: now,
    lead
  };
}

export async function spillLeadsToVault(folderKey = 'default', overflowLeads = []) {
  if (!Array.isArray(overflowLeads) || overflowLeads.length === 0) return 0;
  try {
    const db = await openVaultDb();
    const fk = String(folderKey || 'default');
    const hw = resolveUserHardwareProfile();
    const batchSize = Math.max(100, Number(hw.idbBatchSize) || 500);
    const now = Date.now();
    let totalSaved = 0;

    for (let i = 0; i < overflowLeads.length; i += batchSize) {
      const slice = overflowLeads.slice(i, i + batchSize);
      const saved = await new Promise((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        let count = 0;
        for (const lead of slice) {
          if (!lead) continue;
          store.put(toIndexedRecord(fk, lead, now));
          count += 1;
        }
        tx.oncomplete = () => resolve(count);
        tx.onerror = () => resolve(0);
      });
      totalSaved += saved;
    }
    void evictOldFoldersIfNeeded(db, META_STORE, STORE_NAME, hw.idbCacheBudgetMb, fk);
    db.close();
    return totalSaved;
  } catch (_) {
    return 0;
  }
}

export async function readVaultLeads(folderKey = 'default') {
  try {
    const db = await openVaultDb();
    const fk = String(folderKey || 'default');
    const items = await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const idx = tx.objectStore(STORE_NAME).index('by_folder');
      const req = idx.getAll(fk);
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result.map((r) => rehydrateClientLead(r.lead)).filter(Boolean) : []);
      req.onerror = () => resolve([]);
    });
    db.close();
    return items;
  } catch (_) {
    return [];
  }
}

export async function readVaultLeadsChunked(folderKey = 'default', chunkSize = 500, onChunk = async () => {}) {
  try {
    const db = await openVaultDb();
    const fk = String(folderKey || 'default');
    let total = 0;
    let buffer = [];
    await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const idx = tx.objectStore(STORE_NAME).index('by_folder');
      const req = idx.openCursor(IDBKeyRange.only(fk));
      req.onsuccess = async (ev) => {
        const cursor = ev.target.result;
        if (!cursor) {
          resolve();
          return;
        }
        if (cursor.value?.lead) {
          buffer.push(rehydrateClientLead(cursor.value.lead));
          total += 1;
          if (buffer.length >= chunkSize) {
            const batch = buffer;
            buffer = [];
            await onChunk(batch);
          }
        }
        cursor.continue();
      };
      req.onerror = () => resolve();
    });
    if (buffer.length > 0) await onChunk(buffer);
    db.close();
    return total;
  } catch (_) {
    return 0;
  }
}

export async function saveFolderMeta(folderId, meta = {}) {
  if (!folderId) return null;
  try {
    const db = await openVaultDb();
    const fid = String(folderId);
    const now = Date.now();
    const saved = await new Promise((resolve) => {
      const tx = db.transaction(META_STORE, 'readwrite');
      const store = tx.objectStore(META_STORE);
      const getReq = store.get(fid);
      let next = null;
      getReq.onsuccess = () => {
        const prev = getReq.result || {};
        next = {
          ...prev,
          ...meta,
          folderId: fid,
          lastAccessedAt: now,
          lastSyncedAt: Number(meta.lastSyncedAt || prev.lastSyncedAt || now)
        };
        store.put(next);
      };
      tx.oncomplete = () => resolve(next);
      tx.onerror = () => resolve(null);
    });
    db.close();
    return saved;
  } catch (_) {
    return null;
  }
}

export async function readFolderMeta(folderId) {
  if (!folderId) return null;
  try {
    const db = await openVaultDb();
    const item = await new Promise((resolve) => {
      const tx = db.transaction(META_STORE, 'readonly');
      const req = tx.objectStore(META_STORE).get(String(folderId));
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
    db.close();
    return item;
  } catch (_) {
    return null;
  }
}

export async function clearVaultFolder(folderKey = 'default') {
  try {
    const db = await openVaultDb();
    const fk = String(folderKey || 'default');
    await new Promise((resolve) => {
      const tx = db.transaction([STORE_NAME, META_STORE], 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const idx = store.index('by_folder');
      const req = idx.getAllKeys(fk);
      req.onsuccess = () => {
        for (const k of req.result || []) store.delete(k);
      };
      tx.objectStore(META_STORE).delete(fk);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch (_) {}
}

export async function appendWalLeads(sessionId = 'default', leads = []) {
  if (!Array.isArray(leads) || leads.length === 0) return [];
  try {
    const db = await openVaultDb();
    const sid = String(sessionId || 'default');
    const keys = [];
    await new Promise((resolve) => {
      const tx = db.transaction(WAL_STORE, 'readwrite');
      const store = tx.objectStore(WAL_STORE);
      for (const lead of leads) {
        const lid = String(lead?.id || lead?.placeId || lead?.phone || lead?.name || Math.random().toString(36).slice(2));
        const walKey = `${sid}::${lid}`;
        store.put({ walKey, sessionId: sid, savedAt: Date.now(), lead });
        keys.push(walKey);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
    return keys;
  } catch (_) {
    return [];
  }
}

export async function readUnsyncedWal(sessionId = '') {
  try {
    const db = await openVaultDb();
    const items = await new Promise((resolve) => {
      const tx = db.transaction(WAL_STORE, 'readonly');
      const store = tx.objectStore(WAL_STORE);
      const req = sessionId ? store.index('by_session').getAll(String(sessionId)) : store.getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => resolve([]);
    });
    db.close();
    return items;
  } catch (_) {
    return [];
  }
}

export async function markWalSynced(walKeys = []) {
  if (!Array.isArray(walKeys) || walKeys.length === 0) return;
  try {
    const db = await openVaultDb();
    await new Promise((resolve) => {
      const tx = db.transaction(WAL_STORE, 'readwrite');
      const store = tx.objectStore(WAL_STORE);
      for (const k of walKeys) store.delete(k);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch (_) {}
}

function uniqSortedIndices(...lists) {
  const set = new Set();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      const n = Number(raw);
      if (Number.isInteger(n) && n >= 0) set.add(n);
    }
  }
  return Array.from(set).sort((a, b) => a - b);
}

export async function mergeJobCheckpoint(folderId, checkpoint = {}) {
  if (!folderId) return null;
  try {
    const db = await openVaultDb();
    const fid = String(folderId);
    const merged = await new Promise((resolve) => {
      const tx = db.transaction(CHECKPOINT_STORE, 'readwrite');
      const store = tx.objectStore(CHECKPOINT_STORE);
      const getReq = store.get(fid);
      let nextRecord = null;
      getReq.onsuccess = () => {
        const prev = getReq.result || {};
        const mergedIndices = uniqSortedIndices(prev.completedZoneIndices, checkpoint.completedZoneIndices);
        const zonesSnap = Array.isArray(checkpoint.zonesSnapshot) && checkpoint.zonesSnapshot.length > 0
          ? checkpoint.zonesSnapshot
          : (Array.isArray(prev.zonesSnapshot) ? prev.zonesSnapshot : []);
        const prevSids = Array.isArray(prev.sessionIds) ? prev.sessionIds : [];
        const nextSids = Array.isArray(checkpoint.sessionIds) ? checkpoint.sessionIds : [];
        const sessionIds = Array.from(new Set([...prevSids, prev.sessionId, ...nextSids, checkpoint.sessionId].filter(Boolean)));
        const doneCount = Math.max(Number(prev.completedZones || 0), Number(checkpoint.completedZones || 0), mergedIndices.length);
        const totalZones = Math.max(1, Number(prev.totalZones || 1), Number(checkpoint.totalZones || 1), zonesSnap.length);
        nextRecord = {
          ...prev,
          ...checkpoint,
          folderId: fid,
          sessionId: String(checkpoint.sessionId || prev.sessionId || sessionIds[sessionIds.length - 1] || ''),
          sessionIds,
          zonesSnapshot: zonesSnap,
          completedZoneIndices: mergedIndices,
          completedZones: Math.min(totalZones, doneCount),
          totalZones,
          totalLeads: Math.max(Number(prev.totalLeads || 0), Number(checkpoint.totalLeads || 0)),
          updatedAt: Date.now()
        };
        store.put(nextRecord);
      };
      tx.oncomplete = () => resolve(nextRecord);
      tx.onerror = () => resolve(null);
    });
    db.close();
    return merged;
  } catch (_) {
    return null;
  }
}

export async function saveJobCheckpoint(folderId, checkpoint = {}) {
  return mergeJobCheckpoint(folderId, checkpoint);
}

export async function readJobCheckpoint(folderId) {
  if (!folderId) return null;
  try {
    const db = await openVaultDb();
    const item = await new Promise((resolve) => {
      const tx = db.transaction(CHECKPOINT_STORE, 'readonly');
      const req = tx.objectStore(CHECKPOINT_STORE).get(String(folderId));
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
    db.close();
    return item;
  } catch (_) {
    return null;
  }
}

export async function listJobCheckpoints() {
  try {
    const db = await openVaultDb();
    const items = await new Promise((resolve) => {
      const tx = db.transaction(CHECKPOINT_STORE, 'readonly');
      const req = tx.objectStore(CHECKPOINT_STORE).getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => resolve([]);
    });
    db.close();
    return items;
  } catch (_) {
    return [];
  }
}

export async function deleteJobCheckpoint(folderId) {
  if (!folderId) return;
  try {
    const db = await openVaultDb();
    await new Promise((resolve) => {
      const tx = db.transaction(CHECKPOINT_STORE, 'readwrite');
      tx.objectStore(CHECKPOINT_STORE).delete(String(folderId));
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch (_) {}
}

export async function clearAllVaultData() {
  try {
    const db = await openVaultDb();
    await new Promise((resolve) => {
      const tx = db.transaction([STORE_NAME, WAL_STORE, CHECKPOINT_STORE, META_STORE], 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.objectStore(WAL_STORE).clear();
      tx.objectStore(CHECKPOINT_STORE).clear();
      tx.objectStore(META_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
    return true;
  } catch (_) {
    return false;
  }
}
