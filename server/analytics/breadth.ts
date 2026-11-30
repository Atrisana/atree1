import type { UpstoxQuoteResult } from '../integrations/upstox.ts';

export const NIFTY_50_CONSTITUENT_KEYS = [
  'NSE_EQ|INE002A01018', // RELIANCE
  'NSE_EQ|INE467B01029', // TCS
  'NSE_EQ|INE040A01034', // HDFCBANK
  'NSE_EQ|INE009A01021', // INFY
  'NSE_EQ|INE090A01021', // ICICIBANK
  'NSE_EQ|INE062A01020', // SBIN
  'NSE_EQ|INE397D01024', // BHARTIARTL
  'NSE_EQ|INE154A01025', // ITC
  'NSE_EQ|INE018A01030', // LT
  'NSE_EQ|INE238A01034', // AXISBANK
  'NSE_EQ|INE237A01028', // KOTAKBANK
  'NSE_EQ|INE030A01027', // HINDUNILVR
  'NSE_EQ|INE585B01010', // MARUTI
  'NSE_EQ|INE044A01036', // SUNPHARMA
  'NSE_EQ|INE296A01024', // BAJFINANCE
  'NSE_EQ|INE081A01020', // TATASTEEL
  'NSE_EQ|INE752E01010', // POWERGRID
  'NSE_EQ|INE733E01010', // NTPC
  'NSE_EQ|INE481G01011', // ULTRACEMCO
  'NSE_EQ|INE280A01028', // TITAN
  'NSE_EQ|INE095A01012', // INDUSINDBK
] as const;

export const NIFTY_BANK_CONSTITUENT_KEYS = [
  'NSE_EQ|INE040A01034', // HDFCBANK
  'NSE_EQ|INE090A01021', // ICICIBANK
  'NSE_EQ|INE062A01020', // SBIN
  'NSE_EQ|INE238A01034', // AXISBANK
  'NSE_EQ|INE237A01028', // KOTAKBANK
  'NSE_EQ|INE095A01012', // INDUSINDBK
  'NSE_EQ|INE028A01039', // BANKBARODA
  'NSE_EQ|INE160A01022', // PNB
  'NSE_EQ|INE171A01029', // FEDERALBNK
  'NSE_EQ|INE092T01019', // IDFCFIRSTB
  'NSE_EQ|INE949L01017', // AUBANK
  'NSE_EQ|INE476A01022', // CANBK
] as const;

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

function resolveDirectionDelta(quote: UpstoxQuoteResult | undefined): number | null {
  if (!quote || quote.dataStatus === 'UNAVAILABLE') {
    return null;
  }
  if (typeof quote.lastPrice !== 'number' || !Number.isFinite(quote.lastPrice) || quote.lastPrice <= 0) {
    return null;
  }
  if (typeof quote.changePct === 'number' && Number.isFinite(quote.changePct)) {
    return quote.changePct;
  }
  if (typeof quote.changeAbs === 'number' && Number.isFinite(quote.changeAbs)) {
    return quote.changeAbs;
  }
  if (typeof quote.prevClose === 'number' && Number.isFinite(quote.prevClose) && quote.prevClose > 0) {
    return quote.lastPrice - quote.prevClose;
  }
  return null;
}

export function calculateIndexBreadth(params: {
  indexName: string;
  indexKey: string;
  constituentKeys: readonly string[];
  quoteMap: Map<string, UpstoxQuoteResult>;
  symbolMap?: Map<string, string>;
}): IndexBreadthSummary {
  const uniqueKeys = Array.from(new Set(params.constituentKeys.filter(Boolean)));
  let advances = 0;
  let declines = 0;
  let unchanged = 0;
  const missingTickers: string[] = [];

  for (const key of uniqueKeys) {
    const quote = params.quoteMap.get(key);
    const delta = resolveDirectionDelta(quote);
    if (delta === null) {
      missingTickers.push(params.symbolMap?.get(key) || key);
      continue;
    }
    if (delta > 0) {
      advances += 1;
    } else if (delta < 0) {
      declines += 1;
    } else {
      unchanged += 1;
    }
  }

  const totalConstituents = uniqueKeys.length;
  const evaluatedCount = advances + declines + unchanged;
  const missingCount = missingTickers.length;
  const coveragePct = totalConstituents > 0 ? Number(((evaluatedCount / totalConstituents) * 100).toFixed(1)) : 0;

  let adRatio: number | null = null;
  let adRatioDisplay = 'Unavailable';
  let breadthSignal = 'Data Unavailable';

  if (evaluatedCount > 0) {
    if (declines === 0 && advances > 0) {
      adRatio = null;
      adRatioDisplay = `${advances}:0 (All Advancing)`;
      breadthSignal = 'Strongly Bullish';
    } else if (declines === 0 && advances === 0) {
      adRatio = 0;
      adRatioDisplay = '0.00';
      breadthSignal = 'Neutral';
    } else {
      adRatio = Number((advances / declines).toFixed(2));
      adRatioDisplay = adRatio.toFixed(2);
      if (adRatio >= 1.5) breadthSignal = 'Bullish Breadth';
      else if (adRatio > 1.0) breadthSignal = 'Mildly Positive';
      else if (adRatio === 1.0) breadthSignal = 'Neutral';
      else if (adRatio >= 0.67) breadthSignal = 'Mildly Negative';
      else breadthSignal = 'Bearish Breadth';
    }
  }

  const advancePct = evaluatedCount > 0 ? Number(((advances / evaluatedCount) * 100).toFixed(1)) : 0;
  const declinePct = evaluatedCount > 0 ? Number(((declines / evaluatedCount) * 100).toFixed(1)) : 0;
  const unchangedPct = evaluatedCount > 0 ? Number(((unchanged / evaluatedCount) * 100).toFixed(1)) : 0;

  const dataState: 'COMPLETE' | 'PARTIAL' | 'UNAVAILABLE' =
    evaluatedCount === 0 ? 'UNAVAILABLE' : missingCount === 0 ? 'COMPLETE' : 'PARTIAL';

  return {
    indexName: params.indexName,
    indexKey: params.indexKey,
    totalConstituents,
    evaluatedCount,
    missingCount,
    missingTickers,
    coveragePct,
    advances,
    declines,
    unchanged,
    netAdvances: advances - declines,
    advancePct,
    declinePct,
    unchangedPct,
    adRatio,
    adRatioDisplay,
    breadthSignal,
    dataState,
  };
}
