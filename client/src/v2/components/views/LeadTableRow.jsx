import React, { memo } from 'react';
import {
  CheckCircle2, AlertCircle, MapPin, Smartphone, Copy, Phone, Globe2, Star, GripVertical, Mail, ExternalLink, Briefcase, ShoppingBag, ArrowUpRight
} from 'lucide-react';
import { cx } from '../../uiFormatters';
import { VendorAvatar } from '../cards/MetricCard';
import { qualityOf, calculateHaversineKm, countSocialProfiles } from '../../utils/leadHelpers';
import { getAllDisplayPhones, resolveLeadCountry } from '../../../utils/phoneClassify';
import { safeStr, safeLeadId } from '../../utils/safeTypes';
import { getLeadDisplayTaxonomy } from '@shared/data/leadDisplayTaxonomy';
import { Social3DIcon, VendorSocialPills } from '../icons/Social3DIcons';

function LeadTableRow({
  vendor,
  selected,
  selectedIds,
  onToggleSelect,
  onClick,
  onCopyPhone,
  originLat,
  originLng,
  country = 'IN',
  query = '',
  isFresh = false,
  isPhonePop = false,
  isLiveHunting = false
}) {
  const rowKey = safeLeadId(vendor);
  const quality = qualityOf(vendor);
  const vLat = vendor.latitude ?? vendor.lat;
  const vLng = vendor.longitude ?? vendor.lng;
  const distKm = calculateHaversineKm(originLat, originLng, vLat, vLng);
  const locality = vendor.city || vendor.village || vendor.district || '';
  const rawAddress =
    vendor.address ||
    vendor.formattedAddress ||
    vendor.street ||
    [vendor.locality, locality, vendor.state].filter(Boolean).join(', ') ||
    'Address listed';

  const leadAddress = safeStr(rawAddress)
    .split(',')
    .map((p) => p.trim())
    .filter((p, idx, arr) => p && arr.indexOf(p) === idx)
    .join(', ');
  const cleanTitle = safeStr(vendor.name || vendor.title) || safeStr(vendor.category) || 'Business Establishment';
  const effectiveCc = resolveLeadCountry(vendor, country);
  const displayTaxonomy = getLeadDisplayTaxonomy(vendor, query, effectiveCc);
  const dual = getAllDisplayPhones(vendor, effectiveCc);
  const hasAnyPhone = Boolean(dual.mobile || dual.landline);
  const socialCount = vendor?._socialCount ?? countSocialProfiles(vendor);
  const isStore = String(displayTaxonomy.intentType || vendor.businessModel || '').toLowerCase().includes('store');
  const isHealth = String(displayTaxonomy.intentType || vendor.businessModel || '').toLowerCase().includes('health');
  const rawSubcategory = safeStr(displayTaxonomy.subcategory);
  const rawCategory = safeStr(displayTaxonomy.category || vendor.category || vendor.primary_type);
  const cleanSubcategory = rawSubcategory.split('·')[0].trim();
  const cleanCategory = rawCategory.split('·')[0].trim() || 'Business';
  const showDistinctCat = Boolean(cleanSubcategory && cleanCategory && cleanSubcategory.toLowerCase() !== cleanCategory.toLowerCase());
  const modelText = displayTaxonomy.businessIntent || (isStore ? 'Store' : isHealth ? 'Healthcare' : 'Service');
  const intentClass = isStore ? 'is-store' : isHealth ? 'is-health' : 'is-service';
  const extraPhones = dual.all.length;

  const handleDragStart = (e) => {
    const ids = selected && selectedIds?.size > 0 ? Array.from(selectedIds) : [rowKey];
    const payload = JSON.stringify(ids);
    e.dataTransfer.setData('application/x-lead-ids', payload);
    e.dataTransfer.setData('text/plain', payload);
    e.dataTransfer.effectAllowed = 'copy';
  };

  return (
    <tr
      draggable
      onDragStart={handleDragStart}
      className={cx(selected && 'is-selected', isFresh && 'lp-row-enter', isPhonePop && 'lp-enrich-pop')}
      onClick={onClick}
      style={{ minHeight: 102 }}
    >
      <td style={{ width: 44, padding: '12px 10px', verticalAlign: 'middle' }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <GripVertical size={12} color="#94a3b8" style={{ cursor: 'grab', flexShrink: 0 }} title="Drag onto a folder" />
          <input id={`lead-row-cb-${rowKey}`} name="selectedLead" type="checkbox" checked={selected} onChange={onToggleSelect} aria-label={`Select ${cleanTitle}`} />
        </div>
      </td>

      <td style={{ padding: '10px 12px', verticalAlign: 'middle' }}>
        <div className="lx-biz-cell">
          <VendorAvatar vendor={vendor} />
          <div className="lx-biz-info" style={{ minWidth: 0, gap: 4 }}>
            <div className="lx-biz-name-row" style={{ gap: 7 }}>
              <b className="cc-row-title">{cleanTitle}</b>
              {dual.mobile ? (
                <span title="Mobile verified" style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 999, background: 'rgba(16,185,129,0.14)', color: '#34d399', border: '1px solid rgba(52,211,153,0.32)', flexShrink: 0 }}>
                  <CheckCircle2 size={10} /> Mobile
                </span>
              ) : dual.landline ? (
                <span title="Landline / STD only (no verified mobile)" style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 999, background: 'rgba(245,158,11,0.14)', color: '#fbbf24', border: '1px solid rgba(251,191,36,0.32)', flexShrink: 0 }}>
                  <Phone size={10} /> STD Only
                </span>
              ) : (
                <span title="No verified phone number" style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 999, background: 'rgba(239,68,68,0.14)', color: '#f87171', border: '1px solid rgba(248,113,113,0.32)', flexShrink: 0 }}>
                  <AlertCircle size={10} /> No Phone
                </span>
              )}
              <span className={`cc-intent-chip ${intentClass}`}>
                {isStore ? <ShoppingBag size={9} /> : <Briefcase size={9} />}
                {modelText}
              </span>
            </div>

            <div className="lx-biz-addr cc-row-addr" title={leadAddress} style={{ maxWidth: 460 }}>
              <MapPin size={11} color="#fbbf24" style={{ flexShrink: 0 }} />
              <span>{leadAddress}</span>
              {vendor.locality && <em>{vendor.locality}</em>}
              {vendor.zone && String(vendor.zone).toLowerCase() !== String(vendor.locality || '').toLowerCase() && (
                <em title="Scraped Zone">{vendor.zone}</em>
              )}
              {vendor.district && <em>{vendor.district}</em>}
              {distKm != null && distKm <= 500 && <em>{distKm} km</em>}
            </div>

            <div className="lx-biz-meta cc-row-meta">
              {cleanSubcategory && (
                <span className="cc-subcat-tag" title="Searched Sub-Category">
                  {cleanSubcategory}
                </span>
              )}
              {(!cleanSubcategory || showDistinctCat) && <span className="cc-cat-txt">{cleanCategory}</span>}
              {vendor.pincode && <span className="cc-pin-txt">· {vendor.pincode}</span>}
              {quality != null && (
                <span className={`cc-qual-txt ${quality >= 70 ? 'is-high' : quality >= 40 ? 'is-mid' : 'is-low'}`}>
                  <i className="cc-qual-dot" />
                  {quality}% data
                </span>
              )}
            </div>

            {vendor.decisionMaker?.name && (
              <div className="cc-affil-chip">
                <span className="cc-affil-dot" />
                <span>{vendor.decisionMaker.title || 'Owner'}: <b>{vendor.decisionMaker.name}</b></span>
              </div>
            )}

            {(vendor.clinicAffiliation || vendor.practitionerTitle || vendor.npi || vendor.practoUrl) && (
              <div className="cc-affil-chip">
                <span className="cc-affil-dot" />
                {vendor.practitionerTitle && <span>{vendor.practitionerTitle}</span>}
                {vendor.clinicAffiliation && <span>· Clinic: <b>{vendor.clinicAffiliation}</b></span>}
                {vendor.npi && <span>· NPI: <b style={{ fontFamily: 'var(--lp-font-mono)' }}>{vendor.npi}</b></span>}
                {vendor.practoUrl && (
                  <a href={vendor.practoUrl} target="_blank" rel="noopener noreferrer" className="cc-affil-link">
                    Practo Verified
                  </a>
                )}
              </div>
            )}
          </div>
        </div>
      </td>

      <td style={{ padding: '10px 12px', verticalAlign: 'middle' }}>
        <div className="lx-contact-stack" style={{ gap: 6 }}>
          {hasAnyPhone ? (
            <div className={isPhonePop ? 'lp-resolve-pop' : ''} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 5 }}>
              {dual.mobile && (
                <div className="lx-phone-row">
                  <a
                    href={dual.mobile.callUrl || `tel:${safeStr(dual.mobile.display).replace(/\s+/g, '')}`}
                    className="lx-phone-pill is-mob lp-tabular"
                    title="Call mobile"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <Smartphone size={11} /> {dual.mobile.display}
                    <span className="lx-phone-tag is-mob">MOB</span>
                  </a>
                  {dual.mobile.whatsappUrl && (
                    <a
                      href={dual.mobile.whatsappUrl}
                      target="_blank"
                      rel="noreferrer"
                      title="Chat on WhatsApp"
                      onClick={(e) => e.stopPropagation()}
                      style={{ display: 'inline-flex', alignItems: 'center' }}
                    >
                      <Social3DIcon platform="whatsapp" size={22} />
                    </a>
                  )}
                  <button type="button" className="lx-copy-chip" onClick={(e) => onCopyPhone(dual.mobile.display, e)} title="Copy mobile">
                    <Copy size={10} /> Copy
                  </button>
                </div>
              )}
              {dual.landline && (
                <div className="lx-phone-row">
                  <a
                    href={dual.landline.callUrl || `tel:${safeStr(dual.landline.display).replace(/\s+/g, '')}`}
                    className="lx-phone-pill is-land lp-tabular"
                    title="Call landline / STD"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <Phone size={11} /> {dual.landline.display}
                    <span className="lx-phone-tag is-land">STD</span>
                  </a>
                  <button type="button" className="lx-copy-chip" onClick={(e) => onCopyPhone(dual.landline.display, e)} title="Copy landline">
                    <Copy size={10} />
                  </button>
                </div>
              )}
              {extraPhones > 2 && (
                <span className="lx-extra-pill" style={{ fontSize: 10.5, fontWeight: 800, padding: '2px 7px', borderRadius: 99, background: 'var(--sc-accent-bg)', color: 'var(--sc-accent-ink)', border: '1px solid rgba(217,119,6,0.28)' }}>
                  +{extraPhones - 1} more
                </span>
              )}
            </div>
          ) : isLiveHunting ? (
            <span className="lp-shimmer cc-enrich-pill">
              <i className="cc-enrich-dot" aria-hidden="true" />
              Enriching contact…
            </span>
          ) : (
            <span className="lx-no-phone">Phone not listed</span>
          )}

          <div className="lx-meta-row" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 5 }}>
            {vendor.website && (
              <a
                href={safeStr(vendor.website).startsWith('http') ? safeStr(vendor.website) : `https://${safeStr(vendor.website)}`}
                target="_blank" rel="noreferrer" className="lx-web-pill" onClick={(e) => e.stopPropagation()}
              >
                <Globe2 size={10} />
                {safeStr(vendor.website).replace(/^https?:\/\/(www\.)?/i, '').split('/')[0]}
              </a>
            )}
            {vendor.email && (
              <a
                href={`mailto:${safeStr(vendor.email)}`}
                className="lx-web-pill" style={{ color: 'var(--sc-cyan-ink)' }} onClick={(e) => e.stopPropagation()} title={safeStr(vendor.email)}
              >
                <Mail size={10} />
                {safeStr(vendor.email).length > 24 ? `${safeStr(vendor.email).slice(0, 22)}…` : safeStr(vendor.email)}
              </a>
            )}
            {(vendor.mapsLink || vendor.googleMapsUrl) && (
              <a
                href={vendor.mapsLink || vendor.googleMapsUrl}
                target="_blank" rel="noreferrer" className="lx-web-pill cc-maps-pill" onClick={(e) => e.stopPropagation()} title="Open Google Maps"
              >
                <ExternalLink size={10} /> Maps
              </a>
            )}
            {socialCount > 0 ? (
              <VendorSocialPills vendor={vendor} max={6} />
            ) : isLiveHunting ? (
              <span className="cc-enrich-pill" style={{ padding: '2px 8px', fontSize: 10 }}>
                <i className="cc-enrich-dot" aria-hidden="true" />
                Checking socials…
              </span>
            ) : null}
          </div>
        </div>
      </td>

      <td style={{ width: 148, minWidth: 140, textAlign: 'right', padding: '10px 14px', verticalAlign: 'middle', whiteSpace: 'nowrap' }}>
        <div className="lp-tabular" style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>
          {Number(vendor.rating || vendor.totalScore || 0) > 0 ? (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <span className="lx-rating-value cc-rating-val">
                <Star size={11} fill="#fbbf24" color="#fbbf24" />
                {Number(vendor.rating || vendor.totalScore).toFixed(1)}
              </span>
              {Number(vendor.reviewsCount || vendor.reviews || 0) > 0 && (
                <span className="lx-reviews cc-rating-cnt">
                  ({Number(vendor.reviewsCount || vendor.reviews).toLocaleString()})
                </span>
              )}
            </div>
          ) : (
            <span className="cc-rating-none">No rating</span>
          )}
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onClick?.(); }}
            className="lx-inspect-btn cc-inspect-btn"
          >
            Inspect <ArrowUpRight size={11} />
          </button>
        </div>
      </td>
    </tr>
  );
}

export default memo(LeadTableRow);
