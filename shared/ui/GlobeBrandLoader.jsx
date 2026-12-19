import React, { useId } from 'react';
import './globeLoader.css';

/**
 * shared/ui/GlobeBrandLoader.jsx
 * Pure Obsidian <16ms Branded Orbital Globe + 24K Gold Scraper Pin Loader.
 * Powers route transitions, lead table hydration, and folder vault loading states.
 */
export default function GlobeBrandLoader({
  fullScreen = false,
  compact = false,
  message = 'Syncing global telemetry…',
  subMessage = 'Loading verified contacts across your active zones',
  badge = '11 Sovereign Countries · Live Telemetry',
  showSkeletons = false,
  skeletonCount = 5
}) {
  const uid = useId().replace(/:/g, '');
  const goldId = `sc-gl-gold-${uid}`;
  const globeId = `sc-gl-bg-${uid}`;

  return (
    <div
      className={`sc-globe-loader${fullScreen ? ' sc-globe-loader--fullscreen' : ''}${compact ? ' sc-globe-loader--compact' : ''}`}
      role="status"
      aria-busy="true"
      aria-label={message}
    >
      <div className="sc-globe-stage" style={!message && !subMessage ? { marginBottom: 0 } : undefined} aria-hidden="true">
        <span className="sc-globe-halo" />
        <span className="sc-globe-radar" />
        <span className="sc-globe-ring" />
        <span className="sc-globe-ring sc-globe-ring--inner" />
        <svg viewBox="0 0 96 96" fill="none" className="sc-globe-svg">
          <defs>
            <radialGradient id={globeId} cx="42%" cy="34%" r="68%">
              <stop offset="0%" stopColor="#0f172a" />
              <stop offset="70%" stopColor="#060b16" />
              <stop offset="100%" stopColor="#02050b" />
            </radialGradient>
            <linearGradient id={goldId} x1="20%" y1="0%" x2="80%" y2="100%">
              <stop offset="0%" stopColor="#fde68a" />
              <stop offset="40%" stopColor="#f59e0b" />
              <stop offset="100%" stopColor="#b45309" />
            </linearGradient>
          </defs>
          <circle cx="48" cy="48" r="39" fill={`url(#${globeId})`} stroke="rgba(251,191,36,0.34)" strokeWidth="1.2" />
          <ellipse cx="48" cy="48" rx="39" ry="15" stroke="rgba(56,189,248,0.28)" strokeWidth="1" />
          <ellipse cx="48" cy="48" rx="19" ry="39" stroke="rgba(52,211,153,0.24)" strokeWidth="1" />
          <line x1="9" y1="48" x2="87" y2="48" stroke="rgba(255,255,255,0.12)" strokeWidth="0.8" />
          <circle cx="24" cy="36" r="2.2" fill="#34d399" />
          <circle cx="71" cy="39" r="2.2" fill="#38bdf8" />
          <circle cx="66" cy="64" r="2" fill="#fbbf24" />
          <g transform="translate(32 31.75) scale(0.5)">
            <g className="sc-globe-pin-float">
              <path
                d="M32 4.4C19.5 4.4 9.3 14.6 9.3 27.1C9.3 39 20.3 49.4 32 60.6C43.7 49.4 54.7 39 54.7 27.1C54.7 14.6 44.5 4.4 32 4.4Z"
                fill={`url(#${goldId})`}
                stroke="#78350F"
                strokeWidth="1.5"
              />
              <text
                x="32"
                y="35"
                textAnchor="middle"
                fill="#FFFFFF"
                fontFamily="Space Grotesk, Inter, system-ui, sans-serif"
                fontSize="24"
                fontWeight="900"
              >
                S
              </text>
            </g>
          </g>
        </svg>
      </div>

      {message ? <h2 className="sc-globe-title">{message}</h2> : null}
      {subMessage ? <p className="sc-globe-sub">{subMessage}</p> : null}
      {badge ? (
        <div className="sc-globe-telemetry">
          <span className="sc-globe-dot" />
          <span>{badge}</span>
        </div>
      ) : null}

      {showSkeletons && (
        <div className="sc-lead-skeletons" aria-hidden="true">
          {Array.from({ length: skeletonCount }).map((_, idx) => (
            <div key={idx} className="sc-lead-skel-row" style={{ animationDelay: `${idx * 90}ms` }} />
          ))}
        </div>
      )}
    </div>
  );
}
