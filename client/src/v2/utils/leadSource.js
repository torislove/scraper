/**
 * Lead export helpers — turns the live lead list into a clean, branded
 * spreadsheet (CSV) ready for Excel / Google Sheets / CRM import.
 */

import { getAllDisplayPhones, resolveLeadCountry } from '../../utils/phoneClassify.js';
import {
  BRAND_NAME,
  BRAND_URL,
  csvToBrandedTsv,
  getAutoOpenGoogleSheets,
  launchCsvInGoogleSheets
} from '@shared/utils/googleSheetsLauncher';
import { sanitizeCsvFormulaCell } from '@shared/utils/sheetHtmlBuilder';
import { getLeadDisplayTaxonomy } from '@shared/data/leadDisplayTaxonomy';

function csvCell(value) {
  const text = sanitizeCsvFormulaCell(value);
  return `"${text.replace(/"/g, '""')}"`;
}

/**
 * Split a lead's numbers into the export rule:
 *   Primary Phone   = the first parser-validated mobile (never a landline)
 *   Secondary Phone = every other number (extra mobiles + landlines)
 *
 * A lead whose only number is a landline therefore exports with an empty
 * Primary Phone and the landline in Secondary Phone — the dialer column never
 * silently mixes in a number that cannot receive WhatsApp.
 */
export function exportPhones(lead) {
  const ccHint = resolveLeadCountry(lead, 'IN');
  const dual = getAllDisplayPhones(lead, ccHint);
  if (dual.primary || dual.all.length > 0) {
    const mobile = dual.mobile;
    const rest = dual.all.filter(n => n !== mobile);
    const waUrl = mobile
      ? (mobile.whatsappUrl || `https://wa.me/${(mobile.e164 || mobile.digits || '').replace(/\D/g, '')}`)
      : '';
    return {
      primary: mobile ? mobile.display || mobile.raw : '',
      secondary: rest.map(n => n.display || n.raw).filter(Boolean).join(', '),
      whatsapp: waUrl,
      isMobile: Boolean(mobile)
    };
  }
  return { primary: '', secondary: '', whatsapp: '', isMobile: false };
}

/**
 * Build a spreadsheet-ready CSV containing every extracted contact, social,
 * geo, and provenance column for Excel/Sheets/CRM import.
 */
const IGNORE_FB_SEG = new Set(['2008', 'profile.php', 'people', 'p', 'sharer.php', 'sharer', 'share.php', 'share', 'wordpresscom', 'tr', 'plugins', 'dialog', 'groups', 'events', 'help', 'pages', 'login', 'recover', 'watch', 'pg', 'settings', 'rsrc.php', 'privacy', 'policies', 'directory', 'hashtag', 'business.php', 'zomato', 'swiggy.in', 'swiggy', 'mymagicpin', 'magicpin', 'justdial', 'eazydiner', 'wedmegood']);
const IGNORE_IG_SEG = new Set(['p', 'reel', 'reels', 'stories', 'explore', 'accounts', 'about', 'legal', 'o1', 'popular', 'search', 'settings', 'privacy', 'zomato', 'zomatoin', 'swiggyindia', 'swiggy', 'mymagicpindelhi', 'magicpin.official', 'magicpin', 'justdial', 'eazydiner', 'wedmegood', 'wix']);
const AGGREGATOR_EMAIL_EXPORT_RE = /(?:@(?:zomato\.com|zomato\.in|zoma\.to|swiggy\.in|swiggy\.com|magicpin\.in|magicpin\.com|eazydiner\.com|dineout\.co\.in|justdial\.com|sulekha\.com|linktr\.ee|google\.com|mysite\.com|example\.com|wedmegood\.com|weddingwire\.in|shaadisaga\.com|weddingbazaar\.com|godaddy\.com|squarespace\.com|wix\.com|wixpress\.com|facebook\.com|instagram\.com)|sentry|^z0{5,}@)/i;

function cleanEmailCell(val) {
  const e = String(val || '').trim();
  if (!e || AGGREGATOR_EMAIL_EXPORT_RE.test(e)) return '';
  return e;
}

