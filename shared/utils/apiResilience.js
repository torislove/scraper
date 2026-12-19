/**
 * shared/utils/apiResilience.js
 * Shared response-resilience interceptor helpers for Client & Master axios instances.
 * Prevents transient 502/timeout hiccups from tripping false Offline states
 * and restores online status immediately upon passive Web Worker / REST recovery.
 */

import axios from 'axios';

export function isBackendUnreachableError(error) {
  if (!error) return false;
  if (error?.code === 'ERR_CANCELED' || error?.name === 'AbortError' || axios.isCancel?.(error)) {
    return false;
  }
  const status = error?.response?.status;
  if (!error?.response) return true;
  if (status === 502 || status === 503 || status === 504) return true;
  if (error?.response?.data?.backendOffline === true) return true;
  if (status === 500 && typeof error?.response?.data === 'string' && !error.response.data.trim().startsWith('{')) {
    return true;
  }
  return error?.code === 'ERR_NETWORK'
    || error?.code === 'ECONNREFUSED'
    || error?.code === 'ERR_INSUFFICIENT_RESOURCES';
}

export function attachResilientResponseInterceptor({
  client,
  apiUrl,
  directBackendUrl,
  getToken,
  clearSession
}) {
  let serverReachable = true;
  let consecutiveOfflineErrors = 0;

  const markOnline = () => {
    consecutiveOfflineErrors = 0;
    if (typeof window !== 'undefined' && !serverReachable) {
      serverReachable = true;
      window.dispatchEvent(new CustomEvent('leadharvest:server_online'));
    }
  };

  const markOffline = (error, force = false) => {
    if (typeof window === 'undefined') return;
    if (!isBackendUnreachableError(error)) return;
    consecutiveOfflineErrors += 1;
    if (!force && consecutiveOfflineErrors < 2) return;
    if (!serverReachable) return;
    serverReachable = false;
    window.dispatchEvent(new CustomEvent('leadharvest:server_offline', { detail: { error } }));
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('leadharvest:worker_activity', markOnline);
  }

  client.interceptors.response.use(
    (response) => {
      markOnline();
      return response;
    },
    async (error) => {
      const cfg = error?.config;
      const currentBase = String(cfg?.baseURL || apiUrl || '');
      if (
        cfg &&
        !cfg._retriedDirect &&
        directBackendUrl &&
        currentBase.startsWith('/') &&
        isBackendUnreachableError(error)
      ) {
        cfg._retriedDirect = true;
        cfg.baseURL = `${directBackendUrl}/api`;
        try {
          return await client.request(cfg);
        } catch (retryError) {
          markOffline(retryError, true);
          return Promise.reject(retryError);
        }
      }
      const isLoopback = typeof window !== 'undefined' && ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
      const reqUrl = String(cfg?.url || '');
      if (error?.response?.status === 401 && getToken?.() && (!isLoopback || reqUrl.includes('/auth/'))) {
        clearSession?.();
        if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('leadharvest:session_expired'));
      }
      markOffline(error);
      return Promise.reject(error);
    }
  );
}
