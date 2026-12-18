/**
 * deploy/extensions/scraper-turbo-mv3/nativeAdapter.js
 * Module 4: Optional Native Desktop Accelerator Hook (`chrome.runtime.connectNative`).
 * Gracefully skipped when no local native host binary is installed.
 */

const HOST_NAME = 'in.co.scraper.bridge';
let nativePort = null;
let nativeReady = false;
const pendingNative = new Map();
let seq = 1;

export function isNativeAvailable() {
  return nativeReady && Boolean(nativePort);
}

export function probeNativeBridge() {
  if (typeof chrome === 'undefined' || !chrome.runtime || typeof chrome.runtime.connectNative !== 'function') {
    nativeReady = false;
    return false;
  }
  if (nativePort) return nativeReady;
  try {
    const port = chrome.runtime.connectNative(HOST_NAME);
    nativePort = port;
    nativeReady = true;
    port.onMessage.addListener((msg) => {
      const cb = pendingNative.get(msg?.id);
      if (cb) {
        pendingNative.delete(msg.id);
        cb(msg);
      }
    });
    port.onDisconnect.addListener(() => {
      nativePort = null;
      nativeReady = false;
      for (const cb of pendingNative.values()) {
        try { cb({ ok: false, error: 'native_disconnected' }); } catch (_) {}
      }
      pendingNative.clear();
    });
    return true;
  } catch (_) {
    nativePort = null;
    nativeReady = false;
    return false;
  }
}

export function dispatchNativeTask(task, timeoutMs = 8000) {
  if (!isNativeAvailable()) return Promise.resolve(null);
  const id = seq++;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingNative.delete(id);
      resolve(null);
    }, timeoutMs);
    pendingNative.set(id, (resp) => {
      clearTimeout(timer);
      resolve(resp);
    });
    try {
      nativePort.postMessage({ id, ...task });
    } catch (_) {
      clearTimeout(timer);
      pendingNative.delete(id);
      resolve(null);
    }
  });
}