function cleanSocialCell(val, kind = '') {
  const s = String(val || '').trim();
  if (!s || /bing\.com\/ck\/a|xnxx|xvideos|xhamster|pornhub|eporner|rat\.xxx|rsrc\.php|wixstatic\.com|wixsite\.com|wedmegood\.com|linktr\.ee/i.test(s)) return '';
  if (kind === 'fb') {
    const m = s.match(/facebook\.com\/([^/?#]+)/i);
    const h = m ? m[1] : '';
    if (!h || h.length < 3 || IGNORE_FB_SEG.has(h.toLowerCase())) return '';
  } else if (kind === 'ig') {
    const m = s.match(/instagram\.com\/([^/?#]+)/i);
    const h = m ? m[1] : '';
    if (!h || h.length < 3 || IGNORE_IG_SEG.has(h.toLowerCase())) return '';
  } else if (kind === 'li') {
    if (/linkedin\.com\/company\/(?:zomato|swiggy-in|swiggy|10072367|magicpin|justdial|eazydiner)(?:\/|\?|$)/i.test(s)) return '';
  } else if (kind === 'yt') {
    const m = s.match(/youtube\.com\/(?:@|channel\/|c\/)?([^/?#]+)/i);
    const h = m ? m[1] : '';
    if (!h || h.length < 3 || /^(?:UC2k3Ynsz9imCRtASKUGCxew|zomato|swiggyindia|magicpin)$/i.test(h)) return '';
    if (/^UC[a-zA-Z0-9_-]{20,}$/.test(h)) return `https://youtube.com/channel/${h}`;
  }
  return s;
}

export function buildLeadCsv(leads, { city = '', query = '', country = '' } = {}) {
  const headers = [
    'Business Name', 'Search Group', 'Business Subcategory', 'Business Category', 'Primary Mobile', 'Mobile Verified',
    'WhatsApp Link', 'Secondary / STD Phone', 'Email', 'All Emails', 'Website',
    'Instagram', 'Facebook', 'LinkedIn', 'YouTube',
    'Zone / Ward', 'Area', 'Address', 'City', 'State', 'Pincode', 'Country',
    'Rating', 'Reviews', 'Google Maps Link', 'Search Folder', 'CRM Stage',
    'Source Platform', 'Platform Link'
  ];
  const seenExport = new Set();
  const deduped = [];
  for (const lead of (Array.isArray(leads) ? leads : [])) {
    if (!lead) continue;
    const phones = exportPhones(lead);
    const pid = String(lead.placeId || lead.place_id || '').trim();
    const lid = String(lead.id || '').trim();
    const nameKey = String(lead.name || lead.title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const addressKey = String(lead.address || lead.formattedAddress || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const mobileKey = (phones.primary || '').replace(/\D/g, '').slice(-10);
    const identity = pid ? `p:${pid}` : lid ? `id:${lid}` : nameKey && addressKey
      ? `na:${nameKey}|${addressKey}` : mobileKey.length === 10 ? `m:${mobileKey}` : '';
    if (identity && seenExport.has(identity)) continue;
    if (identity) seenExport.add(identity);
    deduped.push({ lead, phones });
  }
  const rows = deduped.map(({ lead, phones }) => {
    const displayTaxonomy = getLeadDisplayTaxonomy(lead, query, country || lead.country);
    const zoneName = lead.locality || lead.area || lead.zone || lead.searchZone || '';
    const area = lead.area || lead.locality || zoneName;
    const rawCity = String(lead.city || lead.village || city || '').trim();
    const safeRawCity = /^(?:IN|US|GB|UK|AU|AE|UAE)$/i.test(rawCity) ? '' : rawCity;
    const cityVal = /\blondon\s+colony\b/i.test(safeRawCity) ? 'London' : safeRawCity;
    const addr = String(lead.address || '');
    const cc = String(lead.country || country || '').toUpperCase();
    let pinVal = String(lead.postalCode || lead.pincode || '').trim();
    const trailingAddr = addr.includes(',') ? addr.split(',').slice(1).join(',') : '';
    // Re-parse US/AU street-number false positives (e.g. "45520 Utica Park Blvd... MI 48315")
    if ((cc === 'US' || cc === 'CA') && pinVal && addr) {
      const mStateZip = addr.match(/\b(?:AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC)\s+(\d{5})(?:-\d{4})?\b/i);
      if (mStateZip && mStateZip[1] !== pinVal && new RegExp(`^${pinVal}\\b`).test(addr.trim())) pinVal = mStateZip[1];
    }
    if (!pinVal && addr) {
      if (cc === 'GB') {
        const m = addr.match(/\b([A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2})\b/i);
        if (m) {
          const c = m[1].toUpperCase().replace(/\s+/g, '');
          pinVal = c.length > 4 ? `${c.slice(0, -3)} ${c.slice(-3)}` : c;
        }
      } else if (cc === 'US' || cc === 'CA') {
        const ms = addr.match(/\b(?:AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC)\s+(\d{5})(?:-\d{4})?\b/i);
        const mCa = addr.match(/\b([A-Z]\d[A-Z]\s?\d[A-Z]\d)\b/i);
        const zips = trailingAddr ? Array.from(trailingAddr.matchAll(/\b(\d{5})(?:-\d{4})?\b/g)) : [];
        if (ms) pinVal = ms[1];
        else if (mCa) pinVal = mCa[1].toUpperCase();
        else if (zips.length) pinVal = zips[zips.length - 1][1];
      } else if (cc === 'IN') {
        const pins = Array.from(addr.matchAll(/\b([1-8]\d{5})\b/g));
        if (pins.length) pinVal = pins[pins.length - 1][1];
        else if (/guntur/i.test(`${cityVal} ${addr}`)) {
          if (/brodipet|arundelpet|arundalpet/i.test(`${addr} ${area}`)) pinVal = '522002';
          else if (/koritepadu/i.test(`${addr} ${area}`)) pinVal = '522007';
          else if (/gorantla/i.test(`${addr} ${area}`)) pinVal = '522034';
          else if (/old\s*guntur|kothapet|main\s*road/i.test(`${addr} ${area}`)) pinVal = '522001';
          else if (/chuttugunta|at\s*agraharam/i.test(`${addr} ${area}`)) pinVal = '522004';
          else if (/krishna\s*nagar|pattabhipuram|gujjanagundla|vidya\s*nagar/i.test(`${addr} ${area}`)) pinVal = '522006';
        }
      } else if (cc === 'AU') {
        const ms = addr.match(/\b(?:NSW|VIC|QLD|WA|SA|TAS|ACT|NT)\s+(\d{4})\b/i);
        const pcs = trailingAddr ? Array.from(trailingAddr.matchAll(/\b(\d{4})\b/g)) : [];
        if (ms) pinVal = ms[1];
        else if (pcs.length) pinVal = pcs[pcs.length - 1][1];
      }
    }
    let stateVal = String(lead.state || '').trim();
    if (/^(?:IN|US|GB|UK|AU|AE|UAE)$/i.test(stateVal)) stateVal = '';
    if (!stateVal) {
      if (cc === 'IN') {
        if (/guntur|vijayawada|visakhapatnam|vizag|tirupati|nellore|kakinada|rajahmundry/i.test(`${cityVal} ${addr}`)) stateVal = 'Andhra Pradesh';
        else if (/hyderabad|secunderabad|warangal/i.test(`${cityVal} ${addr}`)) stateVal = 'Telangana';
        else if (/bangalore|bengaluru|mysore/i.test(`${cityVal} ${addr}`)) stateVal = 'Karnataka';
        else if (/chennai|coimbatore/i.test(`${cityVal} ${addr}`)) stateVal = 'Tamil Nadu';
        else if (/mumbai|pune/i.test(`${cityVal} ${addr}`)) stateVal = 'Maharashtra';
        else if (/delhi/i.test(`${cityVal} ${addr}`)) stateVal = 'Delhi';
      } else if (cc === 'GB') {
        stateVal = /london/i.test(`${cityVal} ${addr}`) ? 'Greater London' : 'England';
      } else if (cc === 'US') {
        const m = addr.match(/\b([A-Z]{2})\s+\d{5}\b/);
        if (m) stateVal = m[1];
        else if (/austin|dallas|houston|san\s*antonio/i.test(`${cityVal} ${addr}`)) stateVal = 'TX';
        else if (/los\s*angeles|san\s*francisco|san\s*diego/i.test(`${cityVal} ${addr}`)) stateVal = 'CA';
        else if (/miami|orlando|tampa/i.test(`${cityVal} ${addr}`)) stateVal = 'FL';
        else if (/chicago/i.test(`${cityVal} ${addr}`)) stateVal = 'IL';
        else if (/new\s*york/i.test(`${cityVal} ${addr}`)) stateVal = 'NY';
      } else if (cc === 'AU') {
        const m = addr.match(/\b(NSW|VIC|QLD|WA|SA|TAS|ACT|NT)\b/i);
        if (m) stateVal = m[1].toUpperCase();
        else if (/sydney/i.test(`${cityVal} ${addr}`)) stateVal = 'NSW';
        else if (/melbourne/i.test(`${cityVal} ${addr}`)) stateVal = 'VIC';
        else if (/brisbane/i.test(`${cityVal} ${addr}`)) stateVal = 'QLD';
        else if (/perth/i.test(`${cityVal} ${addr}`)) stateVal = 'WA';
      } else if (cc === 'AE') {
        const m = addr.match(/\b(Dubai|Abu Dhabi|Sharjah|Ajman|Ras Al Khaimah|Fujairah|Umm Al Quwain)\b/i);
        if (m) stateVal = m[1];
        else if (/dubai|deira|bur\s*dubai|mankhool|karama|al\s*quoz|al\s*barsha|jlt|jumeirah|business\s*bay/i.test(`${cityVal} ${addr}`)) stateVal = 'Dubai';
        else if (/abu\s*dhabi|muss?aff?ah|al\s*ain|khalifa\s*city|reem\s*island|yas\s*island/i.test(`${cityVal} ${addr}`)) stateVal = 'Abu Dhabi';
        else if (/sharjah|al\s*majaz|muwaileh/i.test(`${cityVal} ${addr}`)) stateVal = 'Sharjah';
      }
    }
    const isProxy = Boolean(lead.isVirtualProxy || lead.mobileVerified === 'Proxy' || phones.mobile?.isVirtualProxy);
    const verifiedLabel = isProxy ? 'Proxy' : (phones.isMobile ? 'Yes' : 'No');
    const waLink = isProxy ? '' : phones.whatsapp;
    const filteredEmails = Array.isArray(lead.emails)
      ? lead.emails.map(cleanEmailCell).filter(Boolean)
      : [];
    const primaryEmail = cleanEmailCell(lead.email) || filteredEmails[0] || '';
    const allEmails = filteredEmails.length ? filteredEmails.join('; ') : primaryEmail;
    return [
      lead.name || 'Unknown Business',
      displayTaxonomy.umbrellaLabel || displayTaxonomy.businessIntent,
      displayTaxonomy.subcategory,
      displayTaxonomy.category,
      phones.primary,
      verifiedLabel,
      waLink,
      phones.secondary,
      primaryEmail,
      allEmails,
      cleanSocialCell(lead.website || lead.url),
      cleanSocialCell(lead.instagram, 'ig'),
      cleanSocialCell(lead.facebook, 'fb'),
      cleanSocialCell(lead.linkedin, 'li'),
      cleanSocialCell(lead.youtube, 'yt'),
      zoneName,
      area,
      addr,
      cityVal,
      stateVal,
      pinVal,
      lead.country || '',
      lead.rating != null ? lead.rating : '',
      lead.reviewsCount != null ? lead.reviewsCount : '',
      lead.googleMapsUrl || lead.mapsLink || (lead.placeId
        ? `https://www.google.com/maps/place/?q=place_id:${lead.placeId}`
        : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([lead.name, area, cityVal].filter(Boolean).join(', '))}`),
      lead.sessionId || '',
      lead.crmStage || 'new',
      BRAND_NAME,
      BRAND_URL
    ].map(csvCell).join(',');
  });
  return [headers.map(csvCell).join(','), ...rows].join('\r\n');
}

/** Trigger a browser download of the CSV built above + optional Google Sheets auto-open. */
export function downloadLeadCsv(leads, filename = `leads_${Date.now()}.csv`, options = {}) {
  const list = Array.isArray(leads) ? leads : [];
  if (!list.length) return false;
  const csv = buildLeadCsv(list, options);
  const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  const finalName = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  link.download = finalName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);

  const shouldOpenSheets = options.openSheets === true
    || (options.skipAutoSheets !== true && getAutoOpenGoogleSheets());
  if (shouldOpenSheets && typeof window !== 'undefined') {
    if (navigator.clipboard?.writeText) {
      try { void navigator.clipboard.writeText(csvToBrandedTsv(csv).tsv); } catch (_) { /* ignore */ }
    }
    const win = options.targetWindow || window.open('about:blank', '_blank');
    void launchCsvInGoogleSheets({
      csvText: csv,
      title: finalName.replace(/\.csv$/i, ''),
      authToken: options.authToken || '',
      targetWindow: win
    });
  }
  return true;
}
