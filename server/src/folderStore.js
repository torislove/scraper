'use strict';

/**
 * server/src/folderStore.js
 * Hierarchical Index with 1 Root Folder per Search Run.
 * Every new sweep gets its own folder (own sandbox); explicit resume of a run
 * appends to that same run's folder. Inside every Folder: Sub-Categories,
 * Wards/Zones, Contact Segments, and Sweep Runs.
 */

const fs = require('fs');
const path = require('path');
const store = require('./store');
const { normalizeCategory, normalizeLocation } = require('./services/queryNormalizer');
const redisScheduler = require('./services/redisScheduler');

const SANDBOX_SLUG = String(process.env.SANDBOX_USER_ID || '').replace(/[^a-zA-Z0-9_-]/g, '');
const DB_DIR = process.env.STORAGE_ROOT
  ? path.resolve(process.env.STORAGE_ROOT, SANDBOX_SLUG || 'default', 'db')
  : path.resolve(__dirname, '../db');
const FOLDERS_FILE = path.join(DB_DIR, 'scrape_folders.json');
const FOLDERS_SQLITE = path.join(DB_DIR, 'folders_state.sqlite');
let BetterSqlite3 = null;
try { BetterSqlite3 = require('better-sqlite3'); } catch (err) {
  console.warn('[folderStore] better-sqlite3 unavailable — folders persist to JSON only:', err && err.message);
}
if (process.env.NODE_ENV === 'production' && process.env.STORAGE_ROOT === undefined) {
  console.warn('[folderStore] STORAGE_ROOT not set — folder data may be wiped on redeploy. Mount a persistent volume.');
}
let folderDb = null;
let stmtUpsertFolder = null;
let stmtAllFolders = null;
let stmtUpsertZones = null;
let stmtGetZones = null;

function isCompactServerProfile() {
  const memMb = Number(process.env.MEMORY_LIMIT_MB || 0);
  if (memMb > 0 && memMb <= 1400) return true;
  if (process.env.COMPACT_FOLDER_RAM === '1') return true;
  try {
    const gb = Number(require('./services/hardwareSafety').getProfile()?.totalGb || 0);
    if (gb > 0 && gb <= 1.2) return true;
  } catch (_) {}
  return false;
}

function ensureFolderDb() {
  if (folderDb) return folderDb;
  if (!BetterSqlite3) return null;
  try {
    if (!fs.existsSync(DB_DIR)) fs.mkdirSync(DB_DIR, { recursive: true });
    folderDb = new BetterSqlite3(FOLDERS_SQLITE);
    folderDb.pragma('journal_mode = WAL');
    folderDb.pragma('synchronous = NORMAL');
    folderDb.pragma('busy_timeout = 5000');
    folderDb.pragma('cache_size = -32768');
    folderDb.pragma('mmap_size = 134217728');
    folderDb.exec(`
      CREATE TABLE IF NOT EXISTS folders_state (
        folder_id TEXT PRIMARY KEY,
        data_json TEXT NOT NULL,
        owner_user_id TEXT DEFAULT 'default',
        user_archived INTEGER DEFAULT 0,
        status TEXT DEFAULT 'complete',
        is_master INTEGER DEFAULT 0,
        lead_count INTEGER DEFAULT 0,
        mobile_count INTEGER DEFAULT 0,
        whatsapp_count INTEGER DEFAULT 0,
        email_count INTEGER DEFAULT 0,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS folder_zones (
        folder_id TEXT PRIMARY KEY,
        zones_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
    for (const colDef of [
      "owner_user_id TEXT DEFAULT 'default'",
      'user_archived INTEGER DEFAULT 0',
      "status TEXT DEFAULT 'complete'",
      'is_master INTEGER DEFAULT 0',
      'lead_count INTEGER DEFAULT 0',
      'mobile_count INTEGER DEFAULT 0',
      'whatsapp_count INTEGER DEFAULT 0',
      'email_count INTEGER DEFAULT 0'
    ]) {
      try { folderDb.exec(`ALTER TABLE folders_state ADD COLUMN ${colDef}`); } catch (_) {}
    }
    try {
      folderDb.exec('CREATE INDEX IF NOT EXISTS idx_folders_owner_updated ON folders_state(owner_user_id, user_archived, updated_at DESC);');
    } catch (_) {}
    stmtUpsertFolder = folderDb.prepare(`
      INSERT INTO folders_state (folder_id, data_json, owner_user_id, user_archived, status, is_master, lead_count, mobile_count, whatsapp_count, email_count, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(folder_id) DO UPDATE SET
        data_json=excluded.data_json,
        owner_user_id=excluded.owner_user_id,
        user_archived=excluded.user_archived,
        status=excluded.status,
        is_master=excluded.is_master,
        lead_count=excluded.lead_count,
        mobile_count=excluded.mobile_count,
        whatsapp_count=excluded.whatsapp_count,
        email_count=excluded.email_count,
        updated_at=excluded.updated_at
    `);
    stmtAllFolders = folderDb.prepare('SELECT data_json FROM folders_state ORDER BY updated_at DESC');
    stmtUpsertZones = folderDb.prepare(`
      INSERT INTO folder_zones (folder_id, zones_json, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(folder_id) DO UPDATE SET zones_json=excluded.zones_json, updated_at=excluded.updated_at
    `);
    stmtGetZones = folderDb.prepare('SELECT zones_json FROM folder_zones WHERE folder_id = ?');
    return folderDb;
  } catch (_) {
    return null;
  }
}

function persistZonesSnapshotSql(folderId, zones = []) {
  if (!folderId || !Array.isArray(zones) || zones.length === 0) return;
  try {
    const db = ensureFolderDb();
    if (db && stmtUpsertZones) {
      stmtUpsertZones.run(String(folderId), JSON.stringify(zones), Date.now());
    }
  } catch (_) {}
}

function getFolderZonesSnapshot(idOrSession) {
  const f = resolveFolder(idOrSession);
  if (!f) return [];
  if (Array.isArray(f.zonesSnapshot) && f.zonesSnapshot.length > 0) return f.zonesSnapshot;
  try {
    const db = ensureFolderDb();
    if (db && stmtGetZones) {
      const row = stmtGetZones.get(String(f.id));
      if (row?.zones_json) {
        const parsed = JSON.parse(row.zones_json);
        if (Array.isArray(parsed)) return parsed;
      }
    }
  } catch (_) {}
  return [];
}

const foldersMap = new Map();       // canonical folderId -> folder record
const sessionToFolder = new Map();  // sessionId -> canonical folderId
const summaryCache = new Map();
let saveTimer = null;

function cleanLabel(raw, fallback = 'General') {
  return String(raw || '').replace(/\s+/g, ' ').trim() || fallback;
}

function titleCase(str) {
  return String(str || '').split(/\s+/).filter(Boolean)
    .map((w) => (w.length <= 3 && w === w.toUpperCase() ? w : w[0].toUpperCase() + w.slice(1))).join(' ');
}

function slugKey(str) {
  return String(str || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'general';
}

function makeCanonicalFolderId(query, city, country = 'IN', ownerUserId = '', runKey = '') {
  const qNorm = normalizeCategory(query || 'leads').value || String(query || 'leads');
  const cNorm = normalizeLocation(city || 'city').value || String(city || 'city');
  const cc = String(country || 'IN').toUpperCase();
  const owner = String(ownerUserId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  const base = `fld_${slugKey(qNorm)}__${slugKey(cNorm)}__${cc.toLowerCase()}`;
  const ownerPart = owner && owner !== 'default' ? `__${owner.toLowerCase()}` : '';
  const runPart = runKey ? `__run_${slugKey(runKey).slice(-28)}` : '';
  return `${base}${ownerPart}${runPart}`;
}

function getFolderIdForSession(sessionId) {
  if (!sessionId) return '';
  return sessionToFolder.get(String(sessionId)) || '';
}

function makeFolderTitle(query, city, country) {
  return `${titleCase(cleanLabel(query, 'Leads'))} — ${titleCase(cleanLabel(city, 'Target City'))} (${String(country || 'IN').toUpperCase()})`;
}

function flushToDisk() {
  saveTimer = null;
  let tmp = '';
  try {
    if (!fs.existsSync(DB_DIR)) fs.mkdirSync(DB_DIR, { recursive: true });
    const list = Array.from(foldersMap.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    tmp = `${FOLDERS_FILE}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 2, folders: list }), 'utf8');
    fs.renameSync(tmp, FOLDERS_FILE);
    tmp = '';
    try { require('./services/redisScheduler').invalidateFolderListCache?.().catch(() => {}); } catch (_) {}
    const db = ensureFolderDb();
    const compact = isCompactServerProfile();
    if (db && stmtUpsertFolder) {
      const tx = db.transaction((items) => {
        for (const item of items) {
          if (!item?.id) continue;
          if (Array.isArray(item.zonesSnapshot) && item.zonesSnapshot.length > 0) {
            if (stmtUpsertZones) stmtUpsertZones.run(String(item.id), JSON.stringify(item.zonesSnapshot), Number(item.updatedAt || Date.now()));
            item.hasZonesSnapshot = true;
            if (compact && item.status !== 'running') item.zonesSnapshot = [];
          }
          const cached = summaryCache.get(item.id);
          const leadCnt = Number(cached?.totalLeads ?? item.leadCount ?? item.totalLeads ?? 0);
          const mobCnt = Number(cached?.mobileCount ?? item.mobileCount ?? 0);
          const waCnt = Number(cached?.whatsappCount ?? item.whatsappCount ?? 0);
          const emCnt = Number(cached?.emailCount ?? item.emailCount ?? 0);
          item.leadCount = leadCnt;
          item.totalLeads = leadCnt;
          item.mobileCount = mobCnt;
          item.whatsappCount = waCnt;
          item.emailCount = emCnt;
          stmtUpsertFolder.run(
            String(item.id),
            JSON.stringify(item),
            String(item.ownerUserId || 'default'),
            item.userArchived ? 1 : 0,
            String(item.status || 'complete'),
            item.isMaster ? 1 : 0,
            leadCnt,
            mobCnt,
            waCnt,
            emCnt,
            Number(item.updatedAt || Date.now())
          );
        }
      });
      tx(list);
      redisScheduler.invalidateFolderListCache?.().catch(() => {});
    }
  } catch (err) {
    console.error('[folderStore] flushToDisk failed:', err && err.message);
  } finally {
    if (tmp) {
      try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch (_) { }
    }
  }
}

