'use strict';

/**
 * server/src/taxonomy/sectorExpansionSubs.js
 * Expanded India Regional & 5-Country Subcategories for Major Commercial Umbrellas:
 * Restaurants, Contractors, Lawyers, Financial/Banking, Real Estate, Automotive, Retail & Agriculture/Agro.
 */

const RESTAURANTS_SUBS_BY_COUNTRY = {
  IN: [
    'Family Multi-Cuisine Restaurants',
    'Bar & Restaurants, Resto-Bars & Permit Room Dining',
    'Hyderabadi Biryani, Pulao & Tandoor Houses',
    'Pure Vegetarian, Thali & Udupi Darshini Dining',
    'South Indian Tiffin, Dosa & Breakfast Centers',
    'Andhra, Chettinad & Regional Coastal Meals',
    'North Indian, Punjabi Dhaba & Mughlai Dining',
    'Pubs, Microbreweries & Rooftop Lounge Dining',
    'Cloud Kitchens, Takeaways & Shawarma / Grill Bars',
    'Cafes, Tea / Chai Bars & Fine Dining Rooftops'
  ],
  US: [
    'Steakhouses & American Bar & Grill',
    'Bar & Restaurants, Gastropubs & Craft Brewpubs',
    'Italian Trattorias, Pasta & Wood-Fired Pizzerias',
    'Mexican, Taquerias & Tex-Mex Restaurants',
    'Family Diners, Brunch & Breakfast Spots',
    'Seafood, Oyster Bars & Sushi Restaurants',
    'Southern BBQ, Smokehouses & Sports Bars',
    'Specialty Coffee Shops, Cafes & Cocktail Lounges'
  ],
  GB: [
    'Traditional British Gastropubs & Country Inns',
    'Bar & Restaurants, Brasserie Bars & Wine Bars',
    'Indian, Curry Houses & Tandoori Restaurants',
    'Fish & Chip Shops (Chippies) & Pie Houses',
    'Italian Pizzerias, Trattorias & Cocktail Bars',
    'Sunday Carvery, Steakhouses & Brasseries',
    'Artisan Cafes, Tearooms & Craft Beer Pubs'
  ],
  AU: [
    'Modern Australian Bistros & Coastal Dining',
    'Pub Bistros, Resto-Bars & RSL Dining',
    'Specialty Coffee Roasters & All-Day Brunch Cafes',
    'Craft Breweries, Beer Gardens & Small Bars',
    'Asian Fusion, Thai, Vietnamese & Ramen Houses',
    'Italian Wood-Fired Pizzerias & Steakhouses'
  ],
  AE: [
    'Arabic, Emirati & Levantine Fine Dining',
    'Licensed Resto-Bars, Hotel Bars & Rooftop Lounges',
    'Luxury Hotel & Waterfront Fine Dining',
    'Indian, Pakistani, Hyderabadi & Mandi Houses',
    'Shawarma, Charcoal Grills & Turkish Restaurants',
    'Specialty Cafes, Bakeries & Shisha Lounges'
  ],
  default: [
    'Family & Casual Dining Restaurants',
    'Bar & Restaurants, Resto-Bars & Gastropubs',
    'Fine Dining, Bistros & Rooftop Restaurants',
    'Steakhouse, BBQ & Grill Houses',
    'Cafes, Coffee Houses & Cocktail Lounges',
    'Seafood, Pizzerias & Regional Cuisines'
  ]
};

