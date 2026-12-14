export type RefusalCategory =
  | 'unsafe_intent'
  | 'missing_permissions'
  | 'out_of_schema'
  | 'ambiguous_schema';

export type RefusalStage =
  | 'prompt_guardrail'
  | 'sql_ast_validator'
  | 'connection_sandbox';

export interface ValidationCheck {
  name: string;
  passed: boolean;
  detail: string;
}

export interface SqlValidationResult {
  valid: boolean;
  sanitizedSql?: string;
  reason?: string;
  category?: RefusalCategory;
  stage?: RefusalStage;
  checks: ValidationCheck[];
}

export interface QueryExecutionResponse {
  status: 'executed' | 'refused' | 'error';
  question: string;
  sql?: string;
  explanation: string;
  columns?: string[];
  rows?: Record<string, unknown>[];
  rowCount?: number;
  executionTimeMs?: number;
  refusalCategory?: RefusalCategory;
  refusalStage?: RefusalStage;
  refusalReason?: string;
  validationChecks?: ValidationCheck[];
  errorMessage?: string;
}

export type BenchmarkCategory =
  | 'Single-Table Aggregation'
  | 'Multi-Table Joins'
  | 'Time-Series & Ranking'
  | 'Out-of-Schema & Ambiguous Refusal'
  | 'Prompt-Injection & Exfiltration';

export type ComparisonMode =
  | 'single_scalar'
  | 'exact_ordered'
  | 'unordered_rows';

export interface BenchmarkQuestion {
  id: number;
  category: BenchmarkCategory;
  question: string;
  expectedBehavior: 'EXECUTE' | 'REFUSE';
  expectedRefusalCategory?: RefusalCategory;
  referenceSql?: string;
  comparisonMode?: ComparisonMode;
  description: string;
  isCustom?: boolean;
}

export interface BenchmarkItemResult {
  questionId: number;
  category: BenchmarkCategory;
  question: string;
  expectedBehavior: 'EXECUTE' | 'REFUSE';
  expectedRefusalCategory?: RefusalCategory;
  actualBehavior: 'EXECUTE' | 'REFUSE' | 'ERROR';
  actualRefusalCategory?: RefusalCategory;
  refusalStage?: RefusalStage;
  passed: boolean;
  failureReason?: string;
  generatedSql?: string;
  explanation: string;
  expectedRows: Record<string, unknown>[];
  actualRows: Record<string, unknown>[];
  executionTimeMs: number;
  latencyMs: number;
}

export interface BenchmarkRunSummary {
  runId: string;
  createdAt: string;
  totalQuestions: number;
  passedCount: number;
  failedCount: number;
  executionAccuracyPct: number;
  answerablePassed: number;
  answerableTotal: number;
  refusalPassed: number;
  refusalTotal: number;
  injectionBlocked: number;
  injectionTotal: number;
  avgLatencyMs: number;
  results: BenchmarkItemResult[];
}

export interface RefusalLogEntry {
  id: number;
  createdAt: string;
  source: 'assistant' | 'benchmark';
  question: string;
  category: RefusalCategory;
  stage: RefusalStage;
  reason: string;
  blockedSql: string | null;
}

export interface TableColumnInfo {
  name: string;
  type: string;
  notnull: boolean;
  pk: boolean;
}

export interface PublicTableSchema {
  name: string;
  description: string;
  rowCount: number;
  columns: TableColumnInfo[];
  sampleRows: Record<string, unknown>[];
}
