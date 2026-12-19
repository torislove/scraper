/**
 * master/src/v2/hooks/useMasterZones.js
 * Manages Master District/State resolution (HQ Wards -> Towns -> Mandals)
 * with identical zone-selection semantics to Client `useCityZones`.
 */

import { useState, useEffect, useCallback, useMemo } from 'react';
import { resolveMasterTerritoryApi, getMasterGeoLabels } from '../apiMaster';
import { getMasterLabels } from '../data/masterLocations';

export function useMasterZones(location, country) {
  const [territory, setTerritory] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [labels, setLabels] = useState(() => getMasterLabels(country));
  const [selectedZoneNames, setSelectedZoneNames] = useState(null); // null = all active

  useEffect(() => {
    let active = true;
    getMasterGeoLabels(country).then((lbls) => {
      if (active && lbls) setLabels(lbls);
    }).catch(() => {});
    return () => { active = false; };
  }, [country]);

  const resolveNow = useCallback(async (targetLoc, targetCountry) => {
    const clean = String(targetLoc || '').trim();
    if (!clean || clean.length < 3) {
      setTerritory(null);
      setError('');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const data = await resolveMasterTerritoryApi(clean, targetCountry || 'IN');
      if (data && data.ok !== false) {
        setTerritory(data);
        setSelectedZoneNames(null);
        setError('');
      } else {
        setTerritory(null);
        setError(data?.error || 'Master Fleet accepts only District or State names.');
      }
    } catch (_) {
      setTerritory(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => resolveNow(location, country), 320);
    return () => clearTimeout(t);
  }, [location, country, resolveNow]);

  const zones = useMemo(() => territory?.zones || [], [territory]);

  const effectiveZones = useMemo(() => {
    if (!selectedZoneNames) return zones;
    return zones.filter((z) => selectedZoneNames.has(z.name));
  }, [zones, selectedZoneNames]);

  const toggleZoneName = useCallback((name) => {
    setSelectedZoneNames((prev) => {
      const next = prev ? new Set(prev) : new Set(zones.map((z) => z.name));
      if (next.has(name)) {
        if (next.size > 1) next.delete(name);
      } else {
        next.add(name);
      }
      return next.size === zones.length ? null : next;
    });
  }, [zones]);

  const selectAllZones = useCallback(() => setSelectedZoneNames(null), []);
  const setZoneSubset = useCallback((names) => {
    const arr = Array.isArray(names) ? names : [];
    if (arr.length === 0 || arr.length >= zones.length) {
      setSelectedZoneNames(null);
      return;
    }
    setSelectedZoneNames(new Set(arr));
  }, [zones]);

  return {
    territory,
    zones,
    loading,
    error,
    labels,
    effectiveZones,
    selectedZoneNames,
    toggleZoneName,
    selectAllZones,
    setZoneSubset,
    refreshTerritory: () => resolveNow(location, country)
  };
}
