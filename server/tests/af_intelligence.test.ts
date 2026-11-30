import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createTestDb } from '../db.ts';
import {
  checkRateLimit,
  clearFailedAttempts,
  createSession,
  hashMasterKeyArgon2id,
  recordFailedAttempt,
  rotateMasterKey,
  setupInitialMasterKey,
  validateSession,
  verifyMasterKey,
  verifyMasterKeyArgon2id,
} from '../security.ts';
import {
  calculateATR,
  calculateADX,
  calculateBollingerBands,
  calculateDrawdown,
  calculateEMA,
  calculateMACD,
  calculateOBV,
  calculateRSI,
  calculateSMA,
  calculateStochastic,
  calculateVWAP,
  computeAllIndicators,
  identifySupportResistance,
  type CandleInput,
} from '../analytics/indicators.ts';
import { analyzeOptionChain, calculateMaxPain } from '../analytics/options.ts';
import { analyzePortfolioRisk } from '../analytics/risk.ts';
import {
  calculateIndexBreadth,
  NIFTY_50_CONSTITUENT_KEYS,
  NIFTY_BANK_CONSTITUENT_KEYS,
} from '../analytics/breadth.ts';
import { parseUpstoxCandlesPayload, parseUpstoxOptionChainPayload, parseUpstoxQuotePayload, type UpstoxQuoteResult } from '../integrations/upstox.ts';
import {
  clampMaxTokens,
  classifyTaskForAutoSelection,
  executeOpenRouterWithFallback,
  HARD_OUTPUT_TOKEN_LIMIT,
  OPENROUTER_AUTO_MODEL,
  recommendModelsFromCatalog,
  runParallelResearchPipeline,
  setOpenRouterKey,
} from '../integrations/openrouter.ts';
import { generateExcelReport, generatePdfReport, resolveSafeReportPath } from '../reports/generator.ts';

function buildSampleCandles(count = 60): CandleInput[] {
  const candles: CandleInput[] = [];
  let price = 1000;
  for (let i = 0; i < count; i++) {
    const dt = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
    const open = price;
    const change = Math.sin(i * 0.35) * 14 + 2.5;
    const close = Number((open + change).toFixed(2));
    const high = Number((Math.max(open, close) + 8).toFixed(2));
    const low = Number((Math.min(open, close) - 7).toFixed(2));
    candles.push({ time: dt, open, high, low, close, volume: 100000 + i * 2500 });
    price = close;
  }
  return candles;
}

test('Security: Argon2id hashing, verification, rejection, session lifecycle, and rotation', () => {
  const db = createTestDb();
  const hash = hashMasterKeyArgon2id('AF-Secret-Master-Key-2026');
  assert.ok(hash.startsWith('argon2id$'));
  assert.equal(verifyMasterKeyArgon2id('AF-Secret-Master-Key-2026', hash), true);
  assert.equal(verifyMasterKeyArgon2id('wrong-key', hash), false);

  const setup = setupInitialMasterKey(db, 'AF-Private-Vault-2026!');
  assert.equal(setup.ok, true);

  const okVerify = verifyMasterKey(db, 'AF-Private-Vault-2026!');
  assert.equal(okVerify.valid, true);
  const badVerify = verifyMasterKey(db, 'invalid-key-123');
  assert.equal(badVerify.valid, false);

  const sess1 = createSession(db, okVerify.credentialId, '127.0.0.1', 'test-agent');
  const sess2 = createSession(db, okVerify.credentialId, '127.0.0.2', 'test-agent');
  assert.equal(validateSession(db, sess1.rawToken).valid, true);
  assert.equal(validateSession(db, sess2.rawToken).valid, true);

  // Force expiry check
  db.prepare(`UPDATE access_sessions SET expires_at = '2020-01-01T00:00:00.000Z' WHERE id = ?`).run(sess2.sessionId);
  assert.equal(validateSession(db, sess2.rawToken).valid, false);

  // Key rotation must invalidate all remaining active sessions
  const rotated = rotateMasterKey(db, 'AF-Rotated-Vault-Key-999!', '127.0.0.1');
  assert.equal(rotated.ok, true);
  assert.equal(rotated.revokedSessions >= 1, true);
  assert.equal(validateSession(db, sess1.rawToken).valid, false);
  assert.equal(verifyMasterKey(db, 'AF-Private-Vault-2026!').valid, false);
  assert.equal(verifyMasterKey(db, 'AF-Rotated-Vault-Key-999!').valid, true);
});

