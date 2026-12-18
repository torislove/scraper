/**
 * shared/utils/hardwareProfile.js
 * Identifies user CPU cores, device RAM, GPU (WebGL/WebGPU), and network hints
 * to scale User-RAM Web Worker lanes, dedupe cache, ingest batching, and UI rendering
 * across both deployed Mobile/Desktop browsers and localhost :5055 compute engines.
 */

let cachedGpu = null;

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

export function probeGpuCapabilities() {
  if (cachedGpu) return cachedGpu;
  const fallback = { tier: 'mid_integrated', renderer: 'unknown', vendor: 'unknown', webgpuSupported: false };
  if (typeof document === 'undefined') return fallback;

  const webgpuSupported = typeof navigator !== 'undefined' && 'gpu' in navigator;
  let renderer = 'unknown';
  let vendor = 'unknown';
  let tier = 'mid_integrated';

  try {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const gl = canvas.getContext('webgl2', { powerPreference: 'high-performance' })
      || canvas.getContext('webgl', { powerPreference: 'high-performance' })
      || canvas.getContext('experimental-webgl');

    if (!gl) {
      tier = 'low_software';
    } else {
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      if (dbg) {
        vendor = String(gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) || 'unknown');
        renderer = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || 'unknown');
      } else {
        vendor = String(gl.getParameter(gl.VENDOR) || 'unknown');
        renderer = String(gl.getParameter(gl.RENDERER) || 'unknown');
      }
      if (/swiftshader|llvmpipe|softpipe|software|basic\s*render|microsoft\s*basic/i.test(renderer)) {
        tier = 'low_software';
      } else if (/nvidia|rtx|gtx|quadro|radeon\s*rx|radeon\s*pro|apple\s*m[1-9]|apple\s*gpu|arc\s*a\d/i.test(renderer)) {
        tier = 'high_discrete';
      } else {
        tier = 'mid_integrated';
      }
      try { gl.getExtension('WEBGL_lose_context')?.loseContext(); } catch (_) {}
    }
  } catch (_) {
    tier = 'mid_integrated';
  }

  cachedGpu = { tier, renderer: renderer.slice(0, 120), vendor: vendor.slice(0, 80), webgpuSupported };
  try {
    document.documentElement?.setAttribute('data-gpu-tier', tier);
  } catch (_) {}
  return cachedGpu;
}

export function resolveUserHardwareProfile({
  localEngineAvailable = false,
  policyMaxLanes = 0
} = {}) {
  const nav = typeof navigator !== 'undefined' ? navigator : {};
  const ua = String(nav.userAgent || '');
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  const cpuCores = clamp(Number(nav.hardwareConcurrency) || 4, 1, 64);
  const defaultRam = isMobile ? 4 : 8;
  const ramGb = clamp(Number(nav.deviceMemory) || defaultRam, 0.5, 64);
  const conn = nav.connection || nav.mozConnection || nav.webkitConnection || {};
  const saveData = Boolean(conn.saveData);
  const downlinkMbps = Number(conn.downlink) > 0 ? Number(conn.downlink) : 10;
  const gpu = probeGpuCapabilities();

  let tier = 'desktop_std';
  if (isMobile) {
    tier = (ramGb <= 2 || saveData || cpuCores <= 2) ? 'mobile_low' : 'mobile_pro';
  } else if (ramGb >= 8 || cpuCores >= 8 || gpu.tier === 'high_discrete') {
    tier = 'desktop_ultra';
  }

  const planCap = Number(policyMaxLanes) > 0 ? clamp(Number(policyMaxLanes), 1, 32) : (tier === 'desktop_ultra' ? 24 : 14);

  let rawLanes;
  if (localEngineAvailable) {
    if (tier === 'mobile_low') rawLanes = 3;
    else if (tier === 'mobile_pro') rawLanes = clamp(cpuCores, 4, 6);
    else if (tier === 'desktop_std') rawLanes = clamp(cpuCores, 6, 12);
    else rawLanes = clamp(Math.max(12, cpuCores), 10, 20);
  } else if (tier === 'mobile_low') {
    rawLanes = saveData ? 2 : 3;
  } else if (tier === 'mobile_pro') {
    rawLanes = clamp(Math.min(6, cpuCores), 4, 6);
  } else if (tier === 'desktop_std') {
    rawLanes = clamp(cpuCores, 6, 12);
  } else {
    rawLanes = clamp(Math.max(12, cpuCores), 10, 20);
  }

  const lanes = localEngineAvailable ? rawLanes : Math.min(planCap, rawLanes);

  // Allocate AT LEAST 25% of detected device RAM across active JS window + Worker pool + IndexedDB vault.
  // Note: Chromium caps navigator.deviceMemory at 8 GB, so high-core desktops (>=12 threads) scale up cleanly.
  const effectiveRamGb = (!isMobile && ramGb >= 8 && cpuCores >= 12) ? Math.max(ramGb, 16) : ramGb;
  const min25PercentMb = Math.round(effectiveRamGb * 1024 * 0.25);
  const ramBudgetPercent = 25;
  const userRamBudgetMb = Math.max(256, min25PercentMb);
  const jsHeapWindowMb = isMobile
    ? (tier === 'mobile_low' ? Math.min(128, Math.round(userRamBudgetMb * 0.25)) : Math.min(256, Math.round(userRamBudgetMb * 0.25)))
    : Math.min(1024, Math.round(userRamBudgetMb * 0.25));
  const idbCacheBudgetMb = Math.max(192, userRamBudgetMb - jsHeapWindowMb);

  const workerPoolSize = tier === 'mobile_low'
    ? 1
    : (tier === 'mobile_pro' ? 2 : (tier === 'desktop_std' ? clamp(cpuCores - 1, 2, 3) : clamp(cpuCores - 1, 2, 6)));
  const idbBatchSize = tier === 'mobile_low' ? 250 : (tier === 'desktop_ultra' ? 1000 : 500);
  const activeMemoryWindow = tier === 'mobile_low'
    ? 1500
    : (tier === 'mobile_pro' ? 4000 : (tier === 'desktop_std' ? 8000 : 16000));

  const seenMax = tier === 'mobile_low' ? 60000 : tier === 'mobile_pro' ? 200000 : tier === 'desktop_std' ? 500000 : 1200000;
  const ingestBatchSize = (tier === 'mobile_low' || saveData || downlinkMbps < 2) ? 50 : 100;
  const uiFlushMs = (tier === 'mobile_low' || gpu.tier === 'low_software') ? 220 : tier === 'mobile_pro' ? 130 : tier === 'desktop_std' ? 90 : 50;

  return {
    tier,
    isMobile,
    cpuCores,
    ramGb: effectiveRamGb,
    ramBudgetPercent,
    userRamBudgetMb,
    jsHeapWindowMb,
    idbCacheBudgetMb,
    workerPoolSize,
    idbBatchSize,
    activeMemoryWindow,
    saveData,
    downlinkMbps,
    gpu,
    lanes,
    seenMax,
    ingestBatchSize,
    uiFlushMs,
    localEngineAvailable: Boolean(localEngineAvailable)
  };
}

export async function probeBrowserStorageQuota() {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      const quotaMb = Math.round((Number(est?.quota) || 0) / (1024 * 1024));
      const usageMb = Math.round((Number(est?.usage) || 0) / (1024 * 1024));
      return { quotaMb, usageMb, quotaGb: Math.round((quotaMb / 1024) * 10) / 10 };
    }
  } catch (_) {}
  return { quotaMb: 2048, usageMb: 0, quotaGb: 2.0 };
}
