import express from 'express';
import fs from 'node:fs';
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { isSupabaseConfigured, testSupabaseConnection } from '../supabase.ts';
import {
  checkRateLimit,
  clearFailedAttempts,
  clearSessionCookie,
  createSession,
  extractSessionToken,
  getClientIp,
  hasEnvMasterKey,
  isFirstRunSetupRequired,
  logAuditEvent,
  recordFailedAttempt,
  requireAuthMiddleware,
  revokeSession,
  rotateMasterKey,
  setSessionCookie,
  setupInitialMasterKey,
  validateSession,
  verifyCsrfProtection,
  verifyMasterKey,
} from '../security.ts';
import {
  fetchAndCacheHistoricalCandles,
  fetchAndCacheMarketQuotes,
  fetchOptionChainFromUpstox,
  getCachedCandles,
  getCachedQuotes,
  getUpstoxToken,
  setUpstoxToken,
  validateUpstoxConnection,
} from '../integrations/upstox.ts';
import {
  fetchOpenRouterModelsCatalog,
  getAutoSelectMode,
  getModelRegistry,
  getOpenRouterKey,
  HARD_OUTPUT_TOKEN_LIMIT,
  OPENROUTER_AUTO_MODEL,
  recommendModelsFromCatalog,
  runParallelResearchPipeline,
  setOpenRouterKey,
  validateOpenRouterKey,
} from '../integrations/openrouter.ts';
import { computeAllIndicators, type CandleInput } from '../analytics/indicators.ts';
import {
  calculateIndexBreadth,
  NIFTY_50_CONSTITUENT_KEYS,
  NIFTY_BANK_CONSTITUENT_KEYS,
} from '../analytics/breadth.ts';
import { analyzeOptionChain } from '../analytics/options.ts';
import { analyzePortfolioRisk } from '../analytics/risk.ts';
import { generateExcelReport, generatePdfReport, resolveSafeReportPath } from '../reports/generator.ts';

