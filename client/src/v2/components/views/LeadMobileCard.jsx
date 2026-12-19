import React, { memo } from 'react';
import { AlertCircle, CheckCircle2, Copy, ExternalLink, MapPin, MessageSquare, Phone, Smartphone, Star } from 'lucide-react';
import { cx } from '../../uiFormatters';
import { VendorAvatar } from '../cards/MetricCard';
import { calculateHaversineKm, countSocialProfiles } from '../../utils/leadHelpers';
import { getAllDisplayPhones, resolveLeadCountry } from '../../../utils/phoneClassify';
import { safeStr, safeLeadId } from '../../utils/safeTypes';
import { getLeadDisplayTaxonomy } from '@shared/data/leadDisplayTaxonomy';
import { VendorSocialPills } from '../icons/Social3DIcons';

function LeadMobileCard({
  vendor,
  selected,
  onToggleSelect,
  onClick,
  onCopyPhone,
  originLat,
  originLng,
  country = 'IN',
  query = '',
  isFresh = false,
  isPhonePop = false
}) {
  const vLat = vendor.latitude ?? vendor.lat;
  const vLng = vendor.longitude ?? vendor.lng;
  const distKm = calculateHaversineKm(originLat, originLng, vLat, vLng);
  const cleanTitle = safeStr(vendor.name || vendor.title) || safeStr(vendor.category) || 'Business Establishment';
  const locality = [safeStr(vendor.locality), safeStr(vendor.city || vendor.district)].filter(Boolean).join(', ');
  const effectiveCc = resolveLeadCountry(vendor, country);
  const displayTaxonomy = getLeadDisplayTaxonomy(vendor, query, effectiveCc);
  const dual = getAllDisplayPhones(vendor, effectiveCc);
  const mobObj = dual?.mobile && typeof dual.mobile === 'object' ? dual.mobile : null;
  const landObj = dual?.landline && typeof dual.landline === 'object' ? dual.landline : null;
  const mobDisplay = mobObj ? safeStr(mobObj.display) : safeStr(dual?.mobile);
  const landDisplay = landObj ? safeStr(landObj.display) : safeStr(dual?.landline);
  const primaryPhone = mobDisplay || landDisplay;
  const callHref = mobObj?.callUrl || landObj?.callUrl || '';
  const socialCount = vendor?._socialCount ?? countSocialProfiles(vendor);
  const rating = Number(vendor.rating || vendor.stars || 0);
  const waUrl = mobObj?.whatsappUrl || '';

  return (
    <div
      onClick={onClick}
      className={cx(
        'lp-lead-card cc-mob-card',
        selected && 'is-selected',
        isFresh && 'lp-row-enter',
        isPhonePop && 'lp-enrich-pop'
      )}
    >
      <div className="flex items-start gap-2.5">
        <div className="pt-1" onClick={(e) => e.stopPropagation()}>
          <input
            type="checkbox"
            checked={selected}
            onChange={onToggleSelect}
            aria-label={`Select ${cleanTitle}`}
            className="h-5 w-5 accent-amber-500 rounded"
          />
        </div>

        <VendorAvatar vendor={vendor} />

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <b className="truncate text-[14px] font-extrabold text-slate-100">{cleanTitle}</b>
                {mobDisplay ? (
                  <CheckCircle2 size={14} color="#34d399" title="Mobile verified" className="shrink-0" />
                ) : landDisplay ? (
                  <Phone size={13} color="#fbbf24" title="STD landline only" className="shrink-0" />
                ) : (
                  <AlertCircle size={13} color="#f87171" title="No phone number" className="shrink-0" />
                )}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
                {displayTaxonomy.subcategory && (
                  <span className="cc-subcat-tag truncate max-w-[190px]">
                    {displayTaxonomy.subcategory}
                  </span>
                )}
                {displayTaxonomy.category && displayTaxonomy.category.toLowerCase() !== String(displayTaxonomy.subcategory || '').toLowerCase() && (
                  <span className="cc-cat-txt truncate max-w-[140px]">{displayTaxonomy.category}</span>
                )}
                {rating > 0 && (
                  <span className="cc-rating-val">
                    <Star size={10} fill="#fbbf24" color="#fbbf24" /> {rating.toFixed(1)}
                  </span>
                )}
              </div>
            </div>
          </div>

          {locality && (
            <div className="mt-1.5 flex items-center gap-1 text-[11.5px] text-slate-400">
              <MapPin size={12} color="#fbbf24" className="shrink-0" />
              <span className="truncate">{locality}{distKm ? ` · ${distKm.toFixed(1)} km` : ''}</span>
            </div>
          )}

          {(mobDisplay || landDisplay || socialCount > 0) && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11.5px] font-bold">
              {mobDisplay && (
                <span className="cc-mob-pill is-emerald">
                  <Smartphone size={11} /> {mobDisplay}
                </span>
              )}
              {landDisplay && (
                <span className="cc-mob-pill is-cyan">
                  <Phone size={11} /> {landDisplay}
                </span>
              )}
              {socialCount > 0 && <VendorSocialPills vendor={vendor} max={6} />}
            </div>
          )}
        </div>
      </div>

      {/* 44px Touch Action Bar */}
      <div className="cc-mob-actions" onClick={(e) => e.stopPropagation()}>
        {callHref ? (
          <a href={callHref} className="cc-mob-btn is-call">
            <Phone size={13} /> Call
          </a>
        ) : (
          <span className="cc-mob-btn is-disabled">No Phone</span>
        )}

        {waUrl ? (
          <a href={waUrl} target="_blank" rel="noreferrer" className="cc-mob-btn is-wa">
            <MessageSquare size={13} /> WA
          </a>
        ) : (
          <span className="cc-mob-btn is-disabled">No WA</span>
        )}

        <button
          type="button"
          disabled={!primaryPhone}
          onClick={() => primaryPhone && onCopyPhone?.(primaryPhone, cleanTitle)}
          className="cc-mob-btn"
        >
          <Copy size={13} /> Copy
        </button>

        <button type="button" onClick={onClick} className="cc-mob-btn is-dossier">
          <ExternalLink size={13} /> Dossier
        </button>
      </div>
    </div>
  );
}

export default memo(LeadMobileCard, (prev, next) => (
  prev.query === next.query &&
  prev.selected === next.selected &&
  prev.country === next.country &&
  prev.isFresh === next.isFresh &&
  safeLeadId(prev.vendor) === safeLeadId(next.vendor) &&
  prev.vendor === next.vendor
));