const BARS_PUBS_SUBS_BY_COUNTRY = {
  IN: [
    'Resto-Bars, Lounge Bars & Casual Dining',
    'Family Bar & Restaurant (Permit Room & Dining)',
    'Pubs, Microbreweries & Craft Beer Taprooms',
    'Cocktail Bars, Speakeasies & Rooftop Lounges',
    'Sports Bars, Pool Lounges & Live Screening Bars',
    'Wine Bars, Tasting Lounges & Bistros',
    'Nightclubs, DJ Clubs & Live Music Venues'
  ],
  US: [
    'Neighborhood Bars, Taverns & Sports Bars',
    'Bar & Grill, Resto-Bars & Gastropubs',
    'Cocktail Bars, Speakeasies & Rooftop Lounges',
    'Craft Breweries, Brewpubs & Taprooms',
    'Wine Bars, Tasting Rooms & Dive Bars',
    'Nightclubs, Dance Clubs & Live Music Lounges'
  ],
  GB: [
    'Traditional British Pubs, Inns & Taverns',
    'Gastropubs, Craft Beer Pubs & Taprooms',
    'Cocktail Bars, Wine Bars & Gin Bars',
    'Sports Bars, Pool Bars & Late-Night Bars',
    'Resto-Bars, Brasserie Bars & Microbreweries'
  ],
  AU: [
    'Pubs, Hotel Bars & Beer Gardens',
    'Craft Breweries, Taprooms & RSL / Bowls Clubs',
    'Small Bars, Wine Bars & Cocktail Lounges',
    'Resto-Bars, Modern Bistro Bars & Rooftops',
    'Sports Bars & Live Music Pubs'
  ],
  AE: [
    'Luxury Hotel Bars, Sky Bars & Rooftop Lounges',
    'Gastropubs, Sports Bars & British/Irish Pubs',
    'Beach Clubs, Marina Bars & Shisha Lounges',
    'Licensed Resto-Bars & Lounge Dining',
    'Nightclubs & Late-Night Supper Clubs'
  ],
  default: [
    'Bar & Restaurants (Resto-Bars & Gastropubs)',
    'Pubs, Taverns & Craft Breweries',
    'Cocktail Bars, Wine Bars & Rooftop Lounges',
    'Sports Bars, Nightclubs & Live Music Venues'
  ]
};

const CONTRACTORS_SUBS_BY_COUNTRY = {
  IN: [
    'Building & Civil Construction Contractors',
    'Plumbing & Sanitary Installation Contractors',
    'Electrical, Panel & Wiring Contractors',
    'Borewell Drilling & Groundwater Contractors',
    'AC, HVAC, Chiller & Ducting Contractors',
    'Waterproofing, Terrace Leak & Roofing Contractors',
    'Painting, False Ceiling, POP & Interior Contractors',
    'Welding, MS Grill, Gate & Steel Fabrication',
    'Modular Kitchen, Carpentry & UPVC Window Works',
    'Solar EPC, CCTV & Lift Maintenance Contractors'
  ],
  US: [
    'General Building & Remodeling Contractors',
    'Plumbers, Rooter & Drain Contractors',
    'Licensed Electrical & EV Charger Contractors',
    'HVAC, Furnace & AC Mechanical Contractors',
    'Roofing, Siding & Gutter Contractors',
    'Kitchen, Bath Remodeling & Custom Carpenters',
    'Concrete, Paving & Foundation Contractors',
    'Solar Panel, Painting & Drywall Contractors'
  ],
  GB: [
    'Building, Extension & Loft Conversion Contractors',
    'Gas Safe Plumbers & Central Heating Engineers',
    'NICEIC Approved Electrical Contractors',
    'Roofing, Chimney & Scaffolding Contractors',
    'Double Glazing, Windows & UPVC Fitters',
    'Carpenters, Joiners, Plasterers & Decorators'
  ],
  AU: [
    'Master Builders, Extensions & Renovation Tradies',
    'Licensed Plumbers, Gasfitters & Drainers',
    'Master Electricians & Solar CEC Installers',
    'Air Conditioning, Split System & HVAC Tradies',
    'Concreters, Excavators & Paving Contractors',
    'Roof Restorers, Carpenters, Fencing & Arborists'
  ],
  AE: [
    'MEP, HVAC & Chiller Maintenance Contractors',
    'Civil, Villa Construction & Structural Fit-Out',
    'DEWA Approved Electrical & Plumbing Contractors',
    'Interior Fit-Out, Gypsum Ceiling & Villa Renovation',
    'Aluminium, Glass Facade, Waterproofing & Pools'
  ],
  default: [
    'General Building & Civil Contractors',
    'Plumbers & Heating Engineers',
    'Licensed Electrical Contractors',
    'HVAC & Air Conditioning Contractors',
    'Roofing, Waterproofing & Painting Contractors',
    'Carpentry, Welding & Solar EPC Installers'
  ]
};