function saveFolderQuick(folderId) {
  const folder = resolveFolder(folderId);
  if (!folder) return false;
  try {
    const db = ensureFolderDb();
    if (db && stmtUpsertFolder) {
      const compact = isCompactServerProfile();
      if (Array.isArray(folder.zonesSnapshot) && folder.zonesSnapshot.length > 0 && stmtUpsertZones) {
        stmtUpsertZones.run(String(folder.id), JSON.stringify(folder.zonesSnapshot), Number(folder.updatedAt || Date.now()));
        folder.hasZonesSnapshot = true;
      }
      const rowCopy = compact && folder.status !== 'running' ? { ...folder, zonesSnapshot: [] } : folder;
      const leadCnt = Number(folder.leadCount ?? folder.totalLeads ?? 0);
      stmtUpsertFolder.run(
        String(folder.id),
        JSON.stringify(rowCopy),
        String(folder.ownerUserId || 'default'),
        folder.userArchived ? 1 : 0,
        String(folder.status || 'complete'),
        folder.isMaster ? 1 : 0,
        leadCnt,
        Number(folder.mobileCount || 0),
        Number(folder.whatsappCount || 0),
        Number(folder.emailCount || 0),
        Number(folder.updatedAt || Date.now())
      );
    }
    try { require('./services/redisScheduler').invalidateFolderListCache?.(folder.ownerUserId || '').catch(() => {}); } catch (_) {}
    return true;
  } catch (_) {
    return false;
  }
}

function scheduleSave(immediate = false) {
  if (immediate) {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    flushToDisk();
    return;
  }
  if (!saveTimer) saveTimer = setTimeout(flushToDisk, 350);
}

const hasMobile = (l) => Boolean(l?.mobilePhone || l?.isMobile);
const hasWhatsapp = (l) => Boolean(l?.whatsappLink || l?.whatsappAvailable || hasMobile(l));
const hasEmail = (l) => Boolean(l?.email || (Array.isArray(l?.emails) && l.emails.length > 0));
const leadSubcatLabel = (l, fb) => titleCase(cleanLabel(l?.matchedSubcategory || l?.subcategory || l?.category || fb, cleanLabel(fb, 'General')));
const leadSublocLabel = (l, fb) => cleanLabel(l?.zone || l?.zoneName || l?.locality || l?.suburb || fb, cleanLabel(fb, 'Central Zone'));

function resolveFolder(idOrSession) {
  if (!idOrSession) return null;
  if (foldersMap.has(idOrSession)) return foldersMap.get(idOrSession);
  const mappedId = sessionToFolder.get(idOrSession);
  return mappedId ? foldersMap.get(mappedId) || null : null;
}

function sanitizeZonesSnapshot(zones) {
  if (!Array.isArray(zones)) return [];
  return zones
    .filter((z) => z && z.name)
    .map((z) => ({
      name: String(z.name),
      lat: Number(z.lat) || 0,
      lng: Number(z.lng) || 0,
      radiusKm: Number(z.radiusKm) || 3,
      stage: z.stage || undefined,
      searchLocation: z.searchLocation || undefined,
      districtName: z.districtName || undefined,
      stateName: z.stateName || undefined,
      rawUnitName: z.rawUnitName || undefined
    }));
}

function mergeCompletedIndices(existingList = [], incomingSingle = null, incomingList = null) {
  const set = new Set(Array.isArray(existingList) ? existingList.filter((n) => Number.isInteger(n) && n >= 0) : []);
  if (Number.isInteger(incomingSingle) && incomingSingle >= 0) set.add(incomingSingle);
  if (Array.isArray(incomingList)) {
    for (const n of incomingList) {
      if (Number.isInteger(n) && n >= 0) set.add(n);
    }
  }
  return Array.from(set).sort((a, b) => a - b);
}

