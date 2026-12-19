'use strict';

/**
 * taxonomy/international/nz.js
 * Sovereign business taxonomy for New Zealand (NZ).
 */

const eduSubs = require('../educationSubcategories');

module.exports = {
  name: 'New Zealand',
  code: 'NZ',
  sectors: {
    'Education & Schools': {
      educational_institutions: eduSubs.EDU_INSTITUTIONS_SUBS_BY_COUNTRY.NZ,
      schools: [
        'State High Schools & Secondary Colleges',
        'Integrated & Private Secondary Schools',
        'Primary & Intermediate Schools'
      ],
      preschools: [
        'Early Childhood Education (ECE) & Kohanga Reo'
      ],
      colleges: [
        'Te Pūkenga Polytechnics & Institutes',
        'New Zealand Universities & Wananga'
      ]
    },
    'Healthcare & Dental': {
      dental: [
        'Dental Practices & Oral Health Surgeries',
        'Orthodontists & Cosmetic Dental Studios'
      ],
      doctors: [
        'General Practice (GP) Medical Centres',
        'Physiotherapy & Allied Health Clinics'
      ]
    },
    'Tradies & Construction': {
      plumbers: [
        'Certifying Plumbers, Drainlayers & Gasfitters',
        'Emergency Plumbing Services'
      ],
      electricians: [
        'Registered Master Electricians',
        'Heat Pump & Solar Installers'
      ],
      builders: [
        'Registered Master Builders',
        'Roofing & Renovation Specialists'
      ]
    },
    'Professional & Legal': {
      lawyers: [
        'Barristers & Solicitors Law Firms',
        'Property & Conveyancing Solicitors'
      ],
      accountants: [
        'Chartered Accountants (CA ANZ)',
        'Small Business Tax & Bookkeeping'
      ],
      realtor: [
        'Licensed Real Estate Agencies (REA)',
        'Residential & Commercial Property Agents'
      ]
    }
  }
};
