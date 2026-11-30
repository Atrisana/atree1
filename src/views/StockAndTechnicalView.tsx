import React, { useEffect, useState, useCallback } from 'react';
import { Search, Upload, Download } from 'lucide-react';
import { apiRequest, formatCompactVolume, formatCurrencyInr, formatNumber } from '../lib/api';
import type { CandlePoint, DataStatus, IndicatorSummary, InstrumentItem, MarketQuoteItem } from '../types/af';
import { CandlestickChart } from '../components/CandlestickChart';
import { DataStatusLabel, ErrorAlert, SectionHeader, SkeletonBlock } from '../components/ui/TerminalPrimitives';

interface StockAndTechnicalViewProps {
  mode: 'stock-intelligence' | 'historical-analysis' | 'technical-analysis';
  initialSymbol?: string;
}

export const StockAndTechnicalView: React.FC<StockAndTechnicalViewProps> = ({ mode, initialSymbol }) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [instruments, setInstruments] = useState<InstrumentItem[]>([]);
  const [selectedSymbol, setSelectedSymbol] = useState(initialSymbol || 'RELIANCE');
  const [interval, setInterval] = useState('1d');
  const [fromDate, setFromDate] = useState(() => new Date(Date.now() - 180 * 86400 * 1000).toISOString().slice(0, 10));
  const [toDate, setToDate] = useState(() => new Date().toISOString().slice(0, 10));

  const [instrument, setInstrument] = useState<InstrumentItem | null>(null);
  const [quote, setQuote] = useState<MarketQuoteItem | null>(null);
  const [candles, setCandles] = useState<CandlePoint[]>([]);
  const [candleStatus, setCandleStatus] = useState<DataStatus>('UNAVAILABLE');
  const [candleSource, setCandleSource] = useState('none');
  const [indicators, setIndicators] = useState<IndicatorSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Overlay toggles
  const [showSma20, setShowSma20] = useState(true);
  const [showSma50, setShowSma50] = useState(true);
  const [showBb, setShowBb] = useState(false);

  // Verified OHLCV CSV Import modal/drawer
  const [showImport, setShowImport] = useState(false);
  const [csvText, setCsvText] = useState('');
  const [importFeedback, setImportFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (initialSymbol) setSelectedSymbol(initialSymbol);
  }, [initialSymbol]);

  useEffect(() => {
    apiRequest<{ instruments: InstrumentItem[] }>(`/stocks/search?q=${encodeURIComponent(searchQuery)}`)
      .then((r) => setInstruments(r.instruments))
      .catch(() => {});
  }, [searchQuery]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const stockRes = await apiRequest<any>(`/stocks/${encodeURIComponent(selectedSymbol)}`);
      setInstrument(stockRes.instrument);
      setQuote(stockRes.quote);

      if (mode === 'historical-analysis' || interval !== '1d') {
        const histRes = await apiRequest<any>(
          `/historical/candles?instrument_key=${encodeURIComponent(stockRes.instrument.instrument_key)}&interval=${encodeURIComponent(interval)}&from=${encodeURIComponent(fromDate)}&to=${encodeURIComponent(toDate)}`
        );
        setCandles(histRes.candles || []);
        setCandleStatus(histRes.dataStatus || 'UNAVAILABLE');
        setCandleSource(histRes.source || 'none');
        setIndicators(histRes.indicators || null);
      } else {
        setCandles(stockRes.candles || []);
        setCandleStatus(stockRes.candleStatus || 'UNAVAILABLE');
        setCandleSource(stockRes.candleSource || 'none');
        setIndicators(stockRes.indicators || null);
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load instrument analytics.');
    } finally {
      setLoading(false);
    }
  }, [selectedSymbol, interval, fromDate, toDate, mode]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleImportCsv = async (e: React.FormEvent) => {
    e.preventDefault();
    setImportFeedback(null);
    if (!instrument) return;

    const lines = csvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.toLowerCase().startsWith('date') && !l.toLowerCase().startsWith('time'));

    const parsedCandles: CandlePoint[] = [];
    for (const line of lines) {
      const parts = line.split(',').map((p) => p.trim());
      if (parts.length < 5) continue;
      const open = Number(parts[1]);
      const high = Number(parts[2]);
      const low = Number(parts[3]);
      const close = Number(parts[4]);
      const volume = parts[5] ? Number(parts[5]) : 0;
      if ([open, high, low, close].every((n) => Number.isFinite(n) && n > 0)) {
        parsedCandles.push({ time: parts[0].slice(0, 10), open, high, low, close, volume: Number.isFinite(volume) ? volume : 0 });
      }
    }

    if (parsedCandles.length < 2) {
      setImportFeedback('Provide at least 2 valid CSV rows: YYYY-MM-DD,open,high,low,close,volume');
      return;
    }

    try {
      const res = await apiRequest<{ imported: number }>('/historical/import', {
        method: 'POST',
        body: JSON.stringify({
          instrumentKey: instrument.instrument_key,
          interval,
          candles: parsedCandles,
        }),
      });
      setImportFeedback(`Imported ${res.imported} verified OHLCV candles and recalculated indicators.`);
      setCsvText('');
      setShowImport(false);
      await loadData();
    } catch (err: any) {
      setImportFeedback(err?.message || 'Failed to import candles.');
    }
  };

  const titleMap = {
    'stock-intelligence': 'Stock Intelligence',
    'historical-analysis': 'Historical Market Analysis',
    'technical-analysis': 'Deterministic Technical Analysis Engine',
  };

  const latestInd = indicators?.latest;

  return (
    <div className="space-y-6">
      <SectionHeader
        title={titleMap[mode]}
        subtitle="TradingView Lightweight Charts + deterministic server-side technical & historical analytics"
        actions={
          <button
            type="button"
            onClick={() => setShowImport((v) => !v)}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-700 hover:border-slate-600 bg-[#111827] text-xs font-medium text-slate-200 transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Import Verified OHLCV</span>
          </button>
        }
      />

      {/* Instrument Selector & Timeframe Toolbar */}
      <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
        <div className="md:col-span-4">
          <label className="block text-[11px] font-medium text-slate-400 mb-1.5">Search Instrument</label>
          <div className="relative">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter symbol or company..."
              className="w-full bg-[#0B1120] border border-slate-700 rounded-lg pl-9 pr-3 py-2 text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
            />
          </div>
        </div>

        <div className="md:col-span-3">
          <label className="block text-[11px] font-medium text-slate-400 mb-1.5">Active Instrument</label>
          <select
            value={selectedSymbol}
            onChange={(e) => setSelectedSymbol(e.target.value)}
            className="w-full bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-blue-500"
          >
            {instruments.map((inst) => (
              <option key={inst.instrument_key} value={inst.trading_symbol}>
                {inst.trading_symbol} — {inst.name}
              </option>
            ))}
          </select>
        </div>

        <div className="md:col-span-2">
          <label className="block text-[11px] font-medium text-slate-400 mb-1.5">Interval</label>
          <select
            value={interval}
            onChange={(e) => setInterval(e.target.value)}
            className="w-full bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-blue-500"
          >
            <option value="1d">1 Day</option>
            <option value="1w">1 Week</option>
            <option value="1mo">1 Month</option>
            <option value="1h">1 Hour</option>
            <option value="15m">15 Min</option>
            <option value="5m">5 Min</option>
          </select>
        </div>

        <div className="md:col-span-3 grid grid-cols-2 gap-2">
          <div>
            <label className="block text-[11px] font-medium text-slate-400 mb-1.5">From</label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="w-full bg-[#0B1120] border border-slate-700 rounded-lg px-2.5 py-2 text-xs font-mono text-slate-100"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-400 mb-1.5">To</label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="w-full bg-[#0B1120] border border-slate-700 rounded-lg px-2.5 py-2 text-xs font-mono text-slate-100"
            />
          </div>
        </div>
      </div>

      {/* CSV Import Drawer */}
      {showImport && (
        <form onSubmit={handleImportCsv} className="bg-[#111827] border border-blue-800/50 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-slate-100">
              Import Verified Historical OHLCV CSV ({instrument?.trading_symbol || selectedSymbol})
            </h3>
            <span className="text-[11px] font-mono text-slate-400">Format: YYYY-MM-DD,open,high,low,close,volume</span>
          </div>
          <textarea
            rows={5}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            placeholder="2026-10-01,2910.00,2945.50,2898.00,2934.20,4250100&#10;2026-10-02,2935.00,2960.00,2920.10,2951.80,3890400"
            className="w-full bg-[#0B1120] border border-slate-700 rounded-lg p-3 text-xs font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
          />
          {importFeedback && <p className="text-xs text-amber-300">{importFeedback}</p>}
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowImport(false)}
              className="px-3.5 py-1.5 rounded-lg border border-slate-700 text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white"
            >
              Import &amp; Compute Indicators
            </button>
          </div>
        </form>
      )}

      {error && <ErrorAlert message={error} onRetry={loadData} />}

      {loading ? (
        <SkeletonBlock rows={6} />
      ) : (
        <>
          {/* Instrument Header Summary */}
          {instrument && (
            <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h3 className="font-display text-lg font-bold text-slate-50">{instrument.trading_symbol}</h3>
                  <span className="text-xs text-slate-400">·</span>
                  <span className="text-sm text-slate-300">{instrument.name}</span>
                </div>
                <div className="mt-1 flex items-center flex-wrap gap-2 text-xs text-slate-400">
                  <span>{instrument.exchange}</span>
                  <span aria-hidden="true">·</span>
                  <span>{instrument.sector || 'Unclassified'}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-[11px]">{instrument.instrument_key}</span>
                  {instrument.isin && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-[11px]">ISIN {instrument.isin}</span>
                    </>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-6 flex-wrap font-mono tabular-nums">
                <div>
                  <div className="text-[11px] text-slate-400">Latest Price</div>
                  <div className="text-lg font-semibold text-slate-50">
                    {quote?.lastPrice !== null && quote?.lastPrice !== undefined
                      ? formatCurrencyInr(quote.lastPrice)
                      : 'Data unavailable'}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">Day Change</div>
                  <div className={`text-sm font-medium ${(quote?.changePct ?? 0) >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                    {quote?.changePct !== null && quote?.changePct !== undefined
                      ? `${quote.changePct >= 0 ? '+' : ''}${formatNumber(quote.changePct)}%`
                      : 'Data unavailable'}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">Volume</div>
                  <div className="text-sm text-slate-200">{formatCompactVolume(quote?.volume)}</div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">Feed Status</div>
                  <DataStatusLabel status={quote?.dataStatus || 'UNAVAILABLE'} source={quote?.source} />
                </div>
              </div>
            </div>
          )}

          {/* Chart Section */}
          <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-200">OHLCV Price &amp; Overlay Chart</h3>
                <DataStatusLabel status={candleStatus} source={candleSource} />
              </div>
              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setShowSma20((v) => !v)}
                  className={`px-2.5 py-1 rounded-md border transition-colors ${
                    showSma20 ? 'border-blue-500/50 bg-blue-500/15 text-blue-300' : 'border-slate-700 text-slate-400'
                  }`}
                >
                  SMA 20
                </button>
                <button
                  type="button"
                  onClick={() => setShowSma50((v) => !v)}
                  className={`px-2.5 py-1 rounded-md border transition-colors ${
                    showSma50 ? 'border-amber-500/50 bg-amber-500/15 text-amber-300' : 'border-slate-700 text-slate-400'
                  }`}
                >
                  SMA 50
                </button>
                <button
                  type="button"
                  onClick={() => setShowBb((v) => !v)}
                  className={`px-2.5 py-1 rounded-md border transition-colors ${
                    showBb ? 'border-slate-500 bg-slate-700/40 text-slate-200' : 'border-slate-700 text-slate-400'
                  }`}
                >
                  Bollinger (20,2)
                </button>
              </div>
            </div>

            <CandlestickChart
              candles={candles}
              sma20={showSma20 ? indicators?.series?.sma20 : undefined}
              sma50={showSma50 ? indicators?.series?.sma50 : undefined}
              bbUpper={showBb ? indicators?.series?.bbUpper : undefined}
              bbLower={showBb ? indicators?.series?.bbLower : undefined}
              height={390}
            />
          </div>

          {/* Deterministic Technical Indicators Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5">
              <div className="flex items-center justify-between mb-4">
                <h3 className="font-display text-sm font-semibold text-slate-200">Trend, Momentum &amp; Volatility Indicators</h3>
                <span className="text-xs font-mono text-slate-400">
                  {indicators?.ok ? `${indicators.candleCount} candles` : 'No candles'}
                </span>
              </div>

              {!latestInd ? (
                <p className="text-xs text-slate-400 py-4">
                  Data unavailable — retrieve historical candles via Upstox or import OHLCV CSV data to calculate deterministic technical indicators.
                </p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 font-mono tabular-nums text-xs">
                  {[
                    ['Trend Regime', latestInd.trendRegime],
                    ['SMA (20)', formatNumber(latestInd.sma20)],
                    ['SMA (50)', formatNumber(latestInd.sma50)],
                    ['EMA (20)', formatNumber(latestInd.ema20)],
                    ['EMA (50)', formatNumber(latestInd.ema50)],
                    ['VWAP', formatNumber(latestInd.vwap)],
                    ['RSI (14)', formatNumber(latestInd.rsi14)],
                    ['MACD (12,26)', formatNumber(latestInd.macd)],
                    ['MACD Signal (9)', formatNumber(latestInd.macdSignal)],
                    ['Bollinger Upper', formatNumber(latestInd.bbUpper)],
                    ['Bollinger Lower', formatNumber(latestInd.bbLower)],
                    ['ATR (14)', formatNumber(latestInd.atr14)],
                    ['ADX (14)', formatNumber(latestInd.adx14)],
                    ['Stoch %K / %D', `${formatNumber(latestInd.stochK)} / ${formatNumber(latestInd.stochD)}`],
                    ['OBV', formatCompactVolume(latestInd.obv)],
                  ].map(([label, val]) => (
                    <div key={String(label)} className="p-3 rounded-lg bg-[#0B1120] border border-slate-800/80">
                      <div className="text-[11px] font-sans text-slate-400">{label}</div>
                      <div className="text-slate-100 font-medium mt-1 truncate">{val}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-5">
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-200 mb-3">Historical Return &amp; Risk Profile</h3>
                {!latestInd ? (
                  <p className="text-xs text-slate-400">Data unavailable until historical series is loaded.</p>
                ) : (
                  <div className="grid grid-cols-2 gap-3 font-mono tabular-nums text-xs">
                    <div className="p-3 rounded-lg bg-[#0B1120] border border-slate-800/80">
                      <div className="text-[11px] font-sans text-slate-400">Period Total Return</div>
                      <div className={`mt-1 font-semibold ${(latestInd.totalReturnPct ?? 0) >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                        {latestInd.totalReturnPct !== null ? `${formatNumber(latestInd.totalReturnPct)}%` : 'Data unavailable'}
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-[#0B1120] border border-slate-800/80">
                      <div className="text-[11px] font-sans text-slate-400">Annualized Volatility</div>
                      <div className="mt-1 text-slate-100 font-semibold">
                        {latestInd.annualizedVolatilityPct !== null ? `${formatNumber(latestInd.annualizedVolatilityPct)}%` : 'Data unavailable'}
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-[#0B1120] border border-slate-800/80">
                      <div className="text-[11px] font-sans text-slate-400">Maximum Drawdown</div>
                      <div className="mt-1 text-red-400 font-semibold">
                        {latestInd.maxDrawdownPct !== null ? `${formatNumber(latestInd.maxDrawdownPct)}%` : 'Data unavailable'}
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-[#0B1120] border border-slate-800/80">
                      <div className="text-[11px] font-sans text-slate-400">Volume vs 20D Avg</div>
                      <div className="mt-1 text-slate-100 font-semibold">
                        {latestInd.volumeRatio !== null ? `${latestInd.volumeRatio}x` : 'Data unavailable'}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="pt-4 border-t border-slate-800/80">
                <h4 className="text-xs font-semibold text-slate-300 mb-2">Detected Pivot Support &amp; Resistance</h4>
                {!latestInd ? (
                  <p className="text-xs text-slate-500">Data unavailable</p>
                ) : (
                  <div className="grid grid-cols-2 gap-3 text-xs font-mono tabular-nums">
                    <div>
                      <span className="text-[11px] font-sans text-emerald-400 block mb-1">Support Levels</span>
                      <span className="text-slate-200">
                        {latestInd.supportLevels.length > 0 ? latestInd.supportLevels.map((v) => formatNumber(v)).join(', ') : 'None clustered'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] font-sans text-red-400 block mb-1">Resistance Levels</span>
                      <span className="text-slate-200">
                        {latestInd.resistanceLevels.length > 0 ? latestInd.resistanceLevels.map((v) => formatNumber(v)).join(', ') : 'None clustered'}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {mode === 'stock-intelligence' && (
                <div className="pt-4 border-t border-slate-800/80 flex items-center justify-between gap-3">
                  <div>
                    <h4 className="text-xs font-semibold text-slate-300">Corporate Fundamentals &amp; Filings</h4>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Data unavailable — connect an authorized NSE/BSE corporate fundamentals feed to display P/E, EPS, Revenue, and Balance Sheet items.
                    </p>
                  </div>
                  <Download className="w-4 h-4 text-slate-600 shrink-0" />
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
