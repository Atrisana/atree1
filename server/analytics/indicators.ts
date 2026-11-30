export interface CandleInput {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface ValidationIssue {
  indicator: string;
  reason: string;
}

function isValidNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && !Number.isNaN(v);
}

export function validateCandles(candles: CandleInput[]): { valid: boolean; cleaned: CandleInput[]; error?: string } {
  if (!Array.isArray(candles)) {
    return { valid: false, cleaned: [], error: 'Candles input must be an array.' };
  }
  const cleaned = candles.filter(
    (c) =>
      c &&
      typeof c.time === 'string' &&
      isValidNumber(c.open) &&
      isValidNumber(c.high) &&
      isValidNumber(c.low) &&
      isValidNumber(c.close) &&
      isValidNumber(c.volume) &&
      c.high >= c.low &&
      c.close > 0
  );
  if (cleaned.length === 0) {
    return { valid: false, cleaned: [], error: 'No valid OHLCV candles available.' };
  }
  return { valid: true, cleaned };
}

export function calculateSMA(values: number[], period: number): Array<number | null> {
  if (!Number.isInteger(period) || period <= 0) {
    throw new Error('SMA period must be a positive integer.');
  }
  const result: Array<number | null> = new Array(values.length).fill(null);
  if (values.length < period) return result;

  let runningSum = 0;
  for (let i = 0; i < values.length; i++) {
    runningSum += values[i];
    if (i >= period) {
      runningSum -= values[i - period];
    }
    if (i >= period - 1) {
      result[i] = Number((runningSum / period).toFixed(4));
    }
  }
  return result;
}

export function calculateEMA(values: number[], period: number): Array<number | null> {
  if (!Number.isInteger(period) || period <= 0) {
    throw new Error('EMA period must be a positive integer.');
  }
  const result: Array<number | null> = new Array(values.length).fill(null);
  if (values.length < period) return result;

  const k = 2 / (period + 1);
  let seedSum = 0;
  for (let i = 0; i < period; i++) {
    seedSum += values[i];
  }
  let prevEma = seedSum / period;
  result[period - 1] = Number(prevEma.toFixed(4));

  for (let i = period; i < values.length; i++) {
    prevEma = values[i] * k + prevEma * (1 - k);
    result[i] = Number(prevEma.toFixed(4));
  }
  return result;
}

export function calculateRSI(closes: number[], period = 14): Array<number | null> {
  if (!Number.isInteger(period) || period <= 0) {
    throw new Error('RSI period must be a positive integer.');
  }
  const result: Array<number | null> = new Array(closes.length).fill(null);
  if (closes.length <= period) return result;

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum += Math.abs(diff);
  }

  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;

  const computeRsi = (ag: number, al: number): number => {
    if (al === 0 && ag === 0) return 50;
    if (al === 0) return 100;
    const rs = ag / al;
    return Number((100 - 100 / (1 + rs)).toFixed(4));
  };

  result[period] = computeRsi(avgGain, avgLoss);

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    result[i] = computeRsi(avgGain, avgLoss);
  }
  return result;
}

export function calculateMACD(
  closes: number[],
  fastPeriod = 12,
  slowPeriod = 26,
  signalPeriod = 9
): {
  macdLine: Array<number | null>;
  signalLine: Array<number | null>;
  histogram: Array<number | null>;
} {
  const fastEma = calculateEMA(closes, fastPeriod);
  const slowEma = calculateEMA(closes, slowPeriod);
  const macdLine: Array<number | null> = closes.map((_, i) => {
    const f = fastEma[i];
    const s = slowEma[i];
    if (f === null || s === null) return null;
    return Number((f - s).toFixed(4));
  });

  const validMacdValues: number[] = [];
  const validIndices: number[] = [];
  macdLine.forEach((v, idx) => {
    if (v !== null) {
      validMacdValues.push(v);
      validIndices.push(idx);
    }
  });

  const signalLine: Array<number | null> = new Array(closes.length).fill(null);
  const histogram: Array<number | null> = new Array(closes.length).fill(null);

  const signalEma = calculateEMA(validMacdValues, signalPeriod);
  signalEma.forEach((sigVal, j) => {
    const origIdx = validIndices[j];
    if (sigVal !== null && macdLine[origIdx] !== null) {
      signalLine[origIdx] = sigVal;
      histogram[origIdx] = Number((macdLine[origIdx]! - sigVal).toFixed(4));
    }
  });

  return { macdLine, signalLine, histogram };
}

