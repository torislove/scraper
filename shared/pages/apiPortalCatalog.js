/**
 * shared/pages/apiPortalCatalog.js
 * Strictly 3 bundled APIs for Client + 3 bundled APIs for Master,
 * with live examples, suggestions, code snippets, and copy-paste AI prompts.
 */

export const BUNDLED_APIS = {
  client: [
    {
      id: 'client-taxonomies',
      step: '01',
      method: 'GET',
      title: 'Categories & Taxonomies API',
      path: '/api/v1/client/taxonomies?country=IN&q=hospitals',
      summary: 'Fetch every umbrella, all localized subcategories (e.g. all 25 Hospital subcategories, all 26 Doctor specialties), autocomplete suggestions, and registry slugs in one call.',
      suggestions: [
        'Hospitals (25 subcategories)',
        'Doctors & Clinics (26 specialties)',
        'Dental & Oral Care',
        'Schools & Colleges',
        'Hotels, Salons, Contractors, Lawyers'
      ],
      sampleBody: null,
      sampleResponse: {
        ok: true,
        edition: 'client',
        country: 'IN',
        query: 'hospitals',
        umbrellaCount: 18,
        matchedSubcategories: [
          'Multi-Speciality Hospitals',
          'Super Speciality Hospitals',
          'Eye Hospitals & Eye Clinics',
          'Orthopedic Hospitals & Bone Joint Clinics',
          'Maternity, Gynecology & IVF Centers'
        ],
        registrySlugs: { establishmentSlugs: ['hospitals', 'multispeciality-hospitals', 'eye-hospitals', '...'], isBroad: true }
      }
    },
    {
      id: 'client-zones',
      step: '02',
      method: 'GET',
      title: 'Zones API',
      path: '/api/v1/client/zones?city=Agra&country=IN&zoneMode=all',
      summary: 'Resolve every named neighborhood plus gap-filled spatial grid sectors for any city across all supported countries instantaneously.',
      suggestions: [
        'Agra, IN (140 zones)',
        'Kolkata, IN (53 zones)',
        'Hyderabad, IN (506 zones)',
        'London, GB (444 zones)',
        'Dubai, AE (223 zones)'
      ],
      sampleBody: null,
      sampleResponse: {
        ok: true,
        edition: 'client',
        city: 'Agra',
        state: 'Uttar Pradesh',
        country: 'IN',
        zoneMode: 'all',
        count: 140,
        zones: [{ name: 'Dayal Bagh', lat: 27.2261, lng: 78.0124, radiusKm: 2.2 }]
      }
    },
    {
      id: 'client-scrape',
      step: '03',
      method: 'POST',
      title: 'Scraping API (Start · Stream · Export · CRM)',
      path: '/api/v1/client/scrape',
      summary: 'Launch a full city sweep across every zone & subcategory, stream live SSE leads via streamUrl, poll progress via pollUrl, export CSV/JSON/vCard, or auto-push straight to any CRM.',
      suggestions: [
        'Bundled lifecycle: POST /client/scrape -> GET /stream/:jobId -> GET /jobs/:jobId/export?format=csv',
        'Add webhookUrl + webhookSecret for HMAC-SHA256 completion alerts',
        'Add crmConnectionId to auto-sync straight into HubSpot, Zoho, GHL, Airtable, or Slack'
      ],
      sampleBody: {
        query: 'Hospitals',
        city: 'Agra',
        country: 'IN',
        zoneMode: 'all',
        maxLeads: 1000,
        webhookUrl: 'https://your-app.com/webhooks/scraper'
      },
      sampleResponse: {
        ok: true,
        edition: 'client',
        jobId: 'job_agra_hosp_01',
        status: 'running',
        city: 'Agra',
        totalZones: 140,
        pollUrl: '/api/v1/jobs/job_agra_hosp_01',
        streamUrl: '/api/v1/stream/job_agra_hosp_01',
        exportCsvUrl: '/api/v1/jobs/job_agra_hosp_01/export?format=csv'
      }
    }
  ],
  master: [
    {
      id: 'master-taxonomies',
      step: '01',
      method: 'GET',
      title: 'Master Categories & Taxonomies API',
      path: '/api/v1/master/taxonomies?country=IN&q=hospitals',
      summary: 'Returns the complete multi-country taxonomy matrix, localized subcategories, registry slugs, autocomplete suggestions, and country admin labels (District/County/LGA/Emirate/State).',
      suggestions: [
        'IN: District & State taxonomy',
        'US: County & State taxonomy',
        'GB: Borough/County taxonomy',
        'AU: LGA & State taxonomy',
        'AE: Emirate & Freezone taxonomy'
      ],
      sampleBody: null,
      sampleResponse: {
        ok: true,
        edition: 'master',
        country: 'IN',
        adminLabels: { level2: 'District', level1: 'State' },
        umbrellaCount: 18,
        matchedSubcategories: ['Multi-Speciality Hospitals', 'Super Speciality Hospitals', '...']
      }
    },
    {
      id: 'master-zones',
      step: '02',
      method: 'GET',
      title: 'Master Territories & Zones API',
      path: '/api/v1/master/zones?location=Uttar+Pradesh&country=IN&scope=state',
      summary: 'Resolve full District, County, LGA, Emirate, or State hierarchies with autocomplete territory suggestions and every constituent city/mandal/ward zone.',
      suggestions: [
        'Uttar Pradesh, IN (State)',
        'Harris County, Texas, US (County)',
        'Greater London, GB (Region)',
        'New South Wales, AU (State)',
        'Dubai, AE (Emirate)'
      ],
      sampleBody: null,
      sampleResponse: {
        ok: true,
        edition: 'master',
        location: 'Uttar Pradesh',
        scope: 'state',
        country: 'IN',
        suggestions: [{ name: 'Uttar Pradesh', scope: 'state' }],
        count: 620,
        zones: [{ name: 'Agra · Dayal Bagh', lat: 27.2261, lng: 78.0124 }]
      }
    },
    {
      id: 'master-scrape',
      step: '03',
      method: 'POST',
      title: 'Master Scraping API (District & State Scale)',
      path: '/api/v1/master/scrape',
      summary: 'Execute full District/County/Emirate/State sweeps across every zone & subcategory with checkpointed pause/resume, live SSE stream, bulk exports, and automatic CRM sync.',
      suggestions: [
        'Bundled lifecycle: POST /master/scrape -> GET /stream/:jobId -> POST /jobs/:jobId/resume',
        'Set maxStateDistricts to control multi-district wave depth',
        'Attach crmConnectionId or webhookUrl to push leads straight into your CRM pipeline'
      ],
      sampleBody: {
        query: 'Hospitals',
        location: 'Agra District',
        country: 'IN',
        maxLeads: 5000,
        maxStateDistricts: 15
      },
      sampleResponse: {
        ok: true,
        edition: 'master',
        jobId: 'job_master_agra_01',
        status: 'running',
        location: 'Agra District',
        totalZones: 140,
        pollUrl: '/api/v1/jobs/job_master_agra_01',
        streamUrl: '/api/v1/stream/job_master_agra_01',
        exportCsvUrl: '/api/v1/jobs/job_master_agra_01/export?format=csv'
      }
    }
  ]
};

