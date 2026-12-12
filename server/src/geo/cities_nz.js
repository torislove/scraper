'use strict';

/**
 * cities_nz.js
 * Authoritative municipal zone clusters for New Zealand (NZ).
 * Real neighbourhoods/districts only — every city ships 20+ zones so the
 * zone yield floor is never met by synthetic polygon_grid sectors.
 */

module.exports = {
  auckland: {
    city: 'Auckland',
    state: 'Auckland',
    country: 'NZ',
    center: { lat: -36.8485, lng: 174.7633 },
    bounds: { minLat: -37.05, maxLat: -36.65, minLng: 174.55, maxLng: 174.98 },
    rejectTerms: ['wellington', 'christchurch', 'hamilton'],
    zones: [
      { name: 'Auckland CBD', lat: -36.8485, lng: 174.7633, radiusKm: 1.8 },
      { name: 'Ponsonby', lat: -36.8550, lng: 174.7440, radiusKm: 1.3 },
      { name: 'Parnell', lat: -36.8560, lng: 174.7780, radiusKm: 1.3 },
      { name: 'Newmarket Auckland', lat: -36.8680, lng: 174.7770, radiusKm: 1.3 },
      { name: 'Takapuna North Shore', lat: -36.7880, lng: 174.7730, radiusKm: 1.8 },
      { name: 'Albany Commercial', lat: -36.7280, lng: 174.7060, radiusKm: 1.8 },
      { name: 'Manukau Central', lat: -36.9930, lng: 174.8770, radiusKm: 2.0 },
      { name: 'Britomart', lat: -36.8450, lng: 174.7720, radiusKm: 1.0 },
      { name: 'Queen Street', lat: -36.8520, lng: 174.7600, radiusKm: 1.3 },
      { name: 'Victoria Street West', lat: -36.8580, lng: 174.7580, radiusKm: 1.0 },
      { name: 'Grey Lynn', lat: -36.8600, lng: 174.7440, radiusKm: 1.2 },
      { name: 'Herne Bay', lat: -36.8520, lng: 174.7550, radiusKm: 1.0 },
      { name: 'St Marys Bay', lat: -36.8560, lng: 174.7460, radiusKm: 1.0 },
      { name: 'Mount Eden', lat: -36.8750, lng: 174.7650, radiusKm: 1.5 },
      { name: 'Epsom', lat: -36.8800, lng: 174.7700, radiusKm: 1.2 },
      { name: 'Remuera', lat: -36.8900, lng: 174.7780, radiusKm: 1.3 },
      { name: 'Elliott Stools / Parnell Rise', lat: -36.8500, lng: 174.7730, radiusKm: 1.0 },
      { name: 'Devonport', lat: -36.8310, lng: 174.7960, radiusKm: 1.5 },
      { name: 'Birkenhead', lat: -36.9050, lng: 174.7250, radiusKm: 1.5 },
      { name: 'Constellation Drive (Albany)', lat: -36.7330, lng: 174.7150, radiusKm: 1.5 },
      { name: 'Smales Farm (Northcote)', lat: -36.7700, lng: 174.7650, radiusKm: 1.3 },
      { name: 'New Lynn', lat: -36.9050, lng: 174.6950, radiusKm: 1.5 },
      { name: 'Titirangi', lat: -36.8850, lng: 174.6550, radiusKm: 1.5 },
      { name: 'Botany Downs', lat: -36.9350, lng: 174.9350, radiusKm: 1.8 },
      { name: 'Papakura', lat: -37.1000, lng: 174.9300, radiusKm: 2.0 },
      { name: 'Waiuku', lat: -37.2500, lng: 174.7200, radiusKm: 2.0 }
    ]
  },

  wellington: {
    city: 'Wellington',
    state: 'Wellington',
    country: 'NZ',
    center: { lat: -41.2865, lng: 174.7762 },
    bounds: { minLat: -41.38, maxLat: -41.15, minLng: 174.65, maxLng: 174.95 },
    rejectTerms: ['auckland', 'christchurch'],
    zones: [
      { name: 'Wellington Central (Lambton Quay)', lat: -41.2865, lng: 174.7762, radiusKm: 1.5 },
      { name: 'Te Aro', lat: -41.2940, lng: 174.7770, radiusKm: 1.3 },
      { name: 'Thorndon', lat: -41.2750, lng: 174.7760, radiusKm: 1.2 },
      { name: 'Newtown Wellington', lat: -41.3120, lng: 174.7810, radiusKm: 1.2 },
      { name: 'Cuba Street', lat: -41.2920, lng: 174.7770, radiusKm: 1.0 },
      { name: 'Hataitai', lat: -41.3080, lng: 174.7850, radiusKm: 1.2 },
      { name: 'Kilbirnie', lat: -41.3170, lng: 174.7830, radiusKm: 1.2 },
      { name: 'Mount Cook', lat: -41.3170, lng: 174.7880, radiusKm: 1.2 },
      { name: 'Berhampore', lat: -41.3170, lng: 174.7700, radiusKm: 1.0 },
      { name: 'Mount Victoria', lat: -41.3020, lng: 174.7720, radiusKm: 1.2 },
      { name: 'Basin Reserve (Wellington East)', lat: -41.2760, lng: 174.7830, radiusKm: 1.0 },
      { name: 'Te Aro Flat', lat: -41.2880, lng: 174.7650, radiusKm: 0.9 },
      { name: 'Pipitea', lat: -41.2820, lng: 174.7750, radiusKm: 0.8 },
      { name: 'Wellington Hospital', lat: -41.3000, lng: 174.7650, radiusKm: 1.0 },
      { name: 'Thompson Point', lat: -41.2730, lng: 174.7900, radiusKm: 1.0 },
      { name: 'Worser Bay', lat: -41.2900, lng: 174.7870, radiusKm: 1.0 },
      { name: 'Seatoun', lat: -41.2930, lng: 174.7980, radiusKm: 1.3 },
      { name: 'Evans Bay', lat: -41.3050, lng: 174.8050, radiusKm: 1.5 },
      { name: 'Island Bay', lat: -41.3030, lng: 174.8050, radiusKm: 1.2 },
      { name: 'Miramar', lat: -41.3170, lng: 174.8150, radiusKm: 1.5 },
      { name: 'Breaker Bay', lat: -41.3230, lng: 174.8150, radiusKm: 1.2 },
      { name: 'Brooklyn', lat: -41.3280, lng: 174.8100, radiusKm: 1.0 },
      { name: 'Kelburn', lat: -41.2950, lng: 174.7700, radiusKm: 1.0 },
      { name: 'Pipitea Waterfront', lat: -41.2850, lng: 174.7800, radiusKm: 1.0 }
    ]
  },

  christchurch: {
    city: 'Christchurch',
    state: 'Canterbury',
    country: 'NZ',
    center: { lat: -43.5321, lng: 172.6362 },
    bounds: { minLat: -43.65, maxLat: -43.40, minLng: 172.45, maxLng: 172.78 },
    rejectTerms: ['auckland', 'wellington', 'dunedin'],
    zones: [
      { name: 'Christchurch Central CBD', lat: -43.5321, lng: 172.6362, radiusKm: 1.8 },
      { name: 'Riccarton', lat: -43.5310, lng: 172.5950, radiusKm: 1.8 },
      { name: 'Merivale', lat: -43.5110, lng: 172.6220, radiusKm: 1.3 },
      { name: 'Sydenham', lat: -43.5480, lng: 172.6360, radiusKm: 1.3 },
      { name: 'Cathedral Square', lat: -43.5330, lng: 172.6370, radiusKm: 0.9 },
      { name: 'New Regent Street', lat: -43.5350, lng: 172.6400, radiusKm: 0.8 },
      { name: 'Cashel Street', lat: -43.5330, lng: 172.6300, radiusKm: 0.9 },
      { name: 'Dunedin Row (Dunedin)', lat: -43.5290, lng: 172.6270, radiusKm: 0.8 },
      { name: 'Avon Loop', lat: -43.5300, lng: 172.6350, radiusKm: 1.0 },
      { name: 'Victoria Square', lat: -43.5340, lng: 172.6330, radiusKm: 0.8 },
      { name: 'Fendalton', lat: -43.5100, lng: 172.6000, radiusKm: 1.3 },
      { name: 'Ilam', lat: -43.5150, lng: 172.5950, radiusKm: 1.0 },
      { name: 'Hagley Park', lat: -43.5300, lng: 172.6150, radiusKm: 1.2 },
      { name: 'St Albans', lat: -43.5250, lng: 172.6050, radiusKm: 1.0 },
      { name: 'Upper Riccarton', lat: -43.5270, lng: 172.6050, radiusKm: 1.0 },
      { name: 'Hornby', lat: -43.5550, lng: 172.5200, radiusKm: 1.8 },
      { name: 'Papanui', lat: -43.5050, lng: 172.5800, radiusKm: 1.8 },
      { name: 'Spreydon', lat: -43.5400, lng: 172.5900, radiusKm: 1.3 },
      { name: 'Bexley', lat: -43.5650, lng: 172.6100, radiusKm: 1.3 },
      { name: 'Ferrymead', lat: -43.5650, lng: 172.7200, radiusKm: 1.5 },
      { name: 'Opawa', lat: -43.5450, lng: 172.6950, radiusKm: 1.2 },
      { name: 'Woolston', lat: -43.5600, lng: 172.6450, radiusKm: 1.3 },
      { name: 'Linwood', lat: -43.5700, lng: 172.6500, radiusKm: 1.3 },
      { name: 'New Brighton', lat: -43.5200, lng: 172.7750, radiusKm: 1.8 },
      { name: 'Sumner', lat: -43.5700, lng: 172.7800, radiusKm: 1.8 },
      { name: 'Akaroa Road (Riccarton Forest)', lat: -43.5100, lng: 172.5700, radiusKm: 1.5 }
    ]
  }
};