function attachSessionToFolder({ folderId, sessionId, query, city, stateName = '', districtName = '', hqCity = '', bounds = null, country, totalZones = 1, completedZones = 0, completedZoneIndices = null, zonesSnapshot = null, zoneMode = '', subcategoriesPlanned = [], status = 'complete', isMaster = false, scope = '', ownerUserId = 'default', searchSandboxId = '', ts = Date.now() }) {
  const existing = foldersMap.get(folderId);
  const planned = Array.isArray(subcategoriesPlanned) ? subcategoriesPlanned.filter(Boolean) : [];
  if (existing) {
    if (sessionId && !existing.sessionIds.includes(sessionId)) existing.sessionIds.push(sessionId);
    if (planned.length > 0 && status === 'running') {
      existing.subcategoriesPlanned = Array.from(new Set(planned));
    } else if (planned.length > 0) {
      existing.subcategoriesPlanned = Array.from(new Set([...(existing.subcategoriesPlanned || []), ...planned]));
    }
    existing.totalZones = Math.max(existing.totalZones || 1, Number(totalZones || 1));
    existing.completedZoneIndices = mergeCompletedIndices(existing.completedZoneIndices, null, completedZoneIndices);
    existing.completedZones = Math.max(existing.completedZones || 0, existing.completedZoneIndices.length, Number(completedZones || 0));
    if (Array.isArray(zonesSnapshot) && zonesSnapshot.length > 0 && (!Array.isArray(existing.zonesSnapshot) || existing.zonesSnapshot.length < zonesSnapshot.length)) {
      existing.zonesSnapshot = sanitizeZonesSnapshot(zonesSnapshot);
    }
    if (stateName && !existing.stateName) existing.stateName = stateName;
    if (districtName && !existing.districtName) existing.districtName = districtName;
    if (hqCity && !existing.hqCity) existing.hqCity = hqCity;
    if (bounds && !existing.bounds) existing.bounds = bounds;
    if (zoneMode && !existing.zoneMode) existing.zoneMode = zoneMode;
    if (isMaster) existing.isMaster = true;
    if (scope && !existing.scope) existing.scope = scope;
    if (ownerUserId && (!existing.ownerUserId || existing.ownerUserId === 'default')) existing.ownerUserId = ownerUserId;
    if (searchSandboxId) existing.searchSandboxId = searchSandboxId;
    if (status === 'running') {
      existing.status = 'running';
      existing.interrupted = false;
    }
    existing.updatedAt = Math.max(existing.updatedAt || 0, ts);
  } else {
    const mergedIndices = mergeCompletedIndices([], null, completedZoneIndices);
    foldersMap.set(folderId, {
      id: folderId,
      title: makeFolderTitle(query, city, country),
      query: cleanLabel(normalizeCategory(query).value || query, 'Leads'),
      city: cleanLabel(normalizeLocation(city).value || city, 'City'),
      stateName: String(stateName || '').trim(),
      districtName: String(districtName || '').trim(),
      hqCity: String(hqCity || '').trim(),
      bounds: bounds || null,
      country: String(country || 'IN').toUpperCase(),
      isMaster: Boolean(isMaster),
      scope: scope || (isMaster ? 'district' : 'city'),
      zoneMode: zoneMode || '',
      ownerUserId: ownerUserId || 'default',
      searchSandboxId: searchSandboxId || (sessionId ? `sbx_${sessionId}` : ''),
      sessionIds: sessionId ? [sessionId] : [],
      runsMeta: {},
      status,
      interrupted: status === 'stopped',
      stopReason: '',
      totalZones: Math.max(1, Number(totalZones || 1)),
      completedZones: Math.max(mergedIndices.length, Number(completedZones || 0)),
      completedZoneIndices: mergedIndices,
      zonesSnapshot: sanitizeZonesSnapshot(zonesSnapshot),
      zoneStates: {},
      subcategoriesPlanned: planned,
      createdAt: ts,
      updatedAt: ts
    });
  }
  const f = foldersMap.get(folderId);
  if (sessionId) {
    sessionToFolder.set(sessionId, folderId);
    f.runsMeta = f.runsMeta || {};
    if (!f.runsMeta[sessionId]) {
      f.runsMeta[sessionId] = { sessionId, startedAt: ts, totalZones: Number(totalZones || 1), completedZones: Number(completedZones || 0) };
    }
  }
  summaryCache.delete(folderId);
  return f;
}

function backfillFromStore() {
  let changed = false;
  for (const sid of store.getSessionIds()) {
    if (!sid || sessionToFolder.has(sid)) continue;
    const leads = store.getVendorsBySession(sid);
    if (!leads.length) continue;
    const sample = leads[0] || {};
    const query = cleanLabel(sample.query || sample.category, 'Business Leads');
    const city = cleanLabel(sample.city || sample.locality, 'Target City');
    const country = String(sample.country || 'IN').toUpperCase();
    const fid = makeCanonicalFolderId(query, city, country);
    const ts = Number(sample.createdAt || sample.timestamp || Date.now());
    const zoneCount = Math.max(1, new Set(leads.map((l) => leadSublocLabel(l, city))).size);
    attachSessionToFolder({ folderId: fid, sessionId: sid, query, city, country, totalZones: zoneCount, completedZones: zoneCount, status: 'complete', ts });
    changed = true;
  }

  // Group orphan leads missing sessionId into canonical folder & bind into store index
  const orphanIds = new Map();
  const orphanMeta = new Map();
  for (const l of store.getAllVendors()) {
    if (l.sessionId) continue;
    const query = cleanLabel(l.query || l.category, 'Leads');
    const city = cleanLabel(l.city || l.locality, 'Global');
    const country = String(l.country || 'IN').toUpperCase();
    const sid = `legacy_${slugKey(query)}_${slugKey(city)}_${country.toLowerCase()}`;
    l.sessionId = sid;
    if (!orphanMeta.has(sid)) orphanMeta.set(sid, { query, city, country });
    if (!orphanIds.has(sid)) orphanIds.set(sid, []);
    if (l.id) orphanIds.get(sid).push(l.id);
  }
  for (const [sid, meta] of orphanMeta.entries()) {
    const ids = orphanIds.get(sid) || [];
    if (ids.length > 0 && typeof store.bindLeadsToSession === 'function') {
      store.bindLeadsToSession(sid, ids);
    }
    const fid = makeCanonicalFolderId(meta.query, meta.city, meta.country);
    attachSessionToFolder({ folderId: fid, sessionId: sid, ...meta, status: 'complete' });
    changed = true;
  }

  // Prune only structurally empty folder records (no runs attached). A folder
  // with a run that produced zero leads is still a real, resumable record.
  for (const [fid, f] of Array.from(foldersMap.entries())) {
    if (!Array.isArray(f.sessionIds) || f.sessionIds.length === 0) {
      foldersMap.delete(fid);
      summaryCache.delete(fid);
      changed = true;
    }
  }
  if (changed) scheduleSave(true);
}

function initFolderStore() {
  try {
    if (!fs.existsSync(DB_DIR)) fs.mkdirSync(DB_DIR, { recursive: true });
    try {
      for (const name of fs.readdirSync(DB_DIR)) {
        if (name.startsWith('scrape_folders.json.') && name.endsWith('.tmp')) {
          try { fs.unlinkSync(path.join(DB_DIR, name)); } catch (_) { }
        }
      }
    } catch (_) { }
    const loadedRecords = [];
    if (fs.existsSync(FOLDERS_FILE)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(FOLDERS_FILE, 'utf8'));
        if (Array.isArray(parsed?.folders)) loadedRecords.push(...parsed.folders);
      } catch (_) {}
    }
    const db = ensureFolderDb();
    if (db && stmtAllFolders) {
      try {
        for (const row of stmtAllFolders.all()) {
          try { loadedRecords.push(JSON.parse(row.data_json)); } catch (_) {}
        }
      } catch (_) {}
    }
    if (loadedRecords.length > 0) {
      const list = loadedRecords.sort((a, b) => Number(a?.updatedAt || a?.createdAt || 0) - Number(b?.updatedAt || b?.createdAt || 0));
      for (const f of list) {
        if (!f || !f.query) continue;
        // Keep run-scoped folder ids stable across restarts; only legacy records
        // without a usable id are re-keyed to the canonical query/city id.
        const fid = (f.id && String(f.id).startsWith('fld_'))
          ? String(f.id)
          : makeCanonicalFolderId(f.query, f.city, f.country);
        const sids = Array.isArray(f.sessionIds) && f.sessionIds.length ? f.sessionIds : (f.id && !f.id.startsWith('fld_') ? [f.id] : []);
        const totalZ = Number(f.totalZones || 0);
        const doneZ = Math.max(Number(f.completedZones || 0), Array.isArray(f.completedZoneIndices) ? f.completedZoneIndices.length : 0);
        const wasInterruptedRunning = f.status === 'running' && (totalZ <= 0 || doneZ < totalZ);
        const status = f.status === 'running' ? (wasInterruptedRunning ? 'stopped' : 'complete') : (f.status || 'complete');
        if (sids.length === 0) continue;
        for (const sid of sids) {
          const compact = isCompactServerProfile();
          const restored = attachSessionToFolder({
            folderId: fid, sessionId: sid, query: f.query, city: f.city, country: f.country,
            stateName: f.stateName || '', districtName: f.districtName || '', hqCity: f.hqCity || '', bounds: f.bounds || null,
            totalZones: f.totalZones, completedZones: doneZ,
            completedZoneIndices: f.completedZoneIndices, zonesSnapshot: compact && status !== 'running' ? null : f.zonesSnapshot,
            zoneMode: f.zoneMode || '',
            subcategoriesPlanned: f.subcategoriesPlanned,
            isMaster: Boolean(f.isMaster), scope: f.scope || '',
            ownerUserId: f.ownerUserId || 'default',
            searchSandboxId: f.searchSandboxId || '',
            status, ts: f.updatedAt || f.createdAt || Date.now()
          });
          if (compact && status !== 'running' && Array.isArray(f.zonesSnapshot) && f.zonesSnapshot.length > 0) {
            persistZonesSnapshotSql(fid, f.zonesSnapshot);
            if (restored) restored.hasZonesSnapshot = true;
          }
          if (restored && wasInterruptedRunning) {
            restored.interrupted = true;
            restored.stopReason = 'server_restarted';
          }
          if (restored && f.runsMeta && typeof f.runsMeta === 'object') {
            restored.runsMeta = { ...(restored.runsMeta || {}), ...f.runsMeta };
          }
          if (restored && f.userArchived) {
            restored.userArchived = true;
            restored.archivedAt = f.archivedAt || f.updatedAt || Date.now();
          }
        }
      }
    }
  } catch (_) { }

  backfillFromStore();
  scheduleSave(true);
  const lastInvalidated = new Map();
  store.registerChangeListener((sessionIds) => {
    const now = Date.now();
    for (const sid of sessionIds) {
      const fid = sessionToFolder.get(sid) || sid;
      if (!fid) continue;
      const folder = foldersMap.get(fid);
      const prev = lastInvalidated.get(fid) || 0;
      if (!folder || folder.status !== 'running' || (now - prev) >= 2000) {
        summaryCache.delete(fid);
        lastInvalidated.set(fid, now);
      }
    }
  });
}