export function buildBundledSnippet(lang, origin, api) {
  const url = `${origin}${api.path}`;
  const isPost = api.method === 'POST';
  const bodyJson = isPost ? JSON.stringify(api.sampleBody || {}, null, 2) : '';
  if (lang === 'js') {
    return isPost
      ? `const res = await fetch('${url}', {\n  method: 'POST',\n  headers: { 'x-api-key': process.env.SCRAPER_API_KEY, 'Content-Type': 'application/json' },\n  body: JSON.stringify(${bodyJson})\n});\nconst job = await res.json();\nconsole.log(job.jobId, job.streamUrl, job.exportCsvUrl);`
      : `const res = await fetch('${url}', {\n  headers: { 'x-api-key': process.env.SCRAPER_API_KEY }\n});\nconst data = await res.json();\nconsole.log(data);`;
  }
  if (lang === 'python') {
    return isPost
      ? `import os, requests\n\nres = requests.post(\n    "${url}",\n    headers={"x-api-key": os.environ["SCRAPER_API_KEY"]},\n    json=${bodyJson}\n)\nprint(res.json())`
      : `import os, requests\n\nres = requests.get(\n    "${url}",\n    headers={"x-api-key": os.environ["SCRAPER_API_KEY"]}\n)\nprint(res.json())`;
  }
  return isPost
    ? `curl -X POST "${url}" \\\n  -H "x-api-key: YOUR_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '${JSON.stringify(api.sampleBody || {})}'`
    : `curl "${url}" \\\n  -H "x-api-key: YOUR_API_KEY"`;
}

