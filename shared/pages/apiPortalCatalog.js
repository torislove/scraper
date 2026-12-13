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
    ? '{"query":"Hospitals","location":"Agra District","country":"IN","maxLeads":5000}'
    : '{"query":"Hospitals","city":"Agra","country":"IN","zoneMode":"all","maxLeads":1000}';
  return [
    {
      id: 'full-integration',
      badge: 'Recommended',
      title: `Build a Complete ${isMaster ? 'Master' : 'Client'} Lead App with All 3 APIs`,
      desc: 'Paste into ChatGPT, Claude, Cursor, Antigravity, Lovable, or Bolt to wire Taxonomies -> Zones -> Scraping + Live Stream + CSV export.',
      prompt: `Integrate the Scraper ${isMaster ? 'Master' : 'Client'} API (${origin}) using header "x-api-key: <SCRAPER_API_KEY>".\n\nUse ONLY these 3 bundled endpoints:\n1) Categories & Taxonomies: GET ${origin}/api/v1/${prefix}/taxonomies?country=IN&q=<search>\n   -> Populate category/subcategory dropdowns and autocomplete suggestions.\n2) ${isMaster ? 'Territories & Zones' : 'Zones'}: GET ${origin}/api/v1/${prefix}/zones?${locParam}\n   -> Show all resolved zones & counts before starting.\n3) Scraping: POST ${origin}/api/v1/${prefix}/scrape with JSON body ${scrapeBody}\n   -> Connect to returned streamUrl (SSE) for real-time leads, poll pollUrl on reconnect, and add a Download CSV button using exportCsvUrl.\n\nHandle HTTP 401 (bad key), 402 (Day/Week pass expired or credits used), and 429 (rate limit backoff via X-RateLimit-Reset).`
    },
    {
      id: 'crm-pipeline',
      badge: 'Automation',
      title: `Automated ${isMaster ? 'Territory' : 'City'} Scraper -> Any CRM Pipeline`,
      desc: 'Generate a production Node.js/Python worker that scrapes on schedule, verifies HMAC webhooks, and pushes leads into HubSpot, Zoho, GoHighLevel, or Airtable.',
      prompt: `Write a resilient Node.js worker using the 3 Scraper ${isMaster ? 'Master' : 'Client'} APIs at ${origin}:\n1) Call GET /api/v1/${prefix}/taxonomies?country=IN&q=Hospitals to get all subcategories.\n2) Call GET /api/v1/${prefix}/zones?${locParam} to log total zone coverage.\n3) Call POST /api/v1/${prefix}/scrape passing subcategories, webhookUrl, webhookSecret, and crmConnectionId so leads auto-sync to my CRM.\n4) Verify incoming webhook header "X-Scraper-Signature: sha256=..." using HMAC-SHA256 before saving to PostgreSQL.`
    },
    {
      id: 'ui-copilot',
      badge: 'Frontend UI',
      title: 'React Search Bar + Zone Preview + Live Lead Table',
      desc: 'Build a clean React UI with instant category autocomplete, zone count badge, and live streaming table.',
      prompt: `Create a clean React component backed by Scraper's 3 ${isMaster ? 'Master' : 'Client'} APIs (${origin}, header x-api-key):\n- Debounced search input calling GET /api/v1/${prefix}/taxonomies to show subcategory pills.\n- Location picker calling GET /api/v1/${prefix}/zones to display exact zone count.\n- Start button calling POST /api/v1/${prefix}/scrape and streaming rows live from EventSource(streamUrl) into a searchable table with 1-click CSV export.`
    }
  ];
}
