import React, { useState } from 'react';
import { Check, Copy, ShieldCheck } from 'lucide-react';
import toast from 'react-hot-toast';
import LiquidButton from '../ui/LiquidButton';
import { API_STATUS_CODES, LIFECYCLE_ROUTES } from './apiPortalCatalog';

const HMAC_SNIPPET = `import crypto from 'crypto';

export function verifyScraperWebhook(rawBody, signatureHeader, secret) {
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(String(signatureHeader || ''), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}`;

export default function ApiLifecycleReference() {
  const [copied, setCopied] = useState(false);

  const copyHmac = async () => {
    try {
      await navigator.clipboard.writeText(HMAC_SNIPPET);
      setCopied(true);
      toast.success('HMAC verifier copied.');
      setTimeout(() => setCopied(false), 1400);
    } catch (_) {
      toast.error('Could not copy snippet.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="dap-glass-card p-4">
        <h3 className="text-sm font-extrabold text-slate-900">Bundled Lifecycle Routes</h3>
        <p className="text-xs text-slate-600 mt-0.5">
          All included with your single API key — resume interrupted scrapes at 0 extra credits.
        </p>
        <div className="mt-3 divide-y divide-slate-200/70">
          {LIFECYCLE_ROUTES.map((r) => (
            <div key={r.path} className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                  r.method === 'POST' ? 'bg-emerald-100 text-emerald-800' : 'bg-sky-100 text-sky-800'
                }`}>
                  {r.method}
                </span>
                <code className="font-mono text-[11px] font-bold text-slate-800 truncate">{r.path}</code>
              </div>
              <span className="text-[11px] text-slate-600">{r.desc}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="dap-glass-card p-4">
          <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-700">HTTP Status Codes</h4>
          <div className="mt-2.5 space-y-2">
            {API_STATUS_CODES.map((s) => (
              <div key={s.code} className="flex items-start gap-2 text-xs">
                <span className="font-mono font-extrabold text-sky-700 bg-sky-50 border border-sky-200 rounded-md px-1.5 py-0.5 shrink-0">
                  {s.code}
                </span>
                <div>
                  <span className="font-bold text-slate-900">{s.label}:</span>{' '}
                  <span className="text-slate-600">{s.desc}</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="dap-glass-card p-4 flex flex-col justify-between gap-3">
          <div>
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-700 inline-flex items-center gap-1.5">
                <ShieldCheck size={13} className="text-emerald-600" /> HMAC-SHA256 Webhook Verifier
              </h4>
              <LiquidButton variant="glass" size="sm" icon={copied ? Check : Copy} onClick={copyHmac}>
                {copied ? 'Copied' : 'Copy'}
              </LiquidButton>
            </div>
            <p className="text-[11px] text-slate-600 mt-1">
              Headers returned on every call: <code>X-RateLimit-Limit</code>, <code>X-RateLimit-Remaining</code>, <code>X-RateLimit-Reset</code>.
            </p>
            <pre className="dap-code-box mt-2.5 text-[10.5px]">{HMAC_SNIPPET}</pre>
          </div>
        </div>
      </div>
    </div>
  );
}
