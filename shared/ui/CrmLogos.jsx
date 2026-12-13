import React from 'react';

/**
 * shared/ui/CrmLogos.jsx
 * Crisp inline SVG brand emblems + visual setup story specs for all 9 Scraper CRM connectors.
 */

export const CRM_VISUAL_META = {
  hubspot: {
    name: 'HubSpot CRM',
    tagline: 'Sync companies & decision makers straight to Contacts',
    setupTime: '30 sec',
    authBadge: 'Private App Token',
    accent: '#ff7a59',
    bg: '#fff5f2',
    planText: 'All Plans & API Scale',
    steps: [
      'Open HubSpot -> Settings -> Integrations -> Private Apps.',
      'Click "Create Private App" and enable crm.objects.contacts.write.',
      'Copy the pat-... token, paste below, and click Save & Test Ping.'
    ]
  },
  salesforce: {
    name: 'Salesforce',
    tagline: 'Push public local leads directly into Salesforce Leads object',
    setupTime: '60 sec',
    authBadge: 'OAuth Bearer',
    accent: '#00a1e0',
    bg: '#f0f9ff',
    planText: 'Pro, Scale & Enterprise',
    steps: [
      'Open Setup -> App Manager -> Connected App -> copy OAuth Token.',
      'Replace "your-instance" with your Salesforce My Domain subdomain.',
      'Save & Test Ping — leads map to Company, Phone, Email & Scraper source.'
    ]
  },
  zoho: {
    name: 'Zoho CRM',
    tagline: 'Native Zoho Leads creation across .in, .com & .eu data centers',
    setupTime: '45 sec',
    authBadge: 'Zoho OAuth',
    accent: '#e42527',
    bg: '#fff1f2',
    planText: 'All Plans & API Scale',
    steps: [
      'Open Zoho API Console -> Self Client -> ZohoCRM.modules.leads.CREATE.',
      'Pick endpoint matching your region (zohoapis.in for India, .com for US).',
      'Paste access token and enable Auto-Sync on every sweep completion.'
    ]
  },
  pipedrive: {
    name: 'Pipedrive',
    tagline: 'Instant Persons & Deal pipeline fueling for outbound reps',
    setupTime: '20 sec',
    authBadge: 'API Token',
    accent: '#017737',
    bg: '#ecfdf5',
    planText: 'All Plans & API Scale',
    steps: [
      'Open Pipedrive -> Settings -> Personal Preferences -> API.',
      'Copy your 40-character Personal API Token.',
      'Paste here — no URL change needed! Test Ping confirms delivery in ms.'
    ]
  },
  freshsales: {
    name: 'Freshsales',
    tagline: 'Push verified mobile + email business contacts into Freshworks',
    setupTime: '30 sec',
    authBadge: 'Token auth',
    accent: '#139a6e',
    bg: '#ecfdf5',
    planText: 'All Plans & API Scale',
    steps: [
      'Open Freshsales -> Profile Icon -> Settings -> API Settings.',
      'Copy your API key and your org domain (e.g. yourteam.freshsales.io).',
      'Save once and push any Client City or Master District folder in 1 click.'
    ]
  },
  leadsquared: {
    name: 'LeadSquared',
    tagline: 'Capture regional B2B & dealer leads directly into LSQ workflows',
    setupTime: '45 sec',
    authBadge: 'Access + Secret',
    accent: '#0284c7',
    bg: '#f0f9ff',
    planText: 'Pro, Scale & Enterprise',
    steps: [
      'Go to LeadSquared -> Settings -> API & Webhooks -> API Access Keys.',
      'Paste AccessKey into API Key and SecretKey into Secret below.',
      'Confirm your LSQ API region host and push leads automatically.'
    ]
  },
  google_sheets: {
    name: 'Google Sheets Webhook',
    tagline: 'Auto-append or generate styled Scraper sheets live',
    setupTime: '40 sec',
    authBadge: 'Apps Script WebApp',
    accent: '#0f9d58',
    bg: '#ecfdf5',
    planText: 'Free & All Plans',
    steps: [
      'Open any Google Sheet -> Extensions -> Apps Script -> paste 1-line script below.',
      'Click Deploy -> New deployment -> Web app -> Who has access: Anyone.',
      'Paste the /exec Web App URL — every sweep or click appends live rows!'
    ]
  },
  automation: {
    name: 'Zapier / Make / n8n',
    tagline: 'Trigger 5,000+ apps automatically on every verified lead batch',
    setupTime: '20 sec',
    authBadge: 'Signed Webhook',
    accent: '#ff4f00',
    bg: '#fff7ed',
    planText: 'All Plans & Developer API',
    steps: [
      'Create a Webhook / Catch Hook trigger in Zapier, Make.com, or n8n.',
      'Copy the unique https://hooks... URL and paste it below.',
      'Optionally generate a Secret so you can verify X-Scraper-Signature.'
    ]
  },
  gohighlevel: {
    name: 'GoHighLevel (GHL)',
    tagline: 'Sync agency client leads straight into GHL Contacts & Pipelines',
    setupTime: '30 sec',
    authBadge: 'Private Integration',
    accent: '#2563eb',
    bg: '#eff6ff',
    planText: 'All Plans & API Passes',
    steps: [
      'Open GoHighLevel -> Settings -> Private Integrations -> Create Token (contacts.write).',
      'Paste the token in API Key and your Sub-Account Location ID in Secret.',
      'Click Send Test Lead — verified contacts land directly in GHL.'
    ]
  },
  airtable: {
    name: 'Airtable',
    tagline: 'Stream clean deduplicated leads straight into any Airtable Base',
    setupTime: '30 sec',
    authBadge: 'Personal Access Token',
    accent: '#0284c7',
    bg: '#f0f9ff',
    planText: 'All Plans & API Passes',
    steps: [
      'Create an Airtable Personal Access Token with data.records:write scope.',
      'Paste your Base/Table URL (https://api.airtable.com/v0/appXXX/Leads).',
      'Save & Test Ping — leads populate your Airtable columns live.'
    ]
  },
  monday: {
    name: 'Monday.com',
    tagline: 'Create Sales CRM board items automatically from every scrape',
    setupTime: '30 sec',
    authBadge: 'API v2 Token',
    accent: '#e11d48',
    bg: '#fff1f2',
    planText: 'All Plans & API Passes',
    steps: [
      'Open Monday.com -> Developers -> My Access Tokens -> copy API v2 Token.',
      'Paste Token in API Key and your numeric Board ID in Secret.',
      'Click Send Test Lead to confirm live board item creation.'
    ]
  },
  notion: {
    name: 'Notion Database',
    tagline: 'Push verified business leads into your team Notion CRM database',
    setupTime: '40 sec',
    authBadge: 'Integration Token',
    accent: '#0f172a',
    bg: '#f8fafc',
    planText: 'All Plans & API Passes',
    steps: [
      'Create a Notion Internal Integration and share your target Database with it.',
      'Paste the Integration Token in API Key and Database ID in Secret.',
      'Click Send Test Lead — each lead creates a clean Notion page.'
    ]
  },
  bitrix24: {
    name: 'Bitrix24 CRM',
    tagline: 'Instant Bitrix24 CRM lead creation via Inbound REST Webhook',
    setupTime: '25 sec',
    authBadge: 'Inbound Webhook',
    accent: '#0ea5e9',
    bg: '#f0f9ff',
    planText: 'All Plans & API Passes',
    steps: [
      'Open Bitrix24 -> Developer resources -> Other -> Inbound webhook (CRM scope).',
      'Copy the webhook URL ending in /crm.lead.add.json and paste below.',
      'Save & Test Ping — no extra keys required.'
    ]
  },
  slack_teams: {
    name: 'Slack / Teams Alerts',
    tagline: 'Post instant verified lead alerts to any Slack or Teams channel',
    setupTime: '20 sec',
    authBadge: 'Incoming Webhook',
    accent: '#059669',
    bg: '#ecfdf5',
    planText: 'All Plans & API Passes',
    steps: [
      'Add an Incoming Webhook to your Slack or Microsoft Teams channel.',
      'Paste the webhook URL below and toggle Auto-Sync on completion.',
      'Your sales team gets instant lead alerts with phone & zone info.'
    ]
  },
  custom_webhook: {
    name: 'Custom HMAC Webhook',
    tagline: 'Stream JSON batches into your own backend signed with SHA-256',
    setupTime: '30 sec',
    authBadge: 'HMAC-SHA256',
    accent: '#0b1220',
    bg: '#f8fafc',
    planText: 'Enterprise & Developer API',
    steps: [
      'Provide any HTTPS POST endpoint on your API server.',
      'Click Generate Secret to sign payloads via X-Scraper-Signature: sha256=...',
      'Receives normalized leads with phone, WhatsApp, email, zone & source metadata.'
    ]
  }
};

