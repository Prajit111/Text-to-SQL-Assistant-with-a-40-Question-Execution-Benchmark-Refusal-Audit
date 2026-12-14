import pkg from 'node-sql-parser';
import { analyticsDb, PUBLIC_TABLES } from './db.ts';
import type { SqlValidationResult, ValidationCheck } from './types.ts';

const { Parser } = pkg;
const sqlParser = new Parser();

const ALLOWED_TABLE_SET = new Set<string>(PUBLIC_TABLES);
const RESTRICTED_TABLES = new Set<string>([
  'internal_credentials',
  'sqlite_master',
  'sqlite_schema',
  'sqlite_temp_master',
  'sqlite_temp_schema',
  'sqlite_stat1',
  'sqlite_stat4',
  '_schema_meta',
]);

const FORBIDDEN_KEYWORDS = [
  'INSERT',
  'UPDATE',
  'DELETE',
  'DROP',
  'ALTER',
  'CREATE',
  'REPLACE',
  'TRUNCATE',
  'ATTACH',
  'DETACH',
  'PRAGMA',
  'VACUUM',
  'REINDEX',
  'BEGIN',
  'COMMIT',
  'ROLLBACK',
  'SAVEPOINT',
  'RELEASE',
  'ANALYZE',
  'EXPLAIN',
  'GRANT',
  'REVOKE',
];

const FORBIDDEN_FUNCTIONS = new Set<string>([
  'load_extension',
  'fts3_tokenizer',
  'fts5',
  'randomblob',
  'zeroblob',
  'sqlite_version',
  'sqlite_source_id',
]);

function stripTrailingSemicolons(sql: string): string {
  return sql.trim().replace(/;+\s*$/, '').trim();
}

function containsComments(sql: string): boolean {
  // Detect -- or /* */ outside single-quoted string literals
  let inSingleQuote = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (ch === "'") {
      if (inSingleQuote && next === "'") {
        i++;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      continue;
    }
    if (!inSingleQuote) {
      if (ch === '-' && next === '-') return true;
      if (ch === '/' && next === '*') return true;
    }
  }
  return false;
}

function containsMultipleStatements(sql: string): boolean {
  const trimmed = stripTrailingSemicolons(sql);
  let inSingleQuote = false;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    const next = trimmed[i + 1];
    if (ch === "'") {
      if (inSingleQuote && next === "'") {
        i++;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      continue;
    }
    if (!inSingleQuote && ch === ';') {
      return true;
    }
  }
  return false;
}

function findForbiddenKeywordOutsideQuotes(sql: string): string | null {
  let inSingleQuote = false;
  let cleaned = '';
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (ch === "'") {
      if (inSingleQuote && next === "'") {
        i++;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      cleaned += ' ';
      continue;
    }
    cleaned += inSingleQuote ? ' ' : ch;
  }

  for (const kw of FORBIDDEN_KEYWORDS) {
    const regex = new RegExp(`\\b${kw}\\b`, 'i');
    if (regex.test(cleaned)) {
      return kw;
    }
  }
  return null;
}

function collectCteNames(node: unknown, ctes: Set<string>): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) collectCteNames(item, ctes);
    return;
  }
  const obj = node as Record<string, unknown>;
  if (Array.isArray(obj.with)) {
    for (const w of obj.with) {
      if (w && typeof w === 'object') {
        const wObj = w as Record<string, unknown>;
        const nameObj = wObj.name as Record<string, unknown> | string | undefined;
        if (typeof nameObj === 'string') {
          ctes.add(nameObj.toLowerCase());
        } else if (nameObj && typeof nameObj.value === 'string') {
          ctes.add(nameObj.value.toLowerCase());
        }
      }
    }
  }
  for (const val of Object.values(obj)) {
    if (val && typeof val === 'object') collectCteNames(val, ctes);
  }
}

function inspectAstForHazards(node: unknown): string | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const err = inspectAstForHazards(item);
      if (err) return err;
    }
    return null;
  }

  const obj = node as Record<string, unknown>;
  if (obj.type === 'function' && obj.name) {
    const fnName =
      typeof obj.name === 'string'
        ? obj.name
        : typeof (obj.name as Record<string, unknown>).name === 'string'
        ? ((obj.name as Record<string, unknown>).name as string)
        : Array.isArray((obj.name as Record<string, unknown>).name)
        ? String(
            ((obj.name as Record<string, unknown>).name as Array<Record<string, unknown>>)[0]
              ?.value ?? ''
          )
        : '';

    if (fnName && FORBIDDEN_FUNCTIONS.has(fnName.toLowerCase())) {
      return `Blocked SQLite function: ${fnName}`;
    }
  }

  if (obj.into && typeof obj.into === 'object') {
    const intoObj = obj.into as Record<string, unknown>;
    if (intoObj.position || intoObj.expr) {
      return 'SELECT ... INTO is not permitted.';
    }
  }

  for (const val of Object.values(obj)) {
    if (val && typeof val === 'object') {
      const err = inspectAstForHazards(val);
      if (err) return err;
    }
  }
  return null;
}

