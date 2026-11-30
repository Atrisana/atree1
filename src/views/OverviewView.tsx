import React, { useEffect, useState, useCallback } from 'react';
import { RefreshCw, ArrowUpRight, ArrowDownRight, ExternalLink, FileText } from 'lucide-react';
import { apiRequest, formatCompactVolume, formatCurrencyInr, formatNumber, formatTimestamp } from '../lib/api';
import type { IntegrationStatusRow, MarketQuoteItem, NavSectionId, ReportRecord } from '../types/af';
import { DataStatusLabel, EmptyState, ErrorAlert, SectionHeader, SkeletonBlock } from '../components/ui/TerminalPrimitives';

interface OverviewResponse {
  marketSession: string;
  upstoxConfigured: boolean;
  fetchError: string | null;
  benchmarks: MarketQuoteItem[];
  equities: MarketQuoteItem[];
  topGainers: MarketQuoteItem[];
  topLosers: MarketQuoteItem[];
  volumeLeaders: MarketQuoteItem[];
  watchlistCount: number;
  recentReports: ReportRecord[];
  integrations: IntegrationStatusRow[];
  lastCheckedAt: string;
}

interface OverviewViewProps {
  mode: 'overview' | 'indian-markets';
  onNavigate: (section: NavSectionId, symbol?: string) => void;
}

