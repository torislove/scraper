import React, { useEffect, useState } from 'react';
import { BookOpen, ChevronLeft, ChevronRight, X } from 'lucide-react';
import './cockpitGuide.css';

const GUIDE_SEEN_KEY = 'scraper.cockpit.guide.seen.v1';
const GUIDE_STEPS = [
  { target: 'new-search', title: 'Start from Search', body: 'New Search opens the Search landing page. Choose a business category, country, and city there, then start a run. The cockpit is where you monitor and review the saved results.' },
  { target: 'target-limit', title: 'Choose the run limit', body: 'Auto-stop: Complete searches the configured zones. A numbered limit stops when that many leads are reached, so some zones may remain. Change this before starting a run.' },
  { target: 'run-actions', title: 'Actions while a run is active', body: 'Stop Sweep appears here only while a run is active. It pauses the run and saves its progress; Resume becomes available for unfinished work. Export and sharing actions remain available for saved leads.' },
  { target: 'lead-metrics', title: 'Show contact totals', body: 'Show lead metrics reveals counts for leads, phone contacts, WhatsApp-ready mobiles, emails, and websites. These are counts of saved records, not an accuracy score.' },
  { target: 'lead-results', title: 'Filter and inspect leads', body: 'Use the filters above the table to narrow the visible rows, then choose Inspect for a business dossier. “Search group” is the category you searched; the business category comes from the lead data.' },
  { target: 'folders', title: 'Open saved Folders', body: 'Folders contains saved runs and their leads. Load a folder to restore its results, review its counts, or export the saved list. New Search does not delete these folders.' },
  { target: 'sheets', title: 'Use Sheets and CSV', body: 'Sheets controls whether an exported CSV can open in Google Sheets. Export CSV downloads the current filtered lead view using the CRM column layout.' },
  { target: 'publish', title: 'Share a private contacts page', body: 'Publish Page creates a contacts.scraper.co.in link for selected leads. Enter invited account emails; only the owner and those signed-in email addresses can open it. The public directory stays off.' },
  { target: 'share', title: 'Manage shared pages', body: 'Share opens the sharing workspace. Review your invited pages, copy links, set expiry or a PIN, and revoke access when the page is no longer needed.' }
];

function wasSeen() {
  try { return localStorage.getItem(GUIDE_SEEN_KEY) === '1'; } catch (_) { return false; }
}

export default function CockpitGuide() {
  const [open, setOpen] = useState(() => !wasSeen() && (typeof window === 'undefined' || window.innerWidth >= 768));
  const [step, setStep] = useState(0);
  const current = GUIDE_STEPS[step];

  useEffect(() => {
    if (!open || !current?.target) return undefined;
    const target = document.querySelector(`[data-guide-target="${current.target}"]`);
    if (!target) return undefined;
    target.setAttribute('data-guide-highlight', 'true');
    return () => target.removeAttribute('data-guide-highlight');
  }, [open, current]);

  const close = () => {
    setOpen(false);
    try { localStorage.setItem(GUIDE_SEEN_KEY, '1'); } catch (_) { /* guide can still be dismissed for this visit */ }
  };

  return (
    <section className={`cc-guide-host${open ? '' : ' is-collapsed'}`} style={{ position: 'fixed', bottom: 16, right: 300, width: open ? 'min(420px, calc(100vw - 32px))' : 'auto', zIndex: 80, display: 'flex', justifyContent: 'flex-end', pointerEvents: 'none' }} aria-label="Cockpit guide">
      <style>{`[data-guide-highlight="true"]{position:relative!important;z-index:21!important;outline:2px solid #fbbf24!important;outline-offset:4px!important;box-shadow:0 0 0 6px rgba(245,158,11,.2)!important;border-radius:10px!important}@media(max-width:1023px){.cc-guide-host{right:14px!important;bottom:76px!important}}@media(max-width:767px){.cc-guide-host.is-collapsed{display:none!important}}`}</style>
      {!open ? (
        <button type="button" onClick={() => { setStep(0); setOpen(true); }} style={{ pointerEvents: 'auto', display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 32, padding: '0 12px', border: '1px solid rgba(251,191,36,0.34)', borderRadius: 999, background: 'rgba(11,18,32,0.94)', color: '#fde68a', fontSize: 11.5, fontWeight: 750, cursor: 'pointer', backdropFilter: 'blur(14px)', boxShadow: '0 10px 24px -10px rgba(0,0,0,0.85)' }}>
          <BookOpen size={13} color="#fbbf24" /> How this works
        </button>
      ) : (
        <div style={{ pointerEvents: 'auto', width: '100%', overflow: 'hidden', border: '1px solid rgba(251,191,36,0.36)', borderRadius: 16, background: 'linear-gradient(155deg, rgba(15,23,42,0.97), rgba(6,10,18,0.99))', boxShadow: '0 24px 60px -20px rgba(0,0,0,0.9), inset 0 1px rgba(255,255,255,0.08)', backdropFilter: 'blur(18px)' }}>
            <div key={step} className="scraper-cockpit-guide-step" aria-live="polite">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                <div style={{ fontSize: 10, letterSpacing: '.08em', fontWeight: 800, color: '#fbbf24' }}>COCKPIT TOUR {step + 1} / {GUIDE_STEPS.length}</div>
                <button type="button" onClick={close} aria-label="Skip cockpit tour" title="Skip tour" style={{ border: '1px solid rgba(255,255,255,0.12)', borderRadius: 7, padding: '3px 8px', background: 'rgba(255,255,255,0.06)', color: '#cbd5e1', fontSize: 10.5, fontWeight: 700, cursor: 'pointer' }}>Skip</button>
              </div>
              <h3 style={{ margin: '6px 0 4px', fontSize: 14, fontWeight: 800, color: '#f8fafc' }}>{current.title}</h3>
              <p style={{ margin: 0, fontSize: 12, lineHeight: 1.55, color: '#cbd5e1' }}>{current.body}</p>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 12 }}>
                <div style={{ display: 'flex', gap: 4 }} aria-hidden="true">{GUIDE_STEPS.map((item, index) => <span key={item.target} style={{ width: index === step ? 16 : 8, height: 3.5, borderRadius: 4, background: index === step ? '#fbbf24' : 'rgba(255,255,255,0.16)', transition: 'all 180ms ease' }} />)}</div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" onClick={() => setStep((n) => Math.max(0, n - 1))} disabled={step === 0} aria-label="Previous guide step" style={{ display: 'grid', placeItems: 'center', width: 28, height: 28, border: '1px solid rgba(255,255,255,0.14)', borderRadius: 7, background: '#0b1220', color: '#e2e8f0', cursor: step === 0 ? 'default' : 'pointer', opacity: step === 0 ? .4 : 1 }}><ChevronLeft size={15} /></button>
                  <button type="button" onClick={() => step === GUIDE_STEPS.length - 1 ? close() : setStep((n) => n + 1)} aria-label={step === GUIDE_STEPS.length - 1 ? 'Finish guide' : 'Next guide step'} style={{ display: 'grid', placeItems: 'center', width: 28, height: 28, border: 0, borderRadius: 7, background: 'linear-gradient(135deg, #f59e0b, #d97706)', color: '#04070d', cursor: 'pointer' }}>{step === GUIDE_STEPS.length - 1 ? <X size={14} /> : <ChevronRight size={15} />}</button>
                </div>
              </div>
            </div>
        </div>
      )}
    </section>
  );
}
