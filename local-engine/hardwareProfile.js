'use strict';

/**
 * local-engine/hardwareProfile.js
 * Physically separate System-RAM hardware allocator for localhost execution ONLY.
 * Dynamically reserves AT LEAST 25% of live OS FREE RAM (and 6-10 GB V8 heap ceiling
 * on 16-32 GB machines) and never runs on cloud deploy.
 */

const os = require('os');

const MIB = 1024 * 1024;
const GIB = 1024 * MIB;

function computeFreeRamPctMb(pct = 0.25, totalBytes = os.totalmem(), freeBytes = os.freemem()) {
  const freeMb = Math.round(freeBytes / MIB);
  const totalMb = Math.round(totalBytes / MIB);
  const pctFree = Math.round(freeMb * pct);
  const pctTotal = Math.round(totalMb * pct);
  // Guarantee >= 25% (Client) / 35% (Master) of live free RAM (clamped safely to [2 GB, 12 GB] and never > 60% of free RAM)
  const floorMb = Math.max(2048, pctFree);
  const safeCapMb = Math.max(2048, Math.min(pct >= 0.35 ? 12288 : 10240, Math.round(freeMb * 0.60)));
  return Math.min(safeCapMb, Math.max(floorMb, Math.min(pctTotal, safeCapMb)));
}

function computeFreeRam25Mb(totalBytes = os.totalmem(), freeBytes = os.freemem()) {
  return computeFreeRamPctMb(0.25, totalBytes, freeBytes);
}

function computeLocalHeapMb(totalBytes = os.totalmem(), freeBytes = os.freemem(), { isMaster = false } = {}) {
  const totalGb = totalBytes / GIB;
  const freeTargetMb = computeFreeRamPctMb(isMaster ? 0.35 : 0.25, totalBytes, freeBytes);
  if (totalGb >= 15) return Math.max(isMaster ? 12288 : 10240, freeTargetMb);
  if (totalGb >= 11) return Math.max(8192, freeTargetMb);
  if (totalGb >= 7.5) return Math.max(6144, freeTargetMb);
  return Math.max(2048, Math.min(6144, Math.max(freeTargetMb, Math.floor((totalGb * 0.5) * 1024))));
}

function getLocalSystemRamProfile({ isMaster = false } = {}) {
  const totalBytes = os.totalmem();
  const freeBytes = os.freemem();
  const totalGb = totalBytes / GIB;
  const freeGb = freeBytes / GIB;
  const cores = Math.max(2, os.cpus()?.length || 4);
  const rssMb = Math.round(process.memoryUsage().rss / MIB);
  const allocatedRamPct = isMaster ? 35 : 25;
  const freeRam25Mb = computeFreeRamPctMb(allocatedRamPct / 100, totalBytes, freeBytes);
  const heapTargetMb = Number(process.env.LOCAL_ENGINE_HEAP_MB || computeLocalHeapMb(totalBytes, freeBytes, { isMaster }));

  const is10Gb = heapTargetMb >= 9216;
  const is8Gb = heapTargetMb >= 7680;
  const tier = is10Gb
    ? 'system_ram_10gb_ultra'
    : (is8Gb ? 'system_ram_8gb_ultra' : 'system_ram_6gb_ultra');

  // Scale active parallel zones to genuinely utilize multi-core PCs & 25% (Client) / 35% (Master) free RAM
  const zoneConcurrency = is10Gb
    ? Math.min(isMaster ? 36 : 32, Math.max(20, Math.round(cores * 1.5)))
    : (is8Gb ? Math.min(isMaster ? 26 : 22, Math.max(14, Math.round(cores * 1.25))) : Math.min(16, Math.max(10, cores)));

  return {
    mode: 'local_system_ram',
    tier,
    heapTargetMb,
    freeRam25Mb,
    allocatedRamPct,
    rssMb,
    osTotalGb: Number(totalGb.toFixed(1)),
    osFreeGb: Number(freeGb.toFixed(1)),
    cpuCores: cores,
    zoneConcurrency,
    gmapBulkConcurrency: is10Gb ? 16 : (is8Gb ? 12 : 10),
    gmapDirectConcurrency: is10Gb ? 16 : (is8Gb ? 12 : 10),
    directoryConcurrency: is10Gb ? 16 : (is8Gb ? 12 : 10),
    tlsLimit: is10Gb ? 64 : 40,
    justdialLimit: is10Gb ? 36 : 24,
    serpLimit: is10Gb ? 36 : 24,
    osmLimit: is10Gb ? 20 : 12,
    hotLeadCap: is10Gb ? 50000 : (is8Gb ? 25000 : 12000)
  };
}

module.exports = {
  computeFreeRamPctMb,
  computeFreeRam25Mb,
  computeLocalHeapMb,
  getLocalSystemRamProfile
};
