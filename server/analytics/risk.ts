import { calculateDrawdown, calculateReturns, calculateVolatility } from './indicators.ts';

export interface RiskHoldingInput {
  symbol: string;
  sector: string;
  weight: number; // 0..1
  closes: number[];
}

export function calculatePearsonCorrelation(x: number[], y: number[]): number | null {
  const len = Math.min(x.length, y.length);
  if (len < 3) return null;
  const xs = x.slice(x.length - len);
  const ys = y.slice(y.length - len);

  const meanX = xs.reduce((a, b) => a + b, 0) / len;
  const meanY = ys.reduce((a, b) => a + b, 0) / len;

  let cov = 0;
  let varX = 0;
  let varY = 0;
  for (let i = 0; i < len; i++) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    cov += dx * dy;
    varX += dx * dx;
    varY += dy * dy;
  }
  const denom = Math.sqrt(varX * varY);
  if (denom === 0) return null;
  return Number((cov / denom).toFixed(4));
}

export function calculateBeta(assetReturns: number[], benchmarkReturns: number[]): number | null {
  const len = Math.min(assetReturns.length, benchmarkReturns.length);
  if (len < 5) return null;
  const ar = assetReturns.slice(assetReturns.length - len);
  const br = benchmarkReturns.slice(benchmarkReturns.length - len);

  const meanA = ar.reduce((a, b) => a + b, 0) / len;
  const meanB = br.reduce((a, b) => a + b, 0) / len;

  let cov = 0;
  let varB = 0;
  for (let i = 0; i < len; i++) {
    cov += (ar[i] - meanA) * (br[i] - meanB);
    varB += Math.pow(br[i] - meanB, 2);
  }
  if (varB === 0) return null;
  return Number((cov / varB).toFixed(4));
}

export function calculateSharpeRatio(returns: number[], riskFreeRateAnnual = 0.068, periodsPerYear = 252): number | null {
  if (returns.length < 5) return null;
  const rfPeriod = riskFreeRateAnnual / periodsPerYear;
  const excess = returns.map((r) => r - rfPeriod);
  const meanExcess = excess.reduce((a, b) => a + b, 0) / excess.length;
  const stdDev = Math.sqrt(excess.reduce((acc, r) => acc + Math.pow(r - meanExcess, 2), 0) / (excess.length - 1));
  if (stdDev === 0) return null;
  return Number(((meanExcess / stdDev) * Math.sqrt(periodsPerYear)).toFixed(4));
}

export function calculateSortinoRatio(returns: number[], riskFreeRateAnnual = 0.068, periodsPerYear = 252): number | null {
  if (returns.length < 5) return null;
  const rfPeriod = riskFreeRateAnnual / periodsPerYear;
  const excess = returns.map((r) => r - rfPeriod);
  const meanExcess = excess.reduce((a, b) => a + b, 0) / excess.length;
  const downside = excess.filter((r) => r < 0);
  if (downside.length === 0) return null;
  const downsideDev = Math.sqrt(downside.reduce((acc, r) => acc + r * r, 0) / excess.length);
  if (downsideDev === 0) return null;
  return Number(((meanExcess / downsideDev) * Math.sqrt(periodsPerYear)).toFixed(4));
}

export function calculateVaRAndCVaR(returns: number[], confidence = 0.95): { varPct: number | null; cvarPct: number | null } {
  if (returns.length < 10) return { varPct: null, cvarPct: null };
  const sorted = [...returns].sort((a, b) => a - b);
  const cutoffIdx = Math.max(0, Math.floor((1 - confidence) * sorted.length));
  const varVal = sorted[cutoffIdx];
  const tail = sorted.slice(0, Math.max(1, cutoffIdx + 1));
  const cvarVal = tail.reduce((a, b) => a + b, 0) / tail.length;
  return {
    varPct: Number((varVal * 100).toFixed(4)),
    cvarPct: Number((cvarVal * 100).toFixed(4)),
  };
}

