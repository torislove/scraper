/**
 * shared/utils/leadComputeWorker.js
 * Embedded Web Worker source for persistent adaptive worker pool.
 * Offloads search, multi-facet filtering, sorting, stats, dedupe, and
 * 30-column RFC-4180 streaming CSV export off the UI main thread (0% VPS CPU).
 */

export const LEAD_COMPUTE_WORKER_SCRIPT = `
function isSafeMultiPhone(text) {
  if (!/^\\+\\d/.test(text)) return false;
  var parts = text.split(/\\s*[,;]\\s*/).filter(Boolean);
  if (!parts.length) return false;
  for (var i = 0; i < parts.length; i++) {
    if (!/^\\+?\\d[\\d\\s\\-()]{6,22}$/.test(parts[i])) return false;
  }
  return true;
}

function cleanCell(val) {
  var s = String(val == null ? '' : val);
  var trimmed = s.trimStart();
  if (trimmed && isSafeMultiPhone(trimmed)) return '"' + s.replace(/"/g, '""') + '"';
  if (/^[=+\\-@\\t\\r]/.test(trimmed)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
}

function waUrl(lead) {
  if (lead.whatsappLink) return lead.whatsappLink;
  if (lead.whatsappUrl) return lead.whatsappUrl;
  var d = String(lead.mobilePhone || (lead.isMobile ? lead.phone : '') || '').replace(/\\D/g, '');
  return d.length >= 10 ? ('https://wa.me/' + d) : '';
}

function mapsUrl(lead) {
  var raw = String(lead.mapsUrl || lead.googleMapsUrl || lead.mapsLink || '').trim();
  if (raw && /^https?:\\/\\/(?:www\\.)?(?:google\\.[a-z.]+\\/maps|maps\\.google\\.[a-z.]+)\\//i.test(raw)) return raw;
  var q = encodeURIComponent([lead.name || '', lead.address || lead.city || ''].filter(Boolean).join(', '));
  return 'https://www.google.com/maps/search/?api=1&query=' + q;
}

function fmtInMob(val) {
  var s = String(val || '').trim();
  var d = s.replace(/\\D/g, '');
  var d10 = d.length === 12 && d.indexOf('91') === 0 ? d.slice(2) : (d.length === 11 && d.indexOf('0') === 0 ? d.slice(1) : d);
  if (d10.length === 10 && /^[6-9]/.test(d10) && (/^\\+?91/.test(s) || d.length === 10)) {
    return '+91 ' + d10.slice(0, 5) + ' ' + d10.slice(5);
  }
  return s;
}

function cleanPin(val) {
  return String(val == null ? '' : val).trim().replace(/\\.0+$/, '');
}
function cleanCatTitle(val) {
  var s = String(val || '').replace(/\\s+/g, ' ').trim();
  if (!s) return '';
  if (/^hospitals$/i.test(s)) return 'Hospital';
  if (/^clinics$/i.test(s)) return 'Clinic';
  return s.split(' ').map(function(w, i) {
    var low = w.toLowerCase();
    if (i > 0 && /^(?:and|of|the|in|for|or|at|by|to|with|&)$/.test(low)) return low;
    return w.charAt(0).toUpperCase() + w.slice(1);
  }).join(' ');
}
function cleanWebUrl(val) {
  var s = String(val || '').trim();
  if (!s || /drive\\.google\\.com|docs\\.google\\.com|forms\\.gle|dropbox\\.com/i.test(s)) return '';
  return s;
}
function rowToCsv30(l, folderMeta) {
  var mob = fmtInMob(l.mobilePhone || (l.isMobile ? (l.phone || '') : ''));
  var std = l.landlinePhone || (!l.isMobile && l.phone && l.phone !== mob ? l.phone : (l.secondaryPhone || ''));
  var emails = Array.isArray(l.emails) ? l.emails.join('; ') : (l.email || '');
  var zone = l.zone || l.zoneName || l.locality || l.area || '';
  var area = l.area || l.locality || zone;
  var score = l.quality_score != null ? l.quality_score : (l.qualityScore != null ? l.qualityScore : '');
  return [
    l.name || l.title || '',
    (folderMeta && folderMeta.query) || l.query || '',
    l.matchedSubcategory || l.subcategory || '',
    cleanCatTitle(l.category || ''),
    mob,
    mob ? 'Yes' : 'No',
    waUrl(l),
    std,
    l.email || (Array.isArray(l.emails) ? (l.emails[0] || '') : ''),
    emails,
    cleanWebUrl(l.website || ''),
    l.instagram || '',
    l.facebook || '',
    l.linkedin || '',
    l.youtube || '',
    l.twitter || '',
    zone,
    area,
    l.address || '',
    l.city || (folderMeta && folderMeta.city) || '',
    l.state || (folderMeta && folderMeta.stateName) || '',
    cleanPin(l.pincode || l.postalCode || ''),
    l.country || (folderMeta && folderMeta.country) || 'IN',
    l.rating != null ? l.rating : '',
    l.reviewsCount != null ? l.reviewsCount : (l.reviews != null ? l.reviews : (l.reviewCount != null ? l.reviewCount : '')),
    score,
    mapsUrl(l),
    (folderMeta && folderMeta.title) || '',
    l.crmStage || 'new',
    'Scraper',
    l.tiktok || '',
    l.threads || '',
    l.decisionMaker ? (l.decisionMaker.name + (l.decisionMaker.title ? (' (' + l.decisionMaker.title + ')') : '')) : '',
    l.openingHours || '',
    l.registrationId || '',
    l.description || ''
  ].map(cleanCell).join(',');
}

var CSV_30_HEADERS = [
  'Business Name', 'Search Group', 'Business Subcategory', 'Business Category',
  'Primary Mobile', 'Mobile Verified', 'WhatsApp Link', 'Secondary / STD Phone',
  'Email', 'All Emails', 'Website', 'Instagram', 'Facebook', 'LinkedIn', 'YouTube', 'X / Twitter',
  'Zone / Ward', 'Area', 'Address', 'City', 'State', 'Pincode', 'Country',
  'Rating', 'Reviews', 'Quality Score', 'Google Maps Link', 'Search Folder', 'CRM Stage', 'Source Platform',
  'TikTok', 'Threads', 'Decision Maker', 'Opening Hours', 'Registration ID', 'Description'
];

self.onmessage = function(event) {
  var d = event.data || {};
  var id = d.id;
  var action = d.action;
  var leads = Array.isArray(d.leads) ? d.leads : [];
  var opts = d.options || {};
  try {
    if (action === 'DEDUPE') {
      var seen = new Set();
      var out = [];
      for (var i = 0; i < leads.length; i++) {
        var l = leads[i];
        var p = String(l.mobilePhone || l.phone || '').replace(/\\D/g, '').slice(-10);
        var n = String(l.name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        var key = (p && p.length >= 6) ? ('p:' + p) : ('n:' + n);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        out.push(l);
      }
      self.postMessage({ id: id, ok: true, result: out });
      return;
    }

    if (action === 'FILTER_AND_SORT') {
      var q = String(opts.search || '').trim().toLowerCase();
      var zoneF = String(opts.zone || '').trim().toLowerCase();
      var subF = String(opts.subcategory || '').trim().toLowerCase();
      var res = [];
      for (var j = 0; j < leads.length; j++) {
        var item = leads[j];
        if (!item) continue;
        if (opts.hasMobile && !(item.mobilePhone || item.isMobile)) continue;
        if (opts.hasEmail && !(item.email || (Array.isArray(item.emails) && item.emails.length))) continue;
        if (opts.hasWebsite && !item.website) continue;
        if (opts.hasSocials && !(item.instagram || item.facebook || item.linkedin || item.youtube || item.twitter || item.tiktok || item.threads)) continue;
        if (opts.minRating && Number(item.rating || 0) < Number(opts.minRating)) continue;
        if (zoneF && String(item.zone || item.locality || item.area || '').toLowerCase() !== zoneF) continue;
        if (subF && String(item.matchedSubcategory || item.subcategory || item.category || '').toLowerCase() !== subF) continue;
        if (q) {
          var hay = (
            (item.name || '') + ' ' +
            (item.phone || '') + ' ' + (item.mobilePhone || '') + ' ' +
            (item.email || '') + ' ' +
            (item.address || '') + ' ' +
            (item.zone || '') + ' ' +
            (item.category || '') + ' ' +
            (item.matchedSubcategory || '')
          ).toLowerCase();
          if (hay.indexOf(q) === -1) continue;
        }
        res.push(item);
      }
      var sortBy = String(opts.sortBy || 'quality');
      function bestRank(l) {
        if (!l) return 0;
        var hasMob = Boolean(l.mobilePhone || l.isMobile);
        var hasPh = Boolean(hasMob || l.phone || l.landlinePhone);
        var hasWa = Boolean(l.whatsappLink || l.whatsappUrl || l.whatsappAvailable || hasMob);
        var emails = Array.isArray(l.emails) ? l.emails.length : 0;
        var hasEm = Boolean(l.email || emails > 0);
        var hasWeb = Boolean(l.website || l.url);
        var soc = (l.instagram ? 1 : 0) + (l.facebook ? 1 : 0) + (l.linkedin ? 1 : 0) + (l.youtube ? 1 : 0) + (l.twitter ? 1 : 0) + (l.tiktok ? 1 : 0) + (l.threads ? 1 : 0);
        var hasDm = Boolean((l.decisionMaker && l.decisionMaker.name) || l.proprietor || l.owner || l.registrationId);
        var qBase = Number(l.quality_score != null ? l.quality_score : (l.qualityScore || 0));
        var rat = Number(l.rating || l.totalScore || 0);
        var rev = Number(l.reviewsCount || l.reviews || l.reviewCount || 0);
        return qBase * 2 + (hasMob ? 140 : (hasPh ? 55 : 0)) + (hasWa ? 35 : 0) + (hasEm ? 95 + Math.min(30, Math.max(0, emails - 1) * 10) : 0) + (hasWeb ? 65 : 0) + soc * 40 + (hasDm ? 45 : 0) + (l.address || l.pincode ? 15 : 0) + (rat > 0 ? rat * 12 : 0) + (rev > 0 ? Math.min(45, Math.log(rev + 1) / Math.LN10 * 15) : 0);
      }
      if (sortBy === 'quality' || sortBy === 'best') res.sort(function(a, b) { return bestRank(b) - bestRank(a); });
      else if (sortBy === 'rating') res.sort(function(a, b) { return Number(b.rating || 0) - Number(a.rating || 0); });
      else if (sortBy === 'reviews') res.sort(function(a, b) { return Number(b.reviewsCount || b.reviews || b.reviewCount || 0) - Number(a.reviewsCount || a.reviews || a.reviewCount || 0); });
      else if (sortBy === 'area') res.sort(function(a, b) { return String(a.zone || a.locality || a.address || '').localeCompare(String(b.zone || b.locality || b.address || '')); });
      else if (sortBy === 'name') res.sort(function(a, b) { return String(a.name || '').localeCompare(String(b.name || '')); });
      self.postMessage({ id: id, ok: true, result: res });
      return;
    }

    if (action === 'COMPUTE_STATS') {
      var mobiles = 0, whatsapp = 0, emails = 0, websites = 0, socials = 0;
      var zones = {}, subcats = {};
      for (var k = 0; k < leads.length; k++) {
        var r = leads[k];
        if (!r) continue;
        if (r.mobilePhone || r.isMobile) mobiles++;
        if (r.whatsappLink || r.whatsappUrl || r.mobilePhone || r.isMobile) whatsapp++;
        if (r.email || (Array.isArray(r.emails) && r.emails.length)) emails++;
        if (r.website) websites++;
        if (r.instagram || r.facebook || r.linkedin || r.youtube || r.twitter || r.tiktok) socials++;
        var z = String(r.zone || r.locality || r.area || 'Other').trim();
        zones[z] = (zones[z] || 0) + 1;
        var sc = String(r.matchedSubcategory || r.subcategory || r.category || 'General').trim();
        subcats[sc] = (subcats[sc] || 0) + 1;
      }
      self.postMessage({ id: id, ok: true, result: { total: leads.length, mobiles: mobiles, whatsapp: whatsapp, emails: emails, websites: websites, socials: socials, zones: zones, subcats: subcats } });
      return;
    }

    if (action === 'BUILD_CSV_30COL') {
      var lines = [];
      if (!opts.noHeader) lines.push(CSV_30_HEADERS.map(cleanCell).join(','));
      for (var m = 0; m < leads.length; m++) {
        if (leads[m]) lines.push(rowToCsv30(leads[m], opts.folderMeta || null));
      }
      self.postMessage({ id: id, ok: true, result: lines.join('\\r\\n') });
      return;
    }

    if (action === 'BUILD_CSV') {
      var cols = ['Business Name', 'Category', 'City', 'Country', 'Phone', 'WhatsApp', 'Website', 'Address'];
      var lines8 = [cols.map(cleanCell).join(',')];
      for (var n = 0; n < leads.length; n++) {
        var row = leads[n];
        lines8.push([row.name || '', row.category || '', row.city || '', row.country || '', row.phone || '', waUrl(row), row.website || '', row.address || ''].map(cleanCell).join(','));
      }
      self.postMessage({ id: id, ok: true, result: lines8.join('\\r\\n') });
      return;
    }

    self.postMessage({ id: id, ok: false, error: 'Unsupported action: ' + action });
  } catch (err) {
    self.postMessage({ id: id, ok: false, error: String((err && err.message) || err) });
  }
};
`;