export function calculateBollingerBands(
  closes: number[],
  period = 20,
  stdDevMultiplier = 2
): {
  upper: Array<number | null>;
  middle: Array<number | null>;
  lower: Array<number | null>;
  bandwidthPct: Array<number | null>;
} {
  const middle = calculateSMA(closes, period);
  const upper: Array<number | null> = new Array(closes.length).fill(null);
  const lower: Array<number | null> = new Array(closes.length).fill(null);
  const bandwidthPct: Array<number | null> = new Array(closes.length).fill(null);

  for (let i = period - 1; i < closes.length; i++) {
    const mean = middle[i];
    if (mean === null) continue;
    let varianceSum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      varianceSum += Math.pow(closes[j] - mean, 2);
    }
    const stdDev = Math.sqrt(varianceSum / period);
    const up = mean + stdDevMultiplier * stdDev;
    const lo = mean - stdDevMultiplier * stdDev;
    upper[i] = Number(up.toFixed(4));
    lower[i] = Number(lo.toFixed(4));
    bandwidthPct[i] = mean > 0 ? Number((((up - lo) / mean) * 100).toFixed(4)) : null;
  }

  return { upper, middle, lower, bandwidthPct };
}

export function calculateVWAP(candles: CandleInput[]): Array<number | null> {
  let cumulativePv = 0;
  let cumulativeVol = 0;
  return candles.map((c) => {
    const typicalPrice = (c.high + c.low + c.close) / 3;
    cumulativePv += typicalPrice * c.volume;
    cumulativeVol += c.volume;
    if (cumulativeVol <= 0) return null;
    return Number((cumulativePv / cumulativeVol).toFixed(4));
  });
}

export function calculateATR(candles: CandleInput[], period = 14): Array<number | null> {
  if (!Number.isInteger(period) || period <= 0) {
    throw new Error('ATR period must be a positive integer.');
  }
  const result: Array<number | null> = new Array(candles.length).fill(null);
  if (candles.length <= period) return result;

  const trueRanges: number[] = [candles[0].high - candles[0].low];
  for (let i = 1; i < candles.length; i++) {
    const prevClose = candles[i - 1].close;
    const tr = Math.max(
      candles[i].high - candles[i].low,
      Math.abs(candles[i].high - prevClose),
      Math.abs(candles[i].low - prevClose)
    );
    trueRanges.push(tr);
  }

  let atr = trueRanges.slice(1, period + 1).reduce((a, b) => a + b, 0) / period;
  result[period] = Number(atr.toFixed(4));

  for (let i = period + 1; i < candles.length; i++) {
    atr = (atr * (period - 1) + trueRanges[i]) / period;
    result[i] = Number(atr.toFixed(4));
  }
  return result;
}

