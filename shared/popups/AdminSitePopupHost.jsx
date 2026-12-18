import React, { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight, CheckCircle2, Sparkles, X } from 'lucide-react';
import { useSiteConfig } from '../hooks/useSiteConfig';

const TRIAL_DISMISS_KEY = 'scraper_free_trial_popup_dismissed_v2';
const ADMIN_DISMISS_KEY = 'scraper_admin_popup_dismissed_v1';
const DISMISS_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SUPPRESSED_PREFIXES = ['/command', '/folders', '/share', '/login', '/signup', '/forgot-password', '/admin', '/s/', '/l/', '/contacts'];

function readStoredSession() {
  try {
    const raw = localStorage.getItem('scraper.session.v1') || sessionStorage.getItem('scraper.session.v1');
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  }
}

function isContactsHost() {
  if (typeof window === 'undefined') return false;
  const h = window.location.hostname.toLowerCase();
  return h.startsWith('contacts.') || h.includes('-contacts.');
}

function readDismissedMap(key) {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (_) {
    return {};
  }
}

function markDismissed(key, id) {
  try {
    const next = { ...readDismissedMap(key), [id]: Date.now() };
    localStorage.setItem(key, JSON.stringify(next));
  } catch (_) { /* ignore storage errors */ }
}

export default function AdminSitePopupHost({ isMaster = false }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [immediatePopup, setImmediatePopup] = useState(null);
  const { config } = useSiteConfig({
    onImmediatePopup: (payload) => {
      if (payload?.title) setImmediatePopup(payload);
    }
  });

  const [welcomeOpen, setWelcomeOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(() => (typeof window !== 'undefined' ? window.innerWidth < 640 : false));

  const path = location.pathname || '/';
  const suppressedRoute = isContactsHost() || SUPPRESSED_PREFIXES.some((p) => path === p || path.startsWith(p));
  const fq = config?.pricing?.freeQuota || { clientScrapes: 1, masterScrapes: 1 };
  const hasFreeAllowance = Number(fq.clientScrapes ?? 1) > 0 || Number(fq.masterScrapes ?? 1) > 0;

  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth < 640);
    window.addEventListener('resize', onResize, { passive: true });
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (suppressedRoute || !hasFreeAllowance) {
      setWelcomeOpen(false);
      return undefined;
    }
    const session = readStoredSession();
    const user = session?.user || null;
    if (user && String(user.plan || 'starter').toLowerCase() !== 'starter') return undefined;
    if (user && Number(user.clientSearchesRemaining ?? 1) <= 0 && Number(user.masterSampleSearchesRemaining ?? 1) <= 0) {
      return undefined;
    }
    try {
      const dismissedAt = Number(localStorage.getItem(TRIAL_DISMISS_KEY) || 0);
      if (dismissedAt && Date.now() - dismissedAt < DISMISS_TTL_MS) return undefined;
    } catch (_) {}

    const timer = window.setTimeout(() => setWelcomeOpen(true), 1050);
    return () => window.clearTimeout(timer);
  }, [suppressedRoute, hasFreeAllowance, path]);

  const adminPopups = Array.isArray(config?.popups) ? config.popups : [];
  const dismissedAdmin = readDismissedMap(ADMIN_DISMISS_KEY);
  const activeAdminPopup = immediatePopup || adminPopups.find((p) => (
    p && p.active !== false && p.id && !dismissedAdmin[p.id] && (!p.target || p.target === 'all' || (isMaster ? p.target === 'master' : p.target === 'client'))
  ));

  const closeWelcome = () => {
    setWelcomeOpen(false);
    try { localStorage.setItem(TRIAL_DISMISS_KEY, String(Date.now())); } catch (_) {}
  };

  const closeAdminPopup = () => {
    if (immediatePopup) {
      setImmediatePopup(null);
      return;
    }
    if (activeAdminPopup?.id) markDismissed(ADMIN_DISMISS_KEY, activeAdminPopup.id);
    setWelcomeOpen(false);
  };

  useEffect(() => {
    if (!welcomeOpen && !activeAdminPopup) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        if (activeAdminPopup) closeAdminPopup();
        else closeWelcome();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [welcomeOpen, activeAdminPopup]);

  if (suppressedRoute) return null;

  const isCustomCampaign = Boolean(activeAdminPopup);
  if (!isCustomCampaign && !welcomeOpen) return null;

  const handleStartFreeScrape = () => {
    closeWelcome();
    if (isCustomCampaign && activeAdminPopup?.ctaUrl) {
      if (/^https?:\/\//i.test(activeAdminPopup.ctaUrl)) {
        window.open(activeAdminPopup.ctaUrl, '_blank', 'noopener,noreferrer');
      } else {
        navigate(activeAdminPopup.ctaUrl);
      }
      return;
    }
    if (path === '/') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      window.setTimeout(() => window.dispatchEvent(new CustomEvent('scraper:focus-search')), 160);
    } else {
      navigate('/?focus=search');
    }
  };

  const title = isCustomCampaign
    ? activeAdminPopup.title
    : (isMaster ? 'Test 1 Free Master Territory Scrape' : 'Try 1 Free Live Scrape — No Card Needed');
  const body = isCustomCampaign
    ? activeAdminPopup.message
    : `Run 1 Free Client city scrape + 1 Free Master district/state sample per device (~80 MB User-RAM, zero Chrome extensions). Get real phone numbers, WhatsApp links & CSV/vCard immediately.`;
  const ctaLabel = isCustomCampaign ? (activeAdminPopup.ctaLabel || 'Explore Now') : 'Test My 1 Free Scrape';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => { if (e.target === e.currentTarget) (isCustomCampaign ? closeAdminPopup() : closeWelcome()); }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9990,
        background: 'rgba(15, 23, 42, 0.34)',
        backdropFilter: 'blur(6px)',
        WebkitBackdropFilter: 'blur(6px)',
        display: 'flex',
        alignItems: isMobile ? 'flex-end' : 'center',
        justifyContent: 'center',
        padding: isMobile ? '0 0 calc(68px + env(safe-area-inset-bottom, 0px))' : 20
      }}
    >
      <div
        className="sc-promo-card"
        style={{
          width: '100%',
          maxWidth: isMobile ? '100%' : 440,
          background: 'var(--sc-surface-elevated)',
          backdropFilter: 'blur(22px)',
          WebkitBackdropFilter: 'blur(22px)',
          border: '1px solid rgba(15, 23, 42, 0.1)',
          borderRadius: isMobile ? '24px 24px 18px 18px' : 24,
          boxShadow: '0 24px 64px -16px rgba(15, 23, 42, 0.28)',
          padding: isMobile ? '18px 18px 20px' : '24px 24px 22px',
          margin: isMobile ? '0 8px' : 0,
          color: 'var(--sc-ink)',
          position: 'relative',
          fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, sans-serif'
        }}
      >
        <button
          type="button"
          onClick={isCustomCampaign ? closeAdminPopup : closeWelcome}
          aria-label="Close popup"
          style={{
            position: 'absolute', top: 14, right: 14, width: 32, height: 32,
            borderRadius: 999, border: '1px solid var(--sc-border)', background: 'var(--sc-surface-2)',
            color: 'var(--sc-ink-2)', display: 'grid', placeItems: 'center', cursor: 'pointer'
          }}
        >
          <X size={15} />
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: 11, marginBottom: 12, paddingRight: 30 }}>
          <img
            src="/favicon.svg?v=2"
            alt="Scraper logo"
            width={40}
            height={40}
            style={{ width: 40, height: 40, borderRadius: 11, border: '1px solid var(--sc-border)', background: 'var(--sc-surface)', flexShrink: 0 }}
          />
          <div>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 10.5, fontWeight: 800, letterSpacing: '0.06em', textTransform: 'uppercase', color: '#047857', background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: 999, padding: '2px 9px' }}>
              <Sparkles size={11} /> {isCustomCampaign ? 'Live Update' : '1 Free Test Scrape · IN, US, UK, AU, AE'}
            </span>
            <h2 style={{ margin: '5px 0 0', fontSize: 18, fontWeight: 900, lineHeight: 1.2, letterSpacing: '-0.02em', color: 'var(--sc-ink)' }}>
              {title}
            </h2>
          </div>
        </div>

        <p style={{ margin: '0 0 14px', fontSize: 13.5, lineHeight: 1.55, color: 'var(--sc-ink-2)' }}>
          {body}
        </p>

        {!isCustomCampaign && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7, marginBottom: 16, padding: '11px 13px', borderRadius: 14, background: 'var(--sc-surface-2)', border: '1px solid var(--sc-border)', fontSize: 12.5, fontWeight: 650, color: 'var(--sc-ink)' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
              <CheckCircle2 size={14} color="#059669" /> 1 Free Client City + 1 Free Master Sample (1/device)
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
              <CheckCircle2 size={14} color="#059669" /> Full Wards/ZIPs · Free Checkpoint Resume · CSV &amp; vCard
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
              <CheckCircle2 size={14} color="#059669" /> Zero Chrome Extensions · Runs on Mobile &amp; Desktop
            </span>
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <button
            type="button"
            onClick={handleStartFreeScrape}
            style={{
              width: '100%', height: 46, borderRadius: 13, border: 'none',
              background: 'linear-gradient(135deg, #059669, #10b981)', color: '#ffffff',
              fontSize: 14, fontWeight: 800, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 7,
              boxShadow: '0 10px 24px -8px rgba(5, 150, 105, 0.55)', cursor: 'pointer'
            }}
          >
            <span>{ctaLabel}</span>
            <ArrowRight size={15} />
          </button>

          {!isCustomCampaign && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: 2, fontSize: 12 }}>
              <button
                type="button"
                onClick={() => { closeWelcome(); navigate('/signup?plan=starter'); }}
                style={{ background: 'none', border: 'none', color: '#0369a1', fontWeight: 750, cursor: 'pointer', padding: '4px 2px' }}
              >
                Create Free Account →
              </button>
              <button
                type="button"
                onClick={closeWelcome}
                style={{ background: 'none', border: 'none', color: 'var(--sc-ink-muted)', fontWeight: 650, cursor: 'pointer', padding: '4px 2px' }}
              >
                Maybe later
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
