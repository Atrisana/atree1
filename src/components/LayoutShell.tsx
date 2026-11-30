import React, { useState } from 'react';
import {
  Activity,
  BarChart3,
  BookOpen,
  Briefcase,
  ChevronRight,
  Cpu,
  FileSpreadsheet,
  GitCompare,
  Globe,
  Layers,
  LayoutDashboard,
  LineChart,
  ListChecks,
  Lock,
  Menu,
  Settings,
  ShieldAlert,
  Sliders,
  X,
} from 'lucide-react';
import type { NavSectionId } from '../types/af';

interface NavGroup {
  label: string;
  items: Array<{ id: NavSectionId; label: string; icon: React.ComponentType<{ className?: string }> }>;
}

export const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Markets & Equities',
    items: [
      { id: 'overview', label: 'Overview Dashboard', icon: LayoutDashboard },
      { id: 'indian-markets', label: 'Indian Markets', icon: Globe },
      { id: 'stock-intelligence', label: 'Stock Intelligence', icon: BarChart3 },
      { id: 'options-intelligence', label: 'Options Intelligence', icon: Layers },
    ],
  },
  {
    label: 'Quantitative Engines',
    items: [
      { id: 'historical-analysis', label: 'Historical Analysis', icon: LineChart },
      { id: 'technical-analysis', label: 'Technical Analysis', icon: Activity },
      { id: 'stock-comparison', label: 'Stock Comparison', icon: GitCompare },
      { id: 'risk-analytics', label: 'Risk Analytics', icon: ShieldAlert },
    ],
  },
  {
    label: 'Research & Portfolios',
    items: [
      { id: 'ai-research', label: 'AI Research Lab', icon: Cpu },
      { id: 'watchlists', label: 'Watchlists', icon: ListChecks },
      { id: 'portfolio-monitor', label: 'Portfolio Monitor', icon: Briefcase },
      { id: 'reports-centre', label: 'Reports Centre', icon: FileSpreadsheet },
      { id: 'research-library', label: 'Research Library', icon: BookOpen },
    ],
  },
  {
    label: 'System & Security',
    items: [
      { id: 'settings', label: 'Settings', icon: Settings },
      { id: 'administration', label: 'Administration', icon: Sliders },
    ],
  },
];

interface LayoutShellProps {
  activeSection: NavSectionId;
  onSelectSection: (id: NavSectionId) => void;
  onLockSession: () => void;
  children: React.ReactNode;
}

export const LayoutShell: React.FC<LayoutShellProps> = ({
  activeSection,
  onSelectSection,
  onLockSession,
  children,
}) => {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const activeItem = NAV_GROUPS.flatMap((g) => g.items).find((i) => i.id === activeSection);
  const activeGroup = NAV_GROUPS.find((g) => g.items.some((i) => i.id === activeSection));

  const renderNav = () => (
    <nav aria-label="Primary Terminal Navigation" className="flex-1 overflow-y-auto px-3 py-4 space-y-6">
      {NAV_GROUPS.map((group) => (
        <div key={group.label}>
          <div className="px-3 mb-2 text-[11px] font-medium text-slate-500 tracking-wide">
            {group.label}
          </div>
          <div className="space-y-0.5">
            {group.items.map((item) => {
              const Icon = item.icon;
              const isActive = item.id === activeSection;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onSelectSection(item.id);
                    setMobileNavOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm transition-colors text-left whitespace-nowrap ${
                    isActive
                      ? 'bg-blue-600/15 text-blue-300 font-medium border border-blue-500/25'
                      : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50 border border-transparent'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-blue-400' : 'text-slate-500'}`} />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );

  return (
    <div className="min-h-screen bg-[#0B1120] text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-[#0F172A] border-r border-slate-800/80 z-30">
        <div className="px-5 h-14 flex items-center border-b border-slate-800/80 shrink-0">
          <span className="font-display text-sm font-bold tracking-tight text-slate-50 whitespace-nowrap">
            AF INTELLIGENCE
          </span>
        </div>
        {renderNav()}
        <div className="p-3 border-t border-slate-800/80 text-[11px] text-slate-500 px-5 py-3">
          Read-Only Research Terminal
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] bg-[#0F172A] border-r border-slate-800 flex flex-col h-full z-10">
            <div className="px-5 h-14 flex items-center justify-between border-b border-slate-800">
              <span className="font-display text-sm font-bold tracking-tight text-slate-50">
                AF INTELLIGENCE
              </span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label="Close navigation menu"
                className="p-1.5 text-slate-400 hover:text-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {renderNav()}
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Top Bar Contract: Breadcrumb on left, 1 primary action on right */}
        <header className="sticky top-0 z-20 h-14 bg-[#0B1120]/95 backdrop-blur border-b border-slate-800/80 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 -ml-1 text-slate-400 hover:text-slate-100 rounded-lg"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-xs sm:text-sm text-slate-400 truncate">
              <span className="hidden sm:inline text-slate-500">{activeGroup?.label}</span>
              <ChevronRight className="hidden sm:inline w-3.5 h-3.5 text-slate-600 shrink-0" />
              <span className="font-medium text-slate-100 truncate">{activeItem?.label}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onLockSession}
              className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg border border-slate-700 hover:border-slate-600 bg-[#111827] hover:bg-slate-800 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap shrink-0"
            >
              <Lock className="w-3.5 h-3.5 text-slate-400" />
              <span>Lock Session</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
};
