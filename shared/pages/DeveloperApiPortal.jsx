import React, { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Building2, Check, Code2, Copy, Globe, KeyRound, ShieldCheck, Sparkles, Terminal, X, Zap } from 'lucide-react';
import toast from 'react-hot-toast';
import SingleScreenShell from '../ui/SingleScreenShell';
import LiquidButton from '../ui/LiquidButton';
import SeoHead from '../seo/SeoHead';
import { API_URL } from '../utils/apiConfig';
import { BUNDLED_APIS, buildAiPrompts } from './apiPortalCatalog';
import ApiLiveTester from './ApiLiveTester';
import ApiPromptPack from './ApiPromptPack';
import ApiPricingCards from './ApiPricingCards';
import ApiLifecycleReference from './ApiLifecycleReference';
import ApiKeyWorkspaceV3 from './ApiKeyWorkspaceV3';
import ApiRequestAccessV3 from './ApiRequestAccessV3';
import './developerApiPortal.css';

const KEY_STORE = 'locintel_playground_apikey';

export default function DeveloperApiPortal() {
  const { section = '' } = useParams();
  const navigate = useNavigate();
  const [edition, setEdition] = useState('client');
  const [rightTab, setRightTab] = useState('tester');
  const [drawerTab, setDrawerTab] = useState(() => (section === 'keys' || section === 'request-key' ? section : ''));
  const [environment, setEnvironment] = useState(() => (['localhost', '127.0.0.1'].includes(window.location.hostname) ? 'local' : 'production'));
  const origin = environment === 'local' ? 'http://localhost:5002' : 'https://api.scraper.co.in';
  const baseUrl = `${origin}/api/v1`;
  const [apiKey, setApiKey] = useState(() => { try { return sessionStorage.getItem(KEY_STORE) || ''; } catch (_) { return ''; } });
  const [selectedId, setSelectedId] = useState('client-taxonomies');
  const [copiedBase, setCopiedBase] = useState(false);
  const [checkoutPlanId, setCheckoutPlanId] = useState('');
  const [showOnboarding, setShowOnboarding] = useState(() => !apiKey);

  const apis = BUNDLED_APIS[edition] || BUNDLED_APIS.client;
  const activeApi = useMemo(() => apis.find((a) => a.id === selectedId) || apis[0], [apis, selectedId]);
  const prompts = useMemo(() => buildAiPrompts(edition, origin), [edition, origin]);

  const switchEdition = (next) => {
    setEdition(next);
    setSelectedId((BUNDLED_APIS[next] || BUNDLED_APIS.client)[0].id);
  };

  const setKey = (value) => {
    setApiKey(value);
    try { if (value) sessionStorage.setItem(KEY_STORE, value); else sessionStorage.removeItem(KEY_STORE); } catch (_) {}
  };

  const copyBase = async () => {
    try {
      await navigator.clipboard.writeText(baseUrl);
      setCopiedBase(true);
      toast.success('Base URL copied.');
      setTimeout(() => setCopiedBase(false), 1400);
    } catch (_) {
      toast.error('Could not copy Base URL.');
    }
  };

  const handleDirectCheckout = async (plan, country, promoCode = '') => {
    const raw = localStorage.getItem('scraper.session.v1') || sessionStorage.getItem('scraper.session.v1');
    const parsed = raw ? JSON.parse(raw) : null;
    if (!parsed?.token) {
      navigate(`/signup?plan=${encodeURIComponent(plan.id)}&country=${encodeURIComponent(country)}${promoCode ? `&promo=${encodeURIComponent(promoCode)}` : ''}`);
      return;
    }
    try {
      setCheckoutPlanId(plan.id);
      const endpoint = country === 'IN' ? '/payments/razorpay/create-order' : '/payments/stripe/create-session';
      const res = await fetch(`${API_URL}${endpoint}`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${parsed.token}` },
        body: JSON.stringify({ planId: plan.id, country, promoCode })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Checkout unavailable.');
      if (data.url) { window.location.href = data.url; return; }
      if (data.orderId && window.Razorpay) {
        new window.Razorpay({ key: data.keyId, amount: data.amount, currency: data.currency, name: 'Scraper API', description: plan.name, order_id: data.orderId }).open();
        return;
      }
      navigate(`/pricing?tab=api&plan=${encodeURIComponent(plan.id)}&country=${encodeURIComponent(country)}`);
    } catch (err) {
      toast.error(err.message || 'Opening pricing checkout...');
      navigate(`/pricing?tab=api&plan=${encodeURIComponent(plan.id)}&country=${encodeURIComponent(country)}`);
    } finally {
      setCheckoutPlanId('');
    }
  };

  const closeDrawer = () => {
    setDrawerTab('');
    if (section) navigate('/api-docs', { replace: true });
  };

  return (
    <SingleScreenShell
      title="Developer API"
      subtitle="3 Bundled APIs · Client & Master · Paid Passes"
      badge="v1"
      showQuickNav={false}
      headerRight={
        <LiquidButton variant={apiKey ? 'glass' : 'emerald'} size="sm" icon={KeyRound} onClick={() => setDrawerTab('keys')}>
          {apiKey ? 'Manage API Key' : 'Get Free API Key (1 Free Scrape)'}
        </LiquidButton>
      }
    >
      <SeoHead
        title="Developer API Portal (Client & Master) | Scraper"
        description="Single-screen Developer API cockpit: 3 bundled APIs for Client and 3 for Master with live testing, AI prompts, and paid Day/Week/Monthly checkout."
        path="/api-docs"
      />

      <div className="dap-root">
        {/* Top Command Bar: Base URL (Left) · ONLY 2 Edition Buttons (Center) · Env Switch (Right) */}
        <div className="dap-command-bar">
          <div className="flex items-center gap-2 text-xs min-w-0">
            <Globe size={14} className="text-sky-600 shrink-0" />
            <code className="px-2 py-1 rounded-lg bg-slate-100 text-slate-900 font-mono font-bold truncate">{baseUrl}</code>
            <LiquidButton variant="glass" size="sm" icon={copiedBase ? Check : Copy} onClick={copyBase}>Copy</LiquidButton>
          </div>

          <div className="dap-edition-switch" role="tablist" aria-label="Choose API Edition">
            <LiquidButton
              variant={edition === 'client' ? 'primary' : 'glass'}
              size="md"
              icon={Building2}
              onClick={() => switchEdition('client')}
              className="dap-edition-btn"
            >
              Client API
            </LiquidButton>
            <LiquidButton
              variant={edition === 'master' ? 'primary' : 'glass'}
              size="md"
              icon={Zap}
              onClick={() => switchEdition('master')}
              className="dap-edition-btn"
            >
              Master API
            </LiquidButton>
          </div>

          <select
            aria-label="API Environment"
            value={environment}
            onChange={(e) => setEnvironment(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-900"
          >
            <option value="production">Production (api.scraper.co.in)</option>
            <option value="local">Localhost (5002)</option>
          </select>
        </div>

        {/* Compact 3-Step Visual Onboarding Strip */}
        {showOnboarding && (
          <div className="dap-glass-card px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-3 font-semibold text-slate-800">
              <span className="inline-flex items-center gap-1.5"><span className="w-5 h-5 rounded-full bg-emerald-600 text-white text-[10px] font-black inline-flex items-center justify-center">1</span> Create Free API Key</span>
              <span className="text-slate-400">→</span>
              <span className="inline-flex items-center gap-1.5"><span className="w-5 h-5 rounded-full bg-sky-600 text-white text-[10px] font-black inline-flex items-center justify-center">2</span> Run 1 Free Test Scrape (Real Data)</span>
              <span className="text-slate-400">→</span>
              <span className="inline-flex items-center gap-1.5"><span className="w-5 h-5 rounded-full bg-slate-900 text-white text-[10px] font-black inline-flex items-center justify-center">3</span> Unlock Day/Week/Monthly Pass via Razorpay or Stripe</span>
            </div>
            <button type="button" onClick={() => setShowOnboarding(false)} className="text-[11px] font-bold text-slate-500 hover:text-slate-900">Dismiss</button>
          </div>
        )}

        {/* Single-Screen Two-Column Bento Workspace */}
        <div className="dap-bento">
          {/* Left Pane: 3 Bundled API Cards + Edition Pricing */}
          <div className="dap-pane">
            <div className="space-y-2">
              {apis.map((api) => {
                const active = activeApi.id === api.id;
                return (
                  <button
                    key={api.id}
                    type="button"
                    onClick={() => { setSelectedId(api.id); setRightTab('tester'); }}
                    className={`w-full text-left rounded-2xl border p-3.5 transition-all ${
                      active
                        ? 'border-sky-400 bg-white shadow-md ring-2 ring-sky-200/70'
                        : 'border-slate-200/80 bg-white/80 hover:border-sky-300 hover:bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10.5px] font-black text-sky-700 bg-sky-50 border border-sky-200 rounded-full px-2 py-0.5">
                        API {api.step}
                      </span>
                      <span className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full ${
                        api.method === 'POST' ? 'bg-emerald-100 text-emerald-800' : 'bg-sky-100 text-sky-800'
                      }`}>
                        {api.method}
                      </span>
                    </div>
                    <h3 className="text-sm font-extrabold text-slate-900 mt-1.5">{api.title}</h3>
                    <code className="block text-[11px] text-slate-700 bg-slate-100 rounded-lg px-2 py-1 mt-1 font-mono truncate">
                      {api.path.split('?')[0]}
                    </code>
                    <p className="text-[11.5px] text-slate-600 mt-1.5 leading-snug">{api.summary}</p>
                  </button>
                );
              })}
            </div>

            <ApiPricingCards
              edition={edition}
              origin={origin}
              checkoutPlanId={checkoutPlanId}
              onSelectPlan={handleDirectCheckout}
            />
          </div>

          {/* Right Pane: 3-Tab Switcher (Code & Live Test | 5 Prompts | Lifecycle & Limits) */}
          <div className="dap-pane">
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              {[
                ['tester', 'Code & Live Tester', Terminal],
                ['prompts', 'Developer Prompts (5)', Sparkles],
                ['limits', 'Lifecycle & Limits', Code2]
              ].map(([id, label, Icon]) => (
                <LiquidButton key={id} variant={rightTab === id ? 'primary' : 'glass'} size="sm" icon={Icon} onClick={() => setRightTab(id)}>
                  {label}
                </LiquidButton>
              ))}
            </div>

            {rightTab === 'tester' && (
              <ApiLiveTester
                edition={edition}
                origin={origin}
                activeApi={activeApi}
                apiKey={apiKey}
                onApiKeyChange={setKey}
              />
            )}
            {rightTab === 'prompts' && <ApiPromptPack edition={edition} prompts={prompts} />}
            {rightTab === 'limits' && <ApiLifecycleReference />}
          </div>
        </div>
      </div>

      {/* Slide-Over Drawer for API Keys & Enterprise Access (No Context Loss) */}
      {drawerTab && (
        <div className="dap-drawer-backdrop" onClick={closeDrawer}>
          <div className="dap-drawer-panel" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-2 px-4 py-3 bg-white border-b border-slate-200">
              <div className="flex items-center gap-2">
                <LiquidButton variant={drawerTab === 'keys' ? 'primary' : 'glass'} size="sm" icon={KeyRound} onClick={() => setDrawerTab('keys')}>
                  My API Keys
                </LiquidButton>
                <LiquidButton variant={drawerTab === 'request-key' ? 'primary' : 'glass'} size="sm" icon={ShieldCheck} onClick={() => setDrawerTab('request-key')}>
                  Enterprise Access
                </LiquidButton>
              </div>
              <LiquidButton variant="glass" size="sm" icon={X} onClick={closeDrawer} aria-label="Close drawer" />
            </div>
            <div className="dap-drawer-body">
              {drawerTab === 'keys'
                ? <ApiKeyWorkspaceV3 onBack={closeDrawer} onLoadKey={setKey} />
                : <ApiRequestAccessV3 onBack={closeDrawer} />}
            </div>
          </div>
        </div>
      )}
    </SingleScreenShell>
  );
}
