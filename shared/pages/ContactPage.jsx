/**
 * shared/pages/ContactPage.jsx
 * Dedicated Contact Us, Billing Support, Compliance & India Grievance Officer page.
 */

import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, Mail, ShieldCheck, Scale, Clock, MapPin, Send, CreditCard, Trash2, Globe2 } from 'lucide-react';
import SeoHead from '../seo/SeoHead';
import { OPERATOR_DETAILS, LEGAL_VERSION } from '../data/legal/termsData';
import { COUNTRIES, getCountryByCode } from '../data/countries';
import { SocialLinksBar } from '../ui/SocialBrandIcons';

const SUPPORTED_COUNTRY_CODES = new Set(COUNTRIES.map((c) => c.code));

const DESK_CARDS = [
  {
    title: 'General & Technical Support',
    email: OPERATOR_DETAILS.supportEmail,
    desc: 'Workspace help, Client & Master sweeps, RAM tuning, CSV/vCard, and Google Sheets exports.',
    sla: OPERATOR_DETAILS.slaSupport,
    icon: Mail,
    bg: 'rgba(16, 185, 129, 0.14)',
    color: '#6ee7b7'
  },
  {
    title: 'Billing, Invoices & Renewals',
    email: OPERATOR_DETAILS.supportEmail,
    desc: 'Razorpay UPI/INR payments, Stripe international cards, GST/VAT invoices, renewal cancellations, and duplicate-charge checks (all sales final — no refunds).',
    sla: OPERATOR_DETAILS.slaSupport,
    icon: CreditCard,
    bg: 'rgba(6, 182, 212, 0.14)',
    color: '#67e8f9'
  },
  {
    title: 'Privacy, Opt-Out & Grievance Officer',
    email: OPERATOR_DETAILS.supportEmail,
    desc: 'India DPDP Act 2023 & IT Rules 2021 Grievance Officer, business listing delisting, UK/EU GDPR, CCPA, AU APPs, and UAE PDPL requests.',
    sla: OPERATOR_DETAILS.slaPrivacyDelist,
    icon: Trash2,
    bg: 'rgba(245, 158, 11, 0.15)',
    color: '#fde68a'
  },
  {
    title: 'Legal Notices & DMCA Agent',
    email: OPERATOR_DETAILS.supportEmail,
    desc: 'Copyright takedowns (17 U.S.C. § 512 / Indian IT Act Sec. 79), abuse reports, and formal legal correspondence.',
    sla: OPERATOR_DETAILS.slaPrivacyDelist,
    icon: Scale,
    bg: 'rgba(148, 163, 184, 0.16)',
    color: '#e2e8f0'
  }
];

