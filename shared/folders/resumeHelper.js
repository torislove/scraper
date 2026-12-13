/**
 * shared/folders/resumeHelper.js
 * Unified Client & Master Folder Hydrate + Fail-Proof Resume Helper.
 * Keeps zone counts, prior leads, and live SSE session bindings 100% in sync.
 */

export const LAST_COCKPIT_SESSION_KEY = 'lp_cockpit_last_session';
export const LAST_COCKPIT_FOLDER_KEY = 'lp_cockpit_last_folder';

export function persistLastCockpitRun({ sessionId = '', folderId = '' } = {}) {
  try {
    if (sessionId) localStorage.setItem(LAST_COCKPIT_SESSION_KEY, String(sessionId));
    if (folderId) localStorage.setItem(LAST_COCKPIT_FOLDER_KEY, String(folderId));
  } catch (_) {}
}

export function readLastCockpitRun() {
  try {
    return {
      sessionId: String(localStorage.getItem(LAST_COCKPIT_SESSION_KEY) || ''),
      folderId: String(localStorage.getItem(LAST_COCKPIT_FOLDER_KEY) || '')
    };
  } catch (_) {
    return { sessionId: '', folderId: '' };
  }
}

export function canResumeFolderState(sweepProgress = {}, activeFolderId = '', scanning = false) {
  if (scanning) return false;
  const fId = activeFolderId || sweepProgress?.folderId || '';
  if (!fId) return false;
  const st = String(sweepProgress?.status || '').toLowerCase();
  const stopReason = String(sweepProgress?.stopReason || '').toLowerCase();
  if (stopReason === 'target_reached' || st === 'target_reached') return false;
  const done = Number(sweepProgress?.overallCompletedMandals || 0);
  const total = Number(sweepProgress?.totalMandalsAcrossAll || 0);
  if ((st === 'complete' || st === 'completed') && total > 1 && done >= total) return false;
  return true;
}

export function folderToSweepProgress(folder = {}, leadsCount = 0, { isLiveSession = false } = {}) {
  const sessionIds = Array.isArray(folder?.sessionIds) ? folder.sessionIds.filter(Boolean) : [];
  const lastSid = sessionIds.length ? sessionIds[sessionIds.length - 1] : '';
  const zones = Array.isArray(folder?.zonesSnapshot) ? folder.zonesSnapshot : [];
  const total = Math.max(1, Number(folder?.totalZones || zones.length || 1));
  const rawDoneIndices = Array.isArray(folder?.completedZoneIndices) ? folder.completedZoneIndices : [];
  const doneIdxCount = rawDoneIndices.length;
  const completed = Math.min(total, Math.max(Number(folder?.completedZones || 0), doneIdxCount));
  const rawStatus = String(folder?.status || 'stopped').toLowerCase();
  const autoStopped = folder?.stopReason === 'target_reached' || rawStatus === 'target_reached';
  const reportedComplete = ['complete', 'completed'].includes(rawStatus);
  const isActuallyComplete = reportedComplete && completed >= total;
  const staleRunning = (rawStatus === 'running' || rawStatus === 'enriching') && !isLiveSession;
  const status = autoStopped
    ? 'target_reached'
    : (staleRunning || (reportedComplete && !isActuallyComplete))
      ? 'stopped'
      : rawStatus;
  const completedZoneIndices = rawDoneIndices.length > 0
    ? rawDoneIndices
    : (completed > 0 ? Array.from({ length: completed }, (_, idx) => idx) : []);
  return {
    sessionId: lastSid,
    folderId: folder?.id || '',
    status,
    autoStopped,
    stopReason: staleRunning ? (folder?.stopReason || 'interrupted') : (folder?.stopReason || ''),
    interrupted: Boolean(staleRunning || folder?.interrupted || status === 'stopped' || status === 'error'),
    overallCompletedMandals: completed,
    totalMandalsAcrossAll: total,
    completedZoneIndices,
    vendorsFound: Number(leadsCount || folder?.totalLeads || 0),
    percent: isActuallyComplete ? 100 : Math.min(99, Math.round((completed / total) * 100)),
    zones,
    currentZone: zones[Math.min(zones.length - 1, completed)]?.name || ''
  };
}

export function applyLoadedFolderState({
  detail,
  isLiveSession = false,
  setQuery,
  setCity,
  setCountry,
  resetAllFilters,
  vault,
  stream,
  activeSessionIdRef,
  activeFolderIdRef,
  setHasExecutedSearch,
  setActiveTab
}) {
  if (!detail?.folder) return false;
  const f = detail.folder;
  if (f.query && typeof setQuery === 'function') setQuery(f.query);
  if (f.city && typeof setCity === 'function') setCity(f.city);
  if (f.country && typeof setCountry === 'function') setCountry(f.country);

  const sessionIds = Array.isArray(f.sessionIds) ? f.sessionIds.filter(Boolean) : [];
  const latestSid = sessionIds.length ? sessionIds[sessionIds.length - 1] : '';
  if (activeFolderIdRef) activeFolderIdRef.current = f.id || '';
  if (activeSessionIdRef) activeSessionIdRef.current = latestSid;
  persistLastCockpitRun({ sessionId: latestSid, folderId: f.id || '' });

  if (typeof resetAllFilters === 'function') resetAllFilters();
  vault?.resetFilters?.();
  if (Array.isArray(detail.leads)) vault?.replaceLeads?.(detail.leads);

  const progress = folderToSweepProgress(f, detail.leads?.length || f.totalLeads || 0, { isLiveSession });
  stream?.syncFolderProgress?.(progress);
  if (typeof setHasExecutedSearch === 'function') setHasExecutedSearch(true);
  if (typeof setActiveTab === 'function') setActiveTab('leads');
  return true;
}

