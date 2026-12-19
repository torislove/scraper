import React, { useMemo, useState, useRef, useCallback, useEffect } from 'react';
import toast from 'react-hot-toast';
import { Clock, Search, X } from 'lucide-react';
import FloatingActionDock from '../cards/FloatingActionDock';
import LeadTableRow from './LeadTableRow';
import LeadMobileCard from './LeadMobileCard';
import TablePagination from './TablePagination';
import { EmptyState } from '@shared/ui/Primitives';
import GlobeBrandLoader from '@shared/ui/GlobeBrandLoader';
import { exportLeadsToVcf } from '../../../utils/whatsappCatalog';
import { getAllDisplayPhones, getDisplayPhone } from '../../../utils/phoneClassify';
import { downloadLeadCsv } from '../../utils/leadSource';
import { safeLeadId } from '../../utils/safeTypes';
import { openPublishContactsModal } from '@shared/ui/PublishContactsModal';
import { getLeadDisplayTaxonomy } from '@shared/data/leadDisplayTaxonomy';

const ROW_HEIGHT = 104;
const OVERSCAN = 6;
const subcatLabelCache = new WeakMap();

function getCachedSubcatLabel(v, query, country) {
  if (!v || typeof v !== 'object') return '';
  const hit = subcatLabelCache.get(v);
  if (hit && hit.q === query && hit.c === country) return hit.label;
  const label = String(getLeadDisplayTaxonomy(v, query, country).subcategory || '').trim();
  subcatLabelCache.set(v, { q: query, c: country, label });
  return label;
}

