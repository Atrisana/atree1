import React from 'react';
import { AlertCircle, Database } from 'lucide-react';
import type { DataStatus } from '../../types/af';

export const DataStatusLabel: React.FC<{
  status: DataStatus;
  source?: string;
  timestamp?: string | null;
}> = ({ status, source, timestamp }) => {
  const colorClass =
    status === 'LIVE'
      ? 'text-emerald-400'
      : status === 'CACHED'
        ? 'text-blue-400'
        : status === 'DELAYED'
          ? 'text-amber-400'
          : 'text-slate-500';

  const label =
    status === 'LIVE'
      ? 'Live'
      : status === 'CACHED'
        ? 'Cached'
        : status === 'DELAYED'
          ? 'Delayed'
          : 'Unavailable';

  return (
    <div className="flex items-center flex-wrap gap-1.5 text-xs text-slate-400">
      <span className={`font-medium ${colorClass}`}>{label}</span>
      {source && source !== 'none' && (
        <>
          <span aria-hidden="true" className="text-slate-600">·</span>
          <span className="font-mono text-[11px] text-slate-400">{source}</span>
        </>
      )}
      {timestamp && (
        <>
          <span aria-hidden="true" className="text-slate-600">·</span>
          <span className="font-mono text-[11px] text-slate-500 tabular-nums">
            {new Date(timestamp).toLocaleTimeString('en-IN', { hour12: false })}
          </span>
        </>
      )}
    </div>
  );
};

export const SectionHeader: React.FC<{
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}> = ({ title, subtitle, actions }) => (
  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-800/80 mb-6">
    <div>
      <h2 className="font-display text-xl font-semibold text-slate-50 tracking-tight">{title}</h2>
      {subtitle && <p className="text-sm text-slate-400 mt-1">{subtitle}</p>}
    </div>
    {actions && <div className="flex items-center gap-2.5 shrink-0">{actions}</div>}
  </div>
);

export const EmptyState: React.FC<{
  title: string;
  description: string;
  action?: React.ReactNode;
}> = ({ title, description, action }) => (
  <div className="bg-[#111827] border border-slate-800 rounded-xl p-8 text-center">
    <div className="w-10 h-10 rounded-lg bg-slate-800/80 text-slate-400 flex items-center justify-center mx-auto mb-3">
      <Database className="w-5 h-5" />
    </div>
    <h3 className="font-display text-base font-semibold text-slate-200">{title}</h3>
    <p className="text-sm text-slate-400 max-w-lg mx-auto mt-1.5 leading-relaxed">{description}</p>
    {action && <div className="mt-5 flex justify-center">{action}</div>}
  </div>
);

export const ErrorAlert: React.FC<{ message: string; onRetry?: () => void }> = ({ message, onRetry }) => (
  <div role="alert" className="flex items-center justify-between gap-4 p-4 rounded-lg bg-red-950/35 border border-red-800/60 text-sm text-red-200">
    <div className="flex items-center gap-2.5">
      <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
      <span>{message}</span>
    </div>
    {onRetry && (
      <button
        type="button"
        onClick={onRetry}
        className="px-3 py-1.5 rounded-md bg-red-900/50 hover:bg-red-900 text-xs font-medium text-red-100 whitespace-nowrap shrink-0 transition-colors"
      >
        Retry
      </button>
    )}
  </div>
);

export const SkeletonBlock: React.FC<{ rows?: number }> = ({ rows = 4 }) => (
  <div className="space-y-3 animate-pulse">
    {Array.from({ length: rows }).map((_, idx) => (
      <div key={idx} className="h-10 bg-slate-800/50 rounded-lg border border-slate-800/70" />
    ))}
  </div>
);
