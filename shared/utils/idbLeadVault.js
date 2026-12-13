/**
 * shared/utils/idbLeadVault.js
 * Lightweight IndexedDB cold-spill vault so mobile browsers never exceed RAM caps.
 */

const DB_NAME = 'scraper_mobile_vault_v1';
const STORE_NAME = 'leads_overflow';
const WAL_STORE = 'unsynced_wal';
const CHECKPOINT_STORE = 'job_checkpoints';
const DB_VERSION = 2;

function openVaultDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('indexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'vaultKey' });
        store.createIndex('by_folder', 'folderKey', { unique: false });
      }
      if (!db.objectStoreNames.contains(WAL_STORE)) {
        const wal = db.createObjectStore(WAL_STORE, { keyPath: 'walKey' });
        wal.createIndex('by_session', 'sessionId', { unique: false });
      }
      if (!db.objectStoreNames.contains(CHECKPOINT_STORE)) {
        db.createObjectStore(CHECKPOINT_STORE, { keyPath: 'folderId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('indexedDB open failed'));
  });
}

export async function spillLeadsToVault(folderKey = 'default', overflowLeads = []) {
  if (!Array.isArray(overflowLeads) || overflowLeads.length === 0) return 0;
  try {
    const db = await openVaultDb();
    const fk = String(folderKey || 'default');
    const saved = await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      let count = 0;
      for (const lead of overflowLeads) {
        const leadId = String(lead?.id || lead?.phone || lead?.name || Math.random().toString(36).slice(2));
        store.put({
          vaultKey: `${fk}::${leadId}`,
          folderKey: fk,
          savedAt: Date.now(),
          lead
        });
        count += 1;
      }
      tx.oncomplete = () => resolve(count);
      tx.onerror = () => resolve(0);
    });
    db.close();
    return saved;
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
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result.map((r) => r.lead).filter(Boolean) : []);
      req.onerror = () => resolve([]);
    });
    db.close();
    return items;
  } catch (_) {
    return [];
  }
}

export async function clearVaultFolder(folderKey = 'default') {
  try {
    const db = await openVaultDb();
    const fk = String(folderKey || 'default');
    await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const idx = store.index('by_folder');
      const req = idx.getAllKeys(fk);
      req.onsuccess = () => {
        for (const k of req.result || []) store.delete(k);
      };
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

export async function saveJobCheckpoint(folderId, checkpoint = {}) {
  if (!folderId) return;
  try {
    const db = await openVaultDb();
    await new Promise((resolve) => {
      const tx = db.transaction(CHECKPOINT_STORE, 'readwrite');
      tx.objectStore(CHECKPOINT_STORE).put({ folderId: String(folderId), updatedAt: Date.now(), ...checkpoint });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch (_) {}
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
