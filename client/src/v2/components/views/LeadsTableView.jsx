import React, { useMemo, useState, useRef, useCallback, useEffect } from 'react';
import toast from 'react-hot-toast';
import { Clock, Search, X } from 'lucide-react';
import FloatingActionDock from '../cards/FloatingActionDock';
import LeadTableRow from './LeadTableRow';
import LeadMobileCard from './LeadMobileCard';
import TablePagination from './TablePagination';
import { EmptyState } from '@shared/ui/Primitives';
import { exportLeadsToVcf } from '../../../utils/whatsappCatalog';
import { getAllDisplayPhones, getDisplayPhone } from '../../../utils/phoneClassify';
import { downloadLeadCsv } from '../../utils/leadSource';
import { safeLeadId } from '../../utils/safeTypes';
import { openPublishContactsModal } from '@shared/ui/PublishContactsModal';
import { getLeadDisplayTaxonomy } from '@shared/data/leadDisplayTaxonomy';

const ROW_HEIGHT = 104;
const OVERSCAN = 8;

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
  }, [query, activeSelection?.folderId, syncNonce]);

  const subcatBuckets = useMemo(() => {
    const map = new Map();
    for (const v of filteredVendors) {
      const sub = String(getLeadDisplayTaxonomy(v, query, country).subcategory || '').trim();
      if (!sub) continue;
      map.set(sub, (map.get(sub) || 0) + 1);
    }
    return Array.from(map.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [filteredVendors, query, country]);

  const activeRows = useMemo(() => {
    if (!activeSubcat) return pageRows;
    return filteredVendors
      .filter((v) => String(getLeadDisplayTaxonomy(v, query, country).subcategory || '').trim() === activeSubcat)
      .slice(0, pageSize);
  }, [activeSubcat, pageRows, filteredVendors, query, country, pageSize]);

  const scopedSubcatTotal = useMemo(() => {
    if (!activeSubcat) return filteredVendors.length;
    return subcatBuckets.find((b) => b.name === activeSubcat)?.count || 0;
  }, [activeSubcat, filteredVendors.length, subcatBuckets]);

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
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, gap: 8 }}>
      {/* One live search bar for everything scraped + live scrape ETA */}
      <div className="lp-leads-toolbar" style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0, minWidth: 0 }}>
        <div style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 8, height: 36, padding: '0 12px', borderRadius: 12, background: '#ffffff', border: '1px solid #e6eaf0' }}>
          <Search size={14} color="#64748b" />
          <input
            id="leads-live-search"
            name="leadsLiveSearch"
            value={searchValue}
            onChange={(event) => updateFilter('query', event.target.value)}
            placeholder="Search anything you scraped — name, phone, email, website, area, category…"
            aria-label="Search scraped leads"
            style={{ flex: 1, minWidth: 0, height: '100%', border: 'none', outline: 'none', background: 'transparent', fontSize: 12.5, fontWeight: 600, color: '#0b1220' }}
          />
          {searchValue && (
            <button type="button" onClick={() => updateFilter('query', '')} aria-label="Clear search" style={{ border: 'none', background: 'transparent', color: '#64748b', cursor: 'pointer', display: 'inline-flex', padding: 0 }}>
              <X size={13} />
            </button>
          )}
        </div>
        {etaLabel && (
          <span
            title="Estimated time to finish this scrape"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '4px 10px', borderRadius: 10, fontSize: 11, fontWeight: 700, background: '#fffbeb', color: '#92400e', border: '1px solid rgba(217, 119, 6, 0.3)', flexShrink: 0, whiteSpace: 'nowrap' }}
          >
            <Clock size={12} /> {etaLabel}
          </span>
        )}
        <span style={{ fontSize: 11, fontWeight: 700, color: '#64748b', flexShrink: 0 }}>
          {activeRows.length.toLocaleString()} / {scopedSubcatTotal.toLocaleString()}
        </span>
      </div>

      {subcatBuckets.length > 1 && (
        <div className="no-scrollbar" style={{ display: 'flex', alignItems: 'center', gap: 6, overflowX: 'auto', flexShrink: 0, paddingBottom: 2 }}>
          <button
            type="button"
            onClick={() => setActiveSubcat('')}
            style={{
              padding: '4px 10px', borderRadius: 999, fontSize: 11, fontWeight: 750, whiteSpace: 'nowrap', cursor: 'pointer',
              border: `1px solid ${!activeSubcat ? '#0f172a' : 'rgba(15,23,42,0.12)'}`,
              background: !activeSubcat ? '#0f172a' : '#ffffff',
              color: !activeSubcat ? '#ffffff' : '#334155'
            }}
          >
            All Categories ({filteredVendors.length.toLocaleString()})
          </button>
          {subcatBuckets.slice(0, 24).map((b) => {
            const active = activeSubcat === b.name;
            return (
              <button
                key={b.name}
                type="button"
                onClick={() => setActiveSubcat(active ? '' : b.name)}
                style={{
                  padding: '4px 10px', borderRadius: 999, fontSize: 11, fontWeight: 700, whiteSpace: 'nowrap', cursor: 'pointer',
                  border: `1px solid ${active ? '#d97706' : 'rgba(15,23,42,0.12)'}`,
                  background: active ? '#fffbeb' : '#ffffff',
                  color: active ? '#92400e' : '#475569'
                }}
              >
                {b.name} ({b.count.toLocaleString()})
              </button>
            );
          })}
          {activeSubcat && (
            <button
              type="button"
              onClick={() => {
                const scoped = filteredVendors.filter((v) => String(getLeadDisplayTaxonomy(v, query, country).subcategory || '').trim() === activeSubcat);
                downloadLeadCsv(scoped, `${activeSubcat.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_leads.csv`, { query: activeSubcat, country });
              }}
              style={{ padding: '4px 10px', borderRadius: 999, fontSize: 11, fontWeight: 750, whiteSpace: 'nowrap', cursor: 'pointer', border: '1px solid rgba(5,150,105,0.3)', background: '#ecfdf5', color: '#047857' }}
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
        style={{ flex: 1, minHeight: 0, overflowY: 'auto', borderRadius: 12, border: '1px solid rgba(15, 23, 42, 0.08)', background: 'var(--cockpit-sheet, #ffffff)', contain: 'layout style paint', willChange: gpuTier === 'low_software' ? 'auto' : 'scroll-position', WebkitOverflowScrolling: 'touch' }}
      >
        {activeRows.length === 0 ? (
          <EmptyState
            icon={Search}
            title={scanning ? 'Searching your market…' : 'No matching leads in view'}
            description={scanning ? 'Verified leads stream in as each area completes.' : 'Adjust your filters above or start a new sweep.'}
          />
        ) : (
          <>
            <table className="data-table hidden lg:table" style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead style={{ position: 'sticky', top: 0, zIndex: 10 }}>
                <tr>
                  <th style={{ width: 42, padding: '8px 10px' }}>
                    <input
                      id="leads-select-all-visible"
                      id="selectAllLeadsCheckbox"
                      name="selectAllLeads"
                      aria-label="Select all visible leads"
                      type="checkbox"
                      checked={selectedIds.size > 0 && selectedIds.size === activeRows.length}
                      onChange={toggleSelectAll}
                    />
                  </th>
                  <th style={{ textAlign: 'left', padding: '8px 12px', fontSize: 11, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    Business & Locality
                  </th>
                  <th style={{ textAlign: 'left', padding: '8px 12px', fontSize: 11, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    Contacts & Socials
                  </th>
                  <th style={{ width: 112, textAlign: 'right', padding: '8px 12px', fontSize: 11, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    Reviews &amp; Dossier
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
            <div className="lp-lead-feed flex flex-col gap-2.5 p-2.5 lg:hidden bg-slate-50/70">
              {activeRows.slice(0, 120).map((v) => {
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
