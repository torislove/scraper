import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { createPollBackoff } from '../utils/pollBackoff';
import {
  getScrapedFolders,
  getFolderLeads,
  getFolderExportUrl,
  resumeScrapedFolder,
  deleteScrapedFolder,
  deleteAllScrapedFolders,
  getLocalClientHeaders
} from '../utils/foldersGeoApi';
import { API_URL, getAuthToken } from '../utils/apiConfig';
import {
  listJobCheckpoints,
  mergeJobCheckpoint,
  readVaultLeads,
  spillLeadsToVault,
  clearVaultFolder,
  deleteJobCheckpoint,
  clearAllVaultData,
  readFolderMeta,
  saveFolderMeta
} from '../utils/idbLeadVault';
import { buildStreamingCsvBlob } from '../utils/leadWorkerClient';
import { getAutoOpenGoogleSheets, launchCsvInGoogleSheets, parseCsvMatrix } from '../utils/googleSheetsLauncher';
import { getLeadDisplayTaxonomy } from '../data/leadDisplayTaxonomy.js';

function mapFolderExportLabels(csvText, folderTitle) {
  const rows = parseCsvMatrix(csvText);
  if (rows.length < 2) return csvText;
  const header = rows[0].map((cell) => String(cell || '').trim().toLowerCase());
  const indexes = {
    intent: header.indexOf('business intent'),
    subcategory: header.indexOf('subcategory'),
    category: header.indexOf('category'),
    country: header.indexOf('country')
  };
  if (indexes.intent < 0 || indexes.category < 0) return csvText;

  const output = rows.map((row, rowIndex) => {
    if (rowIndex === 0) return row;
    const display = getLeadDisplayTaxonomy({
      businessModel: row[indexes.intent],
      matchedSubcategory: indexes.subcategory >= 0 ? row[indexes.subcategory] : '',
      category: row[indexes.category],
      country: indexes.country >= 0 ? row[indexes.country] : ''
    }, folderTitle, indexes.country >= 0 ? row[indexes.country] : 'IN');
    row[indexes.intent] = display.businessIntent;
    if (indexes.subcategory >= 0) row[indexes.subcategory] = display.subcategory;
    row[indexes.category] = display.category;
    return row;
  });

  return output.map((row) => row.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
}

export function useScrapedFolders({ scanning = false, watchRuns = false } = {}) {
  const [folders, setFolders] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [activeSelection, setActiveSelection] = useState(null); // { folderId, folderTitle, subcategory, sublocation }
  const inFlightRef = useRef(false);
  const backoffRef = useRef(null);
  if (!backoffRef.current) backoffRef.current = createPollBackoff({ baseMs: 25000, maxMs: 60000 });

  const refreshFolders = useCallback(async ({ fromTimer = false } = {}) => {
    if (inFlightRef.current || backoffRef.current.shouldSkip(fromTimer)) return;
    inFlightRef.current = true;
    try {
      setLoading(true);
      let list = await getScrapedFolders();
      backoffRef.current.reset();
      if (Array.isArray(list) && list.length > 0) {
        // Monotonically merge active folders into browser IndexedDB without overwriting local zones
        for (const f of list.slice(0, 30)) {
          if (f?.id) void mergeJobCheckpoint(f.id, f);
        }
      } else {
        // Ephemeral deploy recovery: re-hydrate saved folders & leads from IndexedDB back to server
        const localCheckpoints = await listJobCheckpoints();
        const token = getAuthToken();
        if (localCheckpoints.length > 0 && token) {
          for (const cp of localCheckpoints.slice(0, 15)) {
            try {
              const savedLeads = await readVaultLeads(cp.folderId || cp.id);
              await fetch(`${API_URL}/folders/restore-snapshot`, {
                method: 'POST',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({ folder: cp, leads: savedLeads.slice(0, 2000) })
              });
            } catch (_) {}
          }
          list = await getScrapedFolders().catch(() => []);
        }
      }
      setFolders(list);
      setLoadError('');
    } catch (error) {
      backoffRef.current.recordFailure();
      setLoadError(error?.message || 'Could not load saved folders.');
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Instant local-first paint from IndexedDB (<20ms) before network responds
    listJobCheckpoints()
      .then((cps) => {
        if (!Array.isArray(cps) || cps.length === 0) return;
        const normalized = cps
          .filter((cp) => cp && (cp.id || cp.folderId) && cp.query)
          .map((cp) => ({ ...cp, id: cp.id || cp.folderId }))
          .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
        if (normalized.length > 0) {
          setFolders((prev) => (prev.length > 0 ? prev : normalized));
        }
      })
      .catch(() => {});
    refreshFolders();
    const onRefresh = () => { refreshFolders(); };
    const onCounts = (ev) => {
      const d = ev?.detail;
      if (!d || (!d.folderId && !d.sessionId)) return;
      setFolders((prev) => prev.map((f) => {
        const matches = (d.folderId && String(f.id) === String(d.folderId))
          || (d.sessionId && Array.isArray(f.sessionIds) && f.sessionIds.includes(d.sessionId));
        if (!matches) return f;
        const nextTotal = Number.isFinite(d.folderTotalLeads) ? Math.max(f.totalLeads || 0, Number(d.folderTotalLeads)) : f.totalLeads;
        const nextDone = Number.isFinite(d.completedZones) ? Math.max(f.completedZones || 0, Number(d.completedZones)) : f.completedZones;
        return { ...f, totalLeads: nextTotal, leadCount: nextTotal, count: nextTotal, completedZones: nextDone };
      }));
    };
    if (typeof window !== 'undefined') {
      const onEpochChanged = () => {
        void clearAllVaultData();
        try {
          localStorage.removeItem('lp_cockpit_last_session');
          localStorage.removeItem('lp_cockpit_last_folder');
        } catch (_) {}
        setFolders([]);
        setActiveSelection(null);
      };
      window.addEventListener('scraper:folders-refresh', onRefresh);
      window.addEventListener('scraper:folder-counts', onCounts);
      window.addEventListener('scraper:vault-epoch-changed', onEpochChanged);
      return () => {
        window.removeEventListener('scraper:folders-refresh', onRefresh);
        window.removeEventListener('scraper:folder-counts', onCounts);
        window.removeEventListener('scraper:vault-epoch-changed', onEpochChanged);
      };
    }
    return undefined;
  }, [refreshFolders]);

  useEffect(() => {
    if (!scanning && !watchRuns) return undefined;
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') void refreshFolders({ fromTimer: true });
    }, 25000);
    return () => clearInterval(id);
  }, [scanning, watchRuns, refreshFolders]);

  const loadFolderScope = useCallback(async (folderId, { subcategory = '', sublocation = '', segment = '', runSessionId = '' } = {}) => {
    const isUnfiltered = !subcategory && !sublocation && !segment && !runSessionId;
    const cachedMeta = isUnfiltered ? await readFolderMeta(folderId) : null;
    const cachedLeads = (isUnfiltered && cachedMeta) ? await readVaultLeads(folderId) : [];

    // Fetch fresh delta (ETag/304 + slim wire payload)
    const detail = await getFolderLeads(folderId, {
      subcategory,
      sublocation,
      segment,
      runSessionId,
      etag: isUnfiltered && cachedLeads.length > 0 ? (cachedMeta?.etag || '') : '',
      slim: true
    });

    if (detail?.notModified && cachedLeads.length > 0) {
      void saveFolderMeta(folderId, { lastAccessedAt: Date.now() });
      const folderObj = cachedMeta?.summary || folders.find((f) => String(f.id) === String(folderId)) || { id: folderId };
      setActiveSelection({
        folderId,
        folderTitle: folderObj?.title || 'Scraped Folder',
        subcategory: '',
        sublocation: '',
        segment: '',
        runSessionId: '',
        leadCount: cachedLeads.length
      });
      return { ok: true, fromCache: true, folder: folderObj, leads: cachedLeads };
    }

    if (detail?.ok) {
      if (detail.folder?.id) void mergeJobCheckpoint(detail.folder.id, detail.folder);
      if (isUnfiltered && Array.isArray(detail.leads) && detail.leads.length > 0) {
        void spillLeadsToVault(folderId, detail.leads);
        void saveFolderMeta(folderId, {
          summary: detail.folder,
          etag: detail.etag || '',
          lastSyncedAt: Number(detail.serverTs || Date.now()),
          leadCount: detail.leads.length,
          status: detail.folder?.status || 'complete'
        });
      }
      setActiveSelection({
        folderId,
        folderTitle: detail.folder?.title || 'Scraped Folder',
        subcategory: subcategory || '',
        sublocation: sublocation || '',
        segment: segment || '',
        runSessionId: runSessionId || '',
        leadCount: detail.leads?.length || 0
      });
    }
    return detail;
  }, [folders]);

  const clearFolderSelection = useCallback(() => {
    setActiveSelection(null);
  }, []);

function buildBrandedCsvFilename(folderId = '', folderMeta = null, opts = {}) {
  const seg = (v) => String(v || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  let q = seg(folderMeta?.query || opts.query);
  let c = seg(folderMeta?.city || opts.city);
  let cc = seg(folderMeta?.country || opts.country);
  if ((!q || !c) && /^fld_/i.test(String(folderId || ''))) {
    const rawParts = String(folderId).replace(/^fld_/i, '').split('__run_')[0].split('__');
    if (!q && rawParts[0]) q = seg(rawParts[0]);
    if (!c && rawParts[1]) c = seg(rawParts[1]);
    if (!cc && rawParts[2] && rawParts[2].length <= 4) cc = seg(rawParts[2]);
  }
  const extra = [opts.subcategory, opts.sublocation, opts.segment].map(seg).filter(Boolean);
  const parts = [q, c, cc, ...extra].filter(Boolean);
  if (parts.length > 0) return `Scraper_${parts.join('_')}_leads.csv`;
  const titleSlug = seg(folderMeta?.title);
  if (titleSlug) return `Scraper_${titleSlug}_leads.csv`;
  return `Scraper_verified_leads_${Date.now().toString(36)}.csv`;
}

function triggerBlobDownload(blob, filename) {
  const blobUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 2500);
}

  const exportFolderCsv = useCallback(async (folderId, opts = {}) => {
    const safeOpts = (opts && typeof opts === 'object') ? opts : {};
    const { subcategory = '', sublocation = '', segment = '', runSessionId = '', openSheets = null, liveLeads = null } = safeOpts;
    const url = getFolderExportUrl(folderId, { subcategory, sublocation, segment, runSessionId });
    const wantSheets = openSheets === true || (openSheets !== false && getAutoOpenGoogleSheets());
    const win = wantSheets && typeof window !== 'undefined' ? window.open('about:blank', '_blank') : null;
    const isUnfiltered = !subcategory && !sublocation && !segment && !runSessionId;
    const folderMeta = folders.find((folder) => String(folder.id) === String(folderId)) || null;
    const localHdrs = getLocalClientHeaders();
    const token = localHdrs.Authorization ? localHdrs.Authorization.replace(/^Bearer\s+/i, '') : (getAuthToken() || '');
    const fileName = buildBrandedCsvFilename(folderId, folderMeta, safeOpts);
    const mergedMeta = folderMeta || (safeOpts.query || safeOpts.city ? { query: safeOpts.query, city: safeOpts.city, country: safeOpts.country || 'IN' } : null);

    // 1) Fast 0% VPS CPU path: merge live RAM + IndexedDB + quick (<1.2s) delta-sync -> instant branded CSV download
    if (isUnfiltered) {
      try {
        const idbLeads = await readVaultLeads(folderId).catch(() => []);
        const byId = new Map();
        const mergeList = (arr) => {
          for (const l of Array.isArray(arr) ? arr : []) {
            if (!l || (!l.name && !l.title)) continue;
            const k = String(l.id || l.placeId || `${l.name}|${l.phone || l.address || ''}`);
            const prev = byId.get(k);
            byId.set(k, prev ? { ...prev, ...l } : l);
          }
        };
        mergeList(idbLeads);
        if (Array.isArray(liveLeads) && liveLeads.length) mergeList(liveLeads);
        const serverTotal = Number(folderMeta?.totalLeads || 0);
        if (byId.size > 0 && (serverTotal <= 0 || byId.size >= serverTotal)) {
          try {
            const cachedMeta = await readFolderMeta(folderId);
            const delta = await Promise.race([
              getFolderLeads(folderId, {
                updatedAfter: cachedMeta?.lastSyncedAt ? String(Math.max(0, Number(cachedMeta.lastSyncedAt) - 20000)) : '',
                slim: true,
                includeZones: false
              }),
              new Promise((r) => setTimeout(() => r(null), 1200))
            ]);
            if (delta?.ok && Array.isArray(delta.leads) && delta.leads.length > 0) {
              mergeList(delta.leads);
              void spillLeadsToVault(folderId, delta.leads);
              void saveFolderMeta(folderId, { lastSyncedAt: Number(delta.serverTs || Date.now()) });
            }
          } catch (_) {}
          const mergedLeads = Array.from(byId.values());
          const blob = await buildStreamingCsvBlob(mergedLeads, mergedMeta, 500);
          if (blob) {
            triggerBlobDownload(blob, fileName);
            if (wantSheets) {
              const csvText = await blob.text();
              void launchCsvInGoogleSheets({ csvText, title: fileName.replace(/\.csv$/i, ''), authToken: token, targetWindow: win });
            }
            return 'local-worker-export';
          }
        }
      } catch (_) {}
    }

    // 2) Fallback: authenticated server CSV export (including x-user-id & device headers for localhost dev)
    try {
      const headers = { ...localHdrs };
      if (token && !headers.Authorization) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(url, { headers, credentials: 'include' });
      if (res.ok) {
        const rawCsvText = await res.text();
        const folderTitle = folderMeta?.title || '';
        const csvText = mapFolderExportLabels(rawCsvText, folderTitle);
        const parsedRows = parseCsvMatrix(csvText);
        if (parsedRows.length >= 2) {
          const blob = new Blob([csvText.startsWith('\ufeff') ? csvText : '\ufeff' + csvText], { type: 'text/csv;charset=utf-8;' });
          triggerBlobDownload(blob, fileName);
          if (wantSheets) {
            void launchCsvInGoogleSheets({ csvText, title: fileName.replace(/\.csv$/i, ''), authToken: token || '', targetWindow: win });
          }
          return csvText;
        }
      }
    } catch (_) {}

    // 3) Secondary server JSON fallback (for Folders Modal / partial server snapshots)
    try {
      if (folderId) {
        const detail = await getFolderLeads(folderId, { subcategory, sublocation, segment, runSessionId, slim: true, includeZones: false });
        const jsonLeads = Array.isArray(detail?.leads) && detail.leads.length > 0 ? detail.leads : liveLeads;
        if (Array.isArray(jsonLeads) && jsonLeads.length > 0) {
          const blob = await buildStreamingCsvBlob(jsonLeads, detail?.folder || mergedMeta, 500);
          if (blob) {
            triggerBlobDownload(blob, fileName);
            return 'json-fallback-export';
          }
        }
      }
    } catch (_) {}

    // 4) Final zero-failure fallback: if caller passed live RAM leads, never fail with a blank tab
    if (Array.isArray(liveLeads) && liveLeads.length > 0) {
      const blob = await buildStreamingCsvBlob(liveLeads, mergedMeta, 500);
      if (blob) {
        triggerBlobDownload(blob, fileName);
        return 'live-ram-export';
      }
    }
    if (win && !win.closed) { try { win.close(); } catch (_) {} }
    return '';
  }, [folders]);

  const resumeFolder = useCallback(
    async (folderId) => {
      const res = await resumeScrapedFolder(folderId);
      await refreshFolders();
      return res;
    },
    [refreshFolders]
  );

  const deleteFolder = useCallback(
    async (folderId, cockpitCtx = {}) => {
      const target = folders.find((f) => f.id === folderId);
      const res = await deleteScrapedFolder(folderId);
      void clearVaultFolder(folderId);
      void deleteJobCheckpoint(folderId);
      setFolders((prev) => prev.filter((f) => f.id !== folderId));
      const { activeSessionId = '', query = '', city = '' } = cockpitCtx || {};
      const qLow = String(query || '').trim().toLowerCase();
      const cLow = String(city || '').trim().toLowerCase();
      const folderMeta = res?.folder || target;
      const sessionIds = folderMeta?.sessionIds || target?.sessionIds || [];
      const sameQueryCity = Boolean(
        folderMeta && qLow && cLow &&
        String(folderMeta.query || '').trim().toLowerCase() === qLow &&
        String(folderMeta.city || '').trim().toLowerCase() === cLow
      );
      const shouldClearCockpit = Boolean(
        activeSelection?.folderId === folderId ||
        (activeSessionId && (activeSessionId === folderId || sessionIds.includes(activeSessionId))) ||
        sameQueryCity
      );
      setActiveSelection((curr) => (curr?.folderId === folderId ? null : curr));
      return { ...res, shouldClearCockpit };
    },
    [folders, activeSelection]
  );

  const deleteAllFolders = useCallback(async () => {
    const res = await deleteAllScrapedFolders();
    await clearAllVaultData();
    try {
      localStorage.removeItem('lp_cockpit_last_session');
      localStorage.removeItem('lp_cockpit_last_folder');
    } catch (_) {}
    setFolders([]);
    setActiveSelection(null);
    return res;
  }, []);

  return useMemo(() => ({
    folders,
    loading,
    loadError,
    activeSelection,
    refreshFolders,
    loadFolderScope,
    clearFolderSelection,
    exportFolderCsv,
    resumeFolder,
    deleteFolder,
    deleteAllFolders
  }), [
    folders, loading, loadError, activeSelection,
    refreshFolders, loadFolderScope, clearFolderSelection,
    exportFolderCsv, resumeFolder, deleteFolder, deleteAllFolders
  ]);
}
