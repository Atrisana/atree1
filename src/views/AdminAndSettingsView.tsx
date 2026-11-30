import React, { useEffect, useState, useCallback } from 'react';
import { CheckCircle2, KeyRound, RefreshCw, ShieldAlert } from 'lucide-react';
import { apiRequest, formatTimestamp } from '../lib/api';
import { ErrorAlert, SectionHeader, SkeletonBlock } from '../components/ui/TerminalPrimitives';

interface AdminAndSettingsViewProps {
  mode: 'settings' | 'administration';
  onSessionRevoked: () => void;
}

export const AdminAndSettingsView: React.FC<AdminAndSettingsViewProps> = ({ mode, onSessionRevoked }) => {
  const [adminData, setAdminData] = useState<any>(null);
  const [settingsRows, setSettingsRows] = useState<Array<any>>([]);
  const [auditLogs, setAuditLogs] = useState<Array<any>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Settings form state
  const [settingsDraft, setSettingsDraft] = useState<Record<string, string>>({});

  // Credentials form state (write-only inputs; never prefilled with secrets)
  const [upstoxToken, setUpstoxToken] = useState('');
  const [orKey1, setOrKey1] = useState('');
  const [orKey2, setOrKey2] = useState('');
  const [validating, setValidating] = useState(false);

  // Key rotation state
  const [newMasterKey, setNewMasterKey] = useState('');

  // OpenRouter model catalog & auto-selection state
  const [catalogModels, setCatalogModels] = useState<Array<any>>([]);
  const [catalogSource, setCatalogSource] = useState<string | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogSearch, setCatalogSearch] = useState('');
  const [assignTier, setAssignTier] = useState<
    'openrouter_model_simple' | 'openrouter_model_interpret' | 'openrouter_model_complex' | 'openrouter_model_synthesis'
  >('openrouter_model_interpret');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [intRes, setRes, logRes] = await Promise.all([
        apiRequest<any>('/admin/integrations'),
        apiRequest<{ settings: any[] }>('/admin/settings'),
        apiRequest<{ logs: any[] }>('/admin/audit-logs'),
      ]);
      setAdminData(intRes);
      setSettingsRows(setRes.settings);
      setAuditLogs(logRes.logs);
      const map: Record<string, string> = {};
      for (const s of setRes.settings) map[s.key] = s.value;
      setSettingsDraft(map);
    } catch (err: any) {
      setError(err?.message || 'Failed to load configuration.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setError(null);
    try {
      await apiRequest('/admin/settings', {
        method: 'POST',
        body: JSON.stringify({ updates: settingsDraft }),
      });
      setNotice('System model routing and analytics parameters updated.');
      await loadData();
    } catch (err: any) {
      setError(err?.message || 'Failed to save settings.');
    }
  };

  const handleSyncOpenRouterCatalog = async () => {
    setCatalogLoading(true);
    setCatalogError(null);
    setError(null);
    try {
      const res = await apiRequest<any>('/admin/openrouter/models');
      setCatalogModels(res.catalog || []);
      setCatalogSource(res.catalogSource || null);
      setCatalogError(res.error || null);
    } catch (err: any) {
      setCatalogError(err?.message || 'Failed to sync OpenRouter model catalog.');
    } finally {
      setCatalogLoading(false);
    }
  };

  const handleAutoAssignModels = async (useNativeOpenRouterAuto: boolean) => {
    setCatalogLoading(true);
    setNotice(null);
    setError(null);
    try {
      const res = await apiRequest<any>('/admin/openrouter/auto-assign', {
        method: 'POST',
        body: JSON.stringify({
          mode: useNativeOpenRouterAuto ? 'openrouter_auto' : 'task_aware',
          useNativeOpenRouterAuto,
        }),
      });
      setNotice(
        useNativeOpenRouterAuto
          ? 'Enabled OpenRouter native meta-router (openrouter/auto) across all model tiers.'
          : `Auto-assigned optimal models from ${res.catalogSource || 'catalog'} across Simple, Interpret, Complex, and Synthesis tiers.`
      );
      await loadData();
      if (!useNativeOpenRouterAuto) {
        await handleSyncOpenRouterCatalog();
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to auto-assign OpenRouter models.');
    } finally {
      setCatalogLoading(false);
    }
  };

  const handleSaveCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setError(null);
    const body: Record<string, string> = {};
    if (upstoxToken.trim()) body.upstoxToken = upstoxToken.trim();
    if (orKey1.trim()) body.openrouterKey1 = orKey1.trim();
    if (orKey2.trim()) body.openrouterKey2 = orKey2.trim();

    if (Object.keys(body).length === 0) {
      setError('Enter at least one credential to update.');
      return;
    }

    try {
      await apiRequest('/admin/integrations/configure', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setUpstoxToken('');
      setOrKey1('');
      setOrKey2('');
      setNotice('Credentials encrypted and stored server-side. Run Validate Connections to verify live connectivity.');
      await loadData();
    } catch (err: any) {
      setError(err?.message || 'Failed to update credentials.');
    }
  };

  const handleValidateAll = async () => {
    setValidating(true);
    setNotice(null);
    setError(null);
    try {
      await apiRequest('/admin/integrations/validate', { method: 'POST', body: JSON.stringify({}) });
      setNotice('Integration connectivity checks completed.');
      await loadData();
    } catch (err: any) {
      setError(err?.message || 'Validation failed.');
    } finally {
      setValidating(false);
    }
  };

  const handleRotateMasterKey = async (revokeOnly: boolean) => {
    setError(null);
    if (!revokeOnly && newMasterKey.trim().length < 12) {
      setError('Replacement master key must be at least 12 characters.');
      return;
    }
    try {
      await apiRequest('/admin/access/rotate', {
        method: 'POST',
        body: JSON.stringify({
          newMasterKey: revokeOnly ? null : newMasterKey.trim(),
          revokeOnly,
        }),
      });
      onSessionRevoked();
    } catch (err: any) {
      setError(err?.message || 'Key rotation failed.');
    }
  };

  if (loading) return <SkeletonBlock rows={6} />;

  if (mode === 'settings') {
    const filteredCatalog = catalogModels.filter((m) => {
      const q = catalogSearch.trim().toLowerCase();
      if (!q) return true;
      return String(m.id || '').toLowerCase().includes(q) || String(m.name || '').toLowerCase().includes(q);
    });

    return (
      <div className="space-y-6">
        <SectionHeader
          title="Platform Settings &amp; Hybrid Model Registry"
          subtitle="Configure OpenRouter auto-selection mode, live model catalog discovery, risk-free rate assumptions, and cache TTLs"
        />
        {error && <ErrorAlert message={error} />}
        {notice && (
          <div className="p-3.5 rounded-lg bg-emerald-950/35 border border-emerald-800/60 text-xs text-emerald-200 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            <span>{notice}</span>
          </div>
        )}

        {/* OpenRouter Model Auto-Selection Panel */}
        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-100">OpenRouter Model Auto Selection</h3>
              <p className="text-xs text-slate-400 mt-1">
                Route requests dynamically via AF Intelligence task-aware classification or OpenRouter&apos;s native <span className="font-mono text-slate-300">openrouter/auto</span> meta-router, with automatic candidate fallback and strict 2,000-token output enforcement.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleAutoAssignModels(false)}
                disabled={catalogLoading}
                className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white whitespace-nowrap"
              >
                Auto-Select Best Models from Catalog
              </button>
              <button
                type="button"
                onClick={() => handleAutoAssignModels(true)}
                disabled={catalogLoading}
                className="px-3.5 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 disabled:opacity-50 text-xs font-medium text-slate-200 whitespace-nowrap"
              >
                Enable OpenRouter Native Auto (openrouter/auto)
              </button>
              <button
                type="button"
                onClick={handleSyncOpenRouterCatalog}
                disabled={catalogLoading}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 disabled:opacity-50 text-xs font-medium text-slate-200 whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${catalogLoading ? 'animate-spin' : ''}`} />
                <span>Sync Live Catalog</span>
              </button>
            </div>
          </div>

          {catalogError && <ErrorAlert message={catalogError} />}

          {catalogModels.length > 0 && (
            <div className="pt-3 border-t border-slate-800/80 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={catalogSearch}
                    onChange={(e) => setCatalogSearch(e.target.value)}
                    placeholder="Filter catalog (e.g. claude, deepseek, gemini, gpt-4o)..."
                    className="w-64 bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-600"
                  />
                  <span className="text-[11px] font-mono text-slate-500">
                    {filteredCatalog.length} models · source: {catalogSource || 'live'}
                  </span>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-slate-400">Assign click target:</span>
                  <select
                    value={assignTier}
                    onChange={(e) =>
                      setAssignTier(
                        e.target.value as
                          | 'openrouter_model_simple'
                          | 'openrouter_model_interpret'
                          | 'openrouter_model_complex'
                          | 'openrouter_model_synthesis'
                      )
                    }
                    className="bg-[#0B1120] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-slate-200"
                  >
                    <option value="openrouter_model_simple">simple</option>
                    <option value="openrouter_model_interpret">interpret</option>
                    <option value="openrouter_model_complex">complex</option>
                    <option value="openrouter_model_synthesis">synthesis</option>
                  </select>
                </div>
              </div>

              <div className="max-h-64 overflow-y-auto border border-slate-800 rounded-lg">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-[#0F172A] border-b border-slate-800 text-[11px] text-slate-400">
                    <tr>
                      <th className="py-2 px-3">Model ID</th>
                      <th className="py-2 px-3 text-right">Context</th>
                      <th className="py-2 px-3 text-right">Prompt $/1M</th>
                      <th className="py-2 px-3 text-right">Output $/1M</th>
                      <th className="py-2 px-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums">
                    {filteredCatalog.slice(0, 50).map((m) => (
                      <tr key={m.id} className="hover:bg-slate-800/30">
                        <td className="py-2 px-3 text-slate-200">{m.id}</td>
                        <td className="py-2 px-3 text-right text-slate-400">{Number(m.contextLength || 0).toLocaleString()}</td>
                        <td className="py-2 px-3 text-right text-slate-300">${Number(m.promptPricePer1M || 0).toFixed(3)}</td>
                        <td className="py-2 px-3 text-right text-slate-300">${Number(m.completionPricePer1M || 0).toFixed(3)}</td>
                        <td className="py-2 px-3 text-right font-sans">
                          <button
                            type="button"
                            onClick={() => setSettingsDraft((prev) => ({ ...prev, [assignTier]: m.id }))}
                            className="text-blue-400 hover:text-blue-300 text-xs font-medium"
                          >
                            Use in draft
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        <form onSubmit={handleSaveSettings} className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {settingsRows.map((s) => (
              <div key={s.key}>
                <label className="block text-xs font-mono text-slate-300 mb-1">{s.key}</label>
                {s.key === 'openrouter_auto_select_mode' ? (
                  <select
                    value={settingsDraft[s.key] ?? 'task_aware'}
                    onChange={(e) => setSettingsDraft((prev) => ({ ...prev, [s.key]: e.target.value }))}
                    className="w-full bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-slate-100"
                  >
                    <option value="task_aware">task_aware (Classify prompt &amp; context automatically)</option>
                    <option value="openrouter_auto">openrouter_auto (OpenRouter native router)</option>
                    <option value="manual">manual (Fixed interpret/synthesis registry)</option>
                  </select>
                ) : (
                  <input
                    type="text"
                    value={settingsDraft[s.key] ?? ''}
                    disabled={s.key === 'ai_max_output_tokens'}
                    onChange={(e) => setSettingsDraft((prev) => ({ ...prev, [s.key]: e.target.value }))}
                    className="w-full bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-slate-100 disabled:opacity-60"
                  />
                )}
                {s.description && <p className="text-[11px] text-slate-500 mt-1">{s.description}</p>}
              </div>
            ))}
          </div>
          <div className="flex justify-end pt-2">
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white"
            >
              Save Settings
            </button>
          </div>
        </form>
      </div>
    );
  }

  // Administration & System Health View
  return (
    <div className="space-y-6">
      <SectionHeader
        title="Administration & System Monitoring"
        subtitle="Integration health, dual-key AI usage & token tracking, server-side secret rotation, and security audit logs"
        actions={
          <button
            type="button"
            onClick={handleValidateAll}
            disabled={validating}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${validating ? 'animate-spin' : ''}`} />
            <span>{validating ? 'Validating...' : 'Validate Connections'}</span>
          </button>
        }
      />

      {error && <ErrorAlert message={error} />}
      {notice && (
        <div className="p-3.5 rounded-lg bg-emerald-950/35 border border-emerald-800/60 text-xs text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          <span>{notice}</span>
        </div>
      )}

      {/* Health & Telemetry Grid */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4 font-mono tabular-nums">
        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-4">
          <div className="text-[11px] font-sans text-slate-400">Active Sessions</div>
          <div className="text-lg font-semibold text-slate-50 mt-1">{adminData?.activeSessionsCount ?? 0}</div>
        </div>
        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-4">
          <div className="text-[11px] font-sans text-slate-400">AI Token Ceiling</div>
          <div className="text-lg font-semibold text-blue-400 mt-1">{adminData?.tokenLimitPerRequest ?? 2000} / req</div>
        </div>
        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-4">
          <div className="text-[11px] font-sans text-slate-400">Last Market Refresh</div>
          <div className="text-xs font-semibold text-slate-200 mt-2">
            {adminData?.lastMarketRefresh ? formatTimestamp(adminData.lastMarketRefresh) : 'Never'}
          </div>
        </div>
        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-4">
          <div className="text-[11px] font-sans text-slate-400">Master Key Source</div>
          <div className="text-xs font-semibold text-slate-200 mt-2">
            {adminData?.configuredFlags?.envMasterKey ? 'Environment Secret' : 'Argon2id DB Credential'}
          </div>
        </div>
      </div>

      {/* Integration Status Table */}
      <div className="bg-[#111827] border border-slate-800/90 rounded-xl overflow-x-auto">
        <div className="px-5 py-3.5 border-b border-slate-800/80 text-xs font-semibold text-slate-200">
          Configured vs Validated Integrations (Secrets Never Returned to Browser)
        </div>
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-[#0F172A] border-b border-slate-800 text-[11px] text-slate-400">
              <th className="py-2.5 px-4">Service</th>
              <th className="py-2.5 px-4">Configured</th>
              <th className="py-2.5 px-4">Validated</th>
              <th className="py-2.5 px-4">Status</th>
              <th className="py-2.5 px-4 text-right">Latency</th>
              <th className="py-2.5 px-4">Last Error</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70 font-mono">
            {(adminData?.integrations || []).map((row: any) => (
              <tr key={row.service}>
                <td className="py-2.5 px-4 text-slate-200">{row.service}</td>
                <td className="py-2.5 px-4">{row.configured ? 'Yes' : 'No'}</td>
                <td className="py-2.5 px-4">{row.validated ? 'Yes' : 'No'}</td>
                <td className={`py-2.5 px-4 font-sans ${row.validated ? 'text-emerald-400' : 'text-amber-400'}`}>
                  {row.status_label}
                </td>
                <td className="py-2.5 px-4 text-right tabular-nums text-slate-400">
                  {row.latency_ms ? `${row.latency_ms} ms` : '—'}
                </td>
                <td className="py-2.5 px-4 font-sans text-red-400 truncate max-w-[260px]">{row.last_error || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* AI Key Usage Breakdown */}
      <div className="bg-[#111827] border border-slate-800/90 rounded-xl overflow-x-auto">
        <div className="px-5 py-3.5 border-b border-slate-800/80 text-xs font-semibold text-slate-200">
          OpenRouter Dual-Key Usage &amp; Cost Telemetry
        </div>
        <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
          <thead>
            <tr className="bg-[#0F172A] border-b border-slate-800 text-[11px] font-sans text-slate-400">
              <th className="py-2.5 px-4">Key Slot</th>
              <th className="py-2.5 px-4 text-right">Requests</th>
              <th className="py-2.5 px-4 text-right">Success / Failed</th>
              <th className="py-2.5 px-4 text-right">Prompt Tokens</th>
              <th className="py-2.5 px-4 text-right">Completion Tokens</th>
              <th className="py-2.5 px-4 text-right">Est. Cost (USD)</th>
              <th className="py-2.5 px-4 text-right">Avg Latency</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {(adminData?.aiUsage || []).length === 0 ? (
              <tr>
                <td colSpan={7} className="py-4 px-4 font-sans text-slate-500 text-center">
                  No OpenRouter API requests recorded yet.
                </td>
              </tr>
            ) : (
              adminData.aiUsage.map((u: any) => (
                <tr key={u.key_slot}>
                  <td className="py-2.5 px-4 text-slate-200">{u.key_slot}</td>
                  <td className="py-2.5 px-4 text-right">{u.total_requests}</td>
                  <td className="py-2.5 px-4 text-right">
                    <span className="text-emerald-400">{u.success_count}</span> /{' '}
                    <span className="text-red-400">{u.failed_count}</span>
                  </td>
                  <td className="py-2.5 px-4 text-right">{u.total_prompt_tokens}</td>
                  <td className="py-2.5 px-4 text-right">{u.total_completion_tokens}</td>
                  <td className="py-2.5 px-4 text-right">${Number(u.total_cost_usd || 0).toFixed(4)}</td>
                  <td className="py-2.5 px-4 text-right">{u.avg_latency_ms || 0} ms</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Secure Credential Input + Master Key Rotation */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form onSubmit={handleSaveCredentials} className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-4">
          <h3 className="font-display text-sm font-semibold text-slate-100">Configure API Credentials (Write-Only)</h3>
          <p className="text-xs text-slate-400">
            Tokens entered here are encrypted with AES-256-GCM on the backend and never sent back to the browser. Environment variables take precedence if set.
          </p>
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Upstox Read-Only Access Token</label>
            <input
              type="password"
              value={upstoxToken}
              onChange={(e) => setUpstoxToken(e.target.value)}
              placeholder="Paste Upstox bearer token..."
              className="w-full bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-slate-100"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">OPENROUTER_API_KEY_1 (Worker A)</label>
            <input
              type="password"
              value={orKey1}
              onChange={(e) => setOrKey1(e.target.value)}
              placeholder="sk-or-v1-..."
              className="w-full bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-slate-100"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">OPENROUTER_API_KEY_2 (Worker B)</label>
            <input
              type="password"
              value={orKey2}
              onChange={(e) => setOrKey2(e.target.value)}
              placeholder="sk-or-v1-..."
              className="w-full bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-slate-100"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white"
          >
            Encrypt &amp; Store Credentials
          </button>
        </form>

        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-amber-400" />
            <h3 className="font-display text-sm font-semibold text-slate-100">Master Key Rotation &amp; Session Revocation</h3>
          </div>
          <p className="text-xs text-slate-400">
            Rotating the master key hashes the replacement using Argon2id and immediately invalidates all active family sessions across devices.
          </p>
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">New Master Access Key (min 12 chars)</label>
            <input
              type="password"
              value={newMasterKey}
              onChange={(e) => setNewMasterKey(e.target.value)}
              placeholder="Enter replacement master key..."
              disabled={adminData?.configuredFlags?.envMasterKey}
              className="w-full bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-slate-100 disabled:opacity-50"
            />
          </div>
          <div className="flex flex-wrap gap-3">
            {!adminData?.configuredFlags?.envMasterKey && (
              <button
                type="button"
                onClick={() => handleRotateMasterKey(false)}
                className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-xs font-medium text-white"
              >
                Rotate Key &amp; Revoke Sessions
              </button>
            )}
            <button
              type="button"
              onClick={() => handleRotateMasterKey(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-red-800/60 bg-red-950/30 hover:bg-red-950/50 text-xs font-medium text-red-200"
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>Revoke All Active Sessions</span>
            </button>
          </div>
        </div>
      </div>

      {/* Security Audit Logs */}
      <div className="bg-[#111827] border border-slate-800/90 rounded-xl overflow-x-auto">
        <div className="px-5 py-3.5 border-b border-slate-800/80 text-xs font-semibold text-slate-200">
          Security &amp; Configuration Audit Log
        </div>
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-[#0F172A] border-b border-slate-800 text-[11px] text-slate-400">
              <th className="py-2.5 px-4">Timestamp</th>
              <th className="py-2.5 px-4">Event</th>
              <th className="py-2.5 px-4">IP</th>
              <th className="py-2.5 px-4">Details</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70 font-mono">
            {auditLogs.slice(0, 20).map((log) => (
              <tr key={log.id}>
                <td className="py-2 px-4 text-slate-500">{formatTimestamp(log.created_at)}</td>
                <td className="py-2 px-4 text-slate-200">{log.event_type}</td>
                <td className="py-2 px-4 text-slate-400">{log.ip_address}</td>
                <td className="py-2 px-4 font-sans text-slate-300">{log.details}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