function startFolder({ sessionId, query, city, stateName = '', districtName = '', hqCity = '', bounds = null, country, totalZones = 1, completedZones = 0, completedZoneIndices = null, zonesSnapshot = null, zoneMode = '', subcategoriesPlanned = [], isMaster = false, scope = '', ownerUserId = 'default', searchSandboxId = '', folderId = '' }) {
  if (!sessionId) return null;
  // One folder per search run unless the caller explicitly resumes an existing folder.
  const fid = folderId || makeCanonicalFolderId(query, city, country, ownerUserId, sessionId);
  const folder = attachSessionToFolder({
    folderId: fid, sessionId, query, city, stateName, districtName, hqCity, bounds, country, totalZones, completedZones, completedZoneIndices, zonesSnapshot, zoneMode, subcategoriesPlanned, isMaster, scope, ownerUserId, searchSandboxId, status: 'running', ts: Date.now()
  });
  scheduleSave(true);
  return folder;
}

const ZONE_LEASE_TTL_MS = Math.max(10000, Number(process.env.ZONE_LEASE_TTL_MS || 90000));

function ensureZoneStates(folder) {
  if (!folder) return {};
  if (!folder.zoneStates || typeof folder.zoneStates !== 'object' || Array.isArray(folder.zoneStates)) {
    folder.zoneStates = {};
  }
  return folder.zoneStates;
}

function leaseZone(sessionIdOrFolderId, zoneIndex, now = Date.now()) {
  const folder = resolveFolder(sessionIdOrFolderId);
  const idx = Number(zoneIndex);
  if (!folder || !Number.isInteger(idx) || idx < 0) return null;
  const states = ensureZoneStates(folder);
  const cur = states[idx];
  if (cur?.status === 'completed') return cur;
  states[idx] = { status: 'in_progress', leasedAt: Number(now) || Date.now() };
  folder.updatedAt = Date.now();
  return states[idx];
}

function markZoneStatus(sessionIdOrFolderId, zoneIndex, status = 'completed', now = Date.now(), meta = null) {
  const folder = resolveFolder(sessionIdOrFolderId);
  const idx = Number(zoneIndex);
  if (!folder || !Number.isInteger(idx) || idx < 0) return null;
  const states = ensureZoneStates(folder);
  const prev = states[idx] || {};
  const validStatus = ['pending', 'in_progress', 'completed', 'failed', 'retry_backoff'].includes(status) ? status : 'pending';
  states[idx] = {
    ...prev,
    status: validStatus,
    leasedAt: validStatus === 'in_progress' ? (Number(now) || Date.now()) : 0,
    ...(meta && typeof meta === 'object' ? {
      retryCount: Number(meta.retryCount ?? prev.retryCount ?? 0),
      hitCount: Number.isFinite(Number(meta.hitCount)) ? Number(meta.hitCount) : prev.hitCount,
      errorCode: meta.errorCode ? String(meta.errorCode) : prev.errorCode,
      h3Cell: meta.h3Cell || prev.h3Cell || undefined,
      tileDepth: Number.isFinite(Number(meta.tileDepth)) ? Number(meta.tileDepth) : prev.tileDepth,
      isTier1Hub: meta.isTier1Hub !== undefined ? Boolean(meta.isTier1Hub) : prev.isTier1Hub,
      anomalyFlag: meta.anomalyFlag !== undefined ? Boolean(meta.anomalyFlag) : prev.anomalyFlag
    } : {})
  };
  if (validStatus === 'completed') {
    folder.completedZoneIndices = mergeCompletedIndices(folder.completedZoneIndices, idx);
    folder.completedZones = Math.max(folder.completedZones || 0, folder.completedZoneIndices.length);
  }
  folder.updatedAt = Date.now();
  summaryCache.delete(folder.id);
  return states[idx];
}

function releaseInProgressZones(sessionIdOrFolderId, { includeExpiredBeforeMs = 0 } = {}) {
  const folder = resolveFolder(sessionIdOrFolderId);
  if (!folder) return 0;
  const states = ensureZoneStates(folder);
  let released = 0;
  for (const [key, entry] of Object.entries(states)) {
    if (!entry || entry.status !== 'in_progress') continue;
    if (includeExpiredBeforeMs > 0 && Number(entry.leasedAt || 0) > includeExpiredBeforeMs) continue;
    states[key] = { status: 'pending', leasedAt: 0 };
    released += 1;
  }
  if (released > 0) {
    folder.updatedAt = Date.now();
    summaryCache.delete(folder.id);
    scheduleSave(false);
  }
  return released;
}

function reclaimExpiredZoneLeases(sessionIdOrFolderId, ttlMs = ZONE_LEASE_TTL_MS, now = Date.now()) {
  return releaseInProgressZones(sessionIdOrFolderId, {
    includeExpiredBeforeMs: (Number(now) || Date.now()) - Math.max(1000, Number(ttlMs) || ZONE_LEASE_TTL_MS)
  });
}

function getZoneLeaseState(sessionIdOrFolderId, zoneIndex) {
  const folder = resolveFolder(sessionIdOrFolderId);
  const idx = Number(zoneIndex);
  if (!folder || !Number.isInteger(idx) || idx < 0) return { status: 'pending', leasedAt: 0 };
  const states = ensureZoneStates(folder);
  if (Array.isArray(folder.completedZoneIndices) && folder.completedZoneIndices.includes(idx)) {
    return { status: 'completed', leasedAt: 0 };
  }
  return states[idx] || { status: 'pending', leasedAt: 0 };
}

function getPendingAndFailedZoneIndices(sessionIdOrFolderId, { totalZones = 0, ttlMs = ZONE_LEASE_TTL_MS, now = Date.now() } = {}) {
  const folder = resolveFolder(sessionIdOrFolderId);
  if (!folder) return [];
  reclaimExpiredZoneLeases(folder.id, ttlMs, now);
  const states = ensureZoneStates(folder);
  const doneSet = new Set(Array.isArray(folder.completedZoneIndices) ? folder.completedZoneIndices.map(Number).filter((n) => Number.isInteger(n) && n >= 0) : []);
  const total = Math.max(Number(totalZones || 0), Number(folder.totalZones || 0), Array.isArray(folder.zonesSnapshot) ? folder.zonesSnapshot.length : 0);
  const pending = [];
  for (let i = 0; i < total; i += 1) {
    if (doneSet.has(i)) continue;
    const st = states[i]?.status || 'pending';
    if (st === 'pending' || st === 'failed') pending.push(i);
  }
  return pending;
}

