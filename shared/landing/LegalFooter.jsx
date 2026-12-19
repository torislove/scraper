/**
 * shared/landing/LegalFooter.jsx
 * Balanced 4-column responsive legal & contact footer (Obsidian Dark + Porcelain Light).
 * Zero orphan columns across 360px -> 1920px viewports.
 */

import React from 'react';
import { Link } from 'react-router-dom';
import { ShieldCheck, Mail, Globe2 } from 'lucide-react';
import { OPERATOR_DETAILS, LEGAL_VERSION } from '../data/legal/termsData';
import { SocialLinksBar } from '../ui/SocialBrandIcons';

const PLATFORM_LINKS = [
  { to: '/command', label: 'Lead Command Center' },
  { to: '/pricing', label: 'Plans & Pricing' },
  { to: '/why-us', label: 'Why Scraper' },
  { to: '/google-maps-scraper', label: 'Google Maps Scraper' },
  { to: '/whatsapp-business-finder', label: 'WhatsApp Number Finder' },
  { to: '/directory', label: '11-Country Directory' }
];

const MARKET_LINKS = [
  { to: '/leads/in', label: 'India (IN)' },
  { to: '/leads/us', label: 'United States (US)' },
  { to: '/leads/gb', label: 'United Kingdom (GB)' },
  { to: '/leads/au', label: 'Australia (AU)' },
  { to: '/leads/ae', label: 'Dubai & UAE (AE)' },
  { to: '/leads/ca', label: 'Canada (CA)' },
  { to: '/leads/de', label: 'Germany (DE)' },
  { to: '/leads/fr', label: 'France (FR)' },
  { to: '/leads/ie', label: 'Ireland (IE)' },
  { to: '/leads/nz', label: 'New Zealand (NZ)' },
  { to: '/leads/sg', label: 'Singapore (SG)' }
];

const LEGAL_LINKS = [
  { to: '/terms', label: 'Terms of Service' },
  { to: '/privacy', label: 'Privacy Policy' },
  { to: '/acceptable-use', label: 'Acceptable Use & Anti-Spam' },
  { to: '/dpa', label: 'Data Processing Addendum' },
  { to: '/refund-policy', label: 'No-Refund Policy' },
  { to: '/opt-out', label: 'Opt-Out & DMCA (48h SLA)' }
];

export default function LegalFooter({ isMaster = false }) {
  const year = new Date().getFullYear();

  return (
    <footer className="sc-footer" aria-label="Site legal and contact footer">
      <div className="sc-footer__inner">
        <div className="sc-footer__grid">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="sc-footer__brand">
              <ShieldCheck size={17} color="#10b981" />
              <span>{isMaster ? 'Scraper Master' : 'Scraper'}</span>
            </div>
            <p className="sc-footer__desc">
              Every Zone. Every Number. Zero Noise. Made in India — public commercial-data indexing across 11 sovereign nations (IN, US, GB, AU, AE, CA, DE, FR, IE, NZ, SG).
            </p>
            <div className="sc-footer__compliance">
              <Globe2 size={12} /> DPDP · CFAA/CCPA · UK/EU GDPR · PIPEDA · APPs · PDPL · PDPA
            </div>
            <div style={{ marginTop: 4 }}>
              <SocialLinksBar compact />
            </div>
          </div>

          <div>
            <div className="sc-footer__heading">Platform</div>
            <div className="sc-footer__list">
              {PLATFORM_LINKS.map((item) => (
                <Link key={item.to} to={item.to} className="sc-footer__link">
                  {item.label}
                </Link>
              ))}
            </div>
          </div>

          <div>
            <div className="sc-footer__heading">11 Markets &amp; Guides</div>
            <div className="sc-footer__list sc-footer__list--markets">
              {MARKET_LINKS.map((item) => (
                <Link key={item.to} to={item.to} className="sc-footer__link">
                  {item.label}
                </Link>
              ))}
            </div>
          </div>

          <div>
            <div className="sc-footer__heading">Legal &amp; Contact</div>
            <div className="sc-footer__list">
              {LEGAL_LINKS.slice(0, 4).map((item) => (
                <Link key={item.to} to={item.to} className="sc-footer__link">
                  {item.label}
                </Link>
              ))}
              <Link to="/contact" className="sc-footer__link sc-footer__link--accent">
                <Mail size={13} /> Contact &amp; Grievance Desk
              </Link>
              <a href={`mailto:${OPERATOR_DETAILS.supportEmail}`} className="sc-footer__link">
                {OPERATOR_DETAILS.supportEmail}
              </a>
              <span className="sc-footer__note">
                {OPERATOR_DETAILS.jurisdictionCity} · 48h Delisting SLA
              </span>
            </div>
          </div>
        </div>

        <div className="sc-footer__bottom">
          <span>© {year} {OPERATOR_DETAILS.operatorName}. All rights reserved. Public commercial data only.</span>
          <span className="sc-footer__bottom-links">
            <Link to="/terms" className="sc-footer__link">Terms</Link>
            <Link to="/privacy" className="sc-footer__link">Privacy</Link>
            <Link to="/acceptable-use" className="sc-footer__link">Anti-Spam</Link>
            <Link to="/refund-policy" className="sc-footer__link">No-Refunds</Link>
            <Link to="/opt-out" className="sc-footer__link">Opt-Out</Link>
            <Link to="/contact" className="sc-footer__link">Contact</Link>
            <span>v{LEGAL_VERSION}</span>
          </span>
        </div>
      </div>
    </footer>
  );
}
