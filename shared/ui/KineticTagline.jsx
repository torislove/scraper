import React, { useEffect, useState } from 'react';

/**
 * shared/ui/KineticTagline.jsx
 * Cycles ALL flagship Client & Master taglines across all 5 countries (IN, US, GB, AU, AE)
 * in clear narrative order with alternating 3D & kinetic animations:
 *   pageturn -> typewriter -> cardflip -> focuspull -> drumturn
 * Nothing deleted — every tagline stays in rotation. Respects prefers-reduced-motion.
 */

export const FLAGSHIP_TAGLINES = [
  {
    lead: 'Every Zone. Every Number.',
    accent: 'Zero Noise.',
    sub: 'City-scale B2B lead intelligence across 11 countries (IN, US, UK, AU, UAE, CA, DE, FR, IE, NZ, SG) — verified phones, WhatsApp, emails & socials.',
    mode: 'pageturn'
  },
  {
    lead: 'Map Every City.',
    accent: 'Own Every Lead.',
    sub: 'Zone-by-zone business extraction across 11 nations with direct mobiles, emails & zero duplicates.',
    mode: 'typewriter'
  },
  {
    lead: 'Turn Any City',
    accent: 'Into Your Pipeline.',
    sub: 'Hyperlocal B2B contacts harvested live across 11 sovereign markets (IN · US · GB · AU · AE · CA · DE · FR · IE · NZ · SG).',
    mode: 'cardflip'
  },
  {
    lead: 'Precision Leads.',
    accent: 'City by City.',
    sub: 'Verified mobiles, WhatsApp links, websites, emails & socials across 11 countries — clean on export.',
    mode: 'focuspull'
  },
  {
    lead: "Don't Guess Leads.",
    accent: 'Map Them All.',
    sub: 'Every ward, ZIP, PLZ, Eircode & postcode across 11 countries scanned live into ready-to-call spreadsheets.',
    mode: 'drumturn'
  },
  {
    lead: 'Master Mode.',
    accent: 'Whole States & Districts.',
    sub: 'Scale beyond cities — sweep full Indian districts, US counties, UK boroughs, AU LGAs, UAE emirates, Canadian provinces & EU regions.',
    mode: 'pageturn'
  },
  {
    lead: 'One Account.',
    accent: 'Client & Master.',
    sub: 'Single sign-in across all 11 countries — switch from one city to entire states in one click.',
    mode: 'typewriter'
  }
];

const MASTER_TAGLINES = [
  {
    lead: 'Command Every Territory.',
    accent: 'Live.',
    sub: 'Multi-district, county, LGA, emirate, province & state sweeps across all 11 sovereign countries.',
    mode: 'pageturn'
  },
  {
    lead: 'Every State & District.',
    accent: 'Zero Noise.',
    sub: 'All 11 nations swept in parallel with verified phones, WhatsApp, emails & zero duplicates.',
    mode: 'typewriter'
  },
  {
    lead: 'North America to Europe.',
    accent: 'Complete Coverage.',
    sub: 'Postal, ZIP, PLZ, Code Postal & Eircode sweeps across US, Canada, UK, Germany, France & Ireland.',
    mode: 'cardflip'
  },
  {
    lead: 'India, APAC & Gulf.',
    accent: 'Built For Scale.',
    sub: 'Full commercial suburb, hub & emirate coverage across India, UAE, Singapore, Australia & New Zealand.',
    mode: 'focuspull'
  },
  {
    lead: 'Map Every Region.',
    accent: 'Own Every Pipeline.',
    sub: 'One unified account with saved folders, live run health & clean CSV / vCard exports.',
    mode: 'drumturn'
  }
];

export default function KineticTagline({
  edition = 'client',
  variant = 'hero', // 'hero' | 'login'
  intervalMs = 4200
}) {
  const items = edition === 'master' ? MASTER_TAGLINES : FLAGSHIP_TAGLINES;
  const [idx, setIdx] = useState(0);
  const [phase, setPhase] = useState('in'); // 'in' | 'out'
  const [typedLen, setTypedLen] = useState(0);
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduced(mq.matches);
    const onChange = (e) => setReduced(e.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  const current = items[idx % items.length];
  const fullText = `${current.lead} ${current.accent}`;

  useEffect(() => {
    if (reduced || current.mode !== 'typewriter') {
      setTypedLen(fullText.length);
      return undefined;
    }
    setTypedLen(0);
    let count = 0;
    const step = window.setInterval(() => {
      count += 1;
      setTypedLen(count);
      if (count >= fullText.length) window.clearInterval(step);
    }, 36);
    return () => window.clearInterval(step);
  }, [idx, current.mode, fullText, reduced]);

  useEffect(() => {
    if (reduced) return undefined;
    setPhase('in');
    const hold = current.mode === 'typewriter'
      ? Math.max(intervalMs, fullText.length * 40 + 1650)
      : intervalMs;
    const exitTimer = window.setTimeout(() => setPhase('out'), hold - 340);
    const nextTimer = window.setTimeout(() => {
      setIdx((n) => (n + 1) % items.length);
      setPhase('in');
    }, hold);
    return () => {
      window.clearTimeout(exitTimer);
      window.clearTimeout(nextTimer);
    };
  }, [idx, current.mode, fullText.length, intervalMs, items.length, reduced]);

  const isTyping = !reduced && current.mode === 'typewriter';
  const leadCut = isTyping ? current.lead.slice(0, Math.min(typedLen, current.lead.length)) : current.lead;
  const accentCut = isTyping
    ? (typedLen > current.lead.length + 1 ? current.accent.slice(0, typedLen - current.lead.length - 1) : '')
    : current.accent;

  const animClass = reduced
    ? 'is-static'
    : `kt-mode--${current.mode} ${phase === 'out' ? 'is-exit' : 'is-enter'}`;

  return (
    <div className={`kt-stage kt-stage--${variant}`}>
      {variant === 'hero' ? (
        <h1 key={idx} className={`aurora__title kt-line ${animClass}`}>
          <span className="kt-lead">{leadCut}</span>{' '}
          <span className="kt-accent">{accentCut}</span>
          {isTyping && <span className="kt-cursor" aria-hidden="true" />}
        </h1>
      ) : (
        <h1 key={idx} className={`login-title kt-line ${animClass}`}>
          <span className="kt-lead">{leadCut}</span>{' '}
          <em>{accentCut}</em>
          {isTyping && <span className="kt-cursor" aria-hidden="true" />}
        </h1>
      )}

      <p key={`sub-${idx}`} className={`${variant === 'hero' ? 'aurora__sub' : 'login-subtitle'} kt-sub ${reduced ? 'is-static' : (phase === 'out' ? 'is-exit' : 'is-enter')}`}>
        {current.sub}
      </p>

      {!reduced && (
        <div className="kt-dots" role="tablist" aria-label="Tagline slides">
          {items.map((item, i) => (
            <button
              key={item.lead}
              type="button"
              role="tab"
              aria-selected={i === idx}
              aria-label={`${item.lead} ${item.accent}`}
              className={`kt-dot${i === idx ? ' is-active' : ''}`}
              onClick={() => { setPhase('in'); setIdx(i); }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