export function analyzePortfolioRisk(
  holdings: RiskHoldingInput[],
  benchmarkCloses: number[],
  riskFreeRateAnnual = 0.068
) {
  const sectorExposure: Record<string, number> = {};
  let hhi = 0;

  for (const h of holdings) {
    const pct = Number((h.weight * 100).toFixed(2));
    sectorExposure[h.sector || 'Unclassified'] = Number(((sectorExposure[h.sector || 'Unclassified'] || 0) + pct).toFixed(2));
    hhi += Math.pow(h.weight * 100, 2);
  }

  const benchmarkReturns = calculateReturns(benchmarkCloses);

  // Align portfolio weighted returns over common length where candle history exists
  const holdingsWithReturns = holdings
    .map((h) => ({ ...h, returns: calculateReturns(h.closes) }))
    .filter((h) => h.returns.length >= 5);

  let portfolioReturns: number[] = [];
  if (holdingsWithReturns.length > 0) {
    const minLen = Math.min(...holdingsWithReturns.map((h) => h.returns.length));
    const totalActiveWeight = holdingsWithReturns.reduce((acc, h) => acc + h.weight, 0);
    if (totalActiveWeight > 0) {
      portfolioReturns = new Array(minLen).fill(0);
      for (const h of holdingsWithReturns) {
        const normalizedW = h.weight / totalActiveWeight;
        const slice = h.returns.slice(h.returns.length - minLen);
        for (let i = 0; i < minLen; i++) {
          portfolioReturns[i] += slice[i] * normalizedW;
        }
      }
    }
  }

  // Reconstruct synthetic portfolio equity curve starting at 100 for drawdown calculation
  const equityCurve: number[] = [100];
  for (const r of portfolioReturns) {
    equityCurve.push(equityCurve[equityCurve.length - 1] * (1 + r));
  }

  const drawdown = calculateDrawdown(equityCurve);
  const volatilityPct = calculateVolatility(portfolioReturns, 252);
  const sharpeRatio = calculateSharpeRatio(portfolioReturns, riskFreeRateAnnual, 252);
  const sortinoRatio = calculateSortinoRatio(portfolioReturns, riskFreeRateAnnual, 252);
  const beta = calculateBeta(portfolioReturns, benchmarkReturns);
  const var95 = calculateVaRAndCVaR(portfolioReturns, 0.95);
  const var99 = calculateVaRAndCVaR(portfolioReturns, 0.99);

  // Correlation matrix among holdings with sufficient series
  const correlationMatrix: Array<{ row: string; col: string; value: number | null }> = [];
  for (const a of holdingsWithReturns) {
    for (const b of holdingsWithReturns) {
      correlationMatrix.push({
        row: a.symbol,
        col: b.symbol,
        value: a.symbol === b.symbol ? 1 : calculatePearsonCorrelation(a.returns, b.returns),
      });
    }
  }

  return {
    holdingsAnalyzed: holdingsWithReturns.length,
    totalHoldings: holdings.length,
    observationDays: portfolioReturns.length,
    annualizedVolatilityPct: volatilityPct,
    maxDrawdownPct: portfolioReturns.length > 0 ? drawdown.maxDrawdownPct : null,
    sharpeRatio,
    sortinoRatio,
    betaVsNifty50: beta,
    var95DailyPct: var95.varPct,
    cvar95DailyPct: var95.cvarPct,
    var99DailyPct: var99.varPct,
    cvar99DailyPct: var99.cvarPct,
    concentrationHhi: holdings.length > 0 ? Number(hhi.toFixed(1)) : null,
    sectorExposure,
    correlationMatrix,
    assumptions: [
      `Annualized risk-free rate assumed at ${(riskFreeRateAnnual * 100).toFixed(2)}% (Indian 91-Day T-Bill proxy).`,
      'Trading calendar assumed at 252 sessions/year.',
      'Historical Value at Risk (VaR) and Expected Shortfall (CVaR) are empirical quantile estimates over observed candle returns.',
      'Historical risk metrics measure past dispersion only and do not guarantee future risk or returns.',
    ],
  };
}
