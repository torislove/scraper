import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, CheckCircle2, ArrowRight, Sparkles } from 'lucide-react';
import LiquidButton from './LiquidButton';
import { Pin3DIcon, TerritoryGlobe3DIcon } from './Sculpted3DIcons';
import { navigateUnifiedUrl } from '../../client/src/v2/utils/editionSwitch';
import {
  shouldSkipEditionModal,
  rememberEditionSkipForOneDay,
  buildEditionSwitchUrl
} from '../utils/editionCompareHelpers';

export default function EditionCompareModal({
  isOpen = false,
  currentEdition = 'client',
  targetEdition = 'master',
  context = {},
  onClose
}) {
  const [skipNext, setSkipNext] = useState(shouldSkipEditionModal);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const isTargetMaster = targetEdition === 'master';
  const handleConfirm = () => {
    rememberEditionSkipForOneDay(skipNext);
    onClose?.();
    if (targetEdition !== currentEdition) {
      void navigateUnifiedUrl(buildEditionSwitchUrl(targetEdition, context));
    } else {
      // Same edition: put the operator straight into the search field.
      window.dispatchEvent(new Event('scraper:focus-search'));
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="edition-modal-title"
          onClick={onClose}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 140,
            background: 'rgba(15, 23, 42, 0.45)',
            backdropFilter: 'blur(8px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16
          }}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="lp-glass lp-edition-modal"
            style={{
              width: '100%',
              maxWidth: 780,
              maxHeight: '90dvh',
              overflowY: 'auto',
              background: 'rgba(255, 255, 255, 0.98)',
              borderRadius: 24,
              padding: 20,
              boxShadow: '0 24px 60px rgba(15, 23, 42, 0.22)',
              border: '1px solid rgba(217, 119, 6, 0.25)'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, marginBottom: 18 }}>
              <div>
                <span className="lp-edition-eyebrow" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, fontWeight: 800, color: '#b45309', textTransform: 'uppercase', letterSpacing: '0.07em' }}>
                  <Sparkles size={12} />
                  {targetEdition === currentEdition
                    ? 'City Cockpit vs. Territory Fleet'
                    : `Switching ${currentEdition === 'master' ? 'Master → Client' : 'Client → Master'}`}
                </span>
                <h2 id="edition-modal-title" className="lp-edition-title" style={{ margin: '4px 0 4px', fontSize: 21, fontWeight: 850, color: 'var(--lp-ink)' }}>
                  What is Client vs. What is Master?
                </h2>
                <p className="lp-edition-sub" style={{ margin: 0, fontSize: 13, color: 'var(--lp-ink-3)', lineHeight: 1.5 }}>
                  <b>Client (City Cockpit)</b> targets one city &amp; its wards with surgical precision.{' '}
                  <b>Master (Territory Fleet)</b> sweeps entire districts, counties, towns &amp; states automatically.
                </p>
              </div>
              <button type="button" onClick={onClose} aria-label="Close" className="lp-edition-close" style={{ border: '1px solid rgba(255,255,255,0.12)', background: '#0b1220', borderRadius: 10, padding: 7, cursor: 'pointer', color: '#cbd5e1' }}>
                <X size={16} />
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', gap: 14, marginBottom: 18 }}>
              <div className={`lp-edition-card is-client${!isTargetMaster ? ' is-target' : ''}`} style={{ padding: 18, borderRadius: 18, background: !isTargetMaster ? 'linear-gradient(155deg, rgba(6,78,59,0.28) 0%, #070c16 100%)' : '#0b1220', border: `1.5px solid ${!isTargetMaster ? 'rgba(52,211,153,0.6)' : 'rgba(255,255,255,0.1)'}` }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <Pin3DIcon size={36} />
                    <div>
                      <div className="lp-edition-card__title" style={{ fontSize: 15.5, fontWeight: 850, color: '#f8fafc' }}>Client · City Cockpit</div>
                      <div className="lp-edition-card__sub is-client" style={{ fontSize: 11.5, fontWeight: 700, color: '#34d399' }}>Single City &amp; Ward Precision</div>
                    </div>
                  </div>
                  <span className="lp-edition-badge is-client" style={{ fontSize: 10, fontWeight: 800, padding: '2px 8px', borderRadius: 99, background: currentEdition === 'client' ? 'rgba(16,185,129,0.2)' : (!isTargetMaster ? '#10b981' : 'rgba(255,255,255,0.08)'), color: !isTargetMaster && currentEdition !== 'client' ? '#04070d' : '#6ee7b7' }}>
                    {currentEdition === 'client' ? 'CURRENT' : 'TARGET'}
                  </span>
                </div>
                <p className="lp-edition-card__desc" style={{ margin: '0 0 10px', fontSize: 12.5, color: '#cbd5e1', lineHeight: 1.5 }}>
                  Best for founders, clinics, and local sales teams prospecting inside one city cleanly.
                </p>
                <div className="lp-edition-card__list" style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, color: '#cbd5e1', fontWeight: 600 }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><CheckCircle2 size={13} color="#34d399" /> Pinpoint municipal ward &amp; locality sweeps</span>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><CheckCircle2 size={13} color="#34d399" /> Instant mobile, landline &amp; WhatsApp separation</span>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><CheckCircle2 size={13} color="#34d399" /> Live Cockpit table + Mobile PWA &amp; CSV / vCard export</span>
                </div>
                <div className="lp-edition-card__footer" style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid rgba(255,255,255,0.08)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12 }}>
                  <span className="is-client" style={{ fontWeight: 800, color: '#34d399' }}>City Scope</span>
                  <span style={{ fontSize: 10.5, fontWeight: 700, color: '#94a3b8' }}>11 Sovereign Nations Ready</span>
                </div>
              </div>

              <div className={`lp-edition-card is-master${isTargetMaster ? ' is-target' : ''}`} style={{ padding: 18, borderRadius: 18, background: isTargetMaster ? 'linear-gradient(155deg, rgba(120,53,15,0.3) 0%, #070c16 100%)' : '#0b1220', border: `1.5px solid ${isTargetMaster ? 'rgba(251,191,36,0.65)' : 'rgba(255,255,255,0.1)'}` }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <TerritoryGlobe3DIcon size={36} />
                    <div>
                      <div className="lp-edition-card__title" style={{ fontSize: 15.5, fontWeight: 850, color: '#f8fafc' }}>Master · Territory Fleet</div>
                      <div className="lp-edition-card__sub is-master" style={{ fontSize: 11.5, fontWeight: 700, color: '#fbbf24' }}>District, County &amp; State Scale</div>
                    </div>
                  </div>
                  <span className="lp-edition-badge is-master" style={{ fontSize: 10, fontWeight: 800, padding: '2px 8px', borderRadius: 99, background: currentEdition === 'master' ? 'rgba(245,158,11,0.2)' : (isTargetMaster ? '#fbbf24' : 'rgba(255,255,255,0.08)'), color: isTargetMaster && currentEdition !== 'master' ? '#04070d' : '#fde68a' }}>
                    {currentEdition === 'master' ? 'CURRENT' : 'TARGET'}
                  </span>
                </div>
                <p className="lp-edition-card__desc" style={{ margin: '0 0 10px', fontSize: 12.5, color: '#cbd5e1', lineHeight: 1.5 }}>
                  Built for agencies &amp; B2B operators harvesting whole districts, counties, or full states.
                </p>
                <div className="lp-edition-card__list" style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, color: '#cbd5e1', fontWeight: 600 }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><CheckCircle2 size={13} color="#fbbf24" /> 3-Tier Cascade: HQ Wards → Towns → Mandals</span>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><CheckCircle2 size={13} color="#fbbf24" /> District &amp; State disambiguation across 5 nations</span>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><CheckCircle2 size={13} color="#fbbf24" /> Unified SSO &amp; consolidated multi-zone Folders</span>
                </div>
                <div className="lp-edition-card__footer" style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid rgba(255,255,255,0.08)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12 }}>
                  <span className="is-master" style={{ fontWeight: 800, color: '#b45309' }}>Territory Scope</span>
                  <span style={{ fontSize: 10.5, fontWeight: 700, color: '#64748b' }}>Multi-Zone Batch Orchestration</span>
                </div>
              </div>
            </div>

            <div className="lp-edition-footer" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', paddingTop: 12, borderTop: '1px solid rgba(15,23,42,0.08)' }}>
              <label className="lp-edition-skip" style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12, fontWeight: 600, color: '#475569', cursor: 'pointer' }}>
                <input type="checkbox" checked={skipNext} onChange={(e) => setSkipNext(e.target.checked)} />
                Don’t show this again for 1 day <span style={{ fontWeight: 500, color: '#94a3b8' }}>· returns tomorrow</span>
              </label>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <LiquidButton variant="ghost" size="sm" onClick={onClose}>
                  Stay Here
                </LiquidButton>
                <LiquidButton variant={isTargetMaster ? 'gold' : 'emerald'} size="md" icon={ArrowRight} onClick={handleConfirm}>
                  {targetEdition === currentEdition
                    ? `Search in ${isTargetMaster ? 'Territory Fleet' : 'City Cockpit'}`
                    : `Search in ${isTargetMaster ? 'Territory Fleet' : 'City Cockpit'}`}
                </LiquidButton>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
