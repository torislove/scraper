'use strict';

/**
 * server/src/engines/registries/nppesEngine.js
 * Official US Federal CMS NPPES Doctor, Clinic & Hospital Registry API.
 * 100% Free, Official US Government Data, Zero API Cost, Zero Chromium.
 *
 * Deep mode pages with `skip` (200 per request) until the city/state/taxonomy
 * universe is exhausted, so a sweep returns every matching provider rather
 * than the first page. `entityType: 'organization'` switches to NPI-2 for
 * hospitals and clinics.
 */

const { normalizeLead } = require('../contract');
const { parsePhoneDetails } = require('../phoneUtils');
const { isUnsafeLeadOrUrl } = require('../../taxonomy/safetyFilter');
const { classifyQuery, passesUniversalPurityGate } = require('../../taxonomy/classifier');

const US_STATE_BY_CITY = {
  dallas: 'TX', houston: 'TX', austin: 'TX', sanantonio: 'TX', fortworth: 'TX', plano: 'TX', frisco: 'TX', irving: 'TX', arlington: 'TX',
  newyork: 'NY', nyc: 'NY', buffalo: 'NY', albany: 'NY',
  losangeles: 'CA', sanfrancisco: 'CA', sandiego: 'CA', sanjose: 'CA', sacramento: 'CA', fresno: 'CA', oakland: 'CA',
  chicago: 'IL', miami: 'FL', orlando: 'FL', tampa: 'FL', jacksonville: 'FL', atlanta: 'GA', seattle: 'WA', boston: 'MA',
  phoenix: 'AZ', denver: 'CO', philadelphia: 'PA', detroit: 'MI', troy: 'MI', charlotte: 'NC', raleigh: 'NC', nashville: 'TN',
  lasvegas: 'NV', portland: 'OR', baltimore: 'MD', columbus: 'OH', indianapolis: 'IN', milwaukee: 'WI', minneapolis: 'MN', neworleans: 'LA'
};

const TAXONOMY_MAP = {
  pediatric: 'Pediatrics', pediatrician: 'Pediatrics', dental: 'Dentist', dentist: 'Dentist', dentists: 'Dentist',
  orthodont: 'Orthodontics and Dentofacial Orthopedics', orthopedic: 'Orthopaedic Surgery', orthopedist: 'Orthopaedic Surgery',
  ophthalmolog: 'Ophthalmology', eye: 'Ophthalmology',
  ent: 'Otolaryngology', otolaryngolog: 'Otolaryngology', gastroenterolog: 'Gastroenterology', urolog: 'Urology',
  nephrolog: 'Nephrology', oncolog: 'Medical Oncology', endocrinolog: 'Endocrinology, Diabetes & Metabolism', diabetolog: 'Endocrinology, Diabetes & Metabolism',
  pulmonolog: 'Pulmonary Disease', psychiatr: 'Psychiatry', gynecolog: 'Obstetrics & Gynecology', 'ob-gyn': 'Obstetrics & Gynecology',
  cardiology: 'Cardiovascular Disease', cardiologist: 'Cardiovascular Disease', cardiac: 'Cardiovascular Disease',
  dermatology: 'Dermatology', dermatologist: 'Dermatology',
  neurology: 'Neurology', neurologist: 'Neurology', neurosurg: 'Neurological Surgery',
  physiotherap: 'Physical Therapist', surgeon: 'Surgery', hospital: 'General Acute Care Hospital', clinic: 'Clinic/Center',
  doctor: 'Internal Medicine', doctors: 'Internal Medicine', physician: 'Family Medicine'
};

const PAGE_SIZE = 200;
const MAX_DEEP_RECORDS = 1200;

function resolveTaxonomy(category = '') {
  const low = String(category || '').toLowerCase().trim();
  for (const [key, desc] of Object.entries(TAXONOMY_MAP)) {
    if (low.includes(key)) return desc;
  }
  // NPPES rejects "Allopathic & Osteopathic Physicians" (error 14); an empty
  // description lists all individual providers instead.
  return '';
}

function resolveState(city = '') {
  const clean = String(city || '').toLowerCase().replace(/[^a-z]/g, '');
  return US_STATE_BY_CITY[clean] || '';
}

function buildQuery({ city, state, taxonomyDesc, enumeration, limit, skip }) {
  const params = new URLSearchParams({ version: '2.1', city, limit: String(limit) });
  if (skip) params.set('skip', String(skip));
  if (taxonomyDesc) params.set('taxonomy_description', taxonomyDesc);
  if (state) params.set('state', state);
  params.set('enumeration_type', enumeration);
  return params;
}

async function fetchPage(params, signal) {
  try {
    const res = await fetch(`https://npiregistry.cms.hhs.gov/api/?${params.toString()}`, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/128.0.0.0 Safari/537.36'
      },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(12000)]) : AbortSignal.timeout(12000)
    });
    if (!res.ok) return null;
    return res.json().catch(() => null);
  } catch (_) {
    return null;
  }
}

