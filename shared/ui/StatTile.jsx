import React, { useEffect, useRef, useState } from 'react';

const TONES = {
  gold: {
    bg: 'rgba(245, 158, 11, 0.14)',
    color: '#fbbf24',
    ring: 'rgba(251, 191, 36, 0.34)',
    bar: 'linear-gradient(90deg, #d97706, #fbbf24)',
    glow: 'rgba(245, 158, 11, 0.16)'
  },
  emerald: {
    bg: 'rgba(16, 185, 129, 0.14)',
    color: '#34d399',
    ring: 'rgba(52, 211, 153, 0.34)',
    bar: 'linear-gradient(90deg, #059669, #34d399)',
    glow: 'rgba(16, 185, 129, 0.16)'
  },
  sapphire: {
    bg: 'rgba(6, 182, 212, 0.14)',
    color: '#38bdf8',
    ring: 'rgba(56, 189, 248, 0.34)',
    bar: 'linear-gradient(90deg, #0891b2, #22d3ee)',
    glow: 'rgba(6, 182, 212, 0.16)'
  },
  rose: {
    bg: 'rgba(244, 63, 94, 0.14)',
    color: '#fb7185',
    ring: 'rgba(251, 113, 133, 0.34)',
    bar: 'linear-gradient(90deg, #e11d48, #fb7185)',
    glow: 'rgba(244, 63, 94, 0.16)'
  }
};

function useAnimatedNumber(target) {
  const isNumeric = typeof target === 'number' && Number.isFinite(target);
  const [display, setDisplay] = useState(isNumeric ? target : 0);
  const prevRef = useRef(isNumeric ? target : 0);

  useEffect(() => {
    if (!isNumeric) return undefined;
    const start = prevRef.current;
    const end = target;
    if (start === end) {
      setDisplay(end);
      return undefined;
    }
    const startTime = performance.now();
    const duration = 280;
    let rafId;
    const step = (now) => {
      const t = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const next = Math.round(start + (end - start) * eased);
      setDisplay(start >= 0 && end >= 0 ? Math.max(0, next) : next);
      if (t < 1) rafId = requestAnimationFrame(step);
      else prevRef.current = end;
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [target, isNumeric]);

  return isNumeric ? display.toLocaleString() : String(target ?? '');
}

export default function StatTile({
  label,
  value,
  sub,
  icon: Icon,
  tone = 'gold',
  pulse = false,
  pct = null,
  active = false,
  badge = '',
  onClick
}) {
  const t = TONES[tone] || TONES.gold;
  const formatted = useAnimatedNumber(value);
  const Comp = onClick ? 'button' : 'div';
  const clampedPct = typeof pct === 'number' && Number.isFinite(pct)
    ? Math.max(0, Math.min(100, Math.round(pct)))
    : null;

  return (
    <Comp
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      aria-pressed={onClick ? active : undefined}
      className={`lp-stat-tile cc-kpi-card${active ? ' is-active' : ''}`}
      style={{
        '--kpi-ring': t.ring,
        '--kpi-glow': t.glow,
        '--kpi-color': t.color
      }}
    >
      <div className="cc-kpi-top">
        {Icon && (
          <span
            aria-hidden="true"
            className="cc-kpi-icon"
            style={{ background: t.bg, color: t.color, borderColor: t.ring }}
          >
            <Icon size={16} />
            {pulse && <span className="cc-kpi-pulse" />}
          </span>
        )}
        <span className="lp-stat-tile-label cc-kpi-label">{label}</span>
        {badge && (
          <span className="cc-kpi-badge" style={{ color: t.color, borderColor: t.ring, background: t.bg }}>
            {badge}
          </span>
        )}
      </div>

      <div className="cc-kpi-val-row">
        <span className="lp-tabular lp-stat-tile-val cc-kpi-val">{formatted}</span>
        {clampedPct !== null && (
          <span className="lp-tabular cc-kpi-pct" style={{ color: t.color }}>
            {clampedPct}%
          </span>
        )}
      </div>

      {clampedPct !== null && (
        <div className="cc-kpi-track" aria-hidden="true">
          <div className="cc-kpi-fill" style={{ width: `${clampedPct}%`, background: t.bar }} />
        </div>
      )}

      {sub && <div className="lp-stat-tile-sub cc-kpi-sub">{sub}</div>}
    </Comp>
  );
}
