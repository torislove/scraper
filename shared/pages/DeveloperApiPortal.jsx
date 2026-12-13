import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Building2, Check, Code2, Copy, Eye, EyeOff, Globe, KeyRound, Play, ShieldCheck, Square, Terminal, Zap } from 'lucide-react';
import toast from 'react-hot-toast';
import SingleScreenShell from '../ui/SingleScreenShell';
import LiquidButton from '../ui/LiquidButton';
import SeoHead from '../seo/SeoHead';
import { BUNDLED_APIS, buildAiPrompts, buildBundledSnippet } from './apiPortalCatalog';
import ApiPromptPack from './ApiPromptPack';
import ApiPricingCards from './ApiPricingCards';
import ApiKeyWorkspaceV3 from './ApiKeyWorkspaceV3';
import ApiRequestAccessV3 from './ApiRequestAccessV3';

const KEY_STORE = 'locintel_playground_apikey';

export default function DeveloperApiPortal() {
  const { section = '' } = useParams();
  const navigate = useNavigate();
  const mode = section === 'keys' ? 'keys' : section === 'request-key' ? 'request-key' : 'docs';
  const [edition, setEdition] = useState('client');
  const [environment, setEnvironment] = useState(() => (['localhost', '127.0.0.1'].includes(window.location.hostname) ? 'local' : 'production'));
  const origin = environment === 'local' ? 'http://localhost:5002' : 'https://api.scraper.co.in';
  const baseUrl = `${origin}/api/v1`;
  const [lang, setLang] = useState('curl');
  const [apiKey, setApiKey] = useState(() => { try { return sessionStorage.getItem(KEY_STORE) || ''; } catch (_) { return ''; } });
  const [showKey, setShowKey] = useState(false);
  const [selectedId, setSelectedId] = useState('client-taxonomies');
  const [reqPath, setReqPath] = useState(BUNDLED_APIS.client[0].path);
  const [reqBody, setReqBody] = useState('');
  const [output, setOutput] = useState('');
  const [running, setRunning] = useState(false);
  const [copiedId, setCopiedId] = useState('');
  const abortRef = useRef(null);

  const apis = BUNDLED_APIS[edition] || BUNDLED_APIS.client;
  const activeApi = useMemo(() => apis.find((a) => a.id === selectedId) || apis[0], [apis, selectedId]);
  const prompts = useMemo(() => buildAiPrompts(edition, origin), [edition, origin]);

  useEffect(() => {
    const first = BUNDLED_APIS[edition][0];
    setSelectedId(first.id);
    setReqPath(first.path);
    setReqBody(first.sampleBody ? JSON.stringify(first.sampleBody, null, 2) : '');
    setOutput('');
  }, [edition]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const selectApi = (api) => {
    abortRef.current?.abort();
    abortRef.current = null;
    setRunning(false);
    setSelectedId(api.id);
    setReqPath(api.path);
    setReqBody(api.sampleBody ? JSON.stringify(api.sampleBody, null, 2) : '');
    setOutput('');
  };

  const go = (next) => navigate(next ? `/api-docs/${encodeURIComponent(next)}` : '/api-docs');
  const setKey = (value) => {
    setApiKey(value);
    try { if (value) sessionStorage.setItem(KEY_STORE, value); else sessionStorage.removeItem(KEY_STORE); } catch (_) {}
  };

  const copyText = async (id, text, label) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      toast.success(`${label} copied.`);
      setTimeout(() => setCopiedId(''), 1400);
    } catch (_) {
      toast.error(`Could not copy ${label}.`);
    }
  };

  const runLiveRequest = async () => {
    if (abortRef.current) return;
    if (!apiKey.trim()) {
      setOutput('Paste your x-api-key above (or create one in My API Keys).');
      return;
    }
    const cleanPath = reqPath.trim();
    if (!cleanPath.startsWith('/api/v1/')) {
      setOutput('Endpoint path must start with /api/v1/.');
      return;
    }
    const isPost = activeApi.method === 'POST';
    if (isPost) {
      try { JSON.parse(reqBody || '{}'); } catch (_) { setOutput('Request body must be valid JSON.'); return; }
      if (!window.confirm('This launches a live scrape job and may use 1 scrape credit. Continue?')) return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setOutput('Sending request...');
    try {
      const res = await fetch(`${origin}${cleanPath}`, {
        method: activeApi.method,
        headers: { 'x-api-key': apiKey.trim(), ...(isPost ? { 'Content-Type': 'application/json' } : {}) },
        ...(isPost ? { body: reqBody.trim() || '{}' } : {}),
        signal: controller.signal
      });
      const text = await res.text();
      let pretty = text;
      try { pretty = JSON.stringify(JSON.parse(text), null, 2); } catch (_) {}
      setOutput(`HTTP ${res.status} ${res.statusText}\n${pretty}`);
    } catch (err) {
      setOutput(controller.signal.aborted ? 'Request cancelled.' : `Request failed: ${err.message}`);
    } finally {
      abortRef.current = null;
      setRunning(false);
    }
  };

  const headerTabs = (
    <nav className="flex flex-wrap items-center gap-2" aria-label="Developer API screens">
      {[['docs', '3 Bundled APIs', Code2], ['keys', 'My API Keys', KeyRound], ['request-key', 'Request Access', ShieldCheck]].map(([id, label, Icon]) => (
        <LiquidButton
          key={id}
          variant={mode === id ? 'primary' : 'glass'}
          size="sm"
          icon={Icon}
          onClick={() => go(id === 'docs' ? '' : id)}
        >
          {label}
        </LiquidButton>
      ))}
    </nav>
  );

  return (
    <SingleScreenShell
      title="Developer API Portal"
      subtitle="Only 3 bundled APIs for Client & 3 for Master · AI Prompts · Day & Week Passes"
      badge="v1"
      showQuickNav={false}
      headerRight={headerTabs}
    >
      <SeoHead
        title="Developer APIs (Client & Master) | Scraper"
        description="Integrate Scraper with only 3 bundled APIs for Client and 3 for Master: Taxonomies, Zones, and Scraping. Includes AI prompts and Day/Week passes."
        path="/api-docs"
      />

      <div className="max-w-7xl mx-auto px-4 py-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white/75 backdrop-blur-xl px-4 py-3 shadow-sm">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Globe size={14} className="text-sky-600" />
            <span className="font-bold text-slate-700">Base URL</span>
            <code className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-900 font-mono">{baseUrl}</code>
            <LiquidButton variant="glass" size="sm" icon={copiedId === 'base' ? Check : Copy} onClick={() => copyText('base', baseUrl, 'Base URL')}>
              Copy
            </LiquidButton>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700">
            Environment
            <select
              value={environment}
              onChange={(e) => setEnvironment(e.target.value)}
              className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-slate-900 font-bold"
            >
              <option value="local">Localhost (5002)</option>
              <option value="production">Production (api.scraper.co.in)</option>
            </select>
          </label>
        </div>

        {mode === 'keys' ? (
          <ApiKeyWorkspaceV3 onBack={() => go('')} onLoadKey={setKey} />
        ) : mode === 'request-key' ? (
          <ApiRequestAccessV3 onBack={() => go('')} />
        ) : (
          <>
            {/* Centered 2-Button Liquid-Glass Switcher: ONLY Client & Master */}
            <section className="text-center rounded-3xl border border-slate-200/80 bg-gradient-to-br from-sky-50/80 via-white/90 to-emerald-50/70 backdrop-blur-xl p-6 sm:p-8 shadow-sm">
              <span className="inline-block text-[11px] font-bold uppercase tracking-widest text-sky-700 bg-white/80 border border-sky-200/80 rounded-full px-3.5 py-1">
                1 API KEY · 3 BUNDLED ENDPOINTS PER EDITION
              </span>
              <h2 className="text-2xl sm:text-3xl font-black text-slate-900 mt-3">
                Choose Your API Edition
              </h2>
              <p className="text-sm text-slate-600 max-w-xl mx-auto mt-1.5">
                Click <strong>Client API</strong> for city-level automation or <strong>Master API</strong> for district, county, emirate & full state coverage.
              </p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-4">
                <LiquidButton
                  variant={edition === 'client' ? 'primary' : 'glass'}
                  size="lg"
                  icon={Building2}
                  onClick={() => setEdition('client')}
                  className="min-w-[200px]"
                >
                  Client API (3 APIs)
                </LiquidButton>
                <LiquidButton
                  variant={edition === 'master' ? 'primary' : 'glass'}
                  size="lg"
                  icon={Zap}
                  onClick={() => setEdition('master')}
                  className="min-w-[200px]"
                >
                  Master API (3 APIs)
                </LiquidButton>
              </div>
            </section>

            {/* Only 3 Bundled API Cards */}
            <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {apis.map((api) => {
                const isSelected = activeApi.id === api.id;
                return (
                  <button
                    key={api.id}
                    type="button"
                    onClick={() => selectApi(api)}
                    className={`text-left rounded-3xl border p-5 backdrop-blur-xl transition-all ${
                      isSelected
                        ? 'border-sky-400 bg-white shadow-lg ring-2 ring-sky-200/70'
                        : 'border-slate-200/80 bg-white/75 hover:border-sky-300 hover:bg-white shadow-sm'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-black text-sky-700 bg-sky-50 border border-sky-200 rounded-full px-2.5 py-0.5">
                        API {api.step}
                      </span>
                      <span className={`text-[11px] font-extrabold uppercase px-2.5 py-0.5 rounded-full ${
                        api.method === 'POST' ? 'bg-emerald-100 text-emerald-800' : 'bg-sky-100 text-sky-800'
                      }`}>
                        {api.method}
                      </span>
                    </div>
                    <h3 className="text-base font-extrabold text-slate-900 mt-3">{api.title}</h3>
                    <code className="block text-[11px] text-slate-700 bg-slate-100 rounded-xl px-2.5 py-1.5 mt-2 break-all font-mono">
                      {api.path.split('?')[0]}
                    </code>
                    <p className="text-xs text-slate-600 mt-2.5 leading-relaxed">{api.summary}</p>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {api.suggestions.slice(0, 3).map((sug) => (
                        <span key={sug} className="text-[10px] font-semibold bg-slate-100/90 text-slate-700 rounded-full px-2.5 py-0.5">
                          {sug}
                        </span>
                      ))}
                    </div>
                  </button>
                );
              })}
            </section>

            {/* Interactive Examples, Suggestions & Live Playground for the Active API */}
            <section className="rounded-3xl border border-slate-200/80 bg-white/80 backdrop-blur-xl p-5 sm:p-6 shadow-sm space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-sky-700">
                    {edition.toUpperCase()} · API {activeApi.step} · EXAMPLES & LIVE RUNNER
                  </span>
                  <h3 className="text-lg font-extrabold text-slate-900 mt-0.5">{activeApi.title}</h3>
                </div>
                <div className="flex items-center gap-2">
                  {['curl', 'js', 'python'].map((l) => (
                    <LiquidButton key={l} variant={lang === l ? 'primary' : 'glass'} size="sm" onClick={() => setLang(l)}>
                      {l === 'curl' ? 'cURL' : l === 'js' ? 'JavaScript' : 'Python'}
                    </LiquidButton>
                  ))}
                  <LiquidButton
                    variant="glass"
                    size="sm"
                    icon={copiedId === 'snippet' ? Check : Copy}
                    onClick={() => copyText('snippet', buildBundledSnippet(lang, origin, activeApi), 'Code snippet')}
                  >
                    Copy Code
                  </LiquidButton>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="space-y-3">
                  <div className="text-xs font-bold text-slate-700 flex items-center gap-1.5"><Terminal size={13} /> Copy-Ready Request Example</div>
                  <pre className="rounded-2xl bg-slate-900 text-slate-100 text-xs p-4 overflow-auto font-mono leading-relaxed">
                    {buildBundledSnippet(lang, origin, activeApi)}
                  </pre>
                  <div className="text-xs font-bold text-slate-700">Sample JSON Response</div>
                  <pre className="rounded-2xl bg-slate-900/95 text-emerald-300 text-[11px] p-4 overflow-auto max-h-56 font-mono leading-relaxed">
                    {JSON.stringify(activeApi.sampleResponse, null, 2)}
                  </pre>
                </div>

                <div className="space-y-3 rounded-2xl border border-slate-200/80 bg-slate-50/70 p-4">
                  <div className="text-xs font-bold text-slate-800">Test This API Live</div>
                  <div className="flex items-center gap-2">
                    <input
                      type={showKey ? 'text' : 'password'}
                      value={apiKey}
                      onChange={(e) => setKey(e.target.value)}
                      placeholder="Paste x-api-key (sk_live_...)"
                      className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-mono"
                    />
                    <LiquidButton variant="glass" size="sm" icon={showKey ? EyeOff : Eye} onClick={() => setShowKey((v) => !v)} aria-label="Toggle API key visibility" />
                  </div>
                  <input
                    type="text"
                    value={reqPath}
                    onChange={(e) => setReqPath(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-mono"
                  />
                  {activeApi.method === 'POST' && (
                    <textarea
                      rows={5}
                      value={reqBody}
                      onChange={(e) => setReqBody(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 bg-white p-3 text-xs font-mono"
                    />
                  )}
                  <div className="flex items-center gap-2">
                    <LiquidButton variant="primary" size="sm" icon={Play} onClick={runLiveRequest} disabled={running}>
                      {running ? 'Running...' : `Run ${activeApi.method}`}
                    </LiquidButton>
                    {running && (
                      <LiquidButton variant="glass" size="sm" icon={Square} onClick={() => abortRef.current?.abort()}>
                        Cancel
                      </LiquidButton>
                    )}
                  </div>
                  {output && (
                    <pre className="rounded-xl bg-slate-900 text-slate-100 text-[11px] p-3 max-h-52 overflow-auto font-mono whitespace-pre-wrap">
                      {output}
                    </pre>
                  )}
                </div>
              </div>
            </section>

            {/* AI Integration Prompts */}
            <ApiPromptPack edition={edition} prompts={prompts} />

            {/* Admin-Controlled Per-Day & Per-Week Pricing Cards */}
            <ApiPricingCards
              edition={edition}
              origin={origin}
              onSelectPlan={(plan, country) => {
                toast.success(`Opening checkout for ${plan.name} (${plan.formattedPrice}) · ${country}`);
                navigate(`/pricing?tab=api&plan=${encodeURIComponent(plan.id)}&country=${encodeURIComponent(country)}`);
              }}
            />
          </>
        )}
      </div>
    </SingleScreenShell>
  );
}
