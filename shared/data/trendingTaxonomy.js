/**
 * shared/data/trendingTaxonomy.js
 * Shared UI mirror for Travel & Tourism, Agriculture/Agro, and all 46 5-Country Trending Niches
 * so OmniSearch classification & UI chips cover 100% of backend categories cleanly (<= 500 lines).
 */

export const EXTRA_UMBRELLAS_CLIENT = [
  {
    key: 'travel_tourism',
    matchRe: /^(?:travel(?:ling|ing)?|travels?|travel\s*agenc(?:y|ies)|travel\s*agents?|tour\s*operators?|tours?\s*(?:and|&)\s*travels?|holiday\s*planners?|tourism)$/i,
    label: 'Travel Agencies, Tour Operators & Transport',
    subcategories: [
      'Travel Agencies & Holiday Planners', 'Inbound & Outbound Tour Operators',
      'Tourist Bus, Cab & Coach Charter', 'Visa, Passport & Forex Consultants', 'Pilgrimage, Safari & Eco Tours'
    ]
  },
  {
    key: 'agriculture_agro',
    matchRe: /^(?:agricultur(?:e|al)|agri[\s_]*inputs?|agro|farming|farms?|mandis?|seeds?\s*(?:&|and)\s*fertilizers?|farm\s*supply|apmc)$/i,
    label: 'Agriculture, Agro Inputs, Mandis & Farm Machinery',
    subcategories: [
      'Seeds, Fertilizers & Pesticide Dealers', 'APMC Mandis, Grain Merchants & Commission Agents',
      'Tractors, Harvesters & Farm Machinery', 'Drip Irrigation & Solar Pump Suppliers',
      'Rice, Dal, Flour & Oil Mills & Cold Storage', 'Dairy, Poultry Farms & Plant Nurseries'
    ]
  }
];

const t = (key, label, matchRe, subcategories, intentType = 'service') => ({ key, label, matchRe, subcategories, intentType });

