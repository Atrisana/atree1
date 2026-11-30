import React, { useEffect, useState, useCallback } from 'react';
import { Download, FileSpreadsheet, FileText, Search, Trash2 } from 'lucide-react';
import { apiRequest, apiUrl, formatTimestamp } from '../lib/api';
import type { InstrumentItem, ReportRecord } from '../types/af';
import { EmptyState, ErrorAlert, SectionHeader, SkeletonBlock } from '../components/ui/TerminalPrimitives';

interface ReportsAndLibraryViewProps {
  mode: 'reports-centre' | 'research-library';
}

export const ReportsAndLibraryView: React.FC<ReportsAndLibraryViewProps> = ({ mode }) => {
  const [reports, setReports] = useState<ReportRecord[]>([]);
  const [instruments, setInstruments] = useState<InstrumentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Generator state
  const [title, setTitle] = useState('AF Intelligence Market & Technical Briefing');
  const [category, setCategory] = useState('Market Research');
  const [instrumentKey, setInstrumentKey] = useState('NSE_INDEX|Nifty 50');
  const [summaryText, setSummaryText] = useState(
    'Private quantitative briefing compiled from verified market snapshots and deterministic technical calculations.'
  );
  const [generating, setGenerating] = useState(false);

  // Library filter state
  const [searchQ, setSearchQ] = useState('');
  const [formatFilter, setFormatFilter] = useState('ALL');

  const loadReports = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (searchQ) params.set('q', searchQ);
      if (formatFilter !== 'ALL') params.set('format', formatFilter);
      const res = await apiRequest<{ reports: ReportRecord[] }>(`/reports?${params.toString()}`);
      setReports(res.reports);
    } catch (err: any) {
      setError(err?.message || 'Failed to load reports.');
    } finally {
      setLoading(false);
    }
  }, [searchQ, formatFilter]);

  useEffect(() => {
    loadReports();
    apiRequest<{ instruments: InstrumentItem[] }>('/stocks/search')
      .then((r) => setInstruments(r.instruments))
      .catch(() => {});
  }, [loadReports]);

  const handleGenerate = async (fmt: 'pdf' | 'xlsx') => {
    if (!title.trim()) return;
    setGenerating(true);
    setError(null);
    try {
      await apiRequest(`/reports/${fmt === 'pdf' ? 'pdf' : 'excel'}`, {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          category,
          instrumentKey: instrumentKey || null,
          summaryText,
          sources: ['AF Intelligence Quantitative Engine', `Generated ${new Date().toISOString()}`],
        }),
      });
      await loadReports();
    } catch (err: any) {
      setError(err?.message || `Failed to generate ${fmt.toUpperCase()} report.`);
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="space-y-6">
      <SectionHeader
        title={mode === 'reports-centre' ? 'Reports Centre' : 'Research Library'}
        subtitle="Session-authenticated multi-page PDF and formatted multi-sheet Excel deliverables stored in private server storage"
      />

      {error && <ErrorAlert message={error} onRetry={loadReports} />}

      {mode === 'reports-centre' && (
        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-4">
          <h3 className="font-display text-sm font-semibold text-slate-100">Generate Branded Deliverable</h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-[11px] text-slate-400 mb-1.5">Report Title</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1.5">Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100"
              >
                <option>Market Research</option>
                <option>Stock Intelligence</option>
                <option>Options Analysis</option>
                <option>Risk Briefing</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1.5">Primary Instrument</label>
              <select
                value={instrumentKey}
                onChange={(e) => setInstrumentKey(e.target.value)}
                className="w-full bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100"
              >
                <option value="">Multi-Instrument</option>
                {instruments.map((inst) => (
                  <option key={inst.instrument_key} value={inst.instrument_key}>
                    {inst.trading_symbol} — {inst.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-[11px] text-slate-400 mb-1.5">Executive Summary Narrative</label>
            <textarea
              rows={3}
              value={summaryText}
              onChange={(e) => setSummaryText(e.target.value)}
              className="w-full bg-[#0B1120] border border-slate-700 rounded-lg p-3 text-xs text-slate-100"
            />
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3">
            <button
              type="button"
              disabled={generating}
              onClick={() => handleGenerate('pdf')}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Generate PDF Report</span>
            </button>
            <button
              type="button"
              disabled={generating}
              onClick={() => handleGenerate('xlsx')}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 disabled:opacity-50 text-xs font-medium text-slate-200"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Generate Excel Workbook</span>
            </button>
          </div>
        </div>
      )}

      {/* Search & Filter Bar */}
      <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQ}
            onChange={(e) => setSearchQ(e.target.value)}
            placeholder="Search saved reports by title or instrument..."
            className="w-full bg-[#0B1120] border border-slate-700 rounded-lg pl-9 pr-3 py-2 text-xs text-slate-100"
          />
        </div>
        <select
          value={formatFilter}
          onChange={(e) => setFormatFilter(e.target.value)}
          className="bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100"
        >
          <option value="ALL">All Formats</option>
          <option value="pdf">PDF Only</option>
          <option value="xlsx">Excel (.xlsx) Only</option>
        </select>
      </div>

      {loading ? (
        <SkeletonBlock rows={4} />
      ) : reports.length === 0 ? (
        <EmptyState
          title="No Reports Stored"
          description="Generated PDF and Excel reports appear here and are accessible exclusively to active authenticated sessions."
        />
      ) : (
        <div className="bg-[#111827] border border-slate-800/90 rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[#0F172A] border-b border-slate-800 text-[11px] text-slate-400">
                <th className="py-3 px-4">Title</th>
                <th className="py-3 px-4">Format</th>
                <th className="py-3 px-4">Category</th>
                <th className="py-3 px-4">Instrument</th>
                <th className="py-3 px-4 text-right">Size</th>
                <th className="py-3 px-4">Created</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {reports.map((rep) => (
                <tr key={rep.id} className="hover:bg-slate-800/30">
                  <td className="py-2.5 px-4 font-medium text-slate-100">{rep.title}</td>
                  <td className="py-2.5 px-4 font-mono text-blue-300">{rep.format.toUpperCase()}</td>
                  <td className="py-2.5 px-4 text-slate-400">{rep.category}</td>
                  <td className="py-2.5 px-4 font-mono text-slate-400">{rep.instrument_key || 'Multi'}</td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-400">
                    {(rep.file_size_bytes / 1024).toFixed(1)} KB
                  </td>
                  <td className="py-2.5 px-4 font-mono text-slate-500">{formatTimestamp(rep.created_at)}</td>
                  <td className="py-2.5 px-4 text-right">
                    <div className="inline-flex items-center gap-3">
                      <a
                        href={apiUrl(`/reports/${rep.id}/download`)}
                        className="inline-flex items-center gap-1 text-blue-400 hover:text-blue-300"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download</span>
                      </a>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiRequest(`/reports/${rep.id}`, { method: 'DELETE' });
                          await loadReports();
                        }}
                        className="text-slate-500 hover:text-red-400"
                        title="Delete report"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
