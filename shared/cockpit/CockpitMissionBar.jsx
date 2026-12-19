import React, { useState } from 'react';
import { ArrowLeft, Play, Square, Download, ShieldCheck, FileSpreadsheet, Globe } from 'lucide-react';
import LiquidButton from '../ui/LiquidButton';
import { getAutoOpenGoogleSheets, setAutoOpenGoogleSheets } from '../utils/googleSheetsLauncher';

const TARGET_PRESETS = [
  { value: 0, label: 'Auto-stop: Complete' },
  { value: 50, label: 'Auto-stop: 50 leads' },
  { value: 100, label: 'Auto-stop: 100 leads' },
  { value: 250, label: 'Auto-stop: 250 leads' },
  { value: 500, label: 'Auto-stop: 500 leads' }
];

export default function CockpitMissionBar({
  query = '',
  city = '',
  country = 'IN',
  scanning = false,
  stopping = false,
  canResume = false,
  targetLeads = 0,
  onChangeTargetLeads,
  onNewSearch,
  onStopSweep,
  onResumeSweep,
  onExportCsv,
  onPublishPage,
  isMaster = false
}) {
  const [autoSheets, setAutoSheets] = useState(() => getAutoOpenGoogleSheets());
  const toggleSheets = () => {
    const next = !autoSheets;
    setAutoOpenGoogleSheets(next);
    setAutoSheets(next);
  };
  return (
    <div className={`lp-mission-classic cc-mission-bar${scanning ? ' is-scanning' : ''}`}>
      <div className="lp-mission-row">
        <div className="lp-mission-left">
          <LiquidButton
            variant="primary"
            size="sm"
            icon={ArrowLeft}
            onClick={onNewSearch}
            guideTarget="new-search"
            title="Return to Search page"
            style={{ height: 34, padding: '0 12px', fontSize: 11.5, borderRadius: 9 }}
          >
            New Search
          </LiquidButton>
          <div className="lp-mission-pill cc-mission-pill">
            <span className="lp-mission-pill__q cc-mission-pill__q">{query || (isMaster ? 'Territory Fleet Ready' : 'Cockpit Ready')}</span>
            <span style={{ color: '#94a3b8', fontSize: 12 }}>·</span>
            <span className="lp-mission-pill__c cc-mission-pill__c">{city ? `${city}, ${country}` : country}</span>
          </div>
        </div>

        <div className="lp-mission-actions" data-guide-target="run-actions">
          {typeof onChangeTargetLeads === 'function' && (
            <div
              title="Auto-stop automatically finishes the sweep at your target contact count, or once all zones complete."
              data-guide-target="target-limit"
              className="cc-autostop-wrap"
            >
              <ShieldCheck size={13} color="#10b981" />
              <select
                id="mission-autostop-limit"
                name="targetLeads"
                aria-label="Automatic stop lead limit"
                value={Number(targetLeads) || 0}
                disabled={scanning}
                onChange={(e) => onChangeTargetLeads(Number(e.target.value) || 0)}
                className="cc-autostop-select"
                style={{ cursor: scanning ? 'not-allowed' : 'pointer' }}
              >
                {TARGET_PRESETS.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </div>
          )}

          {scanning ? (
            <LiquidButton
              key="mission-stop-btn"
              variant="danger"
              size="sm"
              icon={Square}
              onClick={onStopSweep}
              disabled={stopping}
              ariaLabel={stopping ? 'Stopping sweep' : 'Stop sweep'}
              style={{ height: 32, padding: '0 12px', fontSize: 11.5, borderRadius: 9, opacity: stopping ? 0.72 : 1 }}
            >
              {stopping ? 'Stopping…' : 'Stop Sweep'}
            </LiquidButton>
          ) : (canResume && !stopping && typeof onResumeSweep === 'function') ? (
            <LiquidButton
              key="mission-resume-btn"
              variant="emerald"
              size="sm"
              icon={Play}
              onClick={onResumeSweep}
              ariaLabel="Resume sweep"
              style={{ height: 32, padding: '0 12px', fontSize: 11.5, borderRadius: 9 }}
            >
              Resume Sweep
            </LiquidButton>
          ) : null}
          <button
            type="button"
            onClick={toggleSheets}
            data-guide-target="sheets"
            title="Automatically open exported CSVs inside Google Sheets on Mobile & Desktop"
            className={`cc-mission-chip${autoSheets ? ' is-emerald' : ''}`}
          >
            <FileSpreadsheet size={12} />
            <span>Sheets: {autoSheets ? 'Auto' : 'Off'}</span>
          </button>
          {typeof onPublishPage === 'function' && (
            <button
              type="button"
              onClick={onPublishPage}
              data-guide-target="publish"
              title="Publish these contacts as a shareable webpage on contacts.scraper.co.in (and local dev)"
              className="cc-mission-chip is-amber"
            >
              <Globe size={12} />
              <span>Publish Page</span>
            </button>
          )}
          <LiquidButton
            variant="outline"
            size="sm"
            icon={Download}
            onClick={onExportCsv}
            guideTarget="export"
            style={{ height: 32, padding: '0 11px', fontSize: 11.5, borderRadius: 9 }}
          >
            Export CSV
          </LiquidButton>
        </div>
      </div>

    </div>
  );
}