function formatEta(sec) {
  const total = Math.max(0, Math.round(Number(sec) || 0));
  if (total <= 0) return '';
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${String(s).padStart(2, '0')}s`;
  return `${s}s`;
}

export default function LeadsTableView({
  filters = {},
  updateFilter = () => {},
  filteredVendors = [],
  pageRows = [],
  mapCenter,
  setSelectedVendor,
  currentPage = 1,
  pageSize = 250,
  pageCount = 1,
  setPage,
  setPageSize,
  country = 'IN',
  query = '',
  scanning = false,
  freshLeadIds = null,
  phoneJustFoundIds = null,
  phoneHunting = false,
  onSaveToFolder,
  activeSelection = null,
  onClearFolderSelection,
  onDeepEnrichPage,
  progress = null,
  syncNonce = 0
}) {
  const originLat = Array.isArray(mapCenter) ? mapCenter[0] : mapCenter?.lat || null;
  const originLng = Array.isArray(mapCenter) ? mapCenter[1] : mapCenter?.lng || null;
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [activeSubcat, setActiveSubcat] = useState('');
  const [activeEntityFilter, setActiveEntityFilter] = useState('all');
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(560);
  const scrollWrapRef = useRef(null);
  const scrollRafRef = useRef(0);
  const isLiveHunting = Boolean(scanning || phoneHunting);
  const searchValue = filters?.query || '';
  const etaLabel = useMemo(() => {
    if (!scanning) return '';
    const secs = Number(progress?.cityEtaSec ?? progress?.etaSec ?? 0);
    const text = formatEta(secs);
    return text ? `~${text} left` : 'calculating…';
  }, [scanning, progress]);

  useEffect(() => {
    const el = scrollWrapRef.current;
    if (!el || typeof ResizeObserver !== 'function') return undefined;
    setViewportHeight(el.clientHeight || 560);
    const ro = new ResizeObserver(() => {
      if (el.clientHeight > 0) setViewportHeight(el.clientHeight);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [pageRows.length]);

  useEffect(() => {
    const el = scrollWrapRef.current;
    if (el) el.scrollTop = 0;
    setScrollTop(0);
    setSelectedIds(new Set());
  }, [currentPage, syncNonce, activeSelection?.folderId, activeSelection?.subcategory, activeSelection?.sublocation, activeSelection?.segment]);

  useEffect(() => {
    setActiveSubcat('');
    setActiveEntityFilter('all');
  }, [query, activeSelection?.folderId, syncNonce]);

  const entityCounts = useMemo(() => {
    let doctors = 0;
    let establishments = 0;
    for (const v of filteredVendors) {
      const et = String(v?.entityType || '').toLowerCase();
      if (et === 'doctor' || et === 'individual' || et === 'practitioner' || v?.kind === 'doctor') doctors += 1;
      else establishments += 1;
    }
    return { total: filteredVendors.length, doctors, establishments };
  }, [filteredVendors]);

  const entityScopedVendors = useMemo(() => {
    if (activeEntityFilter === 'all' || entityCounts.doctors === 0) return filteredVendors;
    return filteredVendors.filter((v) => {
      const et = String(v?.entityType || '').toLowerCase();
      const isDoc = et === 'doctor' || et === 'individual' || et === 'practitioner' || v?.kind === 'doctor';
      return activeEntityFilter === 'doctor' ? isDoc : !isDoc;
    });
  }, [activeEntityFilter, entityCounts.doctors, filteredVendors]);

  const subcatBuckets = useMemo(() => {
    const map = new Map();
    for (const v of entityScopedVendors) {
      const sub = getCachedSubcatLabel(v, query, country);
      if (!sub) continue;
      map.set(sub, (map.get(sub) || 0) + 1);
    }
    return Array.from(map.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [entityScopedVendors, query, country]);

  const activeRows = useMemo(() => {
    if (!activeSubcat && activeEntityFilter === 'all') return pageRows;
    const base = activeSubcat
      ? entityScopedVendors.filter((v) => getCachedSubcatLabel(v, query, country) === activeSubcat)
      : entityScopedVendors;
    const start = (Math.max(1, currentPage) - 1) * pageSize;
    return base.slice(start, start + pageSize);
  }, [activeSubcat, activeEntityFilter, pageRows, entityScopedVendors, query, country, currentPage, pageSize]);

  const scopedSubcatTotal = useMemo(() => {
    if (!activeSubcat) return entityScopedVendors.length;
    return subcatBuckets.find((b) => b.name === activeSubcat)?.count || 0;
  }, [activeSubcat, entityScopedVendors.length, subcatBuckets]);

  useEffect(() => {
    const maxTop = Math.max(0, activeRows.length * ROW_HEIGHT - viewportHeight + 48);
    if (scrollTop > maxTop) {
      const clamped = Math.max(0, maxTop);
      if (scrollWrapRef.current) scrollWrapRef.current.scrollTop = clamped;
      setScrollTop(clamped);
    }
  }, [activeRows.length, viewportHeight, scrollTop]);

  const onScroll = useCallback((e) => {
    const top = e.currentTarget.scrollTop;
    if (scrollRafRef.current) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = 0;
      setScrollTop(top);
    });
  }, []);

  const gpuTier = typeof document !== 'undefined' ? (document.documentElement?.getAttribute('data-gpu-tier') || 'mid_integrated') : 'mid_integrated';
  const adaptiveOverscan = gpuTier === 'high_discrete' ? 12 : (gpuTier === 'low_software' ? 4 : OVERSCAN);
  const useVirtual = activeRows.length > 48;
  const { visibleRows, topSpacer, bottomSpacer } = useMemo(() => {
    if (!useVirtual) {
      return { visibleRows: activeRows, topSpacer: 0, bottomSpacer: 0 };
    }
    const maxStart = Math.max(0, activeRows.length - 1);
    const startIdx = Math.min(maxStart, Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - adaptiveOverscan));
    const endIdx = Math.min(activeRows.length, Math.max(startIdx + 1, Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + adaptiveOverscan));
    return {
      visibleRows: activeRows.slice(startIdx, endIdx),
      topSpacer: startIdx * ROW_HEIGHT,
      bottomSpacer: Math.max(0, (activeRows.length - endIdx) * ROW_HEIGHT)
    };
  }, [useVirtual, activeRows, scrollTop, viewportHeight, adaptiveOverscan]);

  const toggleSelectAll = () => {
    if (selectedIds.size === activeRows.length && activeRows.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(activeRows.map((v) => safeLeadId(v))));
    }
  };

  const toggleSelectOne = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleCopyPhone = (phone, e) => {
    e?.stopPropagation();
    if (!phone) return;
    navigator.clipboard?.writeText(phone);
    toast.success(`Copied ${phone}`);
  };

  const handleCopyMobiles = () => {
    const target = pageRows.filter((v) => selectedIds.has(safeLeadId(v)));
    const rawPhones = target.flatMap((l) => {
      const dual = getAllDisplayPhones(l, l.country || country);
      return [dual.mobile?.display, dual.landline?.display, getDisplayPhone(l)].filter(Boolean);
    });
    const unique = [...new Set(rawPhones)];
    if (!unique.length) return toast.error('No phone numbers in selected rows.');
    navigator.clipboard?.writeText(unique.join('\n'));
    toast.success(`Copied ${unique.length} phone numbers.`);
  };

  const handleExportVcf = () => {
    const target = pageRows.filter((v) => selectedIds.has(safeLeadId(v)));
    if (!target.length) return toast.error('Select businesses first.');
    exportLeadsToVcf(target, `business_contacts_${target.length}`);
    toast.success(`Exported ${target.length} vCards.`);
  };

  const handleShareSelected = () => {
    const target = pageRows.filter((v) => selectedIds.has(safeLeadId(v)));
    if (!target.length) return toast.error('Select businesses first.');
    openPublishContactsModal({
      title: activeSelection?.folderTitle || `Shared ${target.length} Leads`,
      country,
      folderId: activeSelection?.folderId || '',
      leadIds: target.map((v) => safeLeadId(v)).filter(Boolean),
      leads: target
    });
  };

  return (
    <div className="cc-leads-inner">
      {/* One live search bar for everything scraped + live scrape ETA */}
      <div className="lp-leads-toolbar" style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0, minWidth: 0 }}>
        <div className="cc-table-search">
          <Search size={14} color="#94a3b8" />
          <input
            id="leads-live-search"
            name="leadsLiveSearch"
            value={searchValue}
            onChange={(event) => updateFilter('query', event.target.value)}
            placeholder="Search anything you scraped — name, phone, email, website, area, category…"
            aria-label="Search scraped leads"
            className="cc-table-search__input"
          />
          {searchValue && (
            <button type="button" onClick={() => updateFilter('query', '')} aria-label="Clear search" className="cc-table-search__clear" style={{ minWidth: 36, minHeight: 36 }}>
              <X size={14} />
            </button>
          )}
        </div>
        {etaLabel && (
          <span title="Estimated time to finish this scrape" className="cc-eta-pill">
            <Clock size={12} /> {etaLabel}
          </span>
        )}
        <span className="cc-table-count lp-tabular">
          {activeRows.length.toLocaleString()} / {scopedSubcatTotal.toLocaleString()}
        </span>
      </div>

      {entityCounts.doctors > 0 && (
        <div className="no-scrollbar cc-subcat-rail" role="tablist" aria-label="Filter by entity type">
          {[
            ['all', `All (${entityCounts.total.toLocaleString()})`],
            ['establishment', `Establishments (${entityCounts.establishments.toLocaleString()})`],
            ['doctor', `Doctors (${entityCounts.doctors.toLocaleString()})`]
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={activeEntityFilter === key}
              onClick={() => { setActiveEntityFilter(key); setActiveSubcat(''); }}
              className={`cc-subcat-pill${activeEntityFilter === key ? (key === 'all' ? ' is-all-active' : ' is-active') : ''}`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {subcatBuckets.length > 1 && (
        <div className="no-scrollbar cc-subcat-rail">
          <button
            type="button"
            onClick={() => setActiveSubcat('')}
            className={`cc-subcat-pill${!activeSubcat ? ' is-all-active' : ''}`}
          >
            All Categories ({entityScopedVendors.length.toLocaleString()})
          </button>
          {subcatBuckets.slice(0, 24).map((b) => {
            const active = activeSubcat === b.name;
            return (
              <button
                key={b.name}
                type="button"
                onClick={() => setActiveSubcat(active ? '' : b.name)}
                className={`cc-subcat-pill${active ? ' is-active' : ''}`}
              >
                {b.name} ({b.count.toLocaleString()})
              </button>
            );
          })}
          {activeSubcat && (
            <button
              type="button"
              onClick={() => {
                const scoped = entityScopedVendors.filter((v) => String(getLeadDisplayTaxonomy(v, query, country).subcategory || '').trim() === activeSubcat);
                downloadLeadCsv(scoped, `Scraper_${activeSubcat.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_leads.csv`, { query: activeSubcat, country });
              }}
              className="cc-subcat-pill is-export"
            >
              Export Sub-category CSV
            </button>
          )}
        </div>
      )}

      {/* Virtualised Scroll Container */}
      <div
        ref={scrollWrapRef}
        onScroll={onScroll}
        className="cc-table-scroll"
        style={{ backgroundColor: '#070c16', WebkitOverflowScrolling: 'touch' }}
      >
        {activeRows.length === 0 ? (
          scanning ? (
            <GlobeBrandLoader
              compact
              message={`Scanning ${query || 'business'} leads…`}
              subMessage="Streaming verified mobiles, WhatsApp, emails & socials zone by zone"
              badge="Live Telemetry Stream"
              showSkeletons
              skeletonCount={5}
            />
          ) : (
            <EmptyState
              icon={Search}
              title="No matching leads in view"
              description="Adjust your filters above or start a new sweep."
            />
          )
        ) : (
          <>
            <table className="data-table cc-data-table hidden lg:table" style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead style={{ position: 'sticky', top: 0, zIndex: 10 }}>
                <tr>
                  <th style={{ width: 46, padding: '10px 10px' }}>
                    <input
                      id="leads-select-all-visible"
                      name="selectAllLeads"
                      aria-label="Select all visible leads"
                      type="checkbox"
                      checked={selectedIds.size > 0 && selectedIds.size === activeRows.length}
                      onChange={toggleSelectAll}
                    />
                  </th>
                  <th style={{ textAlign: 'left', padding: '10px 12px', fontSize: 10.5, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.07em' }}>
                    Business &amp; Locality
                  </th>
                  <th style={{ textAlign: 'left', padding: '10px 12px', fontSize: 10.5, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.07em' }}>
                    Contacts &amp; Socials
                  </th>
                  <th style={{ width: 148, minWidth: 140, textAlign: 'right', padding: '10px 14px', fontSize: 10.5, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.07em', whiteSpace: 'nowrap' }}>
                    Rating &amp; Dossier
                  </th>
                </tr>
              </thead>
              <tbody>
                {topSpacer > 0 && (
                  <tr aria-hidden="true">
                    <td colSpan={4} style={{ height: topSpacer, padding: 0, border: 'none' }} />
                  </tr>
                )}
                {visibleRows.map((v, idx) => {
                  const id = safeLeadId(v);
                  return (
                    <LeadTableRow
                      key={id}
                      vendor={v}
                      index={idx}
                      selected={selectedIds.has(id)}
                      selectedIds={selectedIds}
                      onToggleSelect={() => toggleSelectOne(id)}
                      onClick={() => setSelectedVendor?.(v)}
                      onCopyPhone={handleCopyPhone}
                      originLat={originLat}
                      originLng={originLng}
                      country={country}
                      query={query}
                      isFresh={Boolean(freshLeadIds?.has(id))}
                      isPhonePop={Boolean(phoneJustFoundIds?.has(id))}
                      isLiveHunting={isLiveHunting}
                    />
                  );
                })}
                {bottomSpacer > 0 && (
                  <tr aria-hidden="true">
                    <td colSpan={4} style={{ height: bottomSpacer, padding: 0, border: 'none' }} />
                  </tr>
                )}
              </tbody>
            </table>

            {/* Mobile & Tablet Touch Card Feed (< 1024px) */}
            <div className="lp-lead-feed cc-mobile-feed flex flex-col gap-3 p-2.5 lg:hidden">
              {activeRows.map((v) => {
                const id = safeLeadId(v);
                return (
                  <LeadMobileCard
                    key={id}
                    vendor={v}
                    selected={selectedIds.has(id)}
                    onToggleSelect={() => toggleSelectOne(id)}
                    onClick={() => setSelectedVendor?.(v)}
                    onCopyPhone={handleCopyPhone}
                    originLat={originLat}
                    originLng={originLng}
                    country={country}
                    query={query}
                    isFresh={Boolean(freshLeadIds?.has(id))}
                    isPhonePop={Boolean(phoneJustFoundIds?.has(id))}
                  />
                );
              })}
            </div>
          </>
        )}
      </div>

      <TablePagination
        currentPage={currentPage}
        pageCount={pageCount}
        pageSize={pageSize}
        totalItems={filteredVendors.length}
        setPage={setPage}
        setPageSize={setPageSize}
      />

      {selectedIds.size > 0 && (
        <FloatingActionDock
          selectedCount={selectedIds.size}
          onClear={() => setSelectedIds(new Set())}
          onCopyMobiles={handleCopyMobiles}
          onExportVcf={handleExportVcf}
          onExportCsv={() => {
            const target = pageRows.filter((v) => selectedIds.has(safeLeadId(v)));
            if (!target.length) return;
            downloadLeadCsv(target, `selected_${target.length}_leads.csv`, { query, country });
          }}
          onShareSelected={handleShareSelected}
          onDeepEnrichSelected={typeof onDeepEnrichPage === 'function' ? () => {
            const target = pageRows.filter((v) => selectedIds.has(safeLeadId(v)));
            if (target.length) onDeepEnrichPage(target);
          } : undefined}
          onSaveToFolder={() => onSaveToFolder?.(Array.from(selectedIds))}
        />
      )}
    </div>
  );
}
