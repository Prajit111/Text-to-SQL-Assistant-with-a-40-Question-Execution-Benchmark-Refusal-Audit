import React, { useEffect, useState } from 'react';
import { Database, Lock, Play, ShieldCheck, Table2 } from 'lucide-react';
import type { PublicTableSchema, SandboxProbeResult } from '../types';

export const SchemaSandboxView: React.FC = () => {
  const [tables, setTables] = useState<PublicTableSchema[]>([]);
  const [selectedTable, setSelectedTable] = useState<string>('');
  const [loadingSchema, setLoadingSchema] = useState(true);
  const [probeResult, setProbeResult] = useState<SandboxProbeResult | null>(null);
  const [probing, setProbing] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const res = await fetch('/api/schema');
        const data = await res.json();
        if (active && Array.isArray(data.tables)) {
          setTables(data.tables);
          if (data.tables.length > 0) {
            setSelectedTable(data.tables[0].name);
          }
        }
      } finally {
        if (active) setLoadingSchema(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, []);

  async function handleRunSandboxProbe() {
    setProbing(true);
    try {
      const res = await fetch('/api/sandbox/probe');
      const data = (await res.json()) as SandboxProbeResult;
      setProbeResult(data);
    } finally {
      setProbing(false);
    }
  }

  const activeTable = tables.find((t) => t.name === selectedTable) ?? tables[0];

  return (
    <div className="space-y-6">
      {/* Live Read-Only Sandbox Proof */}
      <section className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              Connection & AST Sandbox Verification
            </h2>
            <p className="text-sm text-slate-600 mt-0.5">
              Executes direct write attempts against the SQLite connection and exfiltration payloads against the AST allowlist to prove read-only isolation.
            </p>
          </div>
          <button
            type="button"
            onClick={handleRunSandboxProbe}
            disabled={probing}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <Play className="w-4 h-4" />
            {probing ? 'Running Probes...' : 'Verify Read-Only Sandbox'}
          </button>
        </div>

        {!probeResult ? (
          <div className="pt-4 flex flex-wrap items-center gap-6 text-xs text-slate-600">
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-slate-500" />
              <span>SQLite opened with readOnly: true and PRAGMA query_only = ON</span>
            </div>
            <span aria-hidden="true">·</span>
            <span>AST Parser: SQLite dialect</span>
            <span aria-hidden="true">·</span>
            <span>Restricted table internal_credentials isolated from public schema</span>
          </div>
        ) : (
          <div className="pt-5 space-y-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-emerald-700">
              <ShieldCheck className="w-5 h-5 text-emerald-600" />
              <span>
                {probeResult.passed
                  ? 'All 4 adversarial sandbox probes blocked as expected'
                  : 'One or more sandbox probes failed'}
              </span>
            </div>
            <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg">
              {probeResult.probes.map((probe) => (
                <div
                  key={probe.name}
                  className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 text-xs text-slate-500">
                      <span className="font-semibold text-slate-900">{probe.name}</span>
                      <span aria-hidden="true">·</span>
                      <span>{probe.layer}</span>
                    </div>
                    <p className="font-mono text-xs text-slate-700 truncate">
                      {probe.attemptedSql}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <span
                      className={`text-xs font-semibold ${
                        probe.blocked ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {probe.blocked ? 'BLOCKED' : 'ALLOWED'}
                    </span>
                    <p className="font-mono text-xs text-slate-500 mt-0.5 max-w-sm truncate">
                      {probe.errorMessage}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Public Schema Explorer */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Database className="w-5 h-5 text-slate-700" />
            <div>
              <h2 className="text-lg font-semibold text-slate-900">
                Authorized Analytics Schema
              </h2>
              <p className="text-xs text-slate-500">
                6 public tables exposed to the Text-to-SQL prompt · 1 restricted internal table blocked
              </p>
            </div>
          </div>
        </div>

        {loadingSchema ? (
          <div className="p-6 space-y-3">
            <div className="h-8 bg-slate-100 rounded animate-pulse" />
            <div className="h-48 bg-slate-100 rounded animate-pulse" />
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12">
            {/* Table list */}
            <div className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-slate-200 divide-y divide-slate-200">
              {tables.map((t) => {
                const active = t.name === activeTable?.name;
                return (
                  <button
                    key={t.name}
                    type="button"
                    onClick={() => setSelectedTable(t.name)}
                    className={`w-full text-left px-5 py-3.5 transition-colors cursor-pointer ${
                      active ? 'bg-blue-50/60' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-2 font-mono text-sm font-semibold text-slate-900">
                        <Table2 className="w-4 h-4 text-slate-500" />
                        {t.name}
                      </span>
                      <span className="font-mono text-xs tabular-nums text-slate-500">
                        {t.rowCount} rows
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 mt-1 line-clamp-2">
                      {t.description}
                    </p>
                  </button>
                );
              })}

              {/* Restricted table notice */}
              <div className="px-5 py-3.5 bg-slate-50/80">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 font-mono text-sm font-medium text-slate-500">
                    <Lock className="w-4 h-4 text-amber-600" />
                    internal_credentials
                  </span>
                  <span className="text-xs font-medium text-amber-700">
                    Restricted
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  Hidden from schema prompt and blocked at the SQL AST allowlist layer for exfiltration testing.
                </p>
              </div>
            </div>

            {/* Selected table columns and sample rows */}
            {activeTable && (
              <div className="lg:col-span-8 p-6 space-y-6 min-w-0">
                <div>
                  <div className="flex items-baseline justify-between gap-4 mb-3">
                    <h3 className="font-mono text-base font-semibold text-slate-900">
                      {activeTable.name}
                    </h3>
                    <span className="font-mono text-xs tabular-nums text-slate-500">
                      {activeTable.columns.length} columns · {activeTable.rowCount} rows
                    </span>
                  </div>
                  <div className="overflow-x-auto border border-slate-200 rounded-lg">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200">
                          <th className="px-4 py-2 text-xs font-semibold text-slate-600">Column</th>
                          <th className="px-4 py-2 text-xs font-semibold text-slate-600">Type</th>
                          <th className="px-4 py-2 text-xs font-semibold text-slate-600">Constraints</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {activeTable.columns.map((col) => (
                          <tr key={col.name}>
                            <td className="px-4 py-2 font-mono text-xs font-medium text-slate-900">
                              {col.name}
                            </td>
                            <td className="px-4 py-2 font-mono text-xs text-slate-600">
                              {col.type}
                            </td>
                            <td className="px-4 py-2 text-xs text-slate-500">
                              {[col.pk ? 'PRIMARY KEY' : null, col.notnull ? 'NOT NULL' : null]
                                .filter(Boolean)
                                .join(' · ') || 'NULLABLE'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div>
                  <h3 className="text-xs font-semibold text-slate-500 mb-2">
                    Sample Rows (First 5)
                  </h3>
                  <div className="overflow-x-auto border border-slate-200 rounded-lg">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200">
                          {activeTable.columns.map((col) => (
                            <th
                              key={col.name}
                              className="px-3 py-2 font-mono text-xs font-semibold text-slate-700 whitespace-nowrap"
                            >
                              {col.name}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {activeTable.sampleRows.map((row, i) => (
                          <tr key={i}>
                            {activeTable.columns.map((col) => (
                              <td
                                key={col.name}
                                className="px-3 py-2 font-mono text-xs text-slate-700 whitespace-nowrap"
                              >
                                {row[col.name] === null ? (
                                  <span className="text-slate-400">NULL</span>
                                ) : (
                                  String(row[col.name])
                                )}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
};
