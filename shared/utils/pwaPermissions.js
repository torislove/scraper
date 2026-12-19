/**
 * shared/utils/pwaPermissions.js
 * Unified Desktop WebApp & Mobile PWA Permissions, Notifications, Screen Wake Lock,
 * and Persistent IndexedDB Storage coordinator.
 */

let activeWakeLock = null;
let wakeLockWanted = false;

export function getNotificationPermission() {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') return 'unsupported';
  return Notification.permission || 'default';
}

export async function getPermissionSnapshot() {
  const notif = getNotificationPermission();
  let persistent = false;
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persisted) {
      persistent = await navigator.storage.persisted();
    }
  } catch (_) {}
  return {
    notifications: notif,
    persistentStorage: Boolean(persistent),
    wakeLockActive: Boolean(activeWakeLock && !activeWakeLock.released)
  };
}

export async function requestPersistentVaultStorage() {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      const granted = await navigator.storage.persist();
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('scraper:permissions-updated'));
      }
      return Boolean(granted);
    }
  } catch (_) {}
  return false;
}

export async function notifySweepEvent({
  title = 'Scraper',
  body = '',
  url = '/command',
  tag = 'scraper-sweep'
} = {}) {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') return false;
  if (Notification.permission !== 'granted') return false;
  const opts = {
    body: String(body || ''),
    icon: '/icons/icon-192.png?v=2',
    badge: '/icons/icon-192.png?v=2',
    tag: String(tag || 'scraper-sweep'),
    renotify: true,
    data: { url: String(url || '/command') }
  };
  try {
    const reg = await navigator.serviceWorker?.getRegistration?.();
    if (reg && typeof reg.showNotification === 'function') {
      await reg.showNotification(title, opts);
      return true;
    }
  } catch (_) {}
  try {
    const n = new Notification(title, opts);
    n.onclick = () => {
      try {
        window.focus();
        if (url && window.location.pathname !== url) window.location.assign(url);
        n.close();
      } catch (_) {}
    };
    return true;
  } catch (_) {
    return false;
  }
}

export async function requestDesktopNotifications({ silent = false } = {}) {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return { ok: false, permission: 'unsupported' };
  }
  let perm = Notification.permission;
  if (perm === 'default') {
    try {
      perm = await Notification.requestPermission();
    } catch (_) {
      perm = Notification.permission || 'denied';
    }
  }
  if (perm === 'granted') {
    void requestPersistentVaultStorage();
    if (!silent) {
      void notifySweepEvent({
        title: 'Scraper Desktop Alerts Enabled',
        body: 'You will receive instant alerts when city & territory sweeps finish or pause.',
        url: '/command',
        tag: 'scraper-alerts-ready'
      });
    }
  }
  window.dispatchEvent(new CustomEvent('scraper:permissions-updated', { detail: { notifications: perm } }));
  return { ok: perm === 'granted', permission: perm };
}

export async function acquireScrapeWakeLock() {
  wakeLockWanted = true;
  if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return false;
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return false;
  try {
    if (activeWakeLock && !activeWakeLock.released) return true;
    activeWakeLock = await navigator.wakeLock.request('screen');
    activeWakeLock.addEventListener?.('release', () => {
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('scraper:permissions-updated'));
    });
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('scraper:permissions-updated'));
    return true;
  } catch (_) {
    return false;
  }
}

export async function releaseScrapeWakeLock() {
  wakeLockWanted = false;
  try {
    if (activeWakeLock && !activeWakeLock.released) {
      await activeWakeLock.release();
    }
  } catch (_) {}
  activeWakeLock = null;
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('scraper:permissions-updated'));
}

export function syncSweepPermissionsOnStart(scanning) {
  if (!scanning) return undefined;
  void acquireScrapeWakeLock();
  void requestPersistentVaultStorage();
  return () => { void releaseScrapeWakeLock(); };
}

export function notifySweepTerminal(payload = {}, status = '', isMaster = false) {
  void releaseScrapeWakeLock();
  const st = String(status || payload?.status || '').toLowerCase();
  const isComplete = st === 'complete' || st === 'completed' || st === 'target_reached';
  const fid = payload?.folderId || '';
  const sid = payload?.sessionId || '';
  const prefix = isMaster ? 'Master Sweep' : 'Sweep';
  void notifySweepEvent({
    title: isComplete ? `${prefix} Complete — Leads Ready` : `${prefix} Paused — Saved`,
    body: `${payload?.query || 'Leads'} (${payload?.city || 'Target'}): ${payload?.totalLeads || 0} leads saved.`,
    url: fid ? `/command?folderId=${encodeURIComponent(fid)}` : '/command',
    tag: `${isMaster ? 'master-' : ''}sweep-${sid || fid || 'active'}`
  });
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && wakeLockWanted) {
      void acquireScrapeWakeLock();
    }
  });
}
