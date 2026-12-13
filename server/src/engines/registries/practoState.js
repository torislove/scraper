'use strict';

/**
 * server/src/engines/registries/practoState.js
 * Practo SSR-state extractor. Practo server-renders the complete listing into
 * `window.__REDUX_STATE__`, which is richer and more stable than the CSS
 * classes (those change often; the state shape has been stable for years).
 *
 * Doctors:        listingV2.doctors.entities[*]
 * Establishments: establishments.<vertical>.<kind>.entities[*]
 *                 (each carries vn_phone_number and its nested doctors)
 *
 * Category and subcategory come from the shared classifier, like every other
 * engine. There is no Practo-only category text.
 */

const { taxonomyCategory, taxonomyKey } = require('../../taxonomy/classifier');

function extractJsonAfter(html, marker) {
  const at = String(html || '').indexOf(marker);
  if (at === -1) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  let start = -1;
  let end = -1;
  for (let i = at + marker.length; i < html.length; i += 1) {
    const c = html[i];
    if (start === -1) {
      if (c === '{') { start = i; depth = 1; }
      continue;
    }
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') { inStr = true; continue; }
    if (c === '{' || c === '[') depth += 1;
    else if (c === '}' || c === ']') {
      depth -= 1;
      if (depth === 0) { end = i + 1; break; }
    }
  }
  if (start === -1 || end === -1) return null;
  try { return JSON.parse(html.slice(start, end)); } catch (_) { return null; }
}

function extractReduxState(html) {
  return extractJsonAfter(html, 'window.__REDUX_STATE__=');
}

function absolute(url, fallbackCity) {
  const s = String(url || '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s.split('?')[0];
  if (s.startsWith('/')) return `https://www.practo.com${s}`.split('?')[0];
  return '';
}

function money(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? `₹${n}` : '';
}

/* ------------------------------------------------------------------ */
/* Every number Practo publishes                                       */
/* ------------------------------------------------------------------ */

function normalizePhoneNumber(value) {
  const raw = String(value == null ? '' : value).replace(/\(\)/g, ' ').trim();
  const m = raw.match(/(\+?\d[\d\s-]{6,18}\d)/);
  return m ? m[1].replace(/[\s-]/g, '') : '';
}

function addPhone(list, seen, number, { type = 'unknown', extension = '', source = '', masked = false } = {}) {
  const n = normalizePhoneNumber(number);
  if (!n) return;
  const key = `${n}|${type}`;
  if (seen.has(key)) return;
  seen.add(key);
  list.push({ number: n, type, extension: String(extension || ''), source, masked });
}

/**
 * Collect every phone-bearing field on a Practo entity. Practo publishes:
 *   vn_phone_number      virtual call-tracking line (what "Contact Clinic" dials)
 *   telephone / schema   same line, schema.org copy
 *   emergency_phone_number  the establishment's real emergency line (profile page)
 *   phone_number         owner's real line, masked by Practo (+919*****9)
 * Nothing is skipped: masked numbers are kept with masked:true.
 */
function collectEntityPhones(entity) {
  const e = entity && typeof entity === 'object' ? entity : {};
  const phones = [];
  const seen = new Set();
  const vn = e.vn_phone_number && typeof e.vn_phone_number === 'object'
    ? e.vn_phone_number
    : (e.vn_phone_number ? { number: e.vn_phone_number } : null);
  if (vn && vn.number) {
    // The SSR state often carries `extension: true` (a flag, not a digit
    // string). Keep only real extensions so the export never says "true".
    const ext = [vn.extension, e.extension].find((v) => typeof v === 'string' && /^\d{1,6}$/.test(v));
    addPhone(phones, seen, vn.number, {
      type: 'virtual', extension: ext || '', source: 'vn_phone_number'
    });
  }
  const schemaPhone = (e.schema && e.schema.telephone) || e.telephone;
  if (schemaPhone) addPhone(phones, seen, schemaPhone, { type: 'schema', source: 'telephone' });
  if (e.emergency_phone_number) {
    addPhone(phones, seen, e.emergency_phone_number, { type: 'emergency', source: 'emergency_phone_number' });
  }
  for (const [key, value] of Object.entries(e)) {
    if (!/phone|mobile|landline|contact_?number|telephone/i.test(key)) continue;
    if (key === 'phone_number') {
      addPhone(phones, seen, value, { type: 'owner', source: key, masked: /\*/.test(String(value)) });
    } else if (!['vn_phone_number', 'emergency_phone_number', 'telephone'].includes(key)) {
      addPhone(phones, seen, value, { type: 'other', source: key });
    }
  }
  return phones;
}

/** Every `"*phone*": "..."` field plus tel: links on a Practo profile page. */
function parseProfilePhones(html) {
  const text = String(html || '');
  const phones = [];
  const seen = new Set();
  for (const m of text.matchAll(/"([a-zA-Z_]*(?:phone|mobile|landline|telephone)[a-zA-Z_]*)"\s*:\s*"([^"]{4,40})"/g)) {
    const key = m[1];
    const value = m[2];
    const type = key === 'emergency_phone_number' ? 'emergency'
      : key === 'vn_phone_number' ? 'virtual'
        : key === 'phone_number' ? 'owner' : (key === 'telephone' ? 'schema' : 'other');
    addPhone(phones, seen, value, { type, source: key, masked: /\*/.test(value) });
  }
  for (const m of text.matchAll(/tel:([+0-9][0-9\s\-()]{7,18})/g)) {
    addPhone(phones, seen, m[1], { type: 'tel_link', source: 'tel:' });
  }
  return phones;
}

