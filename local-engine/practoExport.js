'use strict';

/**
 * local-engine/practoExport.js
 * Turns the per-city sweep JSONL into ONE deduplicated, fully phone-enriched
 * lead set on the local SSD, ready for upload.
 *
 * What it adds on top of the raw sweep:
 *   1. practice -> doctors link: every doctor whose practiceId matches an
 *      establishment inherits that establishment's numbers (virtual line,
 *      schema telephone, emergency line, owner line). This is the only way a
 *      doctor lead can carry the clinic's genuine published numbers.
 *   2. clinic-name fallback link when practiceId is missing.
 *   3. Cross-city dedupe on the deterministic lead id, merging every phone
 *      with its provenance (number|type|extension) instead of overwriting.
 *
 * Nothing here touches the network or the server. Pure local disk work.
 */

const fs = require('fs');
const path = require('path');
const { taxonomyCategory, taxonomyKey } = require('../server/src/taxonomy/classifier');

const DATA_ROOT = path.join(__dirname, 'data', 'practo');
const LEAD_ROOT = path.join(DATA_ROOT, 'leads');
const OUT_DIR = path.join(DATA_ROOT, 'export');
const OUT_FILE = path.join(OUT_DIR, 'practo-all-leads.jsonl');
const STATS_FILE = path.join(OUT_DIR, 'export-stats.json');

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

function phoneKey(p) {
  return `${p && p.number}|${(p && p.type) || ''}|${(p && p.extension) || ''}`;
}

function addPhones(target, additions, known) {
  if (!Array.isArray(additions)) return 0;
  let added = 0;
  for (const p of additions) {
    if (!p || !p.number) continue;
    const k = phoneKey(p);
    if (known.has(k)) continue;
    known.add(k);
    target.push(p);
    added += 1;
  }
  return added;
}

