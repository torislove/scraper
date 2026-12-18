import React from 'react';

const TONE_MAP = {
  gold: { bg: 'rgba(245, 158, 11, 0.16)', color: '#fde68a', border: 'rgba(251, 191, 36, 0.36)' },
  sapphire: { bg: 'rgba(6, 182, 212, 0.16)', color: '#67e8f9', border: 'rgba(56, 189, 248, 0.36)' },
  emerald: { bg: 'rgba(16, 185, 129, 0.16)', color: '#6ee7b7', border: 'rgba(52, 211, 153, 0.36)' },
  rose: { bg: 'rgba(244, 63, 94, 0.16)', color: '#fda4af', border: 'rgba(251, 113, 133, 0.36)' },
  neutral: { bg: 'rgba(15, 23, 42, 0.85)', color: '#cbd5e1', border: 'rgba(255, 255, 255, 0.12)' }
};

export function IntentPill({ icon: Icon, children, tone = 'gold', onClick, active = true }) {
  const t = TONE_MAP[tone] || TONE_MAP.gold;
  const Comp = onClick ? 'button' : 'span';
  return (
    <Comp
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className="lp-intent-pill"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 5,
        height: 24,
        padding: '0 8px',
        borderRadius: 6,
        fontSize: 11,
        fontWeight: 600,
        fontFamily: 'var(--lp-font-sans)',
        background: active ? t.bg : 'rgba(15, 23, 42, 0.72)',
        color: active ? t.color : '#94a3b8',
        border: `1px solid ${active ? t.border : 'rgba(255, 255, 255, 0.1)'}`,
        cursor: onClick ? 'pointer' : 'default',
        opacity: active ? 1 : 0.72,
        whiteSpace: 'nowrap',
        transition: 'background 90ms ease, border-color 90ms ease, opacity 90ms ease'
      }}
    >
      {Icon && <Icon size={11} aria-hidden="true" />}
      <span>{children}</span>
    </Comp>
  );
}

export function LiveBadge({ status = 'live', label }) {
  const isLive = status === 'live' || status === 'open';
  const isConnecting = status === 'connecting';
  const dot = isLive ? '#34d399' : isConnecting ? '#fbbf24' : '#fb7185';
  const bg = isLive ? 'rgba(16, 185, 129, 0.15)' : isConnecting ? 'rgba(245, 158, 11, 0.15)' : 'rgba(244, 63, 94, 0.15)';
  const fg = isLive ? '#6ee7b7' : isConnecting ? '#fde68a' : '#fda4af';
  const text = label || (isLive ? 'LIVE' : isConnecting ? 'CONNECTING' : 'OFFLINE');

  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        padding: '4px 9px',
        borderRadius: 999,
        fontSize: 10.5,
        fontWeight: 700,
        letterSpacing: '0.04em',
        background: bg,
        color: fg,
        border: `1px solid ${dot}33`
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: 6,
          height: 6,
          borderRadius: '50%',
          background: dot,
          boxShadow: isLive ? '0 0 0 3px rgba(5, 150, 105, 0.16)' : 'none'
        }}
      />
      <span>{text}</span>
    </span>
  );
}

export function Skeleton({ width = '100%', height = 18, radius = 8, className = '' }) {
  return (
    <span
      className={`lp-shimmer ${className}`}
      aria-hidden="true"
      style={{ display: 'inline-block', width, height, borderRadius: radius }}
    />
  );
}

export function EmptyState({ icon: Icon, title, description, action }) {
  return (
    <div className="lp-empty-state" style={{ padding: '42px 16px', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
      {Icon && (
        <div
          style={{
            width: 48,
            height: 48,
            borderRadius: 14,
            background: 'rgba(245, 158, 11, 0.12)',
            border: '1px solid rgba(251, 191, 36, 0.3)',
            color: '#fbbf24',
            display: 'grid',
            placeItems: 'center',
            boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.08)'
          }}
        >
          <Icon size={20} />
        </div>
      )}
      <div style={{ fontSize: 14.5, fontWeight: 750, color: '#f8fafc', letterSpacing: '-0.01em' }}>{title}</div>
      {description && (
        <div style={{ fontSize: 12.5, color: '#94a3b8', maxWidth: 380, lineHeight: 1.5 }}>{description}</div>
      )}
      {action && <div style={{ marginTop: 6 }}>{action}</div>}
    </div>
  );
}
