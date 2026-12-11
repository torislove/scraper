/**
 * hud/WhiteOpsPage.jsx
 * Thin wrapper that applies the White Ops tactical theme scope
 * (white canvas, tactical grid, faint scanlines, chamfered accents)
 * to any public page without touching the page's own markup.
 */

import React from 'react';
import './whiteOps.css';

export default function WhiteOpsPage({ children }) {
  return (
    <div className="white-ops" style={{ minHeight: '100dvh', position: 'relative' }}>
      {children}
    </div>
  );
}
