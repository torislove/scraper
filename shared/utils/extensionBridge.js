/**
 * shared/utils/extensionBridge.js
 * Clean origin-locked handshake between Scraper.co.in web app and the
 * Chrome / Firefox MV3 Companion Turbo Extension.
 */

import { API_URL, getAuthToken } from './apiConfig.js';
import { resolveUserHardwareProfile } from './hardwareProfile.js';

let extensionInfo = {
  installed: false,
  version: '',
  browser: '',
  concurrency: 0,
  nativeBridge: false,
  enrichedCount: 0,
  lastPongAt: 0
};

const listeners = new Set();
let initialized = false;

function notify() {
  const snapshot = getTurboRuntimeState();
  for (const fn of listeners) {
    try { fn(snapshot); } catch (_) {}
  }
}

function syncCredentialsToExtension() {
  if (typeof window === 'undefined') return;
  const token = getAuthToken();
  const base = String(API_URL || '').replace(/\/api\/?$/i, '').replace(/\/+$/, '');
  const wsUrl = base.startsWith('https://')
    ? base.replace(/^https:\/\//i, 'wss://') + '/ws/turbo'
    : base.startsWith('http://')
      ? base.replace(/^http:\/\//i, 'ws://') + '/ws/turbo'
      : '';
  if (!wsUrl) return;
  try {
    window.postMessage({
      source: 'SCRAPER_WEB_APP',
      type: 'SCRAPER_EXT_CONFIG',
      wsUrl,
      token: token || '',
      ts: Date.now()
    }, window.location.origin);
  } catch (_) {}
}

export function initExtensionBridge() {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  window.addEventListener('message', (ev) => {
    if (ev.source !== window) return;
    const d = ev.data;
    if (!d || d.source !== 'SCRAPER_TURBO_EXT') return;
    if (d.type === 'SCRAPER_EXT_PONG' || d.type === 'SCRAPER_EXT_STATUS') {
      extensionInfo = {
        installed: true,
        version: String(d.version || '1.0.0'),
        browser: String(d.browser || 'chrome'),
        concurrency: Number(d.concurrency || 12),
        nativeBridge: Boolean(d.nativeBridge),
        enrichedCount: Number(d.enrichedCount || extensionInfo.enrichedCount || 0),
        lastPongAt: Date.now()
      };
      if (d.type === 'SCRAPER_EXT_PONG') syncCredentialsToExtension();
      notify();
    }
  });

  const ping = () => {
    try {
      window.postMessage({ source: 'SCRAPER_WEB_APP', type: 'SCRAPER_EXT_PING', ts: Date.now() }, window.location.origin);
    } catch (_) {}
  };
  ping();
  setTimeout(ping, 1200);
  setInterval(() => {
    if (document.visibilityState === 'visible') {
      ping();
      if (extensionInfo.installed) syncCredentialsToExtension();
    }
  }, 25000);
}

export function getTurboRuntimeState() {
  const hw = resolveUserHardwareProfile();
  const extLive = extensionInfo.installed && (Date.now() - extensionInfo.lastPongAt < 90000);
  const mode = extLive
    ? 'desktop_turbo'
    : (hw.isMobile ? 'mobile_safe' : 'desktop_web');
  return {
    mode,
    turboActive: extLive,
    extension: { ...extensionInfo, live: extLive },
    hardware: hw
  };
}

export function subscribeTurboRuntime(fn) {
  initExtensionBridge();
  listeners.add(fn);
  try { fn(getTurboRuntimeState()); } catch (_) {}
  return () => { listeners.delete(fn); };
}