function mergePhones(target, additions) {
  if (!Array.isArray(target) || !Array.isArray(additions)) return target;
  const key = (p) => `${p.number}|${p.type}`;
  const seen = new Set(target.map(key));
  for (const p of additions) {
    if (!p || !p.number) continue;
    const k = key(p);
    if (seen.has(k)) continue;
    seen.add(k);
    target.push(p);
  }
  return target;
}

/** Choose the best callable number: virtual line first, then emergency. */
function primaryPhoneFrom(phones) {
  if (!Array.isArray(phones) || phones.length === 0) return { number: '', extension: '' };
  const order = ['virtual', 'emergency', 'tel_link', 'schema', 'owner', 'other', 'unknown'];
  for (const type of order) {
    const hit = phones.find((p) => p.type === type && !p.masked && p.number);
    if (hit) return { number: hit.number, extension: hit.extension || '' };
  }
  const masked = phones.find((p) => p.number);
  return { number: masked ? masked.number : '', extension: masked?.extension || '' };
}

function joinAddress(practice, city, fallbackLocality) {
  const p = practice && typeof practice === 'object' ? practice : {};
  const parts = [
    p.address_line1,
    p.address_line2,
    p.locality || fallbackLocality,
    city,
    p.zipcode
  ].map((x) => String(x || '').trim()).filter(Boolean);
  return parts.join(', ');
}

/** Map one doctor entity from listing JSON or SSR state to a raw lead. */
function mapDoctorEntity(entity, { city, category } = {}) {
  const e = entity || {};
  const practice = e.practice && typeof e.practice === 'object' ? e.practice : {};
  const name = String(e.doctor_name || e.name || '').trim();
  if (!name) return null;
  const specRaw = e.specialization || e.speciality || (Array.isArray(e.specialties) ? e.specialties[0] : '') || '';
  const speciality = String(
    specRaw && typeof specRaw === 'object'
      ? (specRaw.name || specRaw.label || specRaw.title || specRaw.speciality || '')
      : specRaw
  ).trim();
  const clinic = String(e.clinic_name || practice.name || '').trim();
  const locality = String(e.locality || practice.locality || '').trim();
  const fee = e.consultation_fees ?? practice.consultation_fees;
  const experience = Number(e.experience_years);
  const reviews = Number(e.reviews_count);
  const rating = Number(e.rating ?? e.practice_rating ?? e.clinic_score);

  return {
    relationId: e.id != null ? String(e.id) : '',
    doctorId: e.doctor_id != null ? String(e.doctor_id) : '',
    practiceId: e.practice_id != null ? String(e.practice_id) : '',
    name,
    category: taxonomyCategory(speciality || category, 'Healthcare'),
    subcategory: taxonomyKey(speciality || category, ''),
    matchedSubcategory: speciality || category || '',
    kind: 'doctor',
    specialities: speciality ? [speciality] : [],
    address: joinAddress(practice, city, locality) || [locality, city].filter(Boolean).join(', '),
    locality: locality || city || '',
    city: city || practice.city || '',
    state: String(practice.state || '').trim(),
    country: String(practice.country || 'India').toUpperCase().startsWith('IND') ? 'IN' : 'IN',
    pincode: String(practice.zipcode || '').trim(),
    lat: Number.isFinite(Number(e.latitude ?? practice.latitude)) ? Number(e.latitude ?? practice.latitude) : null,
    lng: Number.isFinite(Number(e.longitude ?? practice.longitude)) ? Number(e.longitude ?? practice.longitude) : null,
    consultationFee: money(fee),
    experience: Number.isFinite(experience) && experience > 0 ? `${experience} years experience` : '',
    rating: Number.isFinite(rating) && rating > 0 ? rating : null,
    reviewsCount: Number.isFinite(reviews) && reviews > 0 ? reviews : null,
    clinicAffiliation: clinic,
    practoUrl: absolute(e.profile_url || e.translated_new_slug || e.new_slug, city),
    entityType: 'individual',
    source: 'practo_registry',
    verified: true
  };
}

