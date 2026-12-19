#!/usr/bin/env node
'use strict';

/**
 * server/devStart.js
 * Clean foreground dev starter for `cd server && npm start`.
 *
 * In non-production local dev, frees only stale processes on server ports (5002 / 5003)
 * without killing companion Vite frontends (:5173/:5174/:5175), then spawns `index.js`
 * with hardware-adaptive V8 memory flags in the foreground.
 */

const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const isProd = process.env.NODE_ENV === 'production'
  || Boolean(process.env.RAILWAY_ENVIRONMENT)
  || Boolean(process.env.DOCKER);

if (isProd) {
  require('./index.js');
} else {
  (async () => {
    const port = Number(process.env.PORT || 5002);
    try {
      const { freePort } = require('../scripts/free-port');
      await freePort(port);
      if (port === 5002) {
        await freePort(Number(process.env.TLS_SIDECAR_PORT || 5003));
      }
    } catch (_) {
      /* scripts/free-port.js optional when server is packaged standalone */
    }

    const totalRamGb = os.totalmem() / (1024 * 1024 * 1024);
    const safeHeapMb = totalRamGb <= 4.5 ? 768 : (totalRamGb <= 10.5 ? 1536 : (totalRamGb <= 22 ? 2048 : 2560));

    const child = spawn(
      process.execPath,
      ['--expose-gc', `--max-old-space-size=${safeHeapMb}`, path.join(__dirname, 'index.js')],
      {
        cwd: __dirname,
        stdio: 'inherit',
        shell: false,
        windowsHide: true,
        env: { ...process.env, FORCE_COLOR: '1' }
      }
    );

    const forward = (sig) => {
      try { child.kill(sig); } catch (_) {}
    };
    process.on('SIGINT', () => forward('SIGINT'));
    process.on('SIGTERM', () => forward('SIGTERM'));

    child.on('exit', (code) => {
      process.exit(typeof code === 'number' ? code : 0);
    });
  })().catch((err) => {
    console.error('[server/devStart] Failed to start server:', err?.message || err);
    process.exit(1);
  });
}
