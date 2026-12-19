'use strict';

/**
 * taxonomy/international/sg.js
 * Sovereign business taxonomy for Singapore (SG).
 */

const eduSubs = require('../educationSubcategories');

module.exports = {
  name: 'Singapore',
  code: 'SG',
  sectors: {
    'Education & Schools': {
      educational_institutions: eduSubs.EDU_INSTITUTIONS_SUBS_BY_COUNTRY.SG,
      schools: [
        'MOE Secondary & Primary Schools',
        'International & IB World Schools'
      ],
      preschools: [
        'Pre-Schools & Childcare Centres'
      ],
      coaching: [
        'Tuition & Enrichment Centres'
      ],
      colleges: [
        'Junior Colleges (JC) & Millennia Institute',
        'Autonomous Universities, Polytechnics & ITE',
        'Private Education Institutes (PEI)'
      ]
    },
    'Healthcare & Dental': {
      dental: [
        'Dental Surgeries & Orthodontic Clinics',
        'Specialist Dental Implant Centres'
      ],
      doctors: [
        'GP Clinics & Family Medicine',
        'Aesthetics & Medical Specialist Centres'
      ]
    },
    'Trade & Services': {
      aircon: [
        'Aircon Servicing & Chemical Overhaul',
        'Commercial Aircon Maintenance'
      ],
      renovation: [
        'HDB & Condo Renovation Contractors',
        'Commercial Interior Designers'
      ],
      plumbing: [
        'PUB Licensed Plumbers',
        'Emergency 24/7 Sanitary Plumbers'
      ]
    },
    'Corporate & Finance': {
      corporate: [
        'Corporate Secretarial & Incorporation Services',
        'ACRA Registered Filing Agents'
      ],
      lawyers: [
        'Advocates & Solicitors Law Corporations',
        'Commercial & Conveyancing Law Practices'
      ],
      accountants: [
        'Chartered Accountants of Singapore (ISCA)',
        'Audit & Corporate Tax Advisors'
      ]
    }
  }
};