/** Map one establishment entity (hospital / clinic) to a raw lead. */
function mapEstablishmentEntity(entity, { city, category } = {}) {
  const e = entity || {};
  const name = String(e.name || '').trim();
  if (!name) return null;
  const type = String(e.practice_type || '').trim();
  const phones = collectEntityPhones(e);
  const primary = primaryPhoneFrom(phones);
  const feeLow = Number(e.min_price);
  const feeHigh = Number(e.max_price);
  const fee = Number.isFinite(feeLow) && feeLow > 0
    ? (Number.isFinite(feeHigh) && feeHigh > 0 && feeHigh !== feeLow ? `₹${feeLow} - ₹${feeHigh}` : `₹${feeLow}`)
    : '';
  const rating = Number(e.rating);
  const reviews = Number(e.reviews_count);
  const year = Number(e.year_established);
  const specialityText = String(e.speciality_text || '').trim();
  const doctorsCount = Number(e.doctors_count);
  const rawSpecs = [];
  if (specialityText) rawSpecs.push(specialityText);
  if (Array.isArray(e.specialities)) {
    for (const s of e.specialities) {
      const lbl = typeof s === 'object' && s ? (s.name || s.label || s.title || s.speciality || '') : s;
      if (String(lbl || '').trim()) rawSpecs.push(String(lbl).trim());
    }
  }
  if (Array.isArray(e.departments)) {
    for (const d of e.departments) {
      const lbl = typeof d === 'object' && d ? (d.name || d.label || '') : d;
      if (String(lbl || '').trim()) rawSpecs.push(String(lbl).trim());
    }
  }
  if (category && !/^(?:hospitals?|clinics?)$/i.test(String(category))) {
    rawSpecs.push(String(category).replace(/-/g, ' ').trim());
  }
  const specialities = [...new Set(rawSpecs.filter(Boolean))];

  return {
    practiceId: String(e.id || ''),
    name,
    category: taxonomyCategory(type || category, specialityText || 'Healthcare'),
    subcategory: taxonomyKey(type || category, ''),
    matchedSubcategory: specialityText || type || category || '',
    kind: /clinic|nursing/i.test(String(type || category || '')) ? 'clinic' : 'hospital',
    specialities,
    address: joinAddress(e, city, e.locality) || [e.locality, city].filter(Boolean).join(', '),
    locality: String(e.locality || '').trim() || city || '',
    city: city || String(e.city || ''),
    country: 'IN',
    pincode: String(e.zipcode || '').trim(),
    lat: Number.isFinite(Number(e.latitude)) ? Number(e.latitude) : null,
    lng: Number.isFinite(Number(e.longitude)) ? Number(e.longitude) : null,
    phone: primary.number,
    phones,
    phoneExtension: primary.extension,
    consultationFee: fee,
    rating: Number.isFinite(rating) && rating > 0 ? rating : null,
    reviewsCount: Number.isFinite(reviews) && reviews > 0 ? reviews : null,
    yearEstablished: Number.isFinite(year) && year > 0 ? year : null,
    doctorsCount: Number.isFinite(doctorsCount) && doctorsCount > 0 ? doctorsCount : null,
    clinicAffiliation: name,
    practoUrl: absolute(e.profile_url || e.slug, city),
    relationsUrl: absolute(e.relations_url, city),
    entityType: 'establishment',
    source: 'practo_registry',
    verified: true
  };
}