const LAWYERS_SUBS_BY_COUNTRY = {
  IN: [
    'High Court, Supreme Court & District Advocates',
    'Civil, Property Dispute & RERA Lawyers',
    'Criminal Defense & Bail Advocates',
    'Family, Divorce, Custody & Matrimonial Lawyers',
    'Corporate, NCLT, Arbitration & Commercial Law Firms',
    'Tax, GST & Customs Tribunal Advocates',
    'MACT Motor Accident, Consumer Court & Labour Lawyers',
    'Intellectual Property (Trademark / Patent) & Cyber Law Firms'
  ],
  US: [
    'Personal Injury, Auto Accident & Medical Malpractice Attorneys',
    'Corporate, M&A & Business Formation Law Firms',
    'Family Law, Divorce & Child Custody Attorneys',
    'Criminal Defense, DUI & White-Collar Lawyers',
    'Real Estate, Zoning & Title Attorneys',
    'Estate Planning, Probate & Trust Lawyers',
    'Immigration, Bankruptcy & Employment Attorneys'
  ],
  GB: [
    'Solicitors, Barristers & Full-Service Law Firms',
    'Conveyancing & Residential Property Solicitors',
    'Family, Matrimonial & Probate Solicitors',
    'Corporate, Commercial & Employment Law Firms',
    'Immigration, Personal Injury & Litigation Solicitors'
  ],
  AU: [
    'Solicitors, Barristers & Legal Practices',
    'Conveyancing & Property Law Firms',
    'Family, Divorce & Wills / Probate Lawyers',
    'Commercial, Corporate & Workplace Lawyers',
    'Criminal Defense, Personal Injury & Migration Agents'
  ],
  AE: [
    'UAE Advocates & Legal Consultants',
    'DIFC & ADGM Corporate, M&A & Banking Law Firms',
    'Dubai Real Estate, RERA & Tenancy Lawyers',
    'Commercial Arbitration, Labour & Maritime Lawyers',
    'Family, Inheritance & Personal Status Legal Counsel'
  ],
  default: [
    'Civil & Litigation Law Firms',
    'Corporate & Commercial Lawyers',
    'Real Estate, Property & Conveyancing Lawyers',
    'Family, Divorce & Estate Lawyers',
    'Criminal Defense & Immigration Attorneys'
  ]
};

const FINANCIAL_SUBS_BY_COUNTRY = {
  IN: [
    'Chartered Accountants (CA) & Statutory Audit Firms',
    'GST, Income Tax (ITR) & TDS Return Consultants',
    'Company Secretary (CS), ROC & Startup Compliance Firms',
    'Wealth Management, Mutual Fund & Stock Brokers',
    'NBFCs, Gold Loan, Home Loan & Business Finance DSAs',
    'Nationalized, Private, Cooperative & Gramin Bank Branches',
    'LIC, Health & General Insurance Advisors'
  ],
  US: [
    'Certified Public Accountants (CPA) & Audit Firms',
    'IRS Enrolled Agents, Tax Prep & Bookkeeping Firms',
    'Wealth Management, CFP & Investment Advisors',
    'Commercial Mortgages, SBA Business Loans & Credit Unions',
    'Commercial & Personal Insurance Brokerages'
  ],
  GB: [
    'Chartered Accountants (ACCA / ICAEW) Firms',
    'HMRC Self-Assessment, VAT & Payroll Accountants',
    'FCA Financial Advisors & Wealth Planners',
    'Mortgage Brokers & Commercial Finance Advisors',
    'Business & Indemnity Insurance Brokers'
  ],
  AU: [
    'CPA Australia & Chartered Accountants',
    'ATO Tax Return, BAS & Bookkeeping Agents',
    'SMSF, Financial Planning & Wealth Advisors',
    'Mortgage, Asset Finance & Commercial Loan Brokers'
  ],
  AE: [
    'UAE Corporate Tax, VAT & Statutory Audit Firms',
    'Chartered Accountants & Bookkeeping Agencies',
    'PRO, AML Compliance & Freezone Financial Advisors',
    'Commercial Banking, Trade Finance & Insurance Brokers'
  ],
  default: [
    'Chartered Accountants & CPA Firms',
    'Tax, GST, VAT & Bookkeeping Services',
    'Audit, Compliance & Advisory Firms',
    'Wealth Management, Mortgage & Insurance Advisors'
  ]
};