const CSV_30_HEADERS_FALLBACK = [
  'Business Name', 'Search Group', 'Business Subcategory', 'Business Category',
  'Primary Mobile', 'Mobile Verified', 'WhatsApp Link', 'Secondary / STD Phone',
  'Email', 'All Emails', 'Website', 'Instagram', 'Facebook', 'LinkedIn', 'YouTube', 'X / Twitter',
  'Zone / Ward', 'Area', 'Address', 'City', 'State', 'Pincode', 'Country',
  'Rating', 'Reviews', 'Quality Score', 'Google Maps Link', 'Search Folder', 'CRM Stage', 'Source Platform',
  'TikTok', 'Threads', 'Decision Maker', 'Opening Hours', 'Registration ID', 'Description'
];

function cleanCellFallback(val) {
  let s = String(val == null ? '' : val);
  const trimmed = s.trimStart();
  if (trimmed && /^\+\d/.test(trimmed)) {
    const parts = trimmed.split(/\s*[,;]\s*/).filter(Boolean);
    if (parts.length && parts.every((p) => /^\+?\d[\d\s\-()]{6,22}$/.test(p))) return `"${s.replace(/"/g, '""')}"`;
  }
  if (/^[=+\-@\t\r]/.test(trimmed)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

export function buildCsv30Sync(leads = [], folderMeta = null) {
  if (!Array.isArray(leads) || leads.length === 0) return '';
  const lines = [CSV_30_HEADERS_FALLBACK.map(cleanCellFallback).join(',')];
  for (const l of leads) {
    if (!l) continue;
    const mob = l.mobilePhone || (l.isMobile ? (l.phone || '') : '');
    const std = l.landlinePhone || (!l.isMobile && l.phone && l.phone !== mob ? l.phone : (l.secondaryPhone || ''));
    const d = String(mob || '').replace(/\D/g, '');
    const wa = l.whatsappLink || l.whatsappUrl || (d.length >= 10 ? `https://wa.me/${d}` : '');
    const rawMaps = String(l.mapsUrl || l.googleMapsUrl || l.mapsLink || '').trim();
    const maps = (rawMaps && /^https?:\/\/(?:www\.)?(?:google\.[a-z.]+\/maps|maps\.google\.[a-z.]+)\//i.test(rawMaps))
      ? rawMaps
      : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([l.name || '', l.address || l.city || ''].filter(Boolean).join(', '))}`;
    const zone = l.zone || l.zoneName || l.locality || l.area || '';
    const emails = Array.isArray(l.emails) ? l.emails.join('; ') : (l.email || '');
    const score = l.quality_score != null ? l.quality_score : (l.qualityScore != null ? l.qualityScore : '');
    lines.push([
      l.name || l.title || '', (folderMeta && folderMeta.query) || l.query || '',
      l.matchedSubcategory || l.subcategory || '', String(l.category || '').replace(/^hospitals$/i, 'Hospital').replace(/^clinics$/i, 'Clinic').replace(/\b\w/g, (m) => m.toUpperCase()),
      mob, mob ? 'Yes' : 'No', wa, std,
      l.email || (Array.isArray(l.emails) ? (l.emails[0] || '') : ''), emails,
      (/drive\.google\.com|docs\.google\.com|forms\.gle|dropbox\.com/i.test(l.website || '') ? '' : (l.website || '')), l.instagram || '', l.facebook || '', l.linkedin || '', l.youtube || '', l.twitter || '',
      zone, l.area || l.locality || zone, l.address || '',
      l.city || (folderMeta && folderMeta.city) || '', l.state || (folderMeta && folderMeta.stateName) || '',
      String(l.pincode || l.postalCode || '').trim().replace(/\.0+$/, ''), l.country || (folderMeta && folderMeta.country) || 'IN',
      l.rating != null ? l.rating : '',
      l.reviewsCount != null ? l.reviewsCount : (l.reviews != null ? l.reviews : (l.reviewCount != null ? l.reviewCount : '')),
      score, maps, (folderMeta && folderMeta.title) || '', l.crmStage || 'new', 'Scraper',
      l.tiktok || '', l.threads || '',
      l.decisionMaker ? `${l.decisionMaker.name || ''}${l.decisionMaker.title ? ` (${l.decisionMaker.title})` : ''}` : '',
      l.openingHours || '', l.registrationId || '', l.description || ''
    ].map(cleanCellFallback).join(','));
  }
  return lines.join('\r\n');
}
