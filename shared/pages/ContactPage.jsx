/**
 * shared/pages/ContactPage.jsx
 * Dedicated Contact Us, Billing Support, Compliance & India Grievance Officer page.
 */

import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, Mail, ShieldCheck, Scale, Clock, MapPin, Send, CreditCard, Trash2, Globe2 } from 'lucide-react';
import SeoHead from '../seo/SeoHead';
import { OPERATOR_DETAILS, LEGAL_VERSION } from '../data/legal/termsData';
import { getCountryByCode } from '../data/countries';
import { SocialLinksBar } from '../ui/SocialBrandIcons';

const SUPPORTED_COUNTRY_CODES = new Set(['IN', 'US', 'GB', 'AU', 'AE']);

const DESK_CARDS = [
  {
    title: 'General & Technical Support',
    email: OPERATOR_DETAILS.supportEmail,
    desc: 'Workspace help, Client & Master sweeps, RAM tuning, CSV/vCard, and Google Sheets exports.',
    sla: OPERATOR_DETAILS.slaSupport,
    icon: Mail,
    bg: '#ecfdf5',
    color: '#047857'
  },
  {
    title: 'Billing, Invoices & Renewals',
    email: OPERATOR_DETAILS.supportEmail,
    desc: 'Razorpay UPI/INR payments, Stripe international cards, GST/VAT invoices, renewal cancellations, and duplicate-charge checks (all sales final — no refunds).',
    sla: OPERATOR_DETAILS.slaSupport,
    icon: CreditCard,
    bg: '#eff6ff',
    color: '#0369a1'
  },
  {
    title: 'Privacy, Opt-Out & Grievance Officer',
    email: OPERATOR_DETAILS.supportEmail,
    desc: 'India DPDP Act 2023 & IT Rules 2021 Grievance Officer, business listing delisting, UK/EU GDPR, CCPA, AU APPs, and UAE PDPL requests.',
    sla: OPERATOR_DETAILS.slaPrivacyDelist,
    icon: Trash2,
    bg: '#fffbeb',
    color: '#b45309'
  },
  {
    title: 'Legal Notices & DMCA Agent',
    email: OPERATOR_DETAILS.supportEmail,
    desc: 'Copyright takedowns (17 U.S.C. § 512 / Indian IT Act Sec. 79), abuse reports, and formal legal correspondence.',
    sla: OPERATOR_DETAILS.slaPrivacyDelist,
    icon: Scale,
    bg: '#f1f5f9',
    color: 'var(--sc-ink)'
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
    <div style={{ minHeight: '100dvh', background: 'var(--sc-surface-2)', color: 'var(--sc-ink)', padding: '32px 16px 64px', fontFamily: 'Inter, system-ui, sans-serif' }}>
      <SeoHead
        title="Contact Us, Billing Support & Grievance Officer (IN, US, UK, AU, UAE) | Scraper"
        description="Contact Scraper sales, custom city scrape desk, Razorpay/Stripe billing support, India DPDP & IT Rules Grievance Officer, and 48-hour Opt-Out / DMCA takedown team across India, US, UK, Australia & UAE."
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
            areaServed: ['IN', 'US', 'GB', 'AU', 'AE'],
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
              background: 'var(--sc-surface)', border: '1px solid var(--sc-border-strong)', borderRadius: 10,
              padding: '7px 13px', fontSize: 12.5, fontWeight: 700, color: 'var(--sc-ink-2)', cursor: 'pointer'
            }}
          >
            <ArrowLeft size={14} /> Back
          </button>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, fontSize: 12, fontWeight: 700 }}>
            <Link to="/terms" style={{ color: 'var(--sc-ink-2)', textDecoration: 'none' }}>Terms</Link>
            <Link to="/privacy" style={{ color: 'var(--sc-ink-2)', textDecoration: 'none' }}>Privacy</Link>
            <Link to="/acceptable-use" style={{ color: 'var(--sc-ink-2)', textDecoration: 'none' }}>Acceptable Use</Link>
            <Link to="/refund-policy" style={{ color: 'var(--sc-ink-2)', textDecoration: 'none' }}>Refund Policy</Link>
            <Link to="/opt-out" style={{ color: 'var(--sc-ink-2)', textDecoration: 'none' }}>Opt-Out &amp; DMCA</Link>
          </div>
        </div>

        <section style={{ background: 'var(--sc-surface)', borderRadius: 20, border: '1px solid var(--sc-border)', padding: 'clamp(22px, 4vw, 40px)', boxShadow: '0 10px 30px -18px rgba(15, 23, 42, 0.14)' }}>
          <div style={{ marginBottom: 24 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, fontWeight: 800, color: '#047857', background: '#ecfdf5', padding: '4px 10px', borderRadius: 999 }}>
              <ShieldCheck size={13} /> Support · Billing · 5-Country Compliance &amp; Grievance Desk
            </span>
            <h1 style={{ margin: '10px 0 6px', fontSize: 'clamp(24px, 3vw, 34px)', fontWeight: 900, letterSpacing: '-0.025em', color: 'var(--sc-ink)' }}>
              Contact Scraper
            </h1>
            <p style={{ margin: 0, fontSize: 14, color: 'var(--sc-ink-2)', lineHeight: 1.6 }}>
              Reach our technical support, Razorpay/Stripe billing team, India Grievance Officer, or 48-hour Opt-Out &amp; DMCA compliance desk across India, US, UK, Australia, and UAE.
            </p>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14, marginBottom: 28 }}>
            {DESK_CARDS.map((card) => {
              const Icon = card.icon;
              return (
                <div key={card.title} style={{ padding: 18, borderRadius: 16, border: '1px solid var(--sc-border)', background: 'var(--sc-surface)', display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ width: 38, height: 38, borderRadius: 10, background: card.bg, color: card.color, display: 'grid', placeItems: 'center' }}>
                    <Icon size={18} />
                  </div>
                  <h2 style={{ margin: 0, fontSize: 15, fontWeight: 800, color: 'var(--sc-ink)' }}>{card.title}</h2>
                  <p style={{ margin: 0, fontSize: 12.5, color: 'var(--sc-ink-2)', lineHeight: 1.55, flex: 1 }}>{card.desc}</p>
                  <a href={`mailto:${card.email}`} style={{ fontSize: 13, fontWeight: 800, color: card.color, textDecoration: 'none', wordBreak: 'break-all' }}>
                    {card.email}
                  </a>
                  <span style={{ fontSize: 11, color: 'var(--sc-ink-muted)', fontWeight: 600 }}>Response SLA: {card.sla}</span>
                </div>
              );
            })}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))', gap: 20, alignItems: 'start' }}>
            <form onSubmit={handleDraftEmail} style={{ padding: 20, borderRadius: 16, background: 'var(--sc-surface-2)', border: '1px solid var(--sc-border)', display: 'flex', flexDirection: 'column', gap: 12 }}>
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: 'var(--sc-ink)' }}>Send a Direct Inquiry or Delisting Request</h2>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontWeight: 700, color: 'var(--sc-ink-2)' }}>
                  Department
                  <select value={topic} onChange={(e) => setTopic(e.target.value)} style={{ height: 38, padding: '0 10px', borderRadius: 9, border: '1px solid var(--sc-border-strong)', background: 'var(--sc-surface)', fontSize: 12.5 }}>
                    <option value="support">Technical Support</option>
                    <option value="billing">Billing &amp; Refunds</option>
                    <option value="privacy">Opt-Out / Privacy / Grievance</option>
                    <option value="dmca">DMCA / Takedown Notice</option>
                    <option value="legal">Legal &amp; Enterprise DPA</option>
                  </select>
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontWeight: 700, color: 'var(--sc-ink-2)' }}>
                  Country / Market
                  <select value={country} onChange={(e) => setCountry(e.target.value)} style={{ height: 38, padding: '0 10px', borderRadius: 9, border: '1px solid var(--sc-border-strong)', background: 'var(--sc-surface)', fontSize: 12.5 }}>
                    <option value="IN">India (IN)</option>
                    <option value="US">United States (US)</option>
                    <option value="GB">United Kingdom (GB)</option>
                    <option value="AU">Australia (AU)</option>
                    <option value="AE">United Arab Emirates (AE)</option>
                  </select>
                </label>
              </div>
              <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name or organization" style={{ height: 38, padding: '0 12px', borderRadius: 9, border: '1px solid var(--sc-border-strong)', background: 'var(--sc-surface)', fontSize: 13 }} />
              <input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Your reply email address" style={{ height: 38, padding: '0 12px', borderRadius: 9, border: '1px solid var(--sc-border-strong)', background: 'var(--sc-surface)', fontSize: 13 }} />
              <textarea required rows={4} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Describe your question, order ID, or business listing URL to delist..." style={{ padding: 12, borderRadius: 9, border: '1px solid var(--sc-border-strong)', background: 'var(--sc-surface)', fontSize: 13, resize: 'vertical' }} />
              <button type="submit" className="lp-btn lp-btn--md lp-btn--primary">
                <Send size={14} /> Compose Email to {OPERATOR_DETAILS.supportEmail}
              </button>
            </form>

            <div style={{ padding: 20, borderRadius: 16, background: 'var(--sc-surface-2)', border: '1px solid var(--sc-border)', display: 'flex', flexDirection: 'column', gap: 14, fontSize: 13, color: 'var(--sc-ink-2)', lineHeight: 1.6 }}>
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: 'var(--sc-ink)' }}>Registered Operator &amp; Grievance Office</h2>
              <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                <MapPin size={16} color="#047857" style={{ flexShrink: 0, marginTop: 2 }} />
                <div>
                  <strong>{OPERATOR_DETAILS.operatorName}</strong>
                  <div>{OPERATOR_DETAILS.jurisdictionCity}</div>
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                <Clock size={16} color="#047857" style={{ flexShrink: 0, marginTop: 2 }} />
                <div>
                  <strong>Operating Hours</strong>
                  <div>{OPERATOR_DETAILS.supportHours}</div>
                </div>
              </div>
              <div style={{ padding: 12, borderRadius: 12, background: '#ecfdf5', border: '1px solid #a7f3d0', fontSize: 12.2, color: '#065f46' }}>
                <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <Globe2 size={14} /> {market.name} Market Desk ({market.currency})
                </strong>
                <div style={{ marginTop: 4 }}>
                  Coverage: {market.adminHierarchy}. Payment Support: {market.paymentRail}.
                </div>
              </div>
              <div style={{ padding: 12, borderRadius: 12, background: 'var(--sc-surface)', border: '1px solid var(--sc-border)', fontSize: 12.2 }}>
                <strong>India IT Rules 2021 &amp; DPDP Act 2023 Grievance Officer</strong>
                <div style={{ marginTop: 4 }}>
                  {OPERATOR_DETAILS.grievanceOfficer} · Direct Desk:{' '}
                  <a href={`mailto:${OPERATOR_DETAILS.supportEmail}`} style={{ color: '#047857', fontWeight: 700 }}>{OPERATOR_DETAILS.supportEmail}</a>.
                  Verified opt-out &amp; DMCA delisting requests are actioned within 48 hours.
                </div>
              </div>
              <div style={{ padding: 12, borderRadius: 12, background: 'var(--sc-surface)', border: '1px solid var(--sc-border)', fontSize: 12.2, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <strong>Official Channels</strong>
                <SocialLinksBar compact />
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--sc-ink-muted)' }}>
                Compliance Policy Version {LEGAL_VERSION} · Active Sovereign Markets: IN, US, GB, AU, AE.
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
