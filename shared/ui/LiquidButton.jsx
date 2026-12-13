import React from 'react';
import { Loader2 } from 'lucide-react';
import './button.css';

const SIZES = {
  xs: 28,
  sm: 34,
  md: 40,
  lg: 46,
  xl: 50
};

const ICON_SIZE = {
  xs: 12,
  sm: 13,
  md: 15,
  lg: 16,
  xl: 18
};

export default function LiquidButton({
  children,
  onClick,
  type = 'button',
  variant = 'primary',
  size = 'md',
  icon: Icon,
  iconRight: IconRight,
  pulse = false,
  loading = false,
  disabled = false,
  badge = null,
  className = '',
  style = {},
  title,
  ariaLabel,
  guideTarget
}) {
  const px = SIZES[size] || SIZES.md;
  const iconPx = ICON_SIZE[size] || ICON_SIZE.md;
  const isDisabled = Boolean(disabled || loading);

  return (
    <button
      type={type}
      title={title}
      aria-label={ariaLabel}
      aria-busy={loading || undefined}
      data-guide-target={guideTarget}
      onClick={isDisabled ? undefined : onClick}
      disabled={isDisabled}
      className={`lp-btn lp-btn--${variant} lp-btn--${size} ${pulse ? 'lp-btn--pulse' : ''} ${className}`}
      style={{ minHeight: px, ...style }}
    >
      {loading ? (
        <Loader2 size={iconPx} className="lp-btn__icon lp-btn__spin" aria-hidden="true" />
      ) : (
        Icon && <Icon size={iconPx} className="lp-btn__icon" aria-hidden="true" />
      )}
      {children != null && children !== '' && <span className="lp-btn__label">{children}</span>}
      {badge != null && <span className="lp-btn__badge lp-tabular">{badge}</span>}
      {!loading && IconRight && <IconRight size={iconPx} className="lp-btn__icon" aria-hidden="true" />}
    </button>
  );
}
