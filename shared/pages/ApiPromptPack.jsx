import React, { useState } from 'react';
import { Check, Copy, Sparkles } from 'lucide-react';
import toast from 'react-hot-toast';
import LiquidButton from '../ui/LiquidButton';

/**
 * shared/pages/ApiPromptPack.jsx
 * Ready-to-copy AI integration prompts for Client & Master 3-API bundles.
 */
export default function ApiPromptPack({ edition, prompts = [] }) {
  const [copiedId, setCopiedId] = useState('');

  const copyPrompt = async (item) => {
    try {
      await navigator.clipboard.writeText(item.prompt);
      setCopiedId(item.id);
      toast.success(`Copied "${item.title}" prompt.`);
      setTimeout(() => setCopiedId(''), 1500);
    } catch (_) {
      toast.error('Could not copy prompt.');
    }
  };

  return (
    <section className="rounded-3xl border border-slate-200/80 bg-white/75 backdrop-blur-xl shadow-sm p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-sky-700 bg-sky-50 border border-sky-200/80 rounded-full px-3 py-1">
            <Sparkles size={12} /> AI Integration Prompts · {edition === 'master' ? 'Master' : 'Client'} 3-API Bundle
          </span>
          <h3 className="text-lg font-extrabold text-slate-900 mt-2">
            Paste These Prompts Into Any AI Coding Assistant
          </h3>
          <p className="text-sm text-slate-600 mt-0.5">
            Works out of the box with ChatGPT, Claude, Cursor, Antigravity, Lovable, and Bolt.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {prompts.map((item) => {
          const isCopied = copiedId === item.id;
          return (
            <article
              key={item.id}
              className="flex flex-col justify-between rounded-2xl border border-slate-200/80 bg-slate-50/70 backdrop-blur-md p-4 hover:border-sky-300/90 transition-colors"
            >
              <div>
                <span className="inline-block text-[10px] font-bold uppercase tracking-wider text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-full px-2.5 py-0.5">
                  {item.badge}
                </span>
                <h4 className="text-sm font-bold text-slate-900 mt-2">{item.title}</h4>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">{item.desc}</p>
                <pre className="mt-3 max-h-40 overflow-auto rounded-xl bg-slate-900 text-slate-100 text-[11px] leading-relaxed p-3 whitespace-pre-wrap font-mono">
                  {item.prompt}
                </pre>
              </div>
              <div className="mt-3 pt-2 border-t border-slate-200/70">
                <LiquidButton
                  variant="glass"
                  size="sm"
                  className="w-full"
                  onClick={() => copyPrompt(item)}
                  icon={isCopied ? Check : Copy}
                >
                  {isCopied ? 'Prompt Copied!' : 'Copy AI Prompt'}
                </LiquidButton>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
