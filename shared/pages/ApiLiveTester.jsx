import React, { useEffect, useRef, useState } from 'react';
import { Activity, Check, ChevronDown, ChevronRight, Copy, Download, Eye, EyeOff, Play, Radio, RotateCcw, Square, Terminal } from 'lucide-react';
import toast from 'react-hot-toast';
import LiquidButton from '../ui/LiquidButton';
import { buildBundledSnippet } from './apiPortalCatalog';

export default function ApiLiveTester({
  edition,
  origin,
  activeApi,
  apiKey,
  onApiKeyChange
}) {
  const [lang, setLang] = useState('curl');
  const [showKey, setShowKey] = useState(false);
  const [showSample, setShowSample] = useState(false);
  const [reqPath, setReqPath] = useState(activeApi.path);
  const [reqBody, setReqBody] = useState(activeApi.sampleBody ? JSON.stringify(activeApi.sampleBody, null, 2) : '');
  const [jobId, setJobId] = useState('');
  const [output, setOutput] = useState('');
  const [statusMeta, setStatusMeta] = useState(null);
  const [running, setRunning] = useState(false);
  const [copied, setCopied] = useState(false);
  const abortRef = useRef(null);

  useEffect(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setRunning(false);
    setReqPath(activeApi.path);
    setReqBody(activeApi.sampleBody ? JSON.stringify(activeApi.sampleBody, null, 2) : '');
  }, [activeApi]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const copySnippet = async () => {
    try {
      await navigator.clipboard.writeText(buildBundledSnippet(lang, origin, activeApi));
      setCopied(true);
      toast.success('Code snippet copied.');
      setTimeout(() => setCopied(false), 1400);
    } catch (_) {
      toast.error('Could not copy snippet.');
    }
  };

  const execute = async (method, path, bodyStr = '', { confirmCredit = false, isStream = false } = {}) => {
    if (abortRef.current) return;
    if (!apiKey.trim()) {
      setOutput('Paste your x-api-key above (or open API Keys drawer to create/claim one).');
      return;
    }
    const cleanPath = String(path || '').trim();
    if (!cleanPath.startsWith('/api/v1/')) {
      setOutput('Endpoint path must start with /api/v1/.');
      return;
    }
    if (method === 'POST' && bodyStr) {
      try { JSON.parse(bodyStr); } catch (_) { setOutput('Request body must be valid JSON.'); return; }
    }
    if (confirmCredit && !window.confirm('This starts a live paid scrape job and uses 1 scrape credit. Continue?')) return;

    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setStatusMeta(null);
    setOutput(isStream ? 'Connecting to live SSE stream...' : 'Sending request...');
    const t0 = performance.now();
    try {
      const res = await fetch(`${origin}${cleanPath}`, {
        method,
        headers: {
          'x-api-key': apiKey.trim(),
          ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {})
        },
        ...(method === 'POST' ? { body: bodyStr || '{}' } : {}),
        signal: controller.signal
      });
      const ms = Math.round(performance.now() - t0);
      setStatusMeta({ status: res.status, ok: res.ok, ms });
      if (isStream && res.ok && res.body) {
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = '';
        for (let chunks = 0; chunks < 40; chunks += 1) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          setOutput(buf.slice(-4500));
        }
        return;
      }
      const text = await res.text();
      let pretty = text;
      try {
        const parsed = JSON.parse(text);
        if (parsed?.jobId) setJobId(parsed.jobId);
        pretty = JSON.stringify(parsed, null, 2);
      } catch (_) {}
      setOutput(pretty.slice(0, 12000));
    } catch (err) {
      setOutput(controller.signal.aborted ? 'Request cancelled.' : `Request failed: ${err.message}`);
    } finally {
      abortRef.current = null;
      setRunning(false);
    }
  };

  return (
    <div className="space-y-3">
      {/* Code Snippet Card */}
      <div className="dap-glass-card p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Terminal size={14} className="text-sky-600" />
            <span className="text-xs font-extrabold text-slate-900">
              {edition.toUpperCase()} · API {activeApi.step} · {activeApi.title}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            {['curl', 'js', 'python'].map((l) => (
              <LiquidButton key={l} variant={lang === l ? 'primary' : 'glass'} size="sm" onClick={() => setLang(l)}>
                {l === 'curl' ? 'cURL' : l === 'js' ? 'JS' : 'Python'}
              </LiquidButton>
            ))}
            <LiquidButton variant="glass" size="sm" icon={copied ? Check : Copy} onClick={copySnippet}>
              {copied ? 'Copied' : 'Copy'}
            </LiquidButton>
          </div>
        </div>
        <pre className="dap-code-box max-h-44">{buildBundledSnippet(lang, origin, activeApi)}</pre>
        <button
          type="button"
          onClick={() => setShowSample((v) => !v)}
          className="inline-flex items-center gap-1 text-[11px] font-bold text-sky-700 hover:text-sky-900"
        >
          {showSample ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          {showSample ? 'Hide Sample JSON Response' : 'View Sample JSON Response'}
        </button>
        {showSample && (
          <pre className="dap-code-box max-h-40 text-emerald-300 text-[11px]">
            {JSON.stringify(activeApi.sampleResponse, null, 2)}
          </pre>
        )}
      </div>

      {/* Live Interactive Runner */}
      <div className="dap-glass-card p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-extrabold text-slate-900">Live Interactive Tester</span>
          {statusMeta && (
            <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold ${
              statusMeta.ok ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
            }`}>
              HTTP {statusMeta.status} · {statusMeta.ms}ms
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div className="flex items-center gap-1.5">
            <input
              type={showKey ? 'text' : 'password'}
              value={apiKey}
              onChange={(e) => onApiKeyChange(e.target.value)}
              placeholder="x-api-key (sk_live_...)"
              className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-mono"
            />
            <LiquidButton variant="glass" size="sm" icon={showKey ? EyeOff : Eye} onClick={() => setShowKey((v) => !v)} aria-label="Toggle API key" />
          </div>
          <input
            type="text"
            value={reqPath}
            onChange={(e) => setReqPath(e.target.value)}
            placeholder="/api/v1/..."
            className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-mono"
          />
        </div>

        {activeApi.method === 'POST' && (
          <textarea
            rows={4}
            value={reqBody}
            onChange={(e) => setReqBody(e.target.value)}
            className="w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs font-mono"
          />
        )}

        <div className="flex flex-wrap items-center gap-1.5">
          <LiquidButton
            variant="primary"
            size="sm"
            icon={Play}
            disabled={running}
            onClick={() => execute(activeApi.method, reqPath, reqBody, { confirmCredit: activeApi.method === 'POST' })}
          >
            {running ? 'Running...' : `Run ${activeApi.method}`}
          </LiquidButton>
          <LiquidButton variant="glass" size="sm" icon={Activity} disabled={running} onClick={() => execute('GET', '/api/v1/health')}>
            Test /health
          </LiquidButton>
          {jobId && (
            <>
              <LiquidButton variant="glass" size="sm" disabled={running} onClick={() => execute('GET', `/api/v1/jobs/${encodeURIComponent(jobId)}`)}>
                Poll Job
              </LiquidButton>
              <LiquidButton variant="glass" size="sm" icon={RotateCcw} disabled={running} onClick={() => execute('POST', `/api/v1/jobs/${encodeURIComponent(jobId)}/resume`)}>
                Resume (0 cr)
              </LiquidButton>
              <LiquidButton variant="glass" size="sm" icon={Download} disabled={running} onClick={() => execute('GET', `/api/v1/jobs/${encodeURIComponent(jobId)}/export?format=csv`)}>
                Export CSV
              </LiquidButton>
              <LiquidButton variant="glass" size="sm" icon={Radio} disabled={running} onClick={() => execute('GET', `/api/v1/stream/${encodeURIComponent(jobId)}`, '', { isStream: true })}>
                Tail SSE
              </LiquidButton>
            </>
          )}
          {running && (
            <LiquidButton variant="glass" size="sm" icon={Square} onClick={() => abortRef.current?.abort()}>
              Cancel
            </LiquidButton>
          )}
        </div>

        {output && <pre className="dap-code-box max-h-48 whitespace-pre-wrap text-[11px]">{output}</pre>}
      </div>
    </div>
  );
}
