import React, { useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X } from 'lucide-react';
import DossierHeaderHUD from './DossierHeaderHUD';
import DossierActionStrip from './DossierActionStrip';
import DossierContactTelemetry from './DossierContactTelemetry';
import DossierGeoIntelligence from './DossierGeoIntelligence';

export default function CockpitDossierDrawer({
  vendor,
  onClose,
  country = 'IN',
  query = '',
  onSaveToFolder,
  onDeepEnrich,
  enriching = false
}) {
  useEffect(() => {
    const handleKeyDown = (e) => { if (e.key === 'Escape') onClose?.(); };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return (
    <AnimatePresence>
      {vendor && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          style={{
            position: 'fixed', inset: 0, zIndex: 92,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            padding: 18,
            background: 'rgba(2, 6, 14, 0.78)',
            backdropFilter: 'blur(12px)'
          }}
        >
          <motion.div
            initial={{ scale: 0.94, y: 14, opacity: 0 }}
            animate={{ scale: 1, y: 0, opacity: 1 }}
            exit={{ scale: 0.95, y: 10, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            onClick={(e) => e.stopPropagation()}
            style={{
              width: 'min(940px, 100%)',
              maxHeight: '88vh',
              background: '#070c16',
              color: '#f1f5f9',
              borderRadius: 22,
              border: '1px solid rgba(251, 191, 36, 0.36)',
              boxShadow: '0 32px 90px rgba(0, 0, 0, 0.85), 0 0 40px -20px rgba(245, 158, 11, 0.35), inset 0 1px 0 rgba(255, 255, 255, 0.08)',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden'
            }}
          >
            <DossierHeaderHUD vendor={vendor} country={country} query={query} onClose={onClose} />
            <DossierActionStrip
              vendor={vendor}
              country={country}
              onSaveToFolder={onSaveToFolder}
              onDeepEnrich={onDeepEnrich}
              enriching={enriching}
            />

            <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: 14, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', gap: 14, alignItems: 'start' }}>
              <DossierContactTelemetry vendor={vendor} country={country} />
              <DossierGeoIntelligence vendor={vendor} country={country} />
            </div>

            <div style={{ padding: '11px 16px', background: '#050911', borderTop: '1px solid rgba(255,255,255,0.09)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0 }}>
              <span style={{ fontSize: 11, fontWeight: 650, color: '#94a3b8' }}>
                Press <kbd style={{ fontFamily: 'var(--lp-font-mono)', padding: '1px 6px', borderRadius: 5, background: '#0f172a', border: '1px solid rgba(255,255,255,0.16)', color: '#fbbf24' }}>Esc</kbd> or Cancel to close lead dossier
              </span>
              <button
                type="button"
                onClick={onClose}
                className="lp-btn lp-btn--xs lp-btn--danger"
              >
                <X size={13} /> Cancel
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
