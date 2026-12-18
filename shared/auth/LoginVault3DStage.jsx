import React from 'react';
import LazyBrandPin from '../three/LazyBrandPin';

/**
 * shared/auth/LoginVault3DStage.jsx
 * Clean 3D 24K Gold & Sapphire Pin beacon with concentric orbital glass rings.
 * Zero legacy vertical thumbnails — built for every industry across 5 countries.
 */
export default function LoginVault3DStage({ variant = 'client' }) {
  const isMaster = variant === 'master';
  return (
    <div className="login-vault-3d" aria-hidden="true">
      <div className="login-vault-3d__pin-halo">
        <span className="login-vault-3d__ring login-vault-3d__ring--a" />
        <span className="login-vault-3d__ring login-vault-3d__ring--b" />
        <LazyBrandPin size={62} />
      </div>
      <div className="login-vault-3d__label">
        <b>{isMaster ? 'Territory Telemetry · Live' : 'Every Industry. Every Zone.'}</b>
        <span>5 countries · Phones · Emails · 0 duplicates</span>
      </div>
    </div>
  );
}
