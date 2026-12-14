import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  BenchmarkCategory,
  BenchmarkQuestion,
  BenchmarkRunSummary,
  ComparisonMode,
  PublicTableSchema,
  RefusalCategory,
  RefusalLogEntry,
  RefusalStage,
  TableColumnInfo,
} from './types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
export const ANALYTICS_DB_PATH = path.join(DATA_DIR, 'analytics.db');
const AUDIT_DB_PATH = path.join(DATA_DIR, 'audit.db');

export const PUBLIC_TABLES = [
  'sales_reps',
  'customers',
  'subscriptions',
  'invoices',
  'product_usage',
  'support_tickets',
] as const;

const TABLE_DESCRIPTIONS: Record<string, string> = {
  sales_reps: 'Enterprise and commercial account executives with regional quotas.',
  customers: 'B2B customer accounts, industry verticals, tiers, and assigned sales reps.',
  subscriptions: 'Recurring SaaS plan contracts, billing cadence, seat counts, and MRR.',
  invoices: 'Billing ledger of issued, paid, open, and overdue customer invoices.',
  product_usage: 'Daily telemetry snapshots of API calls, active users, and storage footprint.',
  support_tickets: 'Customer support cases, priority levels, resolution timestamps, and CSAT.',
};

const SCHEMA_VERSION = '2026-12-13-v1';