export function buildAiPrompts(edition, origin) {
  const isMaster = edition === 'master';
  const prefix = isMaster ? 'master' : 'client';
  const locParam = isMaster ? 'location=Uttar+Pradesh&country=IN&scope=state' : 'city=Agra&country=IN&zoneMode=all';
  const scrapeBody = isMaster
    ? '{"query":"Hospitals","location":"Agra District","country":"IN","maxLeads":5000,"maxStateDistricts":10}'
    : '{"query":"Hospitals","city":"Agra","country":"IN","zoneMode":"all","maxLeads":1000}';
  const label = isMaster ? 'Master' : 'Client';

  const integrationPrompt = `Integrate the Scraper ${label} API (${origin}/api/v1) using header "x-api-key: <SCRAPER_API_KEY>".

Use ONLY these 3 bundled endpoints:
1) Taxonomies: GET ${origin}/api/v1/${prefix}/taxonomies?country=IN&q=<search>
   -> Populate category autocomplete and return matchedSubcategories.
2) ${isMaster ? 'Territories & Zones' : 'Zones'}: GET ${origin}/api/v1/${prefix}/zones?${locParam}
   -> Show exact zone count and coordinates before launching.
3) Scrape Lifecycle: POST ${origin}/api/v1/${prefix}/scrape with JSON body ${scrapeBody}
   -> Connect to returned streamUrl (SSE) for real-time leads, poll pollUrl (GET /api/v1/jobs/:jobId) on reconnect, call POST /api/v1/jobs/:jobId/resume if interrupted (0 extra credits), and download CSV via exportCsvUrl (GET /api/v1/jobs/:jobId/export?format=csv).

Handle HTTP 401 (bad key), 402 (credits exhausted -> checkout), 403 (edition scope mismatch), 409 (active job conflict), and 429 (backoff using X-RateLimit-Reset).`;

  const testPrompt = `Write an automated Node.js verification script (test_scraper_api.mjs) against BASE_URL="${origin}/api/v1" using SCRAPER_API_KEY:

1) Auth & Negative Gates:
   - Missing/invalid x-api-key on GET /health MUST return HTTP 401.
   - Valid x-api-key on GET /health MUST return HTTP 200 with editionScope and X-RateLimit-* headers.
   - Verify scope isolation (Client-only key calling GET /master/zones MUST return HTTP 403).
2) Taxonomies, Zones & Pricing Smoke:
   - GET /${prefix}/taxonomies?country=IN&q=hospitals -> assert ok===true and matchedSubcategories.length > 0.
   - GET /${prefix}/zones?${locParam} -> assert count > 0 and every zone has { name, lat, lng }.
   - GET /pricing?country=IN -> assert live paid plans (Day/Week, Monthly, Credit Packs).
3) Live Scrape, SSE Stream, Stop, Resume (0 Credits) & Zero-Leak CSV Audit:
   - POST /${prefix}/scrape (maxLeads: 25) -> assert jobId, streamUrl, pollUrl, exportCsvUrl.
   - Read SSE events from streamUrl for 10s, call POST /jobs/:jobId/stop, then POST /jobs/:jobId/resume (assert HTTP 200, 0 extra credits, no duplicates).
   - Fetch GET /jobs/:jobId/export?format=csv -> assert valid CSV, zero "&amp;" or "%26amp%3B" leaks, zero internal engine names.
4) Print a PASS/FAIL latency table (ms) and exit non-zero on failure.`;

  const allInOnePrompt = `MASTER INTEGRATION + TEST PROMPT — Scraper ${label} API (${origin}/api/v1)\n\n=== PART A: INTEGRATION ===\n${integrationPrompt}\n\n=== PART B: AUTOMATED QA & VERIFICATION ===\n${testPrompt}`;

  return [
    {
      id: 'all-in-one',
      badge: 'Master Prompt',
      title: `All-in-One ${label} Build + Test Prompt`,
      desc: '1-click master prompt combining full 3-API integration, error handling, SSE streaming, 0-credit resume, and automated QA tests.',
      prompt: allInOnePrompt
    },
    {
      id: 'full-integration',
      badge: 'Integration',
      title: `Build a Complete ${label} Lead App (3 APIs)`,
      desc: 'Wire Taxonomies -> Zones -> Scraping + Live SSE Stream + 0-credit Resume + CSV/JSON/vCard export.',
      prompt: integrationPrompt
    },
    {
      id: 'qa-test-suite',
      badge: 'Testing & QA',
      title: `Automated ${label} API Test & Audit Suite`,
      desc: 'Generate test_scraper_api.mjs to verify 401/402/403/429 gates, live scrape, stop/resume, and zero-leak CSV output.',
      prompt: testPrompt
    },
    {
      id: 'crm-pipeline',
      badge: 'CRM + Webhooks',
      title: `Automated ${isMaster ? 'Territory' : 'City'} Worker -> Any CRM`,
      desc: 'Schedule scrapes, verify HMAC-SHA256 webhooks, and auto-sync leads into HubSpot, Zoho, GoHighLevel, or Airtable.',
      prompt: `Write a resilient Node.js worker using the 3 Scraper ${label} APIs at ${origin}:\n1) GET /api/v1/${prefix}/taxonomies?country=IN&q=Hospitals -> fetch all subcategories.\n2) GET /api/v1/${prefix}/zones?${locParam} -> verify total zone coverage.\n3) POST /api/v1/${prefix}/scrape passing subcategories, webhookUrl, webhookSecret, and crmConnectionId.\n4) Verify incoming webhook header "X-Scraper-Signature: sha256=..." using crypto.timingSafeEqual(HMAC-SHA256) before saving to PostgreSQL.`
    },
    {
      id: 'ui-copilot',
      badge: 'React / Next.js',
      title: 'React Search Bar + Zone Preview + Live Table',
      desc: 'Build a responsive React UI with category autocomplete, zone count badge, live SSE table, and 1-click CSV export.',
      prompt: `Create a clean React component backed by Scraper's 3 ${label} APIs (${origin}, header x-api-key):\n- Debounced search input calling GET /api/v1/${prefix}/taxonomies for subcategory pills.\n- Location picker calling GET /api/v1/${prefix}/zones to display exact zone count.\n- Start button calling POST /api/v1/${prefix}/scrape and streaming rows live from streamUrl into a searchable table with Resume (POST /api/v1/jobs/:jobId/resume) and 1-click CSV export.`
    }
  ];
}

