import type { DatabaseSync } from 'node:sqlite';
import { decryptRuntimeSecret, encryptRuntimeSecret } from '../security.ts';

export const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1/chat/completions';
export const OPENROUTER_MODELS_URL = 'https://openrouter.ai/api/v1/models';
export const OPENROUTER_AUTO_MODEL = 'openrouter/auto';
export const HARD_OUTPUT_TOKEN_LIMIT = 2000;
const REQUEST_TIMEOUT_MS = 45000;

export type KeySlot = 'key_1' | 'key_2';
export type ModelTier = 'simple' | 'interpret' | 'complex' | 'synthesis';
export type AutoSelectMode = 'task_aware' | 'openrouter_auto' | 'manual';
export type RequestedComplexity = 'auto' | 'simple' | 'standard' | 'deep' | 'openrouter_auto';

export interface ModelSelectionDecision {
  strategy: string;
  selectedTier: ModelTier | 'openrouter_auto';
  workerModel: string;
  synthesisModel: string;
  fallbackChain: string[];
  reason: string;
}

export interface OpenRouterCatalogModel {
  id: string;
  name: string;
  contextLength: number;
  promptPricePer1M: number;
  completionPricePer1M: number;
}

export interface OpenRouterTaskResult {
  ok: boolean;
  keySlot: KeySlot;
  model: string;
  content: string;
  promptTokens: number;
  completionTokens: number;
  maxTokensEnforced: number;
  needsContinuation: boolean;
  finishReason: string | null;
  latencyMs: number;
  estimatedCostUsd: number;
  error?: string;
}

export function getOpenRouterKey(db: DatabaseSync, slot: KeySlot): string | null {
  const envVal = slot === 'key_1' ? process.env.OPENROUTER_API_KEY_1?.trim() : process.env.OPENROUTER_API_KEY_2?.trim();
  if (envVal && envVal.length > 0) return envVal;

  const settingKey = slot === 'key_1' ? 'openrouter_api_key_1' : 'openrouter_api_key_2';
  const row = db.prepare(`SELECT value FROM system_settings WHERE key = ?`).get(settingKey) as { value: string } | undefined;
  if (!row?.value) return null;
  return decryptRuntimeSecret(row.value);
}

export function setOpenRouterKey(db: DatabaseSync, slot: KeySlot, keyVal: string | null): void {
  const settingKey = slot === 'key_1' ? 'openrouter_api_key_1' : 'openrouter_api_key_2';
  const serviceName = slot === 'key_1' ? 'openrouter_key_1' : 'openrouter_key_2';

  if (!keyVal || keyVal.trim().length === 0) {
    db.prepare(`DELETE FROM system_settings WHERE key = ?`).run(settingKey);
    db.prepare(
      `UPDATE integration_status SET configured = 0, validated = 0, status_label = 'Not Configured', last_error = NULL WHERE service = ?`
    ).run(serviceName);
    return;
  }

  const encrypted = encryptRuntimeSecret(keyVal.trim());
  db.prepare(`
    INSERT INTO system_settings (key, value, is_secret, description, updated_at)
    VALUES (?, ?, 1, 'Encrypted OpenRouter API Key', datetime('now'))
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')
  `).run(settingKey, encrypted);
  db.prepare(
    `UPDATE integration_status SET configured = 1, validated = 0, status_label = 'Configured (Pending Validation)' WHERE service = ?`
  ).run(serviceName);
}

export function getAutoSelectMode(db: DatabaseSync): AutoSelectMode {
  const row = db.prepare(`SELECT value FROM system_settings WHERE key = 'openrouter_auto_select_mode'`).get() as
    | { value: string }
    | undefined;
  const val = row?.value;
  if (val === 'openrouter_auto' || val === 'manual' || val === 'task_aware') return val;
  return 'task_aware';
}

