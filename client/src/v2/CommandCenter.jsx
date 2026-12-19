import React, { useState, useCallback, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import toast from '@shared/ui/toast';
import EDITION_CONFIG from '../edition.config';
import { IS_DESKTOP } from '../desktop';
import { useSweepStream } from './hooks/useSweepStream';
import { useLeadsVault } from './hooks/useLeadsVault';
import { useScrapedFolders } from '@shared/folders/useScrapedFolders';
import ScrapedFoldersModal from '@shared/folders/ScrapedFoldersModal';
import { applyLoadedFolderState, canResumeFolderState, executeFolderResume, openFolderFromRoute, persistLastCockpitRun, restoreLastCockpitRun } from '@shared/folders/resumeHelper';
import { useCityZones } from '@shared/cockpit/useCityZones';
import CockpitMissionBar from '@shared/cockpit/CockpitMissionBar';
import AdminSitePopupHost from '@shared/popups/AdminSitePopupHost';
import { safeLeadId } from './utils/safeTypes';
import CommandCenterHeader from './components/CommandCenterHeader';
import CockpitGuide from '@shared/cockpit/CockpitGuide';
import CockpitLeadMetrics from '@shared/cockpit/CockpitLeadMetrics';
import LeadsTableView from './components/views/LeadsTableView';
import SavedRunsPanel from './components/SavedRunsPanel';
import ZonesSidePanel from '@shared/cockpit/ZonesSidePanel';
import CockpitDossierDrawer from './components/dossier/CockpitDossierDrawer';
import MissionCompleteDrawer from './components/popups/MissionCompleteDrawer';
import { exportLeadsToVcf } from '../utils/whatsappCatalog';
import { getSessions, getScrapeJobs, deleteSession, deepEnrichVendor, deepEnrichBatch } from './api';
import PromoTopBar from '@shared/search/PromoTopBar';
import PlanExhaustedBanner from '@shared/components/PlanExhaustedBanner';
import MobileBottomNav from '@shared/mobile/MobileBottomNav';
import { openPublishContactsModal } from '@shared/ui/PublishContactsModal';
import { ScrapeConfirmModal, takePendingLaunch } from '@shared/ui/ScrapeConfirmModal';
import { fetchPostScrapeQuotaInfo } from '@shared/utils/quotaReminder';

export default function CommandCenter({ edition = EDITION_CONFIG }) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialCountry = (searchParams.get('country') || 'IN').toUpperCase();
  const initialQuery = searchParams.get('q') || searchParams.get('query') || '';
  const initialCity = searchParams.get('city') || '';
  const initialZoneMode = searchParams.get('zoneMode') === 'smart' ? 'smart' : 'all';
  const [query, setQuery] = useState(initialQuery);
  const [city, setCity] = useState(initialCity);
  const [country, setCountry] = useState(initialCountry);
  const [strategy, setStrategy] = useState(edition.isMaster ? 'district' : 'smart');
  const [targetLeads, setTargetLeads] = useState(0);
  const [activeTab, setActiveTab] = useState('leads');
  const [enrichingVendor, setEnrichingVendor] = useState(false);
  const [hasExecutedSearch, setHasExecutedSearch] = useState(!IS_DESKTOP || Boolean(initialQuery && initialCity));
  const [selectedVendor, setSelectedVendor] = useState(null);
  const [missionCompleteRun, setMissionCompleteRun] = useState(null);
  const [sessions, setSessions] = useState([]);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [isFoldersModalOpen, setIsFoldersModalOpen] = useState(false);
  const [mobileZonesOpen, setMobileZonesOpen] = useState(false);
  const [showLeadMetrics, setShowLeadMetrics] = useState(() => typeof window === 'undefined' || window.innerWidth >= 768);
  const [upgradeState, setUpgradeState] = useState(null);
  const [confirmDraft, setConfirmDraft] = useState(null);
  const autoStartRef = useRef(false);
  const userLaunchedRef = useRef(false);
  const hasExecutedRef = useRef(hasExecutedSearch);
  const scanningRef = useRef(false);
  const stopCooldownUntilRef = useRef(0);
  hasExecutedRef.current = hasExecutedSearch;
  const vault = useLeadsVault({ country });
  const scrapedFolders = useScrapedFolders();
  const cityZones = useCityZones({ city, country, initialMode: initialZoneMode });
  const [filterState, setFilterState] = useState({
    query: '', phoneOnly: false, landlineOnly: false, whatsAppOnly: false, dmOnly: false, websiteOnly: false, noWebsiteOnly: false, emailOnly: false, deepOnly: false, primeOnly: false, minRating: 0, sort: 'newest'
  });

  const handleFilterChange = useCallback((key, val) => {
    setFilterState((prev) => ({ ...prev, [key]: val }));
    const fMap = { query: 'setSearchQuery', whatsAppOnly: 'setWhatsappOnly', dmOnly: 'setDecisionMakerOnly', emailOnly: 'setEmailOnly', deepOnly: 'setDeepOnly', minRating: 'setMinRating', sort: 'setSortOrder' };
    if (fMap[key]) vault[fMap[key]](key === 'query' || key === 'sort' || key === 'minRating' ? val : Boolean(val));
    if (key === 'phoneOnly') { vault.setPhoneOnly(val); if (val) { vault.setMobileOnly(false); vault.setLandlineOnly(false); } }
    if (key === 'landlineOnly') { vault.setLandlineOnly(val); if (val) { vault.setMobileOnly(false); vault.setPhoneOnly(false); } }
    if (key === 'websiteOnly') { vault.setWebsiteOnly(val); if (val) vault.setNoWebsiteOnly(false); }
    if (key === 'noWebsiteOnly') { vault.setNoWebsiteOnly(val); if (val) vault.setWebsiteOnly(false); }
    if (key === 'primeOnly') { vault.setMobileOnly(val); vault.setMinRating(val ? 4 : 0); }
  }, [vault]);

  const handleResetFilters = useCallback(() => {
    setFilterState({ query: '', phoneOnly: false, landlineOnly: false, whatsAppOnly: false, dmOnly: false, websiteOnly: false, noWebsiteOnly: false, emailOnly: false, deepOnly: false, primeOnly: false, minRating: 0, sort: 'newest' });
    vault.resetFilters();
  }, [vault]);

  const refreshSessions = useCallback(async () => {
    try {
      setLoadingSessions(true);
      const data = await getSessions();
      if (Array.isArray(data)) setSessions(data);
    } catch (_) { /* ignore */ } finally {
      setLoadingSessions(false);
    }
  }, []);

  useEffect(() => { refreshSessions(); }, [refreshSessions]);

  useEffect(() => {
    if (!selectedVendor) return;
    const targetId = safeLeadId(selectedVendor);
    const found = vault.vendors.find((v) => safeLeadId(v) === targetId);
    if (found && found !== selectedVendor) setSelectedVendor(found);
  }, [vault.vendors, selectedVendor]);

  const activeSessionIdRef = useRef('');
  const activeFolderIdRef = useRef('');
  const pendingSweepResetRef = useRef(false);

  const stream = useSweepStream({
    isMaster: Boolean(edition.isMaster),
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
    onActivePoint: useCallback(() => {}, []),
    onSweepFinished: useCallback(async (payload) => {
      const sid = payload?.sessionId || activeSessionIdRef.current;
      if (sid) {
        try { localStorage.setItem('lp_cockpit_last_session', String(sid)); } catch (_) { /* ignore */ }
      }
      let syncedCount = vault.metrics.total;
      if (sid) {
        try {
          const detail = await scrapedFolders.loadFolderScope(payload?.folderId || activeFolderIdRef.current || sid, {});
          if (sid !== activeSessionIdRef.current) return;
          if (Array.isArray(detail?.leads) && detail.leads.length >= syncedCount) {
            vault.replaceLeads(detail.leads);
            syncedCount = detail.leads.length;
          }
        } catch (_) { /* ignore */ }
      }
      const st = String(payload?.status || '').toLowerCase();
      const doneZ = Number(payload?.overallCompletedMandals ?? 0), totalZ = Number(payload?.totalMandalsAcrossAll ?? 0);
      if (st === 'target_reached' || ((st === 'complete' || st === 'completed') && (totalZ <= 1 || doneZ >= totalZ))) {
        toast.success(`Sweep complete: ${syncedCount} unique leads saved to Folders.`);
        const quotaInfo = await fetchPostScrapeQuotaInfo({ isMaster: Boolean(edition.isMaster) });
        if (sid && sid !== activeSessionIdRef.current) return;
        setMissionCompleteRun({ query, city, leadsCount: syncedCount, mobilesCount: vault.metrics.mobiles, quotaInfo, completionType: st === 'target_reached' ? 'target' : 'complete' });
      } else { toast(`Sweep paused (${doneZ}/${totalZ || '?'} zones) — ${syncedCount} leads saved. Click Resume to continue.`); }
      refreshSessions();
      scrapedFolders.refreshFolders();
    }, [query, city, vault, refreshSessions, scrapedFolders])
  });
  scanningRef.current = stream.scanning;

  useEffect(() => {
    const run = stream.currentRun;
    const sid = String(run?.sessionId || run?.runId || '');
    if (!stream.scanning || !sid || activeSessionIdRef.current === sid) return;
    activeSessionIdRef.current = sid;
    activeFolderIdRef.current = run.folderId || activeFolderIdRef.current;
    persistLastCockpitRun({ sessionId: sid, folderId: activeFolderIdRef.current });
    if (run.query) setQuery(run.query);
    if (run.city) setCity(run.city);
    if (run.country) setCountry(String(run.country).toUpperCase());
    setHasExecutedSearch(true);
  }, [stream.currentRun, stream.scanning]);

  const restoredLastSessionRef = useRef(false);
  useEffect(() => {
    const skip = restoredLastSessionRef.current || userLaunchedRef.current || scanningRef.current || searchParams.has('folderId') || searchParams.has('resumeFolder') || searchParams.get('autoStart') === '1';
    restoredLastSessionRef.current = true;
    if (skip) return undefined;
    void restoreLastCockpitRun({ isMaster: Boolean(edition.isMaster), shouldAbort: () => userLaunchedRef.current || scanningRef.current, scrapedFolders, getScrapeJobs, getSessions, vault, stream, setQuery, setCity, setCountry, resetAllFilters: handleResetFilters, activeSessionIdRef, activeFolderIdRef, setHasExecutedSearch, setActiveTab }).catch(() => {});
  }, [searchParams, edition.isMaster, scrapedFolders, vault, stream, handleResetFilters]);
  useEffect(() => {
    if (!stream.scanning) return undefined;
    const id = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') scrapedFolders.refreshFolders({ fromTimer: true });
    }, 6000);
    return () => clearInterval(id);
  }, [stream.scanning, scrapedFolders]);
  const [activeSubcategories, setActiveSubcategories] = useState(undefined);

  const handleStartSweep = useCallback(async (customSubcategories, explicitZones, overrides = {}) => {
    const qRun = String(overrides.query ?? query).trim(), cRun = String(overrides.city ?? city).trim();
    const ccRun = String(overrides.country ?? country).toUpperCase(), zMode = overrides.zoneMode || cityZones.zoneMode;
    if (!qRun || !cRun) { toast.error('Enter a business category and city on the Search page first.'); return; }
    if (qRun !== query) setQuery(qRun);
    if (cRun !== city) setCity(cRun);
    if (ccRun !== country) setCountry(ccRun);
    const subs = Array.isArray(customSubcategories) ? customSubcategories : undefined;
    const resolvedCityName = cityZones.zoneData?.cityName || cityZones.zoneData?.city || '';
    const isSameCity = resolvedCityName &&
      resolvedCityName.toLowerCase() === cRun.toLowerCase();
    const chosenZones =
      Array.isArray(explicitZones)
        ? explicitZones
        : (isSameCity && cityZones.selectedZoneNames && ccRun === country)
          ? cityZones.effectiveZones
          : undefined;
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
      setHasExecutedSearch(true);
      setUpgradeState(null);
      const started = await stream.startSweep({
        query: qRun, city: cRun, country: ccRun, strategy,
        zoneMode: zMode, selectedZones: chosenZones, subcategories: subs,
        targetLeads: Number(overrides.targetLeads ?? targetLeads) || 0,
        locationMeta: overrides.locationMeta,
        sessionId: clientSid
      });
      if (started?.sessionId) activeSessionIdRef.current = started.sessionId;
      if (started?.folderId) activeFolderIdRef.current = started.folderId;
      persistLastCockpitRun({ sessionId: started?.sessionId || '', folderId: started?.folderId || '' });
      scrapedFolders.refreshFolders();
      if (started?.cancelled) {
        scanningRef.current = false;
        toast('Sweep paused.');
        return;
      }
      toast.success(`Sweeping ${qRun} in ${cRun}…`);
    } catch (err) {
      pendingSweepResetRef.current = false;
      scanningRef.current = false;
      if (err?.upgradeRequired) { setUpgradeState({ message: err.message, reason: err.upgradeReason }); return; }
      toast.error(err?.message || 'Failed to start sweep.');
    }
  }, [query, city, country, strategy, targetLeads, cityZones, stream, vault, scrapedFolders]);

  // Show centered Apple-style scrape confirmation when arriving from Search or Login (?autoStart=1)
  useEffect(() => {
    if (autoStartRef.current) return;
    const draft = takePendingLaunch(searchParams, setSearchParams, country);
    if (!draft) return;
    autoStartRef.current = true;
    userLaunchedRef.current = true;
    setQuery(draft.query);
    setCity(draft.city);
    setCountry(draft.country);
    cityZones.setZoneMode(draft.zoneMode || 'all');
    setConfirmDraft(draft);
  }, [searchParams, setSearchParams, country, cityZones]);

  const handleStopSweep = useCallback(async () => {
    if (Date.now() < stopCooldownUntilRef.current) return;
    stopCooldownUntilRef.current = Date.now() + 900;
    try {
      userLaunchedRef.current = true;
      const fId = activeFolderIdRef.current || stream.sweepProgress?.folderId || scrapedFolders.activeSelection?.folderId || '';
      const result = await stream.stopSweep(fId);
      if (result?.ok === false) throw new Error(result.error || 'The server did not stop the sweep.');
      scanningRef.current = false;
      scrapedFolders.refreshFolders();
      toast('Sweep paused and saved to Folders.');
    } catch (err) {
      toast.error(err?.message || 'Failed to stop the sweep. Check the connection and try again.');
    }
  }, [stream, scrapedFolders]);

  const handleExportCsv = useCallback(async () => {
    try {
      const slug = (v) => String(v || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
      const cleanName = `Scraper_${[slug(query || 'leads'), slug(city), slug(country)].filter(Boolean).join('_')}_leads.csv`;
      const fId = activeFolderIdRef.current || scrapedFolders.activeSelection?.folderId || '';
      if (fId && scrapedFolders.exportFolderCsv) {
        const res = await scrapedFolders.exportFolderCsv(fId, { query, city, country, liveLeads: vault.vendors });
        if (res) { toast.success('Enriched 30-column CSV downloaded.'); return; }
      }
      const exported = await vault.exportCsv(cleanName, { query, country, city });
      if (exported) toast.success(`CSV downloaded with ${vault.metrics.filtered.toLocaleString()} visible leads.`); else toast.error('No visible leads to export.');
    } catch (err) { toast.error(err?.message || 'CSV export failed.'); }
  }, [vault, scrapedFolders, query, city, country]);

  const handleResumeSweep = useCallback(async () => {
    if (Date.now() < stopCooldownUntilRef.current) return;
    stopCooldownUntilRef.current = Date.now() + 900;
    try {
      userLaunchedRef.current = true;
      const fId = activeFolderIdRef.current
        || stream.sweepProgress?.folderId
        || stream.currentRun?.folderId
        || scrapedFolders.activeSelection?.folderId
        || '';
      if (fId) {
        activeFolderIdRef.current = fId;
        const res = await executeFolderResume({
          folderId: fId, scrapedFolders, setQuery, setCity, setCountry,
          resetAllFilters: handleResetFilters, vault, stream,
          activeSessionIdRef, activeFolderIdRef, setHasExecutedSearch, setActiveTab
        });
        if (res?.ok) { toast.success('Resuming remaining zones at 0 extra cost…'); return; }
      }
      const nextZoneIdx = stream.sweepProgress?.overallCompletedMandals || 0;
      const resumed = await stream.startSweep({
        query, city, country, strategy, zoneMode: cityZones.zoneMode,
        selectedZones: cityZones.selectedZoneNames ? cityZones.effectiveZones : undefined,
        subcategories: activeSubcategories, startZoneIndex: nextZoneIdx,
        targetLeads: Number(targetLeads) || 0,
        resumeSessionId: activeSessionIdRef.current || undefined,
        resumeFolderId: fId || undefined
      });
      if (resumed?.sessionId) activeSessionIdRef.current = resumed.sessionId;
      if (resumed?.folderId) activeFolderIdRef.current = resumed.folderId;
      toast.success('Resuming sweep…');
    } catch (err) { if (err?.upgradeRequired) setUpgradeState({ message: err.message, reason: err.upgradeReason }); else toast.error(err?.message || 'Failed to resume sweep.'); }
  }, [query, city, country, strategy, targetLeads, cityZones, activeSubcategories, stream, scrapedFolders, vault, handleResetFilters]);

  const handleNewSearch = useCallback(() => {
    navigate('/');
  }, [navigate]);

  const autoFolderRef = useRef('');
  useEffect(() => {
    const targetFolderId = searchParams.get('folderId') || searchParams.get('resumeFolder');
    if (!targetFolderId || autoFolderRef.current === targetFolderId) return;
    autoFolderRef.current = targetFolderId;
    userLaunchedRef.current = true;
    const wantResume = searchParams.get('autoResume') === '1';
    if (wantResume) {
      const clean = new URLSearchParams(searchParams);
      clean.delete('autoResume');
      setSearchParams(clean, { replace: true });
    }
    void openFolderFromRoute({
      folderId: targetFolderId, wantResume, scrapedFolders, setQuery, setCity, setCountry,
      resetAllFilters: handleResetFilters, vault, stream, activeSessionIdRef, activeFolderIdRef,
      setHasExecutedSearch, setActiveTab
    }).then((res) => {
      if (wantResume && res?.resumed?.ok && !res.resumed.cancelled) toast.success(`Resuming remaining zones (${res.resumed.existingLeadsCount || 0} leads restored, 0 extra credit).`);
      else if (!wantResume && res?.detail?.folder) toast.success(`Loaded ${res.detail.leads?.length || 0} leads from "${res.detail.folder.title || 'Folder'}"`);
    }).catch(() => toast.error('Could not open this saved folder. Return to Folders to try again.'));
  }, [searchParams, setSearchParams, scrapedFolders, handleResetFilters, vault, stream]);

  const canResumeNow = canResumeFolderState(stream.sweepProgress, activeFolderIdRef.current || scrapedFolders.activeSelection?.folderId || '', stream.scanning);

  const displayedVendors = vault.filteredVendors;
  const pageRows = vault.pageRows;
  const pageCount = vault.pageCount;

  return (
    <div className="lp-canvas-bg lp-cockpit-shell lp-cockpit--classic">
      <CommandCenterHeader
        navigate={navigate}
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        effectiveRuns={scrapedFolders.folders.length ? scrapedFolders.folders : sessions}
        isEngineReady={stream.sseStatus === 'open'}
        sseStatus={stream.sseStatus}
        isMaster={edition.isMaster}
        searchCountry={country}
        onOpenFolders={() => setIsFoldersModalOpen(true)}
        foldersCount={scrapedFolders.folders.length}
        activeSessionId={stream.scanning ? (stream.currentRun?.sessionId || activeSessionIdRef.current || '') : ''}
      />

      <main className="lp-cockpit-main">
        {upgradeState && <PlanExhaustedBanner message={upgradeState.message} reason={upgradeState.reason} onDismiss={() => setUpgradeState(null)} />}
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
              onNewSearch={handleNewSearch} onStopSweep={handleStopSweep} onResumeSweep={handleResumeSweep}
              onExportCsv={handleExportCsv}
              onPublishPage={() => openPublishContactsModal({ query, city, country, sessionId: activeSessionIdRef.current, leads: vault.filteredVendors })}
            />
            <CockpitLeadMetrics metrics={vault.metrics} scanning={stream.scanning} progress={stream.sweepProgress} expanded={showLeadMetrics} onToggle={() => setShowLeadMetrics((value) => !value)} filters={filterState} onFilterChange={handleFilterChange} onResetFilters={handleResetFilters} />
          </div>

            {activeTab === 'leads' ? (
              <div className="cc-leads-frame">
                <div className="lp-glass-subtle cc-leads-surface" data-guide-target="lead-results">
                  <LeadsTableView
                    filters={filterState} updateFilter={handleFilterChange} onResetFilters={handleResetFilters}
                    filteredVendors={displayedVendors} pageRows={pageRows} syncNonce={vault.syncNonce}
                    currentPage={vault.currentPage} pageSize={vault.pageSize} pageCount={pageCount}
                    setPage={vault.setCurrentPage} setPageSize={vault.setPageSize}
                    country={country} query={query} scanning={stream.scanning}
                    progress={stream.sweepProgress}
                    freshLeadIds={vault.freshLeadIds} phoneJustFoundIds={vault.phoneJustFoundIds}
                    setSelectedVendor={setSelectedVendor}
                    onSaveToFolder={() => setIsFoldersModalOpen(true)}
                    folders={scrapedFolders.folders}
                    activeSelection={scrapedFolders.activeSelection}
                    onClearFolderSelection={() => { scrapedFolders.clearFolderSelection(); vault.clearVault(); }}
                    onQuickOpenFolder={async (id) => {
                      const detail = await scrapedFolders.loadFolderScope(id, {});
                      applyLoadedFolderState({ detail, setQuery, setCity, setCountry, resetAllFilters: handleResetFilters, vault, stream, activeSessionIdRef, activeFolderIdRef, setHasExecutedSearch, setActiveTab });
                    }}
                    onOpenFoldersModal={() => setIsFoldersModalOpen(true)}
                    onDeepEnrichPage={async (rows) => {
                      const ids = (rows || []).map((r) => r.id).filter(Boolean);
                      if (ids.length === 0) return;
                      const res = await deepEnrichBatch(ids, stream.currentRun?.sessionId || null);
                      toast.success(`Deep enriching ${res?.queued || ids.length} visible leads live...`);
                    }}
                  />
                </div>
              </div>
            ) : (
              <SavedRunsPanel
                sessions={sessions} loadingSessions={loadingSessions} country={country}
                onRefresh={refreshSessions}
                onLoad={(s) => { vault.loadSessionLeads(s.id || s.sessionId); setActiveTab('leads'); }}
                onDelete={async (s) => { await deleteSession(s.id || s.sessionId); refreshSessions(); }}
              />
            )}
        </div>
        <aside className="lp-cockpit-right">
          <ZonesSidePanel
            isMaster={Boolean(edition.isMaster)}
            city={city}
            zones={cityZones?.zones?.length ? cityZones.zones : (stream.sweepProgress?.zones || [])}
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
        onLoadScope={async (id, scope) => {
          const detail = await scrapedFolders.loadFolderScope(id, scope);
          if (applyLoadedFolderState({ detail, setQuery, setCity, setCountry, resetAllFilters: handleResetFilters, vault, stream, activeSessionIdRef, activeFolderIdRef, setHasExecutedSearch, setActiveTab })) {
            toast.success(`Loaded ${detail.leads.length} leads from "${detail.folder?.title || 'Folder'}"`);
          }
        }} onExportCsv={(id, scope) => scrapedFolders.exportFolderCsv(id, scope)}
        onExportVcf={async (folder) => {
          const detail = await scrapedFolders.loadFolderScope(folder.id, {});
          if (detail?.leads?.length) exportLeadsToVcf(detail.leads, `${folder.query}_${folder.city}_contacts`);
        }}
        onResumeFolder={async (id) => {
          const r = await executeFolderResume({ folderId: id, scrapedFolders, setQuery, setCity, setCountry, resetAllFilters: handleResetFilters, vault, stream, activeSessionIdRef, activeFolderIdRef, setHasExecutedSearch, setActiveTab });
          if (r?.ok) toast.success(`Resuming remaining zones (${r.existingLeadsCount || 0} leads restored, 0 extra credit).`);
        }}
        onDeleteFolder={async (id) => { const r = await scrapedFolders.deleteFolder(id, { activeSessionId: activeSessionIdRef.current, query, city }); if (r?.shouldClearCockpit) { if (stream.scanning) stream.stopSweep?.(); activeSessionIdRef.current = ''; vault.clearVault(); setSelectedVendor(null); } }}
      />

      {selectedVendor && (
        <CockpitDossierDrawer
          vendor={selectedVendor} country={country} query={query} onClose={() => setSelectedVendor(null)}
          onSaveToFolder={() => setIsFoldersModalOpen(true)} enriching={enrichingVendor}
          onDeepEnrich={async (vendor) => {
            if (!vendor?.id || enrichingVendor) return;
            try {
              setEnrichingVendor(true);
              const res = await deepEnrichVendor(vendor.id);
              if (res?.vendor) { vault.ingestLead(res.vendor); setSelectedVendor(res.vendor); toast.success('Deep contact & social hunt finished.'); }
            } catch (err) { toast.error(err?.response?.data?.error || 'Deep enrich failed.'); } finally { setEnrichingVendor(false); }
          }}
        />
      )}

      {missionCompleteRun && (
        <MissionCompleteDrawer isOpen={Boolean(missionCompleteRun)} completionType={missionCompleteRun.completionType} leadsCount={missionCompleteRun.leadsCount} mobilesCount={missionCompleteRun.mobilesCount} whatsappCount={vault.metrics.whatsapps} quotaInfo={missionCompleteRun.quotaInfo} onUpgradePlan={() => { setMissionCompleteRun(null); navigate('/pricing?upgrade=1'); }} onExportCsv={handleExportCsv} onOpenFolder={() => { setMissionCompleteRun(null); setIsFoldersModalOpen(true); }} onClose={() => setMissionCompleteRun(null)} />
      )}
      <ScrapeConfirmModal
        draft={confirmDraft} isMaster={Boolean(edition.isMaster)}
        zonesCount={cityZones?.zones?.length || 0} folders={scrapedFolders.folders}
        onCancel={() => setConfirmDraft(null)}
        onConfirm={(d) => { setConfirmDraft(null); void handleStartSweep(d.subcategories, d.explicitZones, { query: d.query, city: d.city, country: d.country, zoneMode: d.zoneMode, locationMeta: d.locationMeta }); }}
        onResumeExisting={async (fId) => { setConfirmDraft(null); const r = await executeFolderResume({ folderId: fId, scrapedFolders, setQuery, setCity, setCountry, resetAllFilters: handleResetFilters, vault, stream, activeSessionIdRef, activeFolderIdRef, setHasExecutedSearch, setActiveTab }); if (r?.ok) toast.success(`Resuming existing folder (${r.existingLeadsCount || 0} leads restored, 0 extra credit).`); }}
      />
      <MobileBottomNav mode="cockpit" tone="pearl" activeTab={activeTab} leadsCount={vault.metrics.total} zonesCount={cityZones?.zones?.length || 0} onSelectTab={setActiveTab} onOpenZones={() => setMobileZonesOpen(true)} onOpenFolders={() => setIsFoldersModalOpen(true)} onFocusSearch={() => navigate('/')} />
      <AdminSitePopupHost isMaster={Boolean(edition.isMaster)} />
    </div>
  );
}
