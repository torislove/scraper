/**
 * shared/landing/SinglePageLanding.jsx
 * Search landing and its guided overview.
 */

import React, { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import AuroraLandingHero from './AuroraLandingHero';
import { useAutoCountryDetect } from '../utils/geoDetect';
export const PENDING_LAUNCH_KEY = 'lp_pending_launch';

export default function SinglePageLanding({
  suggestFn,
  isMaster = false,
  customSearchBar = null,
  onOpenClientWorkspace,
  onOpenMasterWorkspace
}) {
  const navigate = useNavigate();
  const [country, setCountry] = useState('IN');
  const [query, setQuery] = useState('');
  const [city, setCity] = useState('');

  // Instant location detection: silently preselect the visitor's market on
  // first load (edge-header IP, 1h cache, user picks always win).
  // City fill is race-safe: only populates when the field is still empty.
  useAutoCountryDetect({
    setCountry,
    setCity: (next) => setCity((prev) => (prev ? prev : next)),
    fillCity: true
  });

  const launchCockpitSearch = useCallback((subsOrOptions = {}, maybePayload = {}) => {
    const isSubsArray = Array.isArray(subsOrOptions);
    const subcategories = isSubsArray ? subsOrOptions : subsOrOptions?.subcategories;
    const payload = isSubsArray
      ? maybePayload
      : {
        query: subsOrOptions?.qOverride,
        city: subsOrOptions?.cityOverride,
        country: subsOrOptions?.countryOverride,
        locationMeta: subsOrOptions?.locationMeta
      };

    const cc = String(payload?.country || country || 'IN').toUpperCase();
    const qFinal = String(payload?.query ?? query ?? '').trim();
    const cFinal = String(payload?.city ?? city ?? '').trim();
    if (!qFinal || !cFinal) return;

    try {
      sessionStorage.setItem(PENDING_LAUNCH_KEY, JSON.stringify({
        query: qFinal,
        city: cFinal,
        country: cc,
        locationMeta: payload?.locationMeta && typeof payload.locationMeta === 'object' ? payload.locationMeta : undefined,
        subcategories: Array.isArray(subcategories) && subcategories.length ? subcategories : undefined
      }));
    } catch (_) { /* storage can be blocked */ }

    const params = new URLSearchParams();
    params.set('country', cc);
    params.set('q', qFinal);
    params.set('city', cFinal);
    params.set('zoneMode', 'all');
    params.set('autoStart', '1');

    const path = `/command?${params.toString()}`;
    if (isMaster) onOpenMasterWorkspace?.(navigate, path);
    else onOpenClientWorkspace?.(navigate, path);
  }, [country, query, city, isMaster, navigate, onOpenClientWorkspace, onOpenMasterWorkspace]);

  const searchBar = typeof customSearchBar === 'function'
    ? customSearchBar({
      query,
      setQuery,
      city,
      setCity,
      country,
      setCountry,
      launchCockpitSearch
    })
    : customSearchBar;

  return (
    <div className="lp-landing-home">
      <AuroraLandingHero
        edition={isMaster ? 'master' : 'client'}
        country={country}
        setCountry={setCountry}
        query={query}
        setQuery={setQuery}
        city={city}
        setCity={setCity}
        suggestFn={suggestFn}
        onSearch={launchCockpitSearch}
        customSearchBar={searchBar}
      />
    </div>
  );
}
