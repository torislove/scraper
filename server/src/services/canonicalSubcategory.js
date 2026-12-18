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
  { key: 'electrical_trades', re: /contractor/i, match: /electrical\s*contractor/i }
];

const GENERIC_BARE_SUB_RE = /^(?:hospital|hospitals|clinic|clinics|doctor|doctors|college|colleges|school|schools|contractor|contractors|electrician|electricians|plumber|plumbers|painter|painters|restaurant|restaurants|hotel|hotels|businesses|general|establishment)$/i;

function resolveCanonicalSubcategory(targetLead, spec, qClean, mSub = '') {
  if (!targetLead) return String(qClean || '');
  if (spec?.expansionMode === 'leaf') return String(qClean || mSub || '');

  let current = String(mSub || targetLead.matchedSubcategory || targetLead.subcategory || '').trim();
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