export function calculateADX(
  candles: CandleInput[],
  period = 14
): { adx: Array<number | null>; plusDi: Array<number | null>; minusDi: Array<number | null> } {
  const n = candles.length;
  const adx: Array<number | null> = new Array(n).fill(null);
  const plusDi: Array<number | null> = new Array(n).fill(null);
  const minusDi: Array<number | null> = new Array(n).fill(null);

  if (n <= period * 2) return { adx, plusDi, minusDi };

  const trList: number[] = [0];
  const plusDmList: number[] = [0];
  const minusDmList: number[] = [0];

  for (let i = 1; i < n; i++) {
    const upMove = candles[i].high - candles[i - 1].high;
    const downMove = candles[i - 1].low - candles[i].low;
    plusDmList.push(upMove > downMove && upMove > 0 ? upMove : 0);
    minusDmList.push(downMove > upMove && downMove > 0 ? downMove : 0);
    trList.push(
      Math.max(
        candles[i].high - candles[i].low,
        Math.abs(candles[i].high - candles[i - 1].close),
        Math.abs(candles[i].low - candles[i - 1].close)
      )
    );
  }

  let smoothedTr = trList.slice(1, period + 1).reduce((a, b) => a + b, 0);
  let smoothedPlusDm = plusDmList.slice(1, period + 1).reduce((a, b) => a + b, 0);
  let smoothedMinusDm = minusDmList.slice(1, period + 1).reduce((a, b) => a + b, 0);

  const dxList: Array<number | null> = new Array(n).fill(null);
  for (let i = period; i < n; i++) {
    if (i > period) {
      smoothedTr = smoothedTr - smoothedTr / period + trList[i];
      smoothedPlusDm = smoothedPlusDm - smoothedPlusDm / period + plusDmList[i];
      smoothedMinusDm = smoothedMinusDm - smoothedMinusDm / period + minusDmList[i];
    }
    if (smoothedTr === 0) continue;
    const pdi = (smoothedPlusDm / smoothedTr) * 100;
    const mdi = (smoothedMinusDm / smoothedTr) * 100;
    plusDi[i] = Number(pdi.toFixed(4));
    minusDi[i] = Number(mdi.toFixed(4));
    const diSum = pdi + mdi;
    dxList[i] = diSum === 0 ? 0 : (Math.abs(pdi - mdi) / diSum) * 100;
  }

  // First ADX is average of first `period` DX values starting at index `period`
  const firstAdxIdx = period * 2 - 1;
  const seedDx = dxList.slice(period, firstAdxIdx + 1).filter((v): v is number => v !== null);
  if (seedDx.length === period) {
    let prevAdx = seedDx.reduce((a, b) => a + b, 0) / period;
    adx[firstAdxIdx] = Number(prevAdx.toFixed(4));
    for (let i = firstAdxIdx + 1; i < n; i++) {
      const dx = dxList[i];
      if (dx === null) continue;
      prevAdx = (prevAdx * (period - 1) + dx) / period;
      adx[i] = Number(prevAdx.toFixed(4));
    }
  }

  return { adx, plusDi, minusDi };
}

export function calculateStochastic(
  candles: CandleInput[],
  kPeriod = 14,
  dPeriod = 3
): { k: Array<number | null>; d: Array<number | null> } {
  const n = candles.length;
  const k: Array<number | null> = new Array(n).fill(null);
  const d: Array<number | null> = new Array(n).fill(null);
  if (n < kPeriod) return { k, d };

  for (let i = kPeriod - 1; i < n; i++) {
    let highestHigh = -Infinity;
    let lowestLow = Infinity;
    for (let j = i - kPeriod + 1; j <= i; j++) {
      if (candles[j].high > highestHigh) highestHigh = candles[j].high;
      if (candles[j].low < lowestLow) lowestLow = candles[j].low;
    }
    const range = highestHigh - lowestLow;
    k[i] = range === 0 ? 50 : Number((((candles[i].close - lowestLow) / range) * 100).toFixed(4));
  }

  for (let i = kPeriod - 1 + dPeriod - 1; i < n; i++) {
    const window: number[] = [];
    for (let j = i - dPeriod + 1; j <= i; j++) {
      if (k[j] !== null) window.push(k[j]!);
    }
    if (window.length === dPeriod) {
      d[i] = Number((window.reduce((a, b) => a + b, 0) / dPeriod).toFixed(4));
    }
  }
  return { k, d };
}

