/**
 * shared/utils/idbEviction.js
 * Client-side slim-wire lead rehydration + storage-quota LRU eviction helper.
 * Keeps idbLeadVault.js compact (<= 500 lines) while honoring >= 25% user-RAM budget.
 */

export function rehydrateClientLead(raw) {
  if (!raw || typeof raw !== 'object') return raw;
  const lead = { ...raw };
  const mobDigits = String(lead.mobilePhone || (lead.isMobile ? lead.phone : '') || '').replace(/\D/g, '');
  if (!lead.whatsappLink && mobDigits.length >= 10) {
    lead.whatsappLink = `https://wa.me/${mobDigits}`;
  }
  if (!lead.whatsappUrl && lead.whatsappLink) {
    lead.whatsappUrl = lead.whatsappLink;
  }
  if (!lead.sourcePlatform) lead.sourcePlatform = 'Scraper';
  if (!lead.platformLink) lead.platformLink = 'https://scraper.co.in';
  if (!lead.source) lead.source = 'Scraper Verified';
  return lead;
}

export function rehydrateClientLeads(list) {
  if (!Array.isArray(list)) return [];
  return list.map(rehydrateClientLead);
}

/**
 * Evict oldest unpinned folders when browser storage exceeds 75% of quota
 * or the configured user IDB budget (from hardwareProfile.idbCacheBudgetMb).
 */
export async function evictOldFoldersIfNeeded(db, metaStoreName, leadsStoreName, budgetMb = 512, activeFolderId = '') {
  try {
    if (!db || typeof navigator === 'undefined' || !navigator.storage?.estimate) return 0;
    const est = await navigator.storage.estimate();
    const quotaBytes = Number(est?.quota) || 0;
    const usageBytes = Number(est?.usage) || 0;
    if (quotaBytes <= 0) return 0;
    const budgetBytes = Math.min(Math.round(quotaBytes * 0.75), Math.max(192, Number(budgetMb) || 512) * 1024 * 1024);
    if (usageBytes < budgetBytes) return 0;

    const allMeta = await new Promise((resolve) => {
      try {
        const tx = db.transaction(metaStoreName, 'readonly');
        const req = tx.objectStore(metaStoreName).getAll();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
        req.onerror = () => resolve([]);
      } catch (_) {
        resolve([]);
      }
    });
    const victims = allMeta
      .filter((m) => m?.folderId && m.folderId !== activeFolderId && !m.pinned && m.status !== 'running')
      .sort((a, b) => Number(a.lastAccessedAt || a.lastSyncedAt || 0) - Number(b.lastAccessedAt || b.lastSyncedAt || 0));

    let evicted = 0;
    const maxEvict = Math.min(victims.length, Math.max(2, Math.ceil(victims.length * 0.25)));
    for (let i = 0; i < maxEvict; i += 1) {
      const fid = String(victims[i].folderId);
      await new Promise((resolve) => {
        try {
          const tx = db.transaction([leadsStoreName, metaStoreName], 'readwrite');
          const leadStore = tx.objectStore(leadsStoreName);
          const idx = leadStore.index('by_folder');
          const keyReq = idx.getAllKeys(fid);
          keyReq.onsuccess = () => {
            for (const k of keyReq.result || []) leadStore.delete(k);
          };
          tx.objectStore(metaStoreName).delete(fid);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch (_) {
          resolve();
        }
      });
      evicted += 1;
    }
    return evicted;
  } catch (_) {
    return 0;
  }
}
