import React, { useState } from 'react';
import { Search, FolderArchive, Wifi, WifiOff, Menu, X, Share2 } from 'lucide-react';
import { StatusPill } from '../ui';
import HeroBrandLockup from '@shared/ui/HeroBrandLockup';
import DesktopTurboPill from '@shared/cockpit/DesktopTurboPill';
import { formatNumber } from '../uiFormatters';
import AccountMenu from './AccountMenu';
import LiquidButton from '@shared/ui/LiquidButton';
import EditionSwitchPill from '@shared/ui/EditionSwitchPill';
import EditionCompareModal from '@shared/ui/EditionCompareModal';
import { shouldSkipEditionModal, buildEditionSwitchUrl } from '@shared/utils/editionCompareHelpers';
import useIsMobileViewport from '@shared/hooks/useIsMobileViewport';
import { useEngineReadiness } from '@shared/hooks/useEngineReadiness';
import { navigateUnifiedUrl } from '../utils/editionSwitch';

export default function CommandCenterHeader({
  navigate,
  activeTab,
  setActiveTab,
  effectiveRuns = [],
  isEngineReady = false,
  sseStatus = 'connecting',
  isMaster = false,
  searchCountry = 'IN',
  searchBarSlot = null,
  onOpenFolders,
  foldersCount = 0,
  activeSessionId = ''
}) {
  const isMobile = useIsMobileViewport(767);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [switchTarget, setSwitchTarget] = useState(null);
  const unifiedReady = useEngineReadiness(sseStatus, Boolean(activeSessionId));
  const liveReady = Boolean(isEngineReady || unifiedReady);

  const handleRequestSwitch = (target) => {
    const current = isMaster ? 'master' : 'client';
    if (shouldSkipEditionModal()) {
      if (target === current) {
        window.dispatchEvent(new Event('scraper:focus-search'));
      } else {
        void navigateUnifiedUrl(buildEditionSwitchUrl(target, { country: searchCountry }));
      }
      return;
    }
    setSwitchTarget(target);
  };

  const isFoldersActive = activeTab === 'runs' || activeTab === 'sessions';
  const countBadge = formatNumber(foldersCount || effectiveRuns?.length || 0);
  const goHome = () => navigate?.('/');
  return (
    <>
      {isMobile ? (
        <header className="v2-cmd-top lp-cockpit-header-classic">
          <div style={{ display: 'flex', width: '100%', alignItems: 'center', justifyContent: 'space-between', gap: 6, minWidth: 0 }}>
            <div className="v2-cmd-home" aria-label="Scraper cockpit" style={{ flexShrink: 1, minWidth: 0 }}>
              <HeroBrandLockup compact theme="dark" onClick={goHome} />
            </div>

            <div className="v2-cmd-top-status" style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0, whiteSpace: 'nowrap' }}>
              <DesktopTurboPill sessionId={activeSessionId} compact />
            <StatusPill tone={liveReady ? 'lime' : sseStatus === 'connecting' ? 'amber' : 'red'} pulse={liveReady}>
                {liveReady ? <Wifi size={11} /> : <WifiOff size={11} />}
              </StatusPill>
              <AccountMenu variant={isMaster ? 'master' : 'client'} />
              <button
                type="button"
                onClick={() => setMobileMenuOpen((v) => !v)}
                aria-label="Toggle workspace menu"
                className="cc-icon-btn"
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 11,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  flexShrink: 0
                }}
              >
                {mobileMenuOpen ? <X size={16} /> : <Menu size={16} />}
              </button>
            </div>
          </div>

          {searchBarSlot && <div style={{ width: '100%', paddingTop: 8 }}>{searchBarSlot}</div>}

          <div
            className="no-scrollbar"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              overflowX: 'auto',
              paddingTop: 6,
              borderTop: '1px solid rgba(255, 255, 255, 0.09)'
            }}
          >
            <button
              type="button"
              data-guide-target="folders"
              onClick={() => {
                if (typeof onOpenFolders === 'function') onOpenFolders();
                else setActiveTab?.('sessions');
              }}
              className={`cc-mob-tab${isFoldersActive ? ' is-active' : ''}`}
            >
              <FolderArchive size={12} /> Folders ({countBadge})
            </button>
            <button type="button" data-guide-target="share" onClick={() => navigate?.('/share')} className="cc-mob-tab">
              <Share2 size={12} /> Share
            </button>
          </div>

          {mobileMenuOpen && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', paddingTop: 8, borderTop: '1px solid rgba(255, 255, 255, 0.09)' }}>
              <EditionSwitchPill theme="dark" isMaster={isMaster} onRequestSwitch={handleRequestSwitch} />
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  window.dispatchEvent(new CustomEvent('open-command-palette'));
                }}
                className="cc-icon-btn"
                style={{
                  minHeight: 34,
                  padding: '0 10px',
                  borderRadius: 9,
                  fontSize: 11.5,
                  fontWeight: 600,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  cursor: 'pointer'
                }}
              >
                <Search size={12} /> Quick Jump
              </button>
            </div>
          )}
        </header>
      ) : (
        <header className="v2-cmd-top lp-cockpit-header-classic">
          <div
            style={{
              width: '100%',
              maxWidth: '100%',
              margin: '0 auto',
              display: 'grid',
              gridTemplateColumns: 'minmax(0, 1fr) auto minmax(0, 1fr)',
              alignItems: 'center',
              gap: 10
            }}
          >
          <div className="v2-cmd-brand" style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'nowrap', justifySelf: 'start', minWidth: 0 }}>
            <div className="v2-cmd-home" aria-label="Scraper cockpit">
              <HeroBrandLockup compact theme="dark" onClick={goHome} />
            </div>
          </div>

          <nav
            aria-label="Workspace Navigation"
            className="no-scrollbar cc-nav-bar"
            style={{ overflowX: 'auto' }}
          >
            <LiquidButton
              size="sm"
              variant="ghost"
              icon={FolderArchive}
              guideTarget="folders"
              badge={countBadge}
              onClick={() => {
                if (typeof onOpenFolders === 'function') onOpenFolders();
                else navigate?.('/folders');
              }}
              className={`is-nav-link${isFoldersActive ? ' is-active' : ''}`}
              style={{ height: 34, padding: '0 12px', fontSize: 12, borderRadius: 9, flexShrink: 0 }}
            >
              Folders
            </LiquidButton>
            <LiquidButton
              size="sm"
              variant="ghost"
              icon={Share2}
              onClick={() => navigate?.('/share')}
              guideTarget="share"
              className="is-nav-link"
              style={{ height: 34, padding: '0 11px', fontSize: 12, borderRadius: 9, flexShrink: 0 }}
            >
              Share
            </LiquidButton>
          </nav>

          <div className="v2-cmd-top-status" style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', flexWrap: 'nowrap', gap: 8, justifySelf: 'end', minWidth: 0, whiteSpace: 'nowrap' }}>
            <button
              type="button"
              className="lp-cmd-kbd cc-icon-btn"
              onClick={() => window.dispatchEvent(new Event('open-command-palette'))}
              title="Open Quick Navigation & Keyboard Shortcuts (Ctrl+K)"
              style={{
                height: 30,
                padding: '0 8px',
                borderRadius: 8,
                fontSize: 11,
                fontWeight: 700,
                alignItems: 'center',
                gap: 4,
                cursor: 'pointer'
              }}
            >
              <kbd style={{ fontSize: 10, fontFamily: 'monospace' }}>⌘K</kbd>
            </button>
            <DesktopTurboPill sessionId={activeSessionId} />
            <StatusPill tone={liveReady ? 'lime' : sseStatus === 'connecting' ? 'amber' : 'red'} pulse={liveReady}>
              {liveReady ? <Wifi size={11} /> : <WifiOff size={11} />}
              {liveReady ? 'LIVE' : sseStatus === 'connecting' ? 'CONNECTING' : 'RECONNECTING'}
            </StatusPill>
            <EditionSwitchPill theme="dark" isMaster={isMaster} onRequestSwitch={handleRequestSwitch} />
            <AccountMenu variant={isMaster ? 'master' : 'client'} />
          </div>
          {searchBarSlot && <div style={{ gridColumn: '1 / -1', width: '100%', minWidth: 0 }}>{searchBarSlot}</div>}
          </div>
        </header>
      )}
      <EditionCompareModal
        isOpen={Boolean(switchTarget)}
        currentEdition={isMaster ? 'master' : 'client'}
        targetEdition={switchTarget || (isMaster ? 'client' : 'master')}
        context={{ country: searchCountry }}
        onClose={() => setSwitchTarget(null)}
      />
    </>
  );
}