export function getModelRegistry(db: DatabaseSync): Record<ModelTier, string> {
  const rows = db
    .prepare(
      `SELECT key, value FROM system_settings WHERE key IN ('openrouter_model_simple', 'openrouter_model_interpret', 'openrouter_model_complex', 'openrouter_model_synthesis')`
    )
    .all() as Array<{ key: string; value: string }>;
  const map = new Map(rows.map((r) => [r.key, r.value]));
  return {
    simple: map.get('openrouter_model_simple') || process.env.OPENROUTER_MODEL_SIMPLE || 'openai/gpt-4o-mini',
    interpret: map.get('openrouter_model_interpret') || process.env.OPENROUTER_MODEL_INTERPRET || 'anthropic/claude-3.5-sonnet',
    complex: map.get('openrouter_model_complex') || process.env.OPENROUTER_MODEL_COMPLEX || 'deepseek/deepseek-r1',
    synthesis: map.get('openrouter_model_synthesis') || process.env.OPENROUTER_MODEL_SYNTHESIS || 'anthropic/claude-3.5-sonnet',
  };
}

export function classifyTaskForAutoSelection(
  db: DatabaseSync,
  params: {
    question: string;
    category: string;
    verifiedDataContext: Record<string, unknown>;
    requestedMode?: RequestedComplexity;
  }
): ModelSelectionDecision {
  const models = getModelRegistry(db);
  const globalMode = getAutoSelectMode(db);
  const requested = params.requestedMode || 'auto';

  const uniqueChain = (list: string[]) => Array.from(new Set(list.filter(Boolean)));

  if (requested === 'openrouter_auto' || (requested === 'auto' && globalMode === 'openrouter_auto')) {
    return {
      strategy: 'openrouter_native_auto',
      selectedTier: 'openrouter_auto',
      workerModel: OPENROUTER_AUTO_MODEL,
      synthesisModel: OPENROUTER_AUTO_MODEL,
      fallbackChain: uniqueChain([OPENROUTER_AUTO_MODEL, models.interpret, models.simple]),
      reason: 'Delegated routing to OpenRouter native openrouter/auto meta-router.',
    };
  }

  if (requested === 'simple') {
    return {
      strategy: 'manual_simple',
      selectedTier: 'simple',
      workerModel: models.simple,
      synthesisModel: models.interpret,
      fallbackChain: uniqueChain([models.simple, OPENROUTER_AUTO_MODEL, models.interpret]),
      reason: 'User explicitly requested economical Simple tier.',
    };
  }

  if (requested === 'deep') {
    return {
      strategy: 'manual_deep',
      selectedTier: 'complex',
      workerModel: models.complex,
      synthesisModel: models.synthesis,
      fallbackChain: uniqueChain([models.complex, models.interpret, OPENROUTER_AUTO_MODEL, models.simple]),
      reason: 'User explicitly requested Deep advanced reasoning tier.',
    };
  }

  if (requested === 'standard' || globalMode === 'manual') {
    return {
      strategy: globalMode === 'manual' ? 'manual_registry' : 'manual_standard',
      selectedTier: 'interpret',
      workerModel: models.interpret,
      synthesisModel: models.synthesis,
      fallbackChain: uniqueChain([models.interpret, OPENROUTER_AUTO_MODEL, models.simple]),
      reason: globalMode === 'manual' ? 'Using configured Interpret tier (Manual registry mode).' : 'User selected Standard balanced reasoning tier.',
    };
  }

  // Task-Aware Automatic Selection
  const qLower = params.question.toLowerCase();
  const catLower = params.category.toLowerCase();
  const contextSize = JSON.stringify(params.verifiedDataContext || {}).length;

  const complexSignals = [
    'compare',
    'versus',
    'vs',
    'option',
    'greeks',
    'volatility',
    'drawdown',
    'sharpe',
    'sortino',
    'risk',
    'scenario',
    'valuation',
    'macro',
    'contradiction',
    'portfolio',
    'allocation',
    'strategy',
  ];
  const simpleSignals = ['what is', 'define', 'price of', 'latest price', 'symbol', 'sector', 'summary of', 'list'];

  const hasComplexKeyword = complexSignals.some((kw) => qLower.includes(kw) || catLower.includes(kw));
  const hasSimpleKeyword = simpleSignals.some((kw) => qLower.includes(kw)) && qLower.length < 95 && contextSize < 1200;

  if (hasComplexKeyword || qLower.length > 220 || contextSize > 2600) {
    return {
      strategy: 'task_aware_auto',
      selectedTier: 'complex',
      workerModel: models.complex,
      synthesisModel: models.synthesis,
      fallbackChain: uniqueChain([models.complex, models.interpret, OPENROUTER_AUTO_MODEL, models.simple]),
      reason: 'Auto-selected Complex reasoning tier based on multi-factor/risk/derivatives query complexity and context size.',
    };
  }

  if (hasSimpleKeyword) {
    return {
      strategy: 'task_aware_auto',
      selectedTier: 'simple',
      workerModel: models.simple,
      synthesisModel: models.interpret,
      fallbackChain: uniqueChain([models.simple, OPENROUTER_AUTO_MODEL, models.interpret]),
      reason: 'Auto-selected Simple economical tier for concise factual extraction.',
    };
  }

  return {
    strategy: 'task_aware_auto',
    selectedTier: 'interpret',
    workerModel: models.interpret,
    synthesisModel: models.synthesis,
    fallbackChain: uniqueChain([models.interpret, OPENROUTER_AUTO_MODEL, models.simple]),
    reason: 'Auto-selected Interpret tier for balanced financial and technical analysis.',
  };
}