test('Security: Rate limiting and temporary lockout on repeated failures', () => {
  const ip = '198.51.100.77';
  clearFailedAttempts(ip);
  for (let i = 0; i < 4; i++) {
    const res = recordFailedAttempt(ip);
    assert.equal(res.locked, false);
  }
  const fifth = recordFailedAttempt(ip);
  assert.equal(fifth.locked, true);
  const gate = checkRateLimit(ip);
  assert.equal(gate.allowed, false);
  assert.ok((gate.retryAfterSec ?? 0) > 0);
  clearFailedAttempts(ip);
});

test('Analytics: Technical indicators and edge case handling', () => {
  const candles = buildSampleCandles(65);
  const closes = candles.map((c) => c.close);

  const sma = calculateSMA(closes, 20);
  assert.equal(sma[18], null);
  assert.ok(typeof sma[19] === 'number');

  const ema = calculateEMA(closes, 20);
  assert.ok(typeof ema[19] === 'number');

  const rsi = calculateRSI(closes, 14);
  const lastRsi = rsi[rsi.length - 1];
  assert.ok(lastRsi !== null && lastRsi >= 0 && lastRsi <= 100);

  const macd = calculateMACD(closes);
  assert.ok(macd.macdLine[macd.macdLine.length - 1] !== null);
  assert.ok(macd.signalLine[macd.signalLine.length - 1] !== null);

  const bb = calculateBollingerBands(closes, 20, 2);
  const lastIdx = closes.length - 1;
  assert.ok(bb.upper[lastIdx]! > bb.middle[lastIdx]!);
  assert.ok(bb.middle[lastIdx]! > bb.lower[lastIdx]!);

  const vwap = calculateVWAP(candles);
  assert.ok(vwap[lastIdx]! > 0);

  const atr = calculateATR(candles, 14);
  assert.ok(atr[lastIdx]! > 0);

  const adx = calculateADX(candles, 14);
  assert.ok(adx.adx[lastIdx]! >= 0);

  const stoch = calculateStochastic(candles, 14, 3);
  assert.ok(stoch.k[lastIdx]! >= 0 && stoch.k[lastIdx]! <= 100);

  const obv = calculateOBV(candles);
  assert.equal(obv.length, candles.length);

  const sr = identifySupportResistance(candles, 3);
  assert.ok(Array.isArray(sr.supportLevels));
  assert.ok(Array.isArray(sr.resistanceLevels));

  const dd = calculateDrawdown(closes);
  assert.ok(dd.maxDrawdownPct !== null && dd.maxDrawdownPct <= 0);

  const full = computeAllIndicators(candles);
  assert.equal(full.ok, true);
  assert.equal(full.candleCount, 65);

  // Edge case: insufficient/empty candles
  const emptyCheck = computeAllIndicators([]);
  assert.equal(emptyCheck.ok, false);
});

