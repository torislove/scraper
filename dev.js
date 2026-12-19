const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { freePort, freePorts, isPortListening } = require('./scripts/free-port');

const root = __dirname;
const children = [];
let shuttingDown = false;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function checkHealth(url = 'http://127.0.0.1:5002/api/health', timeoutMs = 1500) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

function getJson(url, timeoutMs = 1200) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      let buf = '';
      res.on('data', (c) => { buf += c; });
      res.on('end', () => {
        try { resolve(JSON.parse(buf)); } catch (e) { reject(e); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
  });
}

// Step 4: wait for the local-engine startup probe to land at /health.
async function pollEngineHealth(port, timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (shuttingDown) return null;
    try {
      const data = await getJson(`http://127.0.0.1:${port}/health`);
      if (data && data.engines) return data.engines;
    } catch (_) { /* worker still booting */ }
    await wait(400);
  }
  return null;
}

async function waitForHealth(timeoutMs = 35000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (shuttingDown) return false;
    if (await checkHealth()) return true;
    await wait(400);
  }
  return false;
}

async function waitForPort(port, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (shuttingDown) return false;
    if (await isPortListening(port, 300)) return true;
    await wait(300);
  }
  return false;
}

const os = require('os');
const UV_POOL = String(Math.min(16, Math.max(4, (os.cpus()?.length || 4))));

function startNode(name, cwd, args, autoRestart = true, portToEnsure = null, extraEnv = {}) {
  const launch = async () => {
    if (shuttingDown) return null;
    if (portToEnsure) {
      try { await freePort(portToEnsure); } catch (_) {}
    }
    if (shuttingDown) return null;
    const child = spawn(process.execPath, args, {
      cwd,
      stdio: 'inherit',
      shell: false,
      windowsHide: true,
      env: { ...process.env, FORCE_COLOR: '1', UV_THREADPOOL_SIZE: UV_POOL, ...extraEnv }
    });

    child.on('exit', (code, signal) => {
      if (shuttingDown) return;
      if (signal) {
        console.log(`[${name}] stopped with signal ${signal}`);
      } else if (code !== 0) {
        console.log(`[${name}] exited with code ${code}`);
      }
      if (autoRestart && !shuttingDown) {
        setTimeout(async () => {
          if (shuttingDown) return;
          if (portToEnsure && (await isPortListening(portToEnsure, 300).catch(() => false))) {
            console.log(`[dev.js] Port ${portToEnsure} (${name}) is now handled by another dev process; yielding gracefully.`);
            return;
          }
          console.log(`[dev.js] Restarting ${name}...`);
          launch();
        }, 1200);
      }
    });

    children.push(child);
    return child;
  };
  return launch();
}

const sidecarChildren = new Map();
const sidecarGens = new Map();
let chosenPython = null;

function resolvePythonExecutable() {
  if (chosenPython) return chosenPython;
  const pyCandidates = process.platform === 'win32'
    ? [
        { cmd: path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python', 'Python311', 'python.exe'), args: [] },
        { cmd: 'py', args: ['-3.11'] },
        { cmd: 'py', args: ['-3'] },
        { cmd: 'python', args: [] }
      ]
    : [{ cmd: 'python3', args: [] }, { cmd: 'python', args: [] }];

  let chosen = pyCandidates[pyCandidates.length - 1];
  for (const cand of pyCandidates) {
    try {
      if (cand.cmd.includes(path.sep) && !fs.existsSync(cand.cmd)) continue;
      execFileSync(cand.cmd, [...cand.args, '-c', 'import primp, curl_cffi'], { stdio: 'ignore', windowsHide: true, timeout: 4000 });
      chosen = cand;
      break;
    } catch (_) {}
  }
  chosenPython = chosen;
  return chosen;
}

function startPythonTlsSidecar(port = 5003, roleLabel = 'scrape') {
  const scriptPath = path.join(root, 'server', 'python', 'tls_engine.py');
  if (!fs.existsSync(scriptPath)) return;
  const myGen = (sidecarGens.get(port) || 0) + 1;
  sidecarGens.set(port, myGen);
  const chosen = resolvePythonExecutable();

  const trySpawn = (cmd, baseArgs, fallbackCmd = null) => {
    if (shuttingDown || myGen !== sidecarGens.get(port)) return;
    const prev = sidecarChildren.get(port);
    if (prev && prev.exitCode === null && !prev.killed) return;
    const hostRamGb = os.totalmem() / (1024 * 1024 * 1024);
    const sidecarWorkers = roleLabel === 'enrich'
      ? (hostRamGb >= 12 ? '8' : '4')
      : (hostRamGb >= 12 ? '8' : (hostRamGb >= 7.5 ? '6' : '3'));
    const sidecarSlots = hostRamGb >= 12 ? '64' : (hostRamGb >= 7.5 ? '32' : '16');
    const child = spawn(cmd, [...baseArgs, scriptPath, String(port)], {
      cwd: root,
      stdio: 'inherit',
      shell: false,
      windowsHide: true,
      env: { ...process.env, RUST_LOG: 'error,h2=off', TLS_BATCH_WORKERS: sidecarWorkers, TLS_POST_SLOTS: sidecarSlots }
    });
    sidecarChildren.set(port, child);
    child.on('error', () => {
      if (sidecarChildren.get(port) === child) sidecarChildren.delete(port);
      if (myGen !== sidecarGens.get(port)) return;
      if (fallbackCmd && !shuttingDown) {
        trySpawn(fallbackCmd.cmd, fallbackCmd.args, null);
      } else {
        console.warn(`[dev.js] Python TLS Sidecar :${port} not started.`);
      }
    });
    child.on('exit', (code) => {
      if (sidecarChildren.get(port) === child) sidecarChildren.delete(port);
      if (shuttingDown || code === 0 || myGen !== sidecarGens.get(port)) return;
      console.log(`[tls-sidecar:${port}] exited (${code}); restarting in 2s...`);
      setTimeout(() => {
        if (!shuttingDown && myGen === sidecarGens.get(port) && !sidecarChildren.has(port)) {
          trySpawn(cmd, baseArgs, null);
        }
      }, 2000).unref?.();
    });
    children.push(child);
  };
  console.log(`[dev.js] Starting Python TLS Sidecar (${roleLabel}) :${port} via ${chosen.cmd} ${chosen.args.join(' ')}`);
  trySpawn(chosen.cmd, chosen.args, { cmd: 'python', args: [] });
}

function killChildTree(child) {
  if (!child || child.exitCode !== null || child.killed) return;
  const pid = child.pid;
  if (!pid) return;
  if (process.platform === 'win32') {
    try {
      execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true
      });
      return;
    } catch (e) {
      /* process already gone */
    }
  }
  try {
    child.kill('SIGTERM');
  } catch (e) {}
}

