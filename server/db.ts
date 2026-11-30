import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const DATA_DIR = process.env.VERCEL
  ? path.join(os.tmpdir(), 'af-intelligence-data')
  : path.resolve(process.cwd(), 'data');
const REPORTS_DIR = path.join(DATA_DIR, 'private_reports');
const DB_PATH = path.join(DATA_DIR, 'af_intelligence.db');

export function ensureDirectories(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
  if (!fs.existsSync(REPORTS_DIR)) {
    fs.mkdirSync(REPORTS_DIR, { recursive: true, mode: 0o700 });
  }
}

export function getReportsDir(): string {
  ensureDirectories();
  return REPORTS_DIR;
}

let dbInstance: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;
  ensureDirectories();
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  initializeSchema(db);
  seedReferenceData(db);
  dbInstance = db;
  return db;
}

export function createTestDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  initializeSchema(db);
  seedReferenceData(db);
  return db;
}

export function initializeSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      is_secret INTEGER NOT NULL DEFAULT 0,
      description TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS master_access_credentials (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      key_hash TEXT NOT NULL,
      algorithm TEXT NOT NULL DEFAULT 'argon2id',
      label TEXT NOT NULL DEFAULT 'Primary Master Key',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      rotated_at TEXT,
      revoked_at TEXT
    );

    CREATE TABLE IF NOT EXISTS access_sessions (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      credential_id INTEGER REFERENCES master_access_credentials(id) ON DELETE SET NULL,
      ip_address TEXT,
      user_agent TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
      expires_at TEXT NOT NULL,
      revoked_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_access_sessions_token_hash ON access_sessions(token_hash);
    CREATE INDEX IF NOT EXISTS idx_access_sessions_expires ON access_sessions(expires_at);

    CREATE TABLE IF NOT EXISTS instruments (
      instrument_key TEXT PRIMARY KEY,
      trading_symbol TEXT NOT NULL,
      name TEXT NOT NULL,
      exchange TEXT NOT NULL,
      segment TEXT NOT NULL,
      instrument_type TEXT NOT NULL,
      isin TEXT,
      sector TEXT,
      lot_size INTEGER DEFAULT 1,
      tick_size REAL DEFAULT 0.05,
      is_index INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_instruments_symbol ON instruments(trading_symbol);
    CREATE INDEX IF NOT EXISTS idx_instruments_exchange ON instruments(exchange);

    CREATE TABLE IF NOT EXISTS historical_candles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      instrument_key TEXT NOT NULL REFERENCES instruments(instrument_key) ON DELETE CASCADE,
      interval TEXT NOT NULL,
      candle_time TEXT NOT NULL,
      open REAL NOT NULL,
      high REAL NOT NULL,
      low REAL NOT NULL,
      close REAL NOT NULL,
      volume INTEGER NOT NULL DEFAULT 0,
      oi INTEGER DEFAULT 0,
      source TEXT NOT NULL,
      fetched_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(instrument_key, interval, candle_time)
    );
    CREATE INDEX IF NOT EXISTS idx_candles_lookup ON historical_candles(instrument_key, interval, candle_time DESC);

    CREATE TABLE IF NOT EXISTS market_snapshots (
      instrument_key TEXT PRIMARY KEY REFERENCES instruments(instrument_key) ON DELETE CASCADE,
      last_price REAL,
      prev_close REAL,
      open_price REAL,
      high_price REAL,
      low_price REAL,
      change_abs REAL,
      change_pct REAL,
      volume INTEGER,
      oi INTEGER,
      data_status TEXT NOT NULL DEFAULT 'UNAVAILABLE',
      source TEXT NOT NULL DEFAULT 'upstox',
      exchange_timestamp TEXT,
      fetched_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS options_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      underlying_key TEXT NOT NULL,
      expiry_date TEXT NOT NULL,
      strike_price REAL NOT NULL,
      spot_price REAL,
      ce_instrument_key TEXT,
      ce_ltp REAL,
      ce_oi INTEGER,
      ce_prev_oi INTEGER,
      ce_volume INTEGER,
      ce_iv REAL,
      ce_delta REAL,
      ce_gamma REAL,
      ce_theta REAL,
      ce_vega REAL,
      pe_instrument_key TEXT,
      pe_ltp REAL,
      pe_oi INTEGER,
      pe_prev_oi INTEGER,
      pe_volume INTEGER,
      pe_iv REAL,
      pe_delta REAL,
      pe_gamma REAL,
      pe_theta REAL,
      pe_vega REAL,
      source TEXT NOT NULL DEFAULT 'upstox',
      fetched_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(underlying_key, expiry_date, strike_price)
    );
    CREATE INDEX IF NOT EXISTS idx_options_lookup ON options_snapshots(underlying_key, expiry_date, strike_price);

    CREATE TABLE IF NOT EXISTS watchlists (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      category TEXT NOT NULL DEFAULT 'Core Equity',
      description TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS watchlist_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      watchlist_id INTEGER NOT NULL REFERENCES watchlists(id) ON DELETE CASCADE,
      instrument_key TEXT NOT NULL REFERENCES instruments(instrument_key) ON DELETE CASCADE,
      notes TEXT,
      added_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(watchlist_id, instrument_key)
    );

    CREATE TABLE IF NOT EXISTS portfolio_holdings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      instrument_key TEXT NOT NULL REFERENCES instruments(instrument_key) ON DELETE RESTRICT,
      quantity REAL NOT NULL CHECK(quantity > 0),
      avg_buy_price REAL NOT NULL CHECK(avg_buy_price >= 0),
      account_label TEXT NOT NULL DEFAULT 'Family Core',
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS research_sessions (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'General Research',
      instrument_key TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS research_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL REFERENCES research_sessions(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK(role IN ('user', 'assistant', 'system')),
      content TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS research_results (
      id TEXT PRIMARY KEY,
      session_id TEXT REFERENCES research_sessions(id) ON DELETE SET NULL,
      question TEXT NOT NULL,
      category TEXT NOT NULL,
      instrument_key TEXT,
      structured_json TEXT NOT NULL,
      worker_a_model TEXT,
      worker_b_model TEXT,
      synthesis_model TEXT,
      total_tokens INTEGER NOT NULL DEFAULT 0,
      needs_continuation INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS reports (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      format TEXT NOT NULL CHECK(format IN ('pdf', 'xlsx')),
      category TEXT NOT NULL,
      instrument_key TEXT,
      file_name TEXT NOT NULL,
      file_path TEXT NOT NULL,
      file_size_bytes INTEGER NOT NULL DEFAULT 0,
      research_result_id TEXT REFERENCES research_results(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_reports_created ON reports(created_at DESC);

    CREATE TABLE IF NOT EXISTS ai_usage (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      key_slot TEXT NOT NULL CHECK(key_slot IN ('key_1', 'key_2')),
      task_type TEXT NOT NULL,
      model TEXT NOT NULL,
      prompt_tokens INTEGER NOT NULL DEFAULT 0,
      completion_tokens INTEGER NOT NULL DEFAULT 0,
      max_tokens_requested INTEGER NOT NULL DEFAULT 2000,
      estimated_cost_usd REAL NOT NULL DEFAULT 0,
      latency_ms INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL CHECK(status IN ('success', 'error', 'timeout', 'rate_limited')),
      error_message TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_ai_usage_created ON ai_usage(created_at DESC);

    CREATE TABLE IF NOT EXISTS integration_status (
      service TEXT PRIMARY KEY,
      configured INTEGER NOT NULL DEFAULT 0,
      validated INTEGER NOT NULL DEFAULT 0,
      status_label TEXT NOT NULL DEFAULT 'Not Configured',
      last_checked_at TEXT,
      last_success_at TEXT,
      last_error TEXT,
      latency_ms INTEGER
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_type TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'info',
      ip_address TEXT,
      details TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
  `);
}

function seedReferenceData(db: DatabaseSync): void {
  const instruments = [
    // Major Indian Indices
    { key: 'NSE_INDEX|Nifty 50', sym: 'NIFTY 50', name: 'Nifty 50 Index', ex: 'NSE', seg: 'NSE_INDEX', type: 'INDEX', isin: null, sector: 'Benchmark Index', lot: 75, idx: 1 },
    { key: 'NSE_INDEX|Nifty Bank', sym: 'NIFTY BANK', name: 'Nifty Bank Index', ex: 'NSE', seg: 'NSE_INDEX', type: 'INDEX', isin: null, sector: 'Banking Index', lot: 30, idx: 1 },
    { key: 'NSE_INDEX|Nifty Fin Service', sym: 'FINNIFTY', name: 'Nifty Financial Services Index', ex: 'NSE', seg: 'NSE_INDEX', type: 'INDEX', isin: null, sector: 'Financials Index', lot: 65, idx: 1 },
    { key: 'NSE_INDEX|India VIX', sym: 'INDIA VIX', name: 'India Volatility Index', ex: 'NSE', seg: 'NSE_INDEX', type: 'INDEX', isin: null, sector: 'Volatility Index', lot: 1, idx: 1 },
    { key: 'BSE_INDEX|SENSEX', sym: 'SENSEX', name: 'S&P BSE Sensex Index', ex: 'BSE', seg: 'BSE_INDEX', type: 'INDEX', isin: null, sector: 'Benchmark Index', lot: 20, idx: 1 },
    // Major NSE Nifty 50 Equities (Reference Master Data only — no prices)
    { key: 'NSE_EQ|INE002A01018', sym: 'RELIANCE', name: 'Reliance Industries Limited', ex: 'NSE', seg: 'NSE_EQ', type: 'EQ', isin: 'INE002A01018', sector: 'Energy & Conglomerates', lot: 1, idx: 0 },
    { key: 'NSE_EQ|INE467B01029', sym: 'TCS', name: 'Tata Consultancy Services Limited', ex: 'NSE', seg: 'NSE_EQ', type: 'EQ', isin: 'INE467B01029', sector: 'Information Technology', lot: 1, idx: 0 },
    { key: 'NSE_EQ|INE040A01034', sym: 'HDFCBANK', name: 'HDFC Bank Limited', ex: 'NSE', seg: 'NSE_EQ', type: 'EQ', isin: 'INE040A01034', sector: 'Banking & Finance', lot: 1, idx: 0 },
    { key: 'NSE_EQ|INE009A01021', sym: 'INFY', name: 'Infosys Limited', ex: 'NSE', seg: 'NSE_EQ', type: 'EQ', isin: 'INE009A01021', sector: 'Information Technology', lot: 1, idx: 0 },
    { key: 'NSE_EQ|INE090A01021', sym: 'ICICIBANK', name: 'ICICI Bank Limited', ex: 'NSE', seg: 'NSE_EQ', type: 'EQ', isin: 'INE090A01021', sector: 'Banking & Finance', lot: 1, idx: 0 },
    { key: 'NSE_EQ|INE062A01020', sym: 'SBIN', name: 'State Bank of India', ex: 'NSE', seg: 'NSE_EQ', type: 'EQ', isin: 'INE062A01020', sector: 'Banking & Finance', lot: 1, idx: 0 },
    { key: 'NSE_EQ|INE397D01024', sym: 'BHARTIARTL', name: 'Bharti Airtel Limited', ex: 'NSE', seg: 'NSE_EQ', type: 'EQ', isin: 'INE397D01024', sector: 'Telecommunications', lot: 1, idx: 0 },
    { key: 'NSE_EQ|INE154A01025', sym: 'ITC', name: 'ITC Limited', ex: 'NSE', seg: 'NSE_EQ', type: 'EQ', isin: 'INE154A01025', sector: 'FMCG', lot: 1, idx: 0 },
    { key: 'NSE_EQ|INE018A01030', sym: 'LT', name: 'Larsen & Toubro Limited', ex: 'NSE', seg: 'NSE_EQ', type: 'EQ', isin: 'INE018A01030', sector: 'Infrastructure & Engineering', lot: 1, idx: 0 },
    { key: 'NSE_EQ|INE238A01034', sym: 'AXISBANK', name: 'Axis Bank Limited', ex: 'NSE', seg: 'NSE_EQ', type: 'EQ', isin: 'INE238A01034', sector: 'Banking & Finance', lot: 1, idx: 0 },
    { key: 'NSE_EQ|INE237A01028', sym: 'KOTAKBANK', name: 'Kotak Mahindra Bank Limited', ex: 'NSE', seg: 'NSE_EQ', type: 'EQ', isin: 'INE237A01028', sector: 'Banking & Finance', lot: 1, idx: 0 },
    { key: 'NSE_EQ|INE030A01027', sym: 'HINDUNILVR', name: 'Hindustan Unilever Limited', ex: 'NSE', seg: 'NSE_EQ', type: 'EQ', isin: 'INE030A01027', sector: 'FMCG', lot: 1, idx: 0 },
    { key: 'NSE_EQ|INE585B01010', sym: 'MARUTI', name: 'Maruti Suzuki India Limited', ex: 'NSE', seg: 'NSE_EQ', type: 'EQ', isin: 'INE585B01010', sector: 'Automobile', lot: 1, idx: 0 },
    { key: 'NSE_EQ|INE044A01036', sym: 'SUNPHARMA', name: 'Sun Pharmaceutical Industries Limited', ex: 'NSE', seg: 'NSE_EQ', type: 'EQ', isin: 'INE044A01036', sector: 'Pharmaceuticals', lot: 1, idx: 0 },
    { key: 'NSE_EQ|INE296A01024', sym: 'BAJFINANCE', name: 'Bajaj Finance Limited', ex: 'NSE', seg: 'NSE_EQ', type: 'EQ', isin: 'INE296A01024', sector: 'Financial Services', lot: 1, idx: 0 },
    { key: 'NSE_EQ|INE081A01020', sym: 'TATASTEEL', name: 'Tata Steel Limited', ex: 'NSE', seg: 'NSE_EQ', type: 'EQ', isin: 'INE081A01020', sector: 'Metals & Mining', lot: 1, idx: 0 },
    { key: 'NSE_EQ|INE752E01010', sym: 'POWERGRID', name: 'Power Grid Corporation of India Limited', ex: 'NSE', seg: 'NSE_EQ', type: 'EQ', isin: 'INE752E01010', sector: 'Utilities', lot: 1, idx: 0 },
    { key: 'NSE_EQ|INE733E01010', sym: 'NTPC', name: 'NTPC Limited', ex: 'NSE', seg: 'NSE_EQ', type: 'EQ', isin: 'INE733E01010', sector: 'Utilities', lot: 1, idx: 0 },
    { key: 'NSE_EQ|INE481G01011', sym: 'ULTRACEMCO', name: 'UltraTech Cement Limited', ex: 'NSE', seg: 'NSE_EQ', type: 'EQ', isin: 'INE481G01011', sector: 'Materials', lot: 1, idx: 0 },
    { key: 'NSE_EQ|INE280A01028', sym: 'TITAN', name: 'Titan Company Limited', ex: 'NSE', seg: 'NSE_EQ', type: 'EQ', isin: 'INE280A01028', sector: 'Consumer Discretionary', lot: 1, idx: 0 },
    { key: 'NSE_EQ|INE095A01012', sym: 'INDUSINDBK', name: 'IndusInd Bank Limited', ex: 'NSE', seg: 'NSE_EQ', type: 'EQ', isin: 'INE095A01012', sector: 'Banking & Finance', lot: 1, idx: 0 },
    { key: 'NSE_EQ|INE028A01039', sym: 'BANKBARODA', name: 'Bank of Baroda', ex: 'NSE', seg: 'NSE_EQ', type: 'EQ', isin: 'INE028A01039', sector: 'Banking & Finance', lot: 1, idx: 0 },
    { key: 'NSE_EQ|INE160A01022', sym: 'PNB', name: 'Punjab National Bank', ex: 'NSE', seg: 'NSE_EQ', type: 'EQ', isin: 'INE160A01022', sector: 'Banking & Finance', lot: 1, idx: 0 },
    { key: 'NSE_EQ|INE171A01029', sym: 'FEDERALBNK', name: 'The Federal Bank Limited', ex: 'NSE', seg: 'NSE_EQ', type: 'EQ', isin: 'INE171A01029', sector: 'Banking & Finance', lot: 1, idx: 0 },
    { key: 'NSE_EQ|INE092T01019', sym: 'IDFCFIRSTB', name: 'IDFC First Bank Limited', ex: 'NSE', seg: 'NSE_EQ', type: 'EQ', isin: 'INE092T01019', sector: 'Banking & Finance', lot: 1, idx: 0 },
    { key: 'NSE_EQ|INE949L01017', sym: 'AUBANK', name: 'AU Small Finance Bank Limited', ex: 'NSE', seg: 'NSE_EQ', type: 'EQ', isin: 'INE949L01017', sector: 'Banking & Finance', lot: 1, idx: 0 },
    { key: 'NSE_EQ|INE476A01022', sym: 'CANBK', name: 'Canara Bank', ex: 'NSE', seg: 'NSE_EQ', type: 'EQ', isin: 'INE476A01022', sector: 'Banking & Finance', lot: 1, idx: 0 },
  ];

  const stmt = db.prepare(`
    INSERT OR IGNORE INTO instruments (
      instrument_key, trading_symbol, name, exchange, segment, instrument_type, isin, sector, lot_size, is_index
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const item of instruments) {
    stmt.run(item.key, item.sym, item.name, item.ex, item.seg, item.type, item.isin, item.sector, item.lot, item.idx);
  }

  // Default watchlists (structure only)
  db.prepare(`INSERT OR IGNORE INTO watchlists (id, name, category, description) VALUES (1, 'Nifty Core Benchmarks', 'Indices', 'Primary Indian equity benchmarks and volatility index')`).run();
  db.prepare(`INSERT OR IGNORE INTO watchlists (id, name, category, description) VALUES (2, 'Large-Cap Core', 'Bluechip Equity', 'Key Nifty 50 institutional tracking list')`).run();

  const defaultItems = [
    [1, 'NSE_INDEX|Nifty 50'],
    [1, 'NSE_INDEX|Nifty Bank'],
    [1, 'NSE_INDEX|Nifty Fin Service'],
    [1, 'BSE_INDEX|SENSEX'],
    [2, 'NSE_EQ|INE002A01018'],
    [2, 'NSE_EQ|INE467B01029'],
    [2, 'NSE_EQ|INE040A01034'],
    [2, 'NSE_EQ|INE009A01021'],
  ];
  const wlStmt = db.prepare(`INSERT OR IGNORE INTO watchlist_items (watchlist_id, instrument_key) VALUES (?, ?)`);
  for (const [wlId, key] of defaultItems) {
    wlStmt.run(wlId, key);
  }

  // Default model registry & system settings
  const defaultSettings = [
    ['openrouter_auto_select_mode', 'task_aware', 0, 'Model auto-selection strategy: task_aware, openrouter_auto, or manual'],
    ['openrouter_model_simple', process.env.OPENROUTER_MODEL_SIMPLE || 'openai/gpt-4o-mini', 0, 'Economical model for simple extraction and formatting'],
    ['openrouter_model_interpret', process.env.OPENROUTER_MODEL_INTERPRET || 'anthropic/claude-3.5-sonnet', 0, 'Reasoning model for financial and technical interpretation'],
    ['openrouter_model_complex', process.env.OPENROUTER_MODEL_COMPLEX || 'deepseek/deepseek-r1', 0, 'Advanced reasoning model for deep multi-factor research'],
    ['openrouter_model_synthesis', process.env.OPENROUTER_MODEL_SYNTHESIS || 'anthropic/claude-3.5-sonnet', 0, 'Cross-validation model for final synthesis worker'],
    ['ai_max_output_tokens', '2000', 0, 'Strict server-side maximum output token ceiling per OpenRouter request'],
    ['risk_free_rate_annual', '0.068', 0, 'Annualized Indian 91-day T-Bill risk-free rate assumption (6.80%)'],
    ['cache_ttl_quotes_sec', '60', 0, 'Market quote cache freshness TTL in seconds'],
    ['cache_ttl_candles_sec', '900', 0, 'Historical candle cache freshness TTL in seconds'],
  ];
  const setStmt = db.prepare(`INSERT OR IGNORE INTO system_settings (key, value, is_secret, description) VALUES (?, ?, ?, ?)`);
  for (const [k, v, s, d] of defaultSettings) {
    setStmt.run(k, v, s, d);
  }

  // Integration status rows
  const services = ['upstox', 'openrouter_key_1', 'openrouter_key_2'];
  const intStmt = db.prepare(`INSERT OR IGNORE INTO integration_status (service, configured, validated, status_label) VALUES (?, 0, 0, 'Not Configured')`);
  for (const svc of services) {
    intStmt.run(svc);
  }
}
