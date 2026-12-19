'use strict';

/**
 * server/src/taxonomy/expandedUmbrellas.js
 * 17 High-Yield Multi-Subcategory Umbrellas (16 New B2B / Healthcare / Service / Venue
 * Verticals + Business Schools / MBA) engineered for zone-by-zone scraping across all
 * 11 sovereign countries (IN, US, GB, AU, AE, CA, DE, FR, IE, NZ, SG).
 */

function expandCountries(core, overrides = {}) {
  const base = {
    IN: core.IN || core.default,
    US: core.US || core.default,
    GB: core.GB || core.default,
    AU: core.AU || core.GB || core.default,
    AE: core.AE || core.default,
    CA: overrides.CA || core.US || core.default,
    DE: overrides.DE || core.default,
    FR: overrides.FR || core.default,
    IE: overrides.IE || core.GB || core.default,
    NZ: overrides.NZ || core.AU || core.GB || core.default,
    SG: overrides.SG || core.default,
    default: core.default
  };
  return base;
}

const EXPANDED_UMBRELLAS = [
  {
    key: 'cafes_coffee_desserts',
    label: 'Cafes, Coffee Shops, Bakeries & Dessert Bars',
    matchRe: /^(?:cafes?|coffee\s*(?:shops?|houses?|bars?|roasters?)|tea\s*(?:houses?|shops?|cafes?)|chai\s*(?:cafes?|bars?)|boba|bubble\s*tea|dessert\s*(?:cafes?|bars?|parlou?rs?)|ice\s*cream\s*(?:parlou?rs?|shops?)|gelaterias?)$/i,
    strictFilterRe: /(cafe|coffee|espresso|roaster|bakery|boulangerie|patisserie|konditorei|backerei|chai|tea\s*(?:house|bar|room|lounge)|salon\s*de\s*the|bistro|boba|bubble\s*tea|gelat\w*|ice\s*cream|eisdielen|dessert|waffle|crepe|cupcake|donut|chocolate|pastry)/i,
    rejectRe: /(coffee\s*machine\s*repair|espresso\s*equipment\s*supplier|bakery\s*machinery|hospital|clinic|pharmacy|hardware)/i,
    subcategoriesByCountry: expandCountries({
      IN: [
        'Specialty Coffee Shops & Espresso Bars', 'Irani Chai & Gourmet Tea Cafes', 'Artisan Bakery Cafes & Cake Lounges',
        'Co-Working & Book Cafes', 'Bubble Tea & Boba Bars', 'Dessert Cafes, Waffles & Belgian Chocolate Bars',
        'Ice Cream Parlours & Gelato Studios', 'French Patisseries & Croissant Cafes', 'Rooftop & Garden Lounge Cafes'
      ],
      US: [
        'Specialty Coffee Roasters & Espresso Bars', 'Artisan Bakeries & Cafe Patisseries', 'Boba & Bubble Tea Shops',
        'Tea Houses & Matcha Cafes', 'Donut, Cupcake & Dessert Cafes', 'Gelato & Artisan Ice Cream Shops',
        'Remote Work & Study Cafes', 'Drive-Thru Coffee Stands'
      ],
      GB: [
        'Independent Coffee Shops & Roasteries', 'Artisan Bakeries & Patisserie Cafes', 'Traditional Tearooms & Afternoon Tea Cafes',
        'Dessert Parlours, Waffles & Gelaterias', 'Boba & Bubble Tea Cafes', 'Brunch & Garden Cafes',
        'Work-Friendly Coffee Houses'
      ],
      AU: [
        'Specialty Coffee Roasters & Espresso Bars', 'All-Day Brunch & Corner Cafes', 'Artisan Sourdough Bakeries & Patisseries',
        'Gelaterias, Ice Cream & Dessert Bars', 'Bubble Tea & Matcha Houses', 'Beachside & Courtyard Cafes'
      ],
      AE: [
        'Specialty Coffee Roasters & Arabic Qahwa Cafes', 'Luxury Patisseries & French Bakery Cafes', 'Dessert Cafes, Kunafa & Gelato Lounges',
        'Tea Lounges & Matcha Bars', '24-Hour Mall & Boulevard Cafes', 'Co-Working & Aesthetic Coffee Studios'
      ],
      default: [
        'Specialty Coffee Shops & Espresso Bars', 'Artisan Bakeries & Cake Cafes', 'Patisseries & Dessert Cafes',
        'Tea Houses & Bubble Tea Bars', 'Ice Cream Parlours & Gelaterias', 'Co-Working & Study Cafes'
      ]
    }, {
      DE: ['Cafés & Spezialitäten-Röstereien', 'Konditoreien & Torten Cafés', 'Bäckereien & Frühstückscafés', 'Eisdielen & Gelaterias', 'Bubble Tea & Matcha Bars', 'Bistro Cafés'],
      FR: ['Cafés & Torréfacteurs Spécialisés', 'Salons de Thé & Pâtisseries', 'Boulangeries & Viennoiseries', 'Glaciers & Bars à Desserts', 'Coffee Shops & Espaces Coworking'],
      SG: ['Specialty Coffee Roasters & Kopitiams', 'Artisan Bakeries & Patisseries', 'Bubble Tea, Boba & Matcha Bars', 'Gelato, Waffle & Dessert Cafes', 'Garden & Co-Working Cafes']
    })
  },
  {
    key: 'coworking_managed_offices',
    label: 'Co-Working Spaces, Managed Offices & Virtual Hubs',
    matchRe: /^(?:co[\s-]*working(?:\s*(?:spaces?|offices?|hubs?))?|managed\s*offices?|serviced\s*offices?|shared\s*offices?|virtual\s*offices?|business\s*cent(?:er|re)s?)$/i,
    strictFilterRe: /(cowork|co[\s-]*working|serviced\s*(?:executive\s*)?office|managed.*office|shared\s*office|virtual\s*office|business\s*cent(?:er|re)|incubator|accelerator|flex\s*space|flexi[\s-]*desk|workspace|meeting\s*room|boardroom|conference\s*hub|hot\s*desk|domiciliation|bureaux|buros?|affaires|salles?\s*de\s*reunion|konferenzraume)/i,
    rejectRe: /(typing\s*center\s*only|furniture\s*store|hospital|clinic|restaurant)/i,
    subcategoriesByCountry: expandCountries({
      IN: [
        'Co-Working Spaces & Shared Studios', 'Managed & Enterprise Serviced Offices', 'Virtual Office & GST Business Addresses',
        'Startup Incubators & Tech Accelerators', 'Meeting Rooms, Boardrooms & Event Hubs', 'Flexi-Desk & Creators Workspaces'
      ],
      default: [
        'Co-Working Spaces & Shared Offices', 'Managed & Serviced Executive Offices', 'Virtual Office & Registered Business Addresses',
        'Startup Incubators & Venture Accelerators', 'Hourly Meeting Rooms & Conference Hubs', 'Flexi-Desk & Hybrid Workspaces'
      ]
    }, {
      DE: ['Coworking Spaces & Shared Offices', 'Business Center & Serviced Offices', 'Virtuelle Büros & Geschäftsadressen', 'Konferenzräume & Startup Hubs'],
      FR: ['Espaces de Coworking', 'Bureaux Équipés & Centres d\'Affaires', 'Domiciliation & Bureaux Virtuels', 'Incubateurs & Salles de Réunion']
    })
  },
  {
    key: 'interior_design_modular',
    label: 'Interior Designers, Modular Kitchens & Fit-Out',
    matchRe: /^(?:interior\s*design(?:ers?|s|studios?|firms?)?|modular\s*kitchens?|office\s*fit[\s-]*outs?|home\s*interiors?|turnkey\s*interiors?)$/i,
    strictFilterRe: /(interior\s*(?:design|decor|studio|architect|fit|turnkey|contractor)|architectes?\s*d'interieur|interieur|modular\s*kitchen|wardrobe|false\s*ceiling|pop\s*work|fit[\s-]*out|home\s*(?:decor|interior)|joinery|decor\w*|innenarchitekten|kuchenstudios|buroausbau|ladenbau|raumausstatter|inneneinrichtung|cuisinistes|agencement|livspace|homelane)/i,
    rejectRe: /(car\s*interior|auto\s*detailing|furniture\s*scrap|hospital|clinic|pharmacy)/i,
    subcategoriesByCountry: expandCountries({
      IN: [
        'Residential Interior Designers', 'Commercial & Office Interior Fit-Out', 'Modular Kitchen & Wardrobe Design Studios',
        'Turnkey Home Interior Contractors', 'False Ceiling, POP & Lighting Designers', 'Luxury Villa & Hospitality Interior Studios',
        '3D Interior Visualization & Decorators'
      ],
      default: [
        'Residential Interior Designers', 'Commercial & Office Fit-Out Contractors', 'Modular Kitchen & Cabinetry Studios',
        'Turnkey Interior Design & Build Firms', 'Custom Joinery, Ceiling & Decor Studios', 'Luxury Interior Architecture Firms'
      ]
    }, {
      DE: ['Innenarchitekten & Designstudios', 'Küchenstudios & Einbauküchen', 'Büroausbau & Ladenbau Unternehmen', 'Raumausstatter & Inneneinrichtung'],
      FR: ['Architectes d\'Intérieur', 'Cuisinistes & Cuisines Équipées', 'Agencement Commercial & Bureaux', 'Décorateurs d\'Intérieur']
    })
  },
  {
    key: 'architecture_engineering_consultants',
    label: 'Architects, Structural & MEP Engineering Consultants',
    matchRe: /^(?:architects?|architecture(?:\s*(?:firms?|studios?))?|structural\s*engineers?|mep\s*(?:engineers?|consultants?)|building\s*designers?|civil\s*consultants?)$/i,
    strictFilterRe: /(architect\w*|architekt\w*|stadtplaner|landschaft\w*|vermessung\w*|bureaux?\s*d'etudes?|structure|beton|ingenierie|fluides|structural\s*engineer|mep\b|civil\s*engineer|landscape\s*architect|urban\s*planner|land\s*survey|soil\s*test|vastu|green\s*building|draftsman|building\s*designer|statiker|tragwerksplaner|haustechnik|geometres?)/i,
    rejectRe: /(it\s*architect|cloud\s*architect|software|hospital|clinic|beauty\s*salon)/i,
    subcategoriesByCountry: expandCountries({
      IN: [
        'Residential & Villa Architects', 'Commercial & Industrial Architecture Firms', 'Structural Engineering & Soil Testing Labs',
        'MEP (Mechanical Electrical Plumbing) Consultants', 'Urban Planning & Landscape Architects', 'Vastu & Green Building (IGBC) Consultants',
        'Civil Land Surveyors & Building Plan Approvals'
      ],
      default: [
        'Residential & Custom Home Architects', 'Commercial & Institutional Architecture Firms', 'Structural Engineering Consultants',
        'MEP & Building Services Engineers', 'Landscape Architects & Urban Designers', 'Land Surveyors & Town Planning Consultants'
      ]
    }, {
      DE: ['Architekturbüros & Stadtplaner', 'Statiker & Tragwerksplaner', 'TGA & Haustechnik Ingenieure', 'Landschaftsarchitekten & Vermessungsbüros'],
      FR: ['Cabinets d\'Architecture', 'Bureaux d\'Études Structure & Béton', 'Ingénierie Fluides & Bâtiment', 'Architectes Paysagistes & Géomètres']
    })
  },
  {
    key: 'solar_ev_clean_energy',
    label: 'Solar EPC, EV Charging, Inverters & Clean Energy',
    matchRe: /^(?:solar(?:\s*(?:epc|panels?|installers?|energy|power|systems?))?|clean\s*energy|renewable\s*energy|ev\s*charg(?:ers?|ing)|inverter\s*(?:&|and)?\s*battery)$/i,
    strictFilterRe: /(solar|photovoltaik|photovoltaic|\bpv\b|clean\s*energy|renewable|\bev\b|charg\w*|bornes?\s*de\s*recharge|inverter|ups\b|lithium\s*battery|heat\s*pump|warmepumpen|pompes?\s*a\s*chaleur|wallbox|panneaux\s*solaires|energie|microgrid|solartechnik)/i,
    rejectRe: /(tanning\s*salon|solar\s*nails|mobile\s*charger|hospital|clinic|restaurant)/i,
    subcategoriesByCountry: expandCountries({
      IN: [
        'Residential Rooftop Solar Installers', 'Commercial & Industrial Solar EPC Companies', 'Solar Water Heater & Streetlight Installers',
        'EV Charging Stations & Charger Networks', 'Inverter, UPS & Solar Battery Installers', 'Solar Pump & Agro Clean Energy Contractors'
      ],
      default: [
        'Residential Rooftop Solar Installers', 'Commercial Solar EPC & Power Contractors', 'EV Home & Public Charging Installers',
        'Solar Battery Storage & Inverter Specialists', 'Solar Hot Water & Heat Pump Installers', 'Clean Energy & Microgrid Consultants'
      ]
    }, {
      DE: ['Photovoltaik & Solaranlagen Installateure', 'Wärmepumpen & Energiespeicher Fachbetriebe', 'Wallbox & E-Auto Ladestationen', 'Gewerbliche Solar-EPC Unternehmen'],
      FR: ['Installateurs Panneaux Solaires & Photovoltaïque', 'Pompes à Chaleur & Batteries Solaires', 'Bornes de Recharge Véhicules Électriques', 'Bureaux d\'Études Énergie Renouvelable']
    })
  },
  {
    key: 'packaging_printing_signage',
    label: 'Packaging Manufacturers, Printing Presses & LED Signage',
    matchRe: /^(?:packaging(?:\s*(?:manufacturers?|material|suppliers?|compan(?:y|ies)))?|printing(?:\s*(?:presses?|shops?|services?))?|signage|sign\s*boards?|led\s*signs?|box\s*manufacturers?)$/i,
    strictFilterRe: /(packaging|corrugated|carton|box\s*manufact|printing|print\s*(?:shop|hub)|offset|digital\s*print|copyshop|grossformatdruck|impression|grand\s*format|banner|exhibition\s*print|xerox|dtp|signage|sign\s*board|led\s*(?:sign|display)|neon\s*sign|channel\s*letter|acrylic|flex\s*print|label|sticker|barcode|pouch|shrink\s*wrap|druckerei|verpackung\w*|kartonagen|werbetechnik|leuchtreklame|schilder|etiketten|enseignes?|signaletique|etiquettes|imprimerie|emballages?)/i,
    rejectRe: /(hospital|clinic|salon|restaurant|hotel|pharmacy|school)/i,
    subcategoriesByCountry: expandCountries({
      IN: [
        'Corrugated Box & Carton Manufacturers', 'Digital & Offset Commercial Printing Presses', 'Flex Banner, LED Signboard & Glow Sign Makers',
        'Packaging Material, Tape & Pouch Wholesalers', 'Sticker, Barcode & Product Label Printers', '3D Acrylic, Brass & Corporate Signage Studios',
        'Xerox, Spiral Binding & DTP Print Hubs'
      ],
      default: [
        'Custom Packaging & Corrugated Box Manufacturers', 'Commercial Offset & Digital Printing Presses', 'Signage, LED Display & Channel Letter Makers',
        'Product Labels, Stickers & Barcode Printers', 'Large-Format Banner & Exhibition Printers', 'Packaging Supplies & Shipping Box Wholesalers'
      ]
    }, {
      DE: ['Druckereien & Digitaldruck', 'Verpackungshersteller & Kartonagen', 'Werbetechnik, Leuchtreklame & Schilder', 'Etikettendruck & Aufkleber', 'Copyshops & Großformatdruck'],
      FR: ['Imprimeries Offset & Numériques', 'Fabricants d\'Emballages & Cartons', 'Enseignes Lumineuses & Signalétique', 'Impression Grand Format & Étiquettes']
    })
  },
  {
    key: 'security_fire_automation',
    label: 'CCTV Security, Fire Safety & Smart Automation',
    matchRe: /^(?:cctv|security(?:\s*(?:systems?|agencies|guards?|services?|cameras?))?|fire\s*safety|fire\s*fighting|smart\s*home|home\s*automation|access\s*control)$/i,
    strictFilterRe: /(cctv|surveillance|security\s*(?:camera|system|guard|agenc|patrol|alarm|control|integrator)|guarding|fire\s*(?:safety|protection|extinguisher|hydrant|alarm|sprinkler|fighting|noc)|biometric|access\s*control|boom\s*barrier|intercom|smart\s*home|automation|perimeter\s*security|sicherheit)/i,
    rejectRe: /(cybersecurity\s*only|software\s*only|firewood|hospital|clinic|restaurant)/i,
    subcategoriesByCountry: expandCountries({
      IN: [
        'CCTV Camera & IP Surveillance Installers', 'Fire Extinguisher, Hydrant & Fire NOC Contractors', 'Biometric Access Control & Time Attendance',
        'Manned Security Guard & Bouncer Agencies', 'Smart Home Automation & Video Door Phones', 'Boom Barriers, Automatic Gates & EPABX',
        'Alarm Systems & Commercial Security Integrators'
      ],
      default: [
        'CCTV & Video Surveillance Installers', 'Fire Protection, Alarms & Extinguisher Services', 'Access Control & Biometric Security Integrators',
        'Manned Guarding & Commercial Security Agencies', 'Smart Home & Building Automation Installers', 'Automatic Gates, Intercoms & Perimeter Security'
      ]
    })
  },
  {
    key: 'home_healthcare_elder_care',
    label: 'Home Healthcare, Nursing Care & Assisted Living',
    matchRe: /^(?:home\s*(?:healthcare|health\s*care|health|nursing|care)|elder(?:ly)?\s*care|senior\s*living|assisted\s*living|palliative\s*care|caregivers?|nursing\s*bureau|home\s*medical)$/i,
    strictFilterRe: /(home\s*(?:health|nursing|care|medical|physio|physical\s*therapy|icu)|elder\w*\s*care|senior\s*(?:care|living|home)|assisted\s*living|memory\s*care|old\s*age\s*home|retirement\s*home|palliative|hospice|caregiver|attendant|nursing\s*bureau|patient\s*care|post[\s-]*op\s*rehab|oxygen|wheelchair|pflegedienst|pflege|seniorenheim|betreutes\s*wohnen|sanitatsh[ae]user)/i,
    rejectRe: /(beauty\s*care|skin\s*care|car\s*care|pet\s*care|lawn\s*care|furniture\s*only)/i,
    subcategoriesByCountry: expandCountries({
      IN: [
        'Home Nursing & ICU Setup Services', 'Patient Caregiver, Ayah & Attendant Bureaus', 'Assisted Living, Senior Care & Old Age Homes',
        'Home Physiotherapy & Stroke Rehab Services', 'Hospital Bed, Wheelchair & Oxygen Equipment Rentals', 'Palliative & Hospice Care at Home'
      ],
      default: [
        'In-Home Nursing & Home Healthcare Agencies', 'Senior Assisted Living & Memory Care Homes', 'Elderly Caregiver & Companion Services',
        'Home Physical Therapy & Post-Op Rehab', 'Home Medical Equipment & Oxygen Supply', 'Palliative & Hospice Care Agencies'
      ]
    }, {
      DE: ['Ambulante Pflegedienste & Intensivpflege', 'Seniorenheime & Betreutes Wohnen', 'Häusliche Krankenpflege & Palliativpflege', 'Sanitätshäuser & Pflegehilfsmittel']
    })
  },
  {
    key: 'beauty_medspa_aesthetics',
    label: 'MedSpas, Laser Skin Clinics, Bridal MUA & Nail Studios',
    matchRe: /^(?:beauty\s*(?:&|and)\s*med[\s-]*spas?|med[\s-]*spas|aesthetics?(?:\s*clinics?)?|laser\s*(?:skin\s*)?clinics?|skin\s*(?:&|and)\s*laser\s*clinics?|beauty\s*(?:&|and)\s*aesthetics?)$/i,
    strictFilterRe: /(med[\s-]*spa|aesthetic|esthetic|laser\s*(?:hair|skin|clinic)|bridal|makeup|mua\b|nail|manicure|pedicure|lash|brow|hydrafacial|botox|cosmetolog|tricholog|hair\s*transplant|tattoo|piercing|massage|thai\s*spa|hammam)/i,
    rejectRe: /(hardware|auto\s*paint|tattoo\s*supply\s*only|hospital\s*icu)/i,
    subcategoriesByCountry: expandCountries({
      IN: [
        'Aesthetic Skin & Laser Hair Removal Clinics', 'Bridal Makeup Artists (MUA) & Studios', 'Nail Art, Gel Extension & Lash Studios',
        'Luxury Day Spas, Thai Massage & Ayurveda Spas', 'Hair Transplant & Trichology Aesthetic Centers', 'Custom Tattoo & Piercing Studios'
      ],
      default: [
        'MedSpas & Cosmetic Laser Clinics', 'Aesthetic Skin & Injectable Studios', 'Bridal & Editorial Makeup Artists',
        'Nail Salons, Manicure & Lash Extensions', 'Day Spas, Massage & Wellness Studios', 'Tattoo & Body Piercing Studios'
      ]
    })
  },
  {
    key: 'insurance_loans_tax_advisory',
    label: 'Insurance Brokers, Loan Agencies, Tax & Wealth Advisors',
    matchRe: /^(?:insurance(?:\s*(?:agents?|brokers?|agenc(?:y|ies)))?|(?:home|business|personal|mortgage)?\s*loans?|mortgage\s*brokers?|tax\s*(?:consultants?|advisors?|firms?)|wealth\s*management)$/i,
    strictFilterRe: /(insurance|lic\b|mediclaim|mortgage|home\s*loan|business\s*loan|gold\s*loan|nbfc|loan|finance|wealth|mutual\s*fund|tax\b|gst\b|vat\b|itr\b|chartered\s*accountant|\bca\b|\bcpa\b|steuerberater|bookkeep)/i,
    rejectRe: /(\batm\b|pawn\s*shop\s*only|jewellery\s*store\s*only|hospital|clinic|salon)/i,
    subcategoriesByCountry: expandCountries({
      IN: [
        'Health, Life & LIC Insurance Advisors', 'Motor, Marine & Commercial Insurance Brokers', 'Home Loan, LAP & Business Loan DSAs',
        'Gold Loan & NBFC Finance Branches', 'GST, ITR & Corporate Tax Consultants', 'Chartered Accountants (CA) & Audit Firms',
        'Mutual Fund & Wealth Management Advisors'
      ],
      default: [
        'Health, Life & Auto Insurance Brokers', 'Commercial & Liability Insurance Agencies', 'Mortgage Brokers & Home Loan Lenders',
        'Business Finance & Commercial Loan Advisors', 'Tax Preparation & Accounting Firms', 'Wealth Management & Financial Planners'
      ]
    })
  },
  {
    key: 'warehousing_cold_chain_3pl',
    label: 'Warehouses, Cold Storage, 3PL & Freight Logistics',
    matchRe: /^(?:warehouses?|warehousing|cold\s*stor(?:age|e)s?|cold\s*chain|3pl|fulfil?lment(?:\s*cent(?:er|re)s?)?|self\s*stor(?:age|e)s?)$/i,
    strictFilterRe: /(warehouse|warehousing|cold\s*stor|cold\s*chain|refrigerat\w*\s*stor|3pl|fulfil?lment|distribution\s*cent|freight|cargo|forwarding|customs|clearing|container|logistics|self[\s-]*stor|locker|lager)/i,
    rejectRe: /(clothing\s*warehouse\s*sale|tile\s*warehouse\s*retail|furniture\s*store|hospital|clinic)/i,
    subcategoriesByCountry: expandCountries({
      IN: [
        '3PL & E-Commerce Fulfillment Warehouses', 'Cold Storage & Agro Cold Chain Units', 'Freight Forwarders & Customs Clearing Agents (CHA)',
        'Industrial Godowns & Bonded Warehouses', 'Surface Transport, Fleet & Container Operators', 'Express Courier, Parcel & Air Cargo Hubs',
        'Self Storage & Household Locker Facilities'
      ],
      default: [
        '3PL & E-Commerce Fulfillment Centers', 'Cold Storage & Refrigerated Warehouses', 'Freight Forwarders & Customs Brokers',
        'Industrial Warehousing & Distribution Centers', 'Trucking, Haulage & Container Logistics', 'Self Storage & Climate-Controlled Lockers'
      ]
    })
  },
  {
    key: 'sports_academies_wellness',
    label: 'Sports Academies, Swimming, Martial Arts & Yoga Studios',
    matchRe: /^(?:sports?\s*(?:academ(?:y|ies)|clubs?|complex\w*|coaching)|swimming\s*(?:pools?|classes|academ\w*)|martial\s*arts?|cricket\s*academ\w*|badminton\s*courts?|yoga\s*studios?)$/i,
    strictFilterRe: /(sports?\s*(?:academy|academies|club|complex|arena|turf|ground|coaching)|youth\s*sports|athletic|cricket|football|badminton|tennis|pickleball|swim|aquatic|martial\s*art|karate|taekwondo|boxing|mma|jiu[\s-]*jitsu|dojo|yoga|pilates|mindfulness|dance\s*(?:academy|studio)|performing\s*arts|gymnastic|music\s*(?:academy|school)|chess)/i,
    rejectRe: /(sports\s*(?:goods|shop|store)|shoe\s*store|trophy\s*shop|hospital|clinic)/i,
    subcategoriesByCountry: expandCountries({
      IN: [
        'Cricket, Football & Box Turf Academies', 'Swimming Pools & Aquatic Coaching Centers', 'Badminton, Tennis & Pickleball Courts',
        'Yoga, Pranayama & Meditation Centers', 'Karate, Taekwondo, Boxing & MMA Academies', 'Dance, Classical Music & Chess Coaching',
        'Pilates, Gymnastics & Indoor Sports Complexes'
      ],
      default: [
        'Youth Sports & Athletic Coaching Academies', 'Indoor Swimming Pools & Swim Schools', 'Tennis, Badminton & Pickleball Clubs',
        'Yoga, Pilates & Mindfulness Studios', 'Martial Arts, Boxing & Jiu-Jitsu Dojos', 'Dance, Performing Arts & Gymnastics Studios'
      ]
    })
  },
  {
    key: 'childcare_special_education',
    label: 'Daycare, Creche, Montessori & Child Therapy Centers',
    matchRe: /^(?:daycare|day\s*care|creches?|montessori|childcare|child\s*care|special\s*education|speech\s*therapy\s*kids?|autism\s*cent(?:er|re)s?)$/i,
    strictFilterRe: /(daycare|day\s*care|creche|childcare|child\s*care|montessori|preschool|play\s*school|kindergarten|nursery|special\s*(?:education|needs)|remedial\s*education|learning\s*support|autism|speech|occupational\s*therapy|after[\s-]*school|stem\b|coding|robotics|early\s*learning|enrichment)/i,
    rejectRe: /(elder\s*care|doggy\s*daycare|pet\s*daycare|hospital\s*icu|nursing\s*home\s*adult)/i,
    subcategoriesByCountry: expandCountries({
      IN: [
        'Daycare, Creche & Infant Care Centers', 'Montessori & Early Learning Preschools', 'Autism, Speech & Occupational Therapy Centers',
        'Special Needs & Remedial Education Schools', 'After-School Care, Phonics & Abacus Centers', 'Kids Coding, Robotics & STEM Clubs'
      ],
      default: [
        'Licensed Daycare & Early Learning Centers', 'Montessori & Play-Based Preschools', 'Child Speech & Autism Therapy Centers',
        'Special Education & Learning Support Schools', 'Before & After-School Care Programs', 'Kids STEM, Coding & Enrichment Studios'
      ]
    })
  },
  {
    key: 'facility_mgmt_property_services',
    label: 'Facility Management, Deep Cleaning, Pest Control & Strata',
    matchRe: /^(?:facility\s*management|housekeeping\s*agenc(?:y|ies)|property\s*management|strata(?:\s*managers?)?|hoa\s*management|building\s*maintenance)$/i,
    strictFilterRe: /(facility\s*management|housekeeping|property\s*management|strata|body\s*corporate|\bhoa\b|maintenance|deep\s*cleaning|janitor|commercial\s*cleaning|pest\s*control|termite|facade\s*clean|water\s*tank\s*clean|stp\b|elevator\s*amc|security\s*service|concierge)/i,
    rejectRe: /(real\s*estate\s*broker\s*sales\s*only|furniture\s*store|hospital|clinic|salon)/i,
    subcategoriesByCountry: expandCountries({
      IN: [
        'Integrated Facility Management & Housekeeping', 'Commercial & Home Deep Cleaning Agencies', 'Pest Control & Anti-Termite Services',
        'Security Guard & Society Concierge Services', 'Water Tank, Sump & STP Maintenance Services', 'Apartment / RWA Property Management Firms',
        'Glass Facade Cleaning & Lift AMC Services'
      ],
      default: [
        'Commercial Facility Management & Janitorial Firms', 'Strata, HOA & Rental Property Managers', 'Commercial & Residential Deep Cleaning',
        'Licensed Pest Control & Termite Treatments', 'Building Maintenance, HVAC & Elevator AMC', 'Concierge & Commercial Security Services'
      ]
    })
  },
  {
    key: 'medical_b2b_hospital_supply',
    label: 'Medical Devices, Hospital Furniture & Lab Supply B2B',
    matchRe: /^(?:medical\s*(?:equipment|devices?|instruments?)|hospital\s*(?:furniture|equipment|supplies?)|surgical\s*(?:instruments?|equipment|wholesalers?)|lab\s*(?:equipment|reagents?)|medical\s*b2b\s*hospital\s*supply)$/i,
    strictFilterRe: /(medical\s*(?:equipment|device|supply|supplies|gas|oxygen)|hospital\s*(?:furniture|equipment|supply)|surgical\s*(?:instrument|equipment|supply|wholesal)|dental\s*equipment|diagnostic\s*reagent|lab\s*equipment|biomedical|calibration|orthopedic\s*implant|mobility\s*aid)/i,
    rejectRe: /(hospital\s*patient\s*ward|emergency\s*room|pet\s*shop|beauty\s*salon|restaurant)/i,
    subcategoriesByCountry: expandCountries({
      IN: [
        'Hospital Furniture & ICU Bed Manufacturers', 'Surgical Instruments & OT Equipment Suppliers', 'Diagnostic Reagents & Pathology Lab Suppliers',
        'Dental Chairs & Clinical Medical Equipment Suppliers', 'Medical Oxygen, Gas & Cryogenic Suppliers', 'Biomedical Calibration & Equipment Service'
      ],
      default: [
        'Hospital Furniture & Medical Equipment Suppliers', 'Surgical Instruments & Clinical Disposables', 'Diagnostic Reagents & Laboratory Equipment',
        'Dental Equipment & Imaging Dealers', 'Medical Gas, Oxygen & Respiratory Supply', 'Biomedical Calibration & Device Repair'
      ]
    })
  },
  {
    key: 'textiles_garments_manufacturing',
    label: 'Textiles, Garment Manufacturers, Uniforms & Wholesale',
    matchRe: /^(?:textiles?|garment\s*(?:manufacturers?|factories|wholesalers?|exporters?)|apparel\s*manufacturing|uniforms?|embroidery|tailors?)$/i,
    strictFilterRe: /(textile|garment|apparel\s*manufact|fashion\s*manufact|fabric|yarn|spinning|weaving|loom|handloom|silk\s*mill|saree\s*wholesal|uniform|workwear|scrubs|embroidery|dyeing|screen\s*print|tailor|bespoke\s*suit|textil)/i,
    rejectRe: /(dry\s*clean\s*only|laundry\s*only|hospital|clinic|pharmacy|hardware)/i,
    subcategoriesByCountry: expandCountries({
      IN: [
        'Garment Manufacturers & Apparel Exporters', 'Wholesale Textile, Saree & Dress Material Markets', 'Corporate Uniform, School & Workwear Suppliers',
        'Computerized Embroidery & Printing Job Work', 'Cotton Yarn, Spinning & Weaving Mills', 'Boutique Tailors & Bridal Stitching Studios',
        'Bedsheet, Towel & Cotton Textile Wholesalers'
      ],
      default: [
        'Apparel & Garment Manufacturers', 'Wholesale Textile & Fabric Suppliers', 'Corporate Uniforms, PPE & Workwear Suppliers',
        'Custom Embroidery & Screen Printing Studios', 'Bespoke Tailors & Alterations Studios', 'Linen, Upholstery & Home Textile Wholesalers'
      ]
    })
  }
];

module.exports = { EXPANDED_UMBRELLAS };
