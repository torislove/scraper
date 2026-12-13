/**
 * shared/workers/exportFormats.js
 * Off-thread CSV and vCard 3.0 builders used inside Web Workers.
 */

export function cleanCsvCell(v) {
  let s = String(v == null ? '' : v);
  if (/^[=+\-@\t\r]/.test(s) && !/^\+\d[\d\s\-()]{6,}$/.test(s.trim())) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

export function buildCsv(leads = []) {
  const cols = ['Business Name', 'Category', 'Mobile', 'Phone', 'Email', 'Website', 'Zone', 'Address', 'City', 'State', 'Country'];
  const rows = [cols.map(cleanCsvCell).join(',')];
  for (const l of leads) {
    if (!l || !l.name) continue;
    rows.push([
      l.name, l.matchedSubcategory || l.category, l.mobilePhone || '', l.phone || '',
      l.email || '', l.website || '', l.zone || '', l.address || '', l.city || '', l.state || '', l.country || ''
    ].map(cleanCsvCell).join(','));
  }
  return rows.join('\r\n');
}

export function buildVcf(leads = []) {
  return leads
    .filter((l) => l && l.name && (l.mobilePhone || l.phone))
    .map((l) => [
      'BEGIN:VCARD',
      'VERSION:3.0',
      `FN:${String(l.name).replace(/[\r\n]/g, ' ')}`,
      `ORG:${String(l.category || 'Business').replace(/[\r\n]/g, ' ')}`,
      `TEL;TYPE=CELL:${String(l.mobilePhone || l.phone)}`,
      l.email ? `EMAIL:${String(l.email)}` : '',
      l.address ? `ADR:;;${String(l.address).replace(/[\r\n;]/g, ' ')}` : '',
      'END:VCARD'
    ].filter(Boolean).join('\r\n'))
    .join('\r\n');
}