function updateFolderProgress(sessionIdOrFolderId, { completedZones, completedZoneIndex = null, completedZoneIndices = null, failedZoneIndices = null, resetCompletedIndices = false, status, totalZones, stopReason = '', zonesSnapshot = null, zoneMode = '' } = {}) {
  const folder = resolveFolder(sessionIdOrFolderId);
  if (!folder) return null;
  const runSid = folder.runsMeta?.[sessionIdOrFolderId]
    ? sessionIdOrFolderId
    : (Array.isArray(folder.sessionIds) && folder.sessionIds.length ? folder.sessionIds[folder.sessionIds.length - 1] : null);
  const states = ensureZoneStates(folder);
  folder.completedZoneIndices = resetCompletedIndices && Array.isArray(completedZoneIndices)
    ? mergeCompletedIndices([], completedZoneIndex, completedZoneIndices)
    : mergeCompletedIndices(folder.completedZoneIndices, completedZoneIndex, completedZoneIndices);
  for (const idx of folder.completedZoneIndices) {
    states[idx] = { status: 'completed', leasedAt: 0 };
  }
  if (Array.isArray(failedZoneIndices)) {
    for (const rawFailIdx of failedZoneIndices) {
      const fIdx = Number(rawFailIdx);
      if (Number.isInteger(fIdx) && fIdx >= 0 && !folder.completedZoneIndices.includes(fIdx)) {
        states[fIdx] = { status: 'failed', leasedAt: 0 };
      }
    }
  }
  const effectiveDone = resetCompletedIndices
    ? folder.completedZoneIndices.length
    : Math.max(folder.completedZones || 0, folder.completedZoneIndices.length, Number.isFinite(completedZones) ? Number(completedZones) : 0);
  if (runSid && folder.runsMeta?.[runSid]) {
    folder.runsMeta[runSid].completedZones = effectiveDone;
  }
  folder.completedZones = effectiveDone;
  if (Number.isFinite(totalZones)) folder.totalZones = Math.max(folder.totalZones || 1, Number(totalZones));
  if (Array.isArray(zonesSnapshot) && zonesSnapshot.length > 0) folder.zonesSnapshot = sanitizeZonesSnapshot(zonesSnapshot);
  if (zoneMode) folder.zoneMode = zoneMode;
  if (status) {
    folder.status = status;
    folder.interrupted = status === 'stopped' || status === 'error';
    if (status === 'stopped' || status === 'error' || status === 'complete' || status === 'completed') {
      releaseInProgressZones(folder.id);
    }
  }
  if (stopReason) folder.stopReason = String(stopReason);
  folder.updatedAt = Date.now();
  summaryCache.delete(folder.id);
  scheduleSave(status === 'complete' || status === 'completed' || status === 'stopped' || status === 'error');
  return folder;
}

function matchesSegment(l, segment) {
  if (!segment || segment === 'all') return true;
  if (segment === 'mobile') return hasMobile(l);
  if (segment === 'whatsapp') return hasWhatsapp(l);
  if (segment === 'email') return hasEmail(l);
  if (segment === 'website') return Boolean(l?.website);
  if (segment === 'no_website') return !l?.website;
  return true;
}

function buildTreeBuckets(folder, leads, { subcategory = '', sublocation = '', segment = '', runSessionId = '' } = {}) {
  const subcatFilter = slugKey(subcategory);
  const sublocFilter = slugKey(sublocation);

  let filtered = leads;
  if (subcategory) filtered = filtered.filter((l) => slugKey(leadSubcatLabel(l, folder.query)) === subcatFilter);
  if (sublocation) filtered = filtered.filter((l) => slugKey(leadSublocLabel(l, folder.city)) === sublocFilter);
  if (segment) filtered = filtered.filter((l) => matchesSegment(l, segment));
  if (runSessionId) filtered = filtered.filter((l) => l.sessionId === runSessionId || (Array.isArray(l.sessionIds) && l.sessionIds.includes(runSessionId)));

  const subcats = new Map();
  for (const planned of folder.subcategoriesPlanned || []) {
    const label = titleCase(cleanLabel(planned, ''));
    const k = slugKey(label);
    if (label && !subcats.has(k)) subcats.set(k, { key: k, name: label, leadCount: 0, mobileCount: 0, whatsappCount: 0, emailCount: 0 });
  }
  for (const l of (sublocation ? leads.filter((x) => slugKey(leadSublocLabel(x, folder.city)) === sublocFilter) : leads)) {
    const label = leadSubcatLabel(l, folder.query);
    const k = slugKey(label);
    const b = subcats.get(k) || { key: k, name: label, leadCount: 0, mobileCount: 0, whatsappCount: 0, emailCount: 0 };
    b.leadCount += 1;
    if (hasMobile(l)) b.mobileCount += 1;
    if (hasWhatsapp(l)) b.whatsappCount += 1;
    if (hasEmail(l)) b.emailCount += 1;
    subcats.set(k, b);
  }

  const sublocs = new Map();
  for (const l of (subcategory ? leads.filter((x) => slugKey(leadSubcatLabel(x, folder.query)) === subcatFilter) : leads)) {
    const label = leadSublocLabel(l, folder.city);
    const k = slugKey(label);
    const b = sublocs.get(k) || { key: k, name: label, leadCount: 0, mobileCount: 0, whatsappCount: 0, emailCount: 0 };
    b.leadCount += 1;
    if (hasMobile(l)) b.mobileCount += 1;
    if (hasWhatsapp(l)) b.whatsappCount += 1;
    if (hasEmail(l)) b.emailCount += 1;
    sublocs.set(k, b);
  }

  const segments = [
    { key: 'mobile', name: 'Direct Mobiles', leadCount: leads.filter((l) => hasMobile(l)).length },
    { key: 'whatsapp', name: 'WhatsApp Ready', leadCount: leads.filter((l) => hasWhatsapp(l)).length },
    { key: 'email', name: 'Verified Emails', leadCount: leads.filter((l) => hasEmail(l)).length },
    { key: 'website', name: 'Official Websites', leadCount: leads.filter((l) => Boolean(l?.website)).length },
    { key: 'no_website', name: 'No Website (Prospects)', leadCount: leads.filter((l) => !l?.website).length }
  ];

  const runs = (folder.sessionIds || []).map((sid, idx) => {
    const runLeads = store.getVendorsBySession(sid);
    const meta = folder.runsMeta?.[sid] || {};
    return {
      key: sid,
      name: `Sweep Run #${idx + 1}`,
      sessionId: sid,
      startedAt: meta.startedAt || folder.createdAt,
      leadCount: runLeads.length,
      mobileCount: runLeads.filter((l) => hasMobile(l)).length,
      whatsappCount: runLeads.filter((l) => hasWhatsapp(l)).length
    };
  }).filter((r) => r.leadCount > 0 || folder.status === 'running').reverse();

  const sortBuckets = (m) => Array.from(m.values()).sort((a, b) => b.leadCount - a.leadCount || a.name.localeCompare(b.name));
  return { filteredLeads: filtered, subcategories: sortBuckets(subcats), sublocations: sortBuckets(sublocs), segments, runs };
}

