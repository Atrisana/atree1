import type { DatabaseSync } from 'node:sqlite';
import { decryptRuntimeSecret, encryptRuntimeSecret } from '../security.ts';
import type { CandleInput } from '../analytics/indicators.ts';
import type { OptionChainRowInput } from '../analytics/options.ts';

const UPSTOX_BASE_URL = 'https://api.upstox.com';
const REQUEST_TIMEOUT_MS = 12000;

export type DataStatus = 'LIVE' | 'DELAYED' | 'CACHED' | 'UNAVAILABLE';

export interface UpstoxQuoteResult {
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

export function getUpstoxToken(db: DatabaseSync): string | null {
  const envToken = process.env.UPSTOX_ACCESS_TOKEN?.trim();
  if (envToken && envToken.length > 0) return envToken;

  const row = db.prepare(`SELECT value FROM system_settings WHERE key = 'upstox_access_token'`).get() as
    | { value: string }
    | undefined;
  if (!row?.value) return null;
  return decryptRuntimeSecret(row.value);
}

export function setUpstoxToken(db: DatabaseSync, token: string | null): void {
  if (!token || token.trim().length === 0) {
    db.prepare(`DELETE FROM system_settings WHERE key = 'upstox_access_token'`).run();
    db.prepare(
      `UPDATE integration_status SET configured = 0, validated = 0, status_label = 'Not Configured', last_error = NULL WHERE service = 'upstox'`
    ).run();
    return;
  }
  const encrypted = encryptRuntimeSecret(token.trim());
  db.prepare(`
    INSERT INTO system_settings (key, value, is_secret, description, updated_at)
    VALUES ('upstox_access_token', ?, 1, 'Encrypted Upstox read-only bearer token', datetime('now'))
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')
  `).run(encrypted);
  db.prepare(
    `UPDATE integration_status SET configured = 1, validated = 0, status_label = 'Configured (Pending Validation)' WHERE service = 'upstox'`
  ).run();
}

export function isUpstoxConfigured(db: DatabaseSync): boolean {
  return Boolean(getUpstoxToken(db));
}

async function upstoxFetchJson(
  token: string,
  endpointPath: string,
  retries = 2
): Promise<{ ok: boolean; status: number; data?: any; error?: string; latencyMs: number }> {
  const url = `${UPSTOX_BASE_URL}${endpointPath}`;
  const start = Date.now();

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const resp = await fetch(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      const latencyMs = Date.now() - start;

      if (resp.status === 429 || resp.status >= 500) {
        if (attempt < retries) {
          await new Promise((r) => setTimeout(r, 350 * Math.pow(2, attempt)));
          continue;
        }
      }

      const json = await resp.json().catch(() => null);
      if (!resp.ok) {
        const msg =
          json?.errors?.[0]?.message ||
          json?.message ||
          (resp.status === 401 ? 'Upstox token expired or unauthorized (401).' : `Upstox API error (${resp.status})`);
        return { ok: false, status: resp.status, error: msg, latencyMs };
      }

      return { ok: true, status: resp.status, data: json, latencyMs };
    } catch (err: any) {
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 300 * Math.pow(2, attempt)));
        continue;
      }
      return {
        ok: false,
        status: 0,
        error: err?.name === 'TimeoutError' ? 'Upstox API request timed out.' : 'Network error connecting to Upstox API.',
        latencyMs: Date.now() - start,
      };
    }
  }
  return { ok: false, status: 0, error: 'Upstox request exhausted retries.', latencyMs: Date.now() - start };
}

