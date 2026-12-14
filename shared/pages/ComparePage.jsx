import React from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowRight, CheckCircle2, Code2, Cpu, HelpCircle, PhoneCall, ShieldCheck, XCircle, Zap } from 'lucide-react';
import SingleScreenShell from '../ui/SingleScreenShell';
import LiquidButton from '../ui/LiquidButton';
import SeoHead from '../seo/SeoHead';
import { COMPARE_PAGES, PILLAR_PAGES, USE_CASE_PAGES, getComparePage, getPillarPage, getUseCasePage } from '../data/seoPages';
import OutscraperCostCalculator from '../components/OutscraperCostCalculator';

const DEFAULT_MATRIX = [
  ['Pricing Model', '1 Free Client + 1 Free Master · From ₹299 / $9 (unlimited leads)', 'Per-lead or compute-unit billing + enrichment upsells'],
  ['Engine RAM Footprint', '~80 MB Zero-Chromium User-RAM Web Workers', '1.8–3.4 GB Headless Chromium / Extension tabs'],
  ['Geographic Coverage', 'All named wards, towns, mandals, ZIP & postcode zones', 'Often capped to top 20–120 map results per query'],
  ['Interrupted Sweeps', '100% free exact checkpoint resume (0 extra credits)', 'Re-billed or manual restart required'],
  ['Developer API', 'Only 3 bundled REST/SSE endpoints + HMAC webhooks', 'Complex Actor configs, polling scripts & proxy setup'],
  ['Contact Verification', 'Verified Mobiles, WhatsApp links, Emails, CSV/vCard & 15 CRMs', 'Extra credit charges for phone/email enrichment']
];