export const TRENDING_CLIENT_EXPANSIONS = [
  t('pg_hostels', 'PG Accommodation & Student Hostels', /\b(?:pg\s*(?:hostels?|accommodations?)?|paying\s*guests?|hostels?|student\s*hous\w*|coliving)\b/i, ['Boys & Mens PG Hostels', 'Working Women & Ladies Hostels', 'Student Hostels & Co-Living']),
  t('makeup_artists', 'Bridal Makeup Artists & Studios', /\b(bridal\s*makeup\w*|makeup\s*(?:artists?|studios?)|\bmua\b)\b/i, ['Bridal Makeup Artists (MUA)', 'HD & Airbrush Bridal Studios']),
  t('water_purifier_service', 'Water Purifier & RO Service', /\b(water\s*purifiers?\s*(?:repairs?|services?)|ro\s*(?:water\s*)?(?:repairs?|services?|maintenance))\b/i, ['RO Water Purifier Repair & AMC', 'UV & UF Water Filter Technicians']),
  t('gold_loan_finance', 'Gold Loan & Jewellery Finance', /\b(gold\s*loans?|jewel\s*loans?|pledge\s*loans?|bullion\s*loans?)\b/i, ['Gold Loan NBFC Branches', 'Instant Gold Pledge Finance']),
  t('ev_charging_stations', 'EV Charging Stations & Installers', /\b(ev\s*charg\w*|electric\s*vehicle\s*charg\w*|charging\s*stations?|superchargers?)\b/i, ['Public EV Fast Chargers (DC)', 'Commercial EV Charging Networks']),
  t('tiffin_services', 'Tiffin Services, Mess & Cloud Kitchens', /\b(tiffin(?:\s*(?:services?|cent(?:er|re)s?))?|dabba\s*service|mess\s*service|cloud\s*kitchens?)\b/i, ['Home-Style Tiffin & Dabba Delivery', 'Student Mess & Cloud Kitchens']),
  t('printing_xerox', 'Printing Presses, Xerox & Flex Banners', /\b(xerox|photocopy|printing\s*(?:press|services?|shops?)|flex\s*print\w*|dtp\s*cent\w*)\b/i, ['Xerox & Document Binding', 'Flex Banners, Offset & Packaging Printers']),
  t('two_wheeler_repair', 'Two-Wheeler & Motorcycle Mechanics', /\b(two[\s-]*wheeler\s*(?:repair|service|mechanic)\w*|bike\s*(?:repair|mechanic|garage)s?|motorcycle\s*(?:repair|mechanic)s?|puncture)\b/i, ['Motorcycle & Scooter Service Centers', 'Bullet & EV Two-Wheeler Workshops']),
  t('cold_storage', 'Cold Storage & Refrigerated Warehouses', /\b(cold\s*storage|cold\s*chain|refrigerated\s*warehous\w*|chiller\s*plant\w*)\b/i, ['Agri & Spice Cold Storage Godowns', 'Temperature-Controlled Pharma & Food Storage'], 'b2b'),
  t('med_spa_aesthetics', 'Med Spas, Botox & Aesthetic Clinics', /\b(med\s*spas?|medical\s*spas?|aesthetics?\s*clinics?|botox|laser\s*hair|cosmetic\s*clinics?)\b/i, ['Med Spas & Facial Aesthetics', 'Laser Dermatology & Anti-Aging Clinics'], 'healthcare'),
  t('urgent_care_clinics', 'Urgent Care & Walk-In Medical Clinics', /\b(urgent\s*care|walk[\s-]*in\s*clinics?|after[\s-]*hours?\s*clinics?)\b/i, ['24/7 Urgent Care Centers', 'Walk-In Medical Clinics'], 'healthcare'),
  t('podiatry_chiropody', 'Podiatrists & Foot Care Clinics', /\b(podiatr\w*|chiropod\w*|foot\s*(?:clinics?|doctors?|specialists?))\b/i, ['Podiatry & Diabetic Foot Care', 'Orthotic & Sports Injury Podiatrists'], 'healthcare'),
  t('waste_skip_junk', 'Junk Removal, Dumpster & Skip Hire', /\b(waste\s*skip\s*junk|junk\s*removal|dumpster\s*rental|skip\s*hire|rubbish\s*removal|waste\s*(?:removal|disposal))\b/i, ['Junk & Debris Hauling', 'Skip Bin & Dumpster Rentals']),
  t('bail_bonds', 'Bail Bonds & 24/7 Release Agents', /\b(bail\s*bonds?\w*|surety\s*bail)\b/i, ['24/7 Bail Bondsmen', 'Court Surety & Release Agents']),
  t('towing_recovery', '24/7 Towing & Roadside Recovery', /\b(tow(?:ing)?\s*(?:truck|services?|company)?|roadside\s*assistance|vehicle\s*recovery|breakdown\s*recovery)\b/i, ['24/7 Emergency Flatbed Towing', 'Roadside Jumpstart & Breakdown Recovery']),
  t('nail_salons', 'Nail Salons, Manicure & Lash Studios', /\b(nail\s*(?:salons?|bars?|studios?|art)|manicure|pedicure|lash\s*(?:extensions?|bars?))\b/i, ['Gel Nail Extensions & Art Studios', 'Manicure, Spa Pedicure & Lash Bars']),
  t('self_storage', 'Self Storage Units & Lockups', /\b(self[\s-]*storage|storage\s*(?:units?|lockers?|facilities)|mini\s*storage)\b/i, ['Climate-Controlled Self Storage', 'Container & Business Storage Units']),
  t('cannabis_dispensary', 'Licensed Cannabis Dispensaries', /\b(cannabis\s*dispensar\w*|marijuana\s*dispensar\w*|weed\s*dispensar\w*|cbd\s*stores?)\b/i, ['Recreational & Medical Dispensaries'], 'store'),
  t('auto_lube_mot', 'Oil Change, Lube & MOT Stations', /\b(auto\s*lube\s*mot|oil\s*change|lube\s*shops?|quick\s*lube|mot\s*(?:testing|stations?|cent(?:er|re)s?)|smog\s*check|roadworthy)\b/i, ['Express Oil Change & Lube Bays', 'MOT, Smog & Safety Inspection Stations']),
  t('tattoo_studios', 'Tattoo Parlors & Piercing Studios', /\b(tattoo\s*(?:parlou?rs?|studios?|shops?|artists?)|body\s*piercing)\b/i, ['Custom Tattoo Studios', 'Body Piercing & Tattoo Removal']),
  t('pet_daycare_boarding', 'Pet Daycare, Boarding & Kennels', /\b(pet\s*(?:boarding|daycare|hotels?)|doggy\s*daycare|dog\s*kennels?|catter(?:y|ies))\b/i, ['Doggy Daycare & Luxury Pet Hotels', 'Pet Kennels & Catteries']),
  t('home_builders_renovation', 'Custom Builders, Renovations & Fit-Out', /\b(custom\s*home\s*builders?|loft\s*conversion\w*|shed\s*builders?|villa\s*renovation\w*|fit[\s-]*out\s*(?:compan(?:y|ies)|contractors?)|home\s*remodel\w*)\b/i, ['Custom Home & Loft Extension Builders', 'Villa Renovation & Office Fit-Out']),
  t('food_trucks', 'Food Trucks & Mobile Kitchens', /\b(food\s*trucks?|street\s*food\s*(?:vans?|carts?)|mobile\s*cater\w*)\b/i, ['Gourmet Food Trucks & Event Vans', 'Street Food & Mobile Catering'], 'venue'),
  t('removals_movers', 'Removals, House & Office Movers', /\b(removals?|house\s*movers?|moving\s*compan(?:y|ies)|man\s*(?:and|&)\s*van)\b/i, ['Residential House Removals', 'Interstate & Office Relocation']),
  t('conveyancing_legal', 'Property Conveyancers & Settlement Agents', /\b(conveyanc\w*|settlement\s*agents?|closing\s*attorneys?|title\s*compan(?:y|ies))\b/i, ['Property Conveyancing Solicitors', 'Escrow & Settlement Agents']),
  t('fish_and_chips', 'Fish & Chip Shops (Chippies)', /\b(fish\s*(?:and|&)\s*chips?|chipp(?:y|ies))\b/i, ['Traditional Fish & Chip Shops', 'Seafood & Chips Takeaways'], 'venue'),
  t('scaffolding_contractors', 'Scaffolding & Access Hire', /\b(scaffolding\w*|scaffold\s*(?:hire|contractors?|erectors?))\b/i, ['Commercial & Domestic Scaffolding', 'Access Towers & Rigging']),
  t('glazing_windows', 'Double Glazing, Windows & Glass Fitters', /\b(glaz(?:ing|iers?)|double\s*glaz\w*|window\s*(?:fitters?|installation|repairs?)|upvc\s*windows?)\b/i, ['UPVC & Aluminium Windows', '24/7 Emergency Glaziers & Mirrors']),
  t('flooring_carpet_fitters', 'Flooring, Hardwood & Carpet Fitters', /\b(floor(?:ing)?\s*(?:contractors?|installers?|shops?)|carpet\s*fitters?|hardwood\s*flooring|epoxy\s*flooring)\b/i, ['Carpet, Vinyl & Laminate Fitters', 'Hardwood & Epoxy Flooring']),
  t('locksmith_services', '24/7 Emergency Locksmiths', /\b(locksmiths?|key\s*makers?|key\s*duplication|emergency\s*lockout)\b/i, ['24/7 Emergency Lockout Locksmiths', 'Car Key Programming & Safes']),
  t('chimney_sweeps', 'Chimney Sweeps & Stove Installers', /\b(chimney\s*(?:sweeps?|clean\w*)|wood\s*stove\s*install\w*|flue\s*clean\w*)\b/i, ['HETAS / CSIA Chimney Sweeps', 'Flue Lining & Fireplace Fitters']),
  t('funeral_directors', 'Funeral Directors & Crematoriums', /\b(funeral\s*(?:directors?|homes?|services?)|undertakers?|crematoriums?)\b/i, ['Funeral Directors & Memorial Homes', 'Cremation & Repatriation Services']),
  t('bottle_shop_liquor', 'Liquor Stores, Wine Shops & Off-Licences', /\b(bottle[\s-]*o|bottle\s*shops?|off[\s-]*licen[cs]es?|liquor\s*(?:stores?|shops?)|wine\s*shops?)\b/i, ['Bottle Shops & Wine Merchants', 'Craft Beer & Spirits Retailers'], 'store'),
  t('driving_schools', 'Driving Schools & Instructors', /\b(driving\s*(?:schools?|instructors?|lessons?)|motor\s*driving\s*training)\b/i, ['Car & Two-Wheeler Driving Schools', 'Dual-Control Licensed Instructors']),
  t('carpentry_joinery', 'Carpenters, Joiners & Cabinetmakers', /\b(carpent(?:ers?|ry)|joiners?|joinery|cabinet\s*makers?|chippies?)\b/i, ['Bespoke Carpenters & Joiners', 'Custom Wardrobes & Kitchen Fitters']),
  t('ndis_disability_care', 'NDIS, Disability & Aged Home Care', /\b(ndis\b|disability\s*(?:care|services?|support)|aged\s*care|home\s*health\s*aides?)\b/i, ['Registered NDIS Support Providers', 'In-Home Aged & Disability Care']),
  t('strata_hoa_management', 'Strata, Body Corporate & HOA Management', /\b(strata\s*(?:management|managers?)|body\s*corporate|hoa\s*management|owners?\s*association)\b/i, ['Strata & Body Corporate Managers', 'HOA & Community Management']),
  t('pool_fencing_contractors', 'Pool Builders, Servicing & Fencing', /\b((?:pool|glass)\s*fencing|swimming\s*pool\s*(?:builders?|contractors?|servicing)|colorbond\s*fenc\w*)\b/i, ['Swimming Pool Construction & Service', 'Colorbond & Glass Pool Fencing']),
  t('tree_arborists', 'Tree Lopping & Qualified Arborists', /\b(tree\s*(?:lopp\w*|removal|surgeons?|care)|arborists?|stump\s*grinding)\b/i, ['Level-5 Qualified Arborists', 'Emergency Tree Removal & Pruning']),
  t('caravan_rv_dealers', 'Caravan, RV & Motorhome Dealers', /\b(caravan\s*(?:dealers?|yards?|parks?|repairs?)|rv\s*(?:dealers?|parks?|repairs?)|motorhomes?|camper\s*trailers?)\b/i, ['New & Used Caravan / RV Dealers', 'Campervan & Motorhome Servicing'], 'store'),
  t('concreting_paving', 'Concreting, Driveways & Paving', /\b(concret(?:ing|e\s*contractors?)|exposed\s*aggregate|asphalt\s*paving|driveway\s*contractors?)\b/i, ['Driveway & Slab Concreters', 'Exposed Aggregate & Asphalt Paving']),
  t('desert_safari_tours', 'Desert Safari, Dhow & Excursion Operators', /\b(desert\s*safari|dune\s*bashing|dhow\s*cruise|quad\s*bike\s*tours?)\b/i, ['Evening & Overnight Desert Safaris', 'Dhow Dinner Cruises & Quad Tours']),
  t('yacht_boat_charter', 'Yacht Charters & Boat Rentals', /\b(yacht\s*(?:charters?|rentals?)|boat\s*(?:charters?|rentals?|hire)|marina\s*charters?)\b/i, ['Luxury Private Yacht Charters', 'Fishing Boats & Jet Ski Rentals']),
  t('oud_perfume_stores', 'Oud, Bakhoor & Luxury Perfume Boutiques', /\b(oud\s*(?:stores?|shops?|perfumes?)|bakhoor|attar\s*shops?|perfumer(?:y|ies)|luxury\s*perfumes?)\b/i, ['Arabian Oud, Attar & Bakhoor Boutiques', 'Niche Fragrance Showrooms'], 'store'),
  t('car_rentals', 'Rent-a-Car & Self-Drive Car Rentals', /\b(rent[\s-]*a[\s-]*car|car\s*rentals?|vehicle\s*hire|luxury\s*car\s*rentals?)\b/i, ['Daily & Monthly Self-Drive Rentals', 'SUV & Luxury Chauffeur Car Hire']),
  t('maids_domestic_agency', 'Maids, Nannies & Domestic Helpers', /\b(maids?\s*(?:domestic\s*agency|agenc(?:y|ies)|services?)|nannies|domestic\s*helpers?|tadbeer|housemaids?)\b/i, ['Full-Time Maids & Babysitters', 'Licensed Domestic Staffing Agencies'])
];