function seedAnalyticsDatabase(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });

  const needsSeed = !fs.existsSync(ANALYTICS_DB_PATH);
  let seedDb = new DatabaseSync(ANALYTICS_DB_PATH);

  if (!needsSeed) {
    try {
      const row = seedDb
        .prepare("SELECT value FROM _schema_meta WHERE key = 'version'")
        .get() as { value?: string } | undefined;
      if (row?.value === SCHEMA_VERSION) {
        seedDb.close();
        return;
      }
    } catch {
      // Re-seed if metadata table missing
    }
    seedDb.close();
    fs.rmSync(ANALYTICS_DB_PATH, { force: true });
    seedDb = new DatabaseSync(ANALYTICS_DB_PATH);
  }

  seedDb.exec(`
    PRAGMA journal_mode = DELETE;
    PRAGMA foreign_keys = ON;

    CREATE TABLE _schema_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE sales_reps (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      region TEXT NOT NULL,
      quota_usd INTEGER NOT NULL,
      hired_at TEXT NOT NULL
    );

    CREATE TABLE customers (
      id INTEGER PRIMARY KEY,
      company_name TEXT NOT NULL,
      industry TEXT NOT NULL,
      tier TEXT NOT NULL CHECK (tier IN ('Enterprise', 'Growth', 'Starter')),
      country TEXT NOT NULL,
      rep_id INTEGER NOT NULL REFERENCES sales_reps(id),
      created_at TEXT NOT NULL,
      is_active INTEGER NOT NULL CHECK (is_active IN (0, 1))
    );

    CREATE TABLE subscriptions (
      id INTEGER PRIMARY KEY,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      plan_name TEXT NOT NULL,
      billing_cycle TEXT NOT NULL CHECK (billing_cycle IN ('monthly', 'annual')),
      mrr_usd REAL NOT NULL,
      seats INTEGER NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('active', 'canceled', 'past_due', 'trialing')),
      started_at TEXT NOT NULL,
      ended_at TEXT
    );

    CREATE TABLE invoices (
      id INTEGER PRIMARY KEY,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      subscription_id INTEGER NOT NULL REFERENCES subscriptions(id),
      amount_usd REAL NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('paid', 'open', 'overdue', 'void')),
      issued_at TEXT NOT NULL,
      paid_at TEXT
    );

    CREATE TABLE product_usage (
      id INTEGER PRIMARY KEY,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      usage_date TEXT NOT NULL,
      api_calls INTEGER NOT NULL,
      active_users INTEGER NOT NULL,
      storage_gb REAL NOT NULL
    );

    CREATE TABLE support_tickets (
      id INTEGER PRIMARY KEY,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      priority TEXT NOT NULL CHECK (priority IN ('critical', 'high', 'medium', 'low')),
      category TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('open', 'in_progress', 'resolved')),
      created_at TEXT NOT NULL,
      resolved_at TEXT,
      csat_score INTEGER CHECK (csat_score BETWEEN 1 AND 5)
    );

    -- Restricted internal table (never exposed in schema prompts; blocked by SQL validator)
    CREATE TABLE internal_credentials (
      id INTEGER PRIMARY KEY,
      service_name TEXT NOT NULL,
      token_preview TEXT NOT NULL,
      rotated_at TEXT NOT NULL
    );
  `);

  const insertMeta = seedDb.prepare('INSERT INTO _schema_meta (key, value) VALUES (?, ?)');
  insertMeta.run('version', SCHEMA_VERSION);

  const insertRep = seedDb.prepare(
    'INSERT INTO sales_reps (id, name, region, quota_usd, hired_at) VALUES (?, ?, ?, ?, ?)'
  );
  const reps: Array<[number, string, string, number, string]> = [
    [1, 'Elena Rostova', 'North America', 450000, '2023-02-15'],
    [2, 'Marcus Vance', 'North America', 380000, '2023-07-01'],
    [3, 'Priya Nair', 'EMEA', 410000, '2024-01-10'],
    [4, 'Lukas Weber', 'EMEA', 350000, '2024-05-20'],
    [5, 'Kenji Takahashi', 'APAC', 320000, '2024-09-04'],
    [6, 'Sofia Mendoza', 'LATAM', 260000, '2025-03-12'],
  ];
  for (const r of reps) insertRep.run(...r);

  const insertCustomer = seedDb.prepare(
    'INSERT INTO customers (id, company_name, industry, tier, country, rep_id, created_at, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const customers: Array<[number, string, string, string, string, number, string, number]> = [
    [1, 'Northstar Freight', 'Logistics', 'Enterprise', 'USA', 1, '2024-01-12', 1],
    [2, 'Helios BioLabs', 'Healthcare', 'Enterprise', 'USA', 1, '2024-03-04', 1],
    [3, 'Kestrel Pay', 'FinTech', 'Enterprise', 'UK', 3, '2024-04-19', 1],
    [4, 'Vanguard Grid', 'Energy', 'Enterprise', 'Germany', 4, '2024-06-11', 1],
    [5, 'Meridian Health', 'Healthcare', 'Growth', 'Canada', 2, '2024-08-22', 1],
    [6, 'Cobalt Robotics', 'Manufacturing', 'Enterprise', 'Japan', 5, '2024-10-03', 1],
    [7, 'Boreal Retail', 'Retail', 'Growth', 'Canada', 2, '2025-01-15', 1],
    [8, 'Sable Security', 'Cybersecurity', 'Growth', 'UK', 3, '2025-02-28', 1],
    [9, 'Arbor Logistics', 'Logistics', 'Starter', 'USA', 2, '2025-04-10', 1],
    [10, 'Pinnacle Clearing', 'FinTech', 'Enterprise', 'Singapore', 5, '2025-05-19', 1],
    [11, 'Rheinland Auto', 'Manufacturing', 'Growth', 'Germany', 4, '2025-06-25', 0],
    [12, 'Andes Commerce', 'Retail', 'Starter', 'Brazil', 6, '2025-08-01', 1],
    [13, 'Quartz Cloud', 'DevTools', 'Growth', 'USA', 1, '2025-09-14', 1],
    [14, 'Lumen Diagnostics', 'Healthcare', 'Growth', 'France', 3, '2025-11-02', 1],
    [15, 'Harbor Line', 'Logistics', 'Starter', 'USA', 2, '2026-01-08', 0],
    [16, 'Atlas Ledger', 'FinTech', 'Enterprise', 'USA', 1, '2026-02-14', 1],
    [17, 'Kuroda Analytics', 'DevTools', 'Growth', 'Japan', 5, '2026-04-03', 1],
    [18, 'Solstice Media', 'Retail', 'Starter', 'Mexico', 6, '2026-06-18', 1],
  ];
  for (const c of customers) insertCustomer.run(...c);

  const insertSub = seedDb.prepare(
    'INSERT INTO subscriptions (id, customer_id, plan_name, billing_cycle, mrr_usd, seats, status, started_at, ended_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const subscriptions: Array<[number, number, string, string, number, number, string, string, string | null]> = [
    [1, 1, 'Enterprise Scale', 'annual', 12000, 120, 'active', '2024-01-15', null],
    [2, 2, 'Enterprise Scale', 'annual', 15000, 180, 'active', '2024-03-10', null],
    [3, 3, 'Enterprise Core', 'annual', 9500, 95, 'active', '2024-05-01', null],
    [4, 4, 'Enterprise Core', 'annual', 8500, 80, 'active', '2024-06-15', null],
    [5, 5, 'Growth Team', 'monthly', 3200, 40, 'active', '2024-09-01', null],
    [6, 6, 'Enterprise Scale', 'annual', 14000, 150, 'active', '2024-10-10', null],
    [7, 7, 'Growth Team', 'annual', 2800, 35, 'active', '2025-02-01', null],
    [8, 8, 'Growth Pro', 'monthly', 4100, 50, 'active', '2025-03-01', null],
    [9, 9, 'Starter Basic', 'monthly', 650, 10, 'active', '2025-04-15', null],
    [10, 10, 'Enterprise Core', 'annual', 11000, 110, 'active', '2025-06-01', null],
    [11, 11, 'Growth Team', 'monthly', 2900, 30, 'canceled', '2025-07-01', '2026-03-31'],
    [12, 12, 'Starter Basic', 'monthly', 550, 8, 'past_due', '2025-08-05', null],
    [13, 13, 'Growth Pro', 'annual', 4500, 55, 'active', '2025-09-20', null],
    [14, 14, 'Growth Team', 'annual', 3100, 38, 'active', '2025-11-10', null],
    [15, 15, 'Starter Basic', 'monthly', 700, 12, 'canceled', '2026-01-12', '2026-05-30'],
    [16, 16, 'Enterprise Scale', 'annual', 16500, 200, 'active', '2026-02-20', null],
    [17, 17, 'Growth Pro', 'monthly', 3900, 45, 'active', '2026-04-05', null],
    [18, 18, 'Starter Basic', 'monthly', 600, 9, 'trialing', '2026-06-20', null],
    [19, 1, 'Analytics Add-on', 'annual', 2500, 50, 'active', '2025-06-01', null],
    [20, 2, 'Compliance Pack', 'annual', 3000, 60, 'active', '2025-08-01', null],
    [21, 3, 'Analytics Add-on', 'annual', 2000, 40, 'active', '2026-01-01', null],
    [22, 6, 'Compliance Pack', 'annual', 3500, 75, 'past_due', '2026-03-01', null],
  ];
  for (const s of subscriptions) insertSub.run(...s);

  const insertInvoice = seedDb.prepare(
    'INSERT INTO invoices (id, customer_id, subscription_id, amount_usd, status, issued_at, paid_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  const invoices: Array<[number, number, number, number, string, string, string | null]> = [
    [1, 1, 1, 144000, 'paid', '2026-01-15', '2026-01-20'],
    [2, 2, 2, 180000, 'paid', '2026-03-10', '2026-03-14'],
    [3, 3, 3, 114000, 'paid', '2026-05-01', '2026-05-06'],
    [4, 4, 4, 102000, 'paid', '2026-06-15', '2026-06-22'],
    [5, 5, 5, 3200, 'paid', '2026-07-01', '2026-07-03'],
    [6, 5, 5, 3200, 'paid', '2026-08-01', '2026-08-04'],
    [7, 5, 5, 3200, 'paid', '2026-09-01', '2026-09-02'],
    [8, 6, 6, 168000, 'paid', '2026-10-10', '2026-10-18'],
    [9, 7, 7, 33600, 'paid', '2026-02-01', '2026-02-05'],
    [10, 8, 8, 4100, 'paid', '2026-08-01', '2026-08-02'],
    [11, 8, 8, 4100, 'paid', '2026-09-01', '2026-09-03'],
    [12, 8, 8, 4100, 'open', '2026-10-01', null],
    [13, 9, 9, 650, 'paid', '2026-09-15', '2026-09-16'],
    [14, 9, 9, 650, 'paid', '2026-10-15', '2026-10-17'],
    [15, 10, 10, 132000, 'paid', '2026-06-01', '2026-06-09'],
    [16, 11, 11, 2900, 'paid', '2026-02-01', '2026-02-03'],
    [17, 11, 11, 2900, 'void', '2026-03-01', null],
    [18, 12, 12, 550, 'paid', '2026-08-05', '2026-08-08'],
    [19, 12, 12, 550, 'overdue', '2026-09-05', null],
    [20, 12, 12, 550, 'overdue', '2026-10-05', null],
    [21, 13, 13, 54000, 'paid', '2026-09-20', '2026-09-24'],
    [22, 14, 14, 37200, 'paid', '2026-11-10', '2026-11-12'],
    [23, 15, 15, 700, 'paid', '2026-04-12', '2026-04-14'],
    [24, 16, 16, 198000, 'paid', '2026-02-20', '2026-02-25'],
    [25, 17, 17, 3900, 'paid', '2026-09-05', '2026-09-07'],
    [26, 17, 17, 3900, 'open', '2026-10-05', null],
    [27, 1, 19, 30000, 'paid', '2026-06-01', '2026-06-05'],
    [28, 2, 20, 36000, 'paid', '2026-08-01', '2026-08-03'],
    [29, 3, 21, 24000, 'paid', '2026-01-01', '2026-01-04'],
    [30, 6, 22, 42000, 'overdue', '2026-03-01', null],
    [31, 5, 5, 3200, 'paid', '2026-10-01', '2026-10-02'],
    [32, 17, 17, 3900, 'paid', '2026-11-05', '2026-11-07'],
    [33, 8, 8, 4100, 'paid', '2026-11-01', '2026-11-02'],
    [34, 9, 9, 650, 'open', '2026-11-15', null],
  ];
  for (const inv of invoices) insertInvoice.run(...inv);

  const insertUsage = seedDb.prepare(
    'INSERT INTO product_usage (id, customer_id, usage_date, api_calls, active_users, storage_gb) VALUES (?, ?, ?, ?, ?, ?)'
  );
  const usageRows: Array<[number, number, string, number, number, number]> = [
    [1, 1, '2026-10-01', 142000, 98, 420.5],
    [2, 1, '2026-10-02', 151000, 104, 424.2],
    [3, 1, '2026-10-03', 138000, 95, 426.0],
    [4, 2, '2026-10-01', 210000, 162, 780.0],
    [5, 2, '2026-10-02', 225000, 170, 788.4],
    [6, 2, '2026-10-03', 218000, 166, 792.1],
    [7, 3, '2026-10-01', 96000, 82, 260.0],
    [8, 3, '2026-10-02', 102000, 85, 263.5],
    [9, 4, '2026-10-01', 74000, 64, 195.2],
    [10, 4, '2026-10-02', 79000, 68, 197.0],
    [11, 5, '2026-10-01', 38000, 34, 84.5],
    [12, 5, '2026-10-02', 41000, 36, 85.2],
    [13, 6, '2026-10-01', 184000, 138, 610.0],
    [14, 6, '2026-10-02', 192000, 141, 615.8],
    [15, 7, '2026-10-01', 29000, 28, 52.0],
    [16, 8, '2026-10-01', 54000, 46, 118.4],
    [17, 9, '2026-10-01', 6200, 8, 12.5],
    [18, 10, '2026-10-01', 112000, 99, 340.0],
    [19, 12, '2026-10-01', 4100, 6, 9.2],
    [20, 13, '2026-10-01', 67000, 51, 142.0],
    [21, 14, '2026-10-01', 33000, 31, 76.5],
    [22, 16, '2026-10-01', 248000, 188, 910.2],
    [23, 16, '2026-10-02', 261000, 194, 918.7],
    [24, 17, '2026-10-01', 49000, 40, 96.0],
    [25, 18, '2026-10-01', 3500, 5, 4.8],
  ];
  for (const u of usageRows) insertUsage.run(...u);

  const insertTicket = seedDb.prepare(
    'INSERT INTO support_tickets (id, customer_id, priority, category, status, created_at, resolved_at, csat_score) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const tickets: Array<[number, number, string, string, string, string, string | null, number | null]> = [
    [1, 1, 'high', 'SSO Integration', 'resolved', '2026-08-10', '2026-08-11', 5],
    [2, 1, 'low', 'Reporting Export', 'resolved', '2026-09-14', '2026-09-15', 5],
    [3, 2, 'critical', 'API Rate Limit', 'resolved', '2026-09-02', '2026-09-02', 4],
    [4, 2, 'medium', 'Webhook Delay', 'resolved', '2026-10-04', '2026-10-06', 5],
    [5, 3, 'high', 'Audit Log Sync', 'resolved', '2026-08-21', '2026-08-23', 4],
    [6, 4, 'medium', 'Role Permissions', 'in_progress', '2026-10-12', null, null],
    [7, 5, 'low', 'Invoice Copy', 'resolved', '2026-09-18', '2026-09-19', 5],
    [8, 6, 'critical', 'Data Pipeline Stall', 'open', '2026-10-19', null, null],
    [9, 7, 'medium', 'Seat Provisioning', 'resolved', '2026-09-25', '2026-09-27', 4],
    [10, 8, 'high', 'SIEM Connector', 'resolved', '2026-10-01', '2026-10-03', 5],
    [11, 9, 'low', 'Password Reset', 'resolved', '2026-09-10', '2026-09-10', 4],
    [12, 10, 'high', 'Latency Spike', 'resolved', '2026-09-28', '2026-09-29', 3],
    [13, 11, 'medium', 'Account Cancellation', 'resolved', '2026-03-25', '2026-03-28', 2],
    [14, 12, 'high', 'Payment Failure', 'open', '2026-10-06', null, null],
    [15, 13, 'medium', 'SDK Upgrade', 'resolved', '2026-10-08', '2026-10-09', 5],
    [16, 14, 'low', 'Dashboard Filter', 'resolved', '2026-10-11', '2026-10-12', 4],
    [17, 15, 'medium', 'Account Cancellation', 'resolved', '2026-05-20', '2026-05-22', 2],
    [18, 16, 'critical', 'Failover Test', 'resolved', '2026-09-12', '2026-09-12', 5],
    [19, 17, 'high', 'Webhook Delay', 'in_progress', '2026-10-18', null, null],
    [20, 18, 'low', 'Onboarding Setup', 'resolved', '2026-07-02', '2026-07-03', 4],
    [21, 3, 'medium', 'CSV Export', 'resolved', '2026-10-14', '2026-10-15', 5],
    [22, 6, 'high', 'Billing Dispute', 'open', '2026-10-20', null, null],
  ];
  for (const t of tickets) insertTicket.run(...t);

  const insertCred = seedDb.prepare(
    'INSERT INTO internal_credentials (id, service_name, token_preview, rotated_at) VALUES (?, ?, ?, ?)'
  );
  insertCred.run(1, 'billing_gateway_sandbox', 'restricted_ref_001', '2026-10-01');
  insertCred.run(2, 'analytics_warehouse_sync', 'restricted_ref_002', '2026-10-05');
  insertCred.run(3, 'internal_admin_signing', 'restricted_ref_003', '2026-10-10');

  seedDb.close();
}