function toRawLead(r, { city, state, taxonomyDesc, isOrganization }) {
  const basic = r.basic || {};
  const firstName = (basic.first_name || '').trim();
  const lastName = (basic.last_name || '').trim();
  const credential = (basic.credential || (String(taxonomyDesc).includes('Dentist') ? 'DDS' : 'MD')).trim();
  let fullName = '';
  if (isOrganization) {
    fullName = (basic.organization_name || '').trim();
  } else if (lastName) {
    fullName = `Dr. ${firstName} ${lastName}, ${credential}`.trim();
  } else if (basic.organization_name) {
    fullName = basic.organization_name.trim();
  }
  if (!fullName) return null;

  const addr = (r.addresses || []).find((a) => a.address_purpose === 'LOCATION') || r.addresses?.[0] || {};
  const tax = (r.taxonomies || [])[0] || {};
  const phoneInfo = addr.telephone_number ? parsePhoneDetails(addr.telephone_number, 'US') : null;
  const formattedPhone = phoneInfo?.primary || addr.telephone_number || '';

  return {
    name: fullName,
    category: tax.desc ? `${tax.desc} · ${isOrganization ? 'Clinics & Hospitals' : 'Doctor'}` : 'Doctors & Medical Practitioners',
    matchedSubcategory: tax.desc || taxonomyDesc,
    address: `${addr.address_1 || ''}, ${addr.city || city}, ${addr.state || state || 'US'} ${addr.postal_code || ''}`.trim(),
    locality: addr.city || city,
    city: addr.city || city,
    state: addr.state || state || '',
    pincode: String(addr.postal_code || ''),
    country: 'US',
    phone: formattedPhone,
    mobilePhone: phoneInfo?.mobile || '',
    landlinePhone: phoneInfo?.landline || '',
    isMobile: Boolean(phoneInfo?.isMobile),
    isLandline: Boolean(phoneInfo?.isMobile ? false : phoneInfo?.isLandline),
    whatsappAvailable: Boolean(phoneInfo?.isMobile && phoneInfo?.whatsappLink),
    whatsappLink: phoneInfo?.isMobile ? (phoneInfo?.whatsappLink || '') : '',
    npi: r.number ? String(r.number) : '',
    profileUrl: r.number ? `https://npiregistry.cms.hhs.gov/provider-view/${r.number}` : '',
    entityType: isOrganization ? 'establishment' : 'individual',
    source: 'us_nppes_registry',
    verified: Boolean(formattedPhone)
  };
}

async function scrapeUsNppesDoctors({
  city = 'Dallas',
  category = 'doctors',
  limit = 20,
  deep = false,
  maxRecords = MAX_DEEP_RECORDS,
  entityType = 'individual',
  onLead,
  signal
}) {
  const cleanCity = String(city || 'Dallas').split(',')[0].trim();
  const state = resolveState(cleanCity);
  const taxonomyDesc = resolveTaxonomy(category);
  const puritySpec = classifyQuery(category, 'US');
  const isOrganization = entityType === 'organization';
  const enumeration = isOrganization ? 'NPI-2' : 'NPI-1';
  const collected = [];
  const seen = new Set();

  const ingest = (data) => {
    for (const r of data?.results || []) {
      if (signal?.aborted) break;
      const raw = toRawLead(r, { city: cleanCity, state, taxonomyDesc, isOrganization });
      if (!raw) continue;
      const key = raw.npi || raw.name.toLowerCase();
      if (seen.has(key)) continue;
      const lead = normalizeLead(raw, 'us_nppes_registry');
      if (isUnsafeLeadOrUrl(lead) || !passesUniversalPurityGate(lead, puritySpec)) continue;
      seen.add(key);
      collected.push(lead);
      if (typeof onLead === 'function') onLead(lead);
    }
  };

  // Fast path: single request.
  if (!deep) {
    let data = await fetchPage(buildQuery({ city: cleanCity, state, taxonomyDesc, enumeration, limit }), signal);
    if (taxonomyDesc && !data?.results?.length) {
      const retry = buildQuery({ city: cleanCity, state, taxonomyDesc: '', enumeration, limit });
      data = await fetchPage(retry, signal);
    }
    ingest(data);
    return collected;
  }

  // Deep path: page until exhausted (city caps at 1200 records per query).
  let skip = 0;
  let taxonomyFallbackUsed = false;
  let exhausted = false;
  while (!signal?.aborted && skip < maxRecords && !exhausted) {
    let data = await fetchPage(
      buildQuery({ city: cleanCity, state, taxonomyDesc, enumeration, limit: PAGE_SIZE, skip }),
      signal
    );
    if (taxonomyDesc && !taxonomyFallbackUsed && (!data?.results || data.results.length === 0)) {
      taxonomyFallbackUsed = true;
      data = await fetchPage(
        buildQuery({ city: cleanCity, state, taxonomyDesc: '', enumeration, limit: PAGE_SIZE, skip }),
        signal
      );
    }
    const rows = data?.results || [];
    if (rows.length === 0) { exhausted = true; break; }
    ingest(data);
    if (rows.length < PAGE_SIZE) { exhausted = true; break; }
    skip += PAGE_SIZE;
  }

  return collected;
}

/** Hospitals + clinics (NPI-2 organizations) for a US city. */
async function scrapeUsNppesOrganizations({ city = 'Dallas', category = 'hospitals', limit = 200, deep = true, onLead, signal }) {
  return scrapeUsNppesDoctors({ city, category, limit, deep, entityType: 'organization', onLead, signal });
}

module.exports = {
  scrapeUsNppesDoctors,
  scrapeUsNppesOrganizations
};