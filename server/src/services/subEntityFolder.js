'use strict';

/**
 * server/src/services/subEntityFolder.js
 * Folds campus / complex sub-entities (blocks, gates, departments, libraries,
 * auditoriums, hostels, gardens, guest houses) onto their parent Golden Lead
 * BEFORE suppressing them — preserving valid institutional phones & websites
 * while keeping exported lead lists 100% noise-free.
 */

const { haversineKm } = require('../geo/osmPolygon');

const SUB_ENTITY_RE = /(?:\b(?:u|s\s*&\s*h|hi[\s-]*tech|admin|academic|science|civil|mech|cse|ece|eee|it|[a-z])\s*[-\u2013]?\s*block\b|\b(?:south|north|east|west|main|lh|bh)\s*(?:\([^)]+\)\s*)?gate\b|\bdepartment\s+of\b|\b(?:ece|cse|eee|it|mech|civil)\s+department\b|\b(?:outpatient|emergency|cardiology|oncology|orthopaedic|pediatric|radiology|pathology|billing)\s+(?:department|wing|unit|block)\b|\b(?:hospital\s+pharmacy|opd\s+block|icu\s+wing|nicu\s+wing|casualty\s+ward)\b|\b(?:main\s*library|university\s*library|central\s*library|auditorium|open\s*air\s*theatre|herbal\s*garden|guest\s*house|boys'?\s*hostel|girls'?\s*hostel|men'?s\s*hostel|ladies'?\s*hostel|student\s*dormitory)\b)/i;

const GENERIC_PARENT_WORDS = new Set([
  'the', 'and', 'of', 'for', 'in', 'at', 'college', 'colleges', 'university', 'institute',
  'school', 'hospital', 'medical', 'engineering', 'pharmacy', 'degree', 'junior', 'govt', 'government'
]);

function isSubEntityLead(lead = {}) {
  const name = String(lead?.name || '').trim();
  const cat = String(lead?.category || '').trim();
  if (!name) return false;
  if (SUB_ENTITY_RE.test(name)) return true;
  if (/\b(?:student\s*dormitory|university\s*library|auditorium|hospital\s*department)\b/i.test(cat)) return true;
  return false;
}

function significantTokens(name = '') {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !GENERIC_PARENT_WORDS.has(w));
}

function findMatchingParent(sub, parents) {
  const sTokens = new Set(significantTokens(sub.name));
  const sLat = Number(sub.lat);
  const sLng = Number(sub.lng);
  const sHasCoords = Number.isFinite(sLat) && Number.isFinite(sLng) && (sLat !== 0 || sLng !== 0);

  let best = null;
  let bestScore = 0;
  for (const p of parents) {
    const pTokens = significantTokens(p.name);
    let overlap = 0;
    for (const t of pTokens) {
      if (sTokens.has(t)) overlap += 1;
    }
    const pLat = Number(p.lat);
    const pLng = Number(p.lng);
    const pHasCoords = Number.isFinite(pLat) && Number.isFinite(pLng) && (pLat !== 0 || pLng !== 0);
    const closeGeo = sHasCoords && pHasCoords && haversineKm(sLat, sLng, pLat, pLng) <= 0.35;
    const sameDomain = Boolean(sub.website && p.website && sub.website.toLowerCase().replace(/^https?:\/\/(?:www\.)?/, '').split('/')[0] === p.website.toLowerCase().replace(/^https?:\/\/(?:www\.)?/, '').split('/')[0]);
    const subDig = String(sub.mobilePhone || sub.phone || '').replace(/\D/g, '').slice(-10);
    const parDig = String(p.mobilePhone || p.phone || '').replace(/\D/g, '').slice(-10);
    const samePhone = Boolean(subDig.length >= 10 && subDig === parDig);
    const score = (overlap * 2) + (closeGeo ? 2 : 0) + (sameDomain ? 3 : 0) + (samePhone ? 4 : 0);
    if ((overlap >= 1 && (closeGeo || sameDomain || samePhone)) || (overlap >= 2) || sameDomain || (samePhone && overlap >= 1)) {
      if (score > bestScore) {
        bestScore = score;
        best = p;
      }
    }
  }
  return best;
}

function foldCampusSubEntities(leads = []) {
  if (!Array.isArray(leads) || leads.length === 0) return { kept: [], foldedCount: 0, droppedCount: 0 };
  const parents = [];
  const subs = [];
  for (const lead of leads) {
    if (!lead || typeof lead !== 'object') continue;
    if (isSubEntityLead(lead)) subs.push(lead);
    else parents.push({ ...lead });
  }

  let foldedCount = 0;
  for (const sub of subs) {
    const parent = findMatchingParent(sub, parents);
    if (!parent) continue;
    let copied = false;
    for (const field of ['mobilePhone', 'landlinePhone', 'phone', 'whatsappLink', 'website', 'email', 'instagram', 'facebook', 'linkedin', 'youtube']) {
      if (!parent[field] && sub[field]) {
        parent[field] = sub[field];
        copied = true;
      }
    }
    if (!parent.isMobile && sub.isMobile) {
      parent.isMobile = true;
      parent.mobileVerified = sub.mobileVerified || 'Yes';
      parent.whatsappAvailable = Boolean(parent.whatsappLink || parent.mobilePhone);
    }
    const mergedPhones = Array.from(new Set([...(Array.isArray(parent.phones) ? parent.phones : []), ...(Array.isArray(sub.phones) ? sub.phones : []), sub.phone, sub.mobilePhone, sub.landlinePhone].filter(Boolean)));
    if (mergedPhones.length > (parent.phones?.length || 0)) {
      parent.phones = mergedPhones;
      copied = true;
    }
    if (copied) foldedCount += 1;
  }

  return { kept: parents, foldedCount, droppedCount: subs.length };
}

module.exports = {
  isSubEntityLead,
  foldCampusSubEntities
};