/** Identify a Practo establishment object even when it has no virtual phone number. */
function isEstablishmentNode(node) {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return false;
  const name = String(node.name || '').trim();
  if (!name || name.length < 3) return false;
  if (node.vn_phone_number) return true;
  const profileUrl = String(node.profile_url || node.slug || '');
  if (/\/(?:hospital|clinic)\//i.test(profileUrl)) return true;
  if (node.practice_type && (node.id != null || node.locality || node.address_line1)) return true;
  if (node.doctors_count != null && (node.locality || node.address_line1 || node.city)) return true;
  return false;
}

/** Collect every establishment object anywhere in the `establishments` slice. */
function parseEstablishmentPage(html, ctx = {}) {
  const state = extractReduxState(html);
  if (!state) return { establishments: [], doctors: [], localities: [], total: null };

  const establishments = [];
  const doctors = [];
  const localities = new Set();
  const seenEst = new Set();
  const seenDoc = new Set();

  const slice = state.establishments || {};
  const walk = (node, depth) => {
    if (!node || typeof node !== 'object' || depth > 8) return;
    if (Array.isArray(node)) {
      node.slice(0, 200).forEach((v) => walk(v, depth + 1));
      return;
    }
    if (isEstablishmentNode(node)) {
      const id = String(node.id || `${node.name}|${node.locality || ''}`);
      if (!seenEst.has(id)) {
        seenEst.add(id);
        const mapped = mapEstablishmentEntity(node, ctx);
        if (mapped) {
          establishments.push(mapped);
          if (mapped.locality) localities.add(mapped.locality);
        }
      }
      const nested = node.doctors && node.doctors.entities ? Object.values(node.doctors.entities) : [];
      for (const d of nested.slice(0, 200)) {
        const rel = String(d.practice_relation_id || d.id || '');
        if (!rel || seenDoc.has(rel)) continue;
        seenDoc.add(rel);
        const mapped = mapDoctorEntity({
          ...d,
          id: d.practice_relation_id,
          practice_id: node.id,
          clinic_name: node.name,
          locality: node.locality,
          latitude: node.latitude,
          longitude: node.longitude,
          practice: {
            name: node.name, locality: node.locality, address_line1: node.address_line1,
            address_line2: node.address_line2, zipcode: node.zipcode, latitude: node.latitude,
            longitude: node.longitude, city: node.city
          }
        }, ctx);
        if (mapped) doctors.push(mapped);
      }
    }
    for (const value of Object.values(node)) walk(value, depth + 1);
  };
  walk(slice, 0);

  const totalMatch = String(html).match(/([\d,]+)\s*(?:Hospitals|Clinics|Doctors)\s+in\s+/i);
  return {
    establishments,
    doctors,
    localities: [...localities],
    total: totalMatch ? Number(totalMatch[1].replace(/,/g, '')) : null
  };
}

/** Parse one JSON listing page into { relations, total }. */
function parseDoctorSearchPayload(payload, ctx = {}) {
  const j = payload || {};
  const doctors = j.doctors || {};
  const entities = doctors.entities || {};
  const items = Array.isArray(doctors.items) ? doctors.items : [];
  const relations = [];
  for (const item of items) {
    const entity = entities[item.id] || entities[item] || item;
    const mapped = mapDoctorEntity(entity, ctx);
    if (mapped) relations.push(mapped);
  }
  const found = j.listing_data && (j.listing_data.doctors_found ?? j.listing_data.total_results);
  return {
    relations,
    total: Number.isFinite(Number(found)) ? Number(found) : null,
    rawCount: items.length
  };
}

module.exports = {
  extractReduxState,
  extractJsonAfter,
  isEstablishmentNode,
  mapDoctorEntity,
  mapEstablishmentEntity,
  parseEstablishmentPage,
  parseDoctorSearchPayload,
  normalizePhoneNumber,
  collectEntityPhones,
  parseProfilePhones,
  mergePhones,
  primaryPhoneFrom
};
