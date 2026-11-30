import React, { useEffect, useState, useCallback } from 'react';
import { Plus, Trash2, Download, ShieldAlert } from 'lucide-react';
import { apiRequest, formatCurrencyInr, formatNumber } from '../lib/api';
import type { InstrumentItem, NavSectionId } from '../types/af';
import { DataStatusLabel, EmptyState, ErrorAlert, SectionHeader, SkeletonBlock } from '../components/ui/TerminalPrimitives';

interface WatchlistPortfolioRiskViewProps {
  mode: 'watchlists' | 'portfolio-monitor' | 'risk-analytics';
  onOpenStock: (section: NavSectionId, symbol: string) => void;
}

export const WatchlistPortfolioRiskView: React.FC<WatchlistPortfolioRiskViewProps> = ({ mode, onOpenStock }) => {
  const [instruments, setInstruments] = useState<InstrumentItem[]>([]);
  const [watchlists, setWatchlists] = useState<any[]>([]);
  const [portfolio, setPortfolio] = useState<any>(null);
  const [riskData, setRiskData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Watchlist forms
  const [newWlName, setNewWlName] = useState('');
  const [addItemWlId, setAddItemWlId] = useState<number>(1);
  const [addItemKey, setAddItemKey] = useState('NSE_EQ|INE002A01018');

  // Portfolio holding form
  const [holdingKey, setHoldingKey] = useState('NSE_EQ|INE002A01018');
  const [holdingQty, setHoldingQty] = useState('10');
  const [holdingPrice, setHoldingPrice] = useState('2500');
  const [holdingAccount, setHoldingAccount] = useState('Family Core');

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const instRes = await apiRequest<{ instruments: InstrumentItem[] }>('/stocks/search');
      setInstruments(instRes.instruments);

      if (mode === 'watchlists') {
        const res = await apiRequest<{ watchlists: any[] }>('/watchlists');
        setWatchlists(res.watchlists);
        if (res.watchlists[0]) setAddItemWlId(res.watchlists[0].id);
      } else if (mode === 'portfolio-monitor') {
        const res = await apiRequest<any>('/portfolio');
        setPortfolio(res);
      } else if (mode === 'risk-analytics') {
        const res = await apiRequest<any>('/risk/analyze', { method: 'POST', body: JSON.stringify({}) });
        setRiskData(res);
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load data.');
    } finally {
      setLoading(false);
    }
  }, [mode]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleCreateWatchlist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWlName.trim()) return;
    try {
      await apiRequest('/watchlists', {
        method: 'POST',
        body: JSON.stringify({ name: newWlName.trim(), category: 'Custom' }),
      });
      setNewWlName('');
      await loadAll();
    } catch (err: any) {
      setError(err?.message || 'Could not create watchlist.');
    }
  };

  const handleAddWatchlistItem = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest(`/watchlists/${addItemWlId}/items`, {
        method: 'POST',
        body: JSON.stringify({ instrumentKey: addItemKey }),
      });
      await loadAll();
    } catch (err: any) {
      setError(err?.message || 'Could not add instrument.');
    }
  };

  const handleExportWatchlistCsv = (wl: any) => {
    const header = 'Symbol,Name,Exchange,LastPrice,ChangePct,Status\n';
    const body = (wl.items || [])
      .map(
        (it: any) =>
          `${it.trading_symbol},"${it.name}",${it.exchange},${it.quote?.lastPrice ?? ''},${it.quote?.changePct ?? ''},${it.quote?.dataStatus ?? 'UNAVAILABLE'}`
      )
      .join('\n');
    const blob = new Blob([header + body], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${wl.name.toLowerCase().replace(/\s+/g, '_')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleAddHolding = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/portfolio/holdings', {
        method: 'POST',
        body: JSON.stringify({
          instrumentKey: holdingKey,
          quantity: Number(holdingQty),
          avgBuyPrice: Number(holdingPrice),
          accountLabel: holdingAccount,
        }),
      });
      await loadAll();
    } catch (err: any) {
      setError(err?.message || 'Could not save holding.');
    }
  };

  if (loading) {
    return <SkeletonBlock rows={6} />;
  }

  if (mode === 'watchlists') {
    return (
      <div className="space-y-6">
        <SectionHeader
          title="Watchlists"
          subtitle="PostgreSQL/SQLite persisted instrument groups with live/cached market status and CSV export"
        />
        {error && <ErrorAlert message={error} />}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <form onSubmit={handleCreateWatchlist} className="bg-[#111827] border border-slate-800/90 rounded-xl p-4 flex gap-2">
            <input
              type="text"
              value={newWlName}
              onChange={(e) => setNewWlName(e.target.value)}
              placeholder="New watchlist name..."
              className="flex-1 bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Create List</span>
            </button>
          </form>

          <form onSubmit={handleAddWatchlistItem} className="bg-[#111827] border border-slate-800/90 rounded-xl p-4 flex flex-wrap sm:flex-nowrap gap-2">
            <select
              value={addItemWlId}
              onChange={(e) => setAddItemWlId(Number(e.target.value))}
              className="bg-[#0B1120] border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-slate-100"
            >
              {watchlists.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
            <select
              value={addItemKey}
              onChange={(e) => setAddItemKey(e.target.value)}
              className="flex-1 bg-[#0B1120] border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-slate-100"
            >
              {instruments.map((inst) => (
                <option key={inst.instrument_key} value={inst.instrument_key}>
                  {inst.trading_symbol} — {inst.name}
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="px-3.5 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-medium text-slate-200 whitespace-nowrap"
            >
              Add Symbol
            </button>
          </form>
        </div>

        <div className="space-y-6">
          {watchlists.map((wl) => (
            <div key={wl.id} className="bg-[#111827] border border-slate-800/90 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-800/80 flex items-center justify-between">
                <div>
                  <h3 className="font-display text-sm font-semibold text-slate-100">{wl.name}</h3>
                  <span className="text-xs text-slate-500">{wl.category} · {wl.items.length} instruments</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleExportWatchlistCsv(wl)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 text-xs text-slate-300 hover:bg-slate-800"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await apiRequest(`/watchlists/${wl.id}`, { method: 'DELETE' });
                      await loadAll();
                    }}
                    className="p-1.5 text-slate-500 hover:text-red-400"
                    title="Delete watchlist"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#0F172A] border-b border-slate-800 text-[11px] text-slate-400">
                      <th className="py-2.5 px-4">Symbol</th>
                      <th className="py-2.5 px-4">Sector</th>
                      <th className="py-2.5 px-4 text-right">Last Price</th>
                      <th className="py-2.5 px-4 text-right">Change %</th>
                      <th className="py-2.5 px-4">Status</th>
                      <th className="py-2.5 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {wl.items.map((it: any) => (
                      <tr key={it.id} className="hover:bg-slate-800/30">
                        <td className="py-2.5 px-4">
                          <button
                            type="button"
                            onClick={() => onOpenStock('stock-intelligence', it.trading_symbol)}
                            className="font-medium text-blue-400 hover:text-blue-300 text-left"
                          >
                            {it.trading_symbol}
                          </button>
                        </td>
                        <td className="py-2.5 px-4 text-slate-400">{it.sector || '—'}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-100">
                          {it.quote?.lastPrice !== null && it.quote?.lastPrice !== undefined
                            ? formatCurrencyInr(it.quote.lastPrice)
                            : 'Data unavailable'}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                          {it.quote?.changePct !== null && it.quote?.changePct !== undefined
                            ? `${formatNumber(it.quote.changePct)}%`
                            : '—'}
                        </td>
                        <td className="py-2.5 px-4">
                          <DataStatusLabel status={it.quote?.dataStatus || 'UNAVAILABLE'} />
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <button
                            type="button"
                            onClick={async () => {
                              await apiRequest(`/watchlists/${wl.id}/items/${it.id}`, { method: 'DELETE' });
                              await loadAll();
                            }}
                            className="text-slate-500 hover:text-red-400"
                          >
                            Remove
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (mode === 'portfolio-monitor') {
    const holdings = portfolio?.holdings || [];
    const summary = portfolio?.summary;

    return (
      <div className="space-y-6">
        <SectionHeader
          title="Read-Only Portfolio Monitor"
          subtitle="Manual family holdings ledger with unrealized P&L, allocation weights, and sector exposure — zero broker execution"
        />
        {error && <ErrorAlert message={error} />}

        <form onSubmit={handleAddHolding} className="bg-[#111827] border border-slate-800/90 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-5 gap-3 items-end">
          <div className="sm:col-span-2">
            <label className="block text-[11px] text-slate-400 mb-1">Instrument</label>
            <select
              value={holdingKey}
              onChange={(e) => setHoldingKey(e.target.value)}
              className="w-full bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100"
            >
              {instruments.filter((i) => i.is_index === 0).map((inst) => (
                <option key={inst.instrument_key} value={inst.instrument_key}>
                  {inst.trading_symbol} — {inst.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Quantity</label>
            <input
              type="number"
              step="any"
              value={holdingQty}
              onChange={(e) => setHoldingQty(e.target.value)}
              className="w-full bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-slate-100"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Avg Buy Price (INR)</label>
            <input
              type="number"
              step="any"
              value={holdingPrice}
              onChange={(e) => setHoldingPrice(e.target.value)}
              className="w-full bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-slate-100"
            />
          </div>
          <button
            type="submit"
            className="py-2 px-4 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white whitespace-nowrap"
          >
            Add Holding
          </button>
        </form>

        {summary && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 font-mono tabular-nums">
            <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-4">
              <div className="text-[11px] font-sans text-slate-400">Total Invested</div>
              <div className="text-lg font-semibold text-slate-50 mt-1">{formatCurrencyInr(summary.totalInvested)}</div>
            </div>
            <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-4">
              <div className="text-[11px] font-sans text-slate-400">Current Market Value</div>
              <div className="text-lg font-semibold text-slate-50 mt-1">
                {summary.totalCurrentValue !== null ? formatCurrencyInr(summary.totalCurrentValue) : 'Awaiting live quotes'}
              </div>
            </div>
            <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-4">
              <div className="text-[11px] font-sans text-slate-400">Unrealized P&amp;L</div>
              <div className={`text-lg font-semibold mt-1 ${(summary.totalPnl ?? 0) >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                {summary.totalPnl !== null ? formatCurrencyInr(summary.totalPnl) : 'Data unavailable'}
              </div>
            </div>
          </div>
        )}

        {holdings.length === 0 ? (
          <EmptyState
            title="No Holdings Recorded"
            description="Add your equity holdings above to track invested cost, market value, unrealized P&L, sector allocation, and portfolio risk metrics."
          />
        ) : (
          <div className="bg-[#111827] border border-slate-800/90 rounded-xl overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#0F172A] border-b border-slate-800 text-[11px] text-slate-400">
                  <th className="py-2.5 px-4">Symbol</th>
                  <th className="py-2.5 px-4 text-right">Qty</th>
                  <th className="py-2.5 px-4 text-right">Avg Price</th>
                  <th className="py-2.5 px-4 text-right">LTP</th>
                  <th className="py-2.5 px-4 text-right">Invested</th>
                  <th className="py-2.5 px-4 text-right">P&amp;L</th>
                  <th className="py-2.5 px-4 text-right">Alloc %</th>
                  <th className="py-2.5 px-4 text-right">Remove</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums">
                {holdings.map((h: any) => (
                  <tr key={h.id}>
                    <td className="py-2.5 px-4 font-sans">
                      <div className="font-medium text-slate-100">{h.trading_symbol}</div>
                      <div className="text-[11px] text-slate-500">{h.sector}</div>
                    </td>
                    <td className="py-2.5 px-4 text-right">{h.quantity}</td>
                    <td className="py-2.5 px-4 text-right">{formatCurrencyInr(h.avg_buy_price)}</td>
                    <td className="py-2.5 px-4 text-right">
                      {h.currentPrice !== null ? formatCurrencyInr(h.currentPrice) : 'Unavailable'}
                    </td>
                    <td className="py-2.5 px-4 text-right">{formatCurrencyInr(h.investedValue)}</td>
                    <td className={`py-2.5 px-4 text-right ${(h.unrealizedPnl ?? 0) >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                      {h.unrealizedPnl !== null ? `${formatCurrencyInr(h.unrealizedPnl)} (${formatNumber(h.returnPct)}%)` : '—'}
                    </td>
                    <td className="py-2.5 px-4 text-right">{formatNumber(h.allocationPct)}%</td>
                    <td className="py-2.5 px-4 text-right font-sans">
                      <button
                        type="button"
                        onClick={async () => {
                          await apiRequest(`/portfolio/holdings/${h.id}`, { method: 'DELETE' });
                          await loadAll();
                        }}
                        className="text-slate-500 hover:text-red-400"
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    );
  }

  // Risk Analytics mode
  return (
    <div className="space-y-6">
      <SectionHeader
        title="Quantitative Risk Analytics"
        subtitle="Portfolio volatility, drawdown, Sharpe, Sortino, Beta, empirical VaR/CVaR, concentration (HHI), and pairwise correlation"
      />
      {error && <ErrorAlert message={error} />}

      {riskData?.empty ? (
        <EmptyState
          title="No Portfolio Series to Analyze"
          description={riskData.message}
        />
      ) : riskData ? (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 font-mono tabular-nums">
            {[
              ['Annualized Volatility', riskData.annualizedVolatilityPct !== null ? `${formatNumber(riskData.annualizedVolatilityPct)}%` : 'Data unavailable'],
              ['Maximum Drawdown', riskData.maxDrawdownPct !== null ? `${formatNumber(riskData.maxDrawdownPct)}%` : 'Data unavailable'],
              ['Sharpe Ratio', riskData.sharpeRatio !== null ? formatNumber(riskData.sharpeRatio, 3) : 'Data unavailable'],
              ['Sortino Ratio', riskData.sortinoRatio !== null ? formatNumber(riskData.sortinoRatio, 3) : 'Data unavailable'],
              ['Beta vs Nifty 50', riskData.betaVsNifty50 !== null ? formatNumber(riskData.betaVsNifty50, 3) : 'Data unavailable'],
              ['Daily VaR (95%)', riskData.var95DailyPct !== null ? `${formatNumber(riskData.var95DailyPct)}%` : 'Data unavailable'],
              ['Daily CVaR (95%)', riskData.cvar95DailyPct !== null ? `${formatNumber(riskData.cvar95DailyPct)}%` : 'Data unavailable'],
              ['Concentration (HHI)', riskData.concentrationHhi !== null ? String(riskData.concentrationHhi) : 'Data unavailable'],
            ].map(([label, val]) => (
              <div key={String(label)} className="bg-[#111827] border border-slate-800/90 rounded-xl p-4">
                <div className="text-[11px] font-sans text-slate-400">{label}</div>
                <div className="text-base font-semibold text-slate-50 mt-1">{val}</div>
              </div>
            ))}
          </div>

          <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
              <ShieldAlert className="w-4 h-4" />
              <span>Model Assumptions &amp; Limitations</span>
            </div>
            <ul className="list-disc pl-5 text-xs text-slate-400 space-y-1">
              {(riskData.assumptions || []).map((a: string, i: number) => (
                <li key={i}>{a}</li>
              ))}
            </ul>
          </div>
        </>
      ) : null}
    </div>
  );
};
