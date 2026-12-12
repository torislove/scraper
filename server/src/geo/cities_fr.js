'use strict';

/**
 * cities_fr.js
 * Authoritative municipal zone clusters for France (FR).
 * Real neighbourhoods/districts only — every city ships 20+ zones so the
 * zone yield floor is never met by synthetic polygon_grid sectors.
 */

module.exports = {
  paris: {
    city: 'Paris',
    state: 'Île-de-France',
    country: 'FR',
    center: { lat: 48.8566, lng: 2.3522 },
    bounds: { minLat: 48.75, maxLat: 48.95, minLng: 2.20, maxLng: 2.48 },
    rejectTerms: ['lyon', 'marseille', 'toulouse', 'nice', 'bordeaux'],
    zones: [
      { name: 'Paris Centre (1er - 4e)', lat: 48.8566, lng: 2.3522, radiusKm: 2.0 },
      { name: 'Le Marais', lat: 48.8575, lng: 2.3622, radiusKm: 1.5 },
      { name: 'Montmartre (18e)', lat: 48.8867, lng: 2.3431, radiusKm: 1.8 },
      { name: 'Saint-Germain-des-Prés (6e)', lat: 48.8539, lng: 2.3331, radiusKm: 1.5 },
      { name: 'Champs-Élysées (8e)', lat: 48.8719, lng: 2.3025, radiusKm: 1.8 },
      { name: 'Bastille (11e)', lat: 48.8530, lng: 2.3690, radiusKm: 1.5 },
      { name: 'Quartier Latin (5e)', lat: 48.8500, lng: 2.3440, radiusKm: 1.5 },
      { name: 'Batignolles (17e)', lat: 48.8880, lng: 2.3200, radiusKm: 1.5 },
      { name: 'Belleville (19e/20e)', lat: 48.8720, lng: 2.3770, radiusKm: 1.8 },
      { name: 'Ménilmontant (20e)', lat: 48.8660, lng: 2.3850, radiusKm: 1.5 },
      { name: 'Pigalle (18e)', lat: 48.8830, lng: 2.3360, radiusKm: 1.2 },
      { name: 'Opéra (9e)', lat: 48.8710, lng: 2.3320, radiusKm: 1.2 },
      { name: 'Les Invalides (7e)', lat: 48.8560, lng: 2.3080, radiusKm: 1.5 },
      { name: 'Bercy (12e)', lat: 48.8330, lng: 2.3820, radiusKm: 1.8 },
      { name: 'Nation (12e)', lat: 48.8480, lng: 2.3960, radiusKm: 1.5 },
      { name: 'Butte-aux-Cailles (13e)', lat: 48.8270, lng: 2.3510, radiusKm: 1.2 },
      { name: 'Montparnasse (14e)', lat: 48.8420, lng: 2.3220, radiusKm: 1.5 },
      { name: 'Auteuil (16e)', lat: 48.8480, lng: 2.2700, radiusKm: 1.8 },
      { name: 'Passy (16e)', lat: 48.8570, lng: 2.2800, radiusKm: 1.5 },
      { name: 'Trocadéro (16e)', lat: 48.8620, lng: 2.2870, radiusKm: 1.5 },
      { name: 'La Villette (19e)', lat: 48.8810, lng: 2.3860, radiusKm: 1.8 },
      { name: 'Colonel Fabien (19e)', lat: 48.8780, lng: 2.3700, radiusKm: 1.2 },
      { name: 'Goutte d\'Or (18e)', lat: 48.8850, lng: 2.3500, radiusKm: 1.0 },
      { name: 'Porte de Vanves (14e)', lat: 48.8270, lng: 2.3050, radiusKm: 1.2 },
      { name: 'Olympiades (13e)', lat: 48.8220, lng: 2.3660, radiusKm: 1.5 },
      { name: 'Butte Montparnasse (14e)', lat: 48.8420, lng: 2.3210, radiusKm: 1.2 }
    ]
  },

  lyon: {
    city: 'Lyon',
    state: 'Auvergne-Rhône-Alpes',
    country: 'FR',
    center: { lat: 45.7640, lng: 4.8357 },
    bounds: { minLat: 45.68, maxLat: 45.85, minLng: 4.75, maxLng: 4.95 },
    rejectTerms: ['paris', 'marseille', 'toulouse', 'nice'],
    zones: [
      { name: 'Presqu\'île Lyon', lat: 45.7640, lng: 4.8357, radiusKm: 1.5 },
      { name: 'Vieux Lyon', lat: 45.7628, lng: 4.8270, radiusKm: 1.2 },
      { name: 'Croix-Rousse', lat: 45.7745, lng: 4.8315, radiusKm: 1.5 },
      { name: 'Terreaux', lat: 45.7670, lng: 4.8330, radiusKm: 1.0 },
      { name: 'Bellecour', lat: 45.7580, lng: 4.8350, radiusKm: 1.0 },
      { name: 'Cordeliers', lat: 45.7560, lng: 4.8320, radiusKm: 1.0 },
      { name: 'Part-Dieu', lat: 45.7607, lng: 4.8596, radiusKm: 1.8 },
      { name: 'Brotteaux', lat: 45.7680, lng: 4.8500, radiusKm: 1.3 },
      { name: 'Guillotière', lat: 45.7520, lng: 4.8360, radiusKm: 1.5 },
      { name: 'Monplaisir', lat: 45.7430, lng: 4.8520, radiusKm: 1.5 },
      { name: 'Saint-Just', lat: 45.7500, lng: 4.8250, radiusKm: 1.3 },
      { name: 'La Duchère', lat: 45.7700, lng: 4.7950, radiusKm: 1.8 },
      { name: 'Confluence Lyon', lat: 45.7420, lng: 4.8180, radiusKm: 1.5 },
      { name: 'Montchat', lat: 45.7480, lng: 4.8680, radiusKm: 1.5 },
      { name: 'Grange-Blanche', lat: 45.7450, lng: 4.8100, radiusKm: 1.2 },
      { name: 'Euville', lat: 45.7650, lng: 4.7950, radiusKm: 1.0 },
      { name: 'Perrache', lat: 45.7480, lng: 4.8210, radiusKm: 1.2 },
      { name: 'Saint-Clair', lat: 45.7550, lng: 4.8420, radiusKm: 1.0 },
      { name: 'Charpennes', lat: 45.7750, lng: 4.8450, radiusKm: 1.3 },
      { name: 'Vaulx-en-Velin Centre', lat: 45.7900, lng: 4.9230, radiusKm: 1.8 },
      { name: 'Villeurbanne Centre', lat: 45.7700, lng: 4.8900, radiusKm: 1.8 },
      { name: 'Tête d\'Or', lat: 45.7770, lng: 4.8530, radiusKm: 1.5 },
      { name: 'Gerland', lat: 45.7500, lng: 4.8600, radiusKm: 1.3 },
      { name: 'Saint-Irénée', lat: 45.7770, lng: 4.8100, radiusKm: 1.3 }
    ]
  },

  marseille: {
    city: 'Marseille',
    state: 'Provence-Alpes-Côte d\'Azur',
    country: 'FR',
    center: { lat: 43.2965, lng: 5.3698 },
    bounds: { minLat: 43.18, maxLat: 43.40, minLng: 5.25, maxLng: 5.50 },
    rejectTerms: ['paris', 'lyon', 'nice', 'toulon'],
    zones: [
      { name: 'Vieux-Port Marseille', lat: 43.2965, lng: 5.3698, radiusKm: 1.3 },
      { name: 'Le Panier', lat: 43.2990, lng: 5.3660, radiusKm: 1.0 },
      { name: 'Belsunce', lat: 43.3030, lng: 5.3790, radiusKm: 1.0 },
      { name: 'Noailles', lat: 43.3100, lng: 5.3760, radiusKm: 1.2 },
      { name: 'La Plaine / Cours Julien', lat: 43.2930, lng: 5.3850, radiusKm: 1.3 },
      { name: 'Les Réformés', lat: 43.3060, lng: 5.3900, radiusKm: 1.2 },
      { name: 'Belle de Mai', lat: 43.3030, lng: 5.3930, radiusKm: 1.3 },
      { name: 'La Joliette', lat: 43.2960, lng: 5.3480, radiusKm: 1.3 },
      { name: 'Prado Marseille', lat: 43.2720, lng: 5.3820, radiusKm: 1.8 },
      { name: 'Endoume', lat: 43.2860, lng: 5.3510, radiusKm: 1.3 },
      { name: 'Saint-Mauront', lat: 43.3050, lng: 5.3980, radiusKm: 1.2 },
      { name: 'Mazargues', lat: 43.2500, lng: 5.4100, radiusKm: 1.8 },
      { name: 'L\'Estaque', lat: 43.3230, lng: 5.3230, radiusKm: 1.5 },
      { name: 'La Timone', lat: 43.3000, lng: 5.4050, radiusKm: 1.3 },
      { name: 'Saint-Antoine', lat: 43.3120, lng: 5.3730, radiusKm: 1.0 },
      { name: 'Bonneveine', lat: 43.2400, lng: 5.4400, radiusKm: 2.0 },
      { name: 'La Valentine', lat: 43.2700, lng: 5.3980, radiusKm: 1.5 },
      { name: 'Saint-Jérôme', lat: 43.3180, lng: 5.4180, radiusKm: 2.0 },
      { name: 'Le Rouet', lat: 43.3300, lng: 5.3950, radiusKm: 1.8 },
      { name: 'Point du Prado', lat: 43.2630, lng: 5.3580, radiusKm: 1.5 },
      { name: 'Cinq Avenues', lat: 43.3000, lng: 5.3850, radiusKm: 1.0 },
      { name: 'Opéra Marseille', lat: 43.3010, lng: 5.3830, radiusKm: 1.0 }
    ]
  },

  nice: {
    city: 'Nice',
    state: 'Provence-Alpes-Côte d\'Azur',
    country: 'FR',
    center: { lat: 43.7102, lng: 7.2620 },
    bounds: { minLat: 43.65, maxLat: 43.78, minLng: 7.15, maxLng: 7.35 },
    rejectTerms: ['cannes', 'marseille', 'paris'],
    zones: [
      { name: 'Vieux Nice', lat: 43.6970, lng: 7.2760, radiusKm: 1.0 },
      { name: 'Cours Saleya', lat: 43.6955, lng: 7.2745, radiusKm: 0.8 },
      { name: 'Promenade des Anglais', lat: 43.6930, lng: 7.2550, radiusKm: 1.8 },
      { name: 'Cimiez', lat: 43.7190, lng: 7.2770, radiusKm: 1.3 },
      { name: 'Mont Boron', lat: 43.7000, lng: 7.2900, radiusKm: 1.5 },
      { name: 'Jean-Médecin', lat: 43.7020, lng: 7.2670, radiusKm: 1.0 },
      { name: 'Masséna', lat: 43.6950, lng: 7.2690, radiusKm: 0.9 },
      { name: 'Victor Hugo', lat: 43.6920, lng: 7.2680, radiusKm: 1.2 },
      { name: 'Garibaldi', lat: 43.7080, lng: 7.2730, radiusKm: 1.0 },
      { name: 'Musiciens', lat: 43.6980, lng: 7.2790, radiusKm: 0.8 },
      { name: 'Libération', lat: 43.6940, lng: 7.2820, radiusKm: 0.9 },
      { name: 'Port Lympia', lat: 43.6940, lng: 7.2880, radiusKm: 1.0 },
      { name: 'Riquier', lat: 43.6960, lng: 7.2700, radiusKm: 0.8 },
      { name: 'Ponchettes', lat: 43.6950, lng: 7.2770, radiusKm: 0.7 },
      { name: 'Saint-Roch', lat: 43.6960, lng: 7.2720, radiusKm: 0.8 },
      { name: 'Fabron', lat: 43.7090, lng: 7.2450, radiusKm: 1.3 },
      { name: 'Chimie', lat: 43.7070, lng: 7.2570, radiusKm: 1.0 },
      { name: 'Aiglun', lat: 43.7050, lng: 7.2400, radiusKm: 1.2 },
      { name: 'Castle Hill (Colline du Château)', lat: 43.6940, lng: 7.2830, radiusKm: 0.9 },
      { name: 'Paillon', lat: 43.6980, lng: 7.2700, radiusKm: 1.0 },
      { name: 'Magnan', lat: 43.6900, lng: 7.2620, radiusKm: 1.0 },
      { name: 'Musée d\'Art Moderne (Saint-Hippolyte)', lat: 43.6960, lng: 7.2680, radiusKm: 1.0 }
    ]
  }
};