function getFilteredFolderLeads(folder) {
  const raw = store.getVendorsBySessionIds(folder?.sessionIds || []);
  if (!raw.length) return raw;
  let crossSectorRejectRe = null;
  if (folder?.query) {
    try {
      const { classifyQuery } = require('./taxonomy/classifier');
      const spec = classifyQuery(folder.query, folder.country || 'IN');
      // Scrub obvious cross-sector contamination (e.g. Eye Hospital inside Photographers)
      // without destructively hiding saved same-sector healthcare leads inside Hospitals folders.
      if (spec?.rejectRe instanceof RegExp && spec.intentType !== 'healthcare') {
        crossSectorRejectRe = spec.rejectRe;
      }
    } catch (_) {}
  }
  const filtered = raw.filter((l) => {
    if (!l || (!l.name && !l.title)) return false;
    if (crossSectorRejectRe) {
      const hay = `${l.name || l.title || ''} ${l.category || ''} ${l.matchedSubcategory || ''}`;
      if (crossSectorRejectRe.test(hay)) return false;
    }
    return true;
  });
  try {
    const { compareBestLeads } = require('./services/goldenMerger');
    filtered.sort(compareBestLeads);
  } catch (_) {}
  return filtered;
}

function summarizeFolder(folder) {
  if (!folder) return null;
  if (summaryCache.has(folder.id)) return summaryCache.get(folder.id);

  const leads = getFilteredFolderLeads(folder);
  const tree = buildTreeBuckets(folder, leads);
  let mobileCount = 0; let whatsappCount = 0; let emailCount = 0;
  for (const l of leads) {
    if (hasMobile(l)) mobileCount += 1;
    if (hasWhatsapp(l)) whatsappCount += 1;
    if (hasEmail(l)) emailCount += 1;
  }

  const summary = {
    ...folder,
    totalLeads: leads.length,
    leadCount: leads.length,
    count: leads.length,
    phoneCount: mobileCount,
    mobileCount,
    whatsappCount,
    emailCount,
    subcategoriesCount: tree.subcategories.length,
    sublocationsCount: tree.sublocations.length,
    runsCount: tree.runs.length,
    subcategories: tree.subcategories,
    sublocations: tree.sublocations,
    segments: tree.segments,
    runs: tree.runs
  };
  summaryCache.set(folder.id, summary);
  if (summaryCache.size > 400) {
    const oldest = summaryCache.keys().next().value;
    if (oldest) summaryCache.delete(oldest);
  }
  return summary;
}

/**
 * Ultra-fast metadata-only folder listing (<50ms, <15KB JSON).
 * Never deserializes raw lead blobs from SQLite; reads pre-maintained counters
 * directly from indexed folders_state rows.
 */
function listFoldersMeta(viewerUserId = null, isAdmin = false) {
  const uid = String(viewerUserId || '').trim();
  const db = ensureFolderDb();
  if (db) {
    try {
      const rows = (isAdmin || isLocalDevEnv())
        ? db.prepare(`
            SELECT folder_id, data_json, owner_user_id, user_archived, status, is_master,
                   lead_count, mobile_count, whatsapp_count, email_count, updated_at
            FROM folders_state
            WHERE user_archived = 0
            ORDER BY updated_at DESC
          `).all()
        : db.prepare(`
            SELECT folder_id, data_json, owner_user_id, user_archived, status, is_master,
                   lead_count, mobile_count, whatsapp_count, email_count, updated_at
            FROM folders_state
            WHERE user_archived = 0 AND owner_user_id = ?
            ORDER BY updated_at DESC
          `).all(uid);
      if (rows.length > 0) {
        const out = [];
        for (const row of rows) {
          let parsed = null;
          try { parsed = JSON.parse(row.data_json); } catch (_) { continue; }
          if (!parsed || parsed.userArchived) continue;
          if (!canAccessFolder(parsed, uid, isAdmin)) continue;
          let totalLeads = Math.max(Number(row.lead_count || 0), Number(parsed.totalLeads || parsed.leadCount || 0));
          let mobileCount = Math.max(Number(row.mobile_count || 0), Number(parsed.mobileCount || 0));
          let whatsappCount = Math.max(Number(row.whatsapp_count || 0), Number(parsed.whatsappCount || 0));
          let emailCount = Math.max(Number(row.email_count || 0), Number(parsed.emailCount || 0));
          // One-time lazy backfill for pre-migration legacy folders where lead_count defaulted to 0
          if (totalLeads === 0 && Array.isArray(parsed.sessionIds) && parsed.sessionIds.length > 0) {
            const storeCount = Number(store.getSessionLeadCount?.(parsed.sessionIds) || 0);
            if (storeCount > 0) {
              const liveSummary = summarizeFolder(foldersMap.get(parsed.id) || parsed);
              if (liveSummary) {
                totalLeads = Number(liveSummary.totalLeads || storeCount);
                mobileCount = Number(liveSummary.mobileCount || 0);
                whatsappCount = Number(liveSummary.whatsappCount || 0);
                emailCount = Number(liveSummary.emailCount || 0);
                try {
                  db.prepare(`
                    UPDATE folders_state
                    SET lead_count = ?, mobile_count = ?, whatsapp_count = ?, email_count = ?
                    WHERE folder_id = ?
                  `).run(totalLeads, mobileCount, whatsappCount, emailCount, String(parsed.id));
                } catch (_) {}
              }
            }
          }
          if (!(totalLeads > 0 || parsed.status === 'running' || (parsed.status === 'stopped' && Number(parsed.totalZones || 0) > 1))) {
            continue;
          }
          out.push({
            id: parsed.id,
            title: parsed.title,
            query: parsed.query,
            city: parsed.city,
            stateName: parsed.stateName || '',
            districtName: parsed.districtName || '',
            country: parsed.country || 'IN',
            isMaster: Boolean(parsed.isMaster),
            scope: parsed.scope || (parsed.isMaster ? 'district' : 'city'),
            zoneMode: parsed.zoneMode || '',
            ownerUserId: parsed.ownerUserId || 'default',
            status: parsed.status || 'complete',
            interrupted: Boolean(parsed.interrupted),
            stopReason: parsed.stopReason || '',
            totalZones: Number(parsed.totalZones || 1),
            completedZones: Number(parsed.completedZones || 0),
            completedZoneIndices: Array.isArray(parsed.completedZoneIndices) ? parsed.completedZoneIndices : [],
            sessionIds: Array.isArray(parsed.sessionIds) ? parsed.sessionIds : [],
            totalLeads,
            leadCount: totalLeads,
            count: totalLeads,
            phoneCount: mobileCount,
            mobileCount,
            whatsappCount,
            emailCount,
            createdAt: Number(parsed.createdAt || parsed.updatedAt || 0),
            updatedAt: Number(row.updated_at || parsed.updatedAt || 0)
          });
        }
        return out;
      }
    } catch (_) {}
  }
  return listFolders(viewerUserId, isAdmin).map((f) => {
    const copy = { ...f };
    delete copy.zonesSnapshot;
    delete copy.zoneStates;
    delete copy.subcategories;
    delete copy.sublocations;
    delete copy.segments;
    delete copy.runs;
    return copy;
  });
}

function reloadFromDisk() {
  try {
    const db = ensureFolderDb();
    if (!db || !stmtAllFolders) return 0;
    const rows = stmtAllFolders.all();
    let loaded = 0;
    for (const r of rows) {
      try {
        const f = JSON.parse(r.data_json);
        if (!f || !f.id) continue;
        foldersMap.set(f.id, f);
        if (Array.isArray(f.sessionIds)) {
          for (const sid of f.sessionIds) sessionToFolder.set(sid, f.id);
        }
        loaded += 1;
      } catch (_) {}
    }
    summaryCache.clear();
    return loaded;
  } catch (_) {
    return 0;
  }
}

let lastDiskStamp = '';

function reloadFromDiskIfChanged() {
  try {
    const db = ensureFolderDb();
    if (!db) return 0;
    const row = db.prepare('SELECT COALESCE(MAX(updated_at), 0) AS m, COUNT(*) AS c, COALESCE(SUM(lead_count), 0) AS s FROM folders_state').get();
    const stamp = `${row?.m || 0}:${row?.c || 0}:${row?.s || 0}`;
    if (stamp === lastDiskStamp && foldersMap.size > 0) return 0;
    lastDiskStamp = stamp;
    return reloadFromDisk();
  } catch (_) {
    return 0;
  }
}

