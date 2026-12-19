/** Country-aware starter queries for empty and mobile search states. */

export const POPULAR_SEARCHES = {
  IN: [
    { q: 'hospitals', c: 'Hyderabad' },
    { q: 'dental clinics', c: 'Pune' },
    { q: 'business schools', c: 'Hyderabad' },
    { q: 'photographers', c: 'Delhi' },
    { q: 'chartered accountants', c: 'Mumbai' }
  ],
  US: [
    { q: 'photographers', c: 'Dallas' },
    { q: 'dentists', c: 'Austin' },
    { q: 'real estate agents', c: 'Miami' },
    { q: 'law firms', c: 'Chicago' },
    { q: 'hvac contractors', c: 'Phoenix' }
  ],
  GB: [
    { q: 'solicitors', c: 'London' },
    { q: 'dentists', c: 'Manchester' },
    { q: 'architects', c: 'Bristol' },
    { q: 'restaurants', c: 'Edinburgh' },
    { q: 'plumbers', c: 'Leeds' }
  ],
  AU: [
    { q: 'dental implants', c: 'Sydney' },
    { q: 'photographers', c: 'Melbourne' },
    { q: 'real estate agents', c: 'Brisbane' },
    { q: 'builders', c: 'Perth' },
    { q: 'cafes', c: 'Adelaide' }
  ],
  AE: [
    { q: 'real estate', c: 'Dubai' },
    { q: 'dental clinics', c: 'Abu Dhabi' },
    { q: 'business setup consultants', c: 'Dubai' },
    { q: 'photographers', c: 'Sharjah' },
    { q: 'salons', c: 'Dubai' }
  ],
  CA: [
    { q: 'dental clinics', c: 'Toronto' },
    { q: 'plumbers', c: 'Vancouver' },
    { q: 'law firms', c: 'Montreal' },
    { q: 'real estate agents', c: 'Calgary' },
    { q: 'accountants', c: 'Ottawa' }
  ],
  DE: [
    { q: 'hospitals', c: 'Berlin' },
    { q: 'dentists', c: 'Munich' },
    { q: 'lawyers', c: 'Hamburg' },
    { q: 'chartered accountants', c: 'Frankfurt' },
    { q: 'restaurants', c: 'Cologne' }
  ],
  FR: [
    { q: 'dental clinics', c: 'Paris' },
    { q: 'restaurants', c: 'Lyon' },
    { q: 'lawyers', c: 'Marseille' },
    { q: 'bakery', c: 'Toulouse' },
    { q: 'hotels', c: 'Nice' }
  ],
  IE: [
    { q: 'hospitals', c: 'Dublin' },
    { q: 'dental clinics', c: 'Cork' },
    { q: 'lawyers', c: 'Galway' },
    { q: 'plumbers', c: 'Limerick' },
    { q: 'hotels', c: 'Dublin' }
  ],
  NZ: [
    { q: 'plumbers', c: 'Auckland' },
    { q: 'dental clinics', c: 'Wellington' },
    { q: 'car repair', c: 'Christchurch' },
    { q: 'builders', c: 'Hamilton' },
    { q: 'cafes', c: 'Auckland' }
  ],
  SG: [
    { q: 'dental clinics', c: 'Singapore' },
    { q: 'chartered accountants', c: 'Singapore' },
    { q: 'coaching centers', c: 'Singapore' },
    { q: 'plumbers', c: 'Singapore' },
    { q: 'restaurants', c: 'Singapore' }
  ]
};

