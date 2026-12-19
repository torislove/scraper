/**
 * master/src/v2/CommandCenter.jsx
 * Standalone Master Fleet Command Center (Strictly District & State Scale across the 5 Sovereign Markets).
 * Completely separated from client/src/v2/CommandCenter.jsx.
 * Execution Order: District HQ Urban Wards -> Towns -> Mandals / Sub-Divisions.
 */

import { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import toast from '@shared/ui/toast';
import { RefreshCw, FolderArchive } from 'lucide-react';
import { IS_DESKTOP } from '../desktop';
import { useMasterStream } from './hooks/useMasterStream';
import { useMasterZones } from './hooks/useMasterZones';
import { useLeadsVault } from './hooks/useLeadsVault';
import { useScrapedFolders } from '@shared/folders/useScrapedFolders';
import ScrapedFoldersModal from '@shared/folders/ScrapedFoldersModal';
import { applyLoadedFolderState, canResumeFolderState, executeFolderResume, openFolderFromRoute, persistLastCockpitRun, restoreLastCockpitRun } from '@shared/folders/resumeHelper';
import CockpitLeadMetrics from '@shared/cockpit/CockpitLeadMetrics';
import { safeLeadId } from './utils/safeTypes';
import CommandCenterHeader from './components/CommandCenterHeader';
import CockpitMissionBar from '@shared/cockpit/CockpitMissionBar';
import AdminSitePopupHost from '@shared/popups/AdminSitePopupHost';
import LeadsTableView from './components/views/LeadsTableView';
import CockpitDossierDrawer from './components/dossier/CockpitDossierDrawer';
import MissionCompleteDrawer from './components/popups/MissionCompleteDrawer';
import { deepEnrichBatch } from './apiMaster';
import { exportLeadsToVcf } from '../utils/whatsappCatalog';
import { getSessions, getScrapeJobs, deleteSession, deepEnrichVendor } from './api';
import CockpitGuide from '@shared/cockpit/CockpitGuide';
import PromoTopBar from '@shared/search/PromoTopBar';
import PlanExhaustedBanner from '@shared/components/PlanExhaustedBanner';
import MobileBottomNav from '@shared/mobile/MobileBottomNav';
import ZonesSidePanel from '@shared/cockpit/ZonesSidePanel';
import { openPublishContactsModal } from '@shared/ui/PublishContactsModal';
import { ScrapeConfirmModal, takePendingLaunch } from '@shared/ui/ScrapeConfirmModal';
import { fetchPostScrapeQuotaInfo } from '@shared/utils/quotaReminder';

export default function CommandCenter() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialCountry = (searchParams.get('country') || 'IN').toUpperCase();
  const initialQuery = searchParams.get('q') || searchParams.get('query') || '';
  const initialCity = searchParams.get('city') || '';

  const [query, setQuery] = useState(initialQuery);
  const [city, setCity] = useState(initialCity);
  const [country, setCountry] = useState(initialCountry);
  const [targetLeads, setTargetLeads] = useState(0);
  const [activeTab, setActiveTab] = useState('leads');
  const [showLeadMetrics, setShowLeadMetrics] = useState(() => typeof window === 'undefined' || window.innerWidth >= 768);
  const [enrichingVendor, setEnrichingVendor] = useState(false);
  const [hasExecutedSearch, setHasExecutedSearch] = useState(!IS_DESKTOP || Boolean(initialQuery && initialCity));
  const [selectedVendor, setSelectedVendor] = useState(null);
  const [missionCompleteRun, setMissionCompleteRun] = useState(null);
  const [sessions, setSessions] = useState([]);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [isFoldersModalOpen, setIsFoldersModalOpen] = useState(false);
  const [mobileZonesOpen, setMobileZonesOpen] = useState(false);
  const [activeSubcategories, setActiveSubcategories] = useState(undefined);
  const [upgradeMessage, setUpgradeMessage] = useState(null);
  const [confirmDraft, setConfirmDraft] = useState(null);

  const hasExecutedRef = useRef(hasExecutedSearch);
  const scanningRef = useRef(false);
  const stopCooldownUntilRef = useRef(0);
  const activeSessionIdRef = useRef('');
  const activeFolderIdRef = useRef('');
  const pendingSweepResetRef = useRef(false);
  const autoStartRef = useRef(false);
  const userLaunchedRef = useRef(false);

  const vault = useLeadsVault({ country });
  const scrapedFolders = useScrapedFolders();
  const masterZones = useMasterZones(city, country);

  const [filterState, setFilterState] = useState({
    query: '', source: 'all', phoneOnly: false, landlineOnly: false, whatsAppOnly: false, dmOnly: false, websiteOnly: false, noWebsiteOnly: false, emailOnly: false, deepOnly: false, primeOnly: false, minRating: 0, sort: 'newest'
  });

  const handleFilterChange = useCallback((key, val) => {
    setFilterState((prev) => ({
      ...prev,
      [key]: val,
      ...(key === 'phoneOnly' && val ? { landlineOnly: false } : {}),
      ...(key === 'landlineOnly' && val ? { phoneOnly: false } : {}),
      ...(key === 'websiteOnly' && val ? { noWebsiteOnly: false } : {}),
      ...(key === 'noWebsiteOnly' && val ? { websiteOnly: false } : {})
    }));
    const fMap = { query: 'setSearchQuery', source: 'setSourceFilter', whatsAppOnly: 'setWhatsappOnly', dmOnly: 'setDecisionMakerOnly', emailOnly: 'setEmailOnly', deepOnly: 'setDeepOnly', minRating: 'setMinRating', sort: 'setSortOrder' };
    if (fMap[key]) vault[fMap[key]](['query', 'source', 'minRating', 'sort'].includes(key) ? (val || (key === 'source' ? 'all' : key === 'sort' ? 'newest' : '')) : Boolean(val));
    if (key === 'phoneOnly') { vault.setPhoneOnly(val); if (val) { vault.setMobileOnly(false); vault.setLandlineOnly(false); } }
    if (key === 'landlineOnly') { vault.setLandlineOnly(val); if (val) { vault.setMobileOnly(false); vault.setPhoneOnly(false); } }
    if (key === 'websiteOnly') { vault.setWebsiteOnly(val); if (val) vault.setNoWebsiteOnly(false); }
    if (key === 'noWebsiteOnly') { vault.setNoWebsiteOnly(val); if (val) vault.setWebsiteOnly(false); }
    if (key === 'primeOnly') { vault.setMobileOnly(val); vault.setMinRating(val ? 4 : 0); }
  }, [vault]);

  const handleResetFilters = useCallback(() => {
    setFilterState({ query: '', source: 'all', phoneOnly: false, landlineOnly: false, whatsAppOnly: false, dmOnly: false, websiteOnly: false, noWebsiteOnly: false, emailOnly: false, deepOnly: false, primeOnly: false, minRating: 0, sort: 'newest' });
    vault.resetFilters();
  }, [vault]);

  const refreshSessions = useCallback(async () => {
    try {
      setLoadingSessions(true);
      const data = await getSessions();
      if (Array.isArray(data)) setSessions(data);
    } catch { /* ignore */ } finally { setLoadingSessions(false); }
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => { void refreshSessions(); }, 0);
    return () => window.clearTimeout(t);
  }, [refreshSessions]);

  const activeVendor = useMemo(() => {
    if (!selectedVendor) return null;
    const tid = safeLeadId(selectedVendor);
    return vault.vendors.find((v) => safeLeadId(v) === tid) || selectedVendor;
  }, [vault.vendors, selectedVendor]);

  const stream = useMasterStream({
    onVendorReceived: useCallback((vendor, incomingSessionId) => {
      const targetSid = incomingSessionId || vendor?.sessionId || '';
      if (activeSessionIdRef.current && targetSid && targetSid !== activeSessionIdRef.current) return;
      // Never adopt a background search's session before this sandbox starts.
      if (!activeSessionIdRef.current) {
        if (!targetSid) return;
        if (!scanningRef.current && !hasExecutedRef.current) return;
        activeSessionIdRef.current = targetSid;
      }
      if (hasExecutedRef.current || scanningRef.current) vault.ingestLead(vendor);
    }, [vault]),
    onSweepFinished: useCallback(async (payload) => {
      scanningRef.current = false;
      const sid = payload?.sessionId || activeSessionIdRef.current;
      const fid = payload?.folderId || activeFolderIdRef.current;
      persistLastCockpitRun({ sessionId: sid, folderId: fid });
      refreshSessions();
      scrapedFolders.refreshFolders();
      if (payload?.status === 'complete' || payload?.status === 'completed' || payload?.status === 'target_reached') {
        const quotaInfo = await fetchPostScrapeQuotaInfo({ isMaster: true });
        setMissionCompleteRun({ ...payload, quotaInfo });
        toast.success(`Master territory sweep complete: ${vault.metrics.total.toLocaleString()} leads saved.`);
      }
    }, [refreshSessions, scrapedFolders, vault.metrics.total])
  });
  useEffect(() => {
    hasExecutedRef.current = hasExecutedSearch;
    scanningRef.current = stream.scanning;
    const sid = String(stream.currentRun?.sessionId || stream.currentRun?.runId || '');
    const fid = String(stream.currentRun?.folderId || stream.sweepProgress?.folderId || '');
    if (stream.scanning && sid) {
      activeSessionIdRef.current = sid;
      if (fid) activeFolderIdRef.current = fid;
      persistLastCockpitRun({ sessionId: sid, folderId: activeFolderIdRef.current });
    }
  }, [hasExecutedSearch, stream.scanning, stream.currentRun, stream.sweepProgress?.folderId]);

  const restoredLastRef = useRef(false);
  useEffect(() => {
    if (restoredLastRef.current || userLaunchedRef.current || scanningRef.current || searchParams.has('folderId') || searchParams.has('resumeFolder') || searchParams.get('autoStart') === '1') {
      restoredLastRef.current = true;
      return;
    }
    restoredLastRef.current = true;
    void restoreLastCockpitRun({
      isMaster: true, shouldAbort: () => userLaunchedRef.current || scanningRef.current,
      scrapedFolders, getScrapeJobs, getSessions, vault, stream, setQuery, setCity, setCountry,
      resetAllFilters: handleResetFilters, activeSessionIdRef, activeFolderIdRef, setHasExecutedSearch, setActiveTab
    }).catch(() => {});
  }, [searchParams, scrapedFolders, vault, stream, handleResetFilters]);

  useEffect(() => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (hasExecutedRef.current || autoStartRef.current) next.delete('autoStart');
      if (query) next.set('q', query); else next.delete('q');
      if (city) next.set('city', city); else next.delete('city');
      if (country && country !== 'IN') next.set('country', country); else next.delete('country');
      return next;
    }, { replace: true });
  }, [query, city, country, setSearchParams]);

  const handleStartSweep = useCallback(async (subs, explicitZones, overrideParams = {}) => {
    const qRun = overrideParams.query ?? query;
    const locRun = overrideParams.city ?? city;
    const ccRun = String(overrideParams.country ?? country).toUpperCase();
    if (!qRun?.trim() || !locRun?.trim()) {
      toast.error(`Enter category and a ${masterZones.labels.level2} or ${masterZones.labels.level1}.`);
      return;
    }
    if (qRun !== query) setQuery(qRun);
    if (locRun !== city) setCity(locRun);
    if (ccRun !== country) setCountry(ccRun);
    const chosenZones = Array.isArray(explicitZones) && explicitZones.length > 0
      ? explicitZones
      : masterZones.selectedZoneNames || undefined;
    setActiveSubcategories(subs);
    try {
      userLaunchedRef.current = true;
      hasExecutedRef.current = true;
      scanningRef.current = true;
      const clientSid = `sweep_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      activeSessionIdRef.current = clientSid;
      pendingSweepResetRef.current = false;
      vault.clearVault();
      scrapedFolders.clearFolderSelection();
      if (searchParams.has('folderId')) {
        const nextParams = new URLSearchParams(searchParams);
        nextParams.delete('folderId');
        setSearchParams(nextParams, { replace: true });
      }
      setUpgradeMessage(null);
      setHasExecutedSearch(true);
      const started = await stream.startSweep({
        query: qRun,
        location: locRun,
        country: ccRun,
        selectedZones: chosenZones,
        subcategories: subs,
        targetLeads: Number(overrideParams.targetLeads ?? targetLeads) || 0,
        locationMeta: overrideParams.locationMeta,
        sessionId: clientSid
      });
      if (started?.sessionId) activeSessionIdRef.current = started.sessionId;
      if (started?.folderId) activeFolderIdRef.current = started.folderId;
      persistLastCockpitRun({ sessionId: started?.sessionId || '', folderId: started?.folderId || '' });
      scrapedFolders.refreshFolders();
      if (started?.cancelled) {
        scanningRef.current = false;
        toast('Master sweep paused.');
        return;
      }
      toast.success(`Master sweep started: ${qRun} across ${started?.cityName || locRun}.`);
    } catch (err) {
      pendingSweepResetRef.current = false;
      scanningRef.current = false;
      if (err?.upgradeRequired) { setUpgradeMessage({ message: err.message || 'Master free trial exhausted. Upgrade to continue.', reason: err.upgradeReason }); return; }
      toast.error(err?.message || 'Master Fleet accepts only District or State searches.');
    }
  }, [query, city, country, targetLeads, masterZones, stream, vault, scrapedFolders, searchParams, setSearchParams]);

  const handleStopSweep = useCallback(async () => {
    if (Date.now() < stopCooldownUntilRef.current) return;
    stopCooldownUntilRef.current = Date.now() + 900;
    try {
      userLaunchedRef.current = true;
      const fId = activeFolderIdRef.current || stream.sweepProgress?.folderId || scrapedFolders.activeSelection?.folderId || '';
      const result = await stream.stopSweep(fId);
      if (result?.ok === false) throw new Error(result.error || 'The server did not stop the Master sweep.');
      scanningRef.current = false;
      scrapedFolders.refreshFolders();
      toast('Master sweep paused. Progress saved to Folders.', { icon: '⏹️' });
    } catch (err) {
      toast.error(err?.message || 'Failed to stop the Master sweep. Check the connection and try again.');
    }
  }, [stream, scrapedFolders]);

  const handleResumeSweep = useCallback(async () => {
    if (Date.now() < stopCooldownUntilRef.current) return;
    stopCooldownUntilRef.current = Date.now() + 900;
    try {
      const fId = activeFolderIdRef.current
        || stream.sweepProgress?.folderId
        || stream.currentRun?.folderId
        || scrapedFolders.activeSelection?.folderId
        || '';
      if (fId) {
        activeFolderIdRef.current = fId;
        const r = await executeFolderResume({ folderId: fId, scrapedFolders, setQuery, setCity, setCountry, resetAllFilters: handleResetFilters, vault, stream, activeSessionIdRef, activeFolderIdRef, setHasExecutedSearch, setActiveTab });
        if (r?.ok) { toast.success('Resuming Master sweep at 0 extra cost…'); return; }
      }
      const nextZoneIdx = stream.sweepProgress?.overallCompletedMandals || 0;
      const resumed = await stream.startSweep({
        query, location: city, country, selectedZones: masterZones.selectedZoneNames || undefined,
        subcategories: activeSubcategories, targetLeads: Number(targetLeads) || 0,
        startZoneIndex: nextZoneIdx, resumeSessionId: activeSessionIdRef.current || undefined, resumeFolderId: fId || undefined
      });
      if (resumed?.sessionId) activeSessionIdRef.current = resumed.sessionId;
      if (resumed?.folderId) activeFolderIdRef.current = resumed.folderId;
      toast.success('Resuming Master sweep…');
    } catch (err) {
      if (err?.upgradeRequired) { setUpgradeMessage({ message: err.message, reason: err.upgradeReason }); return; }
      toast.error(err?.message || 'Failed to resume Master sweep.');
    }
  }, [query, city, country, targetLeads, masterZones, activeSubcategories, stream, scrapedFolders, handleResetFilters, vault]);

  useEffect(() => {
    if (autoStartRef.current) return;
    const draft = takePendingLaunch(searchParams, setSearchParams, country);
    if (!draft) return;
    autoStartRef.current = true;
    userLaunchedRef.current = true;
    restoredLastRef.current = true;
    setQuery(draft.query);
    setCity(draft.city);
    setCountry(draft.country);
    setConfirmDraft(draft);
  }, [searchParams, setSearchParams, country]);

  const handleLoadFolderScope = useCallback(async (folderId, scope = {}) => {
    const detail = await scrapedFolders.loadFolderScope(folderId, scope);
    if (applyLoadedFolderState({ detail, setQuery, setCity, setCountry, resetAllFilters: handleResetFilters, vault, stream, activeSessionIdRef, activeFolderIdRef, setHasExecutedSearch, setActiveTab })) {
      toast.success(`Loaded ${detail.leads.length} leads from "${detail.folder?.title || 'Folder'}"`);
    }
  }, [scrapedFolders, vault, stream, handleResetFilters]);

  const autoFolderRef = useRef('');
  useEffect(() => {
    const targetFolderId = searchParams.get('folderId') || searchParams.get('resumeFolder');
    if (!targetFolderId || autoFolderRef.current === targetFolderId) return;
    autoFolderRef.current = targetFolderId;
    userLaunchedRef.current = true;
    const wantResume = searchParams.get('autoResume') === '1';
    if (wantResume) { const clean = new URLSearchParams(searchParams); clean.delete('autoResume'); setSearchParams(clean, { replace: true }); }
    void openFolderFromRoute({ folderId: targetFolderId, wantResume, scrapedFolders, setQuery, setCity, setCountry, resetAllFilters: handleResetFilters, vault, stream, activeSessionIdRef, activeFolderIdRef, setHasExecutedSearch, setActiveTab, isMaster: true })
      .then((res) => { if (wantResume && res?.resumed?.ok && !res.resumed.cancelled) toast.success(`Resuming Master sweep (${res.resumed.existingLeadsCount || 0} leads restored, 0 extra credit).`); })
      .catch(() => toast.error('Could not open this saved folder. Return to Folders to try again.'));
  }, [searchParams, setSearchParams, scrapedFolders, handleResetFilters, vault, stream]);

  const handleExportCsv = useCallback(async () => {
    try {
      const slug = (v) => String(v || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
      const cleanName = `Scraper_${[slug(query || 'master'), slug(city), slug(country)].filter(Boolean).join('_')}_leads.csv`;
      const fId = activeFolderIdRef.current || scrapedFolders.activeSelection?.folderId || '';
      const ok = fId && scrapedFolders.exportFolderCsv ? await scrapedFolders.exportFolderCsv(fId, { query, city, country, liveLeads: vault.vendors }) : '';
      if (ok) { toast.success('Enriched 30-column CSV downloaded.'); return; }
      if (await vault.exportCsv(cleanName, { query, country, city })) toast.success('CSV downloaded.'); else toast.error('No visible leads to export.');
    } catch (err) { toast.error(err?.message || 'CSV export failed.'); }
  }, [vault, scrapedFolders, query, city, country]);

  const canResumeNow = canResumeFolderState(stream.sweepProgress, activeFolderIdRef.current || scrapedFolders.activeSelection?.folderId || '', stream.scanning);

  return (
    <div className="lp-canvas-bg lp-cockpit-shell lp-cockpit--classic">
      <CommandCenterHeader
        navigate={navigate} activeTab={activeTab} setActiveTab={setActiveTab}
        effectiveRuns={scrapedFolders.folders.length ? scrapedFolders.folders : sessions}
        isEngineReady={stream.sseStatus === 'open'} sseStatus={stream.sseStatus}
        isMaster={true} searchCountry={country} isHeroMode={false}
        onResetToHero={() => navigate('/')}
        onOpenFolders={() => setIsFoldersModalOpen(true)} foldersCount={scrapedFolders.folders.length}
        activeSessionId={stream.scanning ? (stream.currentRun?.sessionId || '') : ''}
      />

      {upgradeMessage && <PlanExhaustedBanner message={upgradeMessage.message} reason={upgradeMessage.reason} onDismiss={() => setUpgradeMessage(null)} isMaster />}
      <main className="lp-cockpit-main lp-cockpit-main--master">
        <div className="lp-cockpit-split">
        <div className="lp-cockpit-left">
          <div className="lp-cockpit-deck-classic">
            <CockpitGuide />
            <PromoTopBar country={country} />
            <CockpitMissionBar
              query={query} city={city} country={country}
              scanning={stream.scanning} stopping={stream.stopping}
              canResume={canResumeNow}
              targetLeads={targetLeads} onChangeTargetLeads={setTargetLeads}
              onNewSearch={() => navigate('/')} onStopSweep={handleStopSweep} onResumeSweep={handleResumeSweep}
              onExportCsv={handleExportCsv} isMaster
              onPublishPage={() => openPublishContactsModal({ query, city, country, sessionId: activeSessionIdRef.current, leads: vault.filteredVendors })}
            />

            <CockpitLeadMetrics metrics={vault.metrics} scanning={stream.scanning} progress={stream.sweepProgress} expanded={showLeadMetrics} onToggle={() => setShowLeadMetrics((value) => !value)} filters={filterState} onFilterChange={handleFilterChange} onResetFilters={handleResetFilters} />
          </div>

            {activeTab === 'leads' ? (
              <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
                <div className="lp-glass-subtle cc-leads-surface" data-guide-target="lead-results">
                  <LeadsTableView
                    filters={filterState} updateFilter={handleFilterChange} onResetFilters={handleResetFilters}
                    filteredVendors={vault.filteredVendors} pageRows={vault.pageRows} syncNonce={vault.syncNonce}
                    currentPage={vault.currentPage} pageSize={vault.pageSize} pageCount={vault.pageCount}
                    setPage={vault.setCurrentPage} setPageSize={vault.setPageSize}
                    country={country} scanning={stream.scanning}
                    freshLeadIds={vault.freshLeadIds} phoneJustFoundIds={vault.phoneJustFoundIds}
                    setSelectedVendor={setSelectedVendor}
                    onSaveToFolder={() => setIsFoldersModalOpen(true)}
                    folders={scrapedFolders.folders} activeSelection={scrapedFolders.activeSelection}
                    onClearFolderSelection={() => { scrapedFolders.clearFolderSelection(); vault.clearVault(); }}
                    onQuickOpenFolder={(id) => handleLoadFolderScope(id, {})}
                    onOpenFoldersModal={() => setIsFoldersModalOpen(true)}
                    onDeepEnrichPage={async (rows) => {
                      const ids = (rows || []).map((r) => r.id).filter(Boolean);
                      if (ids.length === 0) return;
                      const res = await deepEnrichBatch(ids, stream.currentRun?.sessionId || null);
                      if (res?.queued > 0) {
                        toast.success(`Queued ${res.queued} leads for deep contact enrichment!`);
                      } else if (res?.updatedVendors?.length) {
                        for (const uv of res.updatedVendors) vault.ingestLead(uv);
                        toast.success(`Deep enriched ${res.updatedVendors.length} visible leads!`);
                      } else {
                        toast('Deep enrich finished.', { icon: 'ℹ️' });
                      }
                    }}
                  />
                </div>
              </div>
            ) : (
              <div className="lp-glass-subtle" style={{ flex: 1, overflowY: 'auto', padding: 16 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                  <h2 style={{ margin: 0, fontSize: 14, fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <FolderArchive size={16} color="#d97706" /> Master Saved Runs ({sessions.length})
                  </h2>
                  <button type="button" onClick={refreshSessions} disabled={loadingSessions} style={{ padding: 6, borderRadius: 8, border: 'none', background: '#f8fafc', cursor: 'pointer' }}>
                    <RefreshCw size={14} />
                  </button>
                </div>
                {sessions.map((s) => (
                  <div key={s.id || s.sessionId} style={{ padding: '10px 0', borderBottom: '1px solid rgba(15,23,42,0.06)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 700 }}>{s.name || s.query || 'Saved Run'}</div>
                      <div style={{ fontSize: 11.5, color: 'var(--lp-ink-4)' }}>{s.location || s.city || country} · {s.leadsHarvested || 0} leads</div>
                    </div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button type="button" onClick={() => { vault.loadSessionLeads(s.id || s.sessionId); setActiveTab('leads'); }} style={{ padding: '4px 10px', borderRadius: 8, border: '1px solid rgba(217,119,6,0.34)', background: '#fffbeb', color: '#92400e', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>Load</button>
                      <button type="button" onClick={async () => { await deleteSession(s.id || s.sessionId); refreshSessions(); }} style={{ padding: '4px 10px', borderRadius: 8, border: '1px solid rgba(225,29,72,0.24)', background: '#fff1f2', color: '#be123c', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>Delete</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
        </div>
        <aside className="lp-cockpit-right">
          <ZonesSidePanel
            isMaster
            city={city}
            zones={masterZones?.zones?.length ? masterZones.zones : (stream.sweepProgress?.zones || [])}
            leads={vault.vendors || vault.filteredVendors}
            sweepProgress={stream.sweepProgress}
            activePoint={stream.activePoint}
            sseStatus={stream.sseStatus}
            scanning={stream.scanning}
            stopping={stream.stopping}
            metrics={vault.metrics}
            selectedZone={filterState.query}
            onSelectZone={(z) => handleFilterChange('query', z)}
            onStopSweep={handleStopSweep}
            onResumeSweep={canResumeNow ? handleResumeSweep : undefined}
            mobileOpen={mobileZonesOpen}
            onCloseMobile={() => setMobileZonesOpen(false)}
          />
        </aside>
        </div>
      </main>

      <ScrapedFoldersModal
        isOpen={isFoldersModalOpen} onClose={() => setIsFoldersModalOpen(false)}
        folders={scrapedFolders.folders} loading={scrapedFolders.loading} onRefresh={scrapedFolders.refreshFolders}
        onLoadScope={handleLoadFolderScope} onExportCsv={(id, scope) => scrapedFolders.exportFolderCsv(id, scope)}
        onExportVcf={async (folder) => {
          const detail = await scrapedFolders.loadFolderScope(folder.id, {});
          if (detail?.leads?.length) exportLeadsToVcf(detail.leads, `${folder.query}_${folder.city}_contacts`);
        }}
        onResumeFolder={async (id) => {
          const r = await executeFolderResume({ folderId: id, scrapedFolders, setQuery, setCity, setCountry, resetAllFilters: handleResetFilters, vault, stream, activeSessionIdRef, activeFolderIdRef, setHasExecutedSearch, setActiveTab });
          if (r?.ok) toast.success(`Resuming remaining Master zones (${r.existingLeadsCount || 0} leads restored, 0 extra credit).`);
        }}
        onDeleteFolder={async (id) => {
          const r = await scrapedFolders.deleteFolder(id, { activeSessionId: activeSessionIdRef.current, query, city });
          if (r?.shouldClearCockpit) {
            if (stream.scanning) stream.stopSweep?.();
            activeSessionIdRef.current = '';
            vault.clearVault();
            setSelectedVendor(null);
          }
        }}
      />

      <CockpitDossierDrawer
        vendor={activeVendor} country={country} onClose={() => setSelectedVendor(null)} enriching={enrichingVendor}
        onSaveToFolder={() => setIsFoldersModalOpen(true)}
        onDeepEnrich={async (v) => {
          setEnrichingVendor(true);
          try {
            const res = await deepEnrichVendor(v.id);
            if (res?.vendor) { vault.ingestLead(res.vendor); setSelectedVendor(res.vendor); toast.success('Dossier updated!'); }
          } catch { toast.error('Deep extraction unavailable.'); } finally { setEnrichingVendor(false); }
        }}
      />

      <MissionCompleteDrawer
        isOpen={Boolean(missionCompleteRun)} leadsCount={vault.metrics.total}
        mobilesCount={vault.metrics.mobiles} whatsappCount={vault.metrics.whatsapps}
        quotaInfo={missionCompleteRun?.quotaInfo || null}
        onUpgradePlan={() => { setMissionCompleteRun(null); navigate('/pricing?upgrade=1'); }}
        onExportCsv={handleExportCsv} onOpenFolder={() => setIsFoldersModalOpen(true)} onClose={() => setMissionCompleteRun(null)}
      />
      <MobileBottomNav mode="cockpit" tone="pearl" activeTab={activeTab} leadsCount={vault.metrics.total} zonesCount={masterZones?.zones?.length || 0} onSelectTab={setActiveTab} onOpenZones={() => setMobileZonesOpen(true)} onOpenFolders={() => setIsFoldersModalOpen(true)} onFocusSearch={() => navigate('/')} />
      <ScrapeConfirmModal
        draft={confirmDraft} isMaster zonesCount={masterZones?.zones?.length || 0} folders={scrapedFolders.folders} onCancel={() => setConfirmDraft(null)}
        onConfirm={(d) => { setConfirmDraft(null); void handleStartSweep(d.subcategories, d.explicitZones, { query: d.query, city: d.city, country: d.country, locationMeta: d.locationMeta }); }}
        onResumeExisting={async (fId) => { setConfirmDraft(null); const r = await executeFolderResume({ folderId: fId, scrapedFolders, setQuery, setCity, setCountry, resetAllFilters: handleResetFilters, vault, stream, activeSessionIdRef, activeFolderIdRef, setHasExecutedSearch, setActiveTab }); if (r?.ok) toast.success(`Resuming Master folder (${r.existingLeadsCount || 0} leads restored, 0 extra credit).`); }}
      />
      <AdminSitePopupHost isMaster />
    </div>
  );
}
