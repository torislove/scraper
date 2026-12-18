/**
 * shared/ui/SocialBrandIcons.jsx
 * Authentic vector brand icons for YouTube, Instagram, and X, plus the reusable SocialLinksBar.
 */

import React from 'react';
import { getActiveSocialChannels } from '../data/socialLinks';

export function YouTubeBrandIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ flexShrink: 0, display: 'block' }}>
      <path
        fill="#FF0000"
        d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814z"
      />
      <path fill="#FFFFFF" d="M9.545 15.568V8.432L15.818 12l-6.273 3.568z" />
    </svg>
  );
}

export function InstagramBrandIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ flexShrink: 0, display: 'block' }}>
      <defs>
        <radialGradient id="scraperIgGrad" cx="30%" cy="107%" r="150%">
          <stop offset="0%" stopColor="#fdf497" />
          <stop offset="5%" stopColor="#fdf497" />
          <stop offset="45%" stopColor="#fd5949" />
          <stop offset="60%" stopColor="#d6249f" />
          <stop offset="90%" stopColor="#285AEB" />
        </radialGradient>
      </defs>
      <rect width="24" height="24" rx="6" fill="url(#scraperIgGrad)" />
      <rect x="4.5" y="4.5" width="15" height="15" rx="4.2" fill="none" stroke="#FFFFFF" strokeWidth="1.8" />
      <circle cx="12" cy="12" r="3.6" fill="none" stroke="#FFFFFF" strokeWidth="1.8" />
      <circle cx="16.4" cy="7.6" r="1.15" fill="#FFFFFF" />
    </svg>
  );
}

export function XBrandIcon({ size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ flexShrink: 0, display: 'block' }}>
      <path
        fill="#0F172A"
        d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"
      />
    </svg>
  );
}

const ICONS_BY_ID = {
  youtube: YouTubeBrandIcon,
  instagram: InstagramBrandIcon,
  x: XBrandIcon
};

export function SocialLinksBar({ compact = false }) {
  const active = getActiveSocialChannels();
  if (!active.length) return null;

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
      {active.map((ch) => {
        const Icon = ICONS_BY_ID[ch.id] || YouTubeBrandIcon;
        return (
          <a
            key={ch.id}
            href={ch.url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={ch.ariaLabel || ch.label}
            title={`${ch.label} (${ch.handle || ch.url})`}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 7,
              height: compact ? 32 : 34,
              padding: compact ? '0 10px' : '0 12px',
              borderRadius: 10,
              border: '1px solid #e2e8f0',
              background: '#f8fafc',
              color: '#0f172a',
              fontSize: 12,
              fontWeight: 750,
              textDecoration: 'none',
              boxShadow: '0 2px 6px -4px rgba(15, 23, 42, 0.14)'
            }}
          >
            <Icon size={compact ? 16 : 17} />
            <span>{ch.label}</span>
          </a>
        );
      })}
    </div>
  );
}
