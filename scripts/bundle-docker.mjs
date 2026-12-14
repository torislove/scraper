#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const ROOT = process.cwd();
const args = new Set(process.argv.slice(2));
const exportTar = args.has('--tar');

const REQUIRED_FILES = [
  'docker-compose.yml',
  'docker-compose.sandbox.yaml',
  'Dockerfile.sidecar',
  'Dockerfile.server',
  'Dockerfile.client',
  'Dockerfile.master',
  'Dockerfile.admin',
  'server/package.json',
  'server/python/requirements.txt',
  'deploy/nginx/app.conf.template'
];

const IMAGES = [
  { name: 'scraper-sidecar:latest', dockerfile: 'Dockerfile.sidecar' },
  { name: 'scraper-server:latest', dockerfile: 'Dockerfile.server' },
  { name: 'scraper-client:latest', dockerfile: 'Dockerfile.client' },
  { name: 'scraper-master:latest', dockerfile: 'Dockerfile.master' },
  { name: 'scraper-admin:latest', dockerfile: 'Dockerfile.admin' }
];

function run(cmd, opts = {}) {
  console.log(`\n> ${cmd}`);
  return execSync(cmd, { cwd: ROOT, stdio: 'inherit', ...opts });
}

function main() {
  for (const rel of REQUIRED_FILES) {
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) {
      throw new Error(`Missing required Docker bundle file: ${rel}`);
    }
  }

  console.log('[bundle-docker] Checking Docker daemon...');
  execSync('docker info --format "{{.ServerVersion}} ({{.MemTotal}} bytes RAM)"', { cwd: ROOT, stdio: 'inherit' });

  console.log('[bundle-docker] Validating docker-compose.yml & docker-compose.sandbox.yaml...');
  run('docker compose -f docker-compose.yml config -q');
  run('docker compose -f docker-compose.sandbox.yaml config -q', {
    env: {
      ...process.env,
      ADMIN_VAULT_SYNC_URL: process.env.ADMIN_VAULT_SYNC_URL || 'https://api.scraper.co.in',
      MASTER_KEY: process.env.MASTER_KEY || 'validation-placeholder'
    }
  });

  console.log('[bundle-docker] Building all 5 Docker images cleanly...');
  run('docker compose -f docker-compose.yml build');

  if (exportTar) {
    const outDir = path.join(ROOT, 'dist-docker');
    fs.mkdirSync(outDir, { recursive: true });
    const bundlePath = path.join(outDir, 'scraper-all-images.tar');
    const tags = IMAGES.map((i) => i.name).join(' ');
    console.log(`[bundle-docker] Exporting combined image archive -> ${bundlePath}`);
    run(`docker save -o "${bundlePath}" ${tags}`);
  }

  console.log('\n[bundle-docker] Built images summary:');
  const tagFilter = IMAGES.map((i) => `--filter "reference=${i.name.split(':')[0]}"`).join(' ');
  run(`docker images ${tagFilter} --format "table {{.Repository}}\\t{{.Tag}}\\t{{.Size}}\\t{{.CreatedSince}}"`);
  console.log('\n[bundle-docker] ALL_DOCKER_IMAGES_READY');
}

main();