function getFolderFastStamp(idOrSession) {
  try {
    const db = ensureFolderDb();
    const fid = String(idOrSession || '').trim();
    if (db && fid) {
      const row = db.prepare('SELECT folder_id, owner_user_id, status, lead_count, updated_at, user_archived FROM folders_state WHERE folder_id = ?').get(fid);
      if (row) {
        return {
          id: row.folder_id,
          ownerUserId: row.owner_user_id || 'default',
          status: row.status || 'complete',
          leadCount: Number(row.lead_count || 0),
          updatedAt: Number(row.updated_at || 0),
          userArchived: Boolean(row.user_archived)
        };
      }
    }
  } catch (_) {}
  const f = resolveFolder(idOrSession);
  if (!f) return null;
  return {
    id: f.id,
    ownerUserId: f.ownerUserId || 'default',
    status: f.status || 'complete',
    leadCount: Number(f.totalLeads || f.leadCount || 0),
    updatedAt: Number(f.updatedAt || 0),
    userArchived: Boolean(f.userArchived)
  };
}

function isLocalDevEnv() {
  return process.env.NODE_ENV !== 'production'
    && process.env.ENFORCE_LOCAL_AUTH !== '1';
}

function canAccessFolder(folder, viewerUserId = null, isAdmin = false) {
  if (!folder) return false;
  if (isAdmin) return true;
  // Localhost/dev: fully open — every scraped folder & lead is visible to any user.
  // Deployment: strict ownership — only the logged-in user who scraped it (or an admin).
  if (isLocalDevEnv()) return true;
  const uid = String(viewerUserId || '').trim();
  if (!uid || uid === 'default' || uid === '__unowned__') return false;
  const folderOwner = String(folder.ownerUserId || '').trim();
  if (!folderOwner || folderOwner === 'default') return false;
  return folderOwner === uid;
}

function canAccessFolderById(idOrSession, viewerUserId = null, isAdmin = false) {
  return canAccessFolder(resolveFolder(idOrSession), viewerUserId, isAdmin);
}

function listFolders(viewerUserId = null, isAdmin = false) {
  backfillFromStore();
  const uid = String(viewerUserId || '').trim();
  return Array.from(foldersMap.values())
    .filter((f) => !f.userArchived)
    .filter((f) => canAccessFolder(f, uid, isAdmin))
    .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))
    .map(summarizeFolder)
    .filter((f) => f && (f.totalLeads > 0 || f.status === 'running' || (f.status === 'stopped' && Number(f.totalZones || 0) > 1)));
}

function listAllFoldersForAdmin() {
  backfillFromStore();
  return Array.from(foldersMap.values())
    .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))
    .map((f) => {
      const summary = summarizeFolder(f);
      return summary ? { ...summary, userArchived: Boolean(f.userArchived) } : null;
    })
    .filter(Boolean);
}

function getFolderMeta(idOrSession) {
  const folder = resolveFolder(idOrSession);
  if (!folder) return null;
  const summary = summarizeFolder(folder);
  if (!summary) return null;
  if ((!Array.isArray(summary.zonesSnapshot) || summary.zonesSnapshot.length === 0) && typeof getFolderZonesSnapshot === 'function') {
    const snaps = getFolderZonesSnapshot(folder.id);
    if (Array.isArray(snaps) && snaps.length > 0) summary.zonesSnapshot = snaps;
  }
  return summary;
}

function getFolderDetail(idOrSession, filters = {}) {
  const folder = resolveFolder(idOrSession);
  if (!folder) return null;
  const leads = getFilteredFolderLeads(folder);
  const tree = buildTreeBuckets(folder, leads, filters);
  return {
    folder: summarizeFolder(folder),
    activeFilter: {
      subcategory: filters.subcategory || null,
      sublocation: filters.sublocation || null,
      segment: filters.segment || null,
      runSessionId: filters.runSessionId || null
    },
    subcategories: tree.subcategories,
    sublocations: tree.sublocations,
    segments: tree.segments,
    runs: tree.runs,
    leads: tree.filteredLeads
  };
}

function deleteFolder(idOrSession) {
  const folder = resolveFolder(idOrSession);
  if (!folder) return null;
  const meta = {
    deleted: true,
    folderId: folder.id,
    query: folder.query,
    city: folder.city,
    country: folder.country,
    sessionIds: [...(folder.sessionIds || [])]
  };
  // Hide from Client/Master cockpit & replay immediately, retain metadata for Admin vault unless purged
  folder.userArchived = true;
  folder.archivedAt = Date.now();
  folder.status = 'archived';
  for (const sid of meta.sessionIds) {
    store.deleteSession(sid);
  }
  summaryCache.delete(folder.id);
  try {
    const db = ensureFolderDb();
    if (db) {
      db.prepare('UPDATE folders_state SET user_archived = 1, status = ?, updated_at = ? WHERE id = ?')
        .run('archived', Number(folder.archivedAt || Date.now()), String(folder.id));
    }
  } catch (_) {}
  scheduleSave(false);
  try { require('./services/redisScheduler').invalidateFolderListCache?.(folder.ownerUserId || '').catch(() => {}); } catch (_) {}
  return meta;
}

function deleteAllFoldersForOwner(ownerUserId = null, isAdmin = false) {
  const deletedFolderIds = [];
  const deletedSessions = [];
  for (const folder of foldersMap.values()) {
    if (!folder || folder.userArchived) continue;
    if (!canAccessFolder(folder, ownerUserId, isAdmin)) continue;
    folder.userArchived = true;
    folder.archivedAt = Date.now();
    folder.status = 'archived';
    deletedFolderIds.push(folder.id);
    for (const sid of (folder.sessionIds || [])) {
      store.deleteSession(sid);
      deletedSessions.push(sid);
    }
    summaryCache.delete(folder.id);
    try {
      const db = ensureFolderDb();
      if (db) db.prepare('DELETE FROM folder_zones WHERE folder_id = ?').run(String(folder.id));
    } catch (_) {}
  }
  if (deletedFolderIds.length > 0) scheduleSave(false);
  try { require('./services/redisScheduler').invalidateFolderListCache?.(isAdmin ? '' : String(ownerUserId || '')).catch(() => {}); } catch (_) {}
  return { deletedCount: deletedFolderIds.length, deletedFolderIds, sessionIds: deletedSessions };
}

function purgeFoldersByQuery(rawQuery, { forcePermanentDelete = false } = {}) {
  if (!forcePermanentDelete && process.env.ALLOW_DESTRUCTIVE_PURGE !== '1') return 0;
  const qTarget = String(rawQuery || '').trim().toLowerCase();
  if (!qTarget) return 0;
  let removed = 0;
  for (const [fid, f] of Array.from(foldersMap.entries())) {
    const fq = String(f?.query || '').trim().toLowerCase();
    if (fq === qTarget || fq.includes(qTarget) || fid.includes(slugKey(qTarget))) {
      for (const sid of f.sessionIds || []) sessionToFolder.delete(sid);
      summaryCache.delete(fid);
      foldersMap.delete(fid);
      removed += 1;
    }
  }
  if (removed > 0) flushToDisk();
  return removed;
}

function resetAllFolders({ forcePermanentDelete = false } = {}) {
  if (!forcePermanentDelete && process.env.NODE_ENV === 'production') return;
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  foldersMap.clear();
  sessionToFolder.clear();
  summaryCache.clear();
  lastDiskStamp = '';
  try { if (fs.existsSync(FOLDERS_FILE)) fs.unlinkSync(FOLDERS_FILE); } catch (_) { }
  try {
    const db = ensureFolderDb();
    if (db) {
      db.exec('DELETE FROM folders_state; DELETE FROM folder_zones;');
      try { db.pragma('wal_checkpoint(TRUNCATE)'); } catch (_) {}
    }
  } catch (_) {}
}

