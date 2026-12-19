'use strict';

/**
 * taxonomy/international/ca.js
 * Sovereign business taxonomy for Canada (CA).
 */

const eduSubs = require('../educationSubcategories');

module.exports = {
  name: 'Canada',
  code: 'CA',
  sectors: {
    'Education & Schools': {
      educational_institutions: eduSubs.EDU_INSTITUTIONS_SUBS_BY_COUNTRY.CA,
      schools: [
        'Public Elementary & Secondary Schools',
        'Catholic District High Schools',
        'Private & French Immersion Schools'
      ],
      preschools: [
        'Montessori & Early Learning Daycares'
      ],
      colleges: [
        'CEGEP (Quebec) & Pre-University Colleges',
        'Community Colleges, Polytechs & Trade Institutes',
        'Canadian Universities & Research Institutes'
      ]
    },
    'Healthcare & Dental': {
      dental: [
        'Dental Clinics & Orthodontists',
        'Family Dentistry & Implant Centers',
        'Emergency Dental Walk-in Clinics'
      ],
      doctors: [
        'Family Medicine Walk-in Clinics',
        'Medical Diagnostic & Imaging Centers',
        'Physiotherapy & Sports Rehab Clinics'
      ]
    },
    'Trades & Construction': {
      hvac: [
        'Licensed HVAC & Heating Contractors',
        'Furnace Repair & Air Conditioning'
      ],
      plumbing: [
        'Licensed Plumbers & Drain Cleaning',
        'Emergency Residential Plumbing'
      ],
      roofing: [
        'Roofing Contractors & Snow Removal',
        'Commercial Flat Roof Waterproofing'
      ],
      electricians: [
        'Certified Master Electricians',
        'Residential & Commercial Wiring'
      ]
    },
    'Professional & Financial': {
      lawyers: [
        'Barristers & Solicitors',
        'Immigration & Real Estate Law Firms',
        'Personal Injury & Family Law Counsel'
      ],
      accountants: [
        'Chartered Professional Accountants (CPA)',
        'CRA Tax Prep & Corporate Auditing'
      ],
      realtor: [
        'Licensed Real Estate Brokerages',
        'Commercial Property Agents'
      ]
    }
  }
};
