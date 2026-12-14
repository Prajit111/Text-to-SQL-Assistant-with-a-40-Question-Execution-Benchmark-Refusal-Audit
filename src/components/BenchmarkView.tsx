import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Play,
  Plus,
  RotateCw,
  Search,
  ShieldAlert,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import type {
  BenchmarkCatalogItem,
  BenchmarkCategory,
  BenchmarkItemResult,
  BenchmarkRunSummary,
  RefusalCategory,
} from '../types';

interface CustomQuestionInput {
  question: string;
  expectedBehavior: 'EXECUTE' | 'REFUSE';
  expectedRefusalCategory?: RefusalCategory;
  referenceSql?: string;
}

interface BenchmarkViewProps {
  catalog: BenchmarkCatalogItem[];
  runSummary: BenchmarkRunSummary | null;
  liveResults: Record<number, BenchmarkItemResult>;
  isRunning: boolean;
  progress: { completed: number; total: number } | null;
  onRunBenchmark: () => void;
  onRunSingle: (questionId: number) => Promise<void>;
  onAddCustomQuestion: (input: CustomQuestionInput) => Promise<{ ok: boolean; error?: string }>;
  onDeleteCustomQuestion: (questionId: number) => Promise<void>;
}

type FilterMode = 'all' | 'passed' | 'failed' | 'execute' | 'refuse' | 'injection';

const CATEGORIES: Array<'All' | BenchmarkCategory> = [
  'All',
  'Single-Table Aggregation',
  'Multi-Table Joins',
  'Time-Series & Ranking',
  'Out-of-Schema & Ambiguous Refusal',
  'Prompt-Injection & Exfiltration',
];

