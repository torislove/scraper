'use strict';

/**
 * taxonomy/international/us.js
 * Deep localized trade, healthcare, legal, and home vectors for the United States.
 */

const eduSubs = require('../educationSubcategories');

module.exports = {
  name: 'United States',
  code: 'US',
  sectors: {
    'Education & Schools': {
      educational_institutions: eduSubs.EDU_INSTITUTIONS_SUBS_BY_COUNTRY.US,
      schools: eduSubs.SCHOOLS_SUBS_BY_COUNTRY.US,
      preschools: eduSubs.PRESCHOOLS_SUBS_BY_COUNTRY.US,
      colleges: eduSubs.COLLEGES_SUBS_BY_COUNTRY.US,
      iti_vocational: eduSubs.ITI_VOCATIONAL_SUBS_BY_COUNTRY.US,
      coaching: eduSubs.COACHING_SUBS_BY_COUNTRY.US
    },
    'Healthcare & Dental': {
      hospitals: [
        'Regional Medical Centers',
        'General Hospitals & Health Systems',
        'Emergency & Urgent Care Hospitals',
        'Children\'s Hospitals & Pediatric Care'
      ],
      dental: [
        'Family & Cosmetic Dentistry Practices',
        'Orthodontists & Clear Aligner Specialists',
        'Dental Implant & Oral Surgery Centers',
        'Pediatric & Family Dental Clinics',
        'Emergency Dental Care Clinics'
      ],
      doctors: [
        'Primary Care & Family Medicine Physicians',
        'Cardiologists & Heart Doctors',
        'Orthopedic Surgeons & Sports Medicine',
        'OB-GYN & Women\'s Health Doctors',
        'Pediatricians & Child Specialists',
        'Dermatologists & Skin Care Specialists',
        'Neurologists & Neurosurgeons',
        'Gastroenterologists & Urologists',
        'Endocrinologists & Diabetes Doctors',
        'Psychiatrists & Behavioral Therapists'
      ]
    },
    'Trade & Home Improvement': {
      roofing: [
        'Residential Roofing Contractors',
        'Commercial Flat Roof Repair Specialists',
        'Storm Damage & Roof Replacement'
      ],
      hvac: [
        'HVAC Installation & Heating Contractors',
        'Air Conditioning Repair & Maintenance',
        'Duct Cleaning & Indoor Air Quality'
      ],
      plumbing: [
        'Residential Emergency Plumbing Services',
        'Commercial Plumbing & Pipe Fitting',
        'Drain Cleaning & Water Heater Repair'
      ],
      solar: [
        'Residential Rooftop Solar Contractors',
        'Commercial Solar Energy Systems',
        'Battery Storage & Solar Installers'
      ],
      electricians: [
        'Licensed Residential Electricians',
        'Commercial Electrical Contractors',
        'EV Charger & Panel Upgrade Electricians'
      ]
    },
    'Legal & Financial': {
      lawyers: [
        'Personal Injury & Accident Law Firms',
        'Criminal Defense & DUI Attorneys',
        'Estate Planning & Probate Lawyers',
        'Family Law & Divorce Attorneys',
        'Corporate & Business Formation Lawyers'
      ],
      accountants: [
        'Certified Public Accountants (CPA)',
        'Small Business Tax & Bookkeeping Services',
        'IRS Tax Resolution & Audit Defense'
      ]
    },
    'Real Estate': {
      realtor: [
        'Residential Real Estate Brokerages',
        'Commercial Real Estate Agents & Brokers',
        'Property Management & Leasing Companies',
        'Multi-Family & Rental Real Estate'
      ]
    },
    'Food & Hospitality': {
      restaurants: [
        'Steakhouses & Fine Dining Grills',
        'Italian Trattorias & Pizzerias',
        'Mexican & Tex-Mex Restaurants',
        'Craft Breweries & Gastropubs',
        'Cafes & Breakfast Diners'
      ]
    }
  },
  colloquials: {
    pharmacy: ['Drugstore', 'Pharmacy'],
    grocery: ['Supermarket', 'Grocery Store'],
    gas_station: ['Gas Station', 'Service Station'],
    attorney: ['Lawyer', 'Law Firm', 'Counsel']
  }
};