test('Options & Risk: PCR, Max Pain, Black-Scholes Greeks, and Portfolio Risk', () => {
  const chain = [
    { strikePrice: 24000, ceLtp: 420, ceOi: 120000, cePrevOi: 100000, ceVolume: 45000, ceIv: 13.5, peLtp: 45, peOi: 280000, pePrevOi: 220000, peVolume: 85000, peIv: 14.2 },
    { strikePrice: 24200, ceLtp: 260, ceOi: 180000, cePrevOi: 150000, ceVolume: 72000, ceIv: 13.1, peLtp: 110, peOi: 310000, pePrevOi: 260000, peVolume: 92000, peIv: 13.8 },
    { strikePrice: 24400, ceLtp: 115, ceOi: 350000, cePrevOi: 290000, ceVolume: 115000, ceIv: 12.9, peLtp: 240, peOi: 160000, pePrevOi: 140000, peVolume: 64000, peIv: 14.0 },
  ];

  const maxPain = calculateMaxPain(chain);
  assert.equal(maxPain, 24200);

  const analysis = analyzeOptionChain(chain, 24210, 5);
  assert.equal(analysis.ok, true);
  assert.equal(analysis.atmStrike, 24200);
  assert.ok(analysis.pcrOi! > 1);
  assert.equal(analysis.enrichedRows[0].ceGreeksSource, 'BLACK_SCHOLES');
  assert.ok(analysis.enrichedRows[0].ceDelta! > 0.5);

  const c1 = buildSampleCandles(40).map((c) => c.close);
  const c2 = buildSampleCandles(40).map((c, i) => c.close * (1 + (i % 3) * 0.004));
  const risk = analyzePortfolioRisk(
    [
      { symbol: 'RELIANCE', sector: 'Energy', weight: 0.6, closes: c1 },
      { symbol: 'TCS', sector: 'IT', weight: 0.4, closes: c2 },
    ],
    c1,
    0.068
  );
  assert.equal(risk.holdingsAnalyzed, 2);
  assert.ok(risk.annualizedVolatilityPct !== null);
  assert.ok(risk.var95DailyPct !== null);
  assert.ok(risk.concentrationHhi === 5200);
});

test('Upstox: Payload parsing for Quotes, Historical Candles, and Option Chain', () => {
  const quotePayload = {
    status: 'success',
    data: {
      'NSE_EQ:RELIANCE': {
        instrument_token: 'NSE_EQ|INE002A01018',
        last_price: 2945.5,
        net_change: 24.5,
        volume: 4210900,
        ohlc: { open: 2925, high: 2955, low: 2918, close: 2921 },
        timestamp: '2026-11-30T15:29:59+05:30',
      },
    },
  };
  const parsedQuotes = parseUpstoxQuotePayload(quotePayload, ['NSE_EQ|INE002A01018', 'NSE_EQ|MISSING']);
  assert.equal(parsedQuotes[0].lastPrice, 2945.5);
  assert.equal(parsedQuotes[0].dataStatus, 'LIVE');
  assert.equal(parsedQuotes[1].dataStatus, 'UNAVAILABLE');

  const candlePayload = {
    status: 'success',
    data: {
      candles: [
        ['2026-11-28T00:00:00+05:30', 2900, 2940, 2890, 2930, 3100000, 0],
        ['2026-11-27T00:00:00+05:30', 2880, 2910, 2875, 2900, 2800000, 0],
      ],
    },
  };
  const parsedCandles = parseUpstoxCandlesPayload(candlePayload);
  assert.equal(parsedCandles.length, 2);
  assert.equal(parsedCandles[0].time, '2026-11-27');

  const ocPayload = {
    status: 'success',
    data: [
      {
        expiry: '2026-12-03',
        strike_price: 24200,
        underlying_spot_price: 24215.4,
        call_options: { market_data: { ltp: 185, oi: 210000, prev_oi: 190000, volume: 88000 }, option_greeks: { iv: 13.4, delta: 0.52 } },
        put_options: { market_data: { ltp: 142, oi: 245000, prev_oi: 205000, volume: 91000 }, option_greeks: { iv: 14.1, delta: -0.48 } },
      },
    ],
  };
  const parsedOc = parseUpstoxOptionChainPayload(ocPayload);
  assert.equal(parsedOc.spotPrice, 24215.4);
  assert.equal(parsedOc.rows[0].ceDelta, 0.52);
});