export default function ContactPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [topic, setTopic] = useState('support');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [country, setCountry] = useState(() => {
    const raw = new URLSearchParams(location.search || '').get('country') || '';
    const cc = raw.toUpperCase().trim();
    return SUPPORTED_COUNTRY_CODES.has(cc) ? cc : 'IN';
  });
  const [message, setMessage] = useState('');

  useEffect(() => {
    const raw = new URLSearchParams(location.search || '').get('country') || '';
    const cc = raw.toUpperCase().trim();
    if (SUPPORTED_COUNTRY_CODES.has(cc)) setCountry(cc);
  }, [location.search]);

  const market = getCountryByCode(country);

  function handleDraftEmail(e) {
    e.preventDefault();
    const dest = OPERATOR_DETAILS.supportEmail;
    const subject = `[Scraper ${topic.toUpperCase()} · ${country}] Inquiry from ${name.trim() || 'User'}`;
    const body = [
      `Name: ${name.trim() || '-'}`,
      `Reply Email: ${email.trim() || '-'}`,
      `Market / Country: ${country}`,
      `Topic: ${topic}`,
      '',
      message.trim() || '(Please describe your request or delisting URL here.)'
    ].join('\n');
    window.location.href = `mailto:${dest}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }

  return (
    <div className="sc-contact-shell">
      <SeoHead
        title="Contact Us, Billing Support & Grievance Officer (11 Sovereign Markets) | Scraper"
        description="Contact Scraper sales, custom city scrape desk, Razorpay/Stripe billing support, India Grievance Officer, and 48-hour Opt-Out / DMCA takedown team across 11 countries (IN, US, GB, AU, AE, CA, DE, FR, IE, NZ, SG)."
        path="/contact"
        breadcrumbs={[{ name: 'Scraper', path: '/' }, { name: 'Contact Us', path: '/contact' }]}
        schema={{
          '@type': 'ContactPage',
          name: 'Contact Scraper',
          url: 'https://scraper.co.in/contact',
          mainEntity: {
            '@type': 'ContactPoint',
            contactType: 'sales and customer service',
            email: OPERATOR_DETAILS.supportEmail,
            areaServed: COUNTRIES.map((c) => c.code),
            availableLanguage: ['English']
          }
        }}
      />

      <div style={{ maxWidth: 960, margin: '0 auto' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 18 }}>
          <button
            type="button"
            onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/'))}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 6,
              background: 'rgba(15, 23, 42, 0.9)', border: '1px solid rgba(255, 255, 255, 0.14)', borderRadius: 10,
              padding: '7px 13px', fontSize: 12.5, fontWeight: 700, color: '#f1f5f9', cursor: 'pointer'
            }}
          >
            <ArrowLeft size={14} /> Back
          </button>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, fontSize: 12, fontWeight: 700 }}>
            <Link to="/terms" style={{ color: '#cbd5e1', textDecoration: 'none' }}>Terms</Link>
            <Link to="/privacy" style={{ color: '#cbd5e1', textDecoration: 'none' }}>Privacy</Link>
            <Link to="/acceptable-use" style={{ color: '#cbd5e1', textDecoration: 'none' }}>Acceptable Use</Link>
            <Link to="/refund-policy" style={{ color: '#cbd5e1', textDecoration: 'none' }}>Refund Policy</Link>
            <Link to="/opt-out" style={{ color: '#fbbf24', textDecoration: 'none' }}>Opt-Out &amp; DMCA</Link>
          </div>
        </div>

        <section className="sc-contact-surface">
          <div style={{ marginBottom: 20 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, fontWeight: 800, color: '#6ee7b7', background: 'rgba(16, 185, 129, 0.14)', border: '1px solid rgba(52, 211, 153, 0.34)', padding: '4px 10px', borderRadius: 999 }}>
              <ShieldCheck size={13} /> Support · Billing · 11-Country Compliance &amp; Grievance Desk
            </span>
            <h1 style={{ margin: '10px 0 6px', fontSize: 'clamp(22px, 3vw, 32px)', fontWeight: 900, letterSpacing: '-0.025em', color: '#f8fafc' }}>
              Contact Scraper
            </h1>
            <p style={{ margin: 0, fontSize: 13.5, color: '#94a3b8', lineHeight: 1.55 }}>
              Reach our technical support, Razorpay/Stripe billing team, India Grievance Officer, or 48-hour Opt-Out &amp; DMCA compliance desk across all 11 countries (IN, US, GB, AU, AE, CA, DE, FR, IE, NZ, SG).
            </p>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: 12, marginBottom: 24 }}>
            {DESK_CARDS.map((card) => {
              const Icon = card.icon;
              return (
                <div key={card.title} style={{ padding: 14, borderRadius: 14, border: '1px solid rgba(255, 255, 255, 0.1)', background: 'rgba(7, 11, 20, 0.86)', display: 'flex', flexDirection: 'column', gap: 7, minWidth: 0 }}>
                  <div style={{ width: 34, height: 34, borderRadius: 9, background: card.bg, color: card.color, display: 'grid', placeItems: 'center' }}>
                    <Icon size={16} />
                  </div>
                  <h2 style={{ margin: 0, fontSize: 14, fontWeight: 800, color: '#f8fafc' }}>{card.title}</h2>
                  <p style={{ margin: 0, fontSize: 12, color: '#94a3b8', lineHeight: 1.5, flex: 1 }}>{card.desc}</p>
                  <a href={`mailto:${card.email}`} style={{ fontSize: 12.5, fontWeight: 800, color: card.color, textDecoration: 'none', wordBreak: 'break-all' }}>
                    {card.email}
                  </a>
                  <span style={{ fontSize: 10.5, color: '#64748b', fontWeight: 600 }}>Response SLA: {card.sla}</span>
                </div>
              );
            })}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', gap: 16, alignItems: 'start' }}>
            <form onSubmit={handleDraftEmail} style={{ padding: 16, borderRadius: 14, background: 'rgba(6, 11, 20, 0.9)', border: '1px solid rgba(255, 255, 255, 0.1)', display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
              <h2 style={{ margin: 0, fontSize: 15, fontWeight: 800, color: '#f8fafc' }}>Send a Direct Inquiry or Delisting Request</h2>
              <div className="sc-contact-form-row">
                <label htmlFor="contact-department" style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11.5, fontWeight: 700, color: '#cbd5e1', minWidth: 0 }}>
                  Department
                  <select id="contact-department" name="department" value={topic} onChange={(e) => setTopic(e.target.value)} style={{ width: '100%', height: 38, padding: '0 10px', borderRadius: 9, border: '1px solid rgba(255, 255, 255, 0.16)', background: '#0b1220', color: '#f8fafc', fontSize: 13 }}>
                    <option value="support">Technical Support</option>
                    <option value="billing">Billing &amp; Refunds</option>
                    <option value="privacy">Opt-Out / Privacy / Grievance</option>
                    <option value="dmca">DMCA / Takedown Notice</option>
                    <option value="legal">Legal &amp; Enterprise DPA</option>
                  </select>
                </label>
                <label htmlFor="contact-country" style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11.5, fontWeight: 700, color: '#cbd5e1', minWidth: 0 }}>
                  Country / Market
                  <select id="contact-country" name="country" value={country} onChange={(e) => setCountry(e.target.value)} style={{ width: '100%', height: 38, padding: '0 10px', borderRadius: 9, border: '1px solid rgba(255, 255, 255, 0.16)', background: '#0b1220', color: '#f8fafc', fontSize: 13 }}>
                    {COUNTRIES.map((c) => (
                      <option key={c.code} value={c.code}>{c.name} ({c.code})</option>
                    ))}
                  </select>
                </label>
              </div>
              <input id="contact-name" name="name" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name or organization" style={{ width: '100%', height: 40, padding: '0 12px', borderRadius: 9, border: '1px solid rgba(255, 255, 255, 0.16)', background: '#0b1220', color: '#f8fafc', fontSize: 14 }} />
              <input id="contact-email" name="email" required type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Your reply email address" style={{ width: '100%', height: 40, padding: '0 12px', borderRadius: 9, border: '1px solid rgba(255, 255, 255, 0.16)', background: '#0b1220', color: '#f8fafc', fontSize: 14 }} />
              <textarea id="contact-message" name="message" required rows={4} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Describe your question, order ID, or business listing URL to delist..." style={{ width: '100%', padding: 11, borderRadius: 9, border: '1px solid rgba(255, 255, 255, 0.16)', background: '#0b1220', color: '#f8fafc', fontSize: 14, resize: 'vertical' }} />
              <button type="submit" className="lp-btn lp-btn--md lp-btn--primary" style={{ justifyContent: 'center' }}>
                <Send size={14} /> Compose Email to {OPERATOR_DETAILS.supportEmail}
              </button>
            </form>

            <div style={{ padding: 16, borderRadius: 14, background: 'rgba(6, 11, 20, 0.9)', border: '1px solid rgba(255, 255, 255, 0.1)', display: 'flex', flexDirection: 'column', gap: 12, fontSize: 12.5, color: '#cbd5e1', lineHeight: 1.55, minWidth: 0 }}>
              <h2 style={{ margin: 0, fontSize: 15, fontWeight: 800, color: '#f8fafc' }}>Registered Operator &amp; Grievance Office</h2>
              <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                <MapPin size={15} color="#34d399" style={{ flexShrink: 0, marginTop: 2 }} />
                <div>
                  <strong style={{ color: '#f8fafc' }}>{OPERATOR_DETAILS.operatorName}</strong>
                  <div>{OPERATOR_DETAILS.jurisdictionCity}</div>
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                <Clock size={15} color="#fbbf24" style={{ flexShrink: 0, marginTop: 2 }} />
                <div>
                  <strong style={{ color: '#f8fafc' }}>Operating Hours</strong>
                  <div>{OPERATOR_DETAILS.supportHours}</div>
                </div>
              </div>
              <div style={{ padding: 11, borderRadius: 11, background: 'rgba(16, 185, 129, 0.12)', border: '1px solid rgba(52, 211, 153, 0.34)', fontSize: 12, color: '#6ee7b7' }}>
                <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <Globe2 size={14} /> {market.name} Market Desk ({market.currency})
                </strong>
                <div style={{ marginTop: 4, color: '#cbd5e1' }}>
                  Coverage: {market.adminHierarchy}. Payment Support: {market.paymentRail}.
                </div>
              </div>
              <div style={{ padding: 11, borderRadius: 11, background: 'rgba(15, 23, 42, 0.72)', border: '1px solid rgba(255, 255, 255, 0.09)', fontSize: 12 }}>
                <strong style={{ color: '#f8fafc' }}>India IT Rules 2021 &amp; DPDP Act 2023 Grievance Officer</strong>
                <div style={{ marginTop: 4, color: '#94a3b8' }}>
                  {OPERATOR_DETAILS.grievanceOfficer} · Direct Desk:{' '}
                  <a href={`mailto:${OPERATOR_DETAILS.supportEmail}`} style={{ color: '#34d399', fontWeight: 700, wordBreak: 'break-all' }}>{OPERATOR_DETAILS.supportEmail}</a>.
                  Verified opt-out &amp; DMCA delisting requests are actioned within 48 hours.
                </div>
              </div>
              <div style={{ padding: 11, borderRadius: 11, background: 'rgba(15, 23, 42, 0.72)', border: '1px solid rgba(255, 255, 255, 0.09)', fontSize: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <strong style={{ color: '#f8fafc' }}>Official Channels</strong>
                <SocialLinksBar compact />
              </div>
              <div style={{ fontSize: 11, color: '#94a3b8' }}>
                Compliance Policy Version {LEGAL_VERSION} · Active Sovereign Markets: {COUNTRIES.map((c) => c.code).join(', ')}.
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
