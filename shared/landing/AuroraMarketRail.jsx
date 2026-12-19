import React, { useEffect, useState } from 'react';
import { Check, Globe2 } from 'lucide-react';
import { COUNTRIES } from '../data/countries';
import { API_URL } from '../utils/apiConfig';
import { FlagSphere } from '../ui/FlagChip';

const SHORT = {
  IN: 'India',
  US: 'United States',
  GB: 'United Kingdom',
  AU: 'Australia',
  AE: 'UAE',
  CA: 'Canada',
  DE: 'Germany',
  FR: 'France',
  IE: 'Ireland',
  NZ: 'New Zealand',
  SG: 'Singapore'
};

const COMPACT = {
  IN: 'India',
  US: 'USA',
  GB: 'UK',
  AU: 'Australia',
  AE: 'UAE',
  CA: 'Canada',
  DE: 'Germany',
  FR: 'France',
  IE: 'Ireland',
  NZ: 'NZ',
  SG: 'Singapore'
};

export default function AuroraMarketRail({ country = 'IN', setCountry, disabled = false }) {
  const [markets, setMarkets] = useState(COUNTRIES);

  useEffect(() => {
    let mounted = true;
    fetch(`${API_URL}/countries/active`)
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (!mounted || !Array.isArray(json?.countries) || json.countries.length === 0) return;
        const map = new Map(COUNTRIES.map((c) => [c.code, c]));
        const next = json.countries.map((c) => map.get(c.code) || { code: c.code, name: c.name });
        setMarkets(next);
      })
      .catch(() => {});
    return () => { mounted = false; };
  }, []);

  return (
    <div className="amr" aria-label="Supported countries">
      <div className="amr__grid" role="group">
        {markets.map((c) => {
          const active = c.code === country;
          return (
            <button
              key={c.code}
              type="button"
              className={`amr__card${active ? ' is-active' : ''}`}
              onClick={() => setCountry?.(c.code)}
              disabled={disabled}
              aria-pressed={active}
              title={`${SHORT[c.code] || c.name} — ${c.code}`}
            >
              <span className="amr__flag">
                <FlagSphere code={c.code} size={18} active={active} />
              </span>
              <span className="amr__copy">
                <b className="amr__name">{SHORT[c.code] || c.name}</b>
                <b className="amr__name amr__name--compact">{COMPACT[c.code] || c.code}</b>
                <small>{c.code}</small>
              </span>
              {active && <Check className="amr__check" size={11} strokeWidth={3} />}
            </button>
          );
        })}
      </div>

      <div className="amr__note">
        <Globe2 size={12} />
        Supported across {markets.length} sovereign countries · configurable in Admin
      </div>
    </div>
  );
}
