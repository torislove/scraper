'use strict';

/**
 * server/scripts/tests/practo_json.test.js
 * Locks the zero-cost Practo contract:
 *   - listing JSON -> lead mapping (every field the UI needs)
 *   - SSR state -> establishment + nested doctor mapping (phone included)
 *   - "Contact Clinic" payload -> number + extension
 *   - city slug aliasing
 * If any of these shapes change upstream, this test fails before a sweep runs.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  parseDoctorSearchPayload,
  parseEstablishmentPage,
  extractReduxState
} = require('../../src/engines/registries/practoState');
const { parseVnPayload, citySlug } = require('../../src/engines/registries/practoJsonEngine');

const searchPayload = {
  listingType: 'doctors',
  listing_data: { doctors_found: 48, total_results: 48 },
  doctors: {
    items: [{ id: 6465 }, { id: 189415 }],
    entities: {
      6465: {
        id: 6465,
        doctor_id: 5818,
        practice_id: 649346,
        doctor_name: 'Dr. Jagdish Gupta',
        specialization: 'Dentist',
        clinic_name: 'Paramsukh Dental Centre',
        locality: 'Arjun Nagar',
        consultation_fees: 500,
        experience_years: 21,
        reviews_count: 312,
        rating: 4.6,
        latitude: 27.2,
        longitude: 78.0,
        profile_url: '/agra/doctor/dr-jagdish-gupta-dentist-1?foo=bar',
        practice: {
          name: 'Paramsukh Dental Centre',
          locality: 'Arjun Nagar',
          address_line1: 'Govind Kunj',
          zipcode: '282001',
          city: 'Agra',
          country: 'India'
        }
      },
      189415: {
        id: 189415,
        doctor_id: 289574,
        practice_id: 698329,
        doctor_name: 'Dr. Aseem Shiromany',
        specialization: 'Dentist',
        clinic_name: 'Shiromany Dental Care',
        locality: 'Civil Lines',
        profile_url: '/agra/doctor/dr-aseem-shiromany-dentist-2'
      }
    }
  }
};

test('listing JSON maps every doctor with contact-ready fields', () => {
  const { relations, total, rawCount } = parseDoctorSearchPayload(searchPayload, { city: 'Agra', category: 'doctors' });
  assert.equal(total, 48);
  assert.equal(rawCount, 2);
  assert.equal(relations.length, 2);

  const first = relations[0];
  assert.equal(first.name, 'Dr. Jagdish Gupta');
  assert.equal(first.relationId, '6465');
  assert.equal(first.practiceId, '649346');
  assert.equal(first.matchedSubcategory, 'Dentist');
  assert.match(first.category, /Dentist/);
  assert.equal(first.clinicAffiliation, 'Paramsukh Dental Centre');
  assert.equal(first.locality, 'Arjun Nagar');
  assert.equal(first.consultationFee, '₹500');
  assert.equal(first.experience, '21 years experience');
  assert.equal(first.reviewsCount, 312);
  assert.equal(first.rating, 4.6);
  assert.equal(first.practoUrl, 'https://www.practo.com/agra/doctor/dr-jagdish-gupta-dentist-1');
  assert.equal(first.entityType, 'individual');
  assert.match(first.address, /Govind Kunj/);
  assert.match(first.address, /Agra/);
});

const hospitalHtml = `<html><script>window.__REDUX_STATE__=${JSON.stringify({
  intl: { locale: 'en' },
  establishments: {
    hospitalListing: {
      hospitals: {
        entities: {
          660883: {
            id: '660883',
            name: 'CARE Hospitals Outpatient Centre, Banjara Hills',
            practice_type: 'Hospital',
            slug: 'care-hospital-banjara-hills-3',
            profile_url: '/hyderabad/hospital/care-hospital-banjara-hills-3',
            locality: 'Banjara Hills',
            address_line1: 'Road No 1',
            zipcode: '500034',
            latitude: 17.41251,
            longitude: 78.45038,
            min_price: 650,
            max_price: 1000,
            rating: 3.5,
            reviews_count: 422,
            year_established: 2009,
            speciality_text: '21 Specialities',
            doctors_count: 32,
            vn_phone_number: { number: '+918037323186', extension: '' },
            doctors: {
              entities: {
                b162: {
                  id: 'b162',
                  fabric_id: '205613',
                  doctor_name: 'Dr. Ratan Jha',
                  specialization: 'Nephrologist',
                  experience_years: 43,
                  practice_relation_id: '1946518'
                }
              }
            }
          }
        }
      }
    }
  }
})};</script><h1>1,588 Hospitals in Hyderabad</h1></html>`;

test('hospital SSR state yields establishment phone + nested doctors', () => {
  const state = extractReduxState(hospitalHtml);
  assert.ok(state, 'redux state should parse');

  const { establishments, doctors, total } = parseEstablishmentPage(hospitalHtml, { city: 'Hyderabad', category: 'hospitals' });
  assert.equal(total, 1588);
  assert.equal(establishments.length, 1);
  assert.equal(doctors.length, 1);

  const est = establishments[0];
  assert.equal(est.name, 'CARE Hospitals Outpatient Centre, Banjara Hills');
  assert.equal(est.phone, '+918037323186');
  // Every published number is kept, tagged with the field it came from.
  const numbers = est.phones.map((p) => p.number);
  assert.ok(numbers.includes('+918037323186'), 'virtual line must survive');
  assert.ok(est.phones.some((p) => p.type === 'virtual' && p.source === 'vn_phone_number'));
  assert.ok(est.phones.every((p) => p.number && p.type && p.source), 'each number keeps its provenance');
  assert.equal(est.practiceId, '660883');
  assert.equal(est.lat, 17.41251);
  assert.equal(est.consultationFee, '₹650 - ₹1000');
  assert.equal(est.reviewsCount, 422);
  assert.equal(est.yearEstablished, 2009);
  assert.equal(est.doctorsCount, 32);
  assert.equal(est.entityType, 'establishment');

  const doc = doctors[0];
  assert.equal(doc.name, 'Dr. Ratan Jha');
  assert.equal(doc.relationId, '1946518');
  assert.equal(doc.practiceId, '660883');
  assert.equal(doc.clinicAffiliation, 'CARE Hospitals Outpatient Centre, Banjara Hills');
});

test('Contact Clinic payload parses number and extension', () => {
  assert.deepEqual(
    parseVnPayload({ fabric_practice_id: 649346, vn_phone_number: { number: '+918037323409' }, extension: '002' }),
    { number: '+918037323409', extension: '002' }
  );
  assert.deepEqual(
    parseVnPayload({ vn_phone_number: '+911140849564', extension: '192' }),
    { number: '+911140849564', extension: '192' }
  );
  assert.equal(parseVnPayload({}), null);
  assert.equal(parseVnPayload(null), null);
});

test('city slugs resolve Practo spellings', () => {
  assert.equal(citySlug('Bengaluru'), 'bangalore');
  assert.equal(citySlug('Gurugram'), 'gurgaon');
  assert.equal(citySlug('Hyderabad'), 'hyderabad');
  assert.equal(citySlug('Thiruvananthapuram'), 'trivandrum');
  assert.equal(citySlug('Navi Mumbai'), 'navi-mumbai');
});
