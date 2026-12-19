'use strict';

/**
 * server/src/services/canonicalSubcategory.js
 * Resolves a lead's clean, authentic searched sub-category across all pipelines
 * (orchestrator, stateless zone-fetch, client-ingest, folderStore, CSV export)
 * so broad umbrellas (Hospitals, Colleges, Contractors, Doctors, etc.) always
 * retain which searched specialty harvested each lead.
 */

const SUBCATEGORY_HINT_RULES = [
  // Hospitals (All Specialties)
  { key: 'hospitals', re: /cardiac|heart|cardiothoracic/i, match: /cardiac|heart/i },
  { key: 'hospitals', re: /cancer|oncolog|tumor|radiotherapy|chemotherapy/i, match: /oncolog|cancer/i },
  { key: 'hospitals', re: /neuro|brain|stroke|neurosurger/i, match: /neuro|brain/i },
  { key: 'hospitals', re: /ortho|joint\s*replacement|bone|arthroscop|spine/i, match: /ortho|joint|spine/i },
  { key: 'hospitals', re: /maternit|obstetric|gynec|gynaec|women|delivery/i, match: /maternit|gynec|women/i },
  { key: 'hospitals', re: /fertilit|\bivf\b|reproductive|test\s*tube/i, match: /fertilit|ivf/i },
  { key: 'hospitals', re: /pediatr|paediatr|children|child\s*care|neonat|nicu/i, match: /pediatr|paediatr|children/i },
  { key: 'hospitals', re: /\beye\b|netralay|ophthalm|vision|cataract|lasik|retina/i, match: /eye|ophthalm/i },
  { key: 'hospitals', re: /dental|maxillofacial|oral\s*surgery|craniofacial/i, match: /dental|maxillofacial/i },
  { key: 'hospitals', re: /\bent\b|ear\s*nose\s*throat|cochlear/i, match: /\bent\b|ear/i },
  { key: 'hospitals', re: /gastro|liver|hepatolog|digestive/i, match: /gastro|liver|digestive/i },
  { key: 'hospitals', re: /urolog|nephrol|kidney|renal|dialysis/i, match: /urolog|nephrol|kidney|renal/i },
  { key: 'hospitals', re: /pulmonol|chest|respirat|tb\s*hospital|tuberculosis/i, match: /pulmonol|chest/i },
  { key: 'hospitals', re: /dermatol|skin|vitiligo|laser\s*surgery/i, match: /dermatol|skin/i },
  { key: 'hospitals', re: /plastic|burn|reconstruct|cosmetic\s*surgery/i, match: /plastic|burn|cosmetic/i },
  { key: 'hospitals', re: /psychiatr|mental\s*health|de[\s-]*addiction|behavioral/i, match: /psychiatr|mental/i },
  { key: 'hospitals', re: /bariatric|obesity|metabolic/i, match: /bariatric|obesity/i },
  { key: 'hospitals', re: /vascular|varicose|diabetic\s*foot/i, match: /vascular|foot/i },
  { key: 'hospitals', re: /diabet|endocrin|thyroid/i, match: /diabet|endocrin/i },
  { key: 'hospitals', re: /rheumat|arthritis|transplant|hematolog/i, match: /transplant|rheumat|hematolog/i },
  { key: 'hospitals', re: /trauma|emergency|critical\s*care|\bicu\b|acute\s*care/i, match: /trauma|emergency|acute/i },
  { key: 'hospitals', re: /sports\s*injury|rehab|geriatric|palliative|hospice/i, match: /rehab|geriatric|hospice|sports/i },
  { key: 'hospitals', re: /ayurved|homeopath|siddha|unani|naturopath/i, match: /ayurved|homeopath/i },
  { key: 'hospitals', re: /medical\s*college|teaching|aiims|institute\s*of\s*medical/i, match: /teaching|college|academic/i },
  { key: 'hospitals', re: /govt|government|district\s*hospital|civil\s*hospital|esi\b|cghs|railway|military|cantonment|\bnhs\b|public\s*hospital|veterans/i, match: /government|govt|nhs|public|veterans|trust/i },
  { key: 'hospitals', re: /charit|mission|trust\s*hospital|seva/i, match: /charit|trust|mission/i },
  { key: 'hospitals', re: /super\s*special/i, match: /super[\s-]*special/i },
  { key: 'hospitals', re: /multi[\s-]*special/i, match: /multi[\s-]*special/i },
  { key: 'hospitals', re: /nursing\s*home|polyclinic|general\s*hospital/i, match: /nursing\s*home|general\s*hospital/i },
  // Colleges (strict order: Pharmacy/Nursing/Paramedical/Jr College BEFORE Degree/Universities!)
  { key: 'colleges', re: /\b(?:pharm(?:acy|aceutical|acology)?|b\.?\s*pharm|m\.?\s*pharm|d\.?\s*pharm|pharm\.?\s*d|clpt)\b/i, match: /pharmacy/i },
  { key: 'colleges', re: /\b(?:nursing|b\.?\s*sc\.?\s*nursing|gnm|anm)\b/i, match: /nursing/i },
  { key: 'colleges', re: /\b(?:paramedical|physiotherapy|\bbpt\b|allied\s*health|optometry|mlt)\b/i, match: /paramedical|allied/i },
  { key: 'colleges', re: /\b(?:ayush|bams|bhms|bums|ayurved\w*|homeopath\w*|naturopath\w*)\b/i, match: /ayush/i },
  { key: 'colleges', re: /\b(?:dental\s*college|\bbds\b|\bmds\b|dentistry)\b/i, match: /dental/i },
  { key: 'colleges', re: /\b(?:mbbs|medical\s*college|aiims)\b/i, match: /medical/i },
  { key: 'colleges', re: /\b(?:b\.?\s*tech|m\.?\s*tech|engineering|\biit\b|\bnit\b|\biiit\b|institute\s*of\s*technology|engg\.?\s*college)\b/i, match: /engineering/i },
  { key: 'colleges', re: /\b(?:intermediate|pu\s*college|pre[\s-]*university|junior\s*college|jr\.?\s*college|\bpuc\b|inter\s*college|sixth\s*form|fyjc|syjc|vhse|\+2)\b/i, match: /intermediate|junior|sixth\s*form|community/i },
  { key: 'colleges', re: /\b(?:polytechnic|diploma)\b/i, match: /polytechnic|tafe|further\s*education/i },
  { key: 'colleges', re: /\b(?:iti|itc|industrial\s*training|vocational|skill\s*development)\b/i, match: /\biti\b|vocational|career|tafe|fe\s*college/i },
  { key: 'colleges', re: /\b(?:mba|pgdm|business\s*school|management)\b/i, match: /mba|business/i },
  { key: 'colleges', re: /\b(?:law|llb|llm|nlu|legal)\b/i, match: /\blaw\b/i },
  { key: 'colleges', re: /\b(?:b\.?\s*ed|m\.?\s*ed|d\.?\s*el\.?\s*ed|diet|teacher\s*training|college\s*of\s*education)\b/i, match: /teacher|b\.?ed/i },
  { key: 'colleges', re: /\b(?:agricult\w*|veterinary|horticult\w*|dairy|fisheries)\b/i, match: /agricult|veterinary/i },
  { key: 'colleges', re: /\b(?:architect\w*|b\.?\s*arch|fashion|nift|nid|design|fine\s*arts|hotel\s*management|aviation|maritime)\b/i, match: /architecture|design|fashion|hotel|aviation/i },
  { key: 'colleges', re: /\b(?:government|govt\.?)\s+(?:degree|arts|science|commerce|college|women)\b/i, match: /government\s*degree/i },
  { key: 'colleges', re: /\b(?:degree\s*college|arts.*science|commerce|mahavidyalaya|b\.?\s*sc|b\.?\s*com|bba|bca|women'?s\s*college)\b/i, match: /degree\s*colleges?|liberal\s*arts/i },
  { key: 'colleges', re: /\b(?:university|universities|deemed|vidyapeeth)\b/i, match: /universit/i },
  // Electricians / Trades
  { key: 'electrical_trades', re: /motor\s*winding|armature|rewinding/i, match: /motor\s*rewinding|industrial/i },
  { key: 'electrical_trades', re: /panel|mcb|switchboard|db\s*box|3[\s-]*phase|commercial/i, match: /panel|switchboard|commercial/i },
  { key: 'electrical_trades', re: /ev\s*charger|solar|inverter/i, match: /ev\s*charger|installer/i },
  { key: 'electrical_trades', re: /house\s*wiring|rewiring|residential|domestic/i, match: /house\s*wiring|residential|domestic/i },
  { key: 'electrical_trades', re: /contractor/i, match: /electrical\s*contractor/i },
  // Dental (Clinics, Specialty Hospitals & Practitioners)
  { key: 'dental', re: /orthodont|braces|aligner|invisalign/i, match: /orthodont|braces/i },
  { key: 'dental', re: /implant|root\s*canal|endodont|rct\b/i, match: /implant|root\s*canal|endodont/i },
  { key: 'dental', re: /pediatric\s*dent|paediatric\s*dent|kids\s*dent|children.{0,12}dent/i, match: /pediatric|kids|child/i },
  { key: 'dental', re: /oral.*maxillofacial|maxillofacial|oral\s*surg/i, match: /oral|maxillofacial/i },
  { key: 'dental', re: /periodont|prosthodont|gum\s*care|denture|veneer|smile\s*design|cosmetic\s*dent/i, match: /periodont|prosthodont|cosmetic|smile/i },
  { key: 'dental', re: /multi[\s-]*special\w*\s*dental|dental\s*hospital/i, match: /dental\s*hospital|multi[\s-]*special/i },
  { key: 'dental', re: /dental\s*clinic|dental\s*care|dental\s*studio|dental\s*centre|dental\s*center/i, match: /dental\s*clinic|dental\s*care/i },
  { key: 'dental', re: /\bdentist\b|\bdr\.?\s+/i, match: /dentist/i },
  // Doctors & Medical Practitioners (All Specialties)
  { key: 'doctors', re: /cardiolog|heart\s*specialist/i, match: /cardio|heart/i },
  { key: 'doctors', re: /orthoped|orthopaed|bone\s*specialist|joint|spine/i, match: /ortho|bone|joint|spine/i },
  { key: 'doctors', re: /dermatol|skin\s*specialist|tricholog|hair\s*specialist/i, match: /dermat|skin|hair/i },
  { key: 'doctors', re: /pediatr|paediatr|child\s*specialist|neonat/i, match: /pediatr|paediatr|child/i },
  { key: 'doctors', re: /gynec|gynaec|obstetric|maternity|ivf|fertility/i, match: /gynec|gynaec|obstet|matern|fertility/i },
  { key: 'doctors', re: /neurolog|neurosurg|brain\s*specialist/i, match: /neuro|brain/i },
  { key: 'doctors', re: /\bent\b|otolaryng|ear\s*nose\s*throat/i, match: /\bent\b|ear|otolaryng/i },
  { key: 'doctors', re: /ophthalm|eye\s*specialist|retina|cataract/i, match: /ophthalm|eye/i },
  { key: 'doctors', re: /urolog|nephrol|kidney/i, match: /urolog|nephrol|kidney/i },
  { key: 'doctors', re: /psychiatr|psycholog|mental\s*health|therapist/i, match: /psych|mental/i },
  { key: 'doctors', re: /gastro|hepatolog|liver/i, match: /gastro|liver/i },
  { key: 'doctors', re: /pulmonol|chest\s*specialist|respirat/i, match: /pulmon|chest|respirat/i },
  { key: 'doctors', re: /diabet|endocrin|thyroid/i, match: /diabet|endocrin/i },
  { key: 'doctors', re: /general\s*physician|\bgp\b|family\s*doctor|internal\s*medicine/i, match: /general|physician|family/i },
  // Schools & Coaching
  { key: 'schools', re: /preschool|pre[\s-]*school|montessori|playschool|play\s*school|kindergarten|nursery|daycare/i, match: /preschool|montessori|kindergarten|nursery|early/i },
  { key: 'schools', re: /coaching|tuition|neet|jee|iit[\s-]*jee|upsc|cat\s*coach|ielts|academy/i, match: /coaching|tuition|academy|test\s*prep/i },
  { key: 'schools', re: /\bib\b|igcse|cambridge|international\s*school/i, match: /\bib\b|igcse|international|cambridge/i },
  { key: 'schools', re: /\bicse\b|\bisc\b/i, match: /icse|isc/i },
  { key: 'schools', re: /\bcbse\b|kendriya|navodaya/i, match: /cbse|central/i },
  { key: 'schools', re: /boarding|residential\s*school|gurukul/i, match: /boarding|residential/i },
  { key: 'schools', re: /primary|elementary/i, match: /primary|elementary/i },
  { key: 'schools', re: /high\s*school|secondary|k[\s-]*12|convent|grammar|public\s*school/i, match: /high|secondary|grammar|public|convent|k[\s-]*12/i },
  // Home & Local Trades
  { key: 'plumbers', re: /drain|sewer|unblock|jetting|clog/i, match: /drain|sewer/i },
  { key: 'plumbers', re: /water\s*heater|geyser|boiler|gas\s*fit/i, match: /heater|boiler|geyser|gas/i },
  { key: 'plumbers', re: /leak|pipe|sanitary|bathroom|borewell|motor\s*pump/i, match: /leak|pipe|sanitary|bath|pump/i },
  { key: 'plumbers', re: /emergency|24\s*[x\/]\s*7|commercial/i, match: /emergency|commercial/i },
  { key: 'ac_hvac', re: /duct|vrf|vrv|chiller|central\s*ac|hvac|commercial/i, match: /duct|vrf|chiller|commercial|hvac/i },
  { key: 'ac_hvac', re: /amc|gas\s*refill|install|service|repair/i, match: /install|service|repair|amc/i },
  { key: 'painters', re: /waterproof|damp|exterior|texture|stencil|epoxy|wood\s*polish|spray/i, match: /waterproof|exterior|texture|epoxy|polish/i },
  { key: 'painters', re: /commercial|industrial|interior|residential|house\s*paint/i, match: /commercial|interior|residential/i },
  { key: 'carpenters', re: /modular\s*kitchen|wardrobe|cabinet|furniture|door|window|wood\s*work|interior/i, match: /kitchen|wardrobe|cabinet|furniture|interior/i },
  { key: 'pest_control', re: /termite|anti[\s-]*termite|bed\s*bug|cockroach|rodent|rat|mosquito|fumig|sanitiz/i, match: /termite|bed\s*bug|rodent|fumig|commercial|residential/i },
  { key: 'cleaning', re: /deep\s*clean|sofa|carpet|water\s*tank|housekeep|facade|office\s*clean|commercial\s*clean|janitor/i, match: /deep|sofa|carpet|tank|office|commercial|housekeep/i },
  { key: 'contractors', re: /civil|building|turnkey|renovat|remodel|interior|roof|waterproof|demolit|excavat|road|structural|builder|tradie/i, match: /civil|building|renovat|interior|roof|turnkey|builder|tradie/i },
  // B2B & Professional Services
  { key: 'lawyers', re: /corporate|m&a|startup|commercial\s*law|business\s*law/i, match: /corporate|commercial|business/i },
  { key: 'lawyers', re: /criminal|bail|defense|defence/i, match: /criminal/i },
  { key: 'lawyers', re: /family|divorce|matrimon|custody/i, match: /family|divorce/i },
  { key: 'lawyers', re: /property|real\s*estate|land|conveyanc|rera/i, match: /property|real\s*estate|conveyanc/i },
  { key: 'lawyers', re: /\bip\b|patent|trademark|copyright|intellectual/i, match: /\bip\b|patent|trademark/i },
  { key: 'lawyers', re: /immigrat|visa|citizenship/i, match: /immigrat|visa/i },
  { key: 'lawyers', re: /tax|gst|litigat|high\s*court|civil|solicitor|barrister|advocate/i, match: /tax|civil|solicitor|advocate|litigat/i },
  { key: 'accountants', re: /audit|assurance|forensic/i, match: /audit/i },
  { key: 'accountants', re: /gst|vat|tds|income\s*tax|tax\s*consult|tax\s*advis|\bcpa\b/i, match: /tax|gst|vat|cpa/i },
  { key: 'accountants', re: /bookkeep|payroll|accounting|company\s*secretar|free\s*zone|chartered\s*accountant|\bca\b/i, match: /bookkeep|payroll|chartered|free\s*zone|account/i },
  { key: 'software_it', re: /cyber|security|infosec|pentest|soc\b/i, match: /cyber|security/i },
  { key: 'software_it', re: /seo|digital\s*marketing|ppc|social\s*media\s*agency|ads\s*agency/i, match: /seo|digital\s*marketing|marketing/i },
  { key: 'software_it', re: /mobile\s*app|android|ios|flutter|react\s*native/i, match: /mobile|app/i },
  { key: 'software_it', re: /web\s*design|web\s*dev|ecommerce|shopify|wordpress|ui\s*\/?\s*ux/i, match: /web|design|ecommerce/i },
  { key: 'software_it', re: /\bai\b|machine\s*learning|data|cloud|aws|azure|erp|crm|saas|devops/i, match: /ai|data|cloud|saas|erp/i },
  { key: 'real_estate', re: /builder|developer|construction|infra|township|villa/i, match: /builder|developer|villa/i },
  { key: 'real_estate', re: /commercial|office\s*space|warehouse|industrial|retail\s*lease/i, match: /commercial|office|industrial/i },
  { key: 'real_estate', re: /property\s*manage|rental|letting|strata/i, match: /property\s*manage|rental|letting/i },
  { key: 'real_estate', re: /broker|realtor|estate\s*agent|consultant|agency|advisor|plots|flats|apartments/i, match: /broker|realtor|agent|residential|consult/i },
  // Hospitality, Retail & Events
  { key: 'restaurants', re: /bar\s*(?:&|and)\s*restaurant|resto[\s-]*bar|gastropub|permit\s*room/i, match: /bar|resto|gastropub|permit/i },
  { key: 'restaurants', re: /cafe|coffee|bistro|tea\s*house|roaster/i, match: /cafe|coffee/i },
  { key: 'restaurants', re: /baker|pastry|cake|dessert|patisserie|ice\s*cream/i, match: /baker|cake|dessert/i },
  { key: 'restaurants', re: /cloud\s*kitchen|delivery|takeaway|fast\s*food|burger|pizza|tiffin/i, match: /fast\s*food|cloud|delivery|pizza/i },
  { key: 'restaurants', re: /fine\s*din|luxury|rooftop|lounge|bar|pub|brewery/i, match: /fine|lounge|bar|pub/i },
  { key: 'restaurants', re: /biryani|south\s*indian|north\s*indian|chinese|italian|family\s*rest|veg\b|seafood|buffet|multi[\s-]*cuisine/i, match: /biryani|indian|multi|family|veg|cuisine/i },
  { key: 'bars_pubs_nightlife', re: /microbrewer|brewpub|brewery|taproom|craft\s*beer/i, match: /brewer|taproom|craft/i },
  { key: 'bars_pubs_nightlife', re: /sports\s*bar|pool\s*lounge|screening/i, match: /sports\s*bar|pool/i },
  { key: 'bars_pubs_nightlife', re: /cocktail|speakeasy|rooftop|sky\s*bar/i, match: /cocktail|speakeasy|rooftop|sky/i },
  { key: 'bars_pubs_nightlife', re: /wine\s*bar|tasting\s*room|gin\s*bar/i, match: /wine|tasting|gin/i },
  { key: 'bars_pubs_nightlife', re: /night\s*club|dj\s*club|live\s*music|supper\s*club/i, match: /nightclub|dj|live\s*music|supper/i },
  { key: 'bars_pubs_nightlife', re: /gastropub|resto[\s-]*bar|bar\s*(?:&|and)\s*(?:grill|restaurant)|pub|tavern/i, match: /resto|gastropub|bar\s*&|pub|tavern/i },
  { key: 'hotels', re: /resort|spa\s*resort|beach\s*resort|eco\s*resort/i, match: /resort/i },
  { key: 'hotels', re: /homestay|home\s*stay|villa|guest\s*house|bed\s*&\s*breakfast|b&b/i, match: /homestay|villa|guest/i },
  { key: 'hotels', re: /hostel|pg\b|dorm|backpacker/i, match: /hostel|pg/i },
  { key: 'hotels', re: /5[\s-]*star|4[\s-]*star|luxury|boutique|heritage|business\s*hotel/i, match: /luxury|boutique|heritage|business/i },
  { key: 'hotels', re: /budget|lodge|inn|motel|oyo|service\s*apartment/i, match: /budget|lodge|inn|apartment/i },
  { key: 'photographers', re: /wedding|bridal|pre[\s-]*wedding|candid/i, match: /wedding|bridal|candid/i },
  { key: 'photographers', re: /drone|aerial|videograph|cinema|film|event/i, match: /drone|video|event|cinema/i },
  { key: 'photographers', re: /product|commercial|fashion|portrait|maternity|baby|newborn|studio/i, match: /product|commercial|fashion|portrait|studio|baby/i },
  { key: 'salons', re: /bridal|makeup|make[\s-]*up|mehendi|henna/i, match: /bridal|makeup/i },
  { key: 'salons', re: /spa|massage|wellness|ayurved\w*\s*spa/i, match: /spa|massage|wellness/i },
  { key: 'salons', re: /laser|aesthetic|skin\s*clinic|hair\s*transplant|derma/i, match: /aesthetic|skin|laser/i },
  { key: 'salons', re: /barber|men'?s\s*salon|grooming|unisex|beauty\s*parlour|hair\s*salon|nail/i, match: /unisex|barber|beauty|hair|nail/i },
  { key: 'automotive', re: /two[\s-]*wheeler|bike|motorcycle|scooter|ebike|ev\b/i, match: /two[\s-]*wheeler|bike|motor/i },
  { key: 'automotive', re: /spare\s*part|accessori|tyre|tire|battery|alloy/i, match: /spare|part|tyre|tire|battery|accessori/i },
  { key: 'automotive', re: /detailing|ceramic|ppf|car\s*wash|wrapping|tinting/i, match: /detailing|wash|ceramic|wrap/i },
  { key: 'automotive', re: /dealer|showroom|used\s*car|pre[\s-]*owned/i, match: /dealer|showroom|used/i },
  { key: 'automotive', re: /service\s*cent|garage|mechanic|repair|workshop|denting|painting|auto\s*electr/i, match: /service|garage|repair|workshop/i }
];

const GENERIC_BARE_SUB_RE = /^(?:hospital|hospitals|clinic|clinics|doctor|doctors|college|colleges|school|schools|contractor|contractors|electrician|electricians|plumber|plumbers|painter|painters|restaurant|restaurants|hotel|hotels|businesses|general|establishment)$/i;

function resolveCanonicalSubcategory(targetLead, spec, qClean, mSub = '') {
  if (!targetLead) return String(qClean || '');
  if (spec?.expansionMode === 'leaf') return String(qClean || mSub || '');

  let current = String(mSub || targetLead.matchedSubcategory || targetLead.subcategory || '').trim();
  if (/^\d{1,2}\s+(?:emergency\s*hospitals?|specialit(?:y|ies)|hours?)$/i.test(current)) {
    current = /^7\s+emergency/i.test(current) ? '24x7 Emergency Hospitals' : '';
  }
  if (spec?.key === 'hospitals' && /^dental$/i.test(current)) {
    current = 'Dental, Maxillofacial & Craniofacial Hospitals';
  }
  const cleanQ = String(qClean || targetLead.query || '').trim();
  const rawCat = String(targetLead.category || targetLead.primary_type || '').split('·')[0].trim();

  const subvectors = Array.isArray(spec?.subvectors) ? spec.subvectors : [];
  const nameOnly = String(targetLead.name || '').toLowerCase();
  const nameCat = `${nameOnly} ${rawCat}`.toLowerCase();

  // If the incoming searched label is contradicted by an explicit specialty in the business name
  // (e.g., "B.H Hindu Girls jr College" or "Vignan Pharmacy College" returned under a "University" query),
  // prefer the lead's authentic specialty from SUBCATEGORY_HINT_RULES.
  if (current && subvectors.length > 0 && !GENERIC_BARE_SUB_RE.test(current)) {
    const matchedRule = SUBCATEGORY_HINT_RULES.find((rule) => rule.key === spec?.key && rule.re.test(nameOnly))
      || SUBCATEGORY_HINT_RULES.find((rule) => rule.key === spec?.key && rule.re.test(nameCat));
    if (matchedRule && !matchedRule.match.test(current)) {
      const currentRule = SUBCATEGORY_HINT_RULES.find((rule) => rule.key === spec?.key && rule.match.test(current));
      const currentConfirmedByName = currentRule ? currentRule.re.test(nameOnly) : false;
      if (!currentConfirmedByName) {
        const overrideHit = subvectors.find((s) => matchedRule.match.test(s));
        if (overrideHit) return overrideHit;
      }
    }
  }

  // Preserve explicit searched subvector when it is already a distinct searched specialty
  if (
    current
    && !GENERIC_BARE_SUB_RE.test(current)
    && current.toLowerCase() !== cleanQ.toLowerCase()
    && current.toLowerCase() !== String(spec?.key || '').toLowerCase()
    && current.toLowerCase() !== rawCat.toLowerCase()
    && !/photographers?,\s*studios?\s*&\s*videographers?/i.test(current)
  ) {
    return current;
  }

  if (subvectors.length === 0) return current || rawCat || cleanQ;

  const combined = `${targetLead.name || ''} ${rawCat} ${current}`.toLowerCase();

  if (spec?.key === 'schools') {
    if (/cbse|icse|ib\b|international|cambridge/i.test(combined)) {
      return subvectors.find((s) => /cbse|international/i.test(s)) || subvectors[0];
    }
    if (/primary|elementary/i.test(combined)) {
      return subvectors.find((s) => /primary|elementary/i.test(s)) || subvectors[0];
    }
    if (/high\s*school|secondary|higher\s*secondary/i.test(combined)) {
      return subvectors.find((s) => /high|secondary/i.test(s)) || subvectors[0];
    }
    if (/convent|residential|public\s*school|grammar/i.test(combined)) {
      return subvectors.find((s) => /grammar|public|convent/i.test(s)) || subvectors[0];
    }
    return subvectors[0];
  }

  for (const rule of SUBCATEGORY_HINT_RULES) {
    if (rule.key === spec?.key && rule.re.test(combined)) {
      const hit = subvectors.find((s) => rule.match.test(s));
      if (hit) return hit;
    }
  }

  for (const sv of subvectors) {
    const svTokens = sv.toLowerCase().split(/\s*&\s*|\s+/).filter((t) => t.length > 3 && !/^(?:hospitals?|colleges?|schools?|clinics?|services?|stores?|shops?|centers?|centres?)$/i.test(t));
    if (svTokens.some((t) => combined.includes(t))) return sv;
  }

  if (rawCat && !GENERIC_BARE_SUB_RE.test(rawCat) && rawCat.toLowerCase() !== cleanQ.toLowerCase()) {
    return rawCat;
  }
  if (spec?.key === 'colleges') {
    return subvectors.find((s) => /degree\s*colleges?\s*\(/i.test(s)) || 'Degree & General Colleges';
  }
  return subvectors[0] || current || cleanQ;
}

module.exports = { resolveCanonicalSubcategory, SUBCATEGORY_HINT_RULES };
