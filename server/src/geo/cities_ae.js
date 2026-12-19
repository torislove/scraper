'use strict';

/**
 * cities_ae.js
 * Authoritative municipal zone clusters for United Arab Emirates (AE).
 */

module.exports = {
  dubai: {
    city: 'Dubai',
    state: 'Dubai',
    country: 'AE',
    center: { lat: 25.2048, lng: 55.2708 },
    bounds: { minLat: 24.95, maxLat: 25.35, minLng: 55.05, maxLng: 55.45 },
    rejectTerms: ['abu dhabi', 'sharjah', 'ajman'],
    zones: [
      { name: 'Downtown Dubai', lat: 25.1972, lng: 55.2744, radiusKm: 2.0 },
      { name: 'Dubai Marina', lat: 25.0805, lng: 55.1403, radiusKm: 2.5 },
      { name: 'Business Bay', lat: 25.1850, lng: 55.2630, radiusKm: 2.0 },
      { name: 'Jumeirah', lat: 25.1980, lng: 55.2340, radiusKm: 2.5 },
      { name: 'Deira Dubai', lat: 25.2697, lng: 55.3095, radiusKm: 2.5 },
      { name: 'Palm Jumeirah', lat: 25.1124, lng: 55.1390, radiusKm: 2.5 },
      { name: 'Al Quoz Industrial Area', lat: 25.1450, lng: 55.2340, radiusKm: 3.0 },
      { name: 'Jumeirah Lake Towers (JLT)', lat: 25.0760, lng: 55.1500, radiusKm: 2.0 },
      { name: 'Bur Dubai', lat: 25.2650, lng: 55.2980, radiusKm: 2.5 },
      { name: 'Al Barsha', lat: 25.1090, lng: 55.2020, radiusKm: 2.5 },
      { name: 'Jumeirah Village Circle (JVC)', lat: 25.0470, lng: 55.2060, radiusKm: 2.0 },
      { name: 'Dubai Hills Estate', lat: 25.1190, lng: 55.2470, radiusKm: 2.5 },
      { name: 'Mirdif', lat: 25.2280, lng: 55.4150, radiusKm: 2.5 },
      { name: 'Al Nahda', lat: 25.3210, lng: 55.3870, radiusKm: 2.0 },
      { name: 'Al Karama', lat: 25.2480, lng: 55.2980, radiusKm: 2.0 },
      { name: 'Karama', lat: 25.2460, lng: 55.2900, radiusKm: 2.0 },
      { name: 'Sharjah Border - Al Nahda Sharjah', lat: 25.3260, lng: 55.3920, radiusKm: 2.0 },
      { name: 'Al Satwa', lat: 25.2230, lng: 55.2710, radiusKm: 1.5 },
      { name: 'Karama - Al Wasl', lat: 25.2330, lng: 55.2830, radiusKm: 1.5 },
      { name: 'Oud Metha', lat: 25.2330, lng: 55.3150, radiusKm: 1.5 },
      { name: 'Bur Dubai - Souk Area', lat: 25.2640, lng: 55.3050, radiusKm: 1.5 },
      { name: 'Portsaeid', lat: 25.2860, lng: 55.2850, radiusKm: 2.0 },
      { name: 'Dubai Creek - Grand Mosque Area', lat: 25.2680, lng: 55.2940, radiusKm: 1.5 },
      { name: 'International City', lat: 25.0430, lng: 55.3960, radiusKm: 2.0 },
      { name: 'Dubai Silicon Oasis', lat: 25.1500, lng: 55.3890, radiusKm: 2.0 },
      { name: 'Meydan', lat: 25.2170, lng: 55.3120, radiusKm: 2.0 },
      { name: 'Dubai Festival City', lat: 25.2200, lng: 55.3540, radiusKm: 2.0 },
      { name: 'Dubai Investment Park', lat: 24.9940, lng: 55.1540, radiusKm: 2.0 },
      { name: 'Dubai Production City', lat: 25.0380, lng: 55.1780, radiusKm: 2.0 },
      { name: 'Motor City', lat: 25.0420, lng: 55.2380, radiusKm: 2.0 },
      { name: 'Dubai Sports City', lat: 25.0430, lng: 55.2180, radiusKm: 2.0 },
      { name: 'Discovery Gardens', lat: 25.0180, lng: 55.1470, radiusKm: 2.0 },
      { name: 'Arabian Ranches', lat: 25.0590, lng: 55.2530, radiusKm: 2.5 },
      { name: 'Arabian Ranches 2', lat: 25.0090, lng: 55.3230, radiusKm: 2.0 },
      { name: 'Town Square', lat: 25.0480, lng: 55.2960, radiusKm: 2.0 },
      { name: 'Mohammed Bin Rashid Al Maktoum City', lat: 25.1550, lng: 55.3070, radiusKm: 2.0 },
      { name: 'Al Warqa', lat: 25.2280, lng: 55.4130, radiusKm: 2.5 }
    ]
  },

  abudhabi: {
    city: 'Abu Dhabi',
    state: 'Abu Dhabi',
    country: 'AE',
    center: { lat: 24.4539, lng: 54.3773 },
    bounds: { minLat: 24.30, maxLat: 24.60, minLng: 54.20, maxLng: 54.65 },
    rejectTerms: ['dubai', 'sharjah', 'al ain'],
    zones: [
      { name: 'Abu Dhabi Corniche', lat: 24.4820, lng: 54.3490, radiusKm: 2.0 },
      { name: 'Al Reem Island', lat: 24.4980, lng: 54.4060, radiusKm: 2.5 },
      { name: 'Al Khalidiyah', lat: 24.4690, lng: 54.3480, radiusKm: 1.5 },
      { name: 'Al Zahiyah (Tourist Club Area)', lat: 24.4930, lng: 54.3790, radiusKm: 1.5 },
      { name: 'Al Maryah Island', lat: 24.4940, lng: 54.3860, radiusKm: 1.5 },
      { name: 'Al Markaziya', lat: 24.4882, lng: 54.3568, radiusKm: 1.5 },
      { name: 'Madinat Zayed', lat: 24.4829, lng: 54.3652, radiusKm: 1.5 },
      { name: 'Al Danah', lat: 24.4902, lng: 54.3712, radiusKm: 1.5 },
      { name: 'Al Hosn', lat: 24.4810, lng: 54.3536, radiusKm: 1.5 },
      { name: 'Al Mushrif', lat: 24.4470, lng: 54.3878, radiusKm: 1.8 },
      { name: 'Al Wahda', lat: 24.4704, lng: 54.3728, radiusKm: 1.5 },
      { name: 'Al Muroor', lat: 24.4562, lng: 54.3842, radiusKm: 1.6 },
      { name: 'Al Karamah', lat: 24.4596, lng: 54.3738, radiusKm: 1.5 },
      { name: 'Al Nahyan', lat: 24.4698, lng: 54.3840, radiusKm: 1.5 },
      { name: 'Al Manhal', lat: 24.4728, lng: 54.3622, radiusKm: 1.5 },
      { name: 'Al Bateen', lat: 24.4430, lng: 54.3350, radiusKm: 1.5 },
      { name: 'Al Mina', lat: 24.5138, lng: 54.3752, radiusKm: 1.8 },
      { name: 'Saadiyat Island', lat: 24.5180, lng: 54.3280, radiusKm: 2.5 },
      { name: 'Al Ramlah (North Corniche)', lat: 24.4960, lng: 54.3330, radiusKm: 1.5 },
      { name: 'Zayed Sports City Area', lat: 24.4480, lng: 54.3580, radiusKm: 2.0 },
      { name: 'Hamdan Sports Complex Area', lat: 24.4620, lng: 54.4590, radiusKm: 2.0 },
      { name: 'Yas Island', lat: 24.4850, lng: 54.6050, radiusKm: 3.0 },
      { name: 'Musaffah Industrial', lat: 24.3480, lng: 54.5120, radiusKm: 3.5 },
      { name: 'Khalifa City', lat: 24.4190, lng: 54.5160, radiusKm: 3.0 },
      { name: 'Al Reef - Yas', lat: 24.4620, lng: 54.5840, radiusKm: 2.0 },
      { name: 'Al Danat Island', lat: 24.4820, lng: 54.6270, radiusKm: 2.0 },
      { name: 'Foad Al Duhra', lat: 24.4230, lng: 54.4480, radiusKm: 2.0 },
      { name: 'Mina Al Arab', lat: 24.3620, lng: 54.3120, radiusKm: 2.5 },
      { name: 'Shams Abu Dhabi', lat: 24.4890, lng: 54.5480, radiusKm: 2.0 },
      { name: 'Mussafah - Industrial', lat: 24.3490, lng: 54.5090, radiusKm: 2.5 },
      { name: 'Mussafah Residential Area', lat: 24.3410, lng: 54.4870, radiusKm: 2.0 }
    ]
  },

  sharjah: {
    city: 'Sharjah',
    state: 'Sharjah',
    country: 'AE',
    center: { lat: 25.3463, lng: 55.4209 },
    bounds: { minLat: 25.25, maxLat: 25.42, minLng: 55.34, maxLng: 55.62 },
    rejectTerms: ['abu dhabi'],
    zones: [
      { name: 'Al Majaz Sharjah', lat: 25.3240, lng: 55.3880, radiusKm: 2.0 },
      { name: 'Al Wahda Street Sharjah', lat: 25.3370, lng: 55.3940, radiusKm: 2.0 },
      { name: 'Al Qasimia Sharjah', lat: 25.3450, lng: 55.3960, radiusKm: 2.0 },
      { name: 'Rolla Sharjah', lat: 25.3570, lng: 55.3890, radiusKm: 1.8 },
      { name: 'Al Khan Sharjah', lat: 25.3228, lng: 55.3742, radiusKm: 1.8 },
      { name: 'Al Nahda Sharjah', lat: 25.3086, lng: 55.3738, radiusKm: 1.8 },
      { name: 'Al Taawun Sharjah', lat: 25.3186, lng: 55.3772, radiusKm: 1.8 },
      { name: 'Al Yarmouk Sharjah', lat: 25.3508, lng: 55.4024, radiusKm: 1.6 },
      { name: 'Al Mahatta Sharjah', lat: 25.3484, lng: 55.3976, radiusKm: 1.6 },
      { name: 'Al Nabba Sharjah', lat: 25.3612, lng: 55.3932, radiusKm: 1.6 },
      { name: 'Halwan Sharjah', lat: 25.3422, lng: 55.4178, radiusKm: 1.8 },
      { name: 'Samnan Sharjah', lat: 25.3482, lng: 55.4264, radiusKm: 1.8 },
      { name: 'Muwaileh Commercial', lat: 25.3020, lng: 55.4580, radiusKm: 2.5 },
      { name: 'Sharjah Industrial Area', lat: 25.3040, lng: 55.4190, radiusKm: 3.0 }
    ]
  },

  ajman: {
    city: 'Ajman',
    state: 'Ajman',
    country: 'AE',
    center: { lat: 25.4052, lng: 55.5136 },
    bounds: { minLat: 25.36, maxLat: 25.46, minLng: 55.41, maxLng: 55.62 },
    rejectTerms: ['abu dhabi'],
    zones: [
      { name: 'Al Nuaimiya Ajman', lat: 25.3910, lng: 55.4480, radiusKm: 2.0 },
      { name: 'Al Jurf Industrial Ajman', lat: 25.4160, lng: 55.4970, radiusKm: 2.5 },
      { name: 'Al Rashidiya Ajman', lat: 25.3980, lng: 55.4420, radiusKm: 2.0 },
      { name: 'Ajman Corniche', lat: 25.4140, lng: 55.4320, radiusKm: 2.0 }
    ]
  },

  fujairah: {
    city: 'Fujairah',
    state: 'Fujairah',
    country: 'AE',
    center: { lat: 25.1288, lng: 56.3265 },
    bounds: { minLat: 25.05, maxLat: 25.25, minLng: 56.25, maxLng: 56.40 },
    rejectTerms: ['dubai', 'abu dhabi'],
    zones: [
      { name: 'Fujairah City Center', lat: 25.1288, lng: 56.3265, radiusKm: 2.5 },
      { name: 'Hamad Bin Abdulla Road Fujairah', lat: 25.1235, lng: 56.3320, radiusKm: 2.0 },
      { name: 'Al Faseel Fujairah', lat: 25.1370, lng: 56.3480, radiusKm: 2.0 }
    ]
  },

  alain: {
    city: 'Al Ain',
    state: 'Abu Dhabi',
    country: 'AE',
    center: { lat: 24.2075, lng: 55.7447 },
    bounds: { minLat: 24.10, maxLat: 24.30, minLng: 55.62, maxLng: 55.86 },
    rejectTerms: ['dubai', 'sharjah', 'ajman', 'rajasthan', 'arain'],
    zones: [
      { name: 'Al Ain Town Centre', lat: 24.2230, lng: 55.7680, radiusKm: 2.2 },
      { name: 'Al Jimi', lat: 24.2520, lng: 55.7360, radiusKm: 2.5 },
      { name: 'Al Muwaiji', lat: 24.2220, lng: 55.7240, radiusKm: 2.2 },
      { name: 'Al Sarooj', lat: 24.2020, lng: 55.7420, radiusKm: 2.2 },
      { name: 'Al Jahili', lat: 24.2160, lng: 55.7520, radiusKm: 2.0 },
      { name: 'Al Towayya', lat: 24.2440, lng: 55.7100, radiusKm: 2.2 },
      { name: 'Zakher', lat: 24.1600, lng: 55.6960, radiusKm: 2.5 },
      { name: 'Hili', lat: 24.2810, lng: 55.7690, radiusKm: 2.5 },
      { name: 'Al Maqam', lat: 24.2030, lng: 55.6750, radiusKm: 2.5 },
      { name: 'Sanaiya Industrial Area', lat: 24.1910, lng: 55.7890, radiusKm: 2.8 }
    ]
  },

  rasalkhaimah: {
    city: 'Ras Al Khaimah',
    state: 'Ras Al Khaimah',
    country: 'AE',
    center: { lat: 25.7895, lng: 55.9432 },
    bounds: { minLat: 25.67, maxLat: 25.86, minLng: 55.86, maxLng: 56.04 },
    rejectTerms: ['dubai', 'abu dhabi'],
    zones: [
      { name: 'Al Nakheel', lat: 25.7920, lng: 55.9630, radiusKm: 2.2 },
      { name: 'Corniche Al Qawasim', lat: 25.7810, lng: 55.9440, radiusKm: 2.0 },
      { name: 'Khuzam', lat: 25.7640, lng: 55.9570, radiusKm: 2.2 },
      { name: 'Al Mamourah', lat: 25.7845, lng: 55.9752, radiusKm: 2.0 },
      { name: 'Al Qusaidat', lat: 25.7685, lng: 55.9840, radiusKm: 2.0 },
      { name: 'Al Uraibi', lat: 25.7990, lng: 55.9785, radiusKm: 2.0 },
      { name: 'Al Julan', lat: 25.8090, lng: 55.9675, radiusKm: 1.8 },
      { name: 'Al Dhait North', lat: 25.7430, lng: 55.9410, radiusKm: 2.2 },
      { name: 'Al Dhait', lat: 25.7260, lng: 55.9320, radiusKm: 2.8 },
      { name: 'Al Hamra Village', lat: 25.6910, lng: 55.7860, radiusKm: 2.5 },
      { name: 'Mina Al Arab', lat: 25.7210, lng: 55.8390, radiusKm: 2.5 },
      { name: 'Al Rams', lat: 25.8810, lng: 56.0260, radiusKm: 2.5 }
    ]
  }
};