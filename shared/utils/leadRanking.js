/**
 * shared/utils/leadRanking.js
 * Unified "Best-of-the-Best" Lead Ranking Comparator across Live Cockpit,
 * Folders Preview, Admin Vault, and Streaming 30-Column CSV Exports.
 */

export function computeBestLeadRank(lead = {}) {
  if (!lead || typeof lead !== 'object') return 0;
  const hasMob = Boolean(lead.mobilePhone || lead.isMobile);
  const hasPhone = Boolean(hasMob || lead.phone || lead.landlinePhone);
  const hasWa = Boolean(lead.whatsappLink || lead.whatsappUrl || lead.whatsappAvailable || hasMob);
  const emailList = Array.isArray(lead.emails) ? lead.emails.filter(Boolean) : [];
  const hasEmail = Boolean(lead.email || emailList.length > 0);
  const hasWeb = Boolean(lead.website || lead.url);
  const socialKeys = ['instagram', 'facebook', 'linkedin', 'youtube', 'twitter', 'tiktok', 'threads'];
  let socialCount = 0;
  for (const k of socialKeys) {
    if (lead[k]) socialCount += 1;
  }
  const hasDm = Boolean(lead.decisionMaker?.name || lead.proprietor || lead.owner || lead.registrationId);
  const hasAddr = Boolean(lead.address || lead.pincode || lead.postalCode);
  const baseQuality = Number(lead.quality_score ?? lead.qualityScore ?? 0);
  const rating = Number(lead.rating ?? lead.totalScore ?? 0);
  const reviews = Number(lead.reviewsCount ?? lead.reviews ?? lead.reviewCount ?? lead.user_ratings_total ?? 0);

  return (
    baseQuality * 2 +
    (hasMob ? 140 : (hasPhone ? 55 : 0)) +
    (hasWa ? 35 : 0) +
    (hasEmail ? 95 + Math.min(30, Math.max(0, emailList.length - 1) * 10) : 0) +
    (hasWeb ? 65 : 0) +
    socialCount * 40 +
    (hasDm ? 45 : 0) +
    (hasAddr ? 15 : 0) +
    (rating > 0 ? rating * 12 : 0) +
    (reviews > 0 ? Math.min(45, Math.log10(reviews + 1) * 15) : 0)
  );
}

export function compareBestLeads(a, b) {
  const diff = computeBestLeadRank(b) - computeBestLeadRank(a);
  if (Math.abs(diff) > 0.001) return diff;
  const rDiff = Number(b?.rating || b?.totalScore || 0) - Number(a?.rating || a?.totalScore || 0);
  if (Math.abs(rDiff) > 0.001) return rDiff;
  const revDiff = Number(b?.reviewsCount || b?.reviews || 0) - Number(a?.reviewsCount || a?.reviews || 0);
  if (revDiff !== 0) return revDiff;
  return String(a?.name || a?.title || '').localeCompare(String(b?.name || b?.title || ''));
}

export function sortLeadsBestFirst(leads = []) {
  if (!Array.isArray(leads) || leads.length <= 1) return leads || [];
  return [...leads].sort(compareBestLeads);
}
