/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from './lib/api';
import type { AccessStatusResponse, NavSectionId } from './types/af';
import { AccessGate } from './components/AccessGate';
import { LayoutShell } from './components/LayoutShell';
import { OverviewView } from './views/OverviewView';
import { StockAndTechnicalView } from './views/StockAndTechnicalView';
import { OptionsView } from './views/OptionsView';
import { AiResearchAndCompareView } from './views/AiResearchAndCompareView';
import { WatchlistPortfolioRiskView } from './views/WatchlistPortfolioRiskView';
import { ReportsAndLibraryView } from './views/ReportsAndLibraryView';
import { AdminAndSettingsView } from './views/AdminAndSettingsView';

export default function App() {
  const [accessStatus, setAccessStatus] = useState<AccessStatusResponse | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [activeSection, setActiveSection] = useState<NavSectionId>('overview');
  const [selectedSymbol, setSelectedSymbol] = useState<string>('RELIANCE');

  const checkStatus = useCallback(async () => {
    try {
      const res = await apiRequest<AccessStatusResponse>('/access/status');
      setAccessStatus(res);
    } catch {
      setAccessStatus({
        authenticated: false,
        expiresAt: null,
        firstRunSetupRequired: false,
        envKeyManaged: false,
      });
    } finally {
      setCheckingAuth(false);
    }
  }, []);

  useEffect(() => {
    checkStatus();
  }, [checkStatus]);

  const handleLockSession = async () => {
    try {
      await apiRequest('/access/logout', { method: 'POST', body: JSON.stringify({}) });
    } catch {
      // Ignore logout network error and clear local gate state
    }
    await checkStatus();
  };

  const handleNavigate = (section: NavSectionId, symbol?: string) => {
    if (symbol) setSelectedSymbol(symbol);
    setActiveSection(section);
  };

  if (checkingAuth || !accessStatus) {
    return (
      <div className="min-h-screen bg-[#0B1120] text-slate-300 flex items-center justify-center">
        <div className="text-center space-y-3">
          <div className="w-6 h-6 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin mx-auto" />
          <p className="text-xs font-mono text-slate-400">Initializing AF Intelligence...</p>
        </div>
      </div>
    );
  }

  if (!accessStatus.authenticated) {
    return <AccessGate status={accessStatus} onAuthenticated={checkStatus} />;
  }

  const renderSection = () => {
    switch (activeSection) {
      case 'overview':
        return <OverviewView mode="overview" onNavigate={handleNavigate} />;
      case 'indian-markets':
        return <OverviewView mode="indian-markets" onNavigate={handleNavigate} />;
      case 'stock-intelligence':
        return <StockAndTechnicalView mode="stock-intelligence" initialSymbol={selectedSymbol} />;
      case 'historical-analysis':
        return <StockAndTechnicalView mode="historical-analysis" initialSymbol={selectedSymbol} />;
      case 'technical-analysis':
        return <StockAndTechnicalView mode="technical-analysis" initialSymbol={selectedSymbol} />;
      case 'options-intelligence':
        return <OptionsView />;
      case 'ai-research':
        return <AiResearchAndCompareView mode="ai-research" />;
      case 'stock-comparison':
        return <AiResearchAndCompareView mode="stock-comparison" />;
      case 'watchlists':
        return <WatchlistPortfolioRiskView mode="watchlists" onOpenStock={handleNavigate} />;
      case 'portfolio-monitor':
        return <WatchlistPortfolioRiskView mode="portfolio-monitor" onOpenStock={handleNavigate} />;
      case 'risk-analytics':
        return <WatchlistPortfolioRiskView mode="risk-analytics" onOpenStock={handleNavigate} />;
      case 'reports-centre':
        return <ReportsAndLibraryView mode="reports-centre" />;
      case 'research-library':
        return <ReportsAndLibraryView mode="research-library" />;
      case 'settings':
        return <AdminAndSettingsView mode="settings" onSessionRevoked={checkStatus} />;
      case 'administration':
        return <AdminAndSettingsView mode="administration" onSessionRevoked={checkStatus} />;
      default:
        return <OverviewView mode="overview" onNavigate={handleNavigate} />;
    }
  };

  return (
    <LayoutShell
      activeSection={activeSection}
      onSelectSection={(id) => setActiveSection(id)}
      onLockSession={handleLockSession}
    >
      {renderSection()}
    </LayoutShell>
  );
}