const AUTOMOTIVE_SUBS_BY_COUNTRY = {
  IN: [
    'Authorized Car Dealerships & Brand Showrooms',
    'Multi-Brand Car Service Centers, Denting & Garages',
    'Two-Wheeler Showrooms, Bike Mechanics & Scooter Workshops',
    'Pre-Owned / Used Car & Two-Wheeler Dealers',
    'Electric Vehicle (EV) 2W / 4W Showrooms & Charging Hubs',
    'Tyre Dealers, Wheel Alignment & Battery Shops',
    'Car Detailing, PPF, Ceramic Coating & Accessories',
    'Commercial Trucks, Tractors, Auto-Rickshaws & Spares'
  ],
  US: [
    'Franchised Auto Dealerships & Pre-Owned Car Lots',
    'Independent Auto Repair, Mechanics & Diagnostics',
    'Collision Repair, Auto Body & Paint Shops',
    'Oil Change, Brake, Transmission & Smog Check Shops',
    'Tire Dealers, Alignment & Suspension Centers',
    'Auto Detailing, Tinting & Car Parts Stores'
  ],
  GB: [
    'Franchised Car Dealers & Approved Used Showrooms',
    'MOT Testing Stations, Servicing & Garages',
    'Accident & Crash Body Repair Centres',
    'Tyre Fitting, Exhaust & Clutch Centres',
    'Car Detailing, Valeting & Motor Factors Spares'
  ],
  AU: [
    'New & Used Car, 4x4 & Ute Dealerships',
    'Mechanical Workshops & Logbook Car Servicing',
    'Panel Beaters, Smash Repairs & Paint Shops',
    'Tyre, 4x4 Suspension & Roadworthy (RWC) Centres',
    'Caravans, Trailers, Auto Electrical & Detailing'
  ],
  AE: [
    'Luxury, Exotic & GCC Spec Car Dealerships',
    'Automotive Service Garages & German/Japanese Specialists',
    'Car Tinting, PPF, Ceramic Coating & Wrapping Studios',
    'Tyre, Wheel Alignment & AC Gas Repair Workshops',
    'Auto Spare Parts Trading & Export Showrooms'
  ],
  default: [
    'Authorized Car & Vehicle Dealerships',
    'Multi-Brand Car Repair & Mechanics',
    'Two-Wheeler Showrooms & Repair Workshops',
    'Auto Body, Collision & Detailing Studios',
    'Tyre, Battery & Auto Spare Parts Dealers'
  ]
};