test('OpenRouter: 2000-token ceiling, dual-key parallel execution, and key failover', async () => {
  assert.equal(clampMaxTokens(5000), HARD_OUTPUT_TOKEN_LIMIT);
  assert.equal(clampMaxTokens(1200), 1200);
  assert.equal(clampMaxTokens(undefined), HARD_OUTPUT_TOKEN_LIMIT);

  const db = createTestDb();
  setOpenRouterKey(db, 'key_1', 'sk-or-test-key-1');
  setOpenRouterKey(db, 'key_2', 'sk-or-test-key-2');

  const observedMaxTokens: number[] = [];
  const authHeadersSeen: string[] = [];

  const mockFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body || '{}'));
    const auth = String((init?.headers as Record<string, string>)?.Authorization || '');
    authHeadersSeen.push(auth);
    observedMaxTokens.push(body.max_tokens);

    // Simulate key_2 failing on first worker call so key_1 failover triggers!
    if (auth.includes('sk-or-test-key-2')) {
      return new Response(JSON.stringify({ error: { message: 'Simulated key 2 rate limit' } }), { status: 429 });
    }

    const isSynth = String(body.messages?.[0]?.content || '').includes('Synthesis Worker');
    const content = isSynth
      ? JSON.stringify({
          executive_summary: 'Cross-validated summary.',
          data_reviewed: ['Nifty 50'],
          key_observations: ['[VERIFIED FACT] Sample observation.'],
          financial_metrics: ['Data unavailable'],
          technical_observations: ['RSI neutral'],
          risk_factors: ['Volatility risk'],
          bullish_scenario: 'Breakout above resistance.',
          bearish_scenario: 'Breakdown below support.',
          assumptions: ['2,000-token limit enforced'],
          missing_data: ['Corporate fundamentals'],
          sources_and_timestamps: ['2026-11-30T00:00:00Z'],
          conclusion: 'Research intelligence only.',
        })
      : 'Verified worker analysis complete.';

    return new Response(
      JSON.stringify({
        choices: [{ message: { content }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 120, completion_tokens: 85 },
      }),
      { status: 200 }
    );
  }) as typeof fetch;

  const result = await runParallelResearchPipeline(db, {
    question: 'Analyze Nifty 50 trend and risks',
    category: 'Index Research',
    verifiedDataContext: { symbol: 'NIFTY 50' },
    fetchImpl: mockFetch,
  });

  assert.equal(result.ok, true);
  assert.equal(result.parallelExecutionUsed, true);
  assert.ok(observedMaxTokens.every((t) => t <= 2000));
  assert.ok(authHeadersSeen.some((h) => h.includes('sk-or-test-key-1')));
  assert.ok(authHeadersSeen.some((h) => h.includes('sk-or-test-key-2')));
  assert.equal(result.workerB?.ok, true); // Proves failover to key_1 succeeded!
  assert.equal(result.modelSelection.selectedTier, 'complex');
});