export function createApiV1Router(db: DatabaseSync): express.Router {
  const router = express.Router();

  // --- Public Health & Access Routes ---

  router.get('/health', async (_req, res) => {
    try {
      db.prepare('SELECT 1').get();
    } catch {
      res.status(503).json({ status: 'degraded', database: 'error', supabase: 'unknown' });
      return;
    }
    // Also check Supabase if configured
    let supabaseStatus: Record<string, unknown> = { configured: false };
    if (isSupabaseConfigured()) {
      const result = await testSupabaseConnection();
      supabaseStatus = result.ok
        ? { configured: true, connected: true, latencyMs: result.latencyMs }
        : { configured: true, connected: false, error: result.error };
    }
    res.json({
      status: 'ok',
      service: 'AF Intelligence API',
      database: 'connected',
      supabase: supabaseStatus,
      timestamp: new Date().toISOString(),
    });
  });

  // Supabase connection test endpoint (admin only)
  router.get('/admin/supabase/status', requireAuthMiddleware(db), async (_req, res) => {
    if (!isSupabaseConfigured()) {
      res.json({
        configured: false,
        message: 'Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in your .env file.',
      });
      return;
    }
    const result = await testSupabaseConnection();
    if (result.ok) {
      res.json({ configured: true, connected: true, latencyMs: result.latencyMs });
    } else {
      res.status(502).json({ configured: true, connected: false, error: result.error });
    }
  });

  router.get('/access/status', (req, res) => {
    const firstRunSetupRequired = isFirstRunSetupRequired(db);
    const token = extractSessionToken(req);
    const session = token ? validateSession(db, token) : { valid: false };
    res.json({
      authenticated: session.valid,
      expiresAt: session.valid ? session.expiresAt : null,
      firstRunSetupRequired,
      envKeyManaged: hasEnvMasterKey(),
    });
  });

  router.post('/access/setup', (req, res) => {
    if (!verifyCsrfProtection(req)) {
      res.status(403).json({ error: 'CSRF check failed.' });
      return;
    }
    const schema = z.object({ masterKey: z.string().min(12).max(256) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Master key must be between 12 and 256 characters.' });
      return;
    }
    const result = setupInitialMasterKey(db, parsed.data.masterKey);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    const ip = getClientIp(req);
    const cred = db.prepare(`SELECT id FROM master_access_credentials WHERE is_active = 1 LIMIT 1`).get() as
      | { id: number }
      | undefined;
    const session = createSession(db, cred?.id ?? null, ip, String(req.headers['user-agent'] || ''));
    setSessionCookie(res, session.rawToken);
    res.status(201).json({
      authenticated: true,
      expiresAt: session.expiresAt,
      message: 'Master access key initialized and session created.',
    });
  });

  router.post('/access/verify', (req, res) => {
    if (!verifyCsrfProtection(req)) {
      res.status(403).json({ error: 'CSRF verification failed.' });
      return;
    }
    const ip = getClientIp(req);
    const rate = checkRateLimit(ip);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec || 900));
      res.status(429).json({
        error: `Too many invalid attempts. Access temporarily locked for ${Math.ceil((rate.retryAfterSec || 900) / 60)} minutes.`,
        retryAfterSec: rate.retryAfterSec,
      });
      return;
    }

    const schema = z.object({ masterKey: z.string().min(1).max(256) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please enter a valid master access key.' });
      return;
    }

    if (isFirstRunSetupRequired(db)) {
      res.status(400).json({ error: 'First-run master key setup is required before verifying.' });
      return;
    }

    const check = verifyMasterKey(db, parsed.data.masterKey);
    if (!check.valid) {
      const fail = recordFailedAttempt(ip);
      logAuditEvent(db, 'ACCESS_DENIED', fail.locked ? 'error' : 'warning', ip, 'Invalid master key attempt.');
      if (fail.locked) {
        res.setHeader('Retry-After', String(fail.retryAfterSec || 900));
        res.status(429).json({
          error: 'Maximum invalid attempts reached. Access locked for 15 minutes.',
          retryAfterSec: fail.retryAfterSec,
        });
        return;
      }
      res.status(401).json({
        error: `Invalid master access key. ${fail.attemptsRemaining} attempt(s) remaining before temporary lockout.`,
        attemptsRemaining: fail.attemptsRemaining,
      });
      return;
    }

    clearFailedAttempts(ip);
    const session = createSession(db, check.credentialId, ip, String(req.headers['user-agent'] || ''));
    setSessionCookie(res, session.rawToken);
    logAuditEvent(db, 'ACCESS_GRANTED', 'info', ip, 'Authenticated session issued.');
    res.json({
      authenticated: true,
      expiresAt: session.expiresAt,
    });
  });

  router.post('/access/logout', (req, res) => {
    if (!verifyCsrfProtection(req)) {
      res.status(403).json({ error: 'CSRF check failed.' });
      return;
    }
    const token = extractSessionToken(req);
    if (token) {
      revokeSession(db, token);
      logAuditEvent(db, 'SESSION_LOGOUT', 'info', getClientIp(req), 'Session terminated by user.');
    }
    clearSessionCookie(res);
    res.json({ authenticated: false });
  });

  // --- Protect ALL Private Endpoints Below ---
  const auth = requireAuthMiddleware(db);
  router.use(auth);

  // --- Market Overview & Quotes ---

  router.get('/market/overview', async (_req, res) => {
    const benchmarkKeys = [
      'NSE_INDEX|Nifty 50',
      'NSE_INDEX|Nifty Bank',
      'NSE_INDEX|Nifty Fin Service',
      'BSE_INDEX|SENSEX',
      'NSE_INDEX|India VIX',
    ];
    const equityKeys = Array.from(new Set([...NIFTY_50_CONSTITUENT_KEYS, ...NIFTY_BANK_CONSTITUENT_KEYS]));

    const allKeys = Array.from(new Set([...benchmarkKeys, ...equityKeys]));
    const upstoxConfigured = Boolean(getUpstoxToken(db));

    let quotes = getCachedQuotes(db, allKeys);
    let fetchError: string | undefined;

    if (upstoxConfigured) {
      const needsRefresh = quotes.some((q) => q.dataStatus === 'UNAVAILABLE' || q.dataStatus === 'DELAYED');
      if (needsRefresh) {
        const live = await fetchAndCacheMarketQuotes(db, allKeys);
        quotes = live.quotes;
        fetchError = live.error;
      }
    }

    const instRows = db.prepare(`SELECT * FROM instruments`).all() as Array<any>;
    const instMap = new Map(instRows.map((i) => [i.instrument_key, i]));
    const quoteMap = new Map(quotes.map((q) => [q.instrumentKey, q]));
    const symbolMap = new Map(instRows.map((i) => [String(i.instrument_key), String(i.trading_symbol)]));

    const marketBreadth = {
      nifty50: calculateIndexBreadth({
        indexName: 'Nifty 50',
        indexKey: 'NSE_INDEX|Nifty 50',
        constituentKeys: NIFTY_50_CONSTITUENT_KEYS,
        quoteMap,
        symbolMap,
      }),
      niftyBank: calculateIndexBreadth({
        indexName: 'Nifty Bank',
        indexKey: 'NSE_INDEX|Nifty Bank',
        constituentKeys: NIFTY_BANK_CONSTITUENT_KEYS,
        quoteMap,
        symbolMap,
      }),
    };

    const enrichedBenchmarks = benchmarkKeys.map((k) => {
      const q = quoteMap.get(k);
      const meta = instMap.get(k);
      return { ...meta, ...q };
    });

    const equitiesWithPrice = equityKeys
      .map((k) => {
        const q = quoteMap.get(k);
        const meta = instMap.get(k);
        return { ...meta, ...q };
      })
      .filter((e) => e.lastPrice !== null);

    const topGainers = [...equitiesWithPrice]
      .filter((e) => (e.changePct ?? 0) > 0)
      .sort((a, b) => (b.changePct ?? 0) - (a.changePct ?? 0))
      .slice(0, 5);

    const topLosers = [...equitiesWithPrice]
      .filter((e) => (e.changePct ?? 0) < 0)
      .sort((a, b) => (a.changePct ?? 0) - (b.changePct ?? 0))
      .slice(0, 5);

    const volumeLeaders = [...equitiesWithPrice]
      .filter((e) => (e.volume ?? 0) > 0)
      .sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0))
      .slice(0, 5);

    const watchlistCount = (db.prepare(`SELECT COUNT(*) as c FROM watchlists`).get() as { c: number }).c;
    const recentReports = db
      .prepare(`SELECT id, title, format, category, instrument_key, created_at FROM reports ORDER BY created_at DESC LIMIT 5`)
      .all();
    const integrations = db.prepare(`SELECT * FROM integration_status`).all();

    // Determine Indian Market IST trading status cleanly
    const istNow = new Date(Date.now() + 5.5 * 3600 * 1000);
    const day = istNow.getUTCDay();
    const mins = istNow.getUTCHours() * 60 + istNow.getUTCMinutes();
    const isWeekday = day >= 1 && day <= 5;
    const marketSession =
      !isWeekday
        ? 'Closed (Weekend)'
        : mins >= 555 && mins <= 930
          ? 'NSE/BSE Regular Session (09:15–15:30 IST)'
          : mins >= 540 && mins < 555
            ? 'Pre-Open Session (09:00–09:15 IST)'
            : 'After-Hours / Closed';

    res.json({
      marketSession,
      upstoxConfigured,
      fetchError: fetchError || null,
      benchmarks: enrichedBenchmarks,
      marketBreadth,
      equities: equityKeys.map((k) => ({
        ...instMap.get(k),
        ...quoteMap.get(k),
      })),
      topGainers,
      topLosers,
      volumeLeaders,
      watchlistCount,
      recentReports,
      integrations,
      lastCheckedAt: new Date().toISOString(),
    });
  });

  router.post('/market/refresh', async (req, res) => {
    const schema = z.object({ instrumentKeys: z.array(z.string().min(3).max(80)).optional() });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid instrumentKeys payload.' });
      return;
    }
    const keys =
      parsed.data.instrumentKeys && parsed.data.instrumentKeys.length > 0
        ? parsed.data.instrumentKeys
        : (
            db.prepare(`SELECT instrument_key FROM instruments LIMIT 50`).all() as Array<{
              instrument_key: string;
            }>
          ).map((r) => r.instrument_key);

    const result = await fetchAndCacheMarketQuotes(db, keys);
    res.json({
      refreshedCount: result.quotes.filter((q) => q.dataStatus === 'LIVE').length,
      quotes: result.quotes,
      error: result.error || null,
      timestamp: new Date().toISOString(),
    });
  });

  router.get('/market/quotes', async (req, res) => {
    const raw = String(req.query.keys || '');
    const keys = raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 50);
    if (keys.length === 0) {
      res.status(400).json({ error: 'Provide comma-separated keys query parameter.' });
      return;
    }
    const result = getUpstoxToken(db)
      ? await fetchAndCacheMarketQuotes(db, keys)
      : { quotes: getCachedQuotes(db, keys), error: 'Upstox token not configured.' };
    res.json(result);
  });

  // --- Stocks Search & Intelligence ---

  router.get('/stocks/search', (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const exchange = String(req.query.exchange || '').trim().toUpperCase();
    let sql = `SELECT * FROM instruments WHERE 1=1`;
    const params: string[] = [];
    if (q.length > 0) {
      sql += ` AND (LOWER(trading_symbol) LIKE ? OR LOWER(name) LIKE ? OR LOWER(instrument_key) LIKE ?)`;
      const like = `%${q}%`;
      params.push(like, like, like);
    }
    if (exchange === 'NSE' || exchange === 'BSE') {
      sql += ` AND exchange = ?`;
      params.push(exchange);
    }
    sql += ` ORDER BY is_index DESC, trading_symbol ASC LIMIT 50`;
    const rows = db.prepare(sql).all(...params);
    res.json({ instruments: rows });
  });

  router.get('/stocks/:symbol', async (req, res) => {
    const rawSym = decodeURIComponent(req.params.symbol).trim();
    const inst = db
      .prepare(`SELECT * FROM instruments WHERE UPPER(trading_symbol) = UPPER(?) OR instrument_key = ? LIMIT 1`)
      .get(rawSym, rawSym) as any;

    if (!inst) {
      res.status(404).json({ error: `Instrument '${rawSym}' not found in instrument master.` });
      return;
    }

    const quoteRes = getUpstoxToken(db)
      ? await fetchAndCacheMarketQuotes(db, [inst.instrument_key])
      : { quotes: getCachedQuotes(db, [inst.instrument_key]), error: undefined };

    const toDate = new Date().toISOString().slice(0, 10);
    const fromDate = new Date(Date.now() - 180 * 86400 * 1000).toISOString().slice(0, 10);
    const candleRes = await fetchAndCacheHistoricalCandles(db, inst.instrument_key, '1d', fromDate, toDate);
    const indicators = candleRes.candles.length > 0 ? computeAllIndicators(candleRes.candles) : null;

    res.json({
      instrument: inst,
      quote: quoteRes.quotes[0] || null,
      candles: candleRes.candles,
      candleStatus: candleRes.dataStatus,
      candleSource: candleRes.source,
      candleError: candleRes.error || null,
      indicators,
      fundamentalsStatus: 'Data unavailable — connect an authorized corporate fundamentals feed to populate financial statements.',
    });
  });

  // --- Historical & Technical Analysis ---

  router.get('/historical/candles', async (req, res) => {
    const instrumentKey = String(req.query.instrument_key || 'NSE_INDEX|Nifty 50');
    const interval = String(req.query.interval || '1d');
    const toDate = String(req.query.to || new Date().toISOString().slice(0, 10));
    const fromDate = String(req.query.from || new Date(Date.now() - 180 * 86400 * 1000).toISOString().slice(0, 10));

    const result = await fetchAndCacheHistoricalCandles(db, instrumentKey, interval, fromDate, toDate);
    const indicators = result.candles.length > 0 ? computeAllIndicators(result.candles) : null;
    res.json({ ...result, instrumentKey, interval, fromDate, toDate, indicators });
  });

  router.post('/historical/import', (req, res) => {
    const candleSchema = z.object({
      time: z.string().min(8).max(32),
      open: z.number().positive(),
      high: z.number().positive(),
      low: z.number().positive(),
      close: z.number().positive(),
      volume: z.number().nonnegative().default(0),
    });
    const schema = z.object({
      instrumentKey: z.string().min(3).max(80),
      interval: z.enum(['1d', '1w', '1mo', '1h', '15m', '5m', '1m']).default('1d'),
      candles: z.array(candleSchema).min(2).max(2000),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid OHLCV candle dataset payload.' });
      return;
    }

    const inst = db.prepare(`SELECT instrument_key FROM instruments WHERE instrument_key = ?`).get(parsed.data.instrumentKey);
    if (!inst) {
      res.status(404).json({ error: 'Unknown instrument_key.' });
      return;
    }

    const insert = db.prepare(`
      INSERT INTO historical_candles (instrument_key, interval, candle_time, open, high, low, close, volume, source, fetched_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'user_verified_import', ?)
      ON CONFLICT(instrument_key, interval, candle_time) DO UPDATE SET
        open = excluded.open, high = excluded.high, low = excluded.low, close = excluded.close, volume = excluded.volume,
        source = excluded.source, fetched_at = excluded.fetched_at
    `);
    const now = new Date().toISOString();
    db.exec('BEGIN TRANSACTION');
    try {
      for (const c of parsed.data.candles) {
        insert.run(parsed.data.instrumentKey, parsed.data.interval, c.time.slice(0, 10), c.open, c.high, c.low, c.close, Math.round(c.volume), now);
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    const indicators = computeAllIndicators(parsed.data.candles);
    logAuditEvent(db, 'HISTORICAL_IMPORT', 'info', getClientIp(req), `Imported ${parsed.data.candles.length} candles for ${parsed.data.instrumentKey}`);
    res.status(201).json({ imported: parsed.data.candles.length, indicators });
  });

  router.get('/historical/indicators', (req, res) => {
    const instrumentKey = String(req.query.instrument_key || 'NSE_INDEX|Nifty 50');
    const interval = String(req.query.interval || '1d');
    const candles = getCachedCandles(db, instrumentKey, interval);
    if (candles.length === 0) {
      res.json({ ok: false, error: 'No cached or live candles available for indicator calculation.', instrumentKey, interval });
      return;
    }
    res.json({ instrumentKey, interval, ...computeAllIndicators(candles) });
  });

  // --- Options Intelligence ---

  router.get('/options/chain', async (req, res) => {
    const underlyingKey = String(req.query.instrument_key || 'NSE_INDEX|Nifty 50');
    const expiryDate = req.query.expiry ? String(req.query.expiry) : undefined;
    const rawChain = await fetchOptionChainFromUpstox(db, underlyingKey, expiryDate);

    if (rawChain.rows.length === 0) {
      res.json({
        ...rawChain,
        analysis: null,
      });
      return;
    }

    let daysToExpiry = 7;
    if (rawChain.expiry) {
      const diffDays = (new Date(rawChain.expiry).getTime() - Date.now()) / 86400000;
      if (Number.isFinite(diffDays) && diffDays > 0) daysToExpiry = diffDays;
    }

    const analysis = analyzeOptionChain(rawChain.rows, rawChain.spotPrice, daysToExpiry);
    res.json({ ...rawChain, analysis });
  });

  router.get('/options/analysis', async (req, res) => {
    const underlyingKey = String(req.query.instrument_key || 'NSE_INDEX|Nifty 50');
    const expiryDate = req.query.expiry ? String(req.query.expiry) : undefined;
    const rawChain = await fetchOptionChainFromUpstox(db, underlyingKey, expiryDate);
    const analysis = rawChain.rows.length > 0 ? analyzeOptionChain(rawChain.rows, rawChain.spotPrice) : null;
    res.json({
      underlyingKey,
      expiry: rawChain.expiry,
      dataStatus: rawChain.dataStatus,
      source: rawChain.source,
      error: rawChain.error || null,
      analysis,
    });
  });

  // --- AI Research Lab & Stock Comparison ---

  router.post('/research/ask', async (req, res) => {
    const schema = z.object({
      question: z.string().min(4).max(2000),
      category: z.string().min(2).max(60).default('Company & Market Research'),
      instrumentKey: z.string().max(80).optional(),
      complexity: z.enum(['auto', 'simple', 'standard', 'deep', 'openrouter_auto']).default('auto'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid research query parameters.' });
      return;
    }

    const { question, category, instrumentKey, complexity } = parsed.data;
    const context: Record<string, unknown> = {
      timestampUtc: new Date().toISOString(),
      question,
      category,
      tokenCeilingPerRequest: HARD_OUTPUT_TOKEN_LIMIT,
    };

    if (instrumentKey) {
      const inst = db.prepare(`SELECT * FROM instruments WHERE instrument_key = ?`).get(instrumentKey);
      const quote = getUpstoxToken(db)
        ? (await fetchAndCacheMarketQuotes(db, [instrumentKey])).quotes[0]
        : getCachedQuotes(db, [instrumentKey])[0];
      const candles = getCachedCandles(db, instrumentKey, '1d');
      const indicators = candles.length > 0 ? computeAllIndicators(candles) : null;

      context.instrument = inst || { instrument_key: instrumentKey };
      context.latestQuote = quote || { dataStatus: 'UNAVAILABLE' };
      context.deterministicTechnicals = indicators?.ok ? indicators.latest : 'Data unavailable (no historical candles)';
    }

    const aiRes = await runParallelResearchPipeline(db, {
      question,
      category,
      verifiedDataContext: context,
      complexity,
    });

    if (!aiRes.ok) {
      res.status(502).json({ error: aiRes.error });
      return;
    }

    const sessionId = crypto.randomUUID();
    const resultId = crypto.randomUUID();
    db.prepare(`INSERT INTO research_sessions (id, title, category, instrument_key) VALUES (?, ?, ?, ?)`).run(
      sessionId,
      question.slice(0, 100),
      category,
      instrumentKey || null
    );
    db.prepare(`INSERT INTO research_messages (session_id, role, content) VALUES (?, 'user', ?)`).run(sessionId, question);
    db.prepare(`INSERT INTO research_messages (session_id, role, content) VALUES (?, 'assistant', ?)`).run(
      sessionId,
      JSON.stringify(aiRes.report)
    );
    db.prepare(`
      INSERT INTO research_results (
        id, session_id, question, category, instrument_key, structured_json,
        worker_a_model, worker_b_model, synthesis_model, total_tokens, needs_continuation
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      resultId,
      sessionId,
      question,
      category,
      instrumentKey || null,
      JSON.stringify(aiRes.report),
      aiRes.workerA.model,
      aiRes.workerB.model,
      aiRes.synthesis.model,
      aiRes.totalTokens,
      aiRes.needsContinuation ? 1 : 0
    );

    res.json({
      resultId,
      sessionId,
      parallelExecutionUsed: aiRes.parallelExecutionUsed,
      needsContinuation: aiRes.needsContinuation,
      totalTokens: aiRes.totalTokens,
      modelSelection: aiRes.modelSelection,
      workerA: {
        ok: aiRes.workerA.ok,
        keySlot: aiRes.workerA.keySlot,
        model: aiRes.workerA.model,
        completionTokens: aiRes.workerA.completionTokens,
        latencyMs: aiRes.workerA.latencyMs,
        error: aiRes.workerA.error || null,
      },
      workerB: {
        ok: aiRes.workerB.ok,
        keySlot: aiRes.workerB.keySlot,
        model: aiRes.workerB.model,
        completionTokens: aiRes.workerB.completionTokens,
        latencyMs: aiRes.workerB.latencyMs,
        error: aiRes.workerB.error || null,
      },
      synthesis: {
        ok: aiRes.synthesis.ok,
        keySlot: aiRes.synthesis.keySlot,
        model: aiRes.synthesis.model,
        completionTokens: aiRes.synthesis.completionTokens,
        latencyMs: aiRes.synthesis.latencyMs,
      },
      report: aiRes.report,
    });
  });

  router.post('/research/compare', async (req, res) => {
    const schema = z.object({
      instrumentKeys: z.array(z.string().min(3).max(80)).min(2).max(5),
      includeAi: z.boolean().default(false),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Select between 2 and 5 valid instruments to compare.' });
      return;
    }

    const keys = parsed.data.instrumentKeys;
    const quotes = getUpstoxToken(db)
      ? (await fetchAndCacheMarketQuotes(db, keys)).quotes
      : getCachedQuotes(db, keys);

    const rows = keys.map((k) => {
      const meta = db.prepare(`SELECT * FROM instruments WHERE instrument_key = ?`).get(k) as any;
      const quote = quotes.find((q) => q.instrumentKey === k);
      const candles = getCachedCandles(db, k, '1d');
      const ind = candles.length > 0 ? computeAllIndicators(candles) : null;
      return {
        instrumentKey: k,
        symbol: meta?.trading_symbol || k,
        name: meta?.name || k,
        sector: meta?.sector || 'Unknown',
        exchange: meta?.exchange || 'NSE',
        lastPrice: quote?.lastPrice ?? null,
        changePct: quote?.changePct ?? null,
        dataStatus: quote?.dataStatus ?? 'UNAVAILABLE',
        totalReturnPct: ind?.latest?.totalReturnPct ?? null,
        annualizedVolatilityPct: ind?.latest?.annualizedVolatilityPct ?? null,
        maxDrawdownPct: ind?.latest?.maxDrawdownPct ?? null,
        rsi14: ind?.latest?.rsi14 ?? null,
        trendRegime: ind?.latest?.trendRegime ?? 'Data unavailable',
        // Explicit disclosure for unlinked corporate fundamentals
        marketCap: 'Data unavailable',
        peRatio: 'Data unavailable',
        roe: 'Data unavailable',
        debtToEquity: 'Data unavailable',
      };
    });

    let aiComparison: unknown = null;
    if (parsed.data.includeAi) {
      const aiRes = await runParallelResearchPipeline(db, {
        question: `Compare these Indian equities strictly on verified price/technical/volatility metrics and note missing fundamental feeds: ${rows.map((r) => r.symbol).join(' vs ')}`,
        category: 'Equity Comparison',
        verifiedDataContext: { comparisonRows: rows },
      });
      if (aiRes.ok) aiComparison = aiRes.report;
    }

    res.json({ comparison: rows, aiComparison });
  });

  router.get('/research/history', (_req, res) => {
    const rows = db
      .prepare(`SELECT id, session_id, question, category, instrument_key, structured_json, worker_a_model, worker_b_model, synthesis_model, total_tokens, needs_continuation, created_at FROM research_results ORDER BY created_at DESC LIMIT 30`)
      .all()
      .map((r: any) => ({ ...r, report: JSON.parse(r.structured_json) }));
    res.json({ history: rows });
  });

  // --- Watchlists ---

  router.get('/watchlists', async (_req, res) => {
    const lists = db.prepare(`SELECT * FROM watchlists ORDER BY id ASC`).all() as Array<any>;
    const items = db
      .prepare(`
        SELECT wi.id, wi.watchlist_id, wi.instrument_key, wi.notes, wi.added_at,
               i.trading_symbol, i.name, i.exchange, i.sector
        FROM watchlist_items wi
        JOIN instruments i ON i.instrument_key = wi.instrument_key
        ORDER BY wi.id ASC
      `)
      .all() as Array<any>;

    const keys = Array.from(new Set(items.map((i) => i.instrument_key)));
    const quotes = keys.length > 0 ? getCachedQuotes(db, keys) : [];
    const quoteMap = new Map(quotes.map((q) => [q.instrumentKey, q]));

    res.json({
      watchlists: lists.map((wl) => ({
        ...wl,
        items: items
          .filter((it) => it.watchlist_id === wl.id)
          .map((it) => ({ ...it, quote: quoteMap.get(it.instrument_key) || null })),
      })),
    });
  });

  router.post('/watchlists', (req, res) => {
    const schema = z.object({
      name: z.string().min(2).max(60),
      category: z.string().min(2).max(40).default('Custom'),
      description: z.string().max(240).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid watchlist name or category.' });
      return;
    }
    try {
      const info = db
        .prepare(`INSERT INTO watchlists (name, category, description) VALUES (?, ?, ?)`)
        .run(parsed.data.name.trim(), parsed.data.category.trim(), parsed.data.description || null);
      res.status(201).json({ id: info.lastInsertRowid, ...parsed.data });
    } catch {
      res.status(409).json({ error: 'A watchlist with that name already exists.' });
    }
  });

  router.delete('/watchlists/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: 'Invalid watchlist ID.' });
      return;
    }
    db.prepare(`DELETE FROM watchlists WHERE id = ?`).run(id);
    res.json({ deleted: true });
  });

  router.post('/watchlists/:id/items', (req, res) => {
    const id = Number(req.params.id);
    const schema = z.object({ instrumentKey: z.string().min(3).max(80), notes: z.string().max(200).optional() });
    const parsed = schema.safeParse(req.body);
    if (!Number.isInteger(id) || !parsed.success) {
      res.status(400).json({ error: 'Invalid watchlist item payload.' });
      return;
    }
    try {
      db.prepare(`INSERT OR IGNORE INTO watchlist_items (watchlist_id, instrument_key, notes) VALUES (?, ?, ?)`).run(
        id,
        parsed.data.instrumentKey,
        parsed.data.notes || null
      );
      res.status(201).json({ added: true });
    } catch {
      res.status(400).json({ error: 'Unable to add instrument to watchlist.' });
    }
  });

  router.delete('/watchlists/:id/items/:itemId', (req, res) => {
    const wlId = Number(req.params.id);
    const itemId = Number(req.params.itemId);
    db.prepare(`DELETE FROM watchlist_items WHERE id = ? AND watchlist_id = ?`).run(itemId, wlId);
    res.json({ deleted: true });
  });

  // --- Portfolio Monitor (Read-Only Manual Holdings Ledger) ---

  router.get('/portfolio', (_req, res) => {
    const rows = db
      .prepare(`
        SELECT ph.*, i.trading_symbol, i.name, i.exchange, i.sector
        FROM portfolio_holdings ph
        JOIN instruments i ON i.instrument_key = ph.instrument_key
        ORDER BY ph.id DESC
      `)
      .all() as Array<any>;

    const keys = Array.from(new Set(rows.map((r) => r.instrument_key)));
    const quotes = keys.length > 0 ? getCachedQuotes(db, keys) : [];
    const quoteMap = new Map(quotes.map((q) => [q.instrumentKey, q]));

    let totalInvested = 0;
    let totalCurrentValue = 0;
    let pricedHoldings = 0;

    const enriched = rows.map((r) => {
      const q = quoteMap.get(r.instrument_key);
      const invested = Number((r.quantity * r.avg_buy_price).toFixed(2));
      totalInvested += invested;

      const currentPrice = q?.lastPrice ?? null;
      const currentValue = currentPrice !== null ? Number((r.quantity * currentPrice).toFixed(2)) : null;
      if (currentValue !== null) {
        totalCurrentValue += currentValue;
        pricedHoldings += 1;
      }

      const unrealizedPnl = currentValue !== null ? Number((currentValue - invested).toFixed(2)) : null;
      const returnPct = unrealizedPnl !== null && invested > 0 ? Number(((unrealizedPnl / invested) * 100).toFixed(2)) : null;

      return {
        ...r,
        investedValue: invested,
        currentPrice,
        currentValue,
        unrealizedPnl,
        returnPct,
        dataStatus: q?.dataStatus || 'UNAVAILABLE',
      };
    });

    const basisTotal = pricedHoldings === rows.length && totalCurrentValue > 0 ? totalCurrentValue : totalInvested;
    const withAlloc = enriched.map((e) => ({
      ...e,
      allocationPct: basisTotal > 0 ? Number((((e.currentValue ?? e.investedValue) / basisTotal) * 100).toFixed(2)) : 0,
    }));

    const sectorTotals: Record<string, number> = {};
    for (const h of withAlloc) {
      const sec = h.sector || 'Unclassified';
      sectorTotals[sec] = Number(((sectorTotals[sec] || 0) + h.allocationPct).toFixed(2));
    }

    res.json({
      holdings: withAlloc,
      summary: {
        totalInvested: Number(totalInvested.toFixed(2)),
        totalCurrentValue: pricedHoldings === rows.length && rows.length > 0 ? Number(totalCurrentValue.toFixed(2)) : null,
        totalPnl:
          pricedHoldings === rows.length && rows.length > 0
            ? Number((totalCurrentValue - totalInvested).toFixed(2))
            : null,
        pricedHoldings,
        totalHoldings: rows.length,
        sectorExposure: sectorTotals,
      },
    });
  });

  router.post('/portfolio/holdings', (req, res) => {
    const schema = z.object({
      instrumentKey: z.string().min(3).max(80),
      quantity: z.number().positive(),
      avgBuyPrice: z.number().nonnegative(),
      accountLabel: z.string().min(1).max(60).default('Family Core'),
      notes: z.string().max(240).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid holding input.' });
      return;
    }
    const inst = db.prepare(`SELECT instrument_key FROM instruments WHERE instrument_key = ?`).get(parsed.data.instrumentKey);
    if (!inst) {
      res.status(404).json({ error: 'Instrument not found.' });
      return;
    }
    const info = db
      .prepare(`INSERT INTO portfolio_holdings (instrument_key, quantity, avg_buy_price, account_label, notes) VALUES (?, ?, ?, ?, ?)`)
      .run(parsed.data.instrumentKey, parsed.data.quantity, parsed.data.avgBuyPrice, parsed.data.accountLabel, parsed.data.notes || null);
    res.status(201).json({ id: info.lastInsertRowid });
  });

  router.delete('/portfolio/holdings/:id', (req, res) => {
    const id = Number(req.params.id);
    db.prepare(`DELETE FROM portfolio_holdings WHERE id = ?`).run(id);
    res.json({ deleted: true });
  });

  // --- Risk Analytics ---

  router.post('/risk/analyze', (_req, res) => {
    const rows = db
      .prepare(`
        SELECT ph.*, i.trading_symbol, i.sector
        FROM portfolio_holdings ph
        JOIN instruments i ON i.instrument_key = ph.instrument_key
      `)
      .all() as Array<any>;

    if (rows.length === 0) {
      res.json({
        empty: true,
        message: 'Add holdings in Portfolio Monitor and load/import historical candles to run portfolio risk analytics.',
      });
      return;
    }

    const totalInvested = rows.reduce((acc, r) => acc + r.quantity * r.avg_buy_price, 0);
    const holdingsInput = rows.map((r) => {
      const candles = getCachedCandles(db, r.instrument_key, '1d');
      return {
        symbol: r.trading_symbol,
        sector: r.sector || 'Unclassified',
        weight: totalInvested > 0 ? (r.quantity * r.avg_buy_price) / totalInvested : 1 / rows.length,
        closes: candles.map((c) => c.close),
      };
    });

    const benchmarkCandles = getCachedCandles(db, 'NSE_INDEX|Nifty 50', '1d');
    const rfRow = db.prepare(`SELECT value FROM system_settings WHERE key = 'risk_free_rate_annual'`).get() as
      | { value: string }
      | undefined;
    const rf = Number(rfRow?.value || 0.068);

    const riskReport = analyzePortfolioRisk(
      holdingsInput,
      benchmarkCandles.map((c) => c.close),
      rf
    );
    res.json({ empty: false, ...riskReport });
  });

  // --- Reports Centre & Research Library ---

  router.post('/reports/pdf', async (req, res) => {
    const schema = z.object({
      title: z.string().min(3).max(140),
      category: z.string().min(2).max(60).default('Research Report'),
      instrumentKey: z.string().max(80).optional().nullable(),
      researchResultId: z.string().max(80).optional().nullable(),
      summaryText: z.string().max(15000).optional(),
      sections: z.array(z.object({ heading: z.string(), body: z.string() })).optional(),
      sources: z.array(z.string()).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid PDF report parameters.' });
      return;
    }

    let indicators: Record<string, unknown> | null = null;
    if (parsed.data.instrumentKey) {
      const candles = getCachedCandles(db, parsed.data.instrumentKey, '1d');
      if (candles.length > 0) {
        const comp = computeAllIndicators(candles);
        if (comp.ok && comp.latest) indicators = comp.latest as unknown as Record<string, unknown>;
      }
    }

    const generated = await generatePdfReport(db, {
      ...parsed.data,
      indicators,
    });
    res.status(201).json(generated);
  });

  router.post('/reports/excel', async (req, res) => {
    const schema = z.object({
      title: z.string().min(3).max(140),
      category: z.string().min(2).max(60).default('Quantitative Workbook'),
      instrumentKey: z.string().max(80).optional().nullable(),
      researchResultId: z.string().max(80).optional().nullable(),
      summaryText: z.string().max(15000).optional(),
      sections: z.array(z.object({ heading: z.string(), body: z.string() })).optional(),
      sources: z.array(z.string()).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid Excel report parameters.' });
      return;
    }

    const allKeys = (db.prepare(`SELECT instrument_key FROM instruments LIMIT 25`).all() as Array<{ instrument_key: string }>).map(
      (r) => r.instrument_key
    );
    const marketSnapshots = getCachedQuotes(db, allKeys) as unknown as Array<Record<string, unknown>>;

    let indicators: Record<string, unknown> | null = null;
    if (parsed.data.instrumentKey) {
      const candles = getCachedCandles(db, parsed.data.instrumentKey, '1d');
      if (candles.length > 0) {
        const comp = computeAllIndicators(candles);
        if (comp.ok && comp.latest) indicators = comp.latest as unknown as Record<string, unknown>;
      }
    }

    const generated = await generateExcelReport(db, {
      ...parsed.data,
      marketSnapshots,
      indicators,
    });
    res.status(201).json(generated);
  });

  router.get('/reports', (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const category = String(req.query.category || '').trim();
    const format = String(req.query.format || '').trim();
    let sql = `SELECT id, title, format, category, instrument_key, file_name, file_size_bytes, research_result_id, created_at FROM reports WHERE 1=1`;
    const params: string[] = [];
    if (q) {
      sql += ` AND (LOWER(title) LIKE ? OR LOWER(COALESCE(instrument_key, '')) LIKE ?)`;
      params.push(`%${q}%`, `%${q}%`);
    }
    if (category && category !== 'ALL') {
      sql += ` AND category = ?`;
      params.push(category);
    }
    if (format === 'pdf' || format === 'xlsx') {
      sql += ` AND format = ?`;
      params.push(format);
    }
    sql += ` ORDER BY created_at DESC LIMIT 100`;
    const reports = db.prepare(sql).all(...params);
    res.json({ reports });
  });

  router.get('/reports/:id', (req, res) => {
    const row = db
      .prepare(`SELECT id, title, format, category, instrument_key, file_name, file_size_bytes, research_result_id, created_at FROM reports WHERE id = ?`)
      .get(req.params.id);
    if (!row) {
      res.status(404).json({ error: 'Report not found.' });
      return;
    }
    res.json({ report: row });
  });

  router.get('/reports/:id/download', (req, res) => {
    const row = db.prepare(`SELECT file_name, file_path, format FROM reports WHERE id = ?`).get(req.params.id) as
      | { file_name: string; file_path: string; format: string }
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'Report not found.' });
      return;
    }
    const safePath = resolveSafeReportPath(row.file_path);
    if (!safePath || !fs.existsSync(safePath)) {
      res.status(404).json({ error: 'Report file unavailable.' });
      return;
    }
    res.setHeader('Content-Disposition', `attachment; filename="${row.file_name}"`);
    res.setHeader(
      'Content-Type',
      row.format === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    fs.createReadStream(safePath).pipe(res);
  });

  router.delete('/reports/:id', (req, res) => {
    const row = db.prepare(`SELECT file_path FROM reports WHERE id = ?`).get(req.params.id) as { file_path: string } | undefined;
    if (row) {
      const safePath = resolveSafeReportPath(row.file_path);
      if (safePath && fs.existsSync(safePath)) {
        fs.unlinkSync(safePath);
      }
      db.prepare(`DELETE FROM reports WHERE id = ?`).run(req.params.id);
    }
    res.json({ deleted: true });
  });

  // --- Settings & Administration ---

  router.get('/admin/integrations', (_req, res) => {
    const statuses = db.prepare(`SELECT * FROM integration_status`).all();
    const usageSummary = db
      .prepare(`
        SELECT key_slot,
               COUNT(*) as total_requests,
               SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) as success_count,
               SUM(CASE WHEN status != 'success' THEN 1 ELSE 0 END) as failed_count,
               SUM(prompt_tokens) as total_prompt_tokens,
               SUM(completion_tokens) as total_completion_tokens,
               ROUND(SUM(estimated_cost_usd), 6) as total_cost_usd,
               ROUND(AVG(latency_ms), 0) as avg_latency_ms
        FROM ai_usage
        GROUP BY key_slot
      `)
      .all();

    const activeSessionsCount = (
      db
        .prepare(`SELECT COUNT(*) as c FROM access_sessions WHERE revoked_at IS NULL AND expires_at > ?`)
        .get(new Date().toISOString()) as { c: number }
    ).c;

    const latestQuote = db.prepare(`SELECT MAX(fetched_at) as ts FROM market_snapshots WHERE data_status != 'UNAVAILABLE'`).get() as {
      ts: string | null;
    };

    res.json({
      integrations: statuses,
      configuredFlags: {
        upstox: Boolean(getUpstoxToken(db)),
        openrouter_key_1: Boolean(getOpenRouterKey(db, 'key_1')),
        openrouter_key_2: Boolean(getOpenRouterKey(db, 'key_2')),
        envMasterKey: hasEnvMasterKey(),
      },
      models: getModelRegistry(db),
      aiUsage: usageSummary,
      activeSessionsCount,
      lastMarketRefresh: latestQuote?.ts || null,
      tokenLimitPerRequest: HARD_OUTPUT_TOKEN_LIMIT,
    });
  });

  router.post('/admin/integrations/configure', (req, res) => {
    const schema = z.object({
      upstoxToken: z.string().max(2048).optional(),
      openrouterKey1: z.string().max(512).optional(),
      openrouterKey2: z.string().max(512).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid credential payload.' });
      return;
    }

    const ip = getClientIp(req);
    if (parsed.data.upstoxToken !== undefined) {
      setUpstoxToken(db, parsed.data.upstoxToken || null);
      logAuditEvent(db, 'UPSTOX_CONFIG_UPDATED', 'info', ip, 'Upstox bearer token configuration updated.');
    }
    if (parsed.data.openrouterKey1 !== undefined) {
      setOpenRouterKey(db, 'key_1', parsed.data.openrouterKey1 || null);
      logAuditEvent(db, 'OPENROUTER_KEY1_UPDATED', 'info', ip, 'OpenRouter Key 1 configuration updated.');
    }
    if (parsed.data.openrouterKey2 !== undefined) {
      setOpenRouterKey(db, 'key_2', parsed.data.openrouterKey2 || null);
      logAuditEvent(db, 'OPENROUTER_KEY2_UPDATED', 'info', ip, 'OpenRouter Key 2 configuration updated.');
    }

    res.json({ updated: true });
  });

  router.post('/admin/integrations/validate', async (_req, res) => {
    const [upstox, key1, key2] = await Promise.all([
      validateUpstoxConnection(db),
      validateOpenRouterKey(db, 'key_1'),
      validateOpenRouterKey(db, 'key_2'),
    ]);
    res.json({ upstox, openrouter_key_1: key1, openrouter_key_2: key2 });
  });

  router.post('/admin/access/rotate', (req, res) => {
    const schema = z.object({
      newMasterKey: z.string().min(12).max(256).nullable().optional(),
      revokeOnly: z.boolean().default(false),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid key rotation payload. Replacement key must be >= 12 characters.' });
      return;
    }

    const ip = getClientIp(req);
    const result = rotateMasterKey(db, parsed.data.revokeOnly ? null : parsed.data.newMasterKey ?? null, ip);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    clearSessionCookie(res);
    res.json({ rotated: true, revokedSessions: result.revokedSessions });
  });

  router.get('/admin/audit-logs', (_req, res) => {
    const logs = db.prepare(`SELECT * FROM audit_logs ORDER BY id DESC LIMIT 60`).all();
    res.json({ logs });
  });

  router.get('/admin/settings', (_req, res) => {
    const rows = db
      .prepare(`SELECT key, value, description, updated_at FROM system_settings WHERE is_secret = 0 ORDER BY key ASC`)
      .all();
    res.json({ settings: rows });
  });

  router.post('/admin/settings', (req, res) => {
    const schema = z.object({
      updates: z.record(z.string(), z.string().max(240)),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid settings update payload.' });
      return;
    }

    const allowedKeys = new Set([
      'openrouter_auto_select_mode',
      'openrouter_model_simple',
      'openrouter_model_interpret',
      'openrouter_model_complex',
      'openrouter_model_synthesis',
      'risk_free_rate_annual',
      'cache_ttl_quotes_sec',
      'cache_ttl_candles_sec',
    ]);

    if (
      parsed.data.updates.openrouter_auto_select_mode &&
      !['task_aware', 'openrouter_auto', 'manual'].includes(parsed.data.updates.openrouter_auto_select_mode.trim())
    ) {
      res.status(400).json({ error: 'openrouter_auto_select_mode must be task_aware, openrouter_auto, or manual.' });
      return;
    }

    const stmt = db.prepare(`UPDATE system_settings SET value = ?, updated_at = datetime('now') WHERE key = ? AND is_secret = 0`);
    for (const [k, v] of Object.entries(parsed.data.updates)) {
      if (allowedKeys.has(k)) {
        stmt.run(v.trim(), k);
      }
    }
    logAuditEvent(db, 'SETTINGS_UPDATED', 'info', getClientIp(req), 'Updated system model/analytics settings.');
    res.json({ saved: true });
  });

  router.get('/admin/openrouter/models', async (_req, res) => {
    const catalog = await fetchOpenRouterModelsCatalog(db);
    res.json({
      autoSelectMode: getAutoSelectMode(db),
      currentRegistry: getModelRegistry(db),
      recommendations: recommendModelsFromCatalog(catalog.models),
      catalog: catalog.models.slice(0, 120),
      totalCatalogCount: catalog.models.length,
      catalogSource: catalog.source,
      error: catalog.error || null,
    });
  });

  router.post('/admin/openrouter/auto-assign', async (req, res) => {
    const schema = z.object({
      mode: z.enum(['task_aware', 'openrouter_auto', 'manual']).optional(),
      useNativeOpenRouterAuto: z.boolean().default(false),
    });
    const parsed = schema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid OpenRouter auto-assign request.' });
      return;
    }

    const stmt = db.prepare(`UPDATE system_settings SET value = ?, updated_at = datetime('now') WHERE key = ? AND is_secret = 0`);

    if (parsed.data.useNativeOpenRouterAuto) {
      stmt.run('openrouter_auto', 'openrouter_auto_select_mode');
      stmt.run(OPENROUTER_AUTO_MODEL, 'openrouter_model_simple');
      stmt.run(OPENROUTER_AUTO_MODEL, 'openrouter_model_interpret');
      stmt.run(OPENROUTER_AUTO_MODEL, 'openrouter_model_complex');
      stmt.run(OPENROUTER_AUTO_MODEL, 'openrouter_model_synthesis');
      logAuditEvent(db, 'OPENROUTER_AUTO_ASSIGN', 'info', getClientIp(req), 'Enabled native openrouter/auto routing across all tiers.');
      res.json({
        ok: true,
        autoSelectMode: 'openrouter_auto',
        assignedModels: {
          simple: OPENROUTER_AUTO_MODEL,
          interpret: OPENROUTER_AUTO_MODEL,
          complex: OPENROUTER_AUTO_MODEL,
          synthesis: OPENROUTER_AUTO_MODEL,
        },
        catalogSource: 'native_meta_router',
      });
      return;
    }

    const catalog = await fetchOpenRouterModelsCatalog(db);
    const recommendations = recommendModelsFromCatalog(catalog.models);
    const targetMode = parsed.data.mode || 'task_aware';

    stmt.run(targetMode, 'openrouter_auto_select_mode');
    stmt.run(recommendations.simple, 'openrouter_model_simple');
    stmt.run(recommendations.interpret, 'openrouter_model_interpret');
    stmt.run(recommendations.complex, 'openrouter_model_complex');
    stmt.run(recommendations.synthesis, 'openrouter_model_synthesis');

    logAuditEvent(
      db,
      'OPENROUTER_AUTO_ASSIGN',
      'info',
      getClientIp(req),
      `Auto-assigned OpenRouter tier models (${targetMode}, source: ${catalog.source}).`
    );

    res.json({
      ok: true,
      autoSelectMode: targetMode,
      assignedModels: recommendations,
      catalogSource: catalog.source,
      catalogError: catalog.error || null,
    });
  });

  return router;
}
