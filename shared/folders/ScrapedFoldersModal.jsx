/**
 * shared/folders/ScrapedFoldersModal.jsx
 * Automatic Hierarchical Scraped Folders Explorer (Zero Manual Folder Creation):
 *  - Every scrape is auto-saved as a Root Folder (query · city · country)
 *  - Inside every Root Folder: segments and run history only (no taxonomy/zone labels)
 *  - Supports 1-click Cockpit filter, scoped CSV/vCard export, and resume
 */

import React, { useState, useMemo, useEffect } from 'react';
import {
  Folder, FolderOpen, Download, Play, Trash2, Search, X, Layers,
  RefreshCw, Users, Smartphone, MessageCircle, ChevronRight, Contact, Target, History, Share2
} from 'lucide-react';
import { FlagSphere } from '../ui/FlagChip';
import LiquidButton from '../ui/LiquidButton';
import { openPublishContactsModal } from '../ui/PublishContactsModal';

function StatusBadge({ folder }) {
  if (folder.status === 'running') {
    return (
      <span style={{ fontSize: 10.5, fontWeight: 800, padding: '2px 7px', borderRadius: 6, background: 'rgba(245,158,11,0.16)', color: '#fde68a', border: '1px solid rgba(251,191,36,0.34)' }}>
        LIVE · {folder.completedZones}/{folder.totalZones}
      </span>
    );
  }
  if (folder.status === 'stopped' && (folder.completedZones || 0) < (folder.totalZones || 1)) {
    return (
      <span style={{ fontSize: 10.5, fontWeight: 800, padding: '2px 7px', borderRadius: 6, background: 'rgba(244,63,94,0.16)', color: '#fda4af', border: '1px solid rgba(251,113,133,0.34)' }}>
        PAUSED · {folder.completedZones}/{folder.totalZones}
      </span>
    );
  }
  return (
    <span style={{ fontSize: 10.5, fontWeight: 800, padding: '2px 7px', borderRadius: 6, background: 'rgba(16,185,129,0.16)', color: '#6ee7b7', border: '1px solid rgba(52,211,153,0.34)' }}>
      SAVED · {folder.totalZones} {folder.totalZones === 1 ? 'zone' : 'zones'}
    </span>
  );
}

