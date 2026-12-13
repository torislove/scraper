'use strict';

/**
 * local-engine/leadStore.js
 * In-memory, searchable index of every scraped Practo lead on the local disk.
 *
 * The sweep keeps appending JSONL, so the index refreshes when the file list
 * changes (throttled). Rows are kept light; the full record is read on demand
 * from its file line. Runs only inside the local-engine (big heap).
 */

const fs = require('fs');
const path = require('path');

const LEAD_ROOT = path.join(__dirname, 'data', 'practo', 'leads');
const REBUILD_MS = 20000;

const cache = { sig: '', rows: [], states: [], kinds: [], builtAt: 0, lines: 0 };

function walkJsonl(dir, out = []) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkJsonl(p, out);
    else if (/\.jsonl$/i.test(e.name)) out.push(p);
  }
  return out;
}

function signature(files) {
  return files.map((f) => {
    try { const s = fs.statSync(f); return `${f}:${s.size}:${s.mtimeMs}`; } catch (_) { return f; }
  }).join('|');
}

function str(v) {
  if (v && typeof v === 'object') return String(v.name || v.label || v.title || v.specialization || v.speciality || '');
  return String(v == null ? '' : v);
}

function pick(lead) {
  return {
    id: String(lead.id || lead.sourceId || ''),
    name: String(lead.name || ''),
    phone: String(lead.phone || lead.mobilePhone || ''),
    email: String(lead.email || ''),
    city: String(lead.city || ''),
    state: String(lead.state || ''),
    area: String(lead.area || lead.locality || ''),
    pincode: String(lead.pincode || ''),
    category: str(lead.category).replace(/^\[object Object\]\s*·?\s*/, ''),
    entityType: String(lead.entityType || ''),
    rating: lead.rating == null ? '' : String(lead.rating),
    experience: String(lead.experience || ''),
    fee: String(lead.consultationFee || ''),
    practoUrl: String(lead.practoUrl || lead.profileUrl || '')
  };
}

function build(force = false) {
  const files = walkJsonl(LEAD_ROOT);
  const sig = signature(files);
  const now = Date.now();
  if (!force && sig === cache.sig && now - cache.builtAt < REBUILD_MS) return cache;

  const rows = [];
  const stateSet = new Set();
  const kindSet = new Set();
  let totalLines = 0;

  for (const file of files) {
    const rel = path.relative(LEAD_ROOT, file).replace(/\\/g, '/');
    let text = '';
    try { text = fs.readFileSync(file, 'utf8'); } catch (_) { continue; }
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (!line.trim()) continue;
      let lead;
      try { lead = JSON.parse(line); } catch (_) { continue; }
      const row = pick(lead);
      row.file = rel;
      row.line = i;
      row._s = `${row.name} ${row.phone} ${row.city} ${row.state} ${row.area} ${row.pincode} ${row.category}`.toLowerCase();
      rows.push(row);
      if (row.state) stateSet.add(row.state);
      if (row.entityType) kindSet.add(row.entityType);
      totalLines += 1;
    }
  }

  cache.sig = sig;
  cache.rows = rows;
  cache.states = [...stateSet].sort();
  cache.kinds = [...kindSet].sort();
  cache.builtAt = now;
  cache.lines = totalLines;
  return cache;
}

function query({ q = '', state = '', kind = '', offset = 0, limit = 50 } = {}) {
  build();
  const needle = String(q || '').trim().toLowerCase();
  const stateFilter = String(state || '').trim().toLowerCase();
  const kindFilter = String(kind || '').trim().toLowerCase();
  const out = [];
  let matched = 0;
  const off = Math.max(0, Number(offset) || 0);
  const lim = Math.min(500, Math.max(1, Number(limit) || 50));
  for (const row of cache.rows) {
    if (stateFilter && row.state.toLowerCase() !== stateFilter) continue;
    if (kindFilter && row.entityType.toLowerCase() !== kindFilter) continue;
    if (needle && row._s.indexOf(needle) === -1) continue;
    matched += 1;
    if (matched > off && out.length < lim) out.push(row);
  }
  return {
    total: matched,
    offset: off,
    limit: lim,
    states: cache.states,
    kinds: cache.kinds,
    indexed: cache.rows.length,
    rows: out
  };
}

function getLead(fileRel, lineNo) {
  const file = path.resolve(LEAD_ROOT, String(fileRel || ''));
  const root = path.resolve(LEAD_ROOT) + path.sep;
  if (!file.startsWith(root)) return null;
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch (_) { return null; }
  const lines = text.split('\n');
  const line = lines[Number(lineNo) || 0];
  if (!line) return null;
  try { return JSON.parse(line); } catch (_) { return null; }
}

function totals() {
  build();
  let withPhone = 0;
  for (const r of cache.rows) if (r.phone) withPhone += 1;
  return {
    indexed: cache.rows.length,
    withPhone,
    states: cache.states.length,
    builtAt: new Date(cache.builtAt).toISOString()
  };
}

module.exports = { query, getLead, totals, build, LEAD_ROOT };
