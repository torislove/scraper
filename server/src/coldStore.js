'use strict';

/**
 * server/src/coldStore.js
 * Bounded SQLite cold-storage offload for evicted vendor leads.
 * Keeps Node V8 heap minimal on 512 MB - 2 GB containers by indexing lightweight
 * dedupe metadata columns separately from full JSON blobs, enabling <50ms boots.
 */

const fs = require('fs');
const path = require('path');

let BetterSqlite3 = null;
try {
  BetterSqlite3 = require('better-sqlite3');
} catch (_) {
  BetterSqlite3 = null;
}

function createColdStore(dbDir) {
  const sqliteFile = path.join(dbDir, 'vendors_cold.sqlite');
  let db = null;
  let stmtUpsert = null;
  let stmtGetById = null;
  let stmtDeleteById = null;
  let stmtCount = null;
  let stmtIterateAll = null;
  let stmtIterateIndex = null;
  let stmtRecentHot = null;
  let stmtInsertSession = null;
  let stmtDeleteSessionByLead = null;

  function hasDbFile() {
    return Boolean(db) || fs.existsSync(sqliteFile);
  }

  function ensureOpen() {
    if (db) return db;
    if (!BetterSqlite3) return null;
    try {
      if (!fs.existsSync(dbDir)) fs.mkdirSync(dbDir, { recursive: true });
      db = new BetterSqlite3(sqliteFile);
      db.pragma('journal_mode = WAL');
      db.pragma('synchronous = NORMAL');
      db.pragma('busy_timeout = 5000');
      db.pragma('cache_size = -65536');
      db.pragma('mmap_size = 536870912');
      db.exec(`
        CREATE TABLE IF NOT EXISTS cold_leads (
          id TEXT PRIMARY KEY,
          place_id TEXT,
          city TEXT,
          lat REAL,
          lng REAL,
          keys_json TEXT,
          sids_json TEXT,
          folder_id TEXT,
          quality_score INTEGER DEFAULT 0,
          zone TEXT,
          has_phone INTEGER DEFAULT 0,
          has_email INTEGER DEFAULT 0,
          data_json TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_cold_city ON cold_leads(city);
        CREATE TABLE IF NOT EXISTS lead_sessions (
          session_id TEXT NOT NULL,
          lead_id TEXT NOT NULL,
          updated_at INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (session_id, lead_id)
        );
        CREATE INDEX IF NOT EXISTS idx_lead_sessions_sid ON lead_sessions(session_id, updated_at DESC);
      `);
      try {
        db.exec(`
          DELETE FROM cold_leads
          WHERE place_id IS NOT NULL AND place_id != ''
            AND rowid NOT IN (
              SELECT MAX(rowid) FROM cold_leads
              WHERE place_id IS NOT NULL AND place_id != ''
              GROUP BY place_id
            );
          DROP INDEX IF EXISTS idx_cold_place_id;
          CREATE UNIQUE INDEX IF NOT EXISTS idx_cold_place_id_unique ON cold_leads(place_id) WHERE place_id IS NOT NULL AND place_id != '';
        `);
      } catch (_) {}
      for (const colDef of [
        'lat REAL',
        'lng REAL',
        'keys_json TEXT',
        'sids_json TEXT',
        'folder_id TEXT',
        'quality_score INTEGER DEFAULT 0',
        'zone TEXT',
        'has_phone INTEGER DEFAULT 0',
        'has_email INTEGER DEFAULT 0'
      ]) {
        try { db.exec(`ALTER TABLE cold_leads ADD COLUMN ${colDef}`); } catch (_) { }
      }
      try {
        db.exec(`
          CREATE INDEX IF NOT EXISTS idx_cold_folder_updated ON cold_leads(folder_id, updated_at DESC);
          CREATE INDEX IF NOT EXISTS idx_cold_folder_score ON cold_leads(folder_id, quality_score DESC, updated_at DESC);
          CREATE INDEX IF NOT EXISTS idx_cold_folder_zone ON cold_leads(folder_id, zone);
          CREATE INDEX IF NOT EXISTS idx_cold_folder_phone ON cold_leads(folder_id, has_phone);
          CREATE INDEX IF NOT EXISTS idx_cold_folder_email ON cold_leads(folder_id, has_email);
        `);
      } catch (_) {}
      stmtUpsert = db.prepare(`
        INSERT INTO cold_leads (id, place_id, city, lat, lng, keys_json, sids_json, folder_id, quality_score, zone, has_phone, has_email, data_json, updated_at)
        VALUES (@id, @placeId, @city, @lat, @lng, @keysJson, @sidsJson, @folderId, @qualityScore, @zone, @hasPhone, @hasEmail, @dataJson, @updatedAt)
        ON CONFLICT(id) DO UPDATE SET
          place_id = excluded.place_id,
          city = excluded.city,
          lat = excluded.lat,
          lng = excluded.lng,
          keys_json = excluded.keys_json,
          sids_json = excluded.sids_json,
          folder_id = excluded.folder_id,
          quality_score = excluded.quality_score,
          zone = excluded.zone,
          has_phone = excluded.has_phone,
          has_email = excluded.has_email,
          data_json = excluded.data_json,
          updated_at = excluded.updated_at
      `);
      stmtGetById = db.prepare('SELECT data_json FROM cold_leads WHERE id = ?');
      stmtDeleteById = db.prepare('DELETE FROM cold_leads WHERE id = ?');
      stmtCount = db.prepare('SELECT COUNT(*) AS cnt FROM cold_leads');
      stmtIterateAll = db.prepare('SELECT id, data_json FROM cold_leads ORDER BY updated_at ASC');
      stmtIterateIndex = db.prepare('SELECT id, city, lat, lng, keys_json, sids_json FROM cold_leads ORDER BY updated_at ASC');
      stmtRecentHot = db.prepare('SELECT data_json FROM cold_leads ORDER BY updated_at DESC LIMIT ?');
      stmtInsertSession = db.prepare(`
        INSERT INTO lead_sessions (session_id, lead_id, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(session_id, lead_id) DO UPDATE SET updated_at = excluded.updated_at
      `);
      stmtDeleteSessionByLead = db.prepare('DELETE FROM lead_sessions WHERE lead_id = ?');
      return db;
    } catch (_) {
      db = null;
      return null;
    }
  }

  function serializeRow(lead, getKeysFn) {
    const latNum = Number(lead.lat);
    const lngNum = Number(lead.lng);
    const sids = Array.isArray(lead.sessionIds) && lead.sessionIds.length
      ? lead.sessionIds
      : (lead.sessionId ? [lead.sessionId] : []);
    const keys = typeof getKeysFn === 'function' ? getKeysFn(lead) : [];
    return {
      id: String(lead.id),
      placeId: String(lead.placeId || lead.place_id || '').trim(),
      city: String(lead.city || '').trim().toLowerCase(),
      lat: Number.isFinite(latNum) ? latNum : null,
      lng: Number.isFinite(lngNum) ? lngNum : null,
      keysJson: JSON.stringify(keys),
      sidsJson: JSON.stringify(sids.filter(Boolean)),
      folderId: String(lead.folderId || lead.sessionId || '').trim(),
      qualityScore: Number(lead.quality_score || lead.qualityScore || 0),
      zone: String(lead.zone || lead.zoneName || lead.locality || lead.area || '').trim().toLowerCase(),
      hasPhone: (lead.mobilePhone || lead.phone || lead.landlinePhone) ? 1 : 0,
      hasEmail: (lead.email || (Array.isArray(lead.emails) && lead.emails.length > 0)) ? 1 : 0,
      dataJson: JSON.stringify(lead),
      updatedAt: Number(lead.updatedAt || lead.archivedAt || Date.now())
    };
  }

  function upsertMany(leads = [], getKeysFn = null) {
    if (!Array.isArray(leads) || leads.length === 0) return 0;
    const handle = ensureOpen();
    if (!handle || !stmtUpsert) return 0;
    const stmtDeleteOtherByPlaceId = handle.prepare("DELETE FROM cold_leads WHERE place_id = ? AND id != ? AND place_id != ''");
    const runTx = handle.transaction((items) => {
      let saved = 0;
      for (const lead of items) {
        if (!lead || !lead.id) continue;
        const row = serializeRow(lead, getKeysFn);
        if (row.placeId) stmtDeleteOtherByPlaceId.run(row.placeId, row.id);
        stmtUpsert.run(row);
        if (stmtInsertSession) {
          const sids = Array.isArray(lead.sessionIds) && lead.sessionIds.length
            ? lead.sessionIds
            : (lead.sessionId ? [lead.sessionId] : []);
          for (const sid of sids) {
            if (sid) stmtInsertSession.run(String(sid), row.id, row.updatedAt);
          }
        }
        saved++;
      }
      return saved;
    });
    try {
      const saved = runTx(leads);
      if (saved >= 200) {
        try { handle.pragma('wal_checkpoint(PASSIVE)'); } catch (_) { }
      }
      return saved;
    } catch (_) {
      return 0;
    }
  }

  function getById(id) {
    if (!id || !hasDbFile()) return null;
    const handle = ensureOpen();
    if (!handle || !stmtGetById) return null;
    try {
      const row = stmtGetById.get(String(id));
      if (!row || !row.data_json) return null;
      return JSON.parse(row.data_json);
    } catch (_) {
      return null;
    }
  }

  function getByIds(ids = []) {
    const out = new Map();
    const list = Array.isArray(ids) ? ids.filter(Boolean).map(String) : [];
    if (list.length === 0 || !hasDbFile()) return out;
    const handle = ensureOpen();
    if (!handle) return out;
    try {
      const CHUNK = 400;
      for (let i = 0; i < list.length; i += CHUNK) {
        const slice = list.slice(i, i + CHUNK);
        const placeholders = slice.map(() => '?').join(',');
        const rows = handle.prepare(`SELECT id, data_json FROM cold_leads WHERE id IN (${placeholders})`).all(...slice);
        for (const r of rows) {
          try {
            out.set(r.id, JSON.parse(r.data_json));
          } catch (_) { }
        }
      }
    } catch (_) { }
    return out;
  }

  function* iterateIndexRows() {
    if (!hasDbFile()) return;
    const handle = ensureOpen();
    if (!handle || !stmtIterateIndex) return;
    try {
      for (const row of stmtIterateIndex.iterate()) {
        yield row;
      }
    } catch (_) { }
  }

  function getRecentHot(limit = 300) {
    if (!hasDbFile() || limit <= 0) return [];
    const handle = ensureOpen();
    if (!handle || !stmtRecentHot) return [];
    const out = [];
    try {
      const rows = stmtRecentHot.all(Math.max(1, Number(limit) || 300));
      for (const r of rows.reverse()) {
        try {
          if (r.data_json) out.push(JSON.parse(r.data_json));
        } catch (_) { }
      }
    } catch (_) { }
    return out;
  }

  function* iterateAll() {
    if (!hasDbFile()) return;
    const handle = ensureOpen();
    if (!handle || !stmtIterateAll) return;
    try {
      for (const row of stmtIterateAll.iterate()) {
        try {
          yield JSON.parse(row.data_json);
        } catch (_) { }
      }
    } catch (_) { }
  }

  function deleteByIds(ids = []) {
    const list = Array.isArray(ids) ? ids.filter(Boolean).map(String) : [];
    if (list.length === 0 || !hasDbFile()) return 0;
    const handle = ensureOpen();
    if (!handle || !stmtDeleteById) return 0;
    try {
      const runDel = handle.transaction((items) => {
        let count = 0;
        for (const id of items) {
          count += stmtDeleteById.run(id).changes;
          if (stmtDeleteSessionByLead) stmtDeleteSessionByLead.run(id);
        }
        return count;
      });
      return runDel(list);
    } catch (_) {
      return 0;
    }
  }

  function getBySessionIds(sessionIds = []) {
    const list = Array.isArray(sessionIds) ? sessionIds.filter(Boolean).map(String) : [];
    if (list.length === 0 || !hasDbFile()) return [];
    const handle = ensureOpen();
    if (!handle) return [];
    const seen = new Set();
    const out = [];
    try {
      const placeholders = list.map(() => '?').join(',');
      const rows = handle.prepare(`
        SELECT c.id, c.data_json
        FROM lead_sessions ls
        JOIN cold_leads c ON c.id = ls.lead_id
        WHERE ls.session_id IN (${placeholders})
        ORDER BY c.quality_score DESC, c.has_phone DESC, c.has_email DESC, ls.updated_at DESC
      `).all(...list);
      for (const r of rows) {
        if (!r?.id || seen.has(r.id)) continue;
        seen.add(r.id);
        try {
          if (r.data_json) out.push(JSON.parse(r.data_json));
        } catch (_) {}
      }
      // Fallback for legacy pre-lead_sessions rows
      if (out.length === 0) {
        const likes = list.map(() => 'sids_json LIKE ?').join(' OR ');
        const patterns = list.map((sid) => `%"${sid.replace(/[%_"]/g, '')}"%`);
        const legacyRows = handle.prepare(`SELECT id, data_json FROM cold_leads WHERE ${likes} ORDER BY updated_at DESC`).all(...patterns);
        for (const r of legacyRows) {
          if (!r?.id || seen.has(r.id)) continue;
          seen.add(r.id);
          try {
            if (r.data_json) out.push(JSON.parse(r.data_json));
          } catch (_) {}
        }
      }
    } catch (_) {}
    return out;
  }

  function getBySessionIdsPaged(sessionIds = [], { limit = 200, offset = 0, updatedAfterMs = 0 } = {}) {
    const list = Array.isArray(sessionIds) ? sessionIds.filter(Boolean).map(String) : [];
    if (list.length === 0 || !hasDbFile()) return { rows: [], total: 0 };
    const handle = ensureOpen();
    if (!handle) return { rows: [], total: 0 };
    try {
      const placeholders = list.map(() => '?').join(',');
      const lim = Math.min(500, Math.max(1, Number(limit) || 200));
      const off = Math.max(0, Number(offset) || 0);
      const after = Math.max(0, Number(updatedAfterMs) || 0);
      const totalRow = after > 0
        ? handle.prepare(`
            SELECT COUNT(DISTINCT ls.lead_id) AS cnt
            FROM lead_sessions ls
            WHERE ls.session_id IN (${placeholders}) AND ls.updated_at > ?
          `).get(...list, after)
        : handle.prepare(`
            SELECT COUNT(DISTINCT ls.lead_id) AS cnt
            FROM lead_sessions ls
            WHERE ls.session_id IN (${placeholders})
          `).get(...list);
      const total = Number(totalRow?.cnt || 0);
      if (total === 0) return { rows: [], total: 0 };
      const sqlRows = after > 0
        ? handle.prepare(`
            SELECT c.id, c.data_json
            FROM lead_sessions ls
            JOIN cold_leads c ON c.id = ls.lead_id
            WHERE ls.session_id IN (${placeholders}) AND ls.updated_at > ?
            GROUP BY c.id
            ORDER BY c.quality_score DESC, c.has_phone DESC, c.has_email DESC, MAX(ls.updated_at) DESC
            LIMIT ? OFFSET ?
          `).all(...list, after, lim, off)
        : handle.prepare(`
            SELECT c.id, c.data_json
            FROM lead_sessions ls
            JOIN cold_leads c ON c.id = ls.lead_id
            WHERE ls.session_id IN (${placeholders})
            GROUP BY c.id
            ORDER BY c.quality_score DESC, c.has_phone DESC, c.has_email DESC, MAX(ls.updated_at) DESC
            LIMIT ? OFFSET ?
          `).all(...list, lim, off);
      const rows = [];
      for (const r of sqlRows) {
        try { if (r?.data_json) rows.push(JSON.parse(r.data_json)); } catch (_) {}
      }
      return { rows, total };
    } catch (_) {
      return { rows: [], total: 0 };
    }
  }

  function clear() {
    if (!db) {
      try { if (fs.existsSync(sqliteFile)) fs.unlinkSync(sqliteFile); } catch (_) { }
      try { if (fs.existsSync(`${sqliteFile}-wal`)) fs.unlinkSync(`${sqliteFile}-wal`); } catch (_) { }
      try { if (fs.existsSync(`${sqliteFile}-shm`)) fs.unlinkSync(`${sqliteFile}-shm`); } catch (_) { }
      return;
    }
    try {
      db.exec('DELETE FROM cold_leads; DELETE FROM lead_sessions;');
    } catch (_) { }
  }

  function count() {
    if (!hasDbFile()) return 0;
    const handle = ensureOpen();
    if (!handle || !stmtCount) return 0;
    try {
      return Number(stmtCount.get()?.cnt || 0);
    } catch (_) {
      return 0;
    }
  }

  function close() {
    if (!db) return;
    try { db.pragma('wal_checkpoint(TRUNCATE)'); } catch (_) { }
    try { db.close(); } catch (_) { }
    db = null;
    stmtUpsert = null;
    stmtGetById = null;
    stmtDeleteById = null;
    stmtCount = null;
    stmtIterateAll = null;
    stmtIterateIndex = null;
    stmtRecentHot = null;
  }

  return {
    sqliteFile,
    hasDbFile,
    isAvailable: () => Boolean(BetterSqlite3),
    ensureOpen,
    upsertMany,
    getById,
    getByIds,
    getBySessionIds,
    getBySessionIdsPaged,
    iterateIndexRows,
    getRecentHot,
    iterateAll,
    deleteByIds,
    clear,
    count,
    close
  };
}

module.exports = { createColdStore };