export function calculateOBV(candles: CandleInput[]): number[] {
  if (candles.length === 0) return [];
  const obv: number[] = [candles[0].volume];
  for (let i = 1; i < candles.length; i++) {
    if (candles[i].close > candles[i - 1].close) {
      obv.push(obv[i - 1] + candles[i].volume);
    } else if (candles[i].close < candles[i - 1].close) {
      obv.push(obv[i - 1] - candles[i].volume);
    } else {
      obv.push(obv[i - 1]);
    }
  }
  return obv;
}

export function identifySupportResistance(
  candles: CandleInput[],
  pivotWindow = 3
): { supportLevels: number[]; resistanceLevels: number[] } {
  if (candles.length < pivotWindow * 2 + 1) {
    return { supportLevels: [], resistanceLevels: [] };
  }
  const supports: number[] = [];
  const resistances: number[] = [];

  for (let i = pivotWindow; i < candles.length - pivotWindow; i++) {
    let isPivotLow = true;
    let isPivotHigh = true;
    for (let j = i - pivotWindow; j <= i + pivotWindow; j++) {
      if (j === i) continue;
      if (candles[j].low <= candles[i].low) isPivotLow = false;
      if (candles[j].high >= candles[i].high) isPivotHigh = false;
    }
    if (isPivotLow) supports.push(candles[i].low);
    if (isPivotHigh) resistances.push(candles[i].high);
  }

  // Cluster levels within 0.75% tolerance
  const cluster = (levels: number[]): number[] => {
    if (levels.length === 0) return [];
    const sorted = [...levels].sort((a, b) => a - b);
    const groups: number[][] = [[sorted[0]]];
    for (let i = 1; i < sorted.length; i++) {
      const lastGroup = groups[groups.length - 1];
      const ref = lastGroup[lastGroup.length - 1];
      if (ref > 0 && Math.abs(sorted[i] - ref) / ref <= 0.0075) {
        lastGroup.push(sorted[i]);
      } else {
        groups.push([sorted[i]]);
      }
    }
    return groups.map((g) => Number((g.reduce((a, b) => a + b, 0) / g.length).toFixed(2)));
  };

  return {
    supportLevels: cluster(supports).slice(-4),
    resistanceLevels: cluster(resistances).slice(-4),
  };
}

export function calculateReturns(closes: number[]): number[] {
  const returns: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    if (closes[i - 1] > 0) {
      returns.push((closes[i] - closes[i - 1]) / closes[i - 1]);
    }
  }
  return returns;
}

export function calculateVolatility(returns: number[], periodsPerYear = 252): number | null {
  if (returns.length < 2) return null;
  const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
  const variance = returns.reduce((acc, r) => acc + Math.pow(r - mean, 2), 0) / (returns.length - 1);
  return Number((Math.sqrt(variance) * Math.sqrt(periodsPerYear) * 100).toFixed(4));
}

export function calculateDrawdown(closes: number[]): {
  maxDrawdownPct: number | null;
  currentDrawdownPct: number | null;
  drawdownSeries: number[];
} {
  if (closes.length === 0) {
    return { maxDrawdownPct: null, currentDrawdownPct: null, drawdownSeries: [] };
  }
  let peak = closes[0];
  let maxDd = 0;
  const drawdownSeries: number[] = [];

  for (const price of closes) {
    if (price > peak) peak = price;
    const dd = peak > 0 ? ((price - peak) / peak) * 100 : 0;
    drawdownSeries.push(Number(dd.toFixed(4)));
    if (dd < maxDd) maxDd = dd;
  }

  return {
    maxDrawdownPct: Number(maxDd.toFixed(4)),
    currentDrawdownPct: drawdownSeries[drawdownSeries.length - 1],
    drawdownSeries,
  };
}

