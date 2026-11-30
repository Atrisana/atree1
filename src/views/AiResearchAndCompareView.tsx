import React, { useEffect, useState } from 'react';
import { Cpu, FileSpreadsheet, FileText, Play } from 'lucide-react';
import { apiRequest, apiUrl, formatCurrencyInr, formatNumber, formatTimestamp } from '../lib/api';
import type { InstrumentItem } from '../types/af';
import { EmptyState, ErrorAlert, SectionHeader } from '../components/ui/TerminalPrimitives';

interface AiResearchAndCompareViewProps {
  mode: 'ai-research' | 'stock-comparison';
}

export const AiResearchAndCompareView: React.FC<AiResearchAndCompareViewProps> = ({ mode }) => {
  const [instruments, setInstruments] = useState<InstrumentItem[]>([]);
  const [question, setQuestion] = useState('');
  const [category, setCategory] = useState('Company & Technical Research');
  const [instrumentKey, setInstrumentKey] = useState('NSE_INDEX|Nifty 50');
  const [complexity, setComplexity] = useState<'auto' | 'openrouter_auto' | 'simple' | 'standard' | 'deep'>('auto');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<any>(null);
  const [history, setHistory] = useState<any[]>([]);

  // Comparison state
  const [compareKeys, setCompareKeys] = useState<string[]>([
    'NSE_EQ|INE002A01018',
    'NSE_EQ|INE467B01029',
    'NSE_EQ|INE040A01034',
  ]);
  const [compareRows, setCompareRows] = useState<any[]>([]);
  const [compareAi, setCompareAi] = useState<any>(null);
  const [compareLoading, setCompareLoading] = useState(false);

  useEffect(() => {
    apiRequest<{ instruments: InstrumentItem[] }>('/stocks/search')
      .then((r) => setInstruments(r.instruments))
      .catch(() => {});
    apiRequest<{ history: any[] }>('/research/history')
      .then((r) => setHistory(r.history))
      .catch(() => {});
  }, []);

  const handleRunResearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!question.trim()) return;
    setRunning(true);
    setError(null);
    try {
      const res = await apiRequest<any>('/research/ask', {
        method: 'POST',
        body: JSON.stringify({
          question: question.trim(),
          category,
          instrumentKey: instrumentKey || undefined,
          complexity,
        }),
      });
      setResult(res);
      const hist = await apiRequest<{ history: any[] }>('/research/history');
      setHistory(hist.history);
    } catch (err: any) {
      setError(err?.message || 'AI research pipeline failed.');
    } finally {
      setRunning(false);
    }
  };

  const handleExportReport = async (format: 'pdf' | 'xlsx') => {
    if (!result?.report) return;
    const rep = result.report;
    const sections = [
      { heading: 'Key Observations (Facts vs Interpretations)', body: (rep.key_observations || []).join('\n') },
      { heading: 'Financial Metrics', body: (rep.financial_metrics || []).join('\n') },
      { heading: 'Technical Observations', body: (rep.technical_observations || []).join('\n') },
      { heading: 'Risk Factors', body: (rep.risk_factors || []).join('\n') },
      { heading: 'Bullish Scenario', body: String(rep.bullish_scenario || '') },
      { heading: 'Bearish Scenario', body: String(rep.bearish_scenario || '') },
      { heading: 'Assumptions & Missing Data', body: [...(rep.assumptions || []), ...(rep.missing_data || [])].join('\n') },
      { heading: 'Conclusion', body: String(rep.conclusion || '') },
    ];

    try {
      const created = await apiRequest<{ id: string }>(`/reports/${format === 'pdf' ? 'pdf' : 'excel'}`, {
        method: 'POST',
        body: JSON.stringify({
          title: `AF Research — ${question.slice(0, 72) || 'Market Analysis'}`,
          category,
          instrumentKey: instrumentKey || null,
          researchResultId: result.resultId,
          summaryText: String(rep.executive_summary || ''),
          sections,
          sources: rep.sources_and_timestamps || [],
        }),
      });
      window.location.href = apiUrl(`/reports/${created.id}/download`);
    } catch (err: any) {
      setError(err?.message || 'Failed to export report.');
    }
  };

  const handleRunCompare = async (withAi: boolean) => {
    if (compareKeys.length < 2) {
      setError('Select at least 2 instruments to compare.');
      return;
    }
    setCompareLoading(true);
    setError(null);
    try {
      const res = await apiRequest<any>('/research/compare', {
        method: 'POST',
        body: JSON.stringify({ instrumentKeys: compareKeys, includeAi: withAi }),
      });
      setCompareRows(res.comparison || []);
      setCompareAi(res.aiComparison || null);
    } catch (err: any) {
      setError(err?.message || 'Comparison failed.');
    } finally {
      setCompareLoading(false);
    }
  };

  if (mode === 'stock-comparison') {
    const toggleKey = (key: string) => {
      setCompareKeys((prev) =>
        prev.includes(key) ? prev.filter((k) => k !== key) : prev.length < 5 ? [...prev, key] : prev
      );
    };

    return (
      <div className="space-y-6">
        <SectionHeader
          title="Multi-Company Stock Comparison"
          subtitle="Side-by-side verified market, technical, and volatility metrics with honest disclosure of unlinked corporate filings"
          actions={
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleRunCompare(false)}
                disabled={compareLoading}
                className="px-3.5 py-2 rounded-lg border border-slate-700 hover:border-slate-600 bg-[#111827] text-xs font-medium text-slate-200 whitespace-nowrap"
              >
                Compare Metrics
              </button>
              <button
                type="button"
                onClick={() => handleRunCompare(true)}
                disabled={compareLoading}
                className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white whitespace-nowrap"
              >
                Compare + AI Synthesis
              </button>
            </div>
          }
        />

        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-300 mb-2.5">Select 2–5 Instruments ({compareKeys.length} selected)</div>
          <div className="flex flex-wrap gap-2">
            {instruments
              .filter((i) => i.is_index === 0)
              .map((inst) => {
                const active = compareKeys.includes(inst.instrument_key);
                return (
                  <button
                    key={inst.instrument_key}
                    type="button"
                    onClick={() => toggleKey(inst.instrument_key)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-mono border transition-colors ${
                      active
                        ? 'bg-blue-600/20 border-blue-500/50 text-blue-200'
                        : 'bg-[#0B1120] border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {inst.trading_symbol}
                  </button>
                );
              })}
          </div>
        </div>

        {error && <ErrorAlert message={error} />}

        {compareRows.length === 0 ? (
          <EmptyState
            title="Run Side-by-Side Comparison"
            description="Select 2 to 5 NSE equities above and click Compare Metrics to evaluate verified pricing, return, volatility, drawdown, and trend alignment."
          />
        ) : (
          <div className="bg-[#111827] border border-slate-800/90 rounded-xl overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#0F172A] border-b border-slate-800 text-[11px] text-slate-400">
                  <th className="py-3 px-4">Metric</th>
                  {compareRows.map((r) => (
                    <th key={r.instrumentKey} className="py-3 px-4 font-mono text-slate-100">
                      {r.symbol}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums">
                {[
                  ['Sector', (r: any) => r.sector],
                  ['Last Price', (r: any) => (r.lastPrice !== null ? formatCurrencyInr(r.lastPrice) : 'Data unavailable')],
                  ['Day Change %', (r: any) => (r.changePct !== null ? `${formatNumber(r.changePct)}%` : 'Data unavailable')],
                  ['Period Return %', (r: any) => (r.totalReturnPct !== null ? `${formatNumber(r.totalReturnPct)}%` : 'Data unavailable')],
                  ['Annualized Volatility', (r: any) => (r.annualizedVolatilityPct !== null ? `${formatNumber(r.annualizedVolatilityPct)}%` : 'Data unavailable')],
                  ['Max Drawdown', (r: any) => (r.maxDrawdownPct !== null ? `${formatNumber(r.maxDrawdownPct)}%` : 'Data unavailable')],
                  ['RSI (14)', (r: any) => (r.rsi14 !== null ? formatNumber(r.rsi14) : 'Data unavailable')],
                  ['Trend Regime', (r: any) => r.trendRegime],
                  ['Market Cap / P/E / ROE', (r: any) => r.marketCap],
                ].map(([label, getter]) => (
                  <tr key={String(label)}>
                    <td className="py-2.5 px-4 font-sans text-slate-400">{String(label)}</td>
                    {compareRows.map((r) => (
                      <td key={r.instrumentKey} className="py-2.5 px-4 text-slate-200">
                        {(getter as (row: any) => string)(r)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {compareAi && (
          <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-3">
            <h3 className="font-display text-sm font-semibold text-slate-100">AI Cross-Validation Synthesis</h3>
            <p className="text-sm text-slate-300 leading-relaxed">{compareAi.executive_summary}</p>
          </div>
        )}
      </div>
    );
  }

  // AI Research Lab mode
  const activeReport = result?.report;

  return (
    <div className="space-y-6">
      <SectionHeader
        title="AI Research Lab"
        subtitle="Parallel dual-key OpenRouter orchestration (Worker A + Worker B -> Synthesis) with strict 2,000-token output ceiling per request"
      />

      <form onSubmit={handleRunResearch} className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-[11px] font-medium text-slate-400 mb-1.5">Target Instrument (Optional Context)</label>
            <select
              value={instrumentKey}
              onChange={(e) => setInstrumentKey(e.target.value)}
              className="w-full bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100"
            >
              <option value="">Macro / Multi-Asset Question</option>
              {instruments.map((inst) => (
                <option key={inst.instrument_key} value={inst.instrument_key}>
                  {inst.trading_symbol} — {inst.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-400 mb-1.5">Research Category</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100"
            >
              <option>Company &amp; Technical Research</option>
              <option>Index &amp; Macro Outlook</option>
              <option>Options &amp; Volatility Setup</option>
              <option>Investment Risk Assessment</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-400 mb-1.5">Model Selection</label>
            <select
              value={complexity}
              onChange={(e) =>
                setComplexity(e.target.value as 'auto' | 'openrouter_auto' | 'simple' | 'standard' | 'deep')
              }
              className="w-full bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100"
            >
              <option value="auto">Auto (Task-Aware Router)</option>
              <option value="openrouter_auto">OpenRouter Auto (openrouter/auto)</option>
              <option value="simple">Simple (Economical Extraction)</option>
              <option value="standard">Standard (Balanced Reasoning)</option>
              <option value="deep">Deep (Advanced Complex)</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-400 mb-1.5">Research Prompt</label>
          <textarea
            rows={3}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="e.g., Evaluate Nifty 50 technical trend, drawdown profile, and key structural risks based on verified market data..."
            className="w-full bg-[#0B1120] border border-slate-700 rounded-lg p-3 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-slate-500">
            Worker A (Key 1: Fundamentals) + Worker B (Key 2: Technicals &amp; Risk) execute concurrently; 2,000-token cap enforced server-side.
          </span>
          <button
            type="submit"
            disabled={running || !question.trim()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white transition-colors whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{running ? 'Running Parallel Workers...' : 'Run Research Pipeline'}</span>
          </button>
        </div>
      </form>

      {error && <ErrorAlert message={error} />}

      {result && activeReport && (
        <div className="space-y-5">
          {/* Worker Execution Telemetry */}
          <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-4 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums">
                <span className="text-slate-300">
                  Parallel Dual-Key: <strong className="text-emerald-400">{result.parallelExecutionUsed ? 'Yes' : 'Single-Key'}</strong>
                </span>
                <span className="text-slate-400">
                  Worker A ({result.workerA.keySlot}): {result.workerA.completionTokens} tok · {result.workerA.latencyMs}ms
                </span>
                <span className="text-slate-400">
                  Worker B ({result.workerB.keySlot}): {result.workerB.completionTokens} tok · {result.workerB.latencyMs}ms
                </span>
                <span className="text-slate-400">
                  Total Tokens: {result.totalTokens}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleExportReport('pdf')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs text-slate-200"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Export PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleExportReport('xlsx')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs text-slate-200"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>Export Excel</span>
                </button>
              </div>
            </div>
            {(result.modelSelection || result.workerA?.model || result.synthesis?.model) && (
              <div className="pt-2 border-t border-slate-800/70 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400 font-mono">
                {result.modelSelection && (
                  <span className="text-blue-300">
                    Router: {result.modelSelection.strategy} ({result.modelSelection.selectedTier})
                  </span>
                )}
                <span>Worker A: {result.workerA?.model || '—'}</span>
                <span>·</span>
                <span>Worker B: {result.workerB?.model || '—'}</span>
                <span>·</span>
                <span>Synthesis: {result.synthesis?.model || '—'}</span>
                {result.modelSelection?.reason && (
                  <>
                    <span>·</span>
                    <span className="font-sans text-slate-400">{result.modelSelection.reason}</span>
                  </>
                )}
              </div>
            )}
          </div>

          {result.needsContinuation && (
            <div className="p-3 rounded-lg bg-amber-950/35 border border-amber-800/60 text-xs text-amber-200">
              Notice: At least one worker reached the 2,000-token per-request ceiling (`finish_reason: length`). Submit a focused follow-up section query for deeper expansion.
            </div>
          )}

          {/* Structured Research Report */}
          <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-6 space-y-6">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-50 mb-2">Executive Summary</h3>
              <p className="text-sm text-slate-300 leading-relaxed whitespace-pre-line">{activeReport.executive_summary}</p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-4 border-t border-slate-800/80">
              <div>
                <h4 className="text-xs font-semibold text-slate-200 mb-2">Key Observations (Facts vs Interpretations)</h4>
                <ul className="space-y-1.5 text-xs text-slate-300 list-disc pl-4">
                  {(activeReport.key_observations || []).map((item: string, idx: number) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </div>
              <div>
                <h4 className="text-xs font-semibold text-slate-200 mb-2">Risk Factors &amp; Missing Data</h4>
                <ul className="space-y-1.5 text-xs text-slate-300 list-disc pl-4">
                  {(activeReport.risk_factors || []).map((item: string, idx: number) => (
                    <li key={idx}>{item}</li>
                  ))}
                  {(activeReport.missing_data || []).map((item: string, idx: number) => (
                    <li key={`m-${idx}`} className="text-amber-300/90">Missing: {item}</li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-4 border-t border-slate-800/80">
              <div className="p-4 rounded-lg bg-[#0B1120] border border-slate-800">
                <h4 className="text-xs font-semibold text-emerald-400 mb-1.5">Bullish Scenario</h4>
                <p className="text-xs text-slate-300 leading-relaxed">{activeReport.bullish_scenario}</p>
              </div>
              <div className="p-4 rounded-lg bg-[#0B1120] border border-slate-800">
                <h4 className="text-xs font-semibold text-red-400 mb-1.5">Bearish Scenario</h4>
                <p className="text-xs text-slate-300 leading-relaxed">{activeReport.bearish_scenario}</p>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-800/80 text-xs text-slate-400 space-y-1.5">
              <div>
                <strong className="text-slate-300">Conclusion:</strong> {activeReport.conclusion}
              </div>
              <div className="font-mono text-[11px] text-slate-500">
                Sources: {(activeReport.sources_and_timestamps || []).join(' · ')}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Past Research Sessions */}
      {history.length > 0 && (
        <section className="bg-[#111827] border border-slate-800/90 rounded-xl p-5">
          <div className="flex items-center gap-2 mb-3">
            <Cpu className="w-4 h-4 text-blue-400" />
            <h3 className="font-display text-sm font-semibold text-slate-200">Recent Research Queries</h3>
          </div>
          <div className="divide-y divide-slate-800/70">
            {history.slice(0, 6).map((h) => (
              <button
                key={h.id}
                type="button"
                onClick={() =>
                  setResult({
                    resultId: h.id,
                    report: h.report,
                    parallelExecutionUsed: true,
                    totalTokens: h.total_tokens,
                    needsContinuation: Boolean(h.needs_continuation),
                    workerA: { keySlot: 'key_1', model: h.worker_a_model, completionTokens: 0, latencyMs: 0 },
                    workerB: { keySlot: 'key_2', model: h.worker_b_model, completionTokens: 0, latencyMs: 0 },
                    synthesis: { keySlot: 'key_1', model: h.synthesis_model, completionTokens: 0, latencyMs: 0 },
                  })
                }
                className="w-full py-2.5 flex items-center justify-between gap-4 text-left hover:bg-slate-800/30 px-2 rounded transition-colors text-xs"
              >
                <span className="text-slate-200 truncate">{h.question}</span>
                <span className="font-mono text-[11px] text-slate-500 shrink-0">{formatTimestamp(h.created_at)}</span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