export async function executeFolderResume({
  folderId,
  scrapedFolders,
  setQuery,
  setCity,
  setCountry,
  resetAllFilters,
  vault,
  stream,
  activeSessionIdRef,
  activeFolderIdRef,
  setHasExecutedSearch,
  setActiveTab
}) {
  // Prefer User-RAM Web Worker instant resume (0-credit /resume-plan + full server & IDB WAL lead restore)
  const useWorker = typeof stream?.resumeFolderWithWorker === 'function' && typeof Worker !== 'undefined';
  const res = useWorker
    ? await stream.resumeFolderWithWorker(folderId)
    : await scrapedFolders?.resumeFolder?.(folderId);
  if (!res?.ok || res?.cancelled) return res;

  if (res.query && typeof setQuery === 'function') setQuery(res.query);
  if ((res.cityName || res.city) && typeof setCity === 'function') setCity(res.cityName || res.city);
  if (res.country && typeof setCountry === 'function') setCountry(res.country);

  if (typeof resetAllFilters === 'function') resetAllFilters();
  vault?.resetFilters?.();
  if (Array.isArray(res.existingLeads) && res.existingLeads.length > 0) {
    vault?.replaceLeads?.(res.existingLeads);
  }
  const nextFid = res.folderId || folderId;
  const nextSid = res.sessionId || '';
  if (activeFolderIdRef) activeFolderIdRef.current = nextFid;
  if (activeSessionIdRef && nextSid) activeSessionIdRef.current = nextSid;
  persistLastCockpitRun({ sessionId: nextSid, folderId: nextFid });

  if (!useWorker) {
    stream?.syncResumeSession?.({
      ...res,
      folderId: nextFid
    });
  }

  if (typeof setHasExecutedSearch === 'function') setHasExecutedSearch(true);
  if (typeof setActiveTab === 'function') setActiveTab('leads');
  return res;
}

export async function openFolderFromRoute({
  folderId,
  wantResume = false,
  scrapedFolders,
  setQuery,
  setCity,
  setCountry,
  resetAllFilters,
  vault,
  stream,
  activeSessionIdRef,
  activeFolderIdRef,
  setHasExecutedSearch,
  setActiveTab,
  isMaster = false
}) {
  const detail = await scrapedFolders.loadFolderScope(folderId, {});
  applyLoadedFolderState({
    detail, isLiveSession: false, setQuery, setCity, setCountry,
    resetAllFilters, vault, stream, activeSessionIdRef, activeFolderIdRef,
    setHasExecutedSearch, setActiveTab
  });
  if (!wantResume) return { loaded: true, detail };
  const resumed = await executeFolderResume({
    folderId, scrapedFolders, setQuery, setCity, setCountry,
    resetAllFilters, vault, stream, activeSessionIdRef, activeFolderIdRef,
    setHasExecutedSearch, setActiveTab
  });
  return { loaded: true, detail, resumed, isMaster };
}

export async function restoreLastCockpitRun({
  isMaster = false,
  shouldAbort = null,
  scrapedFolders,
  getScrapeJobs,
  getSessions,
  vault,
  stream,
  setQuery,
  setCity,
  setCountry,
  resetAllFilters,
  activeSessionIdRef,
  activeFolderIdRef,
  setHasExecutedSearch,
  setActiveTab
}) {
  if (typeof shouldAbort === 'function' && shouldAbort()) return false;
  const [jobs, savedSessions] = await Promise.all([
    getScrapeJobs?.().catch(() => null),
    getSessions?.().catch(() => [])
  ]);
  if (typeof shouldAbort === 'function' && shouldAbort()) return false;
  const live = (jobs?.jobs || []).find(
    (job) => ['running', 'enriching'].includes(String(job?.status || '').toLowerCase()) && Boolean(job?.isMaster) === Boolean(isMaster)
  );
  if (live) return false;

  const { sessionId: storedSid, folderId: storedFid } = readLastCockpitRun();
  const saved = (Array.isArray(savedSessions) ? savedSessions : []).find(
    (item) => String(item.id || item.sessionId) === String(storedSid)
  );
  const targetFolderId = storedFid || saved?.folderId || '';
  if (targetFolderId && typeof scrapedFolders?.loadFolderScope === 'function') {
    try {
      const detail = await scrapedFolders.loadFolderScope(targetFolderId, {});
      if (typeof shouldAbort === 'function' && shouldAbort()) return false;
      if (detail?.folder && Boolean(detail.folder.isMaster) === Boolean(isMaster)) {
        return applyLoadedFolderState({
          detail, isLiveSession: false, setQuery, setCity, setCountry,
          resetAllFilters, vault, stream, activeSessionIdRef, activeFolderIdRef,
          setHasExecutedSearch, setActiveTab
        });
      }
    } catch (_) {}
  }
  if (!storedSid || (typeof shouldAbort === 'function' && shouldAbort())) return false;
  if (activeSessionIdRef) activeSessionIdRef.current = storedSid;
  if (activeFolderIdRef) activeFolderIdRef.current = saved?.folderId || '';
  if (saved?.query && typeof setQuery === 'function') setQuery(saved.query);
  if ((saved?.city || saved?.location) && typeof setCity === 'function') setCity(saved.city || saved.location);
  if (saved?.country && typeof setCountry === 'function') setCountry(String(saved.country).toUpperCase());
  if (typeof setHasExecutedSearch === 'function') setHasExecutedSearch(true);
  await vault?.loadSessionLeads?.(storedSid);
  return true;
}
