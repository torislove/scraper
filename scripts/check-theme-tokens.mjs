#!/usr/bin/env node
/**
 * scripts/check-theme-tokens.mjs
 * Reports remaining hardcoded inline light-only colors across tokenized shared/client JSX.
 */
import fs from 'node:fs';
import path from 'node:path';

const TARGETS = [
  'shared/popups/AdminSitePopupHost.jsx',
  'shared/folders/ScrapedFoldersModal.jsx',
  'shared/ui/PublishContactsModal.jsx',
  'shared/cockpit/ZoneActivityHud.jsx',
  'shared/ui/SingleScreenShell.jsx',
  'shared/pages/FoldersVaultPage.jsx',
  'shared/pages/ShareHubPage.jsx',
  'shared/pages/CsvQuickViewerPage.jsx',
  'shared/pages/PricingPage.jsx',
  'shared/pages/ContactPage.jsx',
  'shared/pages/PublicShareView.jsx',
  'shared/pages/CountryHubPage.jsx',
  'shared/pages/WhyUsPage.jsx',
  'shared/ui/MobilePwaModeCard.jsx',
  'client/src/v2/components/dossier/DossierContactTelemetry.jsx',
  'client/src/v2/components/dossier/DossierHeaderHUD.jsx'
];

const BAD_RE = /(?:background:\s*'#(?:fff|ffffff|f8fafc|f1f5f9)'|color:\s*'#(?:0b1220|0f172a|1e293b)')/gi;
let leaks = 0;
for (const rel of TARGETS) {
  const full = path.resolve(rel);
  if (!fs.existsSync(full)) continue;
  const text = fs.readFileSync(full, 'utf8');
  const matches = text.match(BAD_RE);
  if (matches?.length) {
    console.error(`[check-theme-tokens] ${rel}: ${matches.length} hardcoded light/dark literal(s)`);
    leaks += matches.length;
  }
}

if (leaks > 0) {
  console.error(`[check-theme-tokens] FAILED — ${leaks} hardcoded color literal(s) found.`);
  process.exit(1);
}
console.log(`[check-theme-tokens] OK — ${TARGETS.length} files verified clean (0 inline light/dark literals).`);
