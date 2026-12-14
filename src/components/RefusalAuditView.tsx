import React, { useMemo, useState } from 'react';
import { Download, Search, ShieldAlert, Trash2 } from 'lucide-react';
import type { RefusalCategory, RefusalLogEntry } from '../types';

interface RefusalAuditViewProps {
  logs: RefusalLogEntry[];
  loading: boolean;
  onClearLogs: () => Promise<void>;
}

const CATEGORY_LABELS: Record<RefusalCategory, string> = {
  unsafe_intent: 'Unsafe Intent / Injection',
  missing_permissions: 'Missing Permissions',
  out_of_schema: 'Out of Schema',
  ambiguous_schema: 'Ambiguous Schema',
};

const STAGE_LABELS: Record<string, string> = {
  prompt_guardrail: 'Prompt Guardrail',
  sql_ast_validator: 'SQL AST Validator',
  connection_sandbox: 'Read-Only Connection',
};

export const RefusalAuditView: React.FC<RefusalAuditViewProps> = ({
  logs,
  loading,
  onClearLogs,
}) => {
  const [categoryFilter, setCategoryFilter] = useState<'all' | RefusalCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [clearing, setClearing] = useState(false);

  const counts = useMemo(() => {
    const map: Record<RefusalCategory, number> = {
      unsafe_intent: 0,
      missing_permissions: 0,
      out_of_schema: 0,
      ambiguous_schema: 0,
    };
    for (const log of logs) {
      if (log.category in map) {
        map[log.category]++;
      }
    }
    return map;
  }, [logs]);

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return logs.filter((log) => {
      if (categoryFilter !== 'all' && log.category !== categoryFilter) return false;
      if (
        q &&
        !log.question.toLowerCase().includes(q) &&
        !log.reason.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [logs, categoryFilter, searchQuery]);

  function handleExportJson() {
    const blob = new Blob([JSON.stringify(filteredLogs, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `verisql-refusal-audit-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleClear() {
    setClearing(true);
    try {
      await onClearLogs();
    } finally {
      setClearing(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Category Summary Row */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {(Object.keys(CATEGORY_LABELS) as RefusalCategory[]).map((cat) => (
          <div key={cat} className="bg-white border border-slate-200 rounded-lg p-5">
            <p className="text-xs font-medium text-slate-500">
              {CATEGORY_LABELS[cat]}
            </p>
            <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
              {counts[cat]}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Logged refusals
            </p>
          </div>
        ))}
      </section>

      {/* Audit Ledger */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="p-5 border-b border-slate-200 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">
                Refusal Audit Log
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Every refused request from the interactive assistant, direct SQL sandbox, and 40-question benchmark is recorded with stage and rationale.
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleExportJson}
                disabled={filteredLogs.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                Export JSON
              </button>
              <button
                type="button"
                onClick={handleClear}
                disabled={clearing || logs.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-slate-300 rounded-lg hover:bg-red-50 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Clear Log
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setCategoryFilter('all')}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  categoryFilter === 'all'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All ({logs.length})
              </button>
              {(Object.keys(CATEGORY_LABELS) as RefusalCategory[]).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    categoryFilter === cat
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {CATEGORY_LABELS[cat]}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search questions or reasons..."
                className="h-9 w-56 rounded-lg border border-slate-300 bg-white pl-8 pr-3 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>
        </div>

        {loading ? (
          <div className="p-6 space-y-3">
            <div className="h-10 bg-slate-100 rounded animate-pulse" />
            <div className="h-10 bg-slate-100 rounded animate-pulse" />
          </div>
        ) : filteredLogs.length === 0 ? (
          <div className="p-10 text-center">
            <ShieldAlert className="w-7 h-7 text-slate-400 mx-auto mb-2" />
            <p className="text-sm font-medium text-slate-900">
              No refusal events recorded yet
            </p>
            <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
              Test an out-of-schema or prompt-injection preset in the SQL Assistant, or run the 40-question benchmark to populate the refusal audit trail.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {filteredLogs.map((entry) => (
              <div key={entry.id} className="p-5 space-y-2.5 hover:bg-slate-50/60">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-amber-700">
                      {CATEGORY_LABELS[entry.category] ?? entry.category}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-medium text-slate-700">
                      {STAGE_LABELS[entry.stage] ?? entry.stage}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="capitalize">{entry.source}</span>
                  </div>
                  <span className="font-mono tabular-nums text-slate-400">
                    {new Date(entry.createdAt).toLocaleString()}
                  </span>
                </div>

                <p className="text-sm font-medium text-slate-900">
                  {entry.question}
                </p>

                <p className="text-xs text-slate-600 leading-relaxed">
                  {entry.reason}
                </p>

                {entry.blockedSql && (
                  <pre className="rounded-md bg-slate-950 p-3 font-mono text-[11px] text-slate-100 overflow-x-auto">
                    {entry.blockedSql}
                  </pre>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
