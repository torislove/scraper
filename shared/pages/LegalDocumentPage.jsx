/**
 * shared/pages/LegalDocumentPage.jsx
 * Reusable, printable compliance document layout with SEO head, cross-navigation tabs,
 * 5-country badge strip, and consistent Scraper branding (<= 500 lines).
 */

import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, ShieldCheck, Mail, Globe2 } from 'lucide-react';
import SeoHead from '../seo/SeoHead';
import { LEGAL_EFFECTIVE_DATE, LEGAL_VERSION, OPERATOR_DETAILS } from '../data/legal/termsData';
import '../mobile/mobileApp.css';

const LEGAL_NAV = [
  { to: '/terms', label: 'Terms of Service' },
  { to: '/privacy', label: 'Privacy Policy' },
  { to: '/acceptable-use', label: 'Acceptable Use' },
  { to: '/dpa', label: 'DPA' },
  { to: '/refund-policy', label: 'No-Refund Policy' },
  { to: '/opt-out', label: 'Opt-Out & DMCA' },
  { to: '/contact', label: 'Contact & Grievance' }
];

export default function LegalDocumentPage({
  title,
  seoTitle,
  seoDescription,
  path,
  subtitle,
  badge = '11-Country Compliance · IN · US · GB · AU · AE · CA · DE · FR · IE · NZ · SG',
  icon: Icon = ShieldCheck,
  accentBg = '#ecfdf5',
  accentColor = '#047857',
  sections = []
}) {
  const navigate = useNavigate();

  return (
    <div className="legal-shell">
      <SeoHead title={seoTitle || `${title} | Scraper`} description={seoDescription || subtitle} path={path} />

      <div className="legal-wrap">
        <div className="legal-topbar">
          <button
            type="button"
            className="legal-back-btn"
            onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/'))}
          >
            <ArrowLeft size={15} /> Back
          </button>

          <nav aria-label="Legal documents" className="legal-nav-scroll">
            {LEGAL_NAV.map((item) => {
              const active = item.to === path;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={`legal-nav-pill${active ? ' is-active' : ''}`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <article className="legal-article">
          <header style={{ borderBottom: '1px solid rgba(255,255,255,0.1)', paddingBottom: 20, marginBottom: 26 }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14, flexWrap: 'wrap' }}>
              <div style={{ width: 46, height: 46, borderRadius: 14, background: accentBg, color: accentColor, display: 'grid', placeItems: 'center', flexShrink: 0 }}>
                <Icon size={22} />
              </div>
              <div style={{ flex: 1, minWidth: 220 }}>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, fontWeight: 800, color: accentColor, background: accentBg, padding: '3px 10px', borderRadius: 999, marginBottom: 8 }}>
                  <Globe2 size={12} /> {badge}
                </div>
                <h1 style={{ margin: '0 0 6px', fontSize: 'clamp(22px, 3vw, 32px)', fontWeight: 900, letterSpacing: '-0.025em', color: '#f8fafc' }}>
                  {title}
                </h1>
                <p style={{ margin: 0, fontSize: 13.5, color: '#cbd5e1', lineHeight: 1.55 }}>{subtitle}</p>
                <div style={{ marginTop: 10, fontSize: 11.5, color: '#94a3b8', fontWeight: 600 }}>
                  Effective Date: {LEGAL_EFFECTIVE_DATE} · Policy Version: {LEGAL_VERSION} · Operator: {OPERATOR_DETAILS.operatorName} ({OPERATOR_DETAILS.jurisdictionCity})
                </div>
              </div>
            </div>
          </header>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
            {sections.map((sec) => (
              <section key={sec.id} id={sec.id} style={{ scrollMarginTop: 24 }}>
                <h2 style={{ margin: '0 0 10px', fontSize: 16.5, fontWeight: 800, color: '#f8fafc', letterSpacing: '-0.01em' }}>
                  {sec.heading}
                </h2>
                {(sec.paragraphs || []).map((p, idx) => (
                  <p key={idx} style={{ margin: '0 0 10px', fontSize: 13.5, color: '#cbd5e1', lineHeight: 1.7 }}>
                    {p}
                  </p>
                ))}
                {Array.isArray(sec.bullets) && sec.bullets.length > 0 && (
                  <ul style={{ margin: '8px 0 4px', paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {sec.bullets.map((b, idx) => (
                      <li key={idx} style={{ fontSize: 13.2, color: '#cbd5e1', lineHeight: 1.65 }}>
                        {b}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            ))}
          </div>

          <footer style={{ marginTop: 32, paddingTop: 20, borderTop: '1px solid rgba(255,255,255,0.1)', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, fontSize: 12.5, color: '#cbd5e1' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <Mail size={14} color="#34d399" />
              <span>Questions, takedowns, or opt-outs? Email </span>
              <a href={`mailto:${OPERATOR_DETAILS.supportEmail}`} style={{ color: '#fbbf24', fontWeight: 700 }}>{OPERATOR_DETAILS.supportEmail}</a>
            </div>
            <Link to="/contact" style={{ padding: '7px 14px', borderRadius: 10, background: 'linear-gradient(135deg, #f59e0b, #d97706)', color: '#04070d', textDecoration: 'none', fontWeight: 800, fontSize: 12 }}>
              Contact &amp; Grievance Desk
            </Link>
          </footer>
        </article>
      </div>
    </div>
  );
}
