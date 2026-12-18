import React from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { LayoutDashboard, FolderArchive, Share2, Search } from 'lucide-react';
import HeroBrandLockup from './HeroBrandLockup';
import '../design/workspacePolish.css';
import '../mobile/mobileApp.css';

const QUICK_LINKS = [
  { to: '/command', label: 'Cockpit', icon: LayoutDashboard },
  { to: '/folders', label: 'Folders', icon: FolderArchive },
  { to: '/share', label: 'Share CSV', icon: Share2 }
];

/**
 * Shared viewport shell with a brand link to Search and optional workspace navigation.
 */
export default function SingleScreenShell({
  title = '',
  subtitle = '',
  badge = '',
  headerRight = null,
  showQuickNav = true,
  children
}) {
  const navigate = useNavigate();
  const location = useLocation();

  return (
    <div
      className="ss-shell"
      style={{
        width: '100%',
        maxWidth: '100vw',
        boxSizing: 'border-box',
        background: '#04070d',
        color: '#f1f5f9'
      }}
    >
      <header
        className="ss-shell-header"
        style={{
          width: '100%',
          boxSizing: 'border-box',
          minHeight: 58,
          padding: '0 18px',
          flexShrink: 0,
          background: 'rgba(6, 10, 18, 0.92)',
          borderBottom: '1px solid rgba(255, 255, 255, 0.09)',
          backdropFilter: 'blur(22px) saturate(165%)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 8
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: '1 1 200px', overflow: 'hidden' }}>
          <Link to="/" className="ss-shell-brand" aria-label="Scraper search">
            <HeroBrandLockup compact theme="dark" />
          </Link>

          {(title || subtitle) && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, marginLeft: 4 }}>
              <span style={{ color: '#475569', fontSize: 14 }}>/</span>
              <h1 style={{ margin: 0, fontSize: 14.5, fontWeight: 800, color: '#f8fafc', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {title}
              </h1>
              {badge && (
                <span style={{ fontSize: 10.5, fontWeight: 750, padding: '2px 8px', borderRadius: 999, background: 'rgba(245, 158, 11, 0.16)', color: '#fde68a', border: '1px solid rgba(251, 191, 36, 0.36)', flexShrink: 0 }}>
                  {badge}
                </span>
              )}
              {subtitle && (
                <span className="hidden md:inline" style={{ fontSize: 12, color: '#94a3b8', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  · {subtitle}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="ss-shell-actions">
          {showQuickNav && (
            <nav className="hidden lg:flex" aria-label="Workspace quick switch" style={{ alignItems: 'center', gap: 3, padding: 3, borderRadius: 11, background: 'rgba(13, 21, 37, 0.92)', border: '1px solid rgba(255, 255, 255, 0.1)' }}>
              {QUICK_LINKS.map((item) => {
                const Icon = item.icon;
                const active = location.pathname.startsWith(item.to);
                return (
                  <button
                    key={item.to}
                    type="button"
                    onClick={() => navigate(item.to)}
                    style={{
                      height: 30,
                      padding: '0 10px',
                      borderRadius: 8,
                      border: active ? '1px solid rgba(251, 191, 36, 0.42)' : '1px solid transparent',
                      background: active ? 'rgba(245, 158, 11, 0.18)' : 'transparent',
                      color: active ? '#fde68a' : '#cbd5e1',
                      fontSize: 11.5,
                      fontWeight: active ? 750 : 600,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                      cursor: 'pointer'
                    }}
                  >
                    <Icon size={12} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          )}
          <button
            type="button"
            className="ss-quick-jump"
            aria-label="Quick navigation"
            onClick={() => window.dispatchEvent(new Event('open-command-palette'))}
            title="Open Quick Navigation & Keyboard Shortcuts (Ctrl+K / Cmd+K)"
            style={{
              height: 32,
              padding: '0 10px',
              borderRadius: 9,
              border: '1px solid rgba(255, 255, 255, 0.13)',
              background: 'rgba(15, 23, 42, 0.88)',
              color: '#e2e8f0',
              fontSize: 11.5,
              fontWeight: 700,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              cursor: 'pointer'
            }}
          >
            <Search size={12} />
            <span className="hidden sm:inline">Jump</span>
            <kbd style={{ fontSize: 10, padding: '1px 4px', borderRadius: 4, background: '#060b14', border: '1px solid rgba(255, 255, 255, 0.16)', color: '#fbbf24', fontFamily: 'monospace' }}>⌘K</kbd>
          </button>
          {headerRight}
        </div>
      </header>

      <nav className="ss-mobile-quicknav lg:hidden" aria-label="Workspace sections">
        {QUICK_LINKS.map((item) => {
          const Icon = item.icon;
          const active = location.pathname.startsWith(item.to);
          return (
            <button key={item.to} type="button" onClick={() => navigate(item.to)} className={`ss-mobile-nav-pill${active ? ' is-active' : ''}`}>
              <Icon size={13} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div
        className="ss-shell-scroll"
        style={{
          flex: 1,
          minHeight: 0,
          minWidth: 0,
          width: '100%',
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column'
        }}
      >
        <div
          className="ss-shell-content"
          style={{ width: '100%', maxWidth: 1328, minWidth: 0, boxSizing: 'border-box', margin: '0 auto', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