export default function ScrapedFoldersModal({
  isOpen,
  onClose,
  folders = [],
  loading = false,
  onRefresh,
  onLoadScope,
  onExportCsv,
  onExportVcf,
  onResumeFolder,
  onDeleteFolder
}) {
  const [selectedId, setSelectedId] = useState(null);
  const [subTab, setSubTab] = useState('subcategories'); // subcategories | segments | runs
  const [folderQuery, setFolderQuery] = useState('');
  const [subQuery, setSubQuery] = useState('');
  const [pickedSegment, setPickedSegment] = useState('');
  const [pickedSubcat, setPickedSubcat] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);

  useEffect(() => {
    if (isOpen) onRefresh?.();
  }, [isOpen, onRefresh]);

  useEffect(() => {
    if (!selectedId && folders.length > 0) setSelectedId(folders[0].id);
    else if (selectedId && !folders.some((f) => f.id === selectedId)) setSelectedId(folders[0]?.id || null);
  }, [folders, selectedId]);

  const filteredFolders = useMemo(() => {
    const q = folderQuery.trim().toLowerCase();
    if (!q) return folders;
    return folders.filter(
      (f) =>
        (f.title || '').toLowerCase().includes(q) ||
        (f.query || '').toLowerCase().includes(q) ||
        (f.city || '').toLowerCase().includes(q) ||
        (f.country || '').toLowerCase().includes(q)
    );
  }, [folders, folderQuery]);

  const activeFolder = useMemo(() => folders.find((f) => f.id === selectedId) || null, [folders, selectedId]);

  const activeSubList = useMemo(() => {
    if (!activeFolder) return [];
    const list = subTab === 'subcategories'
      ? activeFolder.subcategories || []
      : (subTab === 'segments' ? activeFolder.segments || [] : activeFolder.runs || []);
    const q = subQuery.trim().toLowerCase();
    return q ? list.filter((x) => x.name.toLowerCase().includes(q)) : list;
  }, [activeFolder, subTab, subQuery]);

  if (!isOpen) return null;

  const triggerLoad = async (seg = pickedSegment, runSid = '', subcat = pickedSubcat) => {
    if (!activeFolder) return;
    await onLoadScope?.(activeFolder.id, { subcategory: subcat, segment: seg, runSessionId: runSid });
    onClose?.();
  };

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 75,
        background: 'rgba(15, 23, 42, 0.38)',
        backdropFilter: 'blur(6px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16
      }}
    >
      <div
        className="lp-glass"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: 1020,
          height: '86vh',
          padding: 20,
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
          boxShadow: 'var(--lp-shadow-3)'
        }}
      >
        {/* Top Bar */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingBottom: 10, borderBottom: '1px solid rgba(15, 23, 42, 0.08)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ width: 38, height: 38, borderRadius: 12, background: 'rgba(245, 158, 11, 0.16)', border: '1px solid rgba(251, 191, 36, 0.36)', color: '#fbbf24', display: 'grid', placeItems: 'center' }}>
              <FolderOpen size={19} />
            </span>
            <div>
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: 'var(--lp-ink)' }}>
                Scraped Lead Folders ({folders.length})
              </h2>
              <p style={{ margin: 0, fontSize: 12, color: 'var(--lp-ink-3)' }}>
                Every sweep is auto-saved. Open a folder to filter by segment or run.
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              title="Refresh folders"
              style={{ width: 32, height: 32, borderRadius: 999, border: '1px solid rgba(15,23,42,0.1)', background: 'var(--sc-surface)', color: 'var(--sc-ink-2)', display: 'grid', placeItems: 'center', cursor: 'pointer' }}
            >
              <RefreshCw size={14} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Scraped Folders"
              style={{ width: 32, height: 32, borderRadius: 999, border: 'none', background: 'var(--sc-surface-2)', color: 'var(--sc-ink-muted)', display: 'grid', placeItems: 'center', cursor: 'pointer' }}
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* 2-Pane Folder Explorer */}
        <div style={{ flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: 'minmax(250px, 320px) minmax(0, 1fr)', gap: 14 }}>
          {/* Left Pane: Root Scrape Folders */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minHeight: 0, borderRight: '1px solid rgba(15, 23, 42, 0.08)', paddingRight: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '7px 10px', borderRadius: 10, background: 'var(--sc-surface)', border: '1px solid rgba(15, 23, 42, 0.1)' }}>
              <Search size={13} color="#64748b" />
              <input
                type="text"
                value={folderQuery}
                onChange={(e) => setFolderQuery(e.target.value)}
                placeholder="Search scraped folders…"
                style={{ flex: 1, border: 'none', outline: 'none', fontSize: 12, background: 'transparent' }}
              />
            </div>

            <div className="no-scrollbar" style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
              {filteredFolders.length === 0 ? (
                <div style={{ padding: '28px 12px', textAlign: 'center', fontSize: 12.5, color: 'var(--lp-ink-4)' }}>
                  No saved sweeps yet. Run any search and it saves here automatically.
                </div>
              ) : (
                filteredFolders.map((f) => {
                  const selected = f.id === activeFolder?.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => {
                        setSelectedId(f.id);
                        setPickedSubcat('');
                        setPickedSubloc('');
                        setPickedSegment('');
                        setSubQuery('');
                      }}
                      style={{
                        textAlign: 'left',
                        padding: 12,
                        borderRadius: 12,
                        background: selected ? 'rgba(245, 158, 11, 0.16)' : '#0b1220',
                        border: `1.5px solid ${selected ? '#fbbf24' : 'rgba(255, 255, 255, 0.1)'}`,
                        cursor: 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                          <FlagSphere code={f.country} size={15} />
                          <span style={{ fontSize: 12.5, fontWeight: 800, color: 'var(--lp-ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {f.title}
                          </span>
                        </span>
                        <ChevronRight size={14} color={selected ? '#d97706' : '#94a3b8'} />
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                        <StatusBadge folder={f} />
                        <span className="lp-tabular" style={{ fontSize: 11, fontWeight: 700, color: 'var(--lp-ink-3)' }}>
                          {(f.leadCount || f.totalLeads || 0).toLocaleString()} leads
                        </span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Right Pane: Segments and run history only */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minHeight: 0 }}>
            {!activeFolder ? (
              <div style={{ flex: 1, display: 'grid', placeItems: 'center', color: 'var(--lp-ink-4)', fontSize: 13 }}>
                Select a scraped folder on the left to view its segments and run history.
              </div>
            ) : (
              <>
                {/* Root Folder Summary Card */}
                <div style={{ padding: 14, borderRadius: 14, background: 'var(--sc-surface)', border: '1px solid rgba(15, 23, 42, 0.09)', display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <Folder size={20} color="#d97706" fill="#fef3c7" />
                      <div>
                        <div style={{ fontSize: 15, fontWeight: 800, color: 'var(--lp-ink)' }}>{activeFolder.title}</div>
                        <div className="lp-tabular" style={{ fontSize: 11.5, color: 'var(--lp-ink-3)', display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 2 }}>
                          <span><Users size={11} style={{ verticalAlign: 'middle' }} /> <b>{(activeFolder.totalLeads || 0).toLocaleString()}</b> leads</span>
                          <span><Smartphone size={11} style={{ verticalAlign: 'middle', color: '#059669' }} /> <b>{(activeFolder.mobileCount || 0).toLocaleString()}</b> mobiles</span>
                          <span><MessageCircle size={11} style={{ verticalAlign: 'middle', color: '#0284c7' }} /> <b>{(activeFolder.whatsappCount || 0).toLocaleString()}</b> WhatsApp</span>

                        </div>
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <LiquidButton variant="gold" size="sm" onClick={() => triggerLoad('', '')}>
                        View All Leads
                      </LiquidButton>
                      <LiquidButton variant="glass-gold" size="sm" icon={Download} onClick={() => onExportCsv?.(activeFolder.id, {})}>
                        CSV
                      </LiquidButton>
                      <button
                        type="button"
                        onClick={() => openPublishContactsModal({ title: activeFolder.title, query: activeFolder.query, city: activeFolder.city, country: activeFolder.country || 'IN', folderId: activeFolder.id })}
                        title="Publish as webpage on contacts.scraper.co.in"
                        style={{ padding: '6px 10px', borderRadius: 10, background: 'rgba(245,158,11,0.16)', color: '#fde68a', border: '1px solid rgba(251,191,36,0.38)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5, fontWeight: 750 }}
                      >
                        <Share2 size={13} /> Webpage
                      </button>
                      {onExportVcf && (
                        <LiquidButton variant="glass-gold" size="sm" icon={Contact} onClick={() => onExportVcf(activeFolder)}>
                          vCard
                        </LiquidButton>
                      )}
                      {activeFolder.stopReason !== 'target_reached' && (['stopped', 'error', 'running', 'enriching'].includes(activeFolder.status) || activeFolder.interrupted || Number(activeFolder.completedZones || 0) < Number(activeFolder.totalZones || 1)) && (
                        <LiquidButton
                          variant="emerald"
                          size="sm"
                          icon={Play}
                          onClick={async () => { await onResumeFolder?.(activeFolder.id); onClose?.(); }}
                        >
                          Resume Sweep
                        </LiquidButton>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          if (confirmDeleteId !== activeFolder.id) {
                            setConfirmDeleteId(activeFolder.id);
                            setTimeout(() => setConfirmDeleteId((prev) => (prev === activeFolder.id ? null : prev)), 4000);
                            return;
                          }
                          setConfirmDeleteId(null);
                          try { await onDeleteFolder?.(activeFolder.id); } catch (_) {}
                        }}
                        title={confirmDeleteId === activeFolder.id ? 'Click again to permanently delete folder' : 'Delete Folder'}
                        style={{
                          padding: confirmDeleteId === activeFolder.id ? '6px 10px' : '6px 9px',
                          borderRadius: 10,
                          background: confirmDeleteId === activeFolder.id ? '#dc2626' : 'rgba(244,63,94,0.16)',
                          color: confirmDeleteId === activeFolder.id ? '#ffffff' : '#fda4af',
                          border: confirmDeleteId === activeFolder.id ? '1px solid #b91c1c' : '1px solid rgba(225,29,72,0.2)',
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                          fontSize: 11.5,
                          fontWeight: 700
                        }}
                      >
                        <Trash2 size={13} />
                        {confirmDeleteId === activeFolder.id ? 'Confirm?' : null}
                      </button>
                    </div>
                  </div>

                </div>

                {/* Sub-Folder Tabs + Search */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <div style={{ display: 'inline-flex', padding: 3, borderRadius: 10, background: 'var(--sc-surface)', border: '1px solid rgba(15, 23, 42, 0.1)', flexWrap: 'wrap', gap: 2 }}>
                    {[
                      { id: 'subcategories', label: `Sub-categories (${(activeFolder.subcategories || []).length})`, icon: Layers, bg: 'rgba(245,158,11,0.18)', fg: '#fde68a' },
                      { id: 'segments', label: `Segments (${(activeFolder.segments || []).length})`, icon: Target, bg: 'rgba(16,185,129,0.18)', fg: '#6ee7b7' },
                      { id: 'runs', label: `Runs (${activeFolder.runsCount || 1})`, icon: History, bg: 'rgba(15,23,42,0.85)', fg: '#e2e8f0' }
                    ].map((t) => {
                      const TabIcon = t.icon;
                      const active = subTab === t.id;
                      return (
                        <button
                          key={t.id} type="button" onClick={() => { setSubTab(t.id); setSubQuery(''); }}
                          style={{ padding: '5px 10px', borderRadius: 8, border: 'none', fontSize: 11.5, fontWeight: 800, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5, background: active ? t.bg : 'transparent', color: active ? t.fg : '#64748b' }}
                        >
                          <TabIcon size={12.5} /> {t.label}
                        </button>
                      );
                    })}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 10px', borderRadius: 10, background: 'var(--sc-surface)', border: '1px solid rgba(15, 23, 42, 0.1)', minWidth: 180 }}>
                    <Search size={13} color="#64748b" />
                    <input type="text" value={subQuery} onChange={(e) => setSubQuery(e.target.value)} placeholder="Filter scopes…" style={{ flex: 1, border: 'none', outline: 'none', fontSize: 12, background: 'transparent' }} />
                  </div>
                </div>

                {/* Sub-Folders Grid */}
                <div className="no-scrollbar" style={{ flex: 1, overflowY: 'auto', display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(225px, 1fr))', gap: 10 }}>
                  {activeSubList.length === 0 ? (
                    <div style={{ gridColumn: '1 / -1', padding: 28, textAlign: 'center', fontSize: 12.5, color: 'var(--lp-ink-4)' }}>
                      No matching scopes.
                    </div>
                  ) : (
                    activeSubList.map((sub) => {
                      const isSubcat = subTab === 'subcategories';
                      const isSeg = subTab === 'segments';
                      const isRun = subTab === 'runs';
                      const isPicked = (isSeg && pickedSegment === sub.key) || (isSubcat && pickedSubcat === sub.name);
                      const scopePayload = {
                        subcategory: isSubcat ? sub.name : pickedSubcat,
                        segment: isSeg ? sub.key : pickedSegment,
                        runSessionId: isRun ? sub.sessionId : ''
                      };
                      return (
                        <div key={sub.key || sub.name} style={{ padding: 12, borderRadius: 12, background: isPicked ? 'rgba(245,158,11,0.14)' : '#0b1220', border: `1.5px solid ${isPicked ? '#fbbf24' : 'rgba(255, 255, 255, 0.09)'}`, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 8 }}>
                          <div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 4 }}>
                              {isSubcat ? <Layers size={14} color="#b45309" /> : (isSeg ? <Target size={14} color="#059669" /> : <History size={14} color="#475569" />)}
                              <span style={{ fontSize: 12.5, fontWeight: 800, color: 'var(--lp-ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={sub.name}>{sub.name}</span>
                            </div>
                            <div className="lp-tabular" style={{ fontSize: 11, color: 'var(--lp-ink-3)' }}>
                              <b>{sub.leadCount}</b> leads{sub.mobileCount != null ? <> · <b>{sub.mobileCount}</b> mobiles · <b>{sub.whatsappCount || 0}</b> WA</> : null}
                            </div>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <button type="button" onClick={() => triggerLoad(scopePayload.segment, scopePayload.runSessionId, scopePayload.subcategory)} style={{ flex: 1, padding: '5px 8px', borderRadius: 8, border: 'none', background: 'var(--sc-surface-2)', color: 'var(--sc-ink-2)', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>
                              View Leads
                            </button>
                            {!isRun && (
                              <button
                                type="button"
                                onClick={() => isSubcat ? setPickedSubcat(isPicked ? '' : sub.name) : setPickedSegment(isPicked ? '' : sub.key)}
                                style={{ padding: '5px 8px', borderRadius: 8, border: '1px solid rgba(56,189,248,0.34)', background: isPicked ? '#0891b2' : 'rgba(6,182,212,0.14)', color: isPicked ? '#ffffff' : '#67e8f9', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
                              >
                                {isPicked ? 'Picked' : '+Combine'}
                              </button>
                            )}
                            <button type="button" onClick={() => onExportCsv?.(activeFolder.id, scopePayload)} title="Export sub-folder CSV" style={{ padding: '5px 8px', borderRadius: 8, border: '1px solid rgba(15,23,42,0.1)', background: 'var(--sc-surface-2)', color: 'var(--sc-ink-2)', fontSize: 11, fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center' }}>
                              <Download size={11} />
                            </button>
                            <button
                              type="button"
                              onClick={() => openPublishContactsModal({ title: `${activeFolder.title} — ${sub.label || sub.key}`, query: activeFolder.query, city: activeFolder.city, country: activeFolder.country || 'IN', folderId: activeFolder.id })}
                              title="Publish webpage link"
                              style={{ padding: '5px 8px', borderRadius: 8, border: '1px solid rgba(251,191,36,0.36)', background: 'rgba(245,158,11,0.14)', color: '#fde68a', fontSize: 11, fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center' }}
                            >
                              <Share2 size={11} />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
