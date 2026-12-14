import { getCountryByCode, COUNTRIES } from '../countries.js';
import { humanizeSlug, slugify } from './locationMatrix.js';

const SUPPORTED_SET = new Set(COUNTRIES.map((c) => c.code.toUpperCase()));

/**
 * Resolves any dynamic /leads/:cc/:state/:city/:category (or 2-segment /leads/:cc/:state/:city)
 * URL within the 5 supported markets (IN, US, GB, AU, AE) into full SEO metadata + prefill params,
 * returning null for unsupported country codes so invalid markets stay strictly noindexed.
 */
export function resolveDynamicSeoRoute({
  countryCode,
  stateSlug = '',
  citySlug = '',
  categorySlug = '',
  staticPagesByPath = new Map()
}) {
  const cc = String(countryCode || '').toUpperCase().trim();
  if (!SUPPORTED_SET.has(cc)) return null;
  const country = getCountryByCode(cc);
  const sSlug = slugify(stateSlug);
  const cSlug = slugify(citySlug);
  const catSlug = slugify(categorySlug);

  if (sSlug && cSlug && catSlug) {
    const exactPath = `/leads/${cc.toLowerCase()}/${sSlug}/${cSlug}/${catSlug}`;
    const staticHit = staticPagesByPath.get(exactPath);
    if (staticHit) return staticHit;

    const state = humanizeSlug(sSlug);
    const city = humanizeSlug(cSlug);
    const category = humanizeSlug(catSlug);
    return {
      countryCode: country.code,
      countryName: country.name,
      countrySlug: cc.toLowerCase(),
      state,
      stateSlug: sSlug,
      city,
      citySlug: cSlug,
      category,
      categorySlug: catSlug,
      path: exactPath,
      title: `${category} in ${city}, ${state} — Leads, Phones & WhatsApp | Scraper`,
      description: `Extract verified ${category.toLowerCase()} leads in ${city}, ${state} (${country.name}) across every ward and spatial zone. Instant mobile phones, WhatsApp links, CSV/vCard & 1 Free Test Scrape.`,
      hierarchy: country.adminHierarchy,
      isDynamic: true
    };
  }

  if (sSlug && cSlug) {
    const state = humanizeSlug(sSlug);
    const city = humanizeSlug(cSlug);
    const defaultCat = country.vocabulary[0]?.category || 'Hospitals';
    return {
      countryCode: country.code,
      countryName: country.name,
      countrySlug: cc.toLowerCase(),
      state,
      stateSlug: sSlug,
      city,
      citySlug: cSlug,
      category: defaultCat,
      categorySlug: slugify(defaultCat),
      path: `/leads/${cc.toLowerCase()}/${sSlug}/${cSlug}`,
      title: `Local Business Leads in ${city}, ${state} (${country.name}) | Scraper`,
      description: `Search any business category in ${city}, ${state} (${country.name}) using Scraper's ~80 MB User-RAM all-zones extractor. Test 1 Free Live Scrape today.`,
      hierarchy: country.adminHierarchy,
      isDynamic: true
    };
  }

  if (sSlug) {
    const state = humanizeSlug(sSlug);
    const defaultCat = country.vocabulary[0]?.category || 'Hospitals';
    return {
      countryCode: country.code,
      countryName: country.name,
      countrySlug: cc.toLowerCase(),
      state,
      stateSlug: sSlug,
      city: state,
      citySlug: sSlug,
      category: defaultCat,
      categorySlug: slugify(defaultCat),
      path: `/leads/${cc.toLowerCase()}/${sSlug}`,
      title: `Business & B2B Leads in ${state}, ${country.name} | Scraper`,
      description: `Extract businesses across every district, town, and city in ${state}, ${country.name} with Scraper Master & Client. Includes 1 Free Test Scrape.`,
      hierarchy: country.adminHierarchy,
      isDynamic: true
    };
  }

  return null;
}
