import React, { useState } from 'react';
import { Check, Copy, Sparkles } from 'lucide-react';
import toast from 'react-hot-toast';
import LiquidButton from '../ui/LiquidButton';

/**
 * shared/pages/ApiPromptPack.jsx
 * Edition-aware AI integration + QA testing prompts with 1-click Master Prompt copy.
 */
export default function ApiPromptPack({ edition, prompts = [] }) {
  const [copiedId, setCopiedId] = useState('');
  const masterPrompt = prompts[0];

  const copyPrompt = async (item) => {
    if (!item?.prompt) return;
    try {
      await navigator.clipboard.writeText(item.prompt);
      setCopiedId(item.id);
      toast.success(`Copied "${item.title}".`);
      setTimeout(() => setCopiedId(''), 1500);
    } catch (_) {
      toast.error('Could not copy prompt.');
    }
  };

  return (
    <div className="space-y-3">
      <div className="dap-glass-card p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <span className="inline-flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider text-sky-700 bg-sky-50 border border-sky-200 rounded-full px-2.5 py-0.5">
            <Sparkles size={11} /> {edition === 'master' ? 'Master' : 'Client'} 3-API Prompt Pack
          </span>
          <h3 className="text-sm font-extrabold text-slate-900 mt-1">
            Build & Test With Any AI Assistant (ChatGPT · Claude · Cursor · Antigravity)
          </h3>
        </div>
        {masterPrompt && (
          <LiquidButton
            variant="primary"
            size="sm"
            icon={copiedId === masterPrompt.id ? Check : Copy}
            onClick={() => copyPrompt(masterPrompt)}
          >
            {copiedId === masterPrompt.id ? 'Master Prompt Copied!' : 'Copy All-in-One Master Prompt'}
          </LiquidButton>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3">
        {prompts.map((item) => {
          const isCopied = copiedId === item.id;
          return (
            <article key={item.id} className="dap-glass-card p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="inline-block text-[10px] font-extrabold uppercase tracking-wider text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-full px-2 py-0.5">
                    {item.badge}
                  </span>
                  <h4 className="text-xs font-extrabold text-slate-900 mt-1">{item.title}</h4>
                </div>
                <LiquidButton variant="glass" size="sm" icon={isCopied ? Check : Copy} onClick={() => copyPrompt(item)}>
                  {isCopied ? 'Copied' : 'Copy Prompt'}
                </LiquidButton>
              </div>
              <p className="text-[11.5px] text-slate-600">{item.desc}</p>
              <pre className="dap-code-box max-h-36 whitespace-pre-wrap text-[11px]">{item.prompt}</pre>
            </article>
          );
        })}
      </div>
    </div>
  );
}
