import React, { Suspense, lazy, useEffect } from 'react';
import OmniSearchBar from '../search/OmniSearchBar';
import HeroBrandLockup from '../ui/HeroBrandLockup';
import { useUiTheme } from '../ui/uiTheme';
import KineticTagline from '../ui/KineticTagline';
import AuroraMarketRail from './AuroraMarketRail';
import './auroraLanding.css';

const HeroTelemetryGlobe = lazy(() => import('../three/HeroTelemetryGlobe'));

export default function AuroraLandingHero({
  edition = 'client',
  country = 'IN',
  setCountry,
  query = '',
  setQuery,
  city = '',
  setCity,
  suggestFn,
  onSearch,
  customSearchBar = null
}) {
  const { isObsidian } = useUiTheme();

  // Warm lazy chunks during idle time so /command and /folders transition instantaneously
  useEffect(() => {
    const warm = () => {
      import('../pages/FoldersVaultPage').catch(() => {});
    };
    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      const id = window.requestIdleCallback(warm, { timeout: 2200 });
      return () => window.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(warm, 1400);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <section id="overview" className={`aurora${isObsidian ? '' : ' aurora--classic'}`}>
      <div className="aurora__bg" aria-hidden="true">
        <span className="aurora__blob aurora__blob--a" />
        <span className="aurora__blob aurora__blob--b" />
        <span className="aurora__blob aurora__blob--c" />
        <span className="aurora__beam" />
        <span className="aurora__grid" />
        <span className="scraper-coverage-field" />
        <Suspense fallback={null}>
          <HeroTelemetryGlobe activeCountry={country} />
        </Suspense>
      </div>

      <div className="aurora__content scraper-landing-content">
        <div className="aurora__brand" style={{ marginBottom: 4 }}>
          <HeroBrandLockup theme={isObsidian ? 'dark' : 'light'} />
        </div>

        <div className="aurora__eyebrow">
          <span className="aurora__pulse" />
          Hyperlocal lead intelligence · 11 countries
        </div>

        <KineticTagline edition={edition} variant="hero" />

        <div className="aurora__search">
          {customSearchBar || (
            <OmniSearchBar
              edition={edition}
              variant="hero"
              query={query}
              setQuery={setQuery}
              city={city}
              setCity={setCity}
              country={country}
              setCountry={setCountry}
              suggestFn={suggestFn}
              onStart={(subs, payload) => onSearch?.(subs, payload)}
              ctaLabel={edition === 'master' ? 'Sweep territory' : 'Find leads'}
            />
          )}
        </div>

        <div className="aurora__proof">
          <AuroraMarketRail country={country} setCountry={setCountry} />
        </div>
      </div>
    </section>
  );
}
