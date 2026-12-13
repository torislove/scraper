import React from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowRight, CheckCircle2, Code2, Cpu, ShieldCheck, XCircle, Zap } from 'lucide-react';
import SingleScreenShell from '../ui/SingleScreenShell';
import LiquidButton from '../ui/LiquidButton';
import SeoHead from '../seo/SeoHead';
import { COMPARE_PAGES, PILLAR_PAGES, getComparePage, getPillarPage } from '../data/seoPages';

const MATRIX_ROWS = [
  ['Pricing Model', 'Pay-per-scrape from ₹299 / $9 (unlimited leads inside)', 'Per-lead or compute-unit billing + enrichment upsells'],
  ['Engine RAM Footprint', '~80 MB Zero-Chromium User-RAM Web Workers', '1.5–3.5 GB Headless Chromium / Extension tabs'],
  ['Geographic Coverage', 'All named wards, towns, mandals & spatial grid sectors', 'Often capped to top 20–120 map results per query'],
  ['Interrupted Sweeps', '100% free exact checkpoint resume (0 extra credits)', 'Re-billed or manual restart required'],
  ['Developer API', 'Only 3 bundled REST/SSE endpoints + HMAC webhooks', 'Complex Actor configs, polling scripts & proxy setup'],
  ['Contact Verification', 'Verified Mobiles, WhatsApp links, Emails, CSV/vCard & 15 CRMs', 'Extra credit charges for phone/email enrichment']
];

export default function ComparePage({ pillarSlug = '' }) {
  const { slug = '' } = useParams();
  const navigate = useNavigate();
  const pillar = pillarSlug ? getPillarPage(pillarSlug) : null;
  const compare = !pillar ? (getComparePage(slug) || COMPARE_PAGES[0]) : null;

  const title = pillar ? pillar.title : compare.title;
  const description = pillar ? pillar.description : compare.description;
  const path = pillar ? pillar.path : compare.path;

  return (
    <SingleScreenShell
      title={pillar ? pillar.headline : `Scraper vs ${compare.competitor}`}
      subtitle="Zero-Chromium ~80 MB User-RAM Engine · 5 Sovereign Markets"
      badge="Compare"
    >
      <SeoHead title={title} description={description} path={path} />

      <div className="max-w-5xl mx-auto py-4 space-y-6 ceramic-enter">
        <section className="ceramic-card-3d p-6 sm:p-8 space-y-4">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-full px-3 py-1">
            <Zap size={12} /> {pillar ? 'Flagship Capability' : `${compare.competitor} Alternative`}
          </span>
          <h1 className="text-2xl sm:text-4xl font-black text-slate-900 leading-tight">
            {pillar ? pillar.headline : `Why Teams Switch From ${compare.competitor} to Scraper`}
          </h1>
          <p className="text-sm sm:text-base text-slate-600 max-w-3xl leading-relaxed">
            {pillar ? pillar.summary : compare.scraperWin}
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <LiquidButton variant="primary" size="lg" iconRight={ArrowRight} onClick={() => navigate('/pricing')}>
              Start With 1-Scrape Pack (₹299 / $9)
            </LiquidButton>
            <LiquidButton variant="glass" size="lg" icon={Code2} onClick={() => navigate('/api-docs')}>
              Explore 3-API Developer Portal
            </LiquidButton>
          </div>
        </section>

        {compare && (
          <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="ceramic-card-3d p-5 space-y-2 border-rose-200/70">
              <div className="inline-flex items-center gap-1.5 text-xs font-extrabold text-rose-700">
                <XCircle size={15} /> Typical {compare.competitor} Friction
              </div>
              <p className="text-sm text-slate-700 leading-relaxed">{compare.competitorPain}</p>
            </div>
            <div className="ceramic-card-3d p-5 space-y-2 border-emerald-200/80">
              <div className="inline-flex items-center gap-1.5 text-xs font-extrabold text-emerald-700">
                <CheckCircle2 size={15} /> Scraper Advantage
              </div>
              <p className="text-sm text-slate-700 leading-relaxed">{compare.scraperWin}</p>
            </div>
          </section>
        )}

        <section className="ceramic-card-3d p-5 sm:p-6 overflow-x-auto">
          <h2 className="text-base font-extrabold text-slate-900 mb-3 inline-flex items-center gap-2">
            <Cpu size={16} className="text-sky-600" /> Side-by-Side Architecture Comparison
          </h2>
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2.5 pr-4 font-bold">Capability</th>
                <th className="py-2.5 pr-4 font-extrabold text-emerald-700">Scraper (scraper.co.in)</th>
                <th className="py-2.5 font-bold">{compare ? compare.competitor : 'Legacy Cloud Scrapers'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/70">
              {MATRIX_ROWS.map(([cap, ours, theirs]) => (
                <tr key={cap}>
                  <td className="py-3 pr-4 font-bold text-slate-900">{cap}</td>
                  <td className="py-3 pr-4 font-semibold text-slate-800">{ours}</td>
                  <td className="py-3 text-slate-500">{theirs}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="ceramic-card-3d p-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-700">
            <ShieldCheck size={16} className="text-emerald-600" />
            Explore more comparisons &amp; solutions:
          </div>
          <div className="flex flex-wrap gap-2">
            {[...COMPARE_PAGES, ...PILLAR_PAGES].map((p) => (
              <Link
                key={p.path}
                to={p.path}
                className="text-xs font-bold px-3 py-1.5 rounded-full border border-slate-200 bg-white hover:border-sky-400 text-slate-700"
              >
                {p.competitor ? `vs ${p.competitor}` : p.headline.split('—')[0].trim()}
              </Link>
            ))}
          </div>
        </section>
      </div>
    </SingleScreenShell>
  );
}
