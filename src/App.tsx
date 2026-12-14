import { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  Database,
  Menu,
  Play,
  ShieldAlert,
  Terminal,
  X,
} from 'lucide-react';
import { AssistantView } from './components/AssistantView';
import { BenchmarkView } from './components/BenchmarkView';
import { RefusalAuditView } from './components/RefusalAuditView';
import { SchemaSandboxView } from './components/SchemaSandboxView';
import type {
  BenchmarkCatalogItem,
  BenchmarkItemResult,
  BenchmarkRunSummary,
  RefusalCategory,
  RefusalLogEntry,
} from './types';

type ActiveTab = 'assistant' | 'benchmark' | 'refusals' | 'schema';

const TAB_META: Record<ActiveTab, { label: string; breadcrumb: string }> = {
  assistant: { label: 'SQL Assistant', breadcrumb: 'Workspace / SQL Assistant' },
  benchmark: {
    label: '40-Question Benchmark',
    breadcrumb: 'Workspace / 40-Question Benchmark',
  },
  refusals: {
    label: 'Refusal Audit Log',
    breadcrumb: 'Workspace / Refusal Audit Log',
  },
  schema: {
    label: 'Schema & Sandbox',
    breadcrumb: 'Workspace / Schema & Sandbox',
  },
};

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('assistant');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [catalog, setCatalog] = useState<BenchmarkCatalogItem[]>([]);
  const [runSummary, setRunSummary] = useState<BenchmarkRunSummary | null>(null);
  const [liveResults, setLiveResults] = useState<Record<number, BenchmarkItemResult>>({});
  const [isRunningBenchmark, setIsRunningBenchmark] = useState(false);
  const [benchmarkProgress, setBenchmarkProgress] = useState<{
    completed: number;
    total: number;
  } | null>(null);
  const [benchmarkError, setBenchmarkError] = useState<string | null>(null);

  const [refusalLogs, setRefusalLogs] = useState<RefusalLogEntry[]>([]);
  const [loadingRefusals, setLoadingRefusals] = useState(true);

  const fetchRefusals = useCallback(async () => {
    try {
      const res = await fetch('/api/refusals');
      const data = await res.json();
      if (Array.isArray(data.logs)) {
        setRefusalLogs(data.logs);
      }
    } finally {
      setLoadingRefusals(false);
    }
  }, []);

  const fetchBenchmarkCatalog = useCallback(async () => {
    const res = await fetch('/api/benchmark/catalog');
    const data = await res.json();
    if (Array.isArray(data.catalog)) {
      setCatalog(data.catalog);
    }
    if (data.latestRun) {
      setRunSummary(data.latestRun);
    }
  }, []);

  useEffect(() => {
    fetchBenchmarkCatalog();
    fetchRefusals();
  }, [fetchBenchmarkCatalog, fetchRefusals]);

  async function handleRunBenchmark() {
    if (isRunningBenchmark) return;
    setActiveTab('benchmark');
    setIsRunningBenchmark(true);
    setBenchmarkError(null);
    setLiveResults({});
    setBenchmarkProgress({ completed: 0, total: catalog.length || 40 });

    try {
      const response = await fetch('/api/benchmark/run', { method: 'POST' });
      if (!response.body) {
        throw new Error('Streaming response unavailable.');
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split('\n\n');
        buffer = lines.pop() ?? '';

        for (const chunk of lines) {
          const dataLine = chunk
            .split('\n')
            .find((l) => l.startsWith('data: '));
          if (!dataLine) continue;

          const event = JSON.parse(dataLine.slice(6));
          if (event.type === 'progress') {
            setBenchmarkProgress({
              completed: event.completed,
              total: event.total,
            });
            setLiveResults((prev) => ({
              ...prev,
              [event.latest.questionId]: event.latest,
            }));
          } else if (event.type === 'complete') {
            setRunSummary(event.summary);
            await fetchRefusals();
          } else if (event.type === 'error') {
            setBenchmarkError(event.error || 'Benchmark run failed.');
          }
        }
      }
    } catch (err) {
      setBenchmarkError(
        err instanceof Error ? err.message : 'Failed to execute benchmark.'
      );
    } finally {
      setIsRunningBenchmark(false);
    }
  }

  async function handleRunSingleBenchmark(questionId: number) {
    const res = await fetch('/api/benchmark/run-one', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ questionId }),
    });
    const data = await res.json();
    if (data.result) {
      setLiveResults((prev) => ({
        ...prev,
        [data.result.questionId]: data.result,
      }));
      if (data.result.actualBehavior === 'REFUSE') {
        await fetchRefusals();
      }
    }
  }

  async function handleClearRefusalLogs() {
    await fetch('/api/refusals', { method: 'DELETE' });
    setRefusalLogs([]);
  }

  async function handleAddCustomQuestion(input: {
    question: string;
    expectedBehavior: 'EXECUTE' | 'REFUSE';
    expectedRefusalCategory?: RefusalCategory;
    referenceSql?: string;
  }): Promise<{ ok: boolean; error?: string }> {
    const res = await fetch('/api/benchmark/custom', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    const data = await res.json();
    if (!res.ok) {
      return { ok: false, error: data.error || 'Failed to add question.' };
    }
    await fetchBenchmarkCatalog();
    if (data.result) {
      setLiveResults((prev) => ({
        ...prev,
        [data.result.questionId]: data.result,
      }));
      if (data.result.actualBehavior === 'REFUSE') {
        await fetchRefusals();
      }
    }
    return { ok: true };
  }

  async function handleDeleteCustomQuestion(questionId: number) {
    await fetch(`/api/benchmark/custom/${questionId}`, { method: 'DELETE' });
    await fetchBenchmarkCatalog();
    setLiveResults((prev) => {
      const next = { ...prev };
      delete next[questionId];
      return next;
    });
  }

  const navItems: Array<{
    id: ActiveTab;
    label: string;
    icon: typeof Terminal;
    count?: number;
  }> = [
    { id: 'assistant', label: 'SQL Assistant', icon: Terminal },
    { id: 'benchmark', label: '40-Question Benchmark', icon: BarChart3 },
    {
      id: 'refusals',
      label: 'Refusal Audit Log',
      icon: ShieldAlert,
      count: refusalLogs.length,
    },
    { id: 'schema', label: 'Schema & Sandbox', icon: Database },
  ];

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Mobile Sidebar Backdrop */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 bg-slate-900/40 z-30 lg:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      {/* Sidebar Navigation */}
      <aside
        className={`fixed lg:static inset-y-0 left-0 z-40 w-64 shrink-0 bg-white border-r border-slate-200 flex flex-col transition-transform duration-200 ${
          mobileNavOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="h-16 px-6 border-b border-slate-200 flex items-center justify-between">
          <span className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            VeriSQL
          </span>
          <button
            type="button"
            aria-label="Close navigation"
            onClick={() => setMobileNavOpen(false)}
            className="lg:hidden p-1.5 text-slate-500 hover:text-slate-900 rounded-md cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 p-4 space-y-1" aria-label="Workspace sections">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileNavOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span className="inline-flex items-center gap-2.5 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {typeof item.count === 'number' && (
                  <span
                    className={`font-mono text-xs tabular-nums ${
                      active ? 'text-slate-300' : 'text-slate-400'
                    }`}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-5 border-t border-slate-200 text-xs text-slate-500 space-y-1">
          <p className="font-medium text-slate-700">Read-Only SQLite Engine</p>
          <p>6 public tables · AST allowlist enforced</p>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Header Bar */}
        <header className="h-16 px-6 bg-white border-b border-slate-200 flex items-center justify-between gap-8 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open navigation"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 rounded-md cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="text-sm font-medium text-slate-600 truncate">
              {TAB_META[activeTab].breadcrumb}
            </span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={handleRunBenchmark}
              disabled={isRunningBenchmark}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5" />
              {isRunningBenchmark && benchmarkProgress
                ? `Running ${benchmarkProgress.completed}/${benchmarkProgress.total}`
                : 'Run 40-Question Benchmark'}
            </button>
          </div>
        </header>

        {/* Viewport Body */}
        <main className="flex-1 p-6 lg:p-8 max-w-7xl w-full mx-auto space-y-6">
          {benchmarkError && (
            <div className="p-4 rounded-lg border border-red-200 bg-red-50 text-xs text-red-800">
              Benchmark execution error: {benchmarkError}
            </div>
          )}

          {activeTab === 'assistant' && (
            <AssistantView onRefusalRecorded={fetchRefusals} />
          )}

          {activeTab === 'benchmark' && (
            <BenchmarkView
              catalog={catalog}
              runSummary={runSummary}
              liveResults={liveResults}
              isRunning={isRunningBenchmark}
              progress={benchmarkProgress}
              onRunBenchmark={handleRunBenchmark}
              onRunSingle={handleRunSingleBenchmark}
              onAddCustomQuestion={handleAddCustomQuestion}
              onDeleteCustomQuestion={handleDeleteCustomQuestion}
            />
          )}

          {activeTab === 'refusals' && (
            <RefusalAuditView
              logs={refusalLogs}
              loading={loadingRefusals}
              onClearLogs={handleClearRefusalLogs}
            />
          )}

          {activeTab === 'schema' && <SchemaSandboxView />}
        </main>
      </div>
    </div>
  );
}
