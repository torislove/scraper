import React from 'react';
import { X, ShieldCheck, Star, MapPin, Briefcase, ShoppingBag } from 'lucide-react';
import { FlagSphere } from '@shared/ui/FlagChip';
import { qualityOf } from '../../utils/leadHelpers';
import { getLeadDisplayTaxonomy } from '@shared/data/leadDisplayTaxonomy';

export default function DossierHeaderHUD({ vendor, country = 'IN', query = '', onClose }) {
  if (!vendor) return null;
  const cleanTitle = vendor.name?.trim() || vendor.title?.trim() || vendor.category || 'Business Establishment';
  const initials = cleanTitle.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || '').join('') || 'B';
  const rating = Number(vendor.rating || vendor.totalScore || 0);
  const reviews = Number(vendor.reviewsCount || vendor.reviews || 0);
  const locality = vendor.locality || vendor.area || vendor.city || '';
  const cc = (vendor.country || country || 'IN').toUpperCase();
  const displayTaxonomy = getLeadDisplayTaxonomy(vendor, query, cc);
  const quality = qualityOf(vendor) ?? 50;
  const isStore = String(displayTaxonomy.intentType || vendor.businessModel || '').toLowerCase().includes('store');
  const vendorImg = (vendor.photo || vendor.logo) && typeof (vendor.photo || vendor.logo) === 'string' && (vendor.photo || vendor.logo).startsWith('http') && !/ui-avatars|google\.com\/s2\/favicons|gstatic\.com\/faviconV2/i.test(vendor.photo || vendor.logo) ? (vendor.photo || vendor.logo) : '';
  const [imgFailed, setImgFailed] = React.useState(false);
  React.useEffect(() => { setImgFailed(false); }, [vendorImg]);

  return (
    <div style={{ padding: '16px 18px 14px', background: 'linear-gradient(155deg, #0d1626 0%, #070c16 100%)', borderBottom: '1px solid rgba(251, 191, 36, 0.24)', flexShrink: 0 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
        {/* Authentic Business Photo / Logo or 3D Monogram Badge */}
        {vendorImg && !imgFailed ? (
          <div
            style={{
              width: 52, height: 52, borderRadius: 14, flexShrink: 0,
              overflow: 'hidden', border: '1.5px solid rgba(251, 191, 36, 0.45)',
              boxShadow: '0 6px 16px -4px rgba(0, 0, 0, 0.65)',
              background: '#0b1220', display: 'flex', alignItems: 'center', justifyContent: 'center'
            }}
          >
            <img
              src={vendorImg}
              alt={cleanTitle}
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
            />
          </div>
        ) : (
          <div
            style={{
              width: 48, height: 48, borderRadius: 14, flexShrink: 0,
              background: 'linear-gradient(145deg, #fbbf24 0%, #f59e0b 58%, #b45309 100%)',
              boxShadow: 'inset 0 1.5px 2px rgba(255,255,255,0.45), 0 8px 18px -6px rgba(245,158,11,0.55)',
              color: '#04070d', fontSize: 16, fontWeight: 900,
              display: 'grid', placeItems: 'center', letterSpacing: '-0.02em'
            }}
          >
            {initials}
          </div>
        )}

        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 8px', borderRadius: 99, fontSize: 10.5, fontWeight: 800, background: isStore ? 'rgba(6,182,212,0.16)' : 'rgba(245,158,11,0.16)', color: isStore ? '#67e8f9' : '#fde68a', border: `1px solid ${isStore ? 'rgba(56,189,248,0.34)' : 'rgba(251,191,36,0.36)'}` }}>
              {isStore ? <ShoppingBag size={10} /> : <Briefcase size={10} />}
              {displayTaxonomy.businessIntent || (isStore ? 'Store / Retail' : 'Service')}
            </span>

            <span style={{ padding: '2px 8px', borderRadius: 99, fontSize: 10.5, fontWeight: 750, background: 'rgba(255,255,255,0.06)', color: '#cbd5e1', border: '1px solid rgba(255,255,255,0.11)' }}>
              {vendor.category || vendor.primary_type || 'Business'}
            </span>

            {vendor.verified !== false && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, padding: '2px 7px', borderRadius: 99, fontSize: 10.5, fontWeight: 800, background: 'rgba(16,185,129,0.16)', color: '#6ee7b7', border: '1px solid rgba(52,211,153,0.34)' }}>
                <ShieldCheck size={11} /> Verified
              </span>
            )}

            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 7px', borderRadius: 99, fontSize: 10.5, fontWeight: 700, background: 'rgba(255,255,255,0.05)', color: '#e2e8f0', border: '1px solid rgba(255,255,255,0.11)' }}>
              <FlagSphere code={cc} size={12} /> {cc}
            </span>
          </div>

          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 850, color: '#f8fafc', lineHeight: 1.25, wordBreak: 'break-word' }}>
            {cleanTitle}
          </h2>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginTop: 6 }}>
            {locality && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11.5, fontWeight: 650, color: '#cbd5e1' }}>
                <MapPin size={12} color="#fbbf24" /> {locality}
              </span>
            )}
            {rating > 0 && (
              <span className="lp-tabular" style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 11.5, fontWeight: 800, color: '#fde68a', background: 'rgba(245,158,11,0.16)', border: '1px solid rgba(251,191,36,0.34)', padding: '1px 8px', borderRadius: 99 }}>
                <Star size={11} fill="#fbbf24" color="#fbbf24" />
                {rating.toFixed(1)}
                {reviews > 0 && <span style={{ fontWeight: 600, color: '#cbd5e1' }}>({reviews.toLocaleString()})</span>}
              </span>
            )}
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, fontWeight: 750, color: '#6ee7b7', marginLeft: 'auto' }}>
              <span>{quality}% Complete</span>
              <span style={{ width: 52, height: 6, borderRadius: 99, background: 'rgba(255,255,255,0.1)', overflow: 'hidden', display: 'inline-block' }}>
                <span style={{ display: 'block', width: `${quality}%`, height: '100%', background: quality >= 75 ? '#10b981' : '#f59e0b' }} />
              </span>
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          title="Close Lead Dossier (ESC)"
          className="lp-btn lp-btn--xs lp-btn--danger"
          style={{ flexShrink: 0 }}
        >
          <X size={13} /> Close
        </button>
      </div>
    </div>
  );
}
