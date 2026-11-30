export interface OptionChainRowInput {
  strikePrice: number;
  ceLtp?: number | null;
  ceOi?: number | null;
  cePrevOi?: number | null;
  ceVolume?: number | null;
  ceIv?: number | null;
  ceDelta?: number | null;
  ceGamma?: number | null;
  ceTheta?: number | null;
  ceVega?: number | null;
  peLtp?: number | null;
  peOi?: number | null;
  pePrevOi?: number | null;
  peVolume?: number | null;
  peIv?: number | null;
  peDelta?: number | null;
  peGamma?: number | null;
  peTheta?: number | null;
  peVega?: number | null;
}

function normalCdf(x: number): number {
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const p = 0.3275911;
  const sign = x < 0 ? -1 : 1;
  const absX = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + p * absX);
  const y = 1 - ((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t * Math.exp(-absX * absX);
  return 0.5 * (1 + sign * y);
}

function normalPdf(x: number): number {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
}

export function calculateBlackScholesGreeks(
  spot: number,
  strike: number,
  timeToExpiryYears: number,
  riskFreeRate: number,
  ivDecimal: number,
  optionType: 'CE' | 'PE'
): { delta: number; gamma: number; thetaDaily: number; vegaPerPct: number } | null {
  if (spot <= 0 || strike <= 0 || timeToExpiryYears <= 0 || ivDecimal <= 0) {
    return null;
  }
  const sqrtT = Math.sqrt(timeToExpiryYears);
  const d1 = (Math.log(spot / strike) + (riskFreeRate + 0.5 * ivDecimal * ivDecimal) * timeToExpiryYears) / (ivDecimal * sqrtT);
  const d2 = d1 - ivDecimal * sqrtT;

  const pdfD1 = normalPdf(d1);
  const delta = optionType === 'CE' ? normalCdf(d1) : normalCdf(d1) - 1;
  const gamma = pdfD1 / (spot * ivDecimal * sqrtT);
  const vegaPerPct = (spot * pdfD1 * sqrtT) / 100;
  const thetaAnnual =
    optionType === 'CE'
      ? -(spot * pdfD1 * ivDecimal) / (2 * sqrtT) - riskFreeRate * strike * Math.exp(-riskFreeRate * timeToExpiryYears) * normalCdf(d2)
      : -(spot * pdfD1 * ivDecimal) / (2 * sqrtT) + riskFreeRate * strike * Math.exp(-riskFreeRate * timeToExpiryYears) * normalCdf(-d2);

  return {
    delta: Number(delta.toFixed(4)),
    gamma: Number(gamma.toFixed(6)),
    thetaDaily: Number((thetaAnnual / 365).toFixed(4)),
    vegaPerPct: Number(vegaPerPct.toFixed(4)),
  };
}

export function calculateMaxPain(rows: OptionChainRowInput[]): number | null {
  if (rows.length === 0) return null;
  let minPainValue = Infinity;
  let maxPainStrike: number | null = null;

  for (const candidate of rows) {
    const expirySpot = candidate.strikePrice;
    let totalPayout = 0;
    for (const r of rows) {
      const ceOi = r.ceOi ?? 0;
      const peOi = r.peOi ?? 0;
      if (expirySpot > r.strikePrice) {
        totalPayout += (expirySpot - r.strikePrice) * ceOi;
      } else if (expirySpot < r.strikePrice) {
        totalPayout += (r.strikePrice - expirySpot) * peOi;
      }
    }
    if (totalPayout < minPainValue) {
      minPainValue = totalPayout;
      maxPainStrike = expirySpot;
    }
  }
  return maxPainStrike;
}

export function analyzeOptionChain(
  rows: OptionChainRowInput[],
  spotPrice: number | null,
  daysToExpiry = 7,
  riskFreeRate = 0.068
) {
  if (!rows || rows.length === 0) {
    return {
      ok: false,
      spotPrice,
      atmStrike: null,
      maxPainStrike: null,
      pcrOi: null,
      pcrVolume: null,
      totalCeOi: 0,
      totalPeOi: 0,
      totalCeOiChange: 0,
      totalPeOiChange: 0,
      totalCeVolume: 0,
      totalPeVolume: 0,
      avgCeIv: null,
      avgPeIv: null,
      ivSkew: null,
      highestCeOiStrike: null,
      highestPeOiStrike: null,
      enrichedRows: [],
    };
  }

  const sorted = [...rows].sort((a, b) => a.strikePrice - b.strikePrice);

  let atmStrike: number | null = null;
  if (spotPrice !== null && spotPrice > 0) {
    let minDiff = Infinity;
    for (const r of sorted) {
      const diff = Math.abs(r.strikePrice - spotPrice);
      if (diff < minDiff) {
        minDiff = diff;
        atmStrike = r.strikePrice;
      }
    }
  }

  let totalCeOi = 0;
  let totalPeOi = 0;
  let totalCeOiChange = 0;
  let totalPeOiChange = 0;
  let totalCeVolume = 0;
  let totalPeVolume = 0;
  const ceIvs: number[] = [];
  const peIvs: number[] = [];

  let highestCeOi = -1;
  let highestCeOiStrike: number | null = null;
  let highestPeOi = -1;
  let highestPeOiStrike: number | null = null;

  const tYears = Math.max(daysToExpiry, 0.25) / 365;

  const enrichedRows = sorted.map((r) => {
    const ceOi = r.ceOi ?? 0;
    const peOi = r.peOi ?? 0;
    const ceOiChange = r.cePrevOi !== null && r.cePrevOi !== undefined && r.ceOi !== null && r.ceOi !== undefined ? r.ceOi - r.cePrevOi : null;
    const peOiChange = r.pePrevOi !== null && r.pePrevOi !== undefined && r.peOi !== null && r.peOi !== undefined ? r.peOi - r.pePrevOi : null;
    const ceVol = r.ceVolume ?? 0;
    const peVol = r.peVolume ?? 0;

    totalCeOi += ceOi;
    totalPeOi += peOi;
    if (ceOiChange !== null) totalCeOiChange += ceOiChange;
    if (peOiChange !== null) totalPeOiChange += peOiChange;
    totalCeVolume += ceVol;
    totalPeVolume += peVol;

    if (typeof r.ceIv === 'number' && r.ceIv > 0) ceIvs.push(r.ceIv);
    if (typeof r.peIv === 'number' && r.peIv > 0) peIvs.push(r.peIv);

    if (ceOi > highestCeOi) {
      highestCeOi = ceOi;
      highestCeOiStrike = r.strikePrice;
    }
    if (peOi > highestPeOi) {
      highestPeOi = peOi;
      highestPeOiStrike = r.strikePrice;
    }

    const ceMoneyness =
      atmStrike === null ? 'UNKNOWN' : r.strikePrice === atmStrike ? 'ATM' : r.strikePrice < atmStrike ? 'ITM' : 'OTM';
    const peMoneyness =
      atmStrike === null ? 'UNKNOWN' : r.strikePrice === atmStrike ? 'ATM' : r.strikePrice > atmStrike ? 'ITM' : 'OTM';

    let ceGreeksSource: 'EXCHANGE' | 'BLACK_SCHOLES' | 'UNAVAILABLE' = 'UNAVAILABLE';
    let ceDelta = r.ceDelta ?? null;
    let ceGamma = r.ceGamma ?? null;
    let ceTheta = r.ceTheta ?? null;
    let ceVega = r.ceVega ?? null;

    if (ceDelta !== null) {
      ceGreeksSource = 'EXCHANGE';
    } else if (spotPrice && r.ceIv && r.ceIv > 0) {
      const bs = calculateBlackScholesGreeks(spotPrice, r.strikePrice, tYears, riskFreeRate, r.ceIv / 100, 'CE');
      if (bs) {
        ceDelta = bs.delta;
        ceGamma = bs.gamma;
        ceTheta = bs.thetaDaily;
        ceVega = bs.vegaPerPct;
        ceGreeksSource = 'BLACK_SCHOLES';
      }
    }

    let peGreeksSource: 'EXCHANGE' | 'BLACK_SCHOLES' | 'UNAVAILABLE' = 'UNAVAILABLE';
    let peDelta = r.peDelta ?? null;
    let peGamma = r.peGamma ?? null;
    let peTheta = r.peTheta ?? null;
    let peVega = r.peVega ?? null;

    if (peDelta !== null) {
      peGreeksSource = 'EXCHANGE';
    } else if (spotPrice && r.peIv && r.peIv > 0) {
      const bs = calculateBlackScholesGreeks(spotPrice, r.strikePrice, tYears, riskFreeRate, r.peIv / 100, 'PE');
      if (bs) {
        peDelta = bs.delta;
        peGamma = bs.gamma;
        peTheta = bs.thetaDaily;
        peVega = bs.vegaPerPct;
        peGreeksSource = 'BLACK_SCHOLES';
      }
    }

    return {
      ...r,
      ceOiChange,
      peOiChange,
      ceMoneyness,
      peMoneyness,
      ceDelta,
      ceGamma,
      ceTheta,
      ceVega,
      ceGreeksSource,
      peDelta,
      peGamma,
      peTheta,
      peVega,
      peGreeksSource,
    };
  });

  const pcrOi = totalCeOi > 0 ? Number((totalPeOi / totalCeOi).toFixed(4)) : null;
  const pcrVolume = totalCeVolume > 0 ? Number((totalPeVolume / totalCeVolume).toFixed(4)) : null;
  const avgCeIv = ceIvs.length > 0 ? Number((ceIvs.reduce((a, b) => a + b, 0) / ceIvs.length).toFixed(2)) : null;
  const avgPeIv = peIvs.length > 0 ? Number((peIvs.reduce((a, b) => a + b, 0) / peIvs.length).toFixed(2)) : null;
  const ivSkew = avgCeIv !== null && avgPeIv !== null ? Number((avgPeIv - avgCeIv).toFixed(2)) : null;
  const maxPainStrike = calculateMaxPain(sorted);

  return {
    ok: true,
    spotPrice,
    atmStrike,
    maxPainStrike,
    pcrOi,
    pcrVolume,
    totalCeOi,
    totalPeOi,
    totalCeOiChange,
    totalPeOiChange,
    totalCeVolume,
    totalPeVolume,
    avgCeIv,
    avgPeIv,
    ivSkew,
    highestCeOiStrike,
    highestPeOiStrike,
    enrichedRows,
  };
}
