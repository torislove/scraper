'use strict';

/**
 * server/src/master/scopeKeywords.js
 * Single source of truth for "whatever the country calls it" administrative
 * level-2 keywords (district / county / parish / borough / mandal / tehsil /
 * taluk / lga / shire / emirate / freezone ...).
 *
 * Used by:
 *  - dispatchPlanner.resolveTargetZones (auto scope detection)
 *  - masterGeoEngine level-2 suffix hints
 * Keep in sync with adminRegistry.js districtSuffixRe when adding countries.
 */

const SCOPE_KEYWORDS = {
  IN: ['district', 'dist', 'zilla', 'mandal', 'mandalam', 'mandals', 'mandalamu',
    'tehsil', 'taluk', 'thath', 'ward', 'zone', 'division'],
  US: ['county', 'parish', 'borough', 'municipality'],
  GB: ['borough', 'city of', 'metropolitan', 'county', 'shire', 'unitary', 'greater'],
  AU: ['lga', 'shire', 'suburb', 'city', 'region', 'council', 'greater'],
  AE: ['emirate', 'district', 'freezone', 'free zone', 'region', 'municipality'],
  CA: ['regional municipality', 'region', 'municipality', 'county', 'metro', 'division'],
  DE: ['bezirk', 'landkreis', 'kreis', 'region', 'gemeinde'],
  FR: ['departement', 'département', 'metropole', 'métropole', 'arrondissement', 'region'],
  IE: ['county', 'city', 'borough', 'region'],
  NZ: ['region', 'district', 'city', 'territorial authority'],
  SG: ['region', 'district', 'area', 'cdc', 'planning area']
};

// Universal keywords that always signal level-2 territory, regardless of country.
const UNIVERSAL_KEYWORDS = ['district', 'county', 'emirate'];

function stripDiacriticScope(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/**
 * Detect whether a typed location string carries an administrative level-2
 * keyword for the given country (or a universal one).
 * Returns { hasLevel2, keyword, country } — never throws.
 */
function detectScopeKeyword(text, country = 'IN') {
  const cc = String(country || 'IN').toUpperCase();
  const hay = stripDiacriticScope(text);
  if (!hay.trim()) return { hasLevel2: false, keyword: '', country: cc };

  const words = new Set(SCOPE_KEYWORDS[cc] || []);
  for (const w of UNIVERSAL_KEYWORDS) words.add(w);

  // Multi-word phrases first (e.g. "city of", "free zone").
  for (const kw of words) {
    if (kw.includes(' ')) {
      const re = new RegExp(`\\b${kw.replace(/ /g, '\\s+')}\\b`, 'i');
      if (re.test(hay)) return { hasLevel2: true, keyword: kw, country: cc };
    }
  }
  // Single-word keywords with word boundaries (handles plurals like "mandals").
  for (const kw of words) {
    if (kw.includes(' ')) continue;
    const re = new RegExp(`\\b${kw}s?\\b`, 'i');
    if (re.test(hay)) return { hasLevel2: true, keyword: kw, country: cc };
  }
  return { hasLevel2: false, keyword: '', country: cc };
}

module.exports = { SCOPE_KEYWORDS, UNIVERSAL_KEYWORDS, detectScopeKeyword };