/** Strictly District/County/LGA/Emirate & State presets for Master Edition (zero city-only items). */
export const MASTER_POPULAR_SEARCHES = {
  IN: [
    { q: 'paint dealers', c: 'Guntur District, Andhra Pradesh' },
    { q: 'hospitals', c: 'Hyderabad District, Telangana' },
    { q: 'dental clinics', c: 'Pune District, Maharashtra' },
    { q: 'hardware stores', c: 'NTR District, Andhra Pradesh' },
    { q: 'software companies', c: 'Telangana' }
  ],
  US: [
    { q: 'roofing contractors', c: 'Harris County, Texas' },
    { q: 'dentists', c: 'Travis County, Texas' },
    { q: 'law firms', c: 'Cook County, Illinois' },
    { q: 'hvac contractors', c: 'Dallas County, Texas' },
    { q: 'medical clinics', c: 'California' }
  ],
  GB: [
    { q: 'solicitors', c: 'Greater London, England' },
    { q: 'dentists', c: 'Greater Manchester, England' },
    { q: 'architects', c: 'Kent, England' },
    { q: 'plumbers', c: 'West Midlands, England' },
    { q: 'accountants', c: 'Scotland' }
  ],
  AU: [
    { q: 'dental implants', c: 'Greater Sydney, New South Wales' },
    { q: 'solar installers', c: 'Greater Melbourne, Victoria' },
    { q: 'builders', c: 'City of Brisbane, Queensland' },
    { q: 'electricians', c: 'City of Parramatta, New South Wales' },
    { q: 'medical centres', c: 'New South Wales' }
  ],
  AE: [
    { q: 'real estate', c: 'Dubai Emirate, Dubai' },
    { q: 'dental clinics', c: 'Abu Dhabi Region, Abu Dhabi' },
    { q: 'logistics companies', c: 'Sharjah Emirate, Sharjah' },
    { q: 'clinics', c: 'Al Ain Region, Abu Dhabi' },
    { q: 'contractors', c: 'Abu Dhabi' }
  ],
  CA: [
    { q: 'dental clinics', c: 'Toronto, Ontario' },
    { q: 'plumbers', c: 'Metro Vancouver, British Columbia' },
    { q: 'law firms', c: 'Ontario' }
  ],
  DE: [
    { q: 'hospitals', c: 'Berlin' },
    { q: 'dentists', c: 'Bavaria' },
    { q: 'accountants', c: 'Hesse' }
  ],
  FR: [
    { q: 'dental clinics', c: 'Paris, Ile-de-France' },
    { q: 'restaurants', c: 'Lyon' },
    { q: 'hotels', c: 'Provence-Alpes-Cote d Azur' }
  ],
  IE: [
    { q: 'hospitals', c: 'Dublin, Leinster' },
    { q: 'solicitors', c: 'Cork, Munster' }
  ],
  NZ: [
    { q: 'plumbers', c: 'Auckland' },
    { q: 'builders', c: 'Wellington' }
  ],
  SG: [
    { q: 'dental clinics', c: 'Singapore' },
    { q: 'accountants', c: 'Central Region, Singapore' }
  ]
};

export function popularFor(country = 'IN', edition = 'client') {
  const cc = String(country || 'IN').toUpperCase();
  const table = edition === 'master' ? MASTER_POPULAR_SEARCHES : POPULAR_SEARCHES;
  return table[cc] || table.IN;
}

const MASTER_SCOPE = {
  IN: 'State / UT · District', US: 'State · County / Parish / Borough',
  GB: 'Nation / Region · County / Metro Borough', AU: 'State / Territory · Region / LGA',
  AE: 'Emirate · Administrative Region', CA: 'Province / Territory · Census Division',
  DE: 'Bundesland · Kreis / Bezirk', FR: 'Région · Département',
  IE: 'Province · County / Authority', NZ: 'Region · Territorial Authority', SG: 'Region · Planning Area'
};
const CLIENT_SCOPE = {
  IN: 'City · Mandal · Ward', US: 'City · County · ZIP',
  GB: 'City · Borough · Postcode', AU: 'City · Suburb · Postcode',
  AE: 'City · District · Community', CA: 'City · Borough · FSA Postal',
  DE: 'Stadt · Ortsteil · PLZ', FR: 'Ville · Arrondissement · Code Postal',
  IE: 'City · District · Eircode', NZ: 'City · Suburb · Postcode', SG: 'Area · Subzone · 6-Digit Postal'
};

export function getCountryScopeLabel(countryName = 'India', code = 'IN', isMaster = false) {
  const map = isMaster ? MASTER_SCOPE : CLIENT_SCOPE;
  return `${countryName || code} · ${map[code] || (isMaster ? 'District · County · State' : 'City · Locality')}`;
}

export default POPULAR_SEARCHES;
