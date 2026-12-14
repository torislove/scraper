import React, { useEffect, useState } from 'react';
import {
  Activity, AlertCircle, ArrowRight, CheckCircle2, Database, Eye, EyeOff, Globe2,
  KeyRound, Lock, Mail, RefreshCw, Shield, ShieldCheck, WifiOff
} from 'lucide-react';
import BrandLogo from '../components/BrandLogo';
import { adminFetch } from '../apiConfig';
import { adminFirebaseLogout, signInAdminWithGooglePopup } from '../firebase';
import './adminLogin.css';

const ALLOWED_ADMIN_EMAIL = 'manojkadiyala8@gmail.com';

async function backendIsOnline() {
  try {
    const res = await adminFetch('/api/health');
    return res.ok;
  } catch (_) {
    return false;
  }
}

export default function AdminLogin({ onLoginSuccess }) {
  const [email, setEmail] = useState(ALLOWED_ADMIN_EMAIL);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [error, setError] = useState('');
  const [backend, setBackend] = useState('checking');
  const [probing, setProbing] = useState(false);

  useEffect(() => {
    let alive = true;
    const probe = async () => {
      const online = await backendIsOnline();
      if (alive) setBackend(online ? 'online' : 'offline');
    };
    probe();
    const timer = window.setInterval(probe, 8000);
    return () => { alive = false; window.clearInterval(timer); };
  }, []);

  const retryBackend = async () => {
    setProbing(true);
    const online = await backendIsOnline();
    setBackend(online ? 'online' : 'offline');
    setProbing(false);
  };

  const handleGoogleLogin = async () => {
    setGoogleBusy(true);
    setError('');
    try {
      const { user: fbUser, idToken } = await signInAdminWithGooglePopup();
      const pickedEmail = String(fbUser?.email || '').trim().toLowerCase();
      if (pickedEmail !== ALLOWED_ADMIN_EMAIL) {
        await adminFirebaseLogout();
        setError(`Access denied (${pickedEmail || 'unknown'}). Only ${ALLOWED_ADMIN_EMAIL} can open Admin Console.`);
        return;
      }
      const res = await adminFetch('/api/admin/auth/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken, remember: true })
      });
      const data = await res.json().catch(() => ({}));
      if (data.backendOffline || res.status === 502) {
        setBackend('offline');
        setError('Backend service is unreachable. Start the API server or check deployment health.');
        return;
      }
      if ((data.ok || data.success) && data.token && data.user?.role === 'admin') {
        setBackend('online');
        try {
          localStorage.setItem('scraper_auth_token', data.token);
          localStorage.setItem('admin_user', JSON.stringify(data.user));
        } catch (_) {}
        if (typeof onLoginSuccess === 'function') onLoginSuccess(data.user, data.token);
        return;
      }
      await adminFirebaseLogout();
      setError(data.message || data.error || `Access denied. Only ${ALLOWED_ADMIN_EMAIL} is allowed.`);
    } catch (err) {
      const msg = String(err?.code || err?.message || '');
      if (/popup-closed-by-user|cancelled-popup-request/i.test(msg)) {
        setError('Google sign-in popup was closed.');
      } else {
        setError(err?.message || 'Google sign-in failed. Verify domain authorization or use your admin password.');
      }
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleLogin = async (event) => {
    event.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    if (cleanEmail !== ALLOWED_ADMIN_EMAIL) {
      setError(`Access restricted strictly to ${ALLOWED_ADMIN_EMAIL}.`);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await adminFetch('/api/admin/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail, password })
      });
      const data = await res.json().catch(() => ({}));
      if (data.backendOffline || res.status === 502) {
        setBackend('offline');
        setError('Backend service is unreachable. Start the API server or check deployment health.');
        return;
      }
      if ((data.ok || data.success) && data.token && data.user?.role === 'admin') {
        setBackend('online');
        try {
          localStorage.setItem('scraper_auth_token', data.token);
          localStorage.setItem('admin_user', JSON.stringify(data.user));
        } catch (_) {}
        if (typeof onLoginSuccess === 'function') onLoginSuccess(data.user, data.token);
        return;
      }
      setError(data.message || data.error || 'Invalid administrator credentials.');
    } catch (_) {
      setBackend('offline');
      setError('Backend service is unreachable. Start the API server or check deployment health.');
    } finally {
      setLoading(false);
    }
  };

  const isLocalHost = typeof window !== 'undefined' && ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);

  const backendOnline = backend === 'online';
  const backendOffline = backend === 'offline';

  return (
    <div className="al-page">
      <span className="al-aurora al-aurora--one" aria-hidden="true" />
      <span className="al-aurora al-aurora--two" aria-hidden="true" />
      <span className="al-grid" aria-hidden="true" />

      <main className="al-shell">
        <section className="al-story" aria-label="Sovereign admin console">
          <BrandLogo size={44} onDark />
          <div className="al-story-copy">
            <span className="al-eyebrow"><Shield size={13} /> Sovereign command console</span>
            <h1>Run every lead,<br /><em>from one screen.</em></h1>
            <p>Live intake, five markets, client access and the permanent vault — one role-protected control room for the entire platform.</p>
          </div>
          <div className="al-proof">
            <div><span><Activity size={15} /></span><strong>Live telemetry</strong><small>SSE feed with 5s failover</small></div>
            <div><span><Database size={15} /></span><strong>Zero-loss vault</strong><small>Records survive deletion</small></div>
            <div><span><Globe2 size={15} /></span><strong>Five markets</strong><small>IN · US · GB · AU · AE</small></div>
          </div>
          <div className="al-story-foot"><ShieldCheck size={14} /> Enterprise vault protection · role-gated access</div>
        </section>

        <section className="al-panel" aria-labelledby="al-title">
          <div className="al-mobile-brand"><BrandLogo size={36} /></div>
          <div className="al-panel-top">
            <span className="al-lock"><Lock size={18} /></span>
            <span><strong>Administrator access</strong><small>Client, Master and Admin · one identity</small></span>
          </div>

          <h2 id="al-title">Welcome back</h2>
          <p className="al-subtitle">Sign in to open the command console.</p>

          <div className={'al-engine is-' + backend} role="status" aria-live="polite">
            <span className="al-engine-icon">
              {backendOnline ? <CheckCircle2 size={15} /> : backendOffline ? <WifiOff size={15} /> : <RefreshCw size={15} className="al-spin" />}
            </span>
            <span className="al-engine-copy">
              <strong>{backendOnline ? 'All services connected' : backendOffline ? 'Backend offline' : 'Checking connection…'}</strong>
              <small>{backendOnline ? (isLocalHost ? 'Backend healthy on 127.0.0.1:5002' : 'Connected to live api.scraper.co.in') : backendOffline ? 'Waiting for the backend API' : 'Pinging the backend service'}</small>
            </span>
            {backendOffline ? (
              <button type="button" onClick={retryBackend} disabled={probing}>{probing ? 'Checking…' : 'Retry'}</button>
            ) : (
              <span className="al-engine-port">{isLocalHost ? ':5002' : 'TLS'}</span>
            )}
          </div>

          {error ? (
            <div className="al-alert" role="alert"><AlertCircle size={16} /><span>{error}</span></div>
          ) : null}

          <button type="button" className="al-google-btn" onClick={handleGoogleLogin} disabled={googleBusy || loading}>
            <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
              <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.6l6.7-6.7C35.7 2.6 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.8 6.1C12.3 13.2 17.7 9.5 24 9.5z" />
              <path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-2.8-.4-4.1H24v8.4h12.5c-.3 2.1-1.6 5.2-4.6 7.3l7.6 5.9c4.5-4.2 6.6-10.3 6.6-17.5z" />
              <path fill="#FBBC05" d="M10.4 28.7c-.5-1.5-.8-3-.8-4.7s.3-3.2.8-4.7l-7.8-6.1C.9 16.4 0 20.1 0 24s.9 7.6 2.6 10.8l7.8-6.1z" />
              <path fill="#34A853" d="M24 48c6.3 0 11.6-2.1 15.5-5.7l-7.6-5.9c-2.1 1.4-4.8 2.4-7.9 2.4-6.3 0-11.7-3.7-13.6-9.1l-7.8 6.1C6.5 42.6 14.6 48 24 48z" />
            </svg>
            <span>{googleBusy ? 'Connecting Google Account…' : `Sign in with Google (${ALLOWED_ADMIN_EMAIL})`}</span>
          </button>

          <div className="al-divider"><span>or use password</span></div>

          <form className="al-form" onSubmit={handleLogin}>
            <label className="al-field">
              <span>Founder Administrator Email</span>
              <span className="al-input">
                <Mail size={16} aria-hidden="true" />
                <input
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder={ALLOWED_ADMIN_EMAIL}
                  autoComplete="username"
                  required
                />
              </span>
            </label>

            <label className="al-field">
              <span>Master access key</span>
              <span className="al-input">
                <KeyRound size={16} aria-hidden="true" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="Enter your password"
                  autoComplete="current-password"
                  required
                />
                <button type="button" className="al-eye" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? 'Hide password' : 'Show password'}>
                  {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </span>
            </label>

            <button type="submit" className="al-submit" disabled={loading}>
              <span className="al-submit-sheen" aria-hidden="true" />
              <span>{loading ? 'Authenticating access…' : 'Enter command console'}</span>
              {loading ? <RefreshCw size={17} className="al-spin" /> : <ArrowRight size={17} />}
            </button>
          </form>

          <div className="al-panel-foot">
            <span><Lock size={12} /> Encrypted admin session</span>
            <span>Access by invitation only</span>
          </div>
        </section>
      </main>

      <footer className="al-footer">
        <span>Scraper · sovereign lead infrastructure</span>
        <span>Admin console v2</span>
      </footer>
    </div>
  );
}
