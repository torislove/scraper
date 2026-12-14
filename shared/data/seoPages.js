import { COMPARE_PAGES } from './seo/compareCatalog.js';
import { PILLAR_PAGES } from './seo/pillarCatalog.js';
import {
  GLOBAL_CITY_MATRIX,
  CORE_CATEGORIES,
  slugify,
  humanizeSlug,
  buildStaticSeoPages,
  buildLocationFaqs
} from './seo/locationMatrix.js';
import { resolveDynamicSeoRoute } from './seo/dynamicSeoResolver.js';

export const SEO_PAGES = buildStaticSeoPages();
const pagesByPath = new Map(SEO_PAGES.map((p) => [p.path, p]));

export {
  COMPARE_PAGES,
  PILLAR_PAGES,
  GLOBAL_CITY_MATRIX,
  CORE_CATEGORIES,
  slugify,
  humanizeSlug,
  buildLocationFaqs
};

export function getSeoPagesForCountry(countryCode) {
  const cc = String(countryCode || '').toUpperCase().trim();
  return SEO_PAGES.filter((p) => p.countryCode === cc);
}

export function getSeoPage(countryCode, stateSlug, citySlug, categorySlug) {
  const path = `/leads/${String(countryCode || '').toLowerCase()}/${slugify(stateSlug)}/${slugify(citySlug)}/${slugify(categorySlug)}`;
  return pagesByPath.get(path) || null;
}

export function resolveSeoLocationGuide({ countryCode, stateSlug, citySlug, categorySlug }) {
  return resolveDynamicSeoRoute({
    countryCode,
    stateSlug,
    citySlug,
    categorySlug,
    staticPagesByPath: pagesByPath
  });
}

export function getComparePage(slug) {
  const clean = String(slug || '').toLowerCase().trim();
  const normalized = clean === 'justdial-scraper-alternative' ? 'justdial-extractor-alternative' : clean;
  return COMPARE_PAGES.find((p) => p.slug === normalized) || null;
}

export function getPillarPage(slug) {
  const clean = String(slug || '').toLowerCase().trim();
  return PILLAR_PAGES.find((p) => p.slug === clean) || null;
}
