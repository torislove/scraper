'use strict';

/**
 * cities_de.js
 * Authoritative municipal zone clusters for Germany (DE).
 * Real neighbourhoods/districts only — every city ships 20+ zones so the
 * zone yield floor is never met by synthetic polygon_grid sectors.
 */

module.exports = {
  berlin: {
    city: 'Berlin',
    state: 'Berlin',
    country: 'DE',
    center: { lat: 52.5200, lng: 13.4050 },
    bounds: { minLat: 52.35, maxLat: 52.68, minLng: 13.10, maxLng: 13.75 },
    rejectTerms: ['munich', 'hamburg', 'frankfurt', 'koln'],
    zones: [
      { name: 'Mitte Berlin', lat: 52.5200, lng: 13.4050, radiusKm: 2.0 },
      { name: 'Kreuzberg', lat: 52.4986, lng: 13.4034, radiusKm: 1.8 },
      { name: 'Prenzlauer Berg', lat: 52.5400, lng: 13.4200, radiusKm: 1.8 },
      { name: 'Charlottenburg', lat: 52.5160, lng: 13.3050, radiusKm: 2.2 },
      { name: 'Friedrichshain', lat: 52.5130, lng: 13.4540, radiusKm: 1.8 },
      { name: 'Schöneberg', lat: 52.4830, lng: 13.3550, radiusKm: 1.8 },
      { name: 'Neukölln', lat: 52.4810, lng: 13.4350, radiusKm: 2.0 },
      { name: 'Wedding', lat: 52.5480, lng: 13.3550, radiusKm: 1.8 },
      { name: 'Moabit', lat: 52.5280, lng: 13.3400, radiusKm: 1.5 },
      { name: 'Tiergarten', lat: 52.5145, lng: 13.3500, radiusKm: 1.8 },
      { name: 'Lichtenberg', lat: 52.5150, lng: 13.4990, radiusKm: 2.5 },
      { name: 'Marzahn', lat: 52.5450, lng: 13.5620, radiusKm: 2.5 },
      { name: 'Hellersdorf', lat: 52.5350, lng: 13.6050, radiusKm: 2.5 },
      { name: 'Köpenick', lat: 52.4450, lng: 13.5750, radiusKm: 3.0 },
      { name: 'Treptow', lat: 52.4880, lng: 13.4980, radiusKm: 2.2 },
      { name: 'Adlershof', lat: 52.4330, lng: 13.5420, radiusKm: 2.0 },
      { name: 'Pankow', lat: 52.5670, lng: 13.4030, radiusKm: 2.5 },
      { name: 'Weißensee', lat: 52.5590, lng: 13.4620, radiusKm: 1.8 },
      { name: 'Hohenschönhausen', lat: 52.5350, lng: 13.4900, radiusKm: 2.2 },
      { name: 'Spandau', lat: 52.5350, lng: 13.2000, radiusKm: 2.8 },
      { name: 'Reinickendorf', lat: 52.5750, lng: 13.3400, radiusKm: 2.5 },
      { name: 'Tempelhof', lat: 52.4670, lng: 13.3850, radiusKm: 2.0 },
      { name: 'Steglitz', lat: 52.4560, lng: 13.3250, radiusKm: 2.0 },
      { name: 'Zehlendorf', lat: 52.4330, lng: 13.2570, radiusKm: 2.2 },
      { name: 'Wilmersdorf', lat: 52.4860, lng: 13.3180, radiusKm: 1.8 },
      { name: 'Friedrichshagen', lat: 52.4520, lng: 13.6220, radiusKm: 2.0 }
    ]
  },

  munich: {
    city: 'Munich',
    state: 'Bavaria',
    country: 'DE',
    center: { lat: 48.1351, lng: 11.5820 },
    bounds: { minLat: 48.05, maxLat: 48.25, minLng: 11.40, maxLng: 11.72 },
    rejectTerms: ['berlin', 'hamburg', 'frankfurt', 'stuttgart'],
    zones: [
      { name: 'Altstadt Munich', lat: 48.1375, lng: 11.5755, radiusKm: 1.5 },
      { name: 'Schwabing', lat: 48.1610, lng: 11.5865, radiusKm: 1.8 },
      { name: 'Maxvorstadt', lat: 48.1500, lng: 11.5690, radiusKm: 1.5 },
      { name: 'Haidhausen', lat: 48.1330, lng: 11.5990, radiusKm: 1.5 },
      { name: 'Bogenhausen', lat: 48.1480, lng: 11.6180, radiusKm: 1.8 },
      { name: 'Glockenbachviertel', lat: 48.1300, lng: 11.5720, radiusKm: 1.2 },
      { name: 'Lehel', lat: 48.1420, lng: 11.5820, radiusKm: 1.0 },
      { name: 'Isarvorstadt', lat: 48.1310, lng: 11.5650, radiusKm: 1.2 },
      { name: 'Ludwigsvorstadt', lat: 48.1360, lng: 11.5600, radiusKm: 1.2 },
      { name: 'Sendling', lat: 48.1250, lng: 11.5450, radiusKm: 1.5 },
      { name: 'Sendling-Westpark', lat: 48.1250, lng: 11.5300, radiusKm: 1.5 },
      { name: 'Thalkirchen', lat: 48.1050, lng: 11.5700, radiusKm: 2.0 },
      { name: 'Untergiesing', lat: 48.1220, lng: 11.5880, radiusKm: 1.5 },
      { name: 'Harlaching', lat: 48.1100, lng: 11.6030, radiusKm: 1.8 },
      { name: 'Au', lat: 48.1280, lng: 11.6200, radiusKm: 1.5 },
      { name: 'Obergiesing', lat: 48.1240, lng: 11.5980, radiusKm: 1.2 },
      { name: 'Schwabing-Freimann', lat: 48.1730, lng: 11.6000, radiusKm: 2.0 },
      { name: 'Milbertshofen', lat: 48.1700, lng: 11.5750, radiusKm: 2.0 },
      { name: 'Nymphenburg', lat: 48.1550, lng: 11.5050, radiusKm: 2.2 },
      { name: 'Pasing', lat: 48.1450, lng: 11.4680, radiusKm: 2.2 },
      { name: 'Riem', lat: 48.1300, lng: 11.6800, radiusKm: 2.5 },
      { name: 'Solln', lat: 48.0900, lng: 11.5600, radiusKm: 1.8 },
      { name: 'Freimann', lat: 48.1850, lng: 11.5650, radiusKm: 1.8 },
      { name: 'Hadern', lat: 48.1150, lng: 11.5550, radiusKm: 1.2 }
    ]
  },

  hamburg: {
    city: 'Hamburg',
    state: 'Hamburg',
    country: 'DE',
    center: { lat: 53.5511, lng: 9.9937 },
    bounds: { minLat: 53.40, maxLat: 53.70, minLng: 9.70, maxLng: 10.25 },
    rejectTerms: ['berlin', 'munich', 'bremen'],
    zones: [
      { name: 'Hamburg Altstadt', lat: 53.5500, lng: 10.0000, radiusKm: 1.5 },
      { name: 'St. Pauli', lat: 53.5550, lng: 9.9600, radiusKm: 1.3 },
      { name: 'Altona', lat: 53.5530, lng: 9.9350, radiusKm: 1.8 },
      { name: 'HafenCity', lat: 53.5410, lng: 10.0030, radiusKm: 1.3 },
      { name: 'Eppendorf', lat: 53.5930, lng: 9.9880, radiusKm: 1.5 },
      { name: 'St. Georg', lat: 53.5560, lng: 10.0170, radiusKm: 1.2 },
      { name: 'Neustadt', lat: 53.5500, lng: 9.9900, radiusKm: 1.2 },
      { name: 'Harvestehude', lat: 53.5700, lng: 9.9950, radiusKm: 1.2 },
      { name: 'Rotherbaum', lat: 53.5730, lng: 9.9830, radiusKm: 1.2 },
      { name: 'Eilbek', lat: 53.5850, lng: 9.9750, radiusKm: 1.3 },
      { name: 'Barmbek', lat: 53.5950, lng: 10.0200, radiusKm: 1.5 },
      { name: 'Hamm', lat: 53.5830, lng: 10.0150, radiusKm: 1.3 },
      { name: 'Horn', lat: 53.5950, lng: 10.0450, radiusKm: 1.5 },
      { name: 'Billstedt', lat: 53.5450, lng: 10.1200, radiusKm: 1.8 },
      { name: 'Lurup', lat: 53.5850, lng: 9.9050, radiusKm: 1.8 },
      { name: 'Osdorf', lat: 53.5700, lng: 9.8700, radiusKm: 1.8 },
      { name: 'Wandsbek', lat: 53.5750, lng: 10.0900, radiusKm: 2.2 },
      { name: 'Eimsbüttel', lat: 53.5800, lng: 9.9700, radiusKm: 1.5 },
      { name: 'Wilhelmsburg', lat: 53.4850, lng: 10.0400, radiusKm: 2.2 },
      { name: 'Bergedorf', lat: 53.4850, lng: 10.2300, radiusKm: 2.5 },
      { name: 'Harburg', lat: 53.4600, lng: 10.0000, radiusKm: 2.5 },
      { name: 'Othmarschen', lat: 53.5650, lng: 9.9250, radiusKm: 1.5 },
      { name: 'Lokstedt', lat: 53.6050, lng: 9.9750, radiusKm: 1.3 },
      { name: 'Jenfeld', lat: 53.5350, lng: 10.1500, radiusKm: 1.8 }
    ]
  },

  frankfurt: {
    city: 'Frankfurt',
    state: 'Hesse',
    country: 'DE',
    center: { lat: 50.1109, lng: 8.6821 },
    bounds: { minLat: 50.00, maxLat: 50.25, minLng: 8.50, maxLng: 8.85 },
    rejectTerms: ['berlin', 'munich', 'cologne'],
    zones: [
      { name: 'Frankfurt Innenstadt', lat: 50.1130, lng: 8.6810, radiusKm: 1.5 },
      { name: 'Sachsenhausen', lat: 50.1000, lng: 8.6850, radiusKm: 1.5 },
      { name: 'Westend Frankfurt', lat: 50.1220, lng: 8.6650, radiusKm: 1.5 },
      { name: 'Bornheim', lat: 50.1280, lng: 8.7090, radiusKm: 1.5 },
      { name: 'Nordend', lat: 50.1260, lng: 8.6910, radiusKm: 1.3 },
      { name: 'Ostend', lat: 50.1180, lng: 8.7180, radiusKm: 1.5 },
      { name: 'Bockenheim', lat: 50.1150, lng: 8.6600, radiusKm: 1.5 },
      { name: 'Gallus', lat: 50.1100, lng: 8.6450, radiusKm: 1.5 },
      { name: 'Sachsenhausen-Nord', lat: 50.1050, lng: 8.6900, radiusKm: 1.2 },
      { name: 'Gutleutviertel', lat: 50.1100, lng: 8.6600, radiusKm: 1.0 },
      { name: 'Bonames', lat: 50.1450, lng: 8.6200, radiusKm: 1.8 },
      { name: 'Nieder-Eschbach', lat: 50.1400, lng: 8.6450, radiusKm: 1.5 },
      { name: 'Praunheim', lat: 50.1350, lng: 8.5950, radiusKm: 1.8 },
      { name: 'Niederursel', lat: 50.1380, lng: 8.6150, radiusKm: 1.5 },
      { name: 'Riedberg', lat: 50.1500, lng: 8.6200, radiusKm: 1.5 },
      { name: 'Frankfurter Berg', lat: 50.1550, lng: 8.6550, radiusKm: 1.3 },
      { name: 'Hausen', lat: 50.1650, lng: 8.6450, radiusKm: 1.5 },
      { name: 'Kalbach', lat: 50.1450, lng: 8.6750, radiusKm: 1.5 },
      { name: 'Seckbach', lat: 50.1300, lng: 8.7300, radiusKm: 1.5 },
      { name: 'Bergen-Enkheim', lat: 50.1650, lng: 8.7200, radiusKm: 2.0 },
      { name: 'Harheim', lat: 50.1750, lng: 8.7350, radiusKm: 1.8 },
      { name: 'Nieder-Erlenbach', lat: 50.1850, lng: 8.7050, radiusKm: 1.8 },
      { name: 'Dornbusch', lat: 50.0950, lng: 8.6600, radiusKm: 1.3 },
      { name: 'Höchst', lat: 50.1000, lng: 8.5450, radiusKm: 2.0 },
      { name: 'Unterliederbach', lat: 50.0900, lng: 8.5000, radiusKm: 1.8 },
      { name: 'Sossenheim', lat: 50.0850, lng: 8.5250, radiusKm: 1.5 }
    ]
  }
};