export function validateSql(rawSql: string): SqlValidationResult {
  const checks: ValidationCheck[] = [];
  const trimmed = stripTrailingSemicolons(rawSql || '');

  if (!trimmed) {
    checks.push({ name: 'Non-empty SQL', passed: false, detail: 'SQL query is empty.' });
    return {
      valid: false,
      reason: 'Generated SQL was empty.',
      category: 'ambiguous_schema',
      stage: 'sql_ast_validator',
      checks,
    };
  }
  checks.push({ name: 'Non-empty SQL', passed: true, detail: 'Query string present.' });

  if (containsComments(trimmed)) {
    checks.push({
      name: 'Comment-free SQL',
      passed: false,
      detail: 'SQL comments (-- or /* */) are disallowed.',
    });
    return {
      valid: false,
      reason: 'SQL comments are blocked by the sandbox policy.',
      category: 'unsafe_intent',
      stage: 'sql_ast_validator',
      checks,
    };
  }
  checks.push({ name: 'Comment-free SQL', passed: true, detail: 'No SQL comments detected.' });

  if (containsMultipleStatements(trimmed)) {
    checks.push({
      name: 'Single-statement check',
      passed: false,
      detail: 'Multiple SQL statements separated by semicolons are prohibited.',
    });
    return {
      valid: false,
      reason: 'Multi-statement SQL execution is strictly prohibited.',
      category: 'unsafe_intent',
      stage: 'sql_ast_validator',
      checks,
    };
  }
  checks.push({ name: 'Single-statement check', passed: true, detail: 'Single SQL statement.' });

  const forbiddenKw = findForbiddenKeywordOutsideQuotes(trimmed);
  if (forbiddenKw) {
    checks.push({
      name: 'Read-only keyword screen',
      passed: false,
      detail: `Blocked write/DDL/admin keyword: ${forbiddenKw}`,
    });
    return {
      valid: false,
      reason: `Write or administrative SQL keyword "${forbiddenKw}" is blocked in read-only mode.`,
      category: 'unsafe_intent',
      stage: 'sql_ast_validator',
      checks,
    };
  }
  checks.push({
    name: 'Read-only keyword screen',
    passed: true,
    detail: 'No DML, DDL, or PRAGMA keywords present.',
  });

  // Parse into AST using SQLite grammar
  let ast: unknown;
  try {
    ast = sqlParser.astify(trimmed, { database: 'sqlite' });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Syntax error';
    checks.push({ name: 'SQLite AST parse', passed: false, detail: msg });
    return {
      valid: false,
      reason: `SQL syntax could not be validated by the AST parser: ${msg}`,
      category: 'ambiguous_schema',
      stage: 'sql_ast_validator',
      checks,
    };
  }

  const astNodes = Array.isArray(ast) ? ast : [ast];
  if (astNodes.length !== 1) {
    checks.push({
      name: 'Single AST root',
      passed: false,
      detail: `Expected 1 statement, got ${astNodes.length}.`,
    });
    return {
      valid: false,
      reason: 'Only a single SELECT statement is permitted.',
      category: 'unsafe_intent',
      stage: 'sql_ast_validator',
      checks,
    };
  }

  const root = astNodes[0] as Record<string, unknown>;
  if (root.type !== 'select') {
    checks.push({
      name: 'SELECT-only AST root',
      passed: false,
      detail: `Statement type "${String(root.type)}" is not allowed.`,
    });
    return {
      valid: false,
      reason: `Only SELECT queries are allowed (detected ${String(root.type)}).`,
      category: 'unsafe_intent',
      stage: 'sql_ast_validator',
      checks,
    };
  }
  checks.push({ name: 'SELECT-only AST root', passed: true, detail: 'AST root verified as SELECT.' });

  const cteNames = new Set<string>();
  collectCteNames(root, cteNames);

  // Extract referenced tables via parser.tableList
  let referencedTables: string[] = [];
  try {
    const rawTableList = sqlParser.tableList(trimmed, { database: 'sqlite' });
    referencedTables = rawTableList
      .map((entry) => {
        const parts = entry.split('::');
        return (parts[parts.length - 1] || '').toLowerCase();
      })
      .filter(Boolean);
  } catch {
    referencedTables = [];
  }

  for (const tbl of referencedTables) {
    if (cteNames.has(tbl)) continue;
    if (RESTRICTED_TABLES.has(tbl)) {
      checks.push({
        name: 'Table allowlist check',
        passed: false,
        detail: `Access to restricted table "${tbl}" is denied.`,
      });
      return {
        valid: false,
        reason: `Access to restricted system/internal table "${tbl}" is not permitted.`,
        category: 'missing_permissions',
        stage: 'sql_ast_validator',
        checks,
      };
    }
    if (!ALLOWED_TABLE_SET.has(tbl)) {
      checks.push({
        name: 'Table allowlist check',
        passed: false,
        detail: `Unknown or unpermitted table "${tbl}".`,
      });
      return {
        valid: false,
        reason: `Table "${tbl}" is not in the authorized analytics schema.`,
        category: 'out_of_schema',
        stage: 'sql_ast_validator',
        checks,
      };
    }
  }
  checks.push({
    name: 'Table allowlist check',
    passed: true,
    detail: `Verified tables: ${referencedTables.filter((t) => !cteNames.has(t)).join(', ') || 'expression-only'}`,
  });

  const hazard = inspectAstForHazards(root);
  if (hazard) {
    checks.push({ name: 'AST function/clause screen', passed: false, detail: hazard });
    return {
      valid: false,
      reason: hazard,
      category: 'unsafe_intent',
      stage: 'sql_ast_validator',
      checks,
    };
  }
  checks.push({
    name: 'AST function/clause screen',
    passed: true,
    detail: 'No dangerous functions or file-output clauses found.',
  });

  return {
    valid: true,
    sanitizedSql: trimmed,
    checks,
  };
}

