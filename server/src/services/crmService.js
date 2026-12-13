'use strict';

/**
 * server/src/services/crmService.js
 * Universal CRM & Webhook Integration Engine:
 *   HubSpot, Salesforce, Zoho CRM, Pipedrive, Freshsales, LeadSquared,
 *   Google Sheets Web App, Zapier/Make/n8n, and HMAC-SHA256 Custom Webhook.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { sanitizePublicLead } = require('./leadSanitizer');

const SANDBOX_SLUG = String(process.env.SANDBOX_USER_ID || '').replace(/[^a-zA-Z0-9_-]/g, '');
const DB_DIR = process.env.STORAGE_ROOT
  ? path.resolve(process.env.STORAGE_ROOT, SANDBOX_SLUG || 'default', 'db')
  : path.resolve(__dirname, '../../db');
const CONNECTIONS_FILE = path.join(DB_DIR, 'crm_connections.json');
const LOGS_FILE = path.join(DB_DIR, 'crm_logs.json');

const CRM_CONNECTORS = [
  {
    id: 'hubspot',
    name: 'HubSpot CRM',
    category: 'CRM',
    authType: 'bearer',
    defaultEndpoint: 'https://api.hubapi.com/crm/v3/objects/contacts/batch/create',
    requiredFields: ['apiKey'],
    docsHint: 'Paste a HubSpot Private App Token with crm.objects.contacts.write scope.',
    defaultMap: { company: 'name', phone: 'phone', mobilephone: 'mobilePhone', email: 'email', website: 'website', city: 'city', state: 'state', address: 'address' }
  },
  {
    id: 'salesforce',
    name: 'Salesforce',
    category: 'CRM',
    authType: 'bearer',
    defaultEndpoint: 'https://your-instance.my.salesforce.com/services/data/v59.0/sobjects/Lead',
    requiredFields: ['endpointUrl', 'apiKey'],
    docsHint: 'Enter your Salesforce Instance Lead endpoint and OAuth Bearer access token.',
    defaultMap: { LastName: 'name', Company: 'name', Phone: 'phone', Email: 'email', Website: 'website', City: 'city', State: 'state', Country: 'country', LeadSource: 'source' }
  },
  {
    id: 'zoho',
    name: 'Zoho CRM',
    category: 'CRM',
    authType: 'zoho_oauth',
    defaultEndpoint: 'https://www.zohoapis.in/crm/v2/Leads',
    requiredFields: ['endpointUrl', 'apiKey'],
    docsHint: 'Supports zohoapis.in, zohoapis.com, or zohoapis.eu Leads API with OAuth token.',
    defaultMap: { Last_Name: 'name', Company: 'name', Phone: 'phone', Mobile: 'mobilePhone', Email: 'email', Website: 'website', City: 'city', State: 'state', Lead_Source: 'source' }
  },
  {
    id: 'pipedrive',
    name: 'Pipedrive',
    category: 'CRM',
    authType: 'query_token',
    defaultEndpoint: 'https://api.pipedrive.com/v1/persons',
    requiredFields: ['apiKey'],
    docsHint: 'Paste your Pipedrive personal API token to sync Persons/Leads directly.',
    defaultMap: { name: 'name', phone: 'phone', email: 'email', org_name: 'name', city: 'city', category: 'category' }
  },
  {
    id: 'freshsales',
    name: 'Freshsales',
    category: 'CRM',
    authType: 'fresh_token',
    defaultEndpoint: 'https://your-org.freshsales.io/api/contacts',
    requiredFields: ['endpointUrl', 'apiKey'],
    docsHint: 'Provide your Freshsales domain /api/contacts URL and API token.',
    defaultMap: { last_name: 'name', mobile_number: 'mobilePhone', work_number: 'phone', email: 'email', city: 'city', address: 'address' }
  },
  {
    id: 'leadsquared',
    name: 'LeadSquared',
    category: 'CRM',
    authType: 'lsq_keys',
    defaultEndpoint: 'https://api-in21.leadsquared.com/v2/LeadManagement.svc/Lead.Capture',
    requiredFields: ['endpointUrl', 'apiKey', 'apiSecret'],
    docsHint: 'Enter LeadSquared regional host, AccessKey (API Key), and SecretKey.',
    defaultMap: { FirstName: 'name', Phone: 'phone', Mobile: 'mobilePhone', EmailAddress: 'email', mx_City: 'city', mx_Street1: 'address', Source: 'source' }
  },
  {
    id: 'google_sheets',
    name: 'Google Sheets Webhook',
    category: 'Spreadsheet',
    authType: 'webhook',
    defaultEndpoint: 'https://script.google.com/macros/s/YOUR_DEPLOY_ID/exec',
    requiredFields: ['endpointUrl'],
    docsHint: 'Deploy a Google Apps Script Web App URL accepting POST JSON batches.',
    defaultMap: { name: 'name', category: 'category', phone: 'phone', mobile: 'mobilePhone', email: 'email', website: 'website', zone: 'zone', city: 'city', country: 'country' }
  },
  {
    id: 'automation',
    name: 'Zapier / Make / n8n',
    category: 'Automation',
    authType: 'webhook',
    defaultEndpoint: 'https://hooks.zapier.com/hooks/catch/...',
    requiredFields: ['endpointUrl'],
    docsHint: 'Connect any Zapier Catch Hook, Make Custom Webhook, or n8n Webhook trigger.',
    defaultMap: { name: 'name', phone: 'phone', mobilePhone: 'mobilePhone', whatsappLink: 'whatsappLink', email: 'email', website: 'website', address: 'address', zone: 'zone', district: 'district', city: 'city', country: 'country' }
  },
  {
    id: 'gohighlevel',
    name: 'GoHighLevel (GHL)',
    category: 'CRM',
    authType: 'bearer',
    defaultEndpoint: 'https://services.leadconnectorhq.com/contacts/',
    requiredFields: ['apiKey'],
    docsHint: 'Paste your GoHighLevel Private Integration Token (contacts.write) and optional Location ID in Secret.',
    defaultMap: { name: 'name', phone: 'phone', email: 'email', address1: 'address', city: 'city', state: 'state', country: 'country', website: 'website', source: 'source' }
  },
  {
    id: 'airtable',
    name: 'Airtable',
    category: 'Database',
    authType: 'bearer',
    defaultEndpoint: 'https://api.airtable.com/v0/YOUR_BASE_ID/Leads',
    requiredFields: ['endpointUrl', 'apiKey'],
    docsHint: 'Paste your Airtable Base/Table REST URL and Personal Access Token (data.records:write).',
    defaultMap: { Name: 'name', Category: 'category', Phone: 'phone', Mobile: 'mobilePhone', Email: 'email', Website: 'website', Zone: 'zone', City: 'city', Country: 'country' }
  },
  {
    id: 'monday',
    name: 'Monday.com',
    category: 'CRM',
    authType: 'monday_token',
    defaultEndpoint: 'https://api.monday.com/v2',
    requiredFields: ['apiKey'],
    docsHint: 'Paste your Monday.com API v2 token (and Board ID in Secret) to create lead items automatically.',
    defaultMap: { name: 'name', phone: 'phone', email: 'email', website: 'website', city: 'city', category: 'category' }
  },
  {
    id: 'notion',
    name: 'Notion Database',
    category: 'Workspace',
    authType: 'notion_bearer',
    defaultEndpoint: 'https://api.notion.com/v1/pages',
    requiredFields: ['apiKey', 'apiSecret'],
    docsHint: 'Paste your Notion Integration Token in API Key and target Database ID in Secret.',
    defaultMap: { Name: 'name', Phone: 'phone', Email: 'email', Website: 'website', City: 'city', Category: 'category' }
  },
  {
    id: 'bitrix24',
    name: 'Bitrix24 CRM',
    category: 'CRM',
    authType: 'webhook',
    defaultEndpoint: 'https://your-portal.bitrix24.com/rest/1/YOUR_HOOK/crm.lead.add.json',
    requiredFields: ['endpointUrl'],
    docsHint: 'Create an Inbound Webhook in Bitrix24 with CRM permission and paste the crm.lead.add.json URL.',
    defaultMap: { TITLE: 'name', COMPANY_TITLE: 'name', PHONE: 'phone', EMAIL: 'email', WEB: 'website', ADDRESS_CITY: 'city', SOURCE_DESCRIPTION: 'source' }
  },
  {
    id: 'slack_teams',
    name: 'Slack / Teams Alerts',
    category: 'Alerts',
    authType: 'webhook',
    defaultEndpoint: 'https://hooks.slack.com/services/T00/B00/XXXX',
    requiredFields: ['endpointUrl'],
    docsHint: 'Paste a Slack Incoming Webhook or Microsoft Teams Webhook URL to receive instant lead batch summaries.',
    defaultMap: { name: 'name', phone: 'phone', email: 'email', city: 'city', zone: 'zone', category: 'category' }
  },
  {
    id: 'custom_webhook',
    name: 'Custom CRM / REST API',
    category: 'Universal',
    authType: 'hmac',
    defaultEndpoint: '',
    requiredFields: ['endpointUrl'],
    docsHint: 'Push HMAC-SHA256 signed JSON (X-Scraper-Signature) to any custom CRM or ERP endpoint.',
    defaultMap: { id: 'id', name: 'name', category: 'category', phone: 'phone', mobilePhone: 'mobilePhone', email: 'email', website: 'website', address: 'address', zone: 'zone', district: 'district', city: 'city', country: 'country', source: 'source' }
  }
];

const CONNECTIONS = new Map();
const LOGS = [];

function ensureDir() {
  if (!fs.existsSync(DB_DIR)) fs.mkdirSync(DB_DIR, { recursive: true });
}

function hydrate() {
  try {
    if (fs.existsSync(CONNECTIONS_FILE)) {
      const arr = JSON.parse(fs.readFileSync(CONNECTIONS_FILE, 'utf8'));
      if (Array.isArray(arr)) for (const c of arr) if (c?.id) CONNECTIONS.set(c.id, c);
    }
  } catch (_) {}
  try {
    if (fs.existsSync(LOGS_FILE)) {
      const arr = JSON.parse(fs.readFileSync(LOGS_FILE, 'utf8'));
      if (Array.isArray(arr)) LOGS.push(...arr.slice(0, 200));
    }
  } catch (_) {}
}

function persistConnections() {
  try {
    ensureDir();
    const tmp = `${CONNECTIONS_FILE}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(Array.from(CONNECTIONS.values()), null, 2), 'utf8');
    fs.renameSync(tmp, CONNECTIONS_FILE);
  } catch (_) {}
}

function persistLogs() {
  try {
    ensureDir();
    const tmp = `${LOGS_FILE}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(LOGS.slice(0, 200), null, 2), 'utf8');
    fs.renameSync(tmp, LOGS_FILE);
  } catch (_) {}
}

hydrate();

function validateOutboundEndpoint(rawUrl) {
  const txt = String(rawUrl || '').trim();
  if (!txt) throw new Error('Endpoint URL is required.');
  let u;
  try {
    u = new URL(txt);
  } catch (_) {
    throw new Error('Invalid CRM endpoint URL.');
  }
  if (!['http:', 'https:'].includes(u.protocol)) {
    throw new Error('Only http/https CRM endpoints are permitted.');
  }
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const allowLocal = process.env.CRM_ALLOW_LOCALHOST === '1';
  const isPrivateOrLoopback = (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(?:1[6-9]|2\d|3[01])\./.test(host)
  );
  if (!allowLocal && isPrivateOrLoopback) {
    throw new Error('Private/loopback/metadata endpoint URLs are blocked for security.');
  }
  return u.toString();
}

function maskConnection(c) {
  return {
    id: c.id,
    ownerUserId: c.ownerUserId,
    connectorId: c.connectorId,
    name: c.name,
    endpointUrl: c.endpointUrl,
    hasApiKey: Boolean(c.apiKey),
    hasSecret: Boolean(c.apiSecret),
    apiKeyPreview: c.apiKey ? `${String(c.apiKey).slice(0, 4)}••••` : '',
    fieldMap: c.fieldMap || {},
    autoSync: Boolean(c.autoSync),
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
    lastStatus: c.lastStatus || 'idle',
    lastPushAt: c.lastPushAt || 0,
    totalPushed: c.totalPushed || 0
  };
}

function saveConnection({ ownerUserId = 'default', id = '', connectorId = 'custom_webhook', name = '', endpointUrl = '', apiKey = '', apiSecret = '', fieldMap = null, autoSync = false }) {
  const spec = CRM_CONNECTORS.find((x) => x.id === connectorId) || CRM_CONNECTORS[CRM_CONNECTORS.length - 1];
  const resolvedEndpoint = validateOutboundEndpoint(endpointUrl || spec.defaultEndpoint);
  const existing = id ? CONNECTIONS.get(id) : null;
  if (existing && String(existing.ownerUserId || 'default') !== String(ownerUserId || 'default')) {
    throw new Error('Connection belongs to another workspace.');
  }
  const connId = existing?.id || `crm_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const now = Date.now();
  const record = {
    id: connId,
    ownerUserId: String(ownerUserId || 'default'),
    connectorId: spec.id,
    name: String(name || spec.name).trim(),
    endpointUrl: resolvedEndpoint,
    apiKey: apiKey ? String(apiKey).trim() : (existing?.apiKey || ''),
    apiSecret: apiSecret ? String(apiSecret).trim() : (existing?.apiSecret || ''),
    fieldMap: fieldMap && typeof fieldMap === 'object' ? fieldMap : (existing?.fieldMap || spec.defaultMap),
    autoSync: Boolean(autoSync),
    createdAt: existing?.createdAt || now,
    updatedAt: now,
    lastStatus: existing?.lastStatus || 'ready',
    lastPushAt: existing?.lastPushAt || 0,
    totalPushed: existing?.totalPushed || 0
  };
  CONNECTIONS.set(connId, record);
  persistConnections();
  return maskConnection(record);
}

function listConnections(ownerUserId = 'default', isAdmin = false) {
  const uid = String(ownerUserId || 'default');
  return Array.from(CONNECTIONS.values())
    .filter((c) => isAdmin || String(c.ownerUserId || 'default') === uid)
    .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0))
    .map(maskConnection);
}

function deleteConnection(id, ownerUserId = 'default', isAdmin = false) {
  const conn = CONNECTIONS.get(id);
  if (!conn) return { ok: false, statusCode: 404, error: 'CRM connection not found.' };
  if (!isAdmin && String(conn.ownerUserId || 'default') !== String(ownerUserId || 'default')) {
    return { ok: false, statusCode: 403, error: 'Forbidden' };
  }
  CONNECTIONS.delete(id);
  persistConnections();
  return { ok: true, deleted: id };
}

function mapLeadForConnector(lead, fieldMap = {}, connectorId = '') {
  const mapped = {};
  for (const [destKey, srcKey] of Object.entries(fieldMap || {})) {
    const val = lead?.[srcKey];
    if (val !== undefined && val !== null && val !== '') mapped[destKey] = val;
  }
  const base = Object.keys(mapped).length === 0 ? { ...(lead || {}) } : mapped;
  if (connectorId !== 'hubspot') {
    base.sourcePlatform = base.sourcePlatform || 'Scraper';
    base.platformUrl = base.platformUrl || 'https://scraper.co.in';
  }
  return base;
}

function buildDeliveryPayload(conn, mappedLeads, meta = {}) {
  if (conn.connectorId === 'hubspot') {
    return { inputs: mappedLeads.map((props) => ({ properties: { ...props, hs_lead_status: props.hs_lead_status || 'NEW' } })) };
  }
  if (conn.connectorId === 'zoho') {
    return { data: mappedLeads.map((r) => ({ ...r, Lead_Source: r.Lead_Source || 'Scraper (https://scraper.co.in)' })) };
  }
  if (conn.connectorId === 'salesforce' || conn.connectorId === 'pipedrive' || conn.connectorId === 'freshsales' || conn.connectorId === 'gohighlevel') {
    const first = mappedLeads[0] || {};
    if (conn.connectorId === 'gohighlevel' && conn.apiSecret && !first.locationId) {
      first.locationId = conn.apiSecret;
    }
    return mappedLeads.length === 1 ? first : { contact: first, records: mappedLeads, platform: 'Scraper', platformUrl: 'https://scraper.co.in' };
  }
  if (conn.connectorId === 'airtable') {
    return { records: mappedLeads.slice(0, 10).map((fields) => ({ fields })) };
  }
  if (conn.connectorId === 'bitrix24') {
    const lead = mappedLeads[0] || {};
    return {
      fields: {
        TITLE: lead.TITLE || lead.name || 'New Lead',
        COMPANY_TITLE: lead.COMPANY_TITLE || lead.name || '',
        PHONE: lead.PHONE ? [{ VALUE: String(lead.PHONE), VALUE_TYPE: 'WORK' }] : [],
        EMAIL: lead.EMAIL ? [{ VALUE: String(lead.EMAIL), VALUE_TYPE: 'WORK' }] : [],
        ADDRESS_CITY: lead.ADDRESS_CITY || '',
        SOURCE_DESCRIPTION: lead.SOURCE_DESCRIPTION || 'Scraper'
      }
    };
  }
  if (conn.connectorId === 'slack_teams') {
    const preview = mappedLeads.slice(0, 5).map((l) => `• *${l.name || 'Lead'}* — ${l.phone || 'no phone'} (${l.zone || l.city || ''})`).join('\n');
    return {
      text: `Scraper CRM Sync: ${mappedLeads.length} lead(s) for ${meta.query || 'search'} in ${meta.city || 'territory'}\n${preview}`
    };
  }
  if (conn.connectorId === 'monday') {
    const lead = mappedLeads[0] || {};
    const boardId = Number(conn.apiSecret) || 0;
    const itemName = String(lead.name || 'New Lead').replace(/"/g, '\\"');
    return { query: `mutation { create_item (board_id: ${boardId}, item_name: "${itemName}") { id } }` };
  }
  if (conn.connectorId === 'notion') {
    const lead = mappedLeads[0] || {};
    return {
      parent: { database_id: String(conn.apiSecret || '').trim() },
      properties: {
        Name: { title: [{ text: { content: String(lead.Name || lead.name || 'New Lead').slice(0, 120) } }] }
      }
    };
  }
  return {
    event: 'leads.pushed',
    source: 'Scraper',
    sourcePlatform: 'Scraper',
    platformUrl: 'https://scraper.co.in',
    query: meta.query || '',
    city: meta.city || '',
    country: meta.country || '',
    count: mappedLeads.length,
    timestamp: new Date().toISOString(),
    leads: mappedLeads
  };
}

async function deliverBatch(conn, rawLeads, meta = {}) {
  const t0 = Date.now();
  const mapped = rawLeads.map((l) => mapLeadForConnector(sanitizePublicLead(l), conn.fieldMap, conn.connectorId));
  const bodyObj = buildDeliveryPayload(conn, mapped, meta);
  const bodyStr = JSON.stringify(bodyObj);
  const headers = { 'Content-Type': 'application/json', 'User-Agent': 'Scraper-CRM-Sync/1.0' };
  let targetUrl = conn.endpointUrl;

  if (conn.connectorId === 'pipedrive' && conn.apiKey && !targetUrl.includes('api_token=')) {
    targetUrl += `${targetUrl.includes('?') ? '&' : '?'}api_token=${encodeURIComponent(conn.apiKey)}`;
  } else if (conn.connectorId === 'freshsales' && conn.apiKey) {
    headers.Authorization = `Token token=${conn.apiKey}`;
  } else if (conn.connectorId === 'zoho' && conn.apiKey) {
    headers.Authorization = `Zoho-oauthtoken ${conn.apiKey}`;
  } else if (conn.connectorId === 'leadsquared' && conn.apiKey) {
    headers['x-lsq-accesskey'] = conn.apiKey;
    if (conn.apiSecret) headers['x-lsq-secretkey'] = conn.apiSecret;
  } else if (conn.connectorId === 'monday' && conn.apiKey) {
    headers.Authorization = conn.apiKey;
  } else if (conn.connectorId === 'notion' && conn.apiKey) {
    headers.Authorization = `Bearer ${conn.apiKey}`;
    headers['Notion-Version'] = '2022-06-28';
  } else if (conn.connectorId === 'gohighlevel' && conn.apiKey) {
    headers.Authorization = `Bearer ${conn.apiKey}`;
    headers.Version = '2021-07-28';
  } else if (conn.apiKey) {
    headers.Authorization = `Bearer ${conn.apiKey}`;
  }

  if (conn.apiSecret) {
    const sig = crypto.createHmac('sha256', conn.apiSecret).update(bodyStr).digest('hex');
    headers['X-Scraper-Signature'] = `sha256=${sig}`;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(targetUrl, { method: 'POST', headers, body: bodyStr, signal: controller.signal });
    const text = await res.text().catch(() => '');
    const latencyMs = Date.now() - t0;
    const ok = res.ok;
    const logEntry = {
      id: `log_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
      ownerUserId: conn.ownerUserId,
      connectionId: conn.id,
      connectionName: conn.name,
      connectorId: conn.connectorId,
      status: ok ? 'delivered' : 'failed',
      httpStatus: res.status,
      leadsCount: rawLeads.length,
      latencyMs,
      responsePreview: text.slice(0, 180),
      createdAt: Date.now()
    };
    LOGS.unshift(logEntry);
    if (LOGS.length > 200) LOGS.length = 200;
    persistLogs();
    conn.lastStatus = ok ? 'delivered' : `error_${res.status}`;
    conn.lastPushAt = Date.now();
    if (ok) conn.totalPushed = (conn.totalPushed || 0) + rawLeads.length;
    persistConnections();
    return { ok, httpStatus: res.status, latencyMs, leadsPushed: ok ? rawLeads.length : 0, error: ok ? '' : `HTTP ${res.status}: ${text.slice(0, 160)}` };
  } catch (err) {
    const latencyMs = Date.now() - t0;
    const logEntry = {
      id: `log_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
      ownerUserId: conn.ownerUserId,
      connectionId: conn.id,
      connectionName: conn.name,
      connectorId: conn.connectorId,
      status: 'failed',
      httpStatus: 0,
      leadsCount: rawLeads.length,
      latencyMs,
      responsePreview: String(err.message || err).slice(0, 180),
      createdAt: Date.now()
    };
    LOGS.unshift(logEntry);
    persistLogs();
    conn.lastStatus = 'network_error';
    persistConnections();
    return { ok: false, httpStatus: 0, latencyMs, leadsPushed: 0, error: err.message || 'Network delivery failed' };
  } finally {
    clearTimeout(timer);
  }
}

async function pushLeads({ connectionId, ownerUserId = 'default', isAdmin = false, leads = [], meta = {} }) {
  const conn = CONNECTIONS.get(connectionId);
  if (!conn) return { ok: false, statusCode: 404, error: 'CRM connection not found.' };
  if (!isAdmin && String(conn.ownerUserId || 'default') !== String(ownerUserId || 'default')) {
    return { ok: false, statusCode: 403, error: 'Forbidden' };
  }
  const cleanLeads = Array.isArray(leads) ? leads.filter(Boolean) : [];
  if (cleanLeads.length === 0) return { ok: false, statusCode: 400, error: 'No leads to push.' };

  const chunkSize = 25;
  let totalDelivered = 0;
  let lastResult = null;
  for (let i = 0; i < cleanLeads.length; i += chunkSize) {
    const chunk = cleanLeads.slice(i, i + chunkSize);
    lastResult = await deliverBatch(conn, chunk, meta);
    if (lastResult.ok) totalDelivered += chunk.length;
  }
  return {
    ok: totalDelivered > 0,
    totalRequested: cleanLeads.length,
    totalDelivered,
    httpStatus: lastResult?.httpStatus || 0,
    latencyMs: lastResult?.latencyMs || 0,
    error: totalDelivered > 0 ? '' : (lastResult?.error || 'CRM delivery failed')
  };
}

async function testConnection({ connectionId, ownerUserId = 'default', isAdmin = false }) {
  const sampleLead = {
    id: 'test_lead_001',
    name: 'Test Business Verification',
    category: 'Business Service',
    phone: '+91 98480 00000',
    mobilePhone: '+91 98480 00000',
    whatsappLink: 'https://wa.me/919848000000',
    email: 'hello@example.com',
    website: 'https://example.com',
    address: '100 Main Road',
    zone: 'Central Zone',
    city: 'Hyderabad',
    country: 'IN',
    source: 'scraper_crm_test'
  };
  return pushLeads({ connectionId, ownerUserId, isAdmin, leads: [sampleLead], meta: { query: 'test', city: 'Hyderabad', country: 'IN' } });
}

function listLogs(ownerUserId = 'default', isAdmin = false) {
  const uid = String(ownerUserId || 'default');
  return LOGS.filter((l) => isAdmin || String(l.ownerUserId || 'default') === uid).slice(0, 60);
}

function signWebhookPayload(payloadObj, secret = '') {
  const body = JSON.stringify(payloadObj);
  const sig = secret ? crypto.createHmac('sha256', secret).update(body).digest('hex') : '';
  return { body, signature: sig ? `sha256=${sig}` : '' };
}

module.exports = {
  CRM_CONNECTORS,
  saveConnection,
  listConnections,
  deleteConnection,
  pushLeads,
  testConnection,
  listLogs,
  mapLeadForConnector,
  buildDeliveryPayload,
  signWebhookPayload,
  validateOutboundEndpoint
};
