import React, { useState } from 'react';
import { Eye, EyeOff, KeyRound, Lock, ShieldCheck, AlertTriangle } from 'lucide-react';
import { apiRequest, ApiError } from '../lib/api';
import type { AccessStatusResponse } from '../types/af';

interface AccessGateProps {
  status: AccessStatusResponse;
  onAuthenticated: () => void;
}

export const AccessGate: React.FC<AccessGateProps> = ({ status, onAuthenticated }) => {
  const [masterKey, setMasterKey] = useState('');
  const [confirmKey, setConfirmKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isSetupMode = status.firstRunSetupRequired;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (isSetupMode) {
      if (masterKey.trim().length < 12) {
        setErrorMsg('Master access key must be at least 12 characters.');
        return;
      }
      if (masterKey !== confirmKey) {
        setErrorMsg('Master key confirmation does not match.');
        return;
      }
    } else if (!masterKey.trim()) {
      setErrorMsg('Enter your master access key to continue.');
      return;
    }

    setLoading(true);
    try {
      if (isSetupMode) {
        await apiRequest('/access/setup', {
          method: 'POST',
          body: JSON.stringify({ masterKey: masterKey.trim() }),
        });
      } else {
        await apiRequest('/access/verify', {
          method: 'POST',
          body: JSON.stringify({ masterKey: masterKey.trim() }),
        });
      }
      setMasterKey('');
      setConfirmKey('');
      onAuthenticated();
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg('Unable to reach authentication service.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B1120] text-slate-100 flex flex-col justify-between p-6 sm:p-10">
      <div className="flex items-center justify-between max-w-5xl w-full mx-auto text-xs text-slate-400">
        <span className="font-display font-semibold tracking-tight text-slate-200">AF INTELLIGENCE</span>
        <span className="font-mono">Argon2id · HTTP-Only Session Gate</span>
      </div>

      <main className="w-full max-w-md mx-auto my-auto">
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-8">
          <div className="mb-8">
            <div className="w-10 h-10 rounded-lg bg-blue-500/10 border border-blue-500/20 flex items-center justify-center text-blue-400 mb-5">
              {isSetupMode ? <KeyRound className="w-5 h-5" /> : <Lock className="w-5 h-5" />}
            </div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-50">
              AF INTELLIGENCE
            </h1>
            <p className="text-xs font-medium tracking-wider text-slate-400 mt-1.5">
              PRIVATE FINANCIAL RESEARCH &amp; MARKET INTELLIGENCE
            </p>
          </div>

          {isSetupMode && (
            <div className="mb-6 p-3.5 rounded-lg bg-blue-950/40 border border-blue-800/50 text-xs text-blue-200 leading-relaxed">
              No environment master key (<code className="font-mono">AF_MASTER_ACCESS_KEY</code>) is configured yet. Initialize the permanent administrator master access key below to lock this workspace.
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <label htmlFor="master-access-key" className="block text-xs font-medium text-slate-300 mb-2">
                {isSetupMode ? 'Create Permanent Master Access Key (min 12 chars)' : 'Master Access Key'}
              </label>
              <div className="relative">
                <input
                  id="master-access-key"
                  type={showKey ? 'text' : 'password'}
                  value={masterKey}
                  onChange={(e) => setMasterKey(e.target.value)}
                  autoComplete="current-password"
                  autoFocus
                  placeholder={isSetupMode ? 'Minimum 12 characters...' : 'Enter master access key'}
                  className="w-full bg-[#0B1120] border border-slate-700 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500 rounded-lg px-3.5 py-2.5 pr-11 text-sm font-mono text-slate-100 placeholder:text-slate-600 transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((prev) => !prev)}
                  aria-label={showKey ? 'Hide master access key' : 'Show master access key'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-200 transition-colors"
                >
                  {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {isSetupMode && (
              <div>
                <label htmlFor="confirm-master-key" className="block text-xs font-medium text-slate-300 mb-2">
                  Confirm Master Access Key
                </label>
                <input
                  id="confirm-master-key"
                  type={showKey ? 'text' : 'password'}
                  value={confirmKey}
                  onChange={(e) => setConfirmKey(e.target.value)}
                  placeholder="Re-enter master access key"
                  className="w-full bg-[#0B1120] border border-slate-700 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500 rounded-lg px-3.5 py-2.5 text-sm font-mono text-slate-100 placeholder:text-slate-600 transition-colors"
                />
              </div>
            )}

            {errorMsg && (
              <div role="alert" className="flex items-start gap-2.5 p-3 rounded-lg bg-red-950/40 border border-red-800/60 text-xs text-red-200">
                <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed text-sm font-medium text-white transition-colors flex items-center justify-center gap-2"
            >
              {loading ? (
                <>
                  <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  <span>{isSetupMode ? 'Initializing Key...' : 'Verifying Key...'}</span>
                </>
              ) : (
                <>
                  <ShieldCheck className="w-4 h-4" />
                  <span>{isSetupMode ? 'Initialize & Enter Workspace' : 'Enter Terminal'}</span>
                </>
              )}
            </button>
          </form>

          <div className="mt-6 pt-5 border-t border-slate-800/80 text-xs text-slate-500 leading-relaxed">
            Private family research access. Session tokens are bound to HTTP-only cookies and expire independently of the master key.
          </div>
        </div>
      </main>

      <footer className="max-w-5xl w-full mx-auto flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500">
        <span>Read-Only Research Platform · No Execution Capability</span>
        <span>Rate-Limited Verification Active</span>
      </footer>
    </div>
  );
};