function normName(v) {
  return String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/**
 * One taxonomy for every engine. Old rows carry hand-built category text, so
 * every row is read through the shared classifier here. The raw files are the
 * record and are never rewritten.
 */
function applyTaxonomy(lead, file) {
  const matched = String(lead.matchedSubcategory || '').trim();
  const head = String(lead.category || '').split(' · ')[0].trim();
  const spec = matched || head;
  const isEst = lead.entityType === 'establishment';
  lead.matchedSubcategory = spec;
  lead.category = taxonomyCategory(spec, isEst ? 'Hospitals' : 'Doctors');
  lead.subcategory = taxonomyKey(spec);
  if (isEst) {
    lead.kind = lead.kind || (/clinic|nursing/i.test(`${spec} ${head} ${path.basename(file)}`) ? 'clinic' : 'hospital');
  } else {
    lead.kind = lead.kind || 'doctor';
  }
  lead.specialities = [...new Set([...(Array.isArray(lead.specialities) ? lead.specialities : []), spec].filter(Boolean))];
  lead.sourceKind = lead.sourceKind || (/specialities\.jsonl$/i.test(file) ? 'speciality_list' : 'city_list');
  return lead;
}

function digits10(v) {
  const d = String(v || '').replace(/\D/g, '');
  return d.length >= 10 ? d.slice(-10) : '';
}

/**
 * Remove every virtual / call-tracking line from a lead before export.
 * The digits are kept in `virtualNumbers` only, so the number finder can still
 * refuse to treat the same digits as a real number.
 */
function stripVirtual(rawLead) {
  const lead = rawLead;
  const detail = Array.isArray(lead.phonesDetail) ? lead.phonesDetail : [];
  const virtual = [];
  const kept = [];
  for (const p of detail) {
    if (!p || !p.number) continue;
    if (String(p.type || '').toLowerCase() === 'virtual') {
      const d = digits10(p.number);
      if (d) virtual.push(d);
      continue;
    }
    kept.push(p);
  }
  if (lead.isVirtualProxy && lead.phone) {
    const d = digits10(lead.phone);
    if (d) virtual.push(d);
  }
  const banned = new Set(virtual);
  lead.phonesDetail = kept;
  lead.phones = [...new Set(kept.map((p) => String(p.number)).filter(Boolean))];
  if (lead.phone && banned.has(digits10(lead.phone))) {
    lead.phone = lead.phones[0] || '';
  }
  if (lead.mobilePhone && banned.has(digits10(lead.mobilePhone))) {
    lead.mobilePhone = '';
  }
  if (virtual.length) {
    lead.virtualNumbers = [...new Set(virtual)];
    lead.hadVirtualLine = true;
  } else {
    lead.virtualNumbers = [];
  }
  lead.isVirtualProxy = false;
  return { lead, removed: virtual.length };
}

function main() {
  const files = walkJsonl(LEAD_ROOT);
  if (files.length === 0) {
    console.log('no sweep files under', LEAD_ROOT);
    process.exit(0);
  }
  console.log('reading', files.length, 'jsonl files');

  const byId = new Map();
  const practicePhones = new Map(); // practiceId -> phones[]
  const namePhones = new Map();     // name|city -> phones[]
  let rawRows = 0;

  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      let lead;
      try { lead = JSON.parse(line); } catch (_) { continue; }
      applyTaxonomy(lead, file);
      rawRows += 1;
      const id = String(lead.id || lead.sourceId || '');
      if (!id) continue;
      const phones = Array.isArray(lead.phonesDetail) ? lead.phonesDetail : [];
      const prev = byId.get(id);
      if (!prev) {
        byId.set(id, lead);
      } else {
        const known = new Set((prev.phonesDetail || []).map(phoneKey));
        addPhones(prev.phonesDetail = prev.phonesDetail || [], phones, known);
        if (!prev.practoUrl && lead.practoUrl) prev.practoUrl = lead.practoUrl;
        if (!prev.phone && lead.phone) prev.phone = lead.phone;
        if (!prev.category && lead.category) prev.category = lead.category;
        if (!prev.kind && lead.kind) prev.kind = lead.kind;
        if (Array.isArray(lead.specialities) && lead.specialities.length) {
          prev.specialities = [...new Set([...(prev.specialities || []), ...lead.specialities])];
        }
        if (!prev.sourceKind && lead.sourceKind) prev.sourceKind = lead.sourceKind;
      }
      const cur = byId.get(id);
      if (lead.practiceId && phones.length) {
        const list = practicePhones.get(String(lead.practiceId)) || [];
        const known = new Set(list.map(phoneKey));
        addPhones(list, phones, known);
        practicePhones.set(String(lead.practiceId), list);
      }
      if (lead.entityType === 'establishment' && lead.name) {
        const key = `${normName(lead.name)}|${normName(lead.city)}`;
        const list = namePhones.get(key) || [];
        const known = new Set(list.map(phoneKey));
        addPhones(list, phones, known);
        namePhones.set(key, list);
      }
    }
  }

  console.log('unique leads', byId.size, 'from raw rows', rawRows, '| practice phone banks', practicePhones.size);

  let linked = 0;
  let linkedNumbers = 0;
  for (const lead of byId.values()) {
    // One kind per lead, and specialities are always an array.
    lead.kind = lead.kind || (lead.entityType === 'establishment' ? 'hospital' : 'doctor');
    lead.specialities = Array.isArray(lead.specialities)
      ? [...new Set(lead.specialities.filter(Boolean))]
      : [];
    if (lead.entityType === 'establishment') continue;
    const own = lead.phonesDetail = Array.isArray(lead.phonesDetail) ? lead.phonesDetail : [];
    const known = new Set(own.map(phoneKey));
    let added = 0;
    const pid = lead.practiceId ? String(lead.practiceId) : '';
    if (pid && practicePhones.has(pid)) added += addPhones(own, practicePhones.get(pid), known);
    if (added === 0 && lead.clinicAffiliation) {
      const key = `${normName(lead.clinicAffiliation)}|${normName(lead.city)}`;
      if (namePhones.has(key)) added += addPhones(own, namePhones.get(key), known);
    }
    if (added > 0) {
      linked += 1;
      linkedNumbers += added;
      const flat = [];
      for (const p of own) if (p.number && !flat.includes(p.number)) flat.push(p.number);
      lead.phones = flat;
      if (!lead.phone && flat.length) lead.phone = flat[0];
      lead.practicePhonesLinked = added;
    }
  }

  // Final deterministic order so re-runs are byte-stable.
  const leads = [...byId.values()].sort((a, b) => String(a.id).localeCompare(String(b.id)));
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const tmp = `${OUT_FILE}.tmp`;
  const stream = fs.createWriteStream(tmp);
  const byState = {};
  const byCity = {};
  let withPhone = 0;
  let totalNumbers = 0;
  let virtualRemoved = 0;
  let leadsWithVirtual = 0;
  for (const rawLead of leads) {
    const { lead, removed } = stripVirtual(rawLead);
    virtualRemoved += removed;
    if (removed) leadsWithVirtual += 1;
    stream.write(JSON.stringify(lead) + '\n');
    const st = lead.state || 'Other';
    byState[st] = (byState[st] || 0) + 1;
    byCity[lead.city || '?'] = (byCity[lead.city || '?'] || 0) + 1;
    const count = (lead.phonesDetail || []).filter((p) => p && p.number).length;
    totalNumbers += count;
    if (lead.phone || count > 0) withPhone += 1;
  }
  stream.end(() => {
    fs.renameSync(tmp, OUT_FILE);
    const stats = {
      generatedAt: new Date().toISOString(),
      rawRows,
      uniqueLeads: leads.length,
      withPhone,
      withoutPhone: leads.length - withPhone,
      totalNumbers,
      virtualRemoved,
      leadsWithVirtual,
      linkedDoctors: linked,
      linkedNumbers,
      states: Object.keys(byState).length,
      cities: Object.keys(byCity).length,
      byState,
      topCities: Object.entries(byCity).sort((a, b) => b[1] - a[1]).slice(0, 60)
    };
    fs.writeFileSync(STATS_FILE, JSON.stringify(stats, null, 2));
    console.log(`EXPORT ${leads.length} leads | withPhone=${withPhone} numbers=${totalNumbers} | virtualRemoved=${virtualRemoved} on ${leadsWithVirtual} leads | linkedDoctors=${linked} (+${linkedNumbers} numbers) | states=${stats.states} cities=${stats.cities}`);
    console.log('file:', OUT_FILE);
    process.exit(0);
  });
}

if (require.main === module) {
  main();
}

module.exports = { main, OUT_FILE, STATS_FILE };
