import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { LogIn, Folder, Menu, X, Download, ArrowLeft, Home, Headphones } from 'lucide-react';
import HeroBrandLockup from '@shared/ui/HeroBrandLockup';
import { isMasterRuntime } from '../utils/editionSwitch';
import { requestEditionSwitch } from '@shared/utils/editionCompareHelpers';
import EditionSwitchPill from '@shared/ui/EditionSwitchPill';
import ThemeTogglePill from '@shared/ui/ThemeTogglePill';
import { useUiTheme } from '@shared/ui/uiTheme';
import { canPromptPwaInstall, promptPwaInstall } from '@shared/utils/pwaRuntime';
import { useAuthSession } from '../auth';
import AccountMenu from '../components/AccountMenu';
import LiquidButton from '@shared/ui/LiquidButton';
import useIsMobileViewport from '@shared/hooks/useIsMobileViewport';
import { API_URL } from '@shared/utils/apiConfig';
import './landingNav.css';

const NAV_LINKS = [
  { href: '/', label: 'Home' },
  { href: '/folders', label: 'Folders' },
  { href: '/share', label: 'Share CSV' },
  { href: '/pricing', label: 'Pricing' }
];

export default function LandingNavbar() {
  const navigate = useNavigate();
  const location = useLocation();
  const masterActive = isMasterRuntime();
  const session = useAuthSession();
  const isCompactNav = useIsMobileViewport(1023);
  const { isObsidian } = useUiTheme();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [serverHealthy, setServerHealthy] = useState(true);
  const [canInstallApp, setCanInstallApp] = useState(() => canPromptPwaInstall());

  useEffect(() => {
    const syncInstall = () => setCanInstallApp(canPromptPwaInstall());
    window.addEventListener('scraper:pwa-install-ready', syncInstall);
    window.addEventListener('scraper:pwa-install-consumed', syncInstall);
    return () => {
      window.removeEventListener('scraper:pwa-install-ready', syncInstall);
      window.removeEventListener('scraper:pwa-install-consumed', syncInstall);
    };
  }, []);

  useEffect(() => {
    let alive = true;
    let timer = null;
    let consecutiveMiss = 0;

    const scheduleNext = (healthyNow) => {
      if (!alive) return;
      if (timer) clearTimeout(timer);
      const delay = healthyNow
        ? 15000
        : Math.min(12000, 1000 * (2 ** Math.min(3, Math.max(0, consecutiveMiss - 1))));
      timer = setTimeout(ping, delay);
    };

    const ping = () => {
      if (!alive) return;
      fetch(`${API_URL}/health`, { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : { ok: false, healthy: false }))
        .then((d) => {
          if (!alive) return;
          const ok = Boolean(d?.ok && d?.healthy !== false);
          consecutiveMiss = ok ? 0 : consecutiveMiss + 1;
          setServerHealthy(ok);
          scheduleNext(ok);
        })
        .catch(() => {
          if (!alive) return;
          consecutiveMiss += 1;
          setServerHealthy(false);
          scheduleNext(false);
        });
    };

    const onOnline = () => { if (alive) { consecutiveMiss = 0; setServerHealthy(true); } };
    const onOffline = () => { if (alive) { consecutiveMiss += 1; setServerHealthy(false); scheduleNext(false); } };
    const onVisible = () => { if (alive && document.visibilityState === 'visible') ping(); };

    window.addEventListener('leadharvest:server_online', onOnline);
    window.addEventListener('leadharvest:server_offline', onOffline);
    window.addEventListener('online', ping);
    document.addEventListener('visibilitychange', onVisible);
    ping();

    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      window.removeEventListener('leadharvest:server_online', onOnline);
      window.removeEventListener('leadharvest:server_offline', onOffline);
      window.removeEventListener('online', ping);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  const isActiveLink = (href) => (href === '/' ? location.pathname === '/' : location.pathname.startsWith(href));

  useEffect(() => {
    if (!mobileMenuOpen) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setMobileMenuOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [mobileMenuOpen]);


  // Same account, same session: the pill moves the operator between the City
  // Cockpit (Client) and the Territory Fleet (Master) without a second login.
  const switchEdition = (target) => {
    setMobileMenuOpen(false);
    requestEditionSwitch(target, { country: 'IN' });
  };

  return (
    <>
      <header className={isCompactNav ? 'ln-nav ln-nav--mobile' : 'ln-nav'}>
        <div className="ln-nav__inner">
          <div className="ln-brand" style={{ gap: 8 }}>
          {location.pathname !== '/' && (
            <>
              <button
                type="button"
                onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/'))}
                aria-label="Go back"
                style={{
                  height: 30,
                  padding: '0 9px',
                  borderRadius: 8,
                  border: isObsidian ? '1px solid rgba(255, 255, 255, 0.14)' : '1px solid #e2e8f0',
                  background: isObsidian ? 'rgba(15, 23, 42, 0.85)' : '#ffffff',
                  color: isObsidian ? '#e2e8f0' : '#0b1220',
                  fontSize: 11.5,
                  fontWeight: 700,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  cursor: 'pointer'
                }}
              >
                <ArrowLeft size={13} /> Back
              </button>
              <button
                type="button"
                onClick={() => navigate('/')}
                aria-label="Home"
                style={{
                  height: 30,
                  padding: '0 9px',
                  borderRadius: 8,
                  border: isObsidian ? '1px solid rgba(251, 191, 36, 0.34)' : '1px solid #0b1220',
                  background: isObsidian ? 'rgba(245, 158, 11, 0.14)' : '#0b1220',
                  color: isObsidian ? '#fde68a' : '#ffffff',
                  fontSize: 11.5,
                  fontWeight: 700,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  cursor: 'pointer'
                }}
              >
                <Home size={13} /> Home
              </button>
            </>
          )}
          <Link to="/#overview" className="ln-logo" aria-label="Scraper home">
            <HeroBrandLockup compact theme={isObsidian ? 'dark' : 'light'} />
          </Link>
        </div>

        {isCompactNav ? (
          <div className="ln-actions">
            <ThemeTogglePill compact />
            {canInstallApp && (
              <button
                type="button"
                className="ln-install-btn"
                onClick={() => promptPwaInstall()}
                title="Install Scraper App"
              >
                <Download size={13} />
                <span>App</span>
              </button>
            )}
            {session?.token ? (
              <AccountMenu variant={masterActive ? 'master' : 'client'} />
            ) : (
              <LiquidButton size="sm" variant="primary" icon={LogIn} onClick={() => navigate('/login')}>
                Sign in
              </LiquidButton>
            )}
            <button
              type="button"
              className="ln-icon"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label="Toggle navigation menu"
              aria-expanded={mobileMenuOpen}
            >
              {mobileMenuOpen ? <X size={18} /> : <Menu size={18} />}
            </button>
          </div>
        ) : (
          <>
            <nav className="ln-links" aria-label="Primary navigation">
              {NAV_LINKS.map((item) => (
                <button
                  key={item.href}
                  type="button"
                  className={`ln-link${isActiveLink(item.href) ? ' is-active' : ''}`}
                  onClick={() => navigate(item.href)}
                >
                  {item.label}
                </button>
              ))}
            </nav>

            <div className="ln-actions">
              <button
                type="button"
                className="ln-kbd-btn"
                onClick={() => window.dispatchEvent(new Event('open-command-palette'))}
                title="Quick Jump & Keyboard Shortcuts (Ctrl+K / Cmd+K)"
                aria-label="Keyboard shortcuts menu"
              >
                <kbd style={{ fontSize: 10.5, fontFamily: 'monospace' }}>⌘K</kbd>
              </button>
              <ThemeTogglePill compact />
              <span
                className={`ln-health ${serverHealthy ? 'is-healthy' : 'is-offline'}`}
                title={serverHealthy ? 'Server Online' : 'Server Offline'}
              >
                <span className="ln-health__dot" />
                <span className="ln-health__label">{serverHealthy ? 'Online' : 'Offline'}</span>
              </span>
              {canInstallApp && (
                <button
                  type="button"
                  className="ln-install-btn"
                  onClick={() => promptPwaInstall()}
                  title="Install Desktop / Android App (PWA)"
                  aria-label="Install App"
                >
                  <Download size={13} />
                  <span className="ln-install-label">App</span>
                </button>
              )}
              <EditionSwitchPill theme={isObsidian ? 'dark' : 'light'} isMaster={masterActive} onRequestSwitch={switchEdition} />
              {session?.token ? (
                <AccountMenu variant={masterActive ? 'master' : 'client'} />
              ) : (
                <LiquidButton size="sm" variant="primary" icon={LogIn} onClick={() => navigate('/login')}>
                  Sign in
                </LiquidButton>
              )}
            </div>
          </>
        )}
        </div>

        {isCompactNav && mobileMenuOpen && (
          <>
            <button
              type="button"
              className="ln-scrim"
              aria-label="Close navigation menu"
              onClick={() => setMobileMenuOpen(false)}
            />
            <div className="ln-mobile-menu" role="menu">
              <div className="ln-mobile-grid">
                {NAV_LINKS.map((item) => (
                  <button
                    key={item.href}
                    type="button"
                    role="menuitem"
                    className={`ln-mobile-link${isActiveLink(item.href) ? ' is-active' : ''}`}
                    onClick={() => { setMobileMenuOpen(false); navigate(item.href); }}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              <div className="ln-mobile-row" style={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <EditionSwitchPill theme={isObsidian ? 'dark' : 'light'} isMaster={masterActive} onRequestSwitch={switchEdition} />
              </div>
              <div className="ln-mobile-row">
                <button
                  type="button"
                  className="ln-mobile-action"
                  onClick={() => { setMobileMenuOpen(false); navigate('/folders'); }}
                >
                  <Folder size={15} /> Folders
                </button>
                <button
                  type="button"
                  className="ln-mobile-action"
                  onClick={() => { setMobileMenuOpen(false); navigate('/contact'); }}
                >
                  <Headphones size={15} /> Support
                </button>
                {canInstallApp && (
                  <button
                    type="button"
                    className="ln-mobile-action"
                    onClick={() => { setMobileMenuOpen(false); promptPwaInstall(); }}
                  >
                    <Download size={15} /> Install App
                  </button>
                )}
              </div>
            </div>
          </>
        )}
      </header>
    </>
  );
}
