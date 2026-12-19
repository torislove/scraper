---
name: geographic-purity-governance
description: Enforces 100% real city-size-adaptive named zones (zero synthetic Commercial/Urban/Grid Sector stubs), universal 5+ country boundary & city PIN-prefix clipping, and offline-first geocoding without dead localhost:8089 probes.
---

# Geographic Purity Governance

1. **100% Real Named Zones Only:** Never generate fake `"<City> Commercial Zone"`, `"<City> Urban Zone"`, or `"Grid Sector N"` stubs in `dispatchPlanner.js`, `coveragePlanner.js`, or `dynamicZones.js`. Use real OSM/Atlas named localities, wards, suburbs, and towns sized cleanly to city tier (and hydrate degenerate `<4`-zone Master districts from real city suburbs).
2. **Universal Multi-Country Boundary Gate (`geoBoundaryGate.js`):** Enforce country boxes, state/emirate boxes, city/district bounds, foreign phone/border guards (`+98`, `+92`, `+880`), and 3-digit city PIN-prefix validation (`IN_CITY_PIN3`) so cross-district leads (e.g. `517xxx` Madanapalle inside `522xxx` Guntur) are rejected cleanly.
3. **Clean Level-5 Zones (`localityMapper.js` & `leadSanitizer.js`):** Reject landmark fragments (`opp.`, `beside`, `near`, `is MRF TYRES`, `line`, `D.No.`), postal suffixes (`HO/SO/BO/AV/RS`), and dummy placeholders (`AE 00000`), snapping dirty labels to the canonical real zone name.
4. **Offline-First Geo (`NOMINATIM_URL=off` on VPS):** Rely on bundled offline gazetteers + SQLite topology store + 7-day Redis `geo:zones:v2:*` cache; never spam dead `127.0.0.1:8089` ports in production containers.
