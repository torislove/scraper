/**
 * deploy/extensions/scraper-turbo-mv3/contentBridge.js
 * Origin-locked bridge between https://scraper.co.in (and master/localhost) and the MV3 worker.
 */

const ALLOWED_ORIGINS = /^https:\/\/(?:www\.|master\.)?scraper\.co\.in$|^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i;

if (ALLOWED_ORIGINS.test(window.location.origin)) {
  window.addEventListener('message', (ev) => {
    if (ev.source !== window) return;
    const d = ev.data;
    if (!d || d.source !== 'SCRAPER_WEB_APP') return;

    if (d.type === 'SCRAPER_EXT_PING') {
      chrome.runtime.sendMessage({ type: 'GET_STATUS' }, (resp) => {
        if (chrome.runtime.lastError) return;
        window.postMessage({
          source: 'SCRAPER_TURBO_EXT',
          type: 'SCRAPER_EXT_PONG',
          version: resp?.version || '1.0.0',
          browser: resp?.browser || 'chrome',
          concurrency: resp?.concurrency || 12,
          nativeBridge: Boolean(resp?.nativeBridge),
          enrichedCount: Number(resp?.enrichedCount || 0)
        }, window.location.origin);
      });
    } else if (d.type === 'SCRAPER_EXT_CONFIG' && d.wsUrl) {
      chrome.runtime.sendMessage({
        type: 'SET_CONFIG',
        wsUrl: String(d.wsUrl),
        token: String(d.token || '')
      });
    }
  });
}