test('OpenRouter Auto Selection: task-aware classification, openrouter/auto, catalog recommendations, and model fallback', async () => {
  const db = createTestDb();
  setOpenRouterKey(db, 'key_1', 'sk-or-test-auto-1');

  const simpleSel = classifyTaskForAutoSelection(db, {
    question: 'What is the latest price of TCS?',
    category: 'Market Query',
    verifiedDataContext: { symbol: 'TCS' },
    requestedMode: 'auto',
  });
  assert.equal(simpleSel.selectedTier, 'simple');
  assert.equal(simpleSel.strategy, 'task_aware_auto');

  const interpretSel = classifyTaskForAutoSelection(db, {
    question: 'Explain momentum divergence on Reliance Industries',
    category: 'Technical Research',
    verifiedDataContext: { symbol: 'RELIANCE' },
    requestedMode: 'auto',
  });
  assert.equal(interpretSel.selectedTier, 'interpret');

  const complexSel = classifyTaskForAutoSelection(db, {
    question: 'Compare Nifty Bank options Greeks, volatility skew, and portfolio drawdown',
    category: 'Options & Risk',
    verifiedDataContext: { symbol: 'NIFTY BANK' },
    requestedMode: 'auto',
  });
  assert.equal(complexSel.selectedTier, 'complex');
  assert.ok(complexSel.fallbackChain.includes(OPENROUTER_AUTO_MODEL));

  const nativeAutoSel = classifyTaskForAutoSelection(db, {
    question: 'Evaluate macro outlook',
    category: 'Macro',
    verifiedDataContext: {},
    requestedMode: 'openrouter_auto',
  });
  assert.equal(nativeAutoSel.workerModel, OPENROUTER_AUTO_MODEL);
  assert.equal(nativeAutoSel.synthesisModel, OPENROUTER_AUTO_MODEL);

  const recommended = recommendModelsFromCatalog([
    { id: 'google/gemini-2.5-flash', name: 'Gemini 2.5 Flash', contextLength: 1000000, promptPricePer1M: 0.15, completionPricePer1M: 0.6 },
    { id: 'anthropic/claude-3.7-sonnet', name: 'Claude 3.7 Sonnet', contextLength: 200000, promptPricePer1M: 3.0, completionPricePer1M: 15.0 },
    { id: 'openai/o3-mini', name: 'o3-mini', contextLength: 200000, promptPricePer1M: 1.1, completionPricePer1M: 4.4 },
  ]);
  assert.equal(recommended.simple, 'google/gemini-2.5-flash');
  assert.equal(recommended.interpret, 'anthropic/claude-3.7-sonnet');
  assert.equal(recommended.complex, 'openai/o3-mini');

  const attemptedModels: string[] = [];
  const observedCaps: number[] = [];
  const fallbackFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body || '{}'));
    attemptedModels.push(body.model);
    observedCaps.push(body.max_tokens);
    if (body.model === 'deepseek/deepseek-r1') {
      return new Response(JSON.stringify({ error: { message: 'Model temporarily unavailable' } }), { status: 404 });
    }
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: 'Fallback model succeeded' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 50, completion_tokens: 40 },
      }),
      { status: 200 }
    );
  }) as typeof fetch;

  const fallbackRes = await executeOpenRouterWithFallback(db, {
    keySlot: 'key_1',
    taskType: 'auto_fallback_test',
    modelCandidates: ['deepseek/deepseek-r1', OPENROUTER_AUTO_MODEL, 'openai/gpt-4o-mini'],
    systemPrompt: 'System',
    userPrompt: 'Analyze risk',
    maxTokens: 5000,
    fetchImpl: fallbackFetch,
  });

  assert.equal(fallbackRes.ok, true);
  assert.deepEqual(attemptedModels, ['deepseek/deepseek-r1', OPENROUTER_AUTO_MODEL]);
  assert.equal(fallbackRes.model, OPENROUTER_AUTO_MODEL);
  assert.ok(observedCaps.every((c) => c <= HARD_OUTPUT_TOKEN_LIMIT));
});

test('Reports: PDF and Excel generation + private path confinement', async () => {
  const db = createTestDb();
  const pdf = await generatePdfReport(db, {
    title: 'Test Nifty Research Report',
    category: 'Market Research',
    instrumentKey: 'NSE_INDEX|Nifty 50',
    summaryText: 'Automated test PDF generation verification.',
    indicators: { rsi14: 54.2, trendRegime: 'Consolidation' },
  });
  assert.ok(fs.existsSync(pdf.filePath));
  assert.ok(pdf.fileSizeBytes > 500);
  assert.ok(resolveSafeReportPath(pdf.filePath) !== null);
  assert.equal(resolveSafeReportPath('/etc/passwd'), null);

  const xlsx = await generateExcelReport(db, {
    title: 'Test Nifty Workbook',
    category: 'Quantitative Workbook',
    instrumentKey: 'NSE_INDEX|Nifty 50',
    summaryText: 'Automated test Excel generation verification.',
    indicators: { rsi14: 54.2 },
  });
  assert.ok(fs.existsSync(xlsx.filePath));
  assert.ok(xlsx.fileSizeBytes > 1000);

  // Clean up test generated files
  fs.unlinkSync(pdf.filePath);
  fs.unlinkSync(xlsx.filePath);
});

