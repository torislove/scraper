import React, { Suspense, lazy, useEffect } from 'react';
import OmniSearchBar from '../search/OmniSearchBar';
import HeroBrandLockup from '../ui/HeroBrandLockup';
import { useUiTheme } from '../ui/uiTheme';
import KineticTagline from '../ui/KineticTagline';
import AuroraMarketRail from './AuroraMarketRail';
import QueryBubbles3D from './QueryBubbles3D';
import LandingWorkspaceActions from './LandingWorkspaceActions';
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
  onPickSuggestion,
  customSearchBar = null,
  onOpenOverview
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
          Hyperlocal lead intelligence · 5 countries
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

        <QueryBubbles3D variant="rail" activeCountry={country} edition={edition} onPick={onPickSuggestion} />

        <p className="landing-search-hint">
          {edition === 'master'
            ? 'Search any category across a district, county, LGA, emirate, or state.'
            : 'Search any business, service, or industry in any city or town.'}{' '}
          Live results stream zone by zone in the Command Center.
        </p>

        <div className="aurora__proof">
          <AuroraMarketRail country={country} setCountry={setCountry} />
        </div>

        <LandingWorkspaceActions onOpenOverview={onOpenOverview} />
      </div>
    </section>
  );
}
