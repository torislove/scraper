'use strict';

/**
 * taxonomy/international/ie.js
 * Sovereign business taxonomy for Ireland (IE).
 */

const eduSubs = require('../educationSubcategories');

module.exports = {
  name: 'Ireland',
  code: 'IE',
  sectors: {
    'Education & Schools': {
      educational_institutions: eduSubs.EDU_INSTITUTIONS_SUBS_BY_COUNTRY.IE,
      schools: [
        'Secondary, Community & Voluntary Schools',
        'Primary National Schools & Gaelscoileanna'
      ],
      preschools: [
        'Montessori Schools & Early Years Crèches'
      ],
      colleges: [
        'Technological Universities & FET Colleges',
        'National Universities of Ireland'
      ]
    },
    'Healthcare & Dental': {
      dental: [
        'Dental Surgeries & Orthodontic Clinics',
        'Family Dentistry & Cosmetic Care'
      ],
      doctors: [
        'GP Surgeries & Family Medical Practices',
        'Chartered Physiotherapy Clinics'
      ]
    },
    'Trades & Services': {
      plumbers: [
        'Registered Gas Installers (RGI) & Plumbers',
        'Emergency Boiler Repair & Heating Services'
      ],
      electricians: [
        'Safe Electric Registered Electrical Contractors',
        'EV Charger & Solar PV Installers'
      ],
      builders: [
        'CIRIB Registered Building Contractors',
        'Roofing & Home Insulation Specialists'
      ]
    },
    'Legal & Financial': {
      lawyers: [
        'Solicitors & Legal Practice Firms',
        'Conveyancing & Probate Solicitors'
      ],
      accountants: [
        'Chartered Accountants Ireland',
        'Revenue Tax Consultants & Bookkeepers'
      ],
      realtor: [
        'PSRA Licensed Auctioneers & Estate Agents',
        'Residential Letting Agencies'
      ]
    }
  }
};