function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n[dev.js] Shutting down all services (${signal})...`);
  for (const child of children) {
    killChildTree(child);
  }
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
if (process.platform === 'win32') {
  process.on('SIGBREAK', () => shutdown('SIGBREAK'));
}

async function main() {
  const skipMaster = process.argv.includes('--no-master') || process.argv.includes('--client-only');
  const skipAdmin = process.argv.includes('--no-admin');
  const totalRamGb = os.totalmem() / (1024 * 1024 * 1024);
  const freeRamGb = os.freemem() / (1024 * 1024 * 1024);
  const scrapeSidecarPorts = totalRamGb >= 12 ? [5003, 5005, 5007] : (totalRamGb >= 7.5 ? [5003, 5005] : [5003]);
  const enrichSidecarPort = totalRamGb >= 7.5 ? 5006 : null;
  const ports = [5002, ...scrapeSidecarPorts, ...(enrichSidecarPort ? [enrichSidecarPort] : []), 5055, 5173];
  if (!skipMaster) ports.push(5174);
  if (!skipAdmin) ports.push(5175);

  await freePorts(ports);
  if (shuttingDown) return;

  for (const sp of scrapeSidecarPorts) startPythonTlsSidecar(sp, 'scrape');
  if (enrichSidecarPort) startPythonTlsSidecar(enrichSidecarPort, 'enrich');
  const sidecarPoolEnv = {
    TLS_SIDECAR_URL: `http://127.0.0.1:${scrapeSidecarPorts[0]}`,
    TLS_SIDECAR_URLS: scrapeSidecarPorts.map((p) => `http://127.0.0.1:${p}`).join(','),
    ...(enrichSidecarPort ? { TLS_ENRICH_SIDECAR_URL: `http://127.0.0.1:${enrichSidecarPort}` } : {})
  };

  const safeHeapMb = totalRamGb <= 4.5
    ? 1024
    : (totalRamGb >= 24 && freeRamGb >= 4.0
      ? 10240
      : (totalRamGb >= 14 && freeRamGb >= 5.0
        ? 8192
        : 6144));
  const localTurboEnv = totalRamGb >= 7.5
    ? { LOCAL_TURBO_RAM: '1', LOCAL_TURBO_HEAP_MB: String(safeHeapMb) }
    : {};
  const serverHeapMb = totalRamGb >= 14 ? Math.min(8192, Math.max(2048, Math.round(freeRamGb * 1024 * 0.25))) : (totalRamGb >= 7.5 ? 2048 : 512);
  console.log(`[dev.js] Starting Backend Engine on http://localhost:5002 (V8 Heap Cap: ${serverHeapMb}MB, 25% Free-RAM Adaptive, Sidecars: ${scrapeSidecarPorts.length} scrape${enrichSidecarPort ? ' + 1 enrich' : ''}) ...`);
  startNode('server', path.join(root, 'server'), ['--expose-gc', `--max-old-space-size=${serverHeapMb}`, 'index.js'], true, 5002, { NO_AUTOSPAWN_SIDECAR: '1', MEMORY_LIMIT_MB: String(serverHeapMb), LOCAL_TURBO_RAM: totalRamGb >= 7.5 ? '1' : '0', LOCAL_TURBO_HEAP_MB: String(serverHeapMb), ...sidecarPoolEnv });

  const localEngineEntry = path.join(root, 'local-engine', 'index.js');
  if (fs.existsSync(localEngineEntry) && !process.argv.includes('--no-local-engine')) {
    console.log(`[dev.js] Starting Isolated System-RAM Engine on http://127.0.0.1:5055 (${(safeHeapMb / 1024).toFixed(0)}GB Heap) ...`);
    startNode('local-engine', root, ['--expose-gc', `--max-old-space-size=${safeHeapMb}`, localEngineEntry], true, 5055, { ...localTurboEnv, ...sidecarPoolEnv, LOCAL_ENGINE_PORT: '5055', LOCAL_ENGINE_HEAP_MB: String(safeHeapMb) });
  }

  const backendUp = await waitForHealth(35000);
  if (shuttingDown) return;
  if (!backendUp) {
    console.warn('[dev.js] Backend health check timed out after 35s; starting frontends anyway...');
  }

  const clientVite = path.join(root, 'client', 'node_modules', 'vite', 'bin', 'vite.js');
  const masterVite = path.join(root, 'master', 'node_modules', 'vite', 'bin', 'vite.js');
  const adminVite = path.join(root, 'admin', 'node_modules', 'vite', 'bin', 'vite.js');

  console.log('[dev.js] Starting Client Scraper on http://localhost:5173 ...');
  startNode('client', path.join(root, 'client'), [clientVite], true, 5173);

  if (!skipMaster) {
    console.log('[dev.js] Starting Master Scraper (5 Sovereign + Admin) on http://localhost:5174 ...');
    startNode('master', path.join(root, 'master'), [masterVite], true, 5174);
  }

  if (!skipAdmin) {
    console.log('[dev.js] Starting Admin Panel on http://localhost:5175 ...');
    startNode('admin', path.join(root, 'admin'), [adminVite], true, 5175);
  }

  await waitForPort(5173, 20000);
  if (!skipMaster) await waitForPort(5174, 20000);
  if (!skipAdmin) await waitForPort(5175, 20000);
  if (shuttingDown) return;

  // Step 4: surface the local-engine's startup engine self-test.
  if (!process.argv.includes('--no-local-engine')) {
    const engines = await pollEngineHealth(5055);
    if (engines) {
      const line = Object.entries(engines)
        .map(([name, r]) => `${name}=${r.status}`)
        .join('  ');
      console.log(`[dev.js] Local-engine self-test: ${line}`);
    }
  }

  // Watchdog: keep all Python TLS Sidecars alive
  const sidecarMisses = new Map();
  setInterval(async () => {
    if (shuttingDown) return;
    const allSidecars = [
      ...scrapeSidecarPorts.map((p) => ({ port: p, role: 'scrape' })),
      ...(enrichSidecarPort ? [{ port: enrichSidecarPort, role: 'enrich' }] : [])
    ];
    for (const sc of allSidecars) {
      const healthy = await checkHealth(`http://127.0.0.1:${sc.port}/health`, 2500);
      if (healthy) {
        sidecarMisses.set(sc.port, 0);
        continue;
      }
      const m = (sidecarMisses.get(sc.port) || 0) + 1;
      sidecarMisses.set(sc.port, m);
      if (m >= 2) {
        sidecarMisses.set(sc.port, 0);
        console.warn(`[dev.js] TLS Sidecar :${sc.port} (${sc.role}) unresponsive; recycling...`);
        const ch = sidecarChildren.get(sc.port);
        if (ch) { killChildTree(ch); sidecarChildren.delete(sc.port); }
        try { await freePorts([sc.port]); } catch (_) {}
        if (!shuttingDown) startPythonTlsSidecar(sc.port, sc.role);
      }
    }
  }, 15000).unref();

  console.log('');
  console.log('┌──────────────────────────────────────────────────────────┐');
  console.log('│  Scraper.co.in — All Services Connected & Ready          │');
  console.log('├──────────────────────────────────────────────────────────┤');
  console.log('│  Backend Engine : http://localhost:5002/api/health       │');
  console.log('│  TLS Sidecar    : http://127.0.0.1:5003/health           │');
  console.log('│  Live Dashboard : http://127.0.0.1:5055/status          │');
  console.log('│  Client Scraper : http://localhost:5173/command          │');
  if (!skipMaster) {
    console.log('│  Master Scraper : http://localhost:5174/command (5 Sov.) │');
  }
  if (!skipAdmin) {
    console.log('│  Admin Panel    : http://localhost:5175/                 │');
  }
  console.log('│  Press Ctrl+C to cleanly stop all processes.             │');
  console.log('└──────────────────────────────────────────────────────────┘');
  console.log('');
}

main().catch((err) => {
  console.error('[dev.js] Launcher error:', err);
  shutdown('ERROR');
});
