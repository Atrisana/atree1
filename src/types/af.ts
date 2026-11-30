export type NavSectionId =
  | 'overview'
  | 'indian-markets'
  | 'stock-intelligence'
  | 'options-intelligence'
  | 'historical-analysis'
  | 'technical-analysis'
  | 'ai-research'
  | 'stock-comparison'
  | 'watchlists'
  | 'portfolio-monitor'
  | 'risk-analytics'
  | 'reports-centre'
  | 'research-library'
  | 'settings'
  | 'administration';

export type DataStatus = 'LIVE' | 'DELAYED' | 'CACHED' | 'UNAVAILABLE';

export interface AccessStatusResponse {
  authenticated: boolean;
  expiresAt: string | null;
  firstRunSetupRequired: boolean;
  envKeyManaged: boolean;
}

export interface InstrumentItem {
  instrument_key: string;
  trading_symbol: string;
  name: string;
  exchange: string;
  segment: string;
  instrument_type: string;
  isin: string | null;
  sector: string | null;
  lot_size: number;
  is_index: number;
}

export interface MarketQuoteItem extends Partial<InstrumentItem> {
  instrumentKey: string;
  lastPrice: number | null;
  prevClose: number | null;
  openPrice: number | null;
  highPrice: number | null;
  lowPrice: number | null;
  changeAbs: number | null;
  changePct: number | null;
  volume: number | null;
  oi: number | null;
  dataStatus: DataStatus;
  source: string;
  exchangeTimestamp: string | null;
  fetchedAt: string;
}

export interface IndexBreadthSummary {
  indexName: string;
  indexKey: string;
  totalConstituents: number;
  evaluatedCount: number;
  missingCount: number;
  missingTickers: string[];
  coveragePct: number;
  advances: number;
  declines: number;
  unchanged: number;
  netAdvances: number;
  advancePct: number;
  declinePct: number;
  unchangedPct: number;
  adRatio: number | null;
  adRatioDisplay: string;
  breadthSignal: string;
  dataState: 'COMPLETE' | 'PARTIAL' | 'UNAVAILABLE';
}

export interface CandlePoint {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface IndicatorSummary {
  ok: boolean;
  error?: string;
  candleCount: number;
  periodStart?: string;
  periodEnd?: string;
  latest?: {
    close: number;
    volume: number;
    avgVolume20: number | null;
    volumeRatio: number | null;
    sma20: number | null;
    sma50: number | null;
    ema20: number | null;
    ema50: number | null;
    rsi14: number | null;
    macd: number | null;
    macdSignal: number | null;
    macdHistogram: number | null;
    bbUpper: number | null;
    bbMiddle: number | null;
    bbLower: number | null;
    bbBandwidthPct: number | null;
    vwap: number | null;
    atr14: number | null;
    adx14: number | null;
    plusDi14: number | null;
    minusDi14: number | null;
    stochK: number | null;
    stochD: number | null;
    obv: number;
    supportLevels: number[];
    resistanceLevels: number[];
    totalReturnPct: number | null;
    annualizedVolatilityPct: number | null;
    maxDrawdownPct: number | null;
    currentDrawdownPct: number | null;
    trendRegime: string;
  };
  series?: {
    times: string[];
    sma20: Array<number | null>;
    sma50: Array<number | null>;
    ema20: Array<number | null>;
    rsi14: Array<number | null>;
    macdLine: Array<number | null>;
    macdSignal: Array<number | null>;
    macdHistogram: Array<number | null>;
    bbUpper: Array<number | null>;
    bbLower: Array<number | null>;
    vwap: Array<number | null>;
    drawdown: number[];
  };
}

export interface IntegrationStatusRow {
  service: string;
  configured: number;
  validated: number;
  status_label: string;
  last_checked_at: string | null;
  last_success_at: string | null;
  last_error: string | null;
  latency_ms: number | null;
}

export interface ReportRecord {
  id: string;
  title: string;
  format: 'pdf' | 'xlsx';
  category: string;
  instrument_key: string | null;
  file_name: string;
  file_size_bytes: number;
  research_result_id: string | null;
  created_at: string;
}