function listRestartInterruptedFolders() {
  return Array.from(foldersMap.values())
    .filter((f) => {
      if (!f || f.userArchived || f.status === 'complete' || f.status === 'completed') return false;
      const done = Math.max(Number(f.completedZones || 0), Array.isArray(f.completedZoneIndices) ? f.completedZoneIndices.length : 0);
      const total = Math.max(1, Number(f.totalZones || 1));
      return f.stopReason === 'server_restarted' && done < total;
    })
    .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
}

function findInterruptedMatchingFolder({ query, city, country = 'IN', ownerUserId = 'default', isMaster = false, maxAgeMs = 24 * 3600 * 1000 } = {}) {
  const qNorm = cleanLabel(normalizeCategory(query || '').value || query, '').toLowerCase();
  const cNorm = cleanLabel(normalizeLocation(city || '').value || city, '').toLowerCase();
  const cc = String(country || 'IN').toUpperCase();
  const own = String(ownerUserId || 'default');
  if (!qNorm || !cNorm) return null;
  const now = Date.now();
  return Array.from(foldersMap.values())
    .filter((f) => {
      if (!f || f.userArchived || f.status === 'complete' || f.status === 'completed') return false;
      if (Boolean(f.isMaster) !== Boolean(isMaster)) return false;
      if (String(f.country || 'IN').toUpperCase() !== cc) return false;
      if (String(f.ownerUserId || 'default') !== own) return false;
      if (now - Number(f.updatedAt || f.createdAt || 0) > maxAgeMs) return false;
      if (f.stopReason !== 'server_restarted' && f.stopReason !== 'partial_interrupted') return false;
      const done = Math.max(Number(f.completedZones || 0), Array.isArray(f.completedZoneIndices) ? f.completedZoneIndices.length : 0);
      const total = Math.max(1, Number(f.totalZones || 1));
      if (done >= total) return false;
      return String(f.query || '').toLowerCase() === qNorm && String(f.city || '').toLowerCase() === cNorm;
    })
    .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0))[0] || null;
}

function firstUncompletedZoneIndex(folder) {
  const total = Math.max(1, Number(folder?.totalZones || folder?.zonesSnapshot?.length || 1));
  const indices = Array.isArray(folder?.completedZoneIndices) ? folder.completedZoneIndices : [];
  if (indices.length > 0) {
    const doneSet = new Set(indices.filter((n) => Number.isInteger(n) && n >= 0 && n < total));
    for (let i = 0; i < total; i++) {
      if (!doneSet.has(i)) return i;
    }
    return 0;
  }
  return Math.min(Math.max(0, Number(folder?.completedZones || 0)), Math.max(0, total - 1));
}

function restoreFolderSnapshot(payload = {}, ownerUserId = 'default') {
  const f = payload?.folder || payload || {};
  const fid = String(f.folderId || f.id || '').trim();
  const query = cleanLabel(f.query, 'Leads');
  const city = cleanLabel(f.city, 'Target City');
  const country = String(f.country || 'IN').toUpperCase();
  const sid = String(f.sessionId || (Array.isArray(f.sessionIds) && f.sessionIds[0]) || `restored_${Date.now().toString(36)}`).trim();
  const zonesSnap = Array.isArray(f.zonesSnapshot) ? f.zonesSnapshot : (Array.isArray(f.zones) ? f.zones : []);
  const doneIndices = Array.isArray(f.completedZoneIndices)
    ? f.completedZoneIndices.map(Number).filter((n) => Number.isInteger(n) && n >= 0)
    : [];
  const restored = startFolder({
    folderId: fid.startsWith('fld_') ? fid : makeCanonicalFolderId(query, city, country, ownerUserId, sid),
    sessionId: sid,
    query,
    city,
    country,
    totalZones: Math.max(1, Number(f.totalZones || zonesSnap.length || 1)),
    completedZones: Math.max(doneIndices.length, Number(f.completedZones || 0)),
    completedZoneIndices: doneIndices,
    zonesSnapshot: zonesSnap,
    zoneMode: f.zoneMode || 'all',
    subcategoriesPlanned: Array.isArray(f.subcategoriesPlanned) ? f.subcategoriesPlanned : [query],
    isMaster: Boolean(f.isMaster),
    scope: f.scope || (f.isMaster ? 'district' : 'city'),
    ownerUserId: String(ownerUserId || 'default'),
    status: doneIndices.length >= Math.max(1, zonesSnap.length) ? 'complete' : 'stopped'
  });
  scheduleSave(true);
  return { folder: restored, sessionId: sid };
}

initFolderStore();

function getFailedTier1HubIndices(sessionIdOrFolderId) {
  const folder = resolveFolder(sessionIdOrFolderId);
  if (!folder) return [];
  const states = ensureZoneStates(folder);
  const zones = Array.isArray(folder.zonesSnapshot) ? folder.zonesSnapshot : [];
  const out = [];
  for (const [k, st] of Object.entries(states)) {
    const idx = Number(k);
    if (!Number.isInteger(idx) || idx < 0) continue;
    const z = zones[idx];
    const isHub = Boolean(st?.isTier1Hub || Number(z?.hubTier) === 1 || z?.source === 'curated');
    if (isHub && (st?.status === 'failed' || st?.status === 'retry_backoff' || st?.anomalyFlag)) {
      out.push(idx);
    }
  }
  return out.sort((a, b) => a - b);
}

function getAdminJobTelemetry(sessionIdOrFolderId) {
  const folder = resolveFolder(sessionIdOrFolderId);
  if (!folder) return null;
  const states = ensureZoneStates(folder);
  const zones = Array.isArray(folder.zonesSnapshot) ? folder.zonesSnapshot : [];
  const tiles = Object.entries(states).map(([k, st]) => {
    const idx = Number(k);
    const z = zones[idx] || {};
    return {
      zoneIndex: idx,
      name: z.name || `Zone ${idx + 1}`,
      corridor: z.corridor || '',
      hubTier: z.hubTier || null,
      h3Cell: st?.h3Cell || z.h3Cell || z.internalTileId || null,
      tileDepth: Number(st?.tileDepth ?? z.tileDepth ?? 0),
      status: st?.status || 'pending',
      retryCount: Number(st?.retryCount || 0),
      hitCount: Number.isFinite(Number(st?.hitCount)) ? Number(st.hitCount) : null,
      errorCode: st?.errorCode || null,
      anomalyFlag: Boolean(st?.anomalyFlag)
    };
  });
  return {
    folderId: folder.id,
    city: folder.city,
    country: folder.country,
    status: folder.status,
    totalZones: folder.totalZones,
    completedZones: folder.completedZones,
    failedHubIndices: getFailedTier1HubIndices(folder.id),
    tiles
  };
}

module.exports = {
  resolveFolder,
  startFolder,
  restoreFolderSnapshot,
  updateFolderProgress,
  firstUncompletedZoneIndex,
  listRestartInterruptedFolders,
  findInterruptedMatchingFolder,
  scheduleSave,
  saveFolderQuick,
  listFolders,
  listFoldersMeta,
  reloadFromDisk,
  reloadFromDiskIfChanged,
  getFolderFastStamp,
  listAllFoldersForAdmin,
  canAccessFolder,
  canAccessFolderById,
  getFolderMeta,
  getFolderDetail,
  deleteFolder,
  deleteAllFoldersForOwner,
  purgeFoldersByQuery,
  resetAllFolders,
  makeCanonicalFolderId,
  getFolderIdForSession,
  getFolderZonesSnapshot,
  persistZonesSnapshotSql,
  isCompactServerProfile,
  leaseZone,
  markZoneStatus,
  releaseInProgressZones,
  reclaimExpiredZoneLeases,
  getZoneLeaseState,
  getPendingAndFailedZoneIndices,
  getFailedTier1HubIndices,
  getAdminJobTelemetry,
  ZONE_LEASE_TTL_MS,
  slugKey
};
