/**
 * shared/auth/TermsConsentBox.jsx
 * Mandatory unchecked-by-default affirmative legal consent checkbox for Login, Signup & Google SSO.
 */

import React from 'react';
import { LEGAL_VERSION } from '../data/legal/termsData';

export const TERMS_REQUIRED_MSG =
  'Please confirm you accept Scraper\'s Terms of Service, Privacy Policy, Acceptable Use, Refund Policy, and DPA before signing in.';

export default function TermsConsentBox({ accepted, onChange, highlighted = false }) {
  return (
    <div
      className={`sc-terms-consent${highlighted ? ' is-highlighted' : ''}`}
      style={{
        margin: '10px 0 12px',
        padding: '10px 12px',
        borderRadius: 11,
        border: highlighted ? '1.5px solid #ef4444' : '1px solid rgba(255, 255, 255, 0.12)',
        background: highlighted ? 'rgba(127, 29, 29, 0.28)' : 'rgba(255, 255, 255, 0.04)',
        transition: 'border-color 150ms ease, background 150ms ease'
      }}
    >
      <label
        htmlFor="auth-accept-terms"
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          gap: 9,
          cursor: 'pointer',
          fontSize: 12,
          lineHeight: 1.5,
          color: '#cbd5e1',
          fontWeight: 500
        }}
      >
        <input
          id="auth-accept-terms"
          name="acceptedTerms"
          type="checkbox"
          required
          checked={Boolean(accepted)}
          onChange={(e) => onChange?.(e.target.checked)}
          style={{
            marginTop: 3,
            width: 15,
            height: 15,
            accentColor: '#10b981',
            cursor: 'pointer',
            flexShrink: 0
          }}
        />
        <span>
          I confirm I am 18+, acting for lawful B2B commercial purposes, and agree to Scraper&apos;s{' '}
          <a href="/terms" target="_blank" rel="noopener noreferrer" style={{ color: '#fbbf24', fontWeight: 700, textDecoration: 'underline' }}>
            Terms of Service
          </a>
          ,{' '}
          <a href="/privacy" target="_blank" rel="noopener noreferrer" style={{ color: '#fbbf24', fontWeight: 700, textDecoration: 'underline' }}>
            Privacy Policy
          </a>
          ,{' '}
          <a href="/acceptable-use" target="_blank" rel="noopener noreferrer" style={{ color: '#fbbf24', fontWeight: 700, textDecoration: 'underline' }}>
            Acceptable Use &amp; Anti-Spam Rules
          </a>
          ,{' '}
          <a href="/refund-policy" target="_blank" rel="noopener noreferrer" style={{ color: '#fbbf24', fontWeight: 700, textDecoration: 'underline' }}>
            No-Refund Policy
          </a>
          , and{' '}
          <a href="/dpa" target="_blank" rel="noopener noreferrer" style={{ color: '#fbbf24', fontWeight: 700, textDecoration: 'underline' }}>
            DPA
          </a>{' '}
          <span style={{ color: '#94a3b8', fontSize: 11 }}>(v{LEGAL_VERSION})</span>.
        </span>
      </label>
    </div>
  );
}
