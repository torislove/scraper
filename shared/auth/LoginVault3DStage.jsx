import React from 'react';
import GlobeBrandLoader from '../ui/GlobeBrandLoader';

/**
 * shared/auth/LoginVault3DStage.jsx
 * Pure Obsidian Orbital Globe + 24K Gold Scraper Pin beacon stage
 * with live extraction telemetry badges for Client & Master portals.
 */
export default function LoginVault3DStage({ variant = 'client' }) {
  const isMaster = variant === 'master';
  return (
    <div className="login-vault-3d" aria-hidden="true">
      <div style={{ width: 68, height: 68, flexShrink: 0, display: 'grid', placeItems: 'center' }}>
        <GlobeBrandLoader compact message="" subMessage="" badge="" />
      </div>
      <div className="login-vault-3d__label">
        <b>{isMaster ? 'Territory Telemetry · Live Fleet' : 'Every Industry. Every Zone.'}</b>
        <span>11 countries · Verified mobiles · Zero duplicates</span>
        <div className="login-vault-3d__telemetry">
          <span className="login-vault-3d__pill">Mobile + WA</span>
          <span className="login-vault-3d__pill" style={{ animationDelay: '0.4s' }}>Emails</span>
          <span className="login-vault-3d__pill" style={{ animationDelay: '0.8s' }}>6 Socials</span>
        </div>
      </div>
    </div>
  );
}
