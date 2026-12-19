---
name: frontend-architecture-and-dry
description: Governs the shared client/master/admin React architecture, pure Obsidian dark theme, IndexedDB local-first storage, unified adaptive Web Worker pool, virtualized tables, and extension-free Direct User-RAM Web Locks.
---

# Frontend Architecture & DRY Policy

1. **Strict `<= 500` Line Budget & Theme Purity:** Every JS/JSX file in `shared/`, `client/src/`, and `master/src/` must remain `<= 500` lines (`node scripts/check-lines.mjs`), zero Tailwind indigo/violet classes (`node scripts/check-parity.mjs`), and pure Obsidian dark tokens (`node scripts/check-theme-tokens.mjs`).
2. **Local-First IndexedDB + Instant Folders:** Store synced folders & leads in `shared/utils/idbLeadVault.js` (never `localStorage`), paint folders immediately from IDB (`useScrapedFolders.js`), use `ETag/304` + `?slim=1` + `?updated_after=` delta-syncs before CSV exports, and keep `RequireAuth` zero-spinner when a session token is present.
3. **Off-Thread Compute & Virtualization:** Run full-text search, multi-facet filtering, sorting (`filterAndSortInWorker`), and 30-column RFC-4180 CSV generation inside `shared/utils/leadWorkerClient.js` + `leadComputeWorker.js` (`>= 25%` device RAM budget). Keep `LeadsTableView.jsx` virtualized (`WeakMap` taxonomy caching).
4. **Extension-Free Unkillable Web Workers:** Always pass live `activeSessionId` into `<DesktopTurboPill sessionId={...} />` so `turboWsClient.js` holds `navigator.locks` Web Locks and 20s WSS heartbeats during active scrapes — zero browser extensions anywhere.
