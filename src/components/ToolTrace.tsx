import React, { useState } from 'react';
import { ChevronDown, ChevronRight, ShieldAlert, CheckCircle2, Wrench, AlertTriangle } from 'lucide-react';
import type { ToolCallTrace } from '../types';

interface Props {
  traces: ToolCallTrace[];
}

export const ToolTraceList: React.FC<Props> = ({ traces }) => {
  const [expanded, setExpanded] = useState(false);

  if (!traces || traces.length === 0) return null;

  const hasGuardrail = traces.some((t) => t.guardrail_triggered);
  const totalMs = traces.reduce((s, t) => s + t.duration_ms, 0);

  return (
    <div className="mb-2.5 rounded-xl border border-stone-200/80 bg-stone-50/90 overflow-hidden text-xs">
      <button
        type="button"
        onClick={() => setExpanded((e) => !e)}
        className="w-full flex items-center justify-between px-3 py-2 hover:bg-stone-100/80 transition text-left"
      >
        <div className="flex items-center gap-2 min-w-0">
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5 text-stone-400 shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-stone-400 shrink-0" />
          )}
          <Wrench className="w-3.5 h-3.5 text-[#FC8019] shrink-0" />
          <span className="font-semibold text-stone-700">
            {traces.length} MCP tool call{traces.length > 1 ? 's' : ''}
          </span>
          <div className="hidden sm:flex items-center gap-1 truncate">
            {traces.slice(0, 3).map((t) => (
              <span
                key={t.id}
                className="px-1.5 py-0.5 rounded bg-white border border-stone-200 text-[10px] font-mono text-stone-600"
              >
                {t.tool}
              </span>
            ))}
            {traces.length > 3 && (
              <span className="text-[10px] text-stone-400">+{traces.length - 3}</span>
            )}
          </div>
          {hasGuardrail && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-semibold">
              <ShieldAlert className="w-3 h-3" /> Guardrail
            </span>
          )}
        </div>
        <span className="text-[10px] text-stone-400 font-mono shrink-0 ml-2">{totalMs} ms</span>
      </button>

      {expanded && (
        <div className="border-t border-stone-200/80 divide-y divide-stone-200/60 bg-white">
          {traces.map((t) => (
            <div key={t.id} className="px-3 py-2 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  {t.guardrail_triggered ? (
                    <ShieldAlert className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  ) : t.ok ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                  )}
                  <code className="font-mono font-semibold text-stone-800">{t.tool}</code>
                </div>
                <span className="text-[10px] text-stone-400 font-mono">{t.duration_ms}ms</span>
              </div>
              <p className="text-stone-600 pl-5">{t.result_summary}</p>
              {Object.keys(t.args || {}).length > 0 && (
                <pre className="ml-5 p-1.5 rounded bg-stone-50 border border-stone-100 text-[10px] text-stone-500 overflow-x-auto">
                  {JSON.stringify(t.args)}
                </pre>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