const RETAIL_SUBS_BY_COUNTRY = {
  IN: [
    'Supermarkets, Hypermarkets & Departmental Stores',
    'Fashion, Sarees, Silk & Wedding Ethnic Showrooms',
    'Gold, Diamond, Silver & Jewellery Showrooms',
    'Electronics, Home Appliances & Kitchen Showrooms',
    'Mobile Phones, Laptops & Gadget Retail Stores',
    'Furniture, Mattress, Furnishings & Decor Showrooms',
    'Footwear, Opticals, Watches, Books & Gift Stores',
    'Shopping Malls & Multi-Brand Lifestyle Outlets'
  ],
  US: [
    'Department Stores, Supermarkets & Big-Box Retailers',
    'Apparel, Footwear & Boutique Fashion Stores',
    'Electronics, Appliance & Computer Retail Stores',
    'Furniture, Home Decor & Mattress Showrooms',
    'Jewelry, Optical & Specialty Gift Boutiques'
  ],
  GB: [
    'High Street Department Stores & Supermarkets',
    'Fashion Boutiques, Menswear & Footwear Shops',
    'Electricals, Mobile & Home Appliance Retailers',
    'Furniture, Carpet & Homeware Showrooms',
    'Jewellers, Opticians, Bookshops & Gift Shops'
  ],
  AU: [
    'Supermarkets, Shopping Centres & Department Stores',
    'Fashion, Surfwear & Footwear Boutiques',
    'Homeware, Furniture & Bedding Superstores',
    'Electronics, Tech & Outdoor Camping Retailers',
    'Fine Jewellery, Optical & Specialty Retail'
  ],
  AE: [
    'Shopping Malls, Hypermarkets & Department Stores',
    'Gold Souk, Luxury Jewellery & Watch Boutiques',
    'Abaya, Couture Fashion & Oud Perfume Boutiques',
    'Consumer Electronics, Mobile & IT Showrooms',
    'Luxury Home Furniture & Carpet Galleries'
  ],
  default: [
    'Supermarkets & Department Stores',
    'Clothing, Fashion & Footwear Stores',
    'Electronics & Home Appliance Showrooms',
    'Furniture, Home Decor & Jewellery Stores'
  ]
};

const AGRICULTURE_AGRO_SUBS_BY_COUNTRY = {
  IN: [
    'Agricultural Seeds, Fertilizers & Pesticide Dealers',
    'APMC Mandis, Grain Merchants & Commission Agents',
    'Tractors, Harvesters & Farm Machinery Showrooms',
    'Drip, Sprinkler Irrigation & Solar Pump Suppliers',
    'Modern Rice Mills, Dal Mills, Flour & Oil Mills',
    'Cold Storage Warehouses & Agro Processing Units',
    'Dairy Farms, Poultry Farms, Hatcheries & Aqua / Fisheries',
    'Plant Nurseries, Greenhouse & Polyhouse Suppliers'
  ],
  US: [
    'Farm Supply, Seed, Feed & Fertilizer Dealers',
    'Tractor, Combine Harvester & Ag Equipment Dealers',
    'Grain Elevators, Co-ops & Agricultural Commodities',
    'Irrigation Systems, Greenhouses & Plant Nurseries',
    'Livestock, Dairy, Poultry & Orchard Operations'
  ],
  GB: [
    'Agricultural Merchants, Seed & Feed Suppliers',
    'Tractor, Farm Machinery & Rural Equipment Dealers',
    'Livestock Markets, Dairy & Arable Farms',
    'Horticultural Nurseries, Greenhouses & Estate Supplies'
  ],
  AU: [
    'Rural Merchandise, Ag Supplies & Stockfeed Stores',
    'Tractor, Harvester & Broadacre Machinery Dealers',
    'Irrigation, Bore Pump & Fencing Agricultural Suppliers',
    'Grain Silos, Livestock Saleyards & Horticulture Nurseries'
  ],
  AE: [
    'Hydroponic, Vertical Farming & Greenhouse Suppliers',
    'Agricultural Fertilizers, Dates & Irrigation Trading',
    'Dairy, Poultry Farms & Veterinary Feed Suppliers',
    'Landscaping Plant Nurseries & Farm Equipment Dealers'
  ],
  default: [
    'Seeds, Fertilizers & Agricultural Supply Dealers',
    'Tractors & Farm Machinery Dealerships',
    'Agro Processing, Grain Mills & Cold Storage',
    'Irrigation Systems, Dairy, Poultry & Plant Nurseries'
  ]
};

module.exports = {
  RESTAURANTS_SUBS_BY_COUNTRY,
  BARS_PUBS_SUBS_BY_COUNTRY,
  CONTRACTORS_SUBS_BY_COUNTRY,
  LAWYERS_SUBS_BY_COUNTRY,
  FINANCIAL_SUBS_BY_COUNTRY,
  AUTOMOTIVE_SUBS_BY_COUNTRY,
  RETAIL_SUBS_BY_COUNTRY,
  AGRICULTURE_AGRO_SUBS_BY_COUNTRY
};
