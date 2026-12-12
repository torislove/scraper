'use strict';

/**
 * cities_sg.js
 * Authoritative municipal zone clusters for Singapore (SG).
 * Real districts/planning areas only — 20+ zones so the yield floor is
 * never met by synthetic polygon_grid sectors.
 */

module.exports = {
  singapore: {
    city: 'Singapore',
    state: 'Singapore',
    country: 'SG',
    center: { lat: 1.3521, lng: 103.8198 },
    bounds: { minLat: 1.20, maxLat: 1.48, minLng: 103.60, maxLng: 104.05 },
    rejectTerms: ['malaysia', 'kuala lumpur', 'johor bahru', 'batam'],
    zones: [
      { name: 'Downtown Core Singapore', lat: 1.2870, lng: 103.8520, radiusKm: 1.8 },
      { name: 'Orchard Road', lat: 1.3048, lng: 103.8318, radiusKm: 1.5 },
      { name: 'Marina Bay Singapore', lat: 1.2840, lng: 103.8610, radiusKm: 1.5 },
      { name: 'Jurong East Industrial', lat: 1.3329, lng: 103.7436, radiusKm: 2.0 },
      { name: 'Tampines Hub', lat: 1.3530, lng: 103.9450, radiusKm: 2.0 },
      { name: 'Woodlands Commercial', lat: 1.4380, lng: 103.7890, radiusKm: 2.0 },
      { name: 'Bugis & Kampong Glam', lat: 1.3000, lng: 103.8580, radiusKm: 1.3 },
      { name: 'Tanjong Pagar', lat: 1.2760, lng: 103.8430, radiusKm: 1.3 },
      { name: 'Raffles Place', lat: 1.2800, lng: 103.8510, radiusKm: 1.0 },
      { name: 'Chinatown Singapore', lat: 1.2830, lng: 103.8450, radiusKm: 1.0 },
      { name: 'Civic District', lat: 1.2930, lng: 103.8530, radiusKm: 1.2 },
      { name: 'Marina Centre', lat: 1.2790, lng: 103.8580, radiusKm: 1.3 },
      { name: 'River Valley', lat: 1.2870, lng: 103.8400, radiusKm: 1.0 },
      { name: 'Novena', lat: 1.3200, lng: 103.8430, radiusKm: 1.2 },
      { name: 'Newton', lat: 1.3120, lng: 103.8380, radiusKm: 1.2 },
      { name: 'Bukit Timah', lat: 1.3250, lng: 103.8150, radiusKm: 1.8 },
      { name: 'Tanglin', lat: 1.3050, lng: 103.8200, radiusKm: 1.3 },
      { name: 'River Valley East', lat: 1.2900, lng: 103.8450, radiusKm: 1.0 },
      { name: 'Kallang', lat: 1.3110, lng: 103.8700, radiusKm: 1.5 },
      { name: 'Geylang', lat: 1.3110, lng: 103.8900, radiusKm: 1.5 },
      { name: 'MacPherson', lat: 1.3350, lng: 103.8900, radiusKm: 1.5 },
      { name: 'Serangoon', lat: 1.3500, lng: 103.8730, radiusKm: 1.5 },
      { name: 'Ang Mo Kio', lat: 1.3690, lng: 103.8490, radiusKm: 1.8 },
      { name: 'Bishan', lat: 1.3510, lng: 103.8490, radiusKm: 1.5 },
      { name: 'Toa Payoh', lat: 1.3330, lng: 103.8470, radiusKm: 1.5 },
      { name: 'Queenstown', lat: 1.2940, lng: 103.8000, radiusKm: 1.3 },
      { name: 'Redhill', lat: 1.2870, lng: 103.8170, radiusKm: 1.2 },
      { name: 'Telok Blangah', lat: 1.2700, lng: 103.8150, radiusKm: 1.3 },
      { name: 'Bukit Merah', lat: 1.2820, lng: 103.8180, radiusKm: 1.5 },
      { name: 'Jurong West', lat: 1.3400, lng: 103.7100, radiusKm: 1.8 },
      { name: 'Clementi', lat: 1.3150, lng: 103.7650, radiusKm: 1.5 },
      { name: 'One-North (Buona Vista)', lat: 1.3000, lng: 103.7900, radiusKm: 1.3 },
      { name: 'Farrer Park', lat: 1.3120, lng: 103.8540, radiusKm: 1.0 },
      { name: 'Boon Keng', lat: 1.3220, lng: 103.8620, radiusKm: 1.0 },
      { name: 'Bendemeer', lat: 1.3180, lng: 103.8620, radiusKm: 1.0 },
      { name: 'Kranji', lat: 1.4350, lng: 103.7550, radiusKm: 1.8 },
      { name: 'Yishun', lat: 1.4300, lng: 103.8350, radiusKm: 1.8 },
      { name: 'Sembawang', lat: 1.4450, lng: 103.8200, radiusKm: 1.8 },
      { name: 'Punggol', lat: 1.4050, lng: 103.9020, radiusKm: 1.8 },
      { name: 'Hougang', lat: 1.3720, lng: 103.8930, radiusKm: 1.5 },
      { name: 'Bedok', lat: 1.3240, lng: 103.9300, radiusKm: 1.8 },
      { name: 'Pasir Ris', lat: 1.3730, lng: 103.9500, radiusKm: 1.8 },
      { name: 'Changi Business Park', lat: 1.3450, lng: 103.9700, radiusKm: 2.0 },
      { name: 'Tuas', lat: 1.3200, lng: 103.6500, radiusKm: 2.2 },
      { name: 'Sungei Kadut', lat: 1.4300, lng: 103.7600, radiusKm: 1.8 },
      { name: 'Seletar Aerospace', lat: 1.4050, lng: 103.8700, radiusKm: 1.8 }
    ]
  }
};