test('Market Breadth: Advance-Decline calculation for Nifty 50 & Nifty Bank and missing ticker handling', () => {
  const makeQuote = (key: string, overrides: Partial<UpstoxQuoteResult>): UpstoxQuoteResult => ({
    instrumentKey: key,
    lastPrice: 1000,
    prevClose: 990,
    openPrice: 995,
    highPrice: 1010,
    lowPrice: 985,
    changeAbs: 10,
    changePct: 1.01,
    volume: 100000,
    oi: null,
    dataStatus: 'LIVE',
    source: 'upstox_v2_quotes',
    exchangeTimestamp: '2026-11-30T15:30:00+05:30',
    fetchedAt: '2026-11-30T10:00:00Z',
    ...overrides,
  });

  // Case 1: Mixed advances, declines, unchanged + missing/invalid tickers in Nifty Bank
  const bankQuotes = new Map<string, UpstoxQuoteResult>();
  const bankSymbols = new Map<string, string>();
  NIFTY_BANK_CONSTITUENT_KEYS.forEach((k, idx) => {
    bankSymbols.set(k, `BANK_${idx}`);
    if (idx < 6) {
      bankQuotes.set(k, makeQuote(k, { changePct: 1.5, changeAbs: 15 })); // 6 advances
    } else if (idx < 9) {
      bankQuotes.set(k, makeQuote(k, { changePct: -0.8, changeAbs: -8 })); // 3 declines
    } else if (idx === 9) {
      // Missing changePct, falls back to lastPrice - prevClose = 0 (unchanged)
      bankQuotes.set(k, makeQuote(k, { changePct: null, changeAbs: null, lastPrice: 500, prevClose: 500 }));
    } else if (idx === 10) {
      // Explicit UNAVAILABLE quote
      bankQuotes.set(k, makeQuote(k, { lastPrice: null, changePct: null, changeAbs: null, dataStatus: 'UNAVAILABLE' }));
    }
    // idx === 11 intentionally omitted completely from quoteMap
  });

  const bankBreadth = calculateIndexBreadth({
    indexName: 'Nifty Bank',
    indexKey: 'NSE_INDEX|Nifty Bank',
    constituentKeys: NIFTY_BANK_CONSTITUENT_KEYS,
    quoteMap: bankQuotes,
    symbolMap: bankSymbols,
  });

  assert.equal(bankBreadth.totalConstituents, 12);
  assert.equal(bankBreadth.advances, 6);
  assert.equal(bankBreadth.declines, 3);
  assert.equal(bankBreadth.unchanged, 1);
  assert.equal(bankBreadth.evaluatedCount, 10);
  assert.equal(bankBreadth.missingCount, 2);
  assert.equal(bankBreadth.adRatio, 2);
  assert.equal(bankBreadth.adRatioDisplay, '2.00');
  assert.equal(bankBreadth.netAdvances, 3);
  assert.equal(bankBreadth.dataState, 'PARTIAL');
  assert.equal(bankBreadth.breadthSignal, 'Bullish Breadth');

  // Case 2: Zero declines (avoid Infinity/NaN)
  const allAdvQuotes = new Map<string, UpstoxQuoteResult>();
  NIFTY_50_CONSTITUENT_KEYS.slice(0, 5).forEach((k) => {
    allAdvQuotes.set(k, makeQuote(k, { changePct: 0.9 }));
  });
  const niftyZeroDec = calculateIndexBreadth({
    indexName: 'Nifty 50',
    indexKey: 'NSE_INDEX|Nifty 50',
    constituentKeys: NIFTY_50_CONSTITUENT_KEYS,
    quoteMap: allAdvQuotes,
  });
  assert.equal(niftyZeroDec.advances, 5);
  assert.equal(niftyZeroDec.declines, 0);
  assert.equal(niftyZeroDec.adRatio, null);
  assert.equal(niftyZeroDec.adRatioDisplay, '5:0 (All Advancing)');
  assert.equal(niftyZeroDec.breadthSignal, 'Strongly Bullish');

  // Case 3: Empty quote map (graceful UNAVAILABLE state)
  const emptyBreadth = calculateIndexBreadth({
    indexName: 'Nifty 50',
    indexKey: 'NSE_INDEX|Nifty 50',
    constituentKeys: NIFTY_50_CONSTITUENT_KEYS,
    quoteMap: new Map(),
  });
  assert.equal(emptyBreadth.evaluatedCount, 0);
  assert.equal(emptyBreadth.missingCount, NIFTY_50_CONSTITUENT_KEYS.length);
  assert.equal(emptyBreadth.adRatio, null);
  assert.equal(emptyBreadth.adRatioDisplay, 'Unavailable');
  assert.equal(emptyBreadth.dataState, 'UNAVAILABLE');
});