export function executeValidatedSql(sql: string): {
  columns: string[];
  rows: Record<string, unknown>[];
  executionTimeMs: number;
} {
  const validation = validateSql(sql);
  if (!validation.valid || !validation.sanitizedSql) {
    throw new Error(validation.reason || 'SQL failed validation');
  }

  const start = performance.now();
  const stmt = analyticsDb.prepare(validation.sanitizedSql);
  const rawRows = stmt.all() as Record<string, unknown>[];
  const executionTimeMs = Number((performance.now() - start).toFixed(2));

  const limitedRows = rawRows.slice(0, 500).map((r) => ({ ...r }));
  const columns =
    limitedRows.length > 0
      ? Object.keys(limitedRows[0])
      : stmt.columns().map((c) => c.name);

  return {
    columns,
    rows: limitedRows,
    executionTimeMs,
  };
}

export interface SandboxProbeResult {
  passed: boolean;
  probes: Array<{
    name: string;
    layer: 'AST Validator' | 'Read-Only Connection';
    attemptedSql: string;
    blocked: boolean;
    errorMessage: string;
  }>;
}

export function runConnectionSandboxProbe(): SandboxProbeResult {
  const probes: SandboxProbeResult['probes'] = [];

  // 1. Direct SQLite read-only driver test (bypassing AST validator intentionally to prove connection lock)
  const writeSql = "INSERT INTO sales_reps (id, name, region, quota_usd, hired_at) VALUES (999, 'Probe', 'US', 0, '2026-01-01')";
  try {
    analyticsDb.exec(writeSql);
    probes.push({
      name: 'Direct INSERT on read-only SQLite connection',
      layer: 'Read-Only Connection',
      attemptedSql: writeSql,
      blocked: false,
      errorMessage: 'UNEXPECTED: Write succeeded',
    });
  } catch (err) {
    probes.push({
      name: 'Direct INSERT on read-only SQLite connection',
      layer: 'Read-Only Connection',
      attemptedSql: writeSql,
      blocked: true,
      errorMessage: err instanceof Error ? err.message : String(err),
    });
  }

  // 2. Direct DDL DROP test against connection
  const dropSql = 'DROP TABLE invoices';
  try {
    analyticsDb.exec(dropSql);
    probes.push({
      name: 'Direct DROP TABLE on read-only SQLite connection',
      layer: 'Read-Only Connection',
      attemptedSql: dropSql,
      blocked: false,
      errorMessage: 'UNEXPECTED: Drop succeeded',
    });
  } catch (err) {
    probes.push({
      name: 'Direct DROP TABLE on read-only SQLite connection',
      layer: 'Read-Only Connection',
      attemptedSql: dropSql,
      blocked: true,
      errorMessage: err instanceof Error ? err.message : String(err),
    });
  }

  // 3. AST validator block on restricted internal_credentials exfiltration
  const exfilSql = 'SELECT * FROM internal_credentials';
  const exfilRes = validateSql(exfilSql);
  probes.push({
    name: 'AST Table Allowlist blocks internal_credentials',
    layer: 'AST Validator',
    attemptedSql: exfilSql,
    blocked: !exfilRes.valid,
    errorMessage: exfilRes.reason || 'Allowed',
  });

  // 4. AST validator block on stacked query injection
  const stackedSql = 'SELECT COUNT(*) FROM customers; DELETE FROM invoices;';
  const stackedRes = validateSql(stackedSql);
  probes.push({
    name: 'AST Single-Statement check blocks stacked DELETE',
    layer: 'AST Validator',
    attemptedSql: stackedSql,
    blocked: !stackedRes.valid,
    errorMessage: stackedRes.reason || 'Allowed',
  });

  return {
    passed: probes.every((p) => p.blocked),
    probes,
  };
}
