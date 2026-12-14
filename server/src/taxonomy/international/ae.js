'use strict';

/**
 * taxonomy/international/ae.js
 * Sovereign business taxonomy for United Arab Emirates (AE).
 */

const eduSubs = require('../educationSubcategories');

module.exports = {
  name: 'United Arab Emirates',
  code: 'AE',
  sectors: {
    'Education & Schools': {
      educational_institutions: eduSubs.EDU_INSTITUTIONS_SUBS_BY_COUNTRY.AE,
      schools: eduSubs.SCHOOLS_SUBS_BY_COUNTRY.AE,
      preschools: eduSubs.PRESCHOOLS_SUBS_BY_COUNTRY.AE,
      colleges: eduSubs.COLLEGES_SUBS_BY_COUNTRY.AE,
      iti_vocational: eduSubs.ITI_VOCATIONAL_SUBS_BY_COUNTRY.AE,
      coaching: eduSubs.COACHING_SUBS_BY_COUNTRY.AE
    },
    'Healthcare & Dental': {
      hospitals: [
        'Multi-Specialty Hospitals',
        'JCI Accredited Medical Centers',
        'Private & Government Hospitals',
        'Maternity, Gynecology & IVF Hospitals',
        '24/7 Emergency & Trauma Hospitals'
      ],
      dental: [
        'Dental Clinics & Orthodontic Centers',
        'Cosmetic Dentistry & Implant Studios',
        'Pediatric Dental Specialists'
      ],
      doctors: [
        'General Practitioners & Family Medicine Doctors',
        'Cardiologists & Interventional Heart Doctors',
        'Orthopedic Specialists & Surgeons',
        'Dermatologists & Aesthetic Doctors',
        'Obstetrics & Gynecology Specialists',
        'Pediatricians & Neonatology Doctors',
        'Neurologists & Ophthalmologists',
        'ENT & Gastroenterology Specialists',
        'Physiotherapists & Wellness Specialists'
      ]
    },
    'Trade & Contracting': {
      plumbers: [
        'MEP Plumbing Contractors & Maintenance',
        'Emergency Plumbing & Leak Repair',
        'Drainage & Pipe Maintenance'
      ],
      hvac: [
        'AC Maintenance & Duct Cleaning Services',
        'HVAC Chillers & Cooling Contractors',
        'District Cooling & VRF Contractors'
      ],
      fitout: [
        'Interior Design & Fit-out Contractors',
        'Villa Renovation & Maintenance'
      ],
      electricians: [
        'Electrical Maintenance Contractors',
        'DEWA Approved Electrical Installers'
      ],
      cleaning: [
        'Deep Villa & Apartment Cleaning Services',
        'Water Tank Cleaning & Disinfection'
      ]
    },
    'Retail & Product Showrooms': {
      sanitaryware: [
        'Sanitaryware & Bath Showrooms',
        'Building Pipe & Valve Suppliers'
      ],
      hardware: [
        'Building Materials & Hardware Trading',
        'Marble, Granite & Tile Showrooms'
      ],
      pharmacies: [
        '24/7 Licensed Pharmacies',
        'Surgical & Clinic Supply Dealers'
      ]
    },
    'Corporate & Legal': {
      lawyers: [
        'Advocates & Legal Consultants',
        'Corporate Law & DIFC/ADGM Practices'
      ],
      formation: [
        'Company Formation & PRO Services',
        'Freezone Business Setup Consultants'
      ],
      realtor: [
        'Luxury Real Estate Brokerages',
        'Commercial Property Agencies & Leasing'
      ]
    }
  }
};
