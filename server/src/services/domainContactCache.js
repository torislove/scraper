'use strict';

/**
 * server/src/services/domainContactCache.js
 * Persistent 7-day L1 Redis + L2 SQLite domain contact cache (emails, phones,
 * all 6 socials including X/Twitter & TikTok, WhatsApp) with bounded RAM LRU fallback.
 * Keeps multi-campus chains, hospitals, and universities crawled ONCE across users & restarts.
 */

const fs = require('fs');
const path = require('path');
const redisClient = require('./redisClient');

const TTL_MS = 7 * 24 * 60 * 60 * 1000;
const TTL_SEC = 7 * 24 * 60 * 60;
const MAX_MEM = 2400;
const memCache = new Map();

let db = null;
let stmtGet = null;
let stmtSet = null;
let initialized = false;

function initDb() {
  if (initialized) return;
  initialized = true;
  try {
    const Database = require('better-sqlite3');
    const sandbox = String(process.env.SANDBOX_USER_ID || '').replace(/[^a-zA-Z0-9_-]/g, '');
    const dbDir = process.env.STORAGE_ROOT
      ? path.resolve(process.env.STORAGE_ROOT, sandbox || 'default', 'db')
      : path.resolve(__dirname, '../../db');
    fs.mkdirSync(dbDir, { recursive: true });
    db = new Database(path.join(dbDir, 'domain_contacts.sqlite'));
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
    db.exec(`
      CREATE TABLE IF NOT EXISTS domain_contacts (
        domain TEXT PRIMARY KEY,
        payload TEXT NOT NULL,
        expires_at INTEGER NOT NULL
      );
    `);
    stmtGet = db.prepare('SELECT payload, expires_at FROM domain_contacts WHERE domain = ?');
    stmtSet = db.prepare('INSERT OR REPLACE INTO domain_contacts (domain, payload, expires_at) VALUES (?, ?, ?)');
  } catch (_) {
    db = null;
  }
}

function cleanDomain(domain = '') {
  return String(domain || '').trim().toLowerCase().replace(/^www\./, '');
}

function getCachedDomainContacts(rawDomain) {
  const domain = cleanDomain(rawDomain);
  if (!domain) return null;
  const now = Date.now();
  const mem = memCache.get(domain);
  if (mem) {
    if (mem.expiresAt > now) return mem;
    memCache.delete(domain);
  }
  initDb();
  if (stmtGet) {
    try {
      const row = stmtGet.get(domain);
      if (row && Number(row.expires_at) > now) {
        const parsed = JSON.parse(row.payload);
        const entry = { ...parsed, expiresAt: Number(row.expires_at) };
        setMem(domain, entry);
        return entry;
      }
    } catch (_) {}
  }
  return null;
}

async function getCachedDomainContactsAsync(rawDomain) {
  const local = getCachedDomainContacts(rawDomain);
  if (local) return local;
  const domain = cleanDomain(rawDomain);
  if (!domain || !redisClient.isConfigured()) return null;
  const c = redisClient.getCacheClient();
  if (!c || !redisClient.isCacheReady()) return null;
  try {
    const raw = await c.get(`dom:v1:${domain}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && Number(parsed.expiresAt || 0) > Date.now()) {
      setMem(domain, parsed);
      return parsed;
    }
  } catch (_) {}
  return null;
}

function setMem(domain, entry) {
  if (memCache.size >= MAX_MEM) {
    const first = memCache.keys().next().value;
    if (first) memCache.delete(first);
  }
  memCache.set(domain, entry);
}

function setCachedDomainContacts(rawDomain, data = {}) {
  const domain = cleanDomain(rawDomain);
  if (!domain || !data || typeof data !== 'object') return;
  const expiresAt = Number(data.expiresAt) || (Date.now() + TTL_MS);
  const entry = {
    emails: Array.isArray(data.emails) ? data.emails.slice(0, 6) : [],
    mobilePhone: data.mobilePhone || '',
    landlinePhone: data.landlinePhone || '',
    whatsappLink: data.whatsappLink || '',
    instagram: data.instagram || '',
    facebook: data.facebook || '',
    linkedin: data.linkedin || '',
    youtube: data.youtube || '',
    twitter: data.twitter || '',
    tiktok: data.tiktok || '',
    expiresAt
  };
  setMem(domain, entry);
  const serialized = JSON.stringify(entry);
  initDb();
  if (stmtSet) {
    try {
      stmtSet.run(domain, serialized, expiresAt);
    } catch (_) {}
  }
  if (redisClient.isConfigured()) {
    const c = redisClient.getCacheClient();
    if (c && redisClient.isCacheReady()) {
      c.set(`dom:v1:${domain}`, serialized, 'EX', TTL_SEC).catch(() => {});
    }
  }
}

module.exports = {
  getCachedDomainContacts,
  getCachedDomainContactsAsync,
  setCachedDomainContacts,
  TTL_MS
};
