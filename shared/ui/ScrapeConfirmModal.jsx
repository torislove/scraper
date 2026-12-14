import React, { useEffect, useMemo } from 'react';
import { Layers3, Play, RotateCcw, ShieldCheck, Sparkles, X } from 'lucide-react';
import { FlagSphere } from './FlagChip';
import LiquidButton from './LiquidButton';

export const PENDING_LAUNCH_KEY = 'lp_pending_launch';

export function takePendingLaunch(searchParams, setSearchParams, fallbackCountry = 'IN') {
  if (!searchParams || searchParams.get('autoStart') !== '1') return null;
  let pending = null;
  try {
    const raw = sessionStorage.getItem(PENDING_LAUNCH_KEY);
    if (raw) pending = JSON.parse(raw);
    sessionStorage.removeItem(PENDING_LAUNCH_KEY);
  } catch (_) {}

  const query = String(pending?.query || searchParams.get('q') || searchParams.get('query') || '').trim();
  const city = String(pending?.city || searchParams.get('city') || '').trim();
  const country = String(pending?.country || searchParams.get('country') || fallbackCountry || 'IN').toUpperCase();
  const zoneMode = pending?.zoneMode || (searchParams.get('zoneMode') === 'smart' ? 'smart' : 'all');

  if (typeof setSearchParams === 'function') {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('autoStart');
      return next;
    }, { replace: true });
  }

  if (!query || !city) return null;
  return {
    query,
    city,
    country,
    zoneMode,
    subcategories: Array.isArray(pending?.subcategories) ? pending.subcategories : undefined,
    explicitZones: Array.isArray(pending?.selectedZones) ? pending.selectedZones : undefined,
    locationMeta: pending?.locationMeta && typeof pending.locationMeta === 'object' ? pending.locationMeta : undefined
  };
}

export function findResumableMatch(folders = [], { query = '', city = '', country = 'IN', isMaster = false } = {}) {
  const qLow = String(query || '').trim().toLowerCase();
  const cLow = String(city || '').trim().toLowerCase();
  const ccUp = String(country || 'IN').trim().toUpperCase();
  if (!qLow || !cLow || !Array.isArray(folders)) return null;
  return folders.find((f) => {
    if (!f || f.userArchived) return false;
    if (Boolean(f.isMaster) !== Boolean(isMaster)) return false;
    if (String(f.country || 'IN').toUpperCase() !== ccUp) return false;
    if (String(f.query || '').trim().toLowerCase() !== qLow) return false;
    if (String(f.city || '').trim().toLowerCase() !== cLow) return false;
    const total = Number(f.totalZones || 0);
    const done = Math.max(Number(f.completedZones || 0), Array.isArray(f.completedZoneIndices) ? f.completedZoneIndices.length : 0);
    const st = String(f.status || '').toLowerCase();
    return f.stopReason !== 'target_reached' && (['stopped', 'error', 'running', 'enriching'].includes(st) || (total > 1 && done < total));
  }) || null;
}

export function ScrapeConfirmModal({
  draft,
  isMaster = false,
  zonesCount = 0,
  folders = [],
  onConfirm,
  onResumeExisting,
  onCancel
}) {
  const resumable = useMemo(
    () => (draft ? findResumableMatch(folders, { ...draft, isMaster }) : null),
    [draft, folders, isMaster]
  );

  useEffect(() => {
    if (!draft) return undefined;
    const onKey = (ev) => { if (ev.key === 'Escape') onCancel?.(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [draft, onCancel]);

  if (!draft) return null;

  const totalZ = Number(draft.explicitZones?.length || zonesCount || 0);
  const doneZ = resumable ? Math.max(Number(resumable.completedZones || 0), Array.isArray(resumable.completedZoneIndices) ? resumable.completedZoneIndices.length : 0) : 0;
  const resTotalZ = resumable ? Math.max(1, Number(resumable.totalZones || totalZ || 1)) : 0;

  return (
    <div
      className="apple-confirm-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="scrape-confirm-title"
      onClick={onCancel}
    >
      <div className="apple-confirm-card" onClick={(e) => e.stopPropagation()}>
        <div className="apple-confirm-head">
          <span className="apple-confirm-badge">
            <Sparkles size={12} />
            {isMaster ? 'Master Territory Launch' : 'Ready to Scrape'}
          </span>
          <button type="button" className="apple-confirm-close" aria-label="Close confirmation" onClick={onCancel}>
            <X size={16} />
          </button>
        </div>

        <h2 id="scrape-confirm-title" className="apple-confirm-title">
          Are you sure you want to scrape?
        </h2>
        <p className="apple-confirm-sub">
          Confirm the category and destination below before starting extraction in your browser worker.
        </p>

        <div className="apple-confirm-summary">
          <div className="apple-confirm-row">
            <span className="apple-confirm-label">Category</span>
            <strong className="apple-confirm-val">{draft.query}</strong>
          </div>
          <div className="apple-confirm-row">
            <span className="apple-confirm-label">Destination</span>
            <strong className="apple-confirm-val apple-confirm-loc">
              <FlagSphere code={draft.country} size={18} />
              <span>{draft.city} ({draft.country})</span>
            </strong>
          </div>
          <div className="apple-confirm-row">
            <span className="apple-confirm-label">Zone Coverage</span>
            <span className="apple-confirm-meta">
              <Layers3 size={13} />
              {draft.zoneMode === 'smart' ? 'Smart High-Yield Zones' : 'All Granular Zones'}
              {totalZ > 0 ? ` · ${totalZ} zones` : ''}
            </span>
          </div>
        </div>

        <div className="apple-confirm-credit-note">
          <ShieldCheck size={14} className="shrink-0 text-emerald-700" />
          <span>Uses <b>1 Scrape Credit</b>. Every zone saves live—pause or resume unfinished zones anytime at <b>0 extra cost</b>.</span>
        </div>

        {resumable && typeof onResumeExisting === 'function' && (
          <div className="apple-confirm-resume-box">
            <div>
              <b>Paused scrape found ({doneZ}/{resTotalZ} zones saved)</b>
              <small>Continue from the remaining zones instead of starting over.</small>
            </div>
            <LiquidButton variant="emerald" size="md" icon={RotateCcw} onClick={() => onResumeExisting(resumable.id)}>
              Resume Existing (0 Credits)
            </LiquidButton>
          </div>
        )}

        <div className="apple-confirm-actions">
          <LiquidButton variant="glass" size="lg" onClick={onCancel} className="apple-confirm-btn">
            Cancel / Edit
          </LiquidButton>
          <LiquidButton variant="primary" size="lg" icon={Play} onClick={() => onConfirm?.(draft)} className="apple-confirm-btn">
            Confirm & Start Scrape
          </LiquidButton>
        </div>
      </div>
    </div>
  );
}

export default ScrapeConfirmModal;