export async function validateUpstoxConnection(db: DatabaseSync): Promise<{
  configured: boolean;
  validated: boolean;
  statusLabel: string;
  latencyMs?: number;
  error?: string;
  exchanges?: string[];
}> {
  const token = getUpstoxToken(db);
  const now = new Date().toISOString();
  if (!token) {
    db.prepare(
      `UPDATE integration_status SET configured = 0, validated = 0, status_label = 'Not Configured', last_checked_at = ?, last_error = NULL WHERE service = 'upstox'`
    ).run(now);
    return { configured: false, validated: false, statusLabel: 'Not Configured' };
  }

  const res = await upstoxFetchJson(token, '/v2/user/profile', 1);
  if (res.ok && res.data?.status === 'success') {
    db.prepare(`
      UPDATE integration_status
      SET configured = 1, validated = 1, status_label = 'Connected (Read-Only)', last_checked_at = ?, last_success_at = ?, last_error = NULL, latency_ms = ?
      WHERE service = 'upstox'
    `).run(now, now, res.latencyMs);
    return {
      configured: true,
      validated: true,
      statusLabel: 'Connected (Read-Only)',
      latencyMs: res.latencyMs,
      exchanges: Array.isArray(res.data?.data?.exchanges) ? res.data.data.exchanges : [],
    };
  }

  const label = res.status === 401 ? 'Token Expired / Invalid' : 'Validation Error';
  db.prepare(`
    UPDATE integration_status
    SET configured = 1, validated = 0, status_label = ?, last_checked_at = ?, last_error = ?, latency_ms = ?
    WHERE service = 'upstox'
  `).run(label, now, res.error || 'Unknown error', res.latencyMs);

  return {
    configured: true,
    validated: false,
    statusLabel: label,
    latencyMs: res.latencyMs,
    error: res.error,
  };
}

export function parseUpstoxQuotePayload(payload: any, requestedKeys: string[]): UpstoxQuoteResult[] {
  const dataObj = payload?.data || {};
  const now = new Date().toISOString();
  const entries = Object.entries(dataObj) as Array<[string, any]>;

  return requestedKeys.map((key) => {
    // Upstox response keys may transform '|' to ':' (e.g. NSE_EQ:RELIANCE or instrument_token match)
    let matched: any = dataObj[key];
    if (!matched) {
      const colonKey = key.replace('|', ':');
      matched = dataObj[colonKey];
    }
    if (!matched) {
      const found = entries.find(([, val]) => val?.instrument_token === key);
      matched = found?.[1];
    }

    if (!matched || typeof matched.last_price !== 'number') {
      return {
        instrumentKey: key,
        lastPrice: null,
        prevClose: null,
        openPrice: null,
        highPrice: null,
        lowPrice: null,
        changeAbs: null,
        changePct: null,
        volume: null,
        oi: null,
        dataStatus: 'UNAVAILABLE' as DataStatus,
        source: 'upstox',
        exchangeTimestamp: null,
        fetchedAt: now,
      };
    }

    const ohlc = matched.ohlc || {};
    const lastPrice = Number(matched.last_price);
    const prevClose = typeof ohlc.close === 'number' ? Number(ohlc.close) : null;
    const netChange =
      typeof matched.net_change === 'number'
        ? Number(matched.net_change)
        : prevClose !== null
          ? Number((lastPrice - prevClose).toFixed(2))
          : null;
    const changePct =
      prevClose !== null && prevClose > 0 && netChange !== null
        ? Number(((netChange / prevClose) * 100).toFixed(2))
        : null;

    return {
      instrumentKey: key,
      lastPrice,
      prevClose,
      openPrice: typeof ohlc.open === 'number' ? Number(ohlc.open) : null,
      highPrice: typeof ohlc.high === 'number' ? Number(ohlc.high) : null,
      lowPrice: typeof ohlc.low === 'number' ? Number(ohlc.low) : null,
      changeAbs: netChange,
      changePct,
      volume: typeof matched.volume === 'number' ? matched.volume : null,
      oi: typeof matched.oi === 'number' ? matched.oi : null,
      dataStatus: 'LIVE' as DataStatus,
      source: 'upstox_v2_quotes',
      exchangeTimestamp: matched.timestamp || null,
      fetchedAt: now,
    };
  });
}