export const OverviewView: React.FC<OverviewViewProps> = ({ mode, onNavigate }) => {
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    setError(null);
    try {
      const res = await apiRequest<OverviewResponse>('/market/overview');
      setData(res);
    } catch (err: any) {
      setError(err?.message || 'Failed to load market overview.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await apiRequest('/market/refresh', { method: 'POST', body: JSON.stringify({}) });
      await loadOverview();
    } catch (err: any) {
      setError(err?.message || 'Market refresh failed.');
    } finally {
      setRefreshing(false);
    }
  };

  if (loading) {
    return (
      <div>
        <SectionHeader
          title={mode === 'overview' ? 'Overview Dashboard' : 'Indian Markets Monitor'}
          subtitle="Loading verified Indian benchmark & market telemetry..."
        />
        <SkeletonBlock rows={6} />
      </div>
    );
  }

  if (error && !data) {
    return <ErrorAlert message={error} onRetry={loadOverview} />;
  }

  const benchmarks = data?.benchmarks || [];
  const equities = data?.equities || [];
  const pricedEquities = equities.filter((e) => e.lastPrice !== null);
  const advances = pricedEquities.filter((e) => (e.changePct ?? 0) > 0).length;
  const declines = pricedEquities.filter((e) => (e.changePct ?? 0) < 0).length;
  const unchanged = pricedEquities.length - advances - declines;

  return (
    <div className="space-y-8">
      <SectionHeader
        title={mode === 'overview' ? 'Overview Dashboard' : 'Indian Markets Monitor'}
        subtitle={`${data?.marketSession || 'NSE/BSE'} · Last checked ${formatTimestamp(data?.lastCheckedAt)}`}
        actions={
          <button
            type="button"
            onClick={handleRefresh}
            disabled={refreshing}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'Refreshing...' : 'Refresh Quotes'}</span>
          </button>
        }
      />

      {!data?.upstoxConfigured && (
        <div className="p-4 rounded-xl bg-[#111827] border border-amber-800/50 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-amber-300">Upstox Market Data Feed Not Configured</p>
            <p className="text-xs text-slate-400 mt-1">
              AF Intelligence never displays simulated or fabricated market prices. Configure your read-only Upstox bearer token in Administration to stream live NSE/BSE quotes, or import verified OHLCV candles in Historical Analysis.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('administration')}
            className="px-3.5 py-2 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-xs font-medium text-amber-200 whitespace-nowrap shrink-0 transition-colors"
          >
            Configure Upstox
          </button>
        </div>
      )}

      {data?.fetchError && data.upstoxConfigured && <ErrorAlert message={data.fetchError} onRetry={handleRefresh} />}

      {/* Benchmarks Grid */}
      <section>
        <h3 className="text-xs font-medium text-slate-400 tracking-wide mb-3">Indian Benchmark Indices</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
          {benchmarks.map((b) => {
            const pct = b.changePct ?? 0;
            const isPos = pct > 0;
            const isNeg = pct < 0;
            return (
              <button
                key={b.instrumentKey}
                type="button"
                onClick={() => onNavigate('stock-intelligence', b.trading_symbol || b.instrumentKey)}
                className="text-left bg-[#111827] hover:bg-[#161F33] border border-slate-800/90 rounded-xl p-4 transition-colors"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-300 truncate">{b.trading_symbol || b.instrumentKey}</span>
                  <span className="text-[11px] font-mono text-slate-500">{b.exchange}</span>
                </div>
                <div className="mt-2.5 font-mono text-xl font-semibold text-slate-50 tabular-nums">
                  {b.lastPrice !== null ? formatNumber(b.lastPrice) : 'Unavailable'}
                </div>
                <div className="mt-1.5 flex items-center gap-1.5 font-mono text-xs tabular-nums">
                  {b.changeAbs !== null && b.changePct !== null ? (
                    <span className={isPos ? 'text-emerald-400' : isNeg ? 'text-red-400' : 'text-slate-400'}>
                      {isPos ? '+' : ''}
                      {formatNumber(b.changeAbs)} ({isPos ? '+' : ''}
                      {formatNumber(b.changePct)}%)
                    </span>
                  ) : (
                    <span className="text-slate-500">Awaiting market feed</span>
                  )}
                </div>
                <div className="mt-3 pt-2.5 border-t border-slate-800/80">
                  <DataStatusLabel status={b.dataStatus} source={b.source} timestamp={b.exchangeTimestamp || b.fetchedAt} />
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Market Breadth & Integration Status Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5">
          <h3 className="font-display text-sm font-semibold text-slate-200">Tracked Breadth (Nifty Core 20)</h3>
          <p className="text-xs text-slate-500 mt-0.5">Derived strictly from retrieved Upstox quotes</p>
          {pricedEquities.length === 0 ? (
            <p className="mt-4 text-xs text-slate-400">Data unavailable — refresh quotes with a valid Upstox token to compute advance/decline breadth.</p>
          ) : (
            <div className="mt-4 grid grid-cols-3 gap-3 text-center">
              <div className="p-3 rounded-lg bg-[#0B1120] border border-slate-800">
                <div className="text-[11px] text-slate-400">Advances</div>
                <div className="font-mono text-lg font-semibold text-emerald-400 mt-1 tabular-nums">{advances}</div>
              </div>
              <div className="p-3 rounded-lg bg-[#0B1120] border border-slate-800">
                <div className="text-[11px] text-slate-400">Declines</div>
                <div className="font-mono text-lg font-semibold text-red-400 mt-1 tabular-nums">{declines}</div>
              </div>
              <div className="p-3 rounded-lg bg-[#0B1120] border border-slate-800">
                <div className="text-[11px] text-slate-400">Unchanged</div>
                <div className="font-mono text-lg font-semibold text-slate-300 mt-1 tabular-nums">{unchanged}</div>
              </div>
            </div>
          )}
        </div>

        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-slate-200">System &amp; AI Gateway Status</h3>
            <button
              type="button"
              onClick={() => onNavigate('administration')}
              className="text-xs text-blue-400 hover:text-blue-300"
            >
              Manage
            </button>
          </div>
          <div className="mt-3 divide-y divide-slate-800/80">
            {(data?.integrations || []).map((int) => (
              <div key={int.service} className="py-2.5 flex items-center justify-between text-xs">
                <span className="font-mono text-slate-300">{int.service}</span>
                <span
                  className={
                    int.validated
                      ? 'text-emerald-400 font-medium'
                      : int.configured
                        ? 'text-amber-400 font-medium'
                        : 'text-slate-500'
                  }
                >
                  {int.status_label}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-slate-200">Recent Reports ({data?.recentReports?.length || 0})</h3>
            <button
              type="button"
              onClick={() => onNavigate('research-library')}
              className="text-xs text-blue-400 hover:text-blue-300"
            >
              Library
            </button>
          </div>
          {!data?.recentReports || data.recentReports.length === 0 ? (
            <p className="mt-4 text-xs text-slate-400">No saved reports yet. Generate PDF or Excel deliverables from AI Research Lab or Reports Centre.</p>
          ) : (
            <div className="mt-3 divide-y divide-slate-800/80">
              {data.recentReports.map((rep) => (
                <div key={rep.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="text-slate-200 truncate">{rep.title}</div>
                    <div className="text-[11px] text-slate-500">
                      {rep.format.toUpperCase()} · {rep.category}
                    </div>
                  </div>
                  <a
                    href={`/api/v1/reports/${rep.id}/download`}
                    className="text-blue-400 hover:text-blue-300 p-1 shrink-0"
                    title="Download report"
                  >
                    <FileText className="w-4 h-4" />
                  </a>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Gainers / Losers / Volume Leaders */}
      {mode === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {[
            { title: 'Top Gainers', rows: data?.topGainers || [], icon: ArrowUpRight, accent: 'text-emerald-400' },
            { title: 'Top Losers', rows: data?.topLosers || [], icon: ArrowDownRight, accent: 'text-red-400' },
            { title: 'Volume Leaders', rows: data?.volumeLeaders || [], icon: ExternalLink, accent: 'text-blue-400' },
          ].map((panel) => {
            const Icon = panel.icon;
            return (
              <div key={panel.title} className="bg-[#111827] border border-slate-800/90 rounded-xl p-5">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="font-display text-sm font-semibold text-slate-200">{panel.title}</h3>
                  <Icon className={`w-4 h-4 ${panel.accent}`} />
                </div>
                {panel.rows.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4">Data unavailable until live market quotes are retrieved.</p>
                ) : (
                  <div className="divide-y divide-slate-800/80">
                    {panel.rows.map((item) => (
                      <button
                        key={item.instrumentKey}
                        type="button"
                        onClick={() => onNavigate('stock-intelligence', item.trading_symbol || item.instrumentKey)}
                        className="w-full py-2.5 flex items-center justify-between text-left hover:bg-slate-800/30 px-1 rounded transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-slate-200">{item.trading_symbol}</div>
                          <div className="text-[11px] text-slate-500 truncate">{item.sector}</div>
                        </div>
                        <div className="text-right font-mono tabular-nums">
                          <div className="text-xs text-slate-100">{formatCurrencyInr(item.lastPrice)}</div>
                          <div className={`text-[11px] ${(item.changePct ?? 0) >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                            {(item.changePct ?? 0) >= 0 ? '+' : ''}
                            {formatNumber(item.changePct)}% · Vol {formatCompactVolume(item.volume)}
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Full Tracked Equities Table */}
      <section className="bg-[#111827] border border-slate-800/90 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800/80 flex items-center justify-between">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-200">NSE Core Equities Monitor</h3>
            <p className="text-xs text-slate-500 mt-0.5">Click any instrument to inspect charts, deterministic indicators, and AI research</p>
          </div>
          <span className="font-mono text-xs text-slate-400 tabular-nums">{equities.length} Instruments</span>
        </div>

        {equities.length === 0 ? (
          <div className="p-6">
            <EmptyState title="No Instruments Found" description="Instrument master is empty." />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] font-medium text-slate-400 bg-[#0F172A]">
                  <th className="py-3 px-4">Symbol</th>
                  <th className="py-3 px-4">Sector</th>
                  <th className="py-3 px-4 text-right">Last Price</th>
                  <th className="py-3 px-4 text-right">Change %</th>
                  <th className="py-3 px-4 text-right">Volume</th>
                  <th className="py-3 px-4">Status / Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 text-xs">
                {equities.map((eq) => (
                  <tr
                    key={eq.instrumentKey}
                    onClick={() => onNavigate('stock-intelligence', eq.trading_symbol || eq.instrumentKey)}
                    className="hover:bg-slate-800/40 cursor-pointer transition-colors"
                  >
                    <td className="py-2.5 px-4">
                      <div className="font-medium text-slate-100">{eq.trading_symbol}</div>
                      <div className="text-[11px] text-slate-500 truncate max-w-[200px]">{eq.name}</div>
                    </td>
                    <td className="py-2.5 px-4 text-slate-400">{eq.sector || '—'}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-100">
                      {eq.lastPrice !== null ? formatCurrencyInr(eq.lastPrice) : 'Data unavailable'}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                      {eq.changePct !== null ? (
                        <span className={eq.changePct >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                          {eq.changePct >= 0 ? '+' : ''}
                          {formatNumber(eq.changePct)}%
                        </span>
                      ) : (
                        <span className="text-slate-500">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-300">
                      {formatCompactVolume(eq.volume)}
                    </td>
                    <td className="py-2.5 px-4">
                      <DataStatusLabel status={eq.dataStatus} source={eq.source} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