let cachedCatalog: { fetchedAt: number; models: OpenRouterCatalogModel[] } | null = null;

export async function fetchOpenRouterModelsCatalog(
  db: DatabaseSync,
  fetchImpl?: typeof fetch
): Promise<{ models: OpenRouterCatalogModel[]; source: string; error?: string }> {
  if (cachedCatalog && Date.now() - cachedCatalog.fetchedAt < 15 * 60 * 1000) {
    return { models: cachedCatalog.models, source: 'cache' };
  }

  const fetchFn = fetchImpl || fetch;
  const apiKey = getOpenRouterKey(db, 'key_1') || getOpenRouterKey(db, 'key_2');
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  try {
    const resp = await fetchFn(OPENROUTER_MODELS_URL, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(12000),
    });
    if (!resp.ok) {
      return { models: [], source: 'openrouter', error: `OpenRouter models endpoint returned HTTP ${resp.status}` };
    }
    const json = (await resp.json()) as any;
    const rawList = Array.isArray(json?.data) ? json.data : [];
    const parsed: OpenRouterCatalogModel[] = rawList
      .filter((m: any) => m && typeof m.id === 'string')
      .map((m: any) => {
        const pPrompt = Number(m.pricing?.prompt || 0) * 1_000_000;
        const pComp = Number(m.pricing?.completion || 0) * 1_000_000;
        return {
          id: String(m.id),
          name: String(m.name || m.id),
          contextLength: Number(m.context_length || 0),
          promptPricePer1M: Number.isFinite(pPrompt) ? Number(pPrompt.toFixed(4)) : 0,
          completionPricePer1M: Number.isFinite(pComp) ? Number(pComp.toFixed(4)) : 0,
        };
      });

    cachedCatalog = { fetchedAt: Date.now(), models: parsed };
    return { models: parsed, source: 'live' };
  } catch {
    return { models: [], source: 'openrouter', error: 'Failed to reach OpenRouter models catalog.' };
  }
}

export function recommendModelsFromCatalog(catalog: OpenRouterCatalogModel[]): Record<ModelTier, string> {
  const ids = new Set(catalog.map((m) => m.id));
  const pickFirst = (candidates: string[], fallback: string) => candidates.find((c) => ids.has(c)) || fallback;

  // Prefer openrouter/auto or top economical/reasoning models actually present in live catalog
  const economicalPaid = catalog
    .filter((m) => m.contextLength >= 32000 && m.promptPricePer1M > 0 && m.promptPricePer1M <= 0.4 && !m.id.includes(':free'))
    .sort((a, b) => a.promptPricePer1M - b.promptPricePer1M);

  const simple = pickFirst(
    ['openai/gpt-4o-mini', 'google/gemini-2.5-flash', 'anthropic/claude-3.5-haiku', economicalPaid[0]?.id || ''],
    'openai/gpt-4o-mini'
  );
  const interpret = pickFirst(
    ['anthropic/claude-3.5-sonnet', 'anthropic/claude-3.7-sonnet', 'openai/gpt-4o', 'google/gemini-2.5-pro'],
    'anthropic/claude-3.5-sonnet'
  );
  const complex = pickFirst(
    ['deepseek/deepseek-r1', 'openai/o3-mini', 'anthropic/claude-3.7-sonnet:thinking', 'qwen/qwq-32b'],
    'deepseek/deepseek-r1'
  );
  const synthesis = pickFirst(
    ['anthropic/claude-3.5-sonnet', 'openai/gpt-4o', 'google/gemini-2.5-pro'],
    interpret
  );

  return { simple, interpret, complex, synthesis };
}