export async function fetchAndCacheMarketQuotes(
  db: DatabaseSync,
  instrumentKeys: string[]
): Promise<{ quotes: UpstoxQuoteResult[]; error?: string }> {
  if (instrumentKeys.length === 0) return { quotes: [] };
  const token = getUpstoxToken(db);

  if (!token) {
    return {
      quotes: getCachedQuotes(db, instrumentKeys),
      error: 'Upstox access token is not configured.',
    };
  }

  const encoded = encodeURIComponent(instrumentKeys.join(','));
  const res = await upstoxFetchJson(token, `/v2/market-quote/quotes?instrument_key=${encoded}`, 2);

  if (!res.ok) {
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE integration_status SET validated = ?, status_label = ?, last_checked_at = ?, last_error = ?, latency_ms = ? WHERE service = 'upstox'`
    ).run(res.status === 401 ? 0 : 1, res.status === 401 ? 'Token Expired / Invalid' : 'Request Failed', now, res.error || 'Failed', res.latencyMs);

    return {
      quotes: getCachedQuotes(db, instrumentKeys),
      error: res.error,
    };
  }

  const parsed = parseUpstoxQuotePayload(res.data, instrumentKeys);
  const upsert = db.prepare(`
    INSERT INTO market_snapshots (
      instrument_key, last_price, prev_close, open_price, high_price, low_price,
      change_abs, change_pct, volume, oi, data_status, source, exchange_timestamp, fetched_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(instrument_key) DO UPDATE SET
      last_price = excluded.last_price,
      prev_close = excluded.prev_close,
      open_price = excluded.open_price,
      high_price = excluded.high_price,
      low_price = excluded.low_price,
      change_abs = excluded.change_abs,
      change_pct = excluded.change_pct,
      volume = excluded.volume,
      oi = excluded.oi,
      data_status = excluded.data_status,
      source = excluded.source,
      exchange_timestamp = excluded.exchange_timestamp,
      fetched_at = excluded.fetched_at
  `);

  for (const q of parsed) {
    if (q.dataStatus !== 'UNAVAILABLE') {
      upsert.run(
        q.instrumentKey,
        q.lastPrice,
        q.prevClose,
        q.openPrice,
        q.highPrice,
        q.lowPrice,
        q.changeAbs,
        q.changePct,
        q.volume,
        q.oi,
        'LIVE',
        q.source,
        q.exchangeTimestamp,
        q.fetchedAt
      );
    }
  }

  const now = new Date().toISOString();
  db.prepare(`
    UPDATE integration_status
    SET configured = 1, validated = 1, status_label = 'Connected (Read-Only)', last_checked_at = ?, last_success_at = ?, last_error = NULL, latency_ms = ?
    WHERE service = 'upstox'
  `).run(now, now, res.latencyMs);

  return { quotes: parsed };
}

export function getCachedQuotes(db: DatabaseSync, instrumentKeys: string[]): UpstoxQuoteResult[] {
  const ttlRow = db.prepare(`SELECT value FROM system_settings WHERE key = 'cache_ttl_quotes_sec'`).get() as
    | { value: string }
    | undefined;
  const ttlSec = Number(ttlRow?.value || 60);

  return instrumentKeys.map((key) => {
    const row = db.prepare(`SELECT * FROM market_snapshots WHERE instrument_key = ?`).get(key) as any;
    if (!row || row.last_price === null) {
      return {
        instrumentKey: key,
        lastPrice: null,
        prevClose: null,
        openPrice: null,
        highPrice: null,
        lowPrice: null,
        changeAbs: null,
        changePct: null,
        volume: null,
        oi: null,
        dataStatus: 'UNAVAILABLE' as DataStatus,
        source: 'none',
        exchangeTimestamp: null,
        fetchedAt: new Date().toISOString(),
      };
    }

    const ageSec = (Date.now() - new Date(row.fetched_at).getTime()) / 1000;
    const status: DataStatus = ageSec <= ttlSec ? 'CACHED' : 'DELAYED';
    return {
      instrumentKey: row.instrument_key,
      lastPrice: row.last_price,
      prevClose: row.prev_close,
      openPrice: row.open_price,
      highPrice: row.high_price,
      lowPrice: row.low_price,
      changeAbs: row.change_abs,
      changePct: row.change_pct,
      volume: row.volume,
      oi: row.oi,
      dataStatus: status,
      source: `${row.source} (cached)`,
      exchangeTimestamp: row.exchange_timestamp,
      fetchedAt: row.fetched_at,
    };
  });
}

function mapIntervalToUpstoxV3(interval: string): { unit: string; step: number } {
  switch (interval) {
    case '1m':
    case '1minute':
      return { unit: 'minutes', step: 1 };
    case '5m':
    case '5minute':
      return { unit: 'minutes', step: 5 };
    case '15m':
    case '15minute':
      return { unit: 'minutes', step: 15 };
    case '30m':
    case '30minute':
      return { unit: 'minutes', step: 30 };
    case '1h':
    case '60minute':
      return { unit: 'hours', step: 1 };
    case '1w':
    case 'week':
      return { unit: 'weeks', step: 1 };
    case '1mo':
    case 'month':
      return { unit: 'months', step: 1 };
    case '1d':
    case 'day':
    default:
      return { unit: 'days', step: 1 };
  }
}

export function parseUpstoxCandlesPayload(payload: any): CandleInput[] {
  const rawList = payload?.data?.candles;
  if (!Array.isArray(rawList)) return [];
  return rawList
    .filter((c: any) => Array.isArray(c) && c.length >= 6)
    .map((c: any) => ({
      time: String(c[0]).slice(0, 10),
      open: Number(c[1]),
      high: Number(c[2]),
      low: Number(c[3]),
      close: Number(c[4]),
      volume: Number(c[5]) || 0,
    }))
    .sort((a, b) => a.time.localeCompare(b.time));
}

export async function fetchAndCacheHistoricalCandles(
  db: DatabaseSync,
  instrumentKey: string,
  interval: string,
  fromDate: string,
  toDate: string
): Promise<{ candles: CandleInput[]; dataStatus: DataStatus; source: string; error?: string }> {
  const token = getUpstoxToken(db);
  if (token) {
    const { unit, step } = mapIntervalToUpstoxV3(interval);
    const encKey = encodeURIComponent(instrumentKey);
    const endpoint = `/v3/historical-candle/${encKey}/${unit}/${step}/${encodeURIComponent(toDate)}/${encodeURIComponent(fromDate)}`;
    const res = await upstoxFetchJson(token, endpoint, 2);

    if (res.ok && res.data?.status === 'success') {
      const candles = parseUpstoxCandlesPayload(res.data);
      const insert = db.prepare(`
        INSERT INTO historical_candles (instrument_key, interval, candle_time, open, high, low, close, volume, source, fetched_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'upstox_v3_historical', ?)
        ON CONFLICT(instrument_key, interval, candle_time) DO UPDATE SET
          open = excluded.open,
          high = excluded.high,
          low = excluded.low,
          close = excluded.close,
          volume = excluded.volume,
          source = excluded.source,
          fetched_at = excluded.fetched_at
      `);
      const now = new Date().toISOString();
      for (const c of candles) {
        insert.run(instrumentKey, interval, c.time, c.open, c.high, c.low, c.close, c.volume, now);
      }
      return { candles, dataStatus: 'LIVE', source: 'upstox_v3_historical' };
    }

    // Fallback to cached DB candles if Upstox call fails
    const cached = getCachedCandles(db, instrumentKey, interval, fromDate, toDate);
    if (cached.length > 0) {
      return {
        candles: cached,
        dataStatus: 'CACHED',
        source: 'database_cache',
        error: res.error,
      };
    }
    return { candles: [], dataStatus: 'UNAVAILABLE', source: 'upstox', error: res.error };
  }

  const cached = getCachedCandles(db, instrumentKey, interval, fromDate, toDate);
  if (cached.length > 0) {
    return { candles: cached, dataStatus: 'CACHED', source: 'imported_or_cached' };
  }
  return {
    candles: [],
    dataStatus: 'UNAVAILABLE',
    source: 'none',
    error: 'Upstox token not configured and no cached/imported candles found for this instrument.',
  };
}

export function getCachedCandles(
  db: DatabaseSync,
  instrumentKey: string,
  interval: string,
  fromDate?: string,
  toDate?: string
): CandleInput[] {
  let sql = `SELECT candle_time as time, open, high, low, close, volume FROM historical_candles WHERE instrument_key = ? AND interval = ?`;
  const params: Array<string> = [instrumentKey, interval];
  if (fromDate) {
    sql += ` AND candle_time >= ?`;
    params.push(fromDate);
  }
  if (toDate) {
    sql += ` AND candle_time <= ?`;
    params.push(toDate);
  }
  sql += ` ORDER BY candle_time ASC`;
  return db.prepare(sql).all(...params) as unknown as CandleInput[];
}

export function parseUpstoxOptionChainPayload(payload: any): {
  spotPrice: number | null;
  expiry: string | null;
  rows: OptionChainRowInput[];
} {
  const list = payload?.data;
  if (!Array.isArray(list) || list.length === 0) {
    return { spotPrice: null, expiry: null, rows: [] };
  }
  const spotPrice = typeof list[0]?.underlying_spot_price === 'number' ? list[0].underlying_spot_price : null;
  const expiry = list[0]?.expiry ? String(list[0].expiry) : null;

  const rows: OptionChainRowInput[] = list.map((item: any) => {
    const call = item.call_options || {};
    const put = item.put_options || {};
    const callMd = call.market_data || {};
    const putMd = put.market_data || {};
    const callGreeks = call.option_greeks || {};
    const putGreeks = put.option_greeks || {};

    return {
      strikePrice: Number(item.strike_price),
      ceLtp: typeof callMd.ltp === 'number' ? callMd.ltp : null,
      ceOi: typeof callMd.oi === 'number' ? callMd.oi : null,
      cePrevOi: typeof callMd.prev_oi === 'number' ? callMd.prev_oi : null,
      ceVolume: typeof callMd.volume === 'number' ? callMd.volume : null,
      ceIv: typeof callGreeks.iv === 'number' ? callGreeks.iv : null,
      ceDelta: typeof callGreeks.delta === 'number' ? callGreeks.delta : null,
      ceGamma: typeof callGreeks.gamma === 'number' ? callGreeks.gamma : null,
      ceTheta: typeof callGreeks.theta === 'number' ? callGreeks.theta : null,
      ceVega: typeof callGreeks.vega === 'number' ? callGreeks.vega : null,
      peLtp: typeof putMd.ltp === 'number' ? putMd.ltp : null,
      peOi: typeof putMd.oi === 'number' ? putMd.oi : null,
      pePrevOi: typeof putMd.prev_oi === 'number' ? putMd.prev_oi : null,
      peVolume: typeof putMd.volume === 'number' ? putMd.volume : null,
      peIv: typeof putGreeks.iv === 'number' ? putGreeks.iv : null,
      peDelta: typeof putGreeks.delta === 'number' ? putGreeks.delta : null,
      peGamma: typeof putGreeks.gamma === 'number' ? putGreeks.gamma : null,
      peTheta: typeof putGreeks.theta === 'number' ? putGreeks.theta : null,
      peVega: typeof putGreeks.vega === 'number' ? putGreeks.vega : null,
    };
  });

  return { spotPrice, expiry, rows };
}

export async function fetchOptionChainFromUpstox(
  db: DatabaseSync,
  underlyingKey: string,
  expiryDate?: string
): Promise<{
  spotPrice: number | null;
  expiry: string | null;
  availableExpiries: string[];
  rows: OptionChainRowInput[];
  dataStatus: DataStatus;
  source: string;
  error?: string;
}> {
  const token = getUpstoxToken(db);
  if (!token) {
    return {
      spotPrice: null,
      expiry: expiryDate || null,
      availableExpiries: [],
      rows: [],
      dataStatus: 'UNAVAILABLE',
      source: 'none',
      error: 'Upstox access token is not configured. Configure token in Administration to retrieve live option chains.',
    };
  }

  // First fetch contracts to discover expiries if needed
  const contractsRes = await upstoxFetchJson(
    token,
    `/v2/option/contract?instrument_key=${encodeURIComponent(underlyingKey)}`,
    1
  );
  const expiriesSet = new Set<string>();
  if (contractsRes.ok && Array.isArray(contractsRes.data?.data)) {
    for (const c of contractsRes.data.data) {
      if (c.expiry) expiriesSet.add(String(c.expiry));
    }
  }
  const availableExpiries = Array.from(expiriesSet).sort();
  const targetExpiry = expiryDate || availableExpiries[0];

  if (!targetExpiry) {
    return {
      spotPrice: null,
      expiry: null,
      availableExpiries: [],
      rows: [],
      dataStatus: 'UNAVAILABLE',
      source: 'upstox',
      error: contractsRes.error || 'No option contracts or expiries returned for this underlying.',
    };
  }

  const chainRes = await upstoxFetchJson(
    token,
    `/v2/option/chain?instrument_key=${encodeURIComponent(underlyingKey)}&expiry_date=${encodeURIComponent(targetExpiry)}`,
    2
  );

  if (!chainRes.ok) {
    return {
      spotPrice: null,
      expiry: targetExpiry,
      availableExpiries,
      rows: [],
      dataStatus: 'UNAVAILABLE',
      source: 'upstox',
      error: chainRes.error,
    };
  }

  const parsed = parseUpstoxOptionChainPayload(chainRes.data);
  return {
    spotPrice: parsed.spotPrice,
    expiry: parsed.expiry || targetExpiry,
    availableExpiries,
    rows: parsed.rows,
    dataStatus: 'LIVE',
    source: 'upstox_v2_option_chain',
  };
}