export function computeAllIndicators(rawCandles: CandleInput[]) {
  const validation = validateCandles(rawCandles);
  if (!validation.valid) {
    return {
      ok: false,
      error: validation.error,
      candleCount: 0,
      latest: null,
      series: null,
    };
  }

  const candles = validation.cleaned;
  const closes = candles.map((c) => c.close);
  const volumes = candles.map((c) => c.volume);
  const lastIdx = candles.length - 1;

  const sma20 = calculateSMA(closes, 20);
  const sma50 = calculateSMA(closes, 50);
  const ema20 = calculateEMA(closes, 20);
  const ema50 = calculateEMA(closes, 50);
  const rsi14 = calculateRSI(closes, 14);
  const macd = calculateMACD(closes, 12, 26, 9);
  const bb = calculateBollingerBands(closes, 20, 2);
  const vwap = calculateVWAP(candles);
  const atr14 = calculateATR(candles, 14);
  const adx14 = calculateADX(candles, 14);
  const stoch = calculateStochastic(candles, 14, 3);
  const obv = calculateOBV(candles);
  const sr = identifySupportResistance(candles, 3);
  const returns = calculateReturns(closes);
  const annualizedVolPct = calculateVolatility(returns, 252);
  const drawdown = calculateDrawdown(closes);
  const avgVol20 = calculateSMA(volumes, 20);

  const totalReturnPct =
    closes.length >= 2 && closes[0] > 0
      ? Number((((closes[lastIdx] - closes[0]) / closes[0]) * 100).toFixed(4))
      : null;

  const latestClose = closes[lastIdx];
  const latestSma20 = sma20[lastIdx];
  const latestSma50 = sma50[lastIdx];

  let trendRegime = 'Insufficient Data';
  if (latestSma20 !== null && latestSma50 !== null) {
    if (latestClose > latestSma20 && latestSma20 > latestSma50) trendRegime = 'Bullish Alignment';
    else if (latestClose < latestSma20 && latestSma20 < latestSma50) trendRegime = 'Bearish Alignment';
    else trendRegime = 'Consolidation / Mixed';
  }

  return {
    ok: true,
    candleCount: candles.length,
    periodStart: candles[0].time,
    periodEnd: candles[lastIdx].time,
    latest: {
      close: latestClose,
      volume: volumes[lastIdx],
      avgVolume20: avgVol20[lastIdx],
      volumeRatio:
        avgVol20[lastIdx] && avgVol20[lastIdx]! > 0
          ? Number((volumes[lastIdx] / avgVol20[lastIdx]!).toFixed(2))
          : null,
      sma20: latestSma20,
      sma50: latestSma50,
      ema20: ema20[lastIdx],
      ema50: ema50[lastIdx],
      rsi14: rsi14[lastIdx],
      macd: macd.macdLine[lastIdx],
      macdSignal: macd.signalLine[lastIdx],
      macdHistogram: macd.histogram[lastIdx],
      bbUpper: bb.upper[lastIdx],
      bbMiddle: bb.middle[lastIdx],
      bbLower: bb.lower[lastIdx],
      bbBandwidthPct: bb.bandwidthPct[lastIdx],
      vwap: vwap[lastIdx],
      atr14: atr14[lastIdx],
      adx14: adx14.adx[lastIdx],
      plusDi14: adx14.plusDi[lastIdx],
      minusDi14: adx14.minusDi[lastIdx],
      stochK: stoch.k[lastIdx],
      stochD: stoch.d[lastIdx],
      obv: obv[lastIdx],
      supportLevels: sr.supportLevels,
      resistanceLevels: sr.resistanceLevels,
      totalReturnPct,
      annualizedVolatilityPct: annualizedVolPct,
      maxDrawdownPct: drawdown.maxDrawdownPct,
      currentDrawdownPct: drawdown.currentDrawdownPct,
      trendRegime,
    },
    series: {
      times: candles.map((c) => c.time),
      sma20,
      sma50,
      ema20,
      rsi14,
      macdLine: macd.macdLine,
      macdSignal: macd.signalLine,
      macdHistogram: macd.histogram,
      bbUpper: bb.upper,
      bbLower: bb.lower,
      vwap,
      drawdown: drawdown.drawdownSeries,
    },
  };
}
