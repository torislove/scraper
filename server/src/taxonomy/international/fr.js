'use strict';

/**
 * taxonomy/international/fr.js
 * Sovereign business taxonomy for France (FR).
 */

const eduSubs = require('../educationSubcategories');

module.exports = {
  name: 'France',
  code: 'FR',
  sectors: {
    'Éducation & Écoles': {
      educational_institutions: eduSubs.EDU_INSTITUTIONS_SUBS_BY_COUNTRY.FR,
      schools: [
        'Lycées Généraux, Technologiques & Collèges',
        'Écoles Primaires & Écoles Maternelles',
        'Écoles Privées Sous Contrat'
      ],
      preschools: [
        'Crèches & Halte-Garderies'
      ],
      colleges: [
        'Grandes Écoles & Universités',
        'IUT, BTS, CPGE & Écoles d\'Ingénieurs'
      ]
    },
    'Santé & Médical': {
      dental: [
        'Chirurgiens Dentistes & Soins Dentaires',
        'Orthodontistes & Implantologie',
        'Centres Dentaires Mutualistes'
      ],
      doctors: [
        'Médecins Généralistes & Cabinets Médicaux',
        'Cabinets de Kinésithérapie & Ostéopathie',
        'Pharmacies d\'Officine & de Garde'
      ]
    },
    'Bâtiment & Artisans': {
      plumbing: [
        'Plombiers Chauffagistes Qualifiés',
        'Dépannage Plomberie Urgence'
      ],
      electricians: [
        'Électriciens Qualifiés RGE',
        'Rénovation Électrique & Domotique'
      ],
      roofing: [
        'Artisans Couvreurs Zingueurs',
        'Étanchéité Toiture & Rénovation'
      ],
      contractors: [
        'Entreprises Générales de Bâtiment',
        'Maçons & Rénovation Intérieure'
      ]
    },
    'Juridique & Conseil': {
      lawyers: [
        'Avocats au Barreau & Cabinets d\'Avocats',
        'Notaires & Conseils Juridiques'
      ],
      accountants: [
        'Experts-Comptables & Commissaires aux Comptes',
        'Gestion Comptable & Fiscale'
      ],
      realtor: [
        'Agences Immobilières & Gestion Locative',
        'Chasseurs Immobiliers'
      ]
    }
  }
};