export default function ComparePage({ pillarSlug = '' }) {
  const { slug = '', useCaseSlug = '' } = useParams();
  const navigate = useNavigate();
  const pillar = pillarSlug ? getPillarPage(pillarSlug) : null;
  const useCase = !pillar && useCaseSlug ? (getUseCasePage(useCaseSlug) || USE_CASE_PAGES[0]) : null;
  const activeFeature = pillar || useCase;
  const compare = !activeFeature ? (getComparePage(slug) || COMPARE_PAGES[0]) : null;

  const title = activeFeature ? activeFeature.title : compare.title;
  const description = activeFeature ? activeFeature.description : compare.description;
  const path = activeFeature ? activeFeature.path : compare.path;
  const faqs = activeFeature ? activeFeature.faqs : compare.faqs;
  const matrixRows = compare?.matrixRows || DEFAULT_MATRIX;
  const breadcrumbs = pillar
    ? [{ name: 'Scraper', path: '/' }, { name: pillar.headline, path }]
    : useCase
      ? [{ name: 'Scraper', path: '/' }, { name: 'Use Cases', path: '/why-us' }, { name: useCase.audience, path }]
      : [{ name: 'Scraper', path: '/' }, { name: 'Compare', path: '/why-us' }, { name: `${compare.competitor} Alternative`, path }];

  return (
    <SingleScreenShell
      title={activeFeature ? activeFeature.headline : `Scraper vs ${compare.competitor}`}
      subtitle="Zero-Chromium ~80 MB User-RAM Engine · 5 Sovereign Markets"
      badge={pillar ? 'Pillar Guide' : useCase ? useCase.audience : 'Compare'}
    >
      <SeoHead title={title} description={description} path={path} faqs={faqs} breadcrumbs={breadcrumbs} />

      <div className="max-w-5xl mx-auto py-4 space-y-6 ceramic-enter">
        <section className="ceramic-card-3d p-6 sm:p-8 space-y-4">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-full px-3 py-1">
            <Zap size={12} /> {pillar ? 'Flagship Capability' : useCase ? `Use Case · ${useCase.audience}` : `${compare.competitor} Alternative`}
          </span>
          <h1 className="text-2xl sm:text-4xl font-black text-slate-900 leading-tight">
            {activeFeature ? activeFeature.headline : `Why Teams Switch From ${compare.competitor} to Scraper`}
          </h1>
          <p className="text-sm sm:text-base text-slate-600 max-w-3xl leading-relaxed">
            {activeFeature ? activeFeature.summary : compare.scraperWin}
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <LiquidButton variant="primary" size="lg" iconRight={ArrowRight} onClick={() => navigate('/signup')}>
              Start 1 Free Scrape
            </LiquidButton>
            <LiquidButton variant="glass" size="lg" icon={PhoneCall} onClick={() => navigate('/contact')}>
              Contact Sales / Custom City Scrape
            </LiquidButton>
            <LiquidButton variant="glass" size="lg" icon={Code2} onClick={() => navigate('/api-docs')}>
              Explore Developer API v1
            </LiquidButton>
          </div>
        </section>

        {activeFeature && Array.isArray(activeFeature.highlights) && (
          <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {activeFeature.highlights.map((text, idx) => (
              <div key={idx} className="ceramic-card-3d p-5 space-y-2 border-emerald-200/70">
                <div className="inline-flex items-center gap-1.5 text-xs font-extrabold text-emerald-700">
                  <CheckCircle2 size={15} /> Core Capability {idx + 1}
                </div>
                <p className="text-sm text-slate-700 leading-relaxed">{text}</p>
              </div>
            ))}
          </section>
        )}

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
              {matrixRows.map(([cap, ours, theirs]) => (
                <tr key={cap}>
                  <td className="py-3 pr-4 font-bold text-slate-900">{cap}</td>
                  <td className="py-3 pr-4 font-semibold text-slate-800">{ours}</td>
                  <td className="py-3 text-slate-500">{theirs}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <OutscraperCostCalculator country="US" />

        {Array.isArray(faqs) && faqs.length > 0 && (
          <section className="ceramic-card-3d p-5 sm:p-6 space-y-3">
            <h2 className="text-base font-extrabold text-slate-900 inline-flex items-center gap-2">
              <HelpCircle size={16} className="text-emerald-600" /> Frequently Asked Questions
            </h2>
            <div className="space-y-3">
              {faqs.map((f) => (
                <article key={f.q} className="p-3.5 rounded-xl bg-white/80 border border-slate-200/80">
                  <h3 className="text-sm font-extrabold text-slate-900 mb-1">{f.q}</h3>
                  <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">{f.a}</p>
                </article>
              ))}
            </div>
          </section>
        )}

        <section className="ceramic-card-3d p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-slate-700">
            <span className="inline-flex items-center gap-2">
              <ShieldCheck size={16} className="text-emerald-600" />
              Available in India (IN), United States (US), UK (GB), Australia (AU) &amp; UAE (AE)
            </span>
            <Link to="/directory" className="text-sky-700 font-bold hover:underline">Browse All 5 Markets →</Link>
          </div>
          <div className="flex flex-wrap gap-2">
            {COMPARE_PAGES.map((c) => (
              <Link
                key={c.slug}
                to={c.path}
                className="text-xs font-bold px-3 py-1.5 rounded-full bg-white border border-slate-200 text-slate-700 hover:border-sky-400"
              >
                vs {c.competitor}
              </Link>
            ))}
            {PILLAR_PAGES.map((p) => (
              <Link
                key={p.slug}
                to={p.path}
                className="text-xs font-bold px-3 py-1.5 rounded-full bg-slate-900 text-white hover:bg-slate-800"
              >
                {p.headline.split(' ')[0]} {p.headline.split(' ')[1]}
              </Link>
            ))}
            {USE_CASE_PAGES.map((u) => (
              <Link
                key={u.slug}
                to={u.path}
                className="text-xs font-bold px-3 py-1.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 hover:bg-emerald-100"
              >
                {u.audience}
              </Link>
            ))}
          </div>
        </section>
      </div>
    </SingleScreenShell>
  );
}