export function ScraperHubLogo({ size = 28 }) {
  return (
    <span
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.28),
        background: 'linear-gradient(135deg, #d97706 0%, #b45309 100%)',
        color: '#ffffff',
        display: 'inline-grid',
        placeItems: 'center',
        fontWeight: 900,
        fontSize: Math.round(size * 0.5),
        boxShadow: '0 2px 6px rgba(180, 83, 9, 0.28)',
        flexShrink: 0
      }}
    >
      S
    </span>
  );
}

export function CrmBrandLogo({ id = 'custom_webhook', size = 28 }) {
  const meta = CRM_VISUAL_META[id] || CRM_VISUAL_META.custom_webhook;
  const s = Math.round(size * 0.58);
  const svgProps = { width: s, height: s, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2.1, strokeLinecap: 'round', strokeLinejoin: 'round' };

  const glyph = () => {
    switch (id) {
      case 'hubspot':
        return (
          <svg width={s} height={s} viewBox="0 0 24 24" fill="none">
            <circle cx="14.5" cy="10.5" r="3.4" stroke="#ff7a59" strokeWidth="2.2" />
            <circle cx="14.5" cy="4" r="1.6" fill="#ff7a59" />
            <circle cx="20" cy="15.5" r="1.8" fill="#ff7a59" />
            <circle cx="7" cy="15.5" r="2.3" stroke="#ff7a59" strokeWidth="2" />
            <path d="M14.5 5.6v1.5M12 12.6l-3 1.8M17.2 12.5l1.8 1.8" stroke="#ff7a59" strokeWidth="2" strokeLinecap="round" />
          </svg>
        );
      case 'salesforce':
        return (
          <svg width={s} height={s} viewBox="0 0 24 24" fill="none">
            <path d="M6.8 17.5h10.4a3.7 3.7 0 0 0 .6-7.35A4.7 4.7 0 0 0 9.1 8.4a3.9 3.9 0 0 0-2.3 9.1Z" fill="#00a1e0" fillOpacity="0.18" stroke="#00a1e0" strokeWidth="2" strokeLinejoin="round" />
            <path d="M9.5 13.5h5" stroke="#00a1e0" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        );
      case 'zoho':
        return (
          <svg width={s} height={s} viewBox="0 0 24 24" fill="none">
            <rect x="2.5" y="7" width="4.4" height="10" rx="1.2" fill="#e42527" />
            <rect x="7.4" y="5.5" width="4.4" height="10" rx="1.2" fill="#059669" />
            <rect x="12.3" y="7" width="4.4" height="10" rx="1.2" fill="#0284c7" />
            <rect x="17.2" y="5.5" width="4.4" height="10" rx="1.2" fill="#d97706" />
          </svg>
        );
      case 'pipedrive':
        return (
          <svg width={s} height={s} viewBox="0 0 24 24" fill="none">
            <circle cx="12" cy="12" r="9" fill="#017737" />
            <path d="M9.5 17V8.2h3.4a2.8 2.8 0 0 1 0 5.6H9.5" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        );
      case 'freshsales':
        return (
          <svg width={s} height={s} viewBox="0 0 24 24" fill="none">
            <path d="M12 3a9 9 0 0 1 9 9v7.2a1.8 1.8 0 0 1-1.8 1.8H12a9 9 0 0 1 0-18Z" fill="#139a6e" fillOpacity="0.18" stroke="#139a6e" strokeWidth="2" />
            <path d="M9 14.5 12 11l3 3.5" stroke="#139a6e" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        );
      case 'leadsquared':
        return (
          <svg width={s} height={s} viewBox="0 0 24 24" fill="none">
            <rect x="3.5" y="3.5" width="17" height="17" rx="4" fill="#0284c7" fillOpacity="0.15" stroke="#0284c7" strokeWidth="2" />
            <path d="M8.5 8.5v7h5.5" stroke="#0284c7" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
            <rect x="14.5" y="7.5" width="2.8" height="2.8" rx="0.7" fill="#0284c7" />
          </svg>
        );
      case 'google_sheets':
        return (
          <svg width={s} height={s} viewBox="0 0 24 24" fill="none">
            <path d="M6 3h8l5 5v12a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 20V4.5A1.5 1.5 0 0 1 6 3Z" fill="#0f9d58" fillOpacity="0.16" stroke="#0f9d58" strokeWidth="1.9" strokeLinejoin="round" />
            <path d="M14 3v5h5M7.5 12h9M7.5 15.5h9M11.5 12v6" stroke="#0f9d58" strokeWidth="1.7" strokeLinecap="round" />
          </svg>
        );
      case 'automation':
        return (
          <svg width={s} height={s} viewBox="0 0 24 24" fill="none">
            <path d="M13.5 2.5 4.5 14h6.8l-1 7.5 9.2-11.5h-6.8l.8-7.5Z" fill="#ff4f00" fillOpacity="0.18" stroke="#ff4f00" strokeWidth="2" strokeLinejoin="round" />
          </svg>
        );
      default:
        return (
          <svg width={s} height={s} viewBox="0 0 24 24" fill="none">
            <circle cx="12" cy="5.5" r="2.1" stroke="#0b1220" strokeWidth="1.9" />
            <circle cx="6.5" cy="17.5" r="2.1" stroke="#0b1220" strokeWidth="1.9" />
            <circle cx="17.5" cy="17.5" r="2.1" stroke="#0b1220" strokeWidth="1.9" />
            <path d="M12 7.6v4.2m0 0-4.1 4.2m4.1-4.2 4.1 4.2" stroke="#0b1220" strokeWidth="1.9" strokeLinecap="round" />
          </svg>
        );
    }
  };

  return (
    <span
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.28),
        background: meta.bg,
        color: meta.accent,
        border: `1px solid ${meta.accent}33`,
        display: 'inline-grid',
        placeItems: 'center',
        flexShrink: 0
      }}
    >
      {glyph()}
    </span>
  );
}