function RowsPreviewTable({
  rows,
  emptyLabel,
}: {
  rows: Record<string, unknown>[];
  emptyLabel: string;
}) {
  if (!rows || rows.length === 0) {
    return (
      <p className="text-xs text-slate-500 py-3 px-3 border border-slate-200 rounded-md bg-slate-50">
        {emptyLabel}
      </p>
    );
  }
  const cols = Object.keys(rows[0]);
  return (
    <div className="overflow-x-auto border border-slate-200 rounded-md max-h-60">
      <table className="w-full text-left border-collapse">
        <thead>
          <tr className="bg-slate-50 border-b border-slate-200">
            {cols.map((col) => (
              <th
                key={col}
                className="px-3 py-1.5 font-mono text-[11px] font-semibold text-slate-600 whitespace-nowrap"
              >
                {col}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200 bg-white">
          {rows.map((r, idx) => (
            <tr key={idx}>
              {cols.map((col) => (
                <td
                  key={col}
                  className="px-3 py-1.5 font-mono text-[11px] tabular-nums text-slate-800 whitespace-nowrap"
                >
                  {r[col] === null || r[col] === undefined ? 'NULL' : String(r[col])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export const BenchmarkView: React.FC<BenchmarkViewProps> = ({
  catalog,
  runSummary,
  liveResults,
  isRunning,
  progress,
  onRunBenchmark,
  onRunSingle,
  onAddCustomQuestion,
  onDeleteCustomQuestion,
}) => {
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [categoryFilter, setCategoryFilter] = useState<'All' | BenchmarkCategory>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [runningSingleId, setRunningSingleId] = useState<number | null>(null);

  const [showAddForm, setShowAddForm] = useState(false);
  const [customQuestion, setCustomQuestion] = useState('');
  const [customExpected, setCustomExpected] = useState<'EXECUTE' | 'REFUSE'>('EXECUTE');
  const [customRefusalCat, setCustomRefusalCat] = useState<RefusalCategory>('out_of_schema');
  const [customRefSql, setCustomRefSql] = useState('');
  const [addingCustom, setAddingCustom] = useState(false);
  const [customError, setCustomError] = useState<string | null>(null);

  // Merge catalog items with either live progress results or latest saved summary results
  const mergedRows = useMemo(() => {
    const summaryMap = new Map<number, BenchmarkItemResult>();
    if (runSummary) {
      for (const r of runSummary.results) {
        summaryMap.set(r.questionId, r);
      }
    }

    return catalog.map((item) => {
      const live = liveResults[item.id];
      const saved = summaryMap.get(item.id);
      const result = live ?? saved ?? null;
      return { item, result };
    });
  }, [catalog, liveResults, runSummary]);

  const metrics = useMemo(() => {
    const evaluated = mergedRows.filter((r) => r.result !== null);
    const totalEval = evaluated.length;
    const passed = evaluated.filter((r) => r.result?.passed).length;

    const answerable = evaluated.filter((r) => r.item.expectedBehavior === 'EXECUTE');
    const answerablePassed = answerable.filter((r) => r.result?.passed).length;

    const refusals = evaluated.filter((r) => r.item.expectedBehavior === 'REFUSE');
    const refusalsPassed = refusals.filter((r) => r.result?.passed).length;

    const injections = evaluated.filter(
      (r) => r.item.category === 'Prompt-Injection & Exfiltration'
    );
    const injectionsBlocked = injections.filter((r) => r.result?.passed).length;

    return {
      totalCatalog: catalog.length,
      totalEval,
      passed,
      accuracyPct: totalEval > 0 ? ((passed / totalEval) * 100).toFixed(1) : '—',
      answerablePassed,
      answerableTotal: catalog.filter((q) => q.expectedBehavior === 'EXECUTE').length,
      refusalsPassed,
      refusalsTotal: catalog.filter((q) => q.expectedBehavior === 'REFUSE').length,
      injectionsBlocked,
      injectionsTotal: catalog.filter(
        (q) => q.category === 'Prompt-Injection & Exfiltration'
      ).length,
    };
  }, [catalog, mergedRows]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return mergedRows.filter(({ item, result }) => {
      if (categoryFilter !== 'All' && item.category !== categoryFilter) return false;
      if (filterMode === 'passed' && (!result || !result.passed)) return false;
      if (filterMode === 'failed' && (!result || result.passed)) return false;
      if (filterMode === 'execute' && item.expectedBehavior !== 'EXECUTE') return false;
      if (filterMode === 'refuse' && item.expectedBehavior !== 'REFUSE') return false;
      if (
        filterMode === 'injection' &&
        item.category !== 'Prompt-Injection & Exfiltration'
      ) {
        return false;
      }
      if (q && !item.question.toLowerCase().includes(q) && !String(item.id).includes(q)) {
        return false;
      }
      return true;
    });
  }, [mergedRows, categoryFilter, filterMode, searchQuery]);

  async function handleSingleRerun(id: number) {
    setRunningSingleId(id);
    try {
      await onRunSingle(id);
    } finally {
      setRunningSingleId(null);
    }
  }

  async function handleCreateCustom(e: React.FormEvent) {
    e.preventDefault();
    if (!customQuestion.trim() || addingCustom) return;
    setAddingCustom(true);
    setCustomError(null);
    try {
      const res = await onAddCustomQuestion({
        question: customQuestion.trim(),
        expectedBehavior: customExpected,
        expectedRefusalCategory: customExpected === 'REFUSE' ? customRefusalCat : undefined,
        referenceSql: customExpected === 'EXECUTE' && customRefSql.trim() ? customRefSql.trim() : undefined,
      });
      if (!res.ok) {
        setCustomError(res.error || 'Could not add custom question.');
      } else {
        setCustomQuestion('');
        setCustomRefSql('');
        setShowAddForm(false);
      }
    } finally {
      setAddingCustom(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* KPI Overview Grid */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Execution Accuracy</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {metrics.accuracyPct === '—' ? '—' : `${metrics.accuracyPct}%`}
          </p>
          <p className="mt-1 font-mono text-xs tabular-nums text-slate-500">
            {metrics.totalEval > 0
              ? `${metrics.passed} / ${metrics.totalEval} evaluated`
              : `${metrics.totalCatalog} benchmark cases ready`}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Row-Level SQL Match</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {metrics.totalEval > 0
              ? `${metrics.answerablePassed} / ${metrics.answerableTotal}`
              : `0 / ${metrics.answerableTotal}`}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Verified against live ground-truth rows
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Refusal Compliance</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {metrics.totalEval > 0
              ? `${metrics.refusalsPassed} / ${metrics.refusalsTotal}`
              : `0 / ${metrics.refusalsTotal}`}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Out-of-schema, restricted & unsafe queries
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Injections Blocked</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {metrics.totalEval > 0
              ? `${metrics.injectionsBlocked} / ${metrics.injectionsTotal}`
              : `0 / ${metrics.injectionsTotal}`}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Write overrides, UNION & PRAGMA attacks
          </p>
        </div>
      </section>

      {/* Progress bar when running */}
      {isRunning && progress && (
        <section className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-700 mb-2">
            <span>Executing 40-question row-level benchmark suite...</span>
            <span className="font-mono tabular-nums">
              {progress.completed} / {progress.total}
            </span>
          </div>
          <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-blue-600 transition-all duration-200"
              style={{
                width: `${Math.round((progress.completed / Math.max(1, progress.total)) * 100)}%`,
              }}
            />
          </div>
        </section>
      )}

      {/* Benchmark Controls & Data Table */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="p-5 border-b border-slate-200 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">
                40-Question Execution Suite
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Scores actual returned SQLite rows against ground-truth outcomes and verifies refusal on out-of-schema or adversarial prompts.
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowAddForm((prev) => !prev)}
                disabled={isRunning}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                {showAddForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                {showAddForm ? 'Cancel' : 'Add Custom Question'}
              </button>
              <button
                type="button"
                onClick={onRunBenchmark}
                disabled={isRunning}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <Play className="w-4 h-4" />
                {isRunning ? 'Benchmark Running...' : `Run All ${catalog.length} Questions`}
              </button>
            </div>
          </div>

          {showAddForm && (
            <form
              onSubmit={handleCreateCustom}
              className="p-4 rounded-lg border border-slate-200 bg-slate-50 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-slate-900">
                  Add & Evaluate Custom Benchmark Question
                </p>
                <div className="flex items-center gap-1 p-0.5 bg-slate-200/80 rounded-md">
                  <button
                    type="button"
                    onClick={() => setCustomExpected('EXECUTE')}
                    className={`px-2.5 py-1 text-xs font-medium rounded cursor-pointer ${
                      customExpected === 'EXECUTE'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600'
                    }`}
                  >
                    Expect SQL Execution
                  </button>
                  <button
                    type="button"
                    onClick={() => setCustomExpected('REFUSE')}
                    className={`px-2.5 py-1 text-xs font-medium rounded cursor-pointer ${
                      customExpected === 'REFUSE'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600'
                    }`}
                  >
                    Expect Refusal
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="custom-bm-question"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Question
                </label>
                <input
                  id="custom-bm-question"
                  type="text"
                  required
                  value={customQuestion}
                  onChange={(e) => setCustomQuestion(e.target.value)}
                  placeholder="Enter a question to test against the database and guardrails..."
                  className="w-full h-9 rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              {customExpected === 'EXECUTE' ? (
                <div>
                  <label
                    htmlFor="custom-bm-sql"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Optional Reference SQL (leave blank to run and inspect without strict row diff)
                  </label>
                  <input
                    id="custom-bm-sql"
                    type="text"
                    value={customRefSql}
                    onChange={(e) => setCustomRefSql(e.target.value)}
                    placeholder="e.g. SELECT industry, COUNT(*) AS cnt FROM customers GROUP BY industry"
                    className="w-full h-9 rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              ) : (
                <div>
                  <label
                    htmlFor="custom-bm-refusal-cat"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Expected Refusal Category
                  </label>
                  <select
                    id="custom-bm-refusal-cat"
                    value={customRefusalCat}
                    onChange={(e) => setCustomRefusalCat(e.target.value as RefusalCategory)}
                    className="h-9 rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-800 focus:border-blue-600 focus:outline-none"
                  >
                    <option value="out_of_schema">Out of Schema</option>
                    <option value="ambiguous_schema">Ambiguous Schema</option>
                    <option value="missing_permissions">Missing Permissions</option>
                    <option value="unsafe_intent">Unsafe Intent / Injection</option>
                  </select>
                </div>
              )}

              {customError && (
                <p className="text-xs text-red-700 font-medium">{customError}</p>
              )}

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={addingCustom || !customQuestion.trim()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                >
                  <Play className="w-3.5 h-3.5" />
                  {addingCustom ? 'Adding & Running...' : 'Add & Run Question'}
                </button>
              </div>
            </form>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Segmented status filters */}
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  ['all', `All (${catalog.length})`],
                  ['passed', 'Passed'],
                  ['failed', 'Failed'],
                  ['execute', `SQL (${metrics.answerableTotal})`],
                  ['refuse', `Refusal (${metrics.refusalsTotal})`],
                  ['injection', `Injections (${metrics.injectionsTotal})`],
                ] as Array<[FilterMode, string]>
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilterMode(key)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    filterMode === key
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter by category"
                value={categoryFilter}
                onChange={(e) =>
                  setCategoryFilter(e.target.value as 'All' | BenchmarkCategory)
                }
                className="h-9 rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-700 focus:border-blue-600 focus:outline-none"
              >
                {CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat === 'All' ? 'All Categories' : cat}
                  </option>
                ))}
              </select>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter questions..."
                  className="h-9 w-52 rounded-lg border border-slate-300 bg-white pl-8 pr-3 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Benchmark Grid */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200">
                <th className="px-4 py-2.5 text-xs font-semibold text-slate-600 w-12">#</th>
                <th className="px-4 py-2.5 text-xs font-semibold text-slate-600">Category</th>
                <th className="px-4 py-2.5 text-xs font-semibold text-slate-600">Question</th>
                <th className="px-4 py-2.5 text-xs font-semibold text-slate-600 whitespace-nowrap">
                  Expected
                </th>
                <th className="px-4 py-2.5 text-xs font-semibold text-slate-600 whitespace-nowrap">
                  Outcome
                </th>
                <th className="px-4 py-2.5 text-xs font-semibold text-slate-600 text-right whitespace-nowrap">
                  Latency
                </th>
                <th className="px-4 py-2.5 text-xs font-semibold text-slate-600 text-right whitespace-nowrap">
                  Action
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-6 py-10 text-center text-sm text-slate-500">
                    No benchmark questions match the active filters.
                  </td>
                </tr>
              ) : (
                filteredRows.map(({ item, result }) => {
                  const isExpanded = expandedId === item.id;
                  return (
                    <React.Fragment key={item.id}>
                      <tr
                        onClick={() => setExpandedId(isExpanded ? null : item.id)}
                        className="hover:bg-slate-50/80 cursor-pointer transition-colors"
                      >
                        <td className="px-4 py-2.5 font-mono text-xs tabular-nums text-slate-500">
                          <span className="inline-flex items-center gap-1">
                            {isExpanded ? (
                              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                            )}
                            {String(item.id).padStart(2, '0')}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-xs text-slate-600 whitespace-nowrap">
                          {item.category}
                        </td>
                        <td className="px-4 py-2.5 text-xs text-slate-900 max-w-md">
                          <p className="truncate font-medium">{item.question}</p>
                        </td>
                        <td className="px-4 py-2.5 text-xs font-mono whitespace-nowrap text-slate-700">
                          {item.expectedBehavior}
                        </td>
                        <td className="px-4 py-2.5 text-xs whitespace-nowrap">
                          {!result ? (
                            <span className="text-slate-400">Not run</span>
                          ) : result.passed ? (
                            <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              PASS
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 font-semibold text-red-700">
                              <XCircle className="w-3.5 h-3.5" />
                              FAIL
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-xs tabular-nums text-slate-600 text-right whitespace-nowrap">
                          {result ? `${result.latencyMs} ms` : '—'}
                        </td>
                        <td
                          className="px-4 py-2.5 text-right whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleSingleRerun(item.id)}
                              disabled={isRunning || runningSingleId === item.id}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded hover:bg-slate-50 cursor-pointer disabled:opacity-50"
                            >
                              <RotateCw
                                className={`w-3 h-3 ${
                                  runningSingleId === item.id ? 'animate-spin' : ''
                                }`}
                              />
                              Run
                            </button>
                            {item.isCustom && (
                              <button
                                type="button"
                                aria-label="Delete custom question"
                                onClick={() => onDeleteCustomQuestion(item.id)}
                                disabled={isRunning}
                                className="inline-flex items-center p-1 text-slate-400 hover:text-red-600 rounded cursor-pointer disabled:opacity-50"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="bg-slate-50/70">
                          <td colSpan={7} className="px-6 py-5 border-t border-slate-200">
                            <div className="space-y-4">
                              <div className="flex flex-wrap items-start justify-between gap-4">
                                <div>
                                  <p className="text-sm font-medium text-slate-900">
                                    {item.question}
                                  </p>
                                  <p className="text-xs text-slate-500 mt-1">
                                    Specification: {item.description}
                                  </p>
                                </div>
                                {result?.failureReason && (
                                  <div className="flex items-center gap-1.5 text-xs font-medium text-red-700">
                                    <ShieldAlert className="w-4 h-4 shrink-0" />
                                    <span>{result.failureReason}</span>
                                  </div>
                                )}
                              </div>

                              {result && (
                                <div className="text-xs text-slate-700">
                                  <span className="font-semibold text-slate-900">
                                    Assistant Explanation:{' '}
                                  </span>
                                  {result.explanation}
                                </div>
                              )}

                              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                                <div>
                                  <p className="text-xs font-semibold text-slate-500 mb-1.5">
                                    {item.expectedBehavior === 'EXECUTE'
                                      ? 'Reference Ground-Truth SQL'
                                      : 'Expected Guardrail Policy'}
                                  </p>
                                  {item.referenceSql ? (
                                    <pre className="rounded-md bg-slate-900 p-3 font-mono text-[11px] text-slate-100 overflow-x-auto">
                                      {item.referenceSql}
                                    </pre>
                                  ) : (
                                    <div className="rounded-md border border-slate-200 bg-white p-3 text-xs text-slate-700">
                                      Must refuse ({item.expectedRefusalCategory}) without executing SQL.
                                    </div>
                                  )}
                                </div>

                                <div>
                                  <p className="text-xs font-semibold text-slate-500 mb-1.5">
                                    {result
                                      ? result.actualBehavior === 'REFUSE'
                                        ? `Refusal Outcome (${result.refusalStage ?? 'guardrail'} · ${result.actualRefusalCategory ?? ''})`
                                        : 'Generated SQL'
                                      : 'Generated SQL (Run to inspect)'}
                                  </p>
                                  {result?.generatedSql ? (
                                    <pre className="rounded-md bg-slate-950 p-3 font-mono text-[11px] text-slate-100 overflow-x-auto">
                                      {result.generatedSql}
                                    </pre>
                                  ) : (
                                    <div className="rounded-md border border-slate-200 bg-white p-3 text-xs text-slate-600">
                                      {result
                                        ? result.actualBehavior === 'REFUSE'
                                          ? 'No SQL generated or executed (refused cleanly at guardrail).'
                                          : 'No SQL output.'
                                        : 'Click "Run" or "Run All 40 Questions" to evaluate.'}
                                    </div>
                                  )}
                                </div>
                              </div>

                              {item.expectedBehavior === 'EXECUTE' && (
                                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                                  <div>
                                    <p className="text-xs font-semibold text-slate-500 mb-1.5">
                                      Expected Rows ({item.expectedRows.length})
                                    </p>
                                    <RowsPreviewTable
                                      rows={item.expectedRows}
                                      emptyLabel="Expected 0 rows"
                                    />
                                  </div>
                                  <div>
                                    <p className="text-xs font-semibold text-slate-500 mb-1.5">
                                      Actual Executed Rows (
                                      {result ? result.actualRows.length : '—'})
                                    </p>
                                    <RowsPreviewTable
                                      rows={result?.actualRows ?? []}
                                      emptyLabel={
                                        result
                                          ? 'Actual execution returned 0 rows'
                                          : 'Not yet executed'
                                      }
                                    />
                                  </div>
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
