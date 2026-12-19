'use strict';

/**
 * taxonomy/international/de.js
 * Sovereign business taxonomy for Germany (DE).
 */

const eduSubs = require('../educationSubcategories');

module.exports = {
  name: 'Germany',
  code: 'DE',
  sectors: {
    'Bildung & Schulen': {
      educational_institutions: eduSubs.EDU_INSTITUTIONS_SUBS_BY_COUNTRY.DE,
      schools: [
        'Gymnasien, Realschulen & Gesamtschulen',
        'Grundschulen & Ganztagsschulen',
        'Internationale Schulen & Privatschulen'
      ],
      preschools: [
        'Kindertagesstätten (Kitas) & Krippen'
      ],
      colleges: [
        'Universitäten & Technische Hochschulen',
        'Fachhochschulen, Berufsschulen & Berufskollegs'
      ]
    },
    'Gesundheit & Zahnmedizin': {
      dental: [
        'Zahnärzte & Kieferorthopäden',
        'Zahnarztpraxen & Implantologie',
        'Kinderzahnheilkunde Zentren'
      ],
      doctors: [
        'Hausärzte & Allgemeinmediziner',
        'Fachärzte & Medizinische Versorgungszentren (MVZ)',
        'Physiotherapie & Krankengymnastik Praxen'
      ]
    },
    'Handwerk & Bau': {
      plumbing: [
        'Sanitär & Heizungsbau Meisterbetriebe',
        'Rohrreinigung & Notdienst Sanitär'
      ],
      electricians: [
        'Elektroinstallation Meisterbetriebe',
        'Photovoltaik & Gebäudetechnik'
      ],
      roofing: [
        'Dachdecker Meisterbetriebe',
        'Bauklempnerei & Flachdachabdichtung'
      ],
      contractors: [
        'Bauunternehmen & Renovierung',
        'Maler & Innenausbau Betriebe'
      ]
    },
    'Recht & Finanzen': {
      lawyers: [
        'Rechtsanwälte & Fachanwälte',
        'Kanzleien für Arbeitsrecht & Verkehrsrecht',
        'Notare & Wirtschaftskanzleien'
      ],
      accountants: [
        'Steuerberater & Wirtschaftsprüfer',
        'Lohnbuchhaltung & Finanzberatung'
      ],
      realtor: [
        'Immobilienmakler & Hausverwaltungen',
        'Gewerbeimmobilien Makler'
      ]
    }
  }
};
