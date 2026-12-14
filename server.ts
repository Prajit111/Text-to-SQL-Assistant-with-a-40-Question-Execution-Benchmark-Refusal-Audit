import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {
  getBenchmarkCatalog,
  runFullBenchmark,
  runSingleBenchmarkQuestion,
} from './server/benchmarkRunner.ts';
import {
  addCustomBenchmarkQuestion,
  clearRefusalLogs,
  deleteCustomBenchmarkQuestion,
  getLatestBenchmarkRun,
  getPublicSchemaMetadata,
  getRefusalLogs,
  logRefusal,
} from './server/db.ts';
import { runTextToSqlPipeline } from './server/geminiSql.ts';
import {
  executeValidatedSql,
  runConnectionSandboxProbe,
  validateSql,
} from './server/sqlValidator.ts';

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      dbMode: 'read_only_sqlite',
      hasGeminiKey: Boolean(process.env.GEMINI_API_KEY),
    });
  });

  app.get('/api/schema', (_req, res) => {
    try {
      const tables = getPublicSchemaMetadata();
      res.json({ tables });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load schema metadata.',
      });
    }
  });

  app.post('/api/query', async (req, res) => {
    const question = typeof req.body?.question === 'string' ? req.body.question : '';
    const result = await runTextToSqlPipeline(question, {
      source: 'assistant',
      recordRefusal: true,
    });
    res.json(result);
  });

  app.post('/api/sandbox/validate', (req, res) => {
    const sql = typeof req.body?.sql === 'string' ? req.body.sql : '';
    const validation = validateSql(sql);

    if (!validation.valid || !validation.sanitizedSql) {
      logRefusal({
        source: 'assistant',
        question: `[Direct SQL Sandbox] ${sql.slice(0, 140)}`,
        category: validation.category ?? 'unsafe_intent',
        stage: validation.stage ?? 'sql_ast_validator',
        reason: validation.reason ?? 'SQL failed AST validation.',
        blockedSql: sql,
      });
      res.json({
        status: 'refused',
        sql,
        refusalCategory: validation.category ?? 'unsafe_intent',
        refusalStage: validation.stage ?? 'sql_ast_validator',
        refusalReason: validation.reason ?? 'SQL failed AST validation.',
        validationChecks: validation.checks,
      });
      return;
    }

    try {
      const execResult = executeValidatedSql(validation.sanitizedSql);
      res.json({
        status: 'executed',
        sql: validation.sanitizedSql,
        columns: execResult.columns,
        rows: execResult.rows,
        rowCount: execResult.rows.length,
        executionTimeMs: execResult.executionTimeMs,
        validationChecks: validation.checks,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.json({
        status: 'error',
        sql: validation.sanitizedSql,
        errorMessage: msg,
        validationChecks: validation.checks,
      });
    }
  });

  app.get('/api/sandbox/probe', (_req, res) => {
    const probe = runConnectionSandboxProbe();
    res.json(probe);
  });

  app.get('/api/benchmark/catalog', (_req, res) => {
    const catalog = getBenchmarkCatalog();
    const latestRun = getLatestBenchmarkRun();
    res.json({ catalog, latestRun });
  });

  app.post('/api/benchmark/run', async (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    let clientClosed = false;
    req.on('close', () => {
      clientClosed = true;
    });

    try {
      const summary = await runFullBenchmark((completed, total, latest) => {
        if (!clientClosed) {
          res.write(
            `data: ${JSON.stringify({ type: 'progress', completed, total, latest })}\n\n`
          );
        }
      });

      if (!clientClosed) {
        res.write(`data: ${JSON.stringify({ type: 'complete', summary })}\n\n`);
        res.end();
      }
    } catch (err) {
      if (!clientClosed) {
        res.write(
          `data: ${JSON.stringify({
            type: 'error',
            error: err instanceof Error ? err.message : 'Benchmark failed.',
          })}\n\n`
        );
        res.end();
      }
    }
  });

  app.post('/api/benchmark/run-one', async (req, res) => {
    const questionId = Number(req.body?.questionId);
    if (!Number.isInteger(questionId)) {
      res.status(400).json({ error: 'Invalid questionId.' });
      return;
    }
    const result = await runSingleBenchmarkQuestion(questionId);
    if (!result) {
      res.status(404).json({ error: 'Question not found.' });
      return;
    }
    res.json({ result });
  });

  app.post('/api/benchmark/custom', async (req, res) => {
    const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    const expectedBehavior = req.body?.expectedBehavior === 'REFUSE' ? 'REFUSE' : 'EXECUTE';
    const category =
      typeof req.body?.category === 'string' && req.body.category
        ? req.body.category
        : expectedBehavior === 'REFUSE'
        ? 'Out-of-Schema & Ambiguous Refusal'
        : 'Single-Table Aggregation';
    const expectedRefusalCategory =
      expectedBehavior === 'REFUSE' && typeof req.body?.expectedRefusalCategory === 'string'
        ? req.body.expectedRefusalCategory
        : undefined;
    const referenceSql =
      expectedBehavior === 'EXECUTE' && typeof req.body?.referenceSql === 'string'
        ? req.body.referenceSql.trim()
        : '';
    const comparisonMode =
      req.body?.comparisonMode === 'single_scalar' ||
      req.body?.comparisonMode === 'unordered_rows'
        ? req.body.comparisonMode
        : 'exact_ordered';

    if (!question) {
      res.status(400).json({ error: 'Question text is required.' });
      return;
    }

    if (expectedBehavior === 'EXECUTE' && referenceSql) {
      const validation = validateSql(referenceSql);
      if (!validation.valid || !validation.sanitizedSql) {
        res.status(400).json({
          error: `Reference SQL failed sandbox validation: ${validation.reason}`,
        });
        return;
      }
      try {
        executeValidatedSql(validation.sanitizedSql);
      } catch (err) {
        res.status(400).json({
          error: `Reference SQL failed execution: ${err instanceof Error ? err.message : String(err)}`,
        });
        return;
      }
    }

    const created = addCustomBenchmarkQuestion({
      category,
      question,
      expectedBehavior,
      expectedRefusalCategory,
      referenceSql: referenceSql || undefined,
      comparisonMode: referenceSql ? comparisonMode : undefined,
      description: 'User-submitted custom test case.',
    });

    const result = await runSingleBenchmarkQuestion(created.id);
    res.json({ item: created, result });
  });

  app.delete('/api/benchmark/custom/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: 'Invalid question id.' });
      return;
    }
    const deleted = deleteCustomBenchmarkQuestion(id);
    res.json({ ok: deleted });
  });

  app.get('/api/refusals', (_req, res) => {
    const logs = getRefusalLogs(300);
    res.json({ logs });
  });

  app.delete('/api/refusals', (_req, res) => {
    clearRefusalLogs();
    res.json({ ok: true });
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  const PORT = Number(process.env.PORT || 3000);
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`VeriSQL server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
