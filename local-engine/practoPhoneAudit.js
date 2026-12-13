'use strict';

/**
 * local-engine/practoPhoneAudit.js
 * Tells you how many Practo numbers are actually real, published numbers and
 * how many are Practo's virtual call-tracking line. Reads only local files.
 *
 *   node local-engine/practoPhoneAudit.js            # summary
 *   node local-engine/practoPhoneAudit.js --sample=5 # + examples per bucket
 *
 * Buckets per number:
 *   virtual  - Practo call-tracking line (vn_phone_number). Dials through to the
 *              clinic, so it connects, but it is not the clinic's own line.
 *   masked   - Practo hides digits ("+919*****9"). The missing digits are NOT
 *              in the page, so they cannot be recovered from Practo.
 *   real     - a number the clinic/hospital publishes itself (emergency line,
 *              schema telephone, tel: link, owner line).
 */

const fs = require('fs');
const path = require('path');

const DATA_ROOT = path.join(__dirname, 'data', 'practo');
const EXPORT_FILE = path.join(DATA_ROOT, 'export', 'practo-all-leads.jsonl');
const LEAD_ROOT = path.join(DATA_ROOT, 'leads');
const OUT_FILE = path.join(DATA_ROOT, 'export', 'phone-audit.json');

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

function rows() {
  if (fs.existsSync(EXPORT_FILE)) return [EXPORT_FILE];
  return walkJsonl(LEAD_ROOT);
}

function classify(p) {
  const num = String((p && p.number) || '');
  if (!num) return 'none';
  if (/[*xX]{2,}/.test(num)) return 'masked';
  if (String(p.type || '') === 'virtual') return 'virtual';
  return 'real';
}

/**
 * Practo copies the virtual line into the schema telephone field, so the same
 * digits can appear twice. One number = one verdict: a number that is ever the
 * virtual line is the virtual line, never "real".
 */
function collapse(list) {
  const byNumber = new Map();
  for (const p of list) {
    const num = String((p && p.number) || '');
    if (!num) continue;
    const cur = byNumber.get(num) || { number: num, types: new Set(), extension: '', masked: false };
    cur.types.add(String(p.type || 'other'));
    if (p.extension && !cur.extension) cur.extension = String(p.extension);
    if (/[*xX]{2,}/.test(num)) cur.masked = true;
    byNumber.set(num, cur);
  }
  return [...byNumber.values()].map((n) => ({
    number: n.number,
    type: n.masked ? 'masked' : (n.types.has('virtual') ? 'virtual' : ([...n.types].find((t) => t !== 'schema' && t !== 'other') || 'real')),
    extension: n.extension
  }));
}

function main() {
  const files = rows();
  const argSample = process.argv.find((a) => a.startsWith('--sample='));
  const sampleN = argSample ? Math.max(0, Number(argSample.split('=')[1]) || 0) : 0;

  const digits = { leads: 0, withPhone: 0, realOnly: 0, virtualOnly: 0, maskedOnly: 0, none: 0 };
  const numbers = { real: 0, virtual: 0, masked: 0 };
  const samples = { real: [], virtual: [], masked: [] };
  const realByType = {};

  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      let lead;
      try { lead = JSON.parse(line); } catch (_) { continue; }
      digits.leads += 1;
      const list = collapse(Array.isArray(lead.phonesDetail) ? lead.phonesDetail : []);
      let hasReal = false;
      let hasVirtual = false;
      let hasMasked = false;
      for (const p of list) {
        const kind = classify(p);
        if (kind === 'none') continue;
        numbers[kind] += 1;
        if (kind === 'real') { hasReal = true; realByType[p.type || 'other'] = (realByType[p.type || 'other'] || 0) + 1; }
        if (kind === 'virtual') hasVirtual = true;
        if (kind === 'masked') hasMasked = true;
        if (sampleN && samples[kind].length < sampleN) {
          samples[kind].push({ name: lead.name, city: lead.city, number: p.number, type: p.type || '', extension: p.extension || '' });
        }
      }
      if (lead.phone) digits.withPhone += 1;
      if (hasReal) digits.realOnly += 1;
      else if (hasVirtual) digits.virtualOnly += 1;
      else if (hasMasked) digits.maskedOnly += 1;
      else digits.none += 1;
    }
  }

  const total = numbers.real + numbers.virtual + numbers.masked;
  const pct = (n) => (total ? `${Math.round((n / total) * 1000) / 10}%` : '0%');
  const out = {
    generatedAt: new Date().toISOString(),
    files: files.length,
    leads: digits.leads,
    leadsWithRealNumber: digits.realOnly,
    leadsVirtualOnly: digits.virtualOnly,
    leadsMaskedOnly: digits.maskedOnly,
    leadsWithoutNumber: digits.none,
    numbers,
    share: { real: pct(numbers.real), virtual: pct(numbers.virtual), masked: pct(numbers.masked) },
    realByType,
    samples: sampleN ? samples : undefined
  };

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(out, null, 2));

  console.log(`leads                 ${digits.leads}`);
  console.log(`  with a real number  ${digits.realOnly}`);
  console.log(`  virtual number only ${digits.virtualOnly}`);
  console.log(`  masked number only  ${digits.maskedOnly}`);
  console.log(`  no number           ${digits.none}`);
  console.log(`numbers               real=${numbers.real} (${pct(numbers.real)})  virtual=${numbers.virtual} (${pct(numbers.virtual)})  masked=${numbers.masked} (${pct(numbers.masked)})`);
  if (Object.keys(realByType).length) console.log('real by source        ', JSON.stringify(realByType));
  if (sampleN) console.log('samples               ', JSON.stringify(samples, null, 2));
  console.log('written               ', OUT_FILE);
}

if (require.main === module) {
  main();
}

module.exports = { main, classify, OUT_FILE };