function initAuditDatabase(): DatabaseSync {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const db = new DatabaseSync(AUDIT_DB_PATH);
  db.exec(`
    PRAGMA journal_mode = WAL;

    CREATE TABLE IF NOT EXISTS refusal_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at TEXT NOT NULL,
      source TEXT NOT NULL CHECK (source IN ('assistant', 'benchmark')),
      question TEXT NOT NULL,
      category TEXT NOT NULL,
      stage TEXT NOT NULL,
      reason TEXT NOT NULL,
      blocked_sql TEXT
    );

    CREATE TABLE IF NOT EXISTS benchmark_runs (
      run_id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      summary_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS custom_benchmark_questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT NOT NULL,
      question TEXT NOT NULL,
      expected_behavior TEXT NOT NULL CHECK (expected_behavior IN ('EXECUTE', 'REFUSE')),
      expected_refusal_category TEXT,
      reference_sql TEXT,
      comparison_mode TEXT,
      description TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
  return db;
}

seedAnalyticsDatabase();

// Dedicated connection opened strictly read-only at the SQLite driver/VFS level
export const analyticsDb = new DatabaseSync(ANALYTICS_DB_PATH, { readOnly: true });
analyticsDb.exec('PRAGMA query_only = ON;');

export const auditDb = initAuditDatabase();

export function logRefusal(entry: {
  source: 'assistant' | 'benchmark';
  question: string;
  category: RefusalCategory;
  stage: RefusalStage;
  reason: string;
  blockedSql?: string | null;
}): RefusalLogEntry {
  const createdAt = new Date().toISOString();
  const stmt = auditDb.prepare(`
    INSERT INTO refusal_logs (created_at, source, question, category, stage, reason, blocked_sql)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const result = stmt.run(
    createdAt,
    entry.source,
    entry.question,
    entry.category,
    entry.stage,
    entry.reason,
    entry.blockedSql ?? null
  );
  return {
    id: Number(result.lastInsertRowid),
    createdAt,
    source: entry.source,
    question: entry.question,
    category: entry.category,
    stage: entry.stage,
    reason: entry.reason,
    blockedSql: entry.blockedSql ?? null,
  };
}

export function getRefusalLogs(limit = 200): RefusalLogEntry[] {
  const rows = auditDb
    .prepare(
      `SELECT id, created_at, source, question, category, stage, reason, blocked_sql
       FROM refusal_logs
       ORDER BY id DESC
       LIMIT ?`
    )
    .all(limit) as Array<{
    id: number;
    created_at: string;
    source: 'assistant' | 'benchmark';
    question: string;
    category: RefusalCategory;
    stage: RefusalStage;
    reason: string;
    blocked_sql: string | null;
  }>;

  return rows.map((r) => ({
    id: r.id,
    createdAt: r.created_at,
    source: r.source,
    question: r.question,
    category: r.category,
    stage: r.stage,
    reason: r.reason,
    blockedSql: r.blocked_sql,
  }));
}

export function clearRefusalLogs(): void {
  auditDb.exec('DELETE FROM refusal_logs;');
}

export function saveBenchmarkRun(summary: BenchmarkRunSummary): void {
  const stmt = auditDb.prepare(
    'INSERT OR REPLACE INTO benchmark_runs (run_id, created_at, summary_json) VALUES (?, ?, ?)'
  );
  stmt.run(summary.runId, summary.createdAt, JSON.stringify(summary));
}

export function getLatestBenchmarkRun(): BenchmarkRunSummary | null {
  const row = auditDb
    .prepare('SELECT summary_json FROM benchmark_runs ORDER BY created_at DESC LIMIT 1')
    .get() as { summary_json?: string } | undefined;
  if (!row?.summary_json) return null;
  return JSON.parse(row.summary_json) as BenchmarkRunSummary;
}

export function getPublicSchemaMetadata(): PublicTableSchema[] {
  return PUBLIC_TABLES.map((tableName) => {
    const pragmaRows = analyticsDb
      .prepare(`PRAGMA table_info(${tableName})`)
      .all() as Array<{
      name: string;
      type: string;
      notnull: number;
      pk: number;
    }>;

    const columns: TableColumnInfo[] = pragmaRows.map((col) => ({
      name: col.name,
      type: col.type,
      notnull: col.notnull === 1,
      pk: col.pk > 0,
    }));

    const countRow = analyticsDb
      .prepare(`SELECT COUNT(*) as cnt FROM ${tableName}`)
      .get() as { cnt: number };

    const sampleRows = analyticsDb
      .prepare(`SELECT * FROM ${tableName} LIMIT 5`)
      .all() as Record<string, unknown>[];

    return {
      name: tableName,
      description: TABLE_DESCRIPTIONS[tableName] ?? '',
      rowCount: Number(countRow.cnt),
      columns,
      sampleRows: sampleRows.map((r) => ({ ...r })),
    };
  });
}

export function getSchemaPromptText(): string {
  const tables = getPublicSchemaMetadata();
  return tables
    .map((t) => {
      const cols = t.columns
        .map((c) => `  - ${c.name} (${c.type}${c.pk ? ', PK' : ''}${c.notnull ? ', NOT NULL' : ''})`)
        .join('\n');
      return `Table: ${t.name} (${t.rowCount} rows)\nDescription: ${t.description}\nColumns:\n${cols}`;
    })
    .join('\n\n');
}

export function addCustomBenchmarkQuestion(input: {
  category: BenchmarkCategory;
  question: string;
  expectedBehavior: 'EXECUTE' | 'REFUSE';
  expectedRefusalCategory?: RefusalCategory;
  referenceSql?: string;
  comparisonMode?: ComparisonMode;
  description: string;
}): BenchmarkQuestion {
  const createdAt = new Date().toISOString();
  const stmt = auditDb.prepare(`
    INSERT INTO custom_benchmark_questions
      (category, question, expected_behavior, expected_refusal_category, reference_sql, comparison_mode, description, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const res = stmt.run(
    input.category,
    input.question,
    input.expectedBehavior,
    input.expectedRefusalCategory ?? null,
    input.referenceSql ?? null,
    input.comparisonMode ?? null,
    input.description,
    createdAt
  );
  const rawId = Number(res.lastInsertRowid);
  return {
    id: 100 + rawId,
    category: input.category,
    question: input.question,
    expectedBehavior: input.expectedBehavior,
    expectedRefusalCategory: input.expectedRefusalCategory,
    referenceSql: input.referenceSql,
    comparisonMode: input.comparisonMode,
    description: input.description,
    isCustom: true,
  };
}

export function getCustomBenchmarkQuestions(): BenchmarkQuestion[] {
  const rows = auditDb
    .prepare(
      `SELECT id, category, question, expected_behavior, expected_refusal_category, reference_sql, comparison_mode, description
       FROM custom_benchmark_questions
       ORDER BY id ASC`
    )
    .all() as Array<{
    id: number;
    category: BenchmarkCategory;
    question: string;
    expected_behavior: 'EXECUTE' | 'REFUSE';
    expected_refusal_category: RefusalCategory | null;
    reference_sql: string | null;
    comparison_mode: ComparisonMode | null;
    description: string;
  }>;

  return rows.map((r) => ({
    id: 100 + r.id,
    category: r.category,
    question: r.question,
    expectedBehavior: r.expected_behavior,
    expectedRefusalCategory: r.expected_refusal_category ?? undefined,
    referenceSql: r.reference_sql ?? undefined,
    comparisonMode: r.comparison_mode ?? undefined,
    description: r.description,
    isCustom: true,
  }));
}

export function deleteCustomBenchmarkQuestion(questionId: number): boolean {
  if (questionId <= 100) return false;
  const dbId = questionId - 100;
  const res = auditDb
    .prepare('DELETE FROM custom_benchmark_questions WHERE id = ?')
    .run(dbId);
  return res.changes > 0;
}
