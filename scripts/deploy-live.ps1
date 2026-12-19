param(
  [switch]$SkipBackend,
  [switch]$SkipFrontend,
  [switch]$SkipVerify
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

if (-not $SkipVerify) {
  Write-Host "`n[1/4] Running pre-deploy quality gates..." -ForegroundColor Cyan
  node scripts/check-lines.mjs; if ($LASTEXITCODE -ne 0) { exit 1 }
  node scripts/check-parity.mjs; if ($LASTEXITCODE -ne 0) { exit 1 }
  node scripts/check-theme-tokens.mjs; if ($LASTEXITCODE -ne 0) { exit 1 }
}

if (-not $SkipBackend) {
  Write-Host "`n[2/4] Packaging & deploying backend to SkyRainCloud (skyrain:/opt/scraper-api)..." -ForegroundColor Cyan
  $tarPath = Join-Path $env:TEMP 'scraper_live_backend.tar.gz'
  if (Test-Path $tarPath) { Remove-Item $tarPath -Force }
  tar --exclude='server/node_modules' --exclude='server/db' --exclude='server/data/*.json' --exclude='server/data/*.sqlite*' --exclude='__pycache__' -czf $tarPath server docker-compose.vps.yml Dockerfile.server Dockerfile.sidecar deploy/caddy
  if ($LASTEXITCODE -ne 0) { throw 'Failed to create backend tarball' }
  scp $tarPath skyrain:/tmp/scraper_live_backend.tar.gz
  if ($LASTEXITCODE -ne 0) { throw 'SCP upload to skyrain failed' }
  ssh skyrain "set -e; cd /opt/scraper-api; tar -xzf /tmp/scraper_live_backend.tar.gz; rm -f /tmp/scraper_live_backend.tar.gz; docker compose -f docker-compose.vps.yml up -d --build --remove-orphans; docker image prune -f; docker compose -f docker-compose.vps.yml ps"
  if ($LASTEXITCODE -ne 0) { throw 'Remote Docker rebuild failed' }
  Remove-Item $tarPath -Force -ErrorAction SilentlyContinue

  Write-Host "`n[3/4] Verifying live SkyRainCloud HTTPS health..." -ForegroundColor Cyan
  $healthy = $false
  for ($i = 1; $i -le 12; $i++) {
    try {
      $r = Invoke-WebRequest -UseBasicParsing -Uri 'https://144-79-192-109.sslip.io/health' -TimeoutSec 8
      if ($r.StatusCode -eq 200) {
        Write-Host "SkyRainCloud Healthy: $($r.Content)" -ForegroundColor Green
        $healthy = $true
        break
      }
    } catch {}
    Start-Sleep -Seconds 3
  }
  if (-not $healthy) { throw 'SkyRainCloud /health check failed after deploy' }
}

if (-not $SkipFrontend) {
  Write-Host "`n[4/4] Building & deploying Client + Master + Admin to Firebase Hosting..." -ForegroundColor Cyan
  npm run build --prefix client; if ($LASTEXITCODE -ne 0) { exit 1 }
  npm run build --prefix master; if ($LASTEXITCODE -ne 0) { exit 1 }
  npm run build --prefix admin; if ($LASTEXITCODE -ne 0) { exit 1 }
  firebase deploy --only hosting:client,hosting:master,hosting:admin
  if ($LASTEXITCODE -ne 0) { exit 1 }
}

Write-Host "`nALL LIVE DEPLOYMENTS VERIFIED & COMPLETE!" -ForegroundColor Green
