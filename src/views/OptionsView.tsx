import React, { useEffect, useState, useCallback } from 'react';
import { RefreshCw } from 'lucide-react';
import { apiRequest, formatCompactVolume, formatNumber } from '../lib/api';
import type { DataStatus } from '../types/af';
import { DataStatusLabel, EmptyState, ErrorAlert, SectionHeader, SkeletonBlock } from '../components/ui/TerminalPrimitives';

interface OptionChainResponse {
  spotPrice: number | null;
  expiry: string | null;
  availableExpiries: string[];
  dataStatus: DataStatus;
  source: string;
  error?: string;
  analysis: {
    ok: boolean;
    spotPrice: number | null;
    atmStrike: number | null;
    maxPainStrike: number | null;
    pcrOi: number | null;
    pcrVolume: number | null;
    totalCeOi: number;
    totalPeOi: number;
    totalCeOiChange: number;
    totalPeOiChange: number;
    avgCeIv: number | null;
    avgPeIv: number | null;
    ivSkew: number | null;
    highestCeOiStrike: number | null;
    highestPeOiStrike: number | null;
    enrichedRows: Array<any>;
  } | null;
}

export const OptionsView: React.FC = () => {
  const [underlying, setUnderlying] = useState('NSE_INDEX|Nifty 50');
  const [expiry, setExpiry] = useState('');
  const [data, setData] = useState<OptionChainResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadChain = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const q = expiry
        ? `/options/chain?instrument_key=${encodeURIComponent(underlying)}&expiry=${encodeURIComponent(expiry)}`
        : `/options/chain?instrument_key=${encodeURIComponent(underlying)}`;
      const res = await apiRequest<OptionChainResponse>(q);
      setData(res);
      if (!expiry && res.expiry) setExpiry(res.expiry);
    } catch (err: any) {
      setError(err?.message || 'Failed to load option chain.');
    } finally {
      setLoading(false);
    }
  }, [underlying, expiry]);

  useEffect(() => {
    loadChain();
  }, [loadChain]);

  const analysis = data?.analysis;
  const rows = analysis?.enrichedRows || [];
  const maxOi = Math.max(1, ...rows.map((r) => Math.max(r.ceOi || 0, r.peOi || 0)));

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Options Intelligence & Derivatives Matrix"
        subtitle="CE vs PE open interest distribution, PCR, Max Pain, IV skew, and analytical Greeks"
        actions={
          <button
            type="button"
            onClick={loadChain}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Reload Chain</span>
          </button>
        }
      />

      {/* Selector Bar */}
      <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
        <div>
          <label className="block text-[11px] font-medium text-slate-400 mb-1.5">Underlying Index / Equity</label>
          <select
            value={underlying}
            onChange={(e) => {
              setUnderlying(e.target.value);
              setExpiry('');
            }}
            className="w-full bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100"
          >
            <option value="NSE_INDEX|Nifty 50">NIFTY 50</option>
            <option value="NSE_INDEX|Nifty Bank">NIFTY BANK</option>
            <option value="NSE_INDEX|Nifty Fin Service">FINNIFTY</option>
            <option value="NSE_EQ|INE002A01018">RELIANCE</option>
            <option value="NSE_EQ|INE040A01034">HDFCBANK</option>
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-400 mb-1.5">Expiry Date</label>
          <select
            value={expiry}
            onChange={(e) => setExpiry(e.target.value)}
            disabled={!data?.availableExpiries?.length}
            className="w-full bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-slate-100 disabled:opacity-50"
          >
            {data?.availableExpiries?.length ? (
              data.availableExpiries.map((exp) => (
                <option key={exp} value={exp}>
                  {exp}
                </option>
              ))
            ) : (
              <option value="">Unavailable without live feed</option>
            )}
          </select>
        </div>

        <div className="flex flex-col justify-end">
          <div className="text-[11px] text-slate-400 mb-1">Data Provenance</div>
          <DataStatusLabel status={data?.dataStatus || 'UNAVAILABLE'} source={data?.source} />
        </div>
      </div>

      {error && <ErrorAlert message={error} onRetry={loadChain} />}

      {loading ? (
        <SkeletonBlock rows={6} />
      ) : !analysis ? (
        <EmptyState
          title="Option Chain Data Unavailable"
          description={
            data?.error ||
            'Connect a valid Upstox access token in Administration to retrieve live NSE option contracts, open interest, implied volatility, and CE/PE chains. Expired historical option chains are never fabricated.'
          }
        />
      ) : (
        <>
          {/* Calculated Metrics Summary */}
          <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-6 gap-4 font-mono tabular-nums">
            {[
              ['Spot Price (Observed)', formatNumber(analysis.spotPrice)],
              ['ATM Strike (Calc)', formatNumber(analysis.atmStrike, 0)],
              ['PCR (OI) (Calc)', formatNumber(analysis.pcrOi, 3)],
              ['Max Pain (Calc)', formatNumber(analysis.maxPainStrike, 0)],
              ['Highest Call OI', formatNumber(analysis.highestCeOiStrike, 0)],
              ['Highest Put OI', formatNumber(analysis.highestPeOiStrike, 0)],
            ].map(([label, val]) => (
              <div key={String(label)} className="bg-[#111827] border border-slate-800/90 rounded-xl p-4">
                <div className="text-[11px] font-sans text-slate-400">{label}</div>
                <div className="text-base font-semibold text-slate-50 mt-1">{val}</div>
              </div>
            ))}
          </div>

          {/* CE vs PE Comparison Summary */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5">
              <h3 className="font-display text-sm font-semibold text-emerald-400 mb-3">Call Side (CE) Aggregate</h3>
              <div className="grid grid-cols-3 gap-3 font-mono text-xs tabular-nums">
                <div>
                  <span className="font-sans text-slate-400 block text-[11px]">Total Call OI</span>
                  <span className="text-slate-100 font-semibold">{formatCompactVolume(analysis.totalCeOi)}</span>
                </div>
                <div>
                  <span className="font-sans text-slate-400 block text-[11px]">OI Change</span>
                  <span className="text-slate-100 font-semibold">{formatCompactVolume(analysis.totalCeOiChange)}</span>
                </div>
                <div>
                  <span className="font-sans text-slate-400 block text-[11px]">Avg Call IV</span>
                  <span className="text-slate-100 font-semibold">{analysis.avgCeIv !== null ? `${analysis.avgCeIv}%` : '—'}</span>
                </div>
              </div>
            </div>

            <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5">
              <h3 className="font-display text-sm font-semibold text-red-400 mb-3">Put Side (PE) Aggregate</h3>
              <div className="grid grid-cols-3 gap-3 font-mono text-xs tabular-nums">
                <div>
                  <span className="font-sans text-slate-400 block text-[11px]">Total Put OI</span>
                  <span className="text-slate-100 font-semibold">{formatCompactVolume(analysis.totalPeOi)}</span>
                </div>
                <div>
                  <span className="font-sans text-slate-400 block text-[11px]">OI Change</span>
                  <span className="text-slate-100 font-semibold">{formatCompactVolume(analysis.totalPeOiChange)}</span>
                </div>
                <div>
                  <span className="font-sans text-slate-400 block text-[11px]">Avg Put IV (Skew)</span>
                  <span className="text-slate-100 font-semibold">
                    {analysis.avgPeIv !== null ? `${analysis.avgPeIv}% (${analysis.ivSkew ?? 0})` : '—'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Side-by-Side CE vs PE Option Chain Table */}
          <div className="bg-[#111827] border border-slate-800/90 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-800/80 flex items-center justify-between text-xs">
              <span className="font-display font-semibold text-slate-200">Strike-Wise CE vs PE Matrix</span>
              <span className="text-slate-400">ATM Highlighted · Greeks labeled Exchange vs Black-Scholes</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-right border-collapse font-mono text-xs tabular-nums">
                <thead>
                  <tr className="bg-[#0F172A] border-b border-slate-800 text-[11px] font-sans text-slate-400">
                    <th className="py-2.5 px-3">CE Delta</th>
                    <th className="py-2.5 px-3">CE IV%</th>
                    <th className="py-2.5 px-3">CE OI</th>
                    <th className="py-2.5 px-3">CE LTP</th>
                    <th className="py-2.5 px-4 text-center bg-slate-900/70 text-slate-200">Strike</th>
                    <th className="py-2.5 px-3">PE LTP</th>
                    <th className="py-2.5 px-3">PE OI</th>
                    <th className="py-2.5 px-3">PE IV%</th>
                    <th className="py-2.5 px-3">PE Delta</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {rows.map((r) => {
                    const isAtm = r.strikePrice === analysis.atmStrike;
                    const ceBarW = Math.round(((r.ceOi || 0) / maxOi) * 100);
                    const peBarW = Math.round(((r.peOi || 0) / maxOi) * 100);
                    return (
                      <tr key={r.strikePrice} className={isAtm ? 'bg-blue-950/35' : 'hover:bg-slate-800/30'}>
                        <td className="py-2 px-3 text-slate-400">{r.ceDelta !== null ? formatNumber(r.ceDelta, 2) : '—'}</td>
                        <td className="py-2 px-3 text-slate-300">{r.ceIv !== null ? formatNumber(r.ceIv, 1) : '—'}</td>
                        <td className="py-2 px-3 relative">
                          <div className="flex items-center justify-end gap-2">
                            <div className="w-14 h-1.5 bg-slate-800 rounded overflow-hidden hidden sm:block">
                              <div className="h-full bg-emerald-500/70 ml-auto" style={{ width: `${ceBarW}%` }} />
                            </div>
                            <span className="text-slate-200">{formatCompactVolume(r.ceOi)}</span>
                          </div>
                        </td>
                        <td className="py-2 px-3 text-emerald-300 font-medium">{formatNumber(r.ceLtp)}</td>
                        <td className="py-2 px-4 text-center font-semibold text-slate-50 bg-slate-900/60">
                          {r.strikePrice}
                          {isAtm && <span className="ml-1.5 text-[10px] text-blue-400 font-sans">ATM</span>}
                        </td>
                        <td className="py-2 px-3 text-red-300 font-medium">{formatNumber(r.peLtp)}</td>
                        <td className="py-2 px-3">
                          <div className="flex items-center justify-end gap-2">
                            <span className="text-slate-200">{formatCompactVolume(r.peOi)}</span>
                            <div className="w-14 h-1.5 bg-slate-800 rounded overflow-hidden hidden sm:block">
                              <div className="h-full bg-red-500/70" style={{ width: `${peBarW}%` }} />
                            </div>
                          </div>
                        </td>
                        <td className="py-2 px-3 text-slate-300">{r.peIv !== null ? formatNumber(r.peIv, 1) : '—'}</td>
                        <td className="py-2 px-3 text-slate-400">{r.peDelta !== null ? formatNumber(r.peDelta, 2) : '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