export const LIFECYCLE_ROUTES = [
  { method: 'GET', path: '/api/v1/health', desc: 'Validate x-api-key, inspect editionScope & rate limits' },
  { method: 'GET', path: '/api/v1/pricing?country=IN', desc: 'Live Admin-controlled Day/Week, Monthly & Credit Pack rates' },
  { method: 'GET', path: '/api/v1/jobs/:jobId', desc: 'Poll status, zone progress & live lead count' },
  { method: 'GET', path: '/api/v1/stream/:jobId', desc: 'Real-time SSE lead & progress event stream' },
  { method: 'POST', path: '/api/v1/jobs/:jobId/stop', desc: 'Pause/stop an active sweep safely (checkpointed)' },
  { method: 'POST', path: '/api/v1/jobs/:jobId/resume', desc: 'Resume uncompleted zones at 0 extra credits' },
  { method: 'GET', path: '/api/v1/jobs/:jobId/export?format=csv', desc: 'Download white-label CSV, JSON, or vCard' },
  { method: 'POST', path: '/api/v1/crm/push', desc: 'Push leads to any configured CRM connector' }
];

export const API_STATUS_CODES = [
  { code: '200', label: 'OK', desc: 'Request succeeded (check X-RateLimit-Remaining header).' },
  { code: '401', label: 'Unauthorized', desc: 'Missing, malformed, or revoked x-api-key.' },
  { code: '402', label: 'Payment Required', desc: 'Paid scrape credits exhausted or Day/Week pass expired.' },
  { code: '403', label: 'Forbidden', desc: 'API key editionScope does not permit this edition.' },
  { code: '409', label: 'Conflict', desc: 'An active scrape job is already running for this key.' },
  { code: '429', label: 'Rate Limited', desc: 'Per-minute burst limit reached — wait until X-RateLimit-Reset.' }
];
