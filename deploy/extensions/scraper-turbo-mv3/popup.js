chrome.runtime.sendMessage({ type: 'GET_STATUS' }, (resp) => {
  if (chrome.runtime.lastError || !resp) return;
  const pill = document.getElementById('statusPill');
  if (pill) {
    pill.textContent = resp.connected ? 'TURBO LIVE' : 'Standby';
    pill.className = resp.connected ? 'pill' : 'pill off';
  }
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = String(v); };
  set('lanesVal', resp.concurrency || 12);
  set('enrichedVal', resp.enrichedCount || 0);
  set('inFlightVal', resp.inFlight || 0);
  set('nativeVal', resp.nativeBridge ? 'Connected' : 'Optional');
});