export function clampMaxTokens(requested?: number): number {
  if (typeof requested !== 'number' || !Number.isFinite(requested) || requested <= 0) {
    return HARD_OUTPUT_TOKEN_LIMIT;
  }
  return Math.min(Math.floor(requested), HARD_OUTPUT_TOKEN_LIMIT);
}

function estimateCostUsd(model: string, promptTokens: number, completionTokens: number): number {
  // Approximate blended USD per 1M tokens for tracking when OpenRouter response omits usage.cost
  const lower = model.toLowerCase();
  let inRate = 1.0;
  let outRate = 3.0;
  if (lower.includes('mini') || lower.includes('flash') || lower.includes('haiku')) {
    inRate = 0.15;
    outRate = 0.6;
  } else if (lower.includes('sonnet') || lower.includes('claude')) {
    inRate = 3.0;
    outRate = 15.0;
  } else if (lower.includes('deepseek')) {
    inRate = 0.55;
    outRate = 2.19;
  }
  return Number((((promptTokens / 1_000_000) * inRate) + ((completionTokens / 1_000_000) * outRate)).toFixed(6));
}

function recordAiUsage(
  db: DatabaseSync,
  slot: KeySlot,
  taskType: string,
  model: string,
  promptTokens: number,
  completionTokens: number,
  maxTokensRequested: number,
  costUsd: number,
  latencyMs: number,
  status: 'success' | 'error' | 'timeout' | 'rate_limited',
  errorMessage?: string
): void {
  db.prepare(`
    INSERT INTO ai_usage (
      key_slot, task_type, model, prompt_tokens, completion_tokens,
      max_tokens_requested, estimated_cost_usd, latency_ms, status, error_message
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    slot,
    taskType,
    model,
    promptTokens,
    completionTokens,
    maxTokensRequested,
    costUsd,
    latencyMs,
    status,
    errorMessage ? errorMessage.slice(0, 400) : null
  );
}

export async function executeOpenRouterRequest(
  db: DatabaseSync,
  params: {
    keySlot: KeySlot;
    taskType: string;
    model: string;
    systemPrompt: string;
    userPrompt: string;
    maxTokens?: number;
    temperature?: number;
    fetchImpl?: typeof fetch;
  }
): Promise<OpenRouterTaskResult> {
  const apiKey = getOpenRouterKey(db, params.keySlot);
  const maxTokensEnforced = clampMaxTokens(params.maxTokens);
  const fetchFn = params.fetchImpl || fetch;
  const start = Date.now();
  const serviceName = params.keySlot === 'key_1' ? 'openrouter_key_1' : 'openrouter_key_2';

  if (!apiKey) {
    return {
      ok: false,
      keySlot: params.keySlot,
      model: params.model,
      content: '',
      promptTokens: 0,
      completionTokens: 0,
      maxTokensEnforced,
      needsContinuation: false,
      finishReason: null,
      latencyMs: 0,
      estimatedCostUsd: 0,
      error: `OpenRouter ${params.keySlot} is not configured.`,
    };
  }

  const maxRetries = 1;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const resp = await fetchFn(OPENROUTER_API_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'X-Title': 'AF Intelligence',
        },
        body: JSON.stringify({
          model: params.model,
          messages: [
            { role: 'system', content: params.systemPrompt },
            { role: 'user', content: params.userPrompt },
          ],
          max_tokens: maxTokensEnforced,
          temperature: params.temperature ?? 0.2,
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      const latencyMs = Date.now() - start;

      if ((resp.status === 429 || resp.status >= 500) && attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
        continue;
      }

      const json = (await resp.json().catch(() => null)) as any;

      if (!resp.ok) {
        const errMsg = json?.error?.message || `OpenRouter HTTP ${resp.status}`;
        const statusType = resp.status === 429 ? 'rate_limited' : 'error';
        recordAiUsage(db, params.keySlot, params.taskType, params.model, 0, 0, maxTokensEnforced, 0, latencyMs, statusType, errMsg);
        db.prepare(
          `UPDATE integration_status SET configured = 1, validated = ?, status_label = ?, last_checked_at = ?, last_error = ?, latency_ms = ? WHERE service = ?`
        ).run(
          resp.status === 401 ? 0 : 1,
          resp.status === 401 ? 'Invalid Key (401)' : resp.status === 429 ? 'Rate Limited' : 'Error',
          new Date().toISOString(),
          errMsg,
          latencyMs,
          serviceName
        );

        return {
          ok: false,
          keySlot: params.keySlot,
          model: params.model,
          content: '',
          promptTokens: 0,
          completionTokens: 0,
          maxTokensEnforced,
          needsContinuation: false,
          finishReason: null,
          latencyMs,
          estimatedCostUsd: 0,
          error: errMsg,
        };
      }

      const choice = json?.choices?.[0];
      const content = String(choice?.message?.content || '').trim();
      const finishReason = choice?.finish_reason ? String(choice.finish_reason) : null;
      const promptTokens = Number(json?.usage?.prompt_tokens || 0);
      const completionTokens = Number(json?.usage?.completion_tokens || 0);
      const needsContinuation = finishReason === 'length' || completionTokens >= HARD_OUTPUT_TOKEN_LIMIT;
      const costUsd =
        typeof json?.usage?.cost === 'number'
          ? Number(json.usage.cost)
          : estimateCostUsd(params.model, promptTokens, completionTokens);

      recordAiUsage(db, params.keySlot, params.taskType, params.model, promptTokens, completionTokens, maxTokensEnforced, costUsd, latencyMs, 'success');
      const now = new Date().toISOString();
      db.prepare(
        `UPDATE integration_status SET configured = 1, validated = 1, status_label = 'Active & Validated', last_checked_at = ?, last_success_at = ?, last_error = NULL, latency_ms = ? WHERE service = ?`
      ).run(now, now, latencyMs, serviceName);

      return {
        ok: true,
        keySlot: params.keySlot,
        model: params.model,
        content,
        promptTokens,
        completionTokens,
        maxTokensEnforced,
        needsContinuation,
        finishReason,
        latencyMs,
        estimatedCostUsd: costUsd,
      };
    } catch (err: any) {
      const latencyMs = Date.now() - start;
      const isTimeout = err?.name === 'TimeoutError';
      if (!isTimeout && attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 350));
        continue;
      }
      const errMsg = isTimeout ? 'OpenRouter request timed out.' : 'OpenRouter network error.';
      recordAiUsage(db, params.keySlot, params.taskType, params.model, 0, 0, maxTokensEnforced, 0, latencyMs, isTimeout ? 'timeout' : 'error', errMsg);
      return {
        ok: false,
        keySlot: params.keySlot,
        model: params.model,
        content: '',
        promptTokens: 0,
        completionTokens: 0,
        maxTokensEnforced,
        needsContinuation: false,
        finishReason: null,
        latencyMs,
        estimatedCostUsd: 0,
        error: errMsg,
      };
    }
  }

  return {
    ok: false,
    keySlot: params.keySlot,
    model: params.model,
    content: '',
    promptTokens: 0,
    completionTokens: 0,
    maxTokensEnforced,
    needsContinuation: false,
    finishReason: null,
    latencyMs: Date.now() - start,
    estimatedCostUsd: 0,
    error: 'Exhausted retries.',
  };
}

export async function validateOpenRouterKey(db: DatabaseSync, slot: KeySlot): Promise<{
  configured: boolean;
  validated: boolean;
  statusLabel: string;
  latencyMs?: number;
  error?: string;
}> {
  const apiKey = getOpenRouterKey(db, slot);
  const serviceName = slot === 'key_1' ? 'openrouter_key_1' : 'openrouter_key_2';
  const now = new Date().toISOString();

  if (!apiKey) {
    db.prepare(
      `UPDATE integration_status SET configured = 0, validated = 0, status_label = 'Not Configured', last_checked_at = ?, last_error = NULL WHERE service = ?`
    ).run(now, serviceName);
    return { configured: false, validated: false, statusLabel: 'Not Configured' };
  }

  const start = Date.now();
  try {
    const resp = await fetch('https://openrouter.ai/api/v1/key', {
      method: 'GET',
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(10000),
    });
    const latencyMs = Date.now() - start;
    if (resp.ok) {
      db.prepare(`
        UPDATE integration_status
        SET configured = 1, validated = 1, status_label = 'Active & Validated', last_checked_at = ?, last_success_at = ?, last_error = NULL, latency_ms = ?
        WHERE service = ?
      `).run(now, now, latencyMs, serviceName);
      return { configured: true, validated: true, statusLabel: 'Active & Validated', latencyMs };
    }
    const errText = resp.status === 401 ? 'Invalid OpenRouter API key (401).' : `Validation HTTP ${resp.status}`;
    db.prepare(`
      UPDATE integration_status SET configured = 1, validated = 0, status_label = 'Invalid Key', last_checked_at = ?, last_error = ?, latency_ms = ? WHERE service = ?
    `).run(now, errText, latencyMs, serviceName);
    return { configured: true, validated: false, statusLabel: 'Invalid Key', latencyMs, error: errText };
  } catch {
    const latencyMs = Date.now() - start;
    db.prepare(`
      UPDATE integration_status SET configured = 1, validated = 0, status_label = 'Network Error', last_checked_at = ?, last_error = 'Connection failed', latency_ms = ? WHERE service = ?
    `).run(now, latencyMs, serviceName);
    return { configured: true, validated: false, statusLabel: 'Network Error', latencyMs, error: 'Connection failed' };
  }
}

export async function executeOpenRouterWithFallback(
  db: DatabaseSync,
  params: {
    keySlot: KeySlot;
    taskType: string;
    modelCandidates: string[];
    systemPrompt: string;
    userPrompt: string;
    maxTokens?: number;
    temperature?: number;
    fetchImpl?: typeof fetch;
  }
): Promise<OpenRouterTaskResult> {
  const candidates = Array.from(new Set(params.modelCandidates.filter(Boolean)));
  let lastResult: OpenRouterTaskResult | null = null;

  for (const modelId of candidates) {
    const res = await executeOpenRouterRequest(db, {
      keySlot: params.keySlot,
      taskType: params.taskType,
      model: modelId,
      systemPrompt: params.systemPrompt,
      userPrompt: params.userPrompt,
      maxTokens: params.maxTokens,
      temperature: params.temperature,
      fetchImpl: params.fetchImpl,
    });
    lastResult = res;
    if (res.ok) return res;
    // Do not retry other models on invalid API key (401); let key failover handle it
    if (res.error && res.error.includes('401')) {
      return res;
    }
  }

  return (
    lastResult || {
      ok: false,
      keySlot: params.keySlot,
      model: candidates[0] || OPENROUTER_AUTO_MODEL,
      content: '',
      promptTokens: 0,
      completionTokens: 0,
      maxTokensEnforced: clampMaxTokens(params.maxTokens),
      needsContinuation: false,
      finishReason: null,
      latencyMs: 0,
      estimatedCostUsd: 0,
      error: 'No OpenRouter model candidates succeeded.',
    }
  );
}

export type ParallelResearchResult =
  | {
      ok: false;
      error: string;
      modelSelection?: ModelSelectionDecision;
      workerA?: OpenRouterTaskResult;
      workerB?: OpenRouterTaskResult;
    }
  | {
      ok: true;
      parallelExecutionUsed: boolean;
      needsContinuation: boolean;
      totalTokens: number;
      modelSelection: ModelSelectionDecision;
      workerA: OpenRouterTaskResult;
      workerB: OpenRouterTaskResult;
      synthesis: OpenRouterTaskResult;
      report: Record<string, unknown>;
    };

export async function runParallelResearchPipeline(
  db: DatabaseSync,
  params: {
    question: string;
    category: string;
    verifiedDataContext: Record<string, unknown>;
    complexity?: RequestedComplexity;
    fetchImpl?: typeof fetch;
  }
): Promise<ParallelResearchResult> {
  const key1Available = Boolean(getOpenRouterKey(db, 'key_1'));
  const key2Available = Boolean(getOpenRouterKey(db, 'key_2'));

  if (!key1Available && !key2Available) {
    return {
      ok: false,
      error: 'Neither OPENROUTER_API_KEY_1 nor OPENROUTER_API_KEY_2 is configured. Configure at least one OpenRouter API key in Administration.',
    };
  }

  const selection = classifyTaskForAutoSelection(db, {
    question: params.question,
    category: params.category,
    verifiedDataContext: params.verifiedDataContext,
    requestedMode: params.complexity || 'auto',
  });
  const contextJson = JSON.stringify(params.verifiedDataContext, null, 2);

  const workerASystem =
    'You are Worker A (Fundamental & Valuation Analyst) for AF Intelligence. Analyze ONLY the verified data provided. NEVER invent financial statements, prices, earnings, or metrics not present in the context. Clearly state "Data unavailable" for missing fundamentals. Distinguish Verified Facts from Analytical Interpretations. Output concise structured Markdown under 1,600 tokens.';

  const workerBSystem =
    'You are Worker B (Quantitative Technical & Risk Analyst) for AF Intelligence. Interpret ONLY the pre-calculated deterministic technical indicators, volatility, drawdowns, and options metrics supplied in the context. Do NOT recalculate or invent numbers. Separate Observed Data from Analytical Interpretation. Output concise structured Markdown under 1,600 tokens.';

  const workerAUser = `Research Question: ${params.question}\nCategory: ${params.category}\n\nVerified Market & Reference Context:\n${contextJson}\n\nProvide Worker A analysis covering: business quality, valuation context (only if supplied), capital allocation / sector positioning, and fundamental data gaps.`;

  const workerBUser = `Research Question: ${params.question}\nCategory: ${params.category}\n\nVerified Deterministic Calculations & Market Context:\n${contextJson}\n\nProvide Worker B analysis covering: technical trend & momentum interpretation, volatility & drawdown profile, derivatives/options positioning (if present), and key quantitative risks.`;

  // Assign Worker A -> key_1 (or key_2 if key_1 absent), Worker B -> key_2 (or key_1 if key_2 absent)
  const slotA: KeySlot = key1Available ? 'key_1' : 'key_2';
  const slotB: KeySlot = key2Available ? 'key_2' : 'key_1';

  const [resA, resB] = await Promise.all([
    executeOpenRouterWithFallback(db, {
      keySlot: slotA,
      taskType: 'worker_a_fundamentals',
      modelCandidates: selection.fallbackChain,
      systemPrompt: workerASystem,
      userPrompt: workerAUser,
      maxTokens: 1600,
      fetchImpl: params.fetchImpl,
    }),
    executeOpenRouterWithFallback(db, {
      keySlot: slotB,
      taskType: 'worker_b_technicals_risk',
      modelCandidates: selection.fallbackChain,
      systemPrompt: workerBSystem,
      userPrompt: workerBUser,
      maxTokens: 1600,
      fetchImpl: params.fetchImpl,
    }),
  ]);

  // Failover retry if one key failed while the other succeeded
  let finalA = resA;
  let finalB = resB;

  if (!finalA.ok && finalB.ok && slotA !== slotB) {
    finalA = await executeOpenRouterWithFallback(db, {
      keySlot: slotB,
      taskType: 'worker_a_failover',
      modelCandidates: selection.fallbackChain,
      systemPrompt: workerASystem,
      userPrompt: workerAUser,
      maxTokens: 1600,
      fetchImpl: params.fetchImpl,
    });
  } else if (!finalB.ok && finalA.ok && slotA !== slotB) {
    finalB = await executeOpenRouterWithFallback(db, {
      keySlot: slotA,
      taskType: 'worker_b_failover',
      modelCandidates: selection.fallbackChain,
      systemPrompt: workerBSystem,
      userPrompt: workerBUser,
      maxTokens: 1600,
      fetchImpl: params.fetchImpl,
    });
  }

  if (!finalA.ok && !finalB.ok) {
    return {
      ok: false,
      error: `Both OpenRouter workers failed. Worker A: ${finalA.error || 'failed'}; Worker B: ${finalB.error || 'failed'}`,
      modelSelection: selection,
      workerA: finalA,
      workerB: finalB,
    };
  }

  // Synthesis Worker (strictly <= 2000 output tokens)
  const synthesisSlot: KeySlot = finalA.ok ? finalA.keySlot : finalB.keySlot;
  const synthesisSystem = `You are the Synthesis Worker for AF Intelligence. Cross-validate Worker A and Worker B outputs against the Verified Data Context. Identify contradictions, verify every numerical citation against the context, and return VALID JSON ONLY (no markdown fences) with these exact string/array keys:
{
  "executive_summary": "string",
  "data_reviewed": ["string"],
  "key_observations": ["string (prefix each with [VERIFIED FACT] or [INTERPRETATION])"],
  "financial_metrics": ["string"],
  "technical_observations": ["string"],
  "risk_factors": ["string"],
  "bullish_scenario": "string",
  "bearish_scenario": "string",
  "contradictions_resolved": "string",
  "assumptions": ["string"],
  "missing_data": ["string"],
  "sources_and_timestamps": ["string"],
  "conclusion": "string (include explicit disclaimer that this is research intelligence, not investment advice)"
}
Keep total output strictly concise within 1,900 tokens.`;

  const synthesisUser = `Question: ${params.question}\n\nVerified Context:\n${contextJson}\n\n--- Worker A Output (${finalA.ok ? finalA.keySlot : 'FAILED'}) ---\n${finalA.ok ? finalA.content : `Unavailable (${finalA.error})`}\n\n--- Worker B Output (${finalB.ok ? finalB.keySlot : 'FAILED'}) ---\n${finalB.ok ? finalB.content : `Unavailable (${finalB.error})`}`;

  const synthRes = await executeOpenRouterWithFallback(db, {
    keySlot: synthesisSlot,
    taskType: 'synthesis_worker',
    modelCandidates: Array.from(new Set([selection.synthesisModel, ...selection.fallbackChain])),
    systemPrompt: synthesisSystem,
    userPrompt: synthesisUser,
    maxTokens: HARD_OUTPUT_TOKEN_LIMIT,
    temperature: 0.1,
    fetchImpl: params.fetchImpl,
  });

  let structuredReport: Record<string, unknown> = {};
  if (synthRes.ok) {
    const cleaned = synthRes.content.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    try {
      structuredReport = JSON.parse(cleaned);
    } catch {
      structuredReport = {
        executive_summary: synthRes.content,
        data_reviewed: ['Verified context passed to synthesis worker'],
        key_observations: ['[INTERPRETATION] Synthesis returned prose format; review full executive summary.'],
        financial_metrics: [],
        technical_observations: [],
        risk_factors: [],
        bullish_scenario: 'See executive summary.',
        bearish_scenario: 'See executive summary.',
        assumptions: ['2,000-token output cap enforced per request.'],
        missing_data: [],
        sources_and_timestamps: [new Date().toISOString()],
        conclusion: 'Research intelligence only — not investment advice.',
      };
    }
  } else {
    structuredReport = {
      executive_summary: finalA.ok ? finalA.content : finalB.content,
      data_reviewed: ['Partial worker output (Synthesis worker failed)'],
      key_observations: [finalA.ok ? finalA.content.slice(0, 300) : finalB.content.slice(0, 300)],
      financial_metrics: [],
      technical_observations: [],
      risk_factors: [`Synthesis failed: ${synthRes.error}`],
      bullish_scenario: 'Unavailable without synthesis.',
      bearish_scenario: 'Unavailable without synthesis.',
      assumptions: ['Fallback to available worker output.'],
      missing_data: ['Synthesis validation unavailable'],
      sources_and_timestamps: [new Date().toISOString()],
      conclusion: 'Research intelligence only — not investment advice.',
    };
  }

  const needsContinuation = Boolean(finalA.needsContinuation || finalB.needsContinuation || synthRes.needsContinuation);
  const totalTokens =
    finalA.promptTokens +
    finalA.completionTokens +
    finalB.promptTokens +
    finalB.completionTokens +
    synthRes.promptTokens +
    synthRes.completionTokens;

  return {
    ok: true,
    parallelExecutionUsed: key1Available && key2Available,
    needsContinuation,
    totalTokens,
    modelSelection: selection,
    workerA: finalA,
    workerB: finalB,
    synthesis: synthRes,
    report: structuredReport,
  };
}
