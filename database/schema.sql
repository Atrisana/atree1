-- AF Intelligence — Supabase PostgreSQL Production Schema
-- 17 Core Tables with Primary Keys, Foreign Keys, Unique Constraints, and Indexes

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS system_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    is_secret BOOLEAN NOT NULL DEFAULT FALSE,
    description TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS master_access_credentials (
    id BIGSERIAL PRIMARY KEY,
    key_hash TEXT NOT NULL,
    algorithm TEXT NOT NULL DEFAULT 'argon2id',
    label TEXT NOT NULL DEFAULT 'Primary Master Key',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    rotated_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS access_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    token_hash TEXT NOT NULL UNIQUE,
    credential_id BIGINT REFERENCES master_access_credentials(id) ON DELETE SET NULL,
    ip_address TEXT,
    user_agent TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ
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
    lot_size INTEGER NOT NULL DEFAULT 1,
    tick_size NUMERIC(10, 4) NOT NULL DEFAULT 0.05,
    is_index BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_instruments_symbol ON instruments(trading_symbol);
CREATE INDEX IF NOT EXISTS idx_instruments_exchange ON instruments(exchange);

CREATE TABLE IF NOT EXISTS historical_candles (
    id BIGSERIAL PRIMARY KEY,
    instrument_key TEXT NOT NULL REFERENCES instruments(instrument_key) ON DELETE CASCADE,
    interval TEXT NOT NULL,
    candle_time TIMESTAMPTZ NOT NULL,
    open NUMERIC(18, 4) NOT NULL,
    high NUMERIC(18, 4) NOT NULL,
    low NUMERIC(18, 4) NOT NULL,
    close NUMERIC(18, 4) NOT NULL,
    volume BIGINT NOT NULL DEFAULT 0,
    oi BIGINT DEFAULT 0,
    source TEXT NOT NULL,
    fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(instrument_key, interval, candle_time)
);
CREATE INDEX IF NOT EXISTS idx_candles_lookup ON historical_candles(instrument_key, interval, candle_time DESC);

CREATE TABLE IF NOT EXISTS market_snapshots (
    instrument_key TEXT PRIMARY KEY REFERENCES instruments(instrument_key) ON DELETE CASCADE,
    last_price NUMERIC(18, 4),
    prev_close NUMERIC(18, 4),
    open_price NUMERIC(18, 4),
    high_price NUMERIC(18, 4),
    low_price NUMERIC(18, 4),
    change_abs NUMERIC(18, 4),
    change_pct NUMERIC(10, 4),
    volume BIGINT,
    oi BIGINT,
    data_status TEXT NOT NULL DEFAULT 'UNAVAILABLE',
    source TEXT NOT NULL DEFAULT 'upstox',
    exchange_timestamp TIMESTAMPTZ,
    fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS options_snapshots (
    id BIGSERIAL PRIMARY KEY,
    underlying_key TEXT NOT NULL REFERENCES instruments(instrument_key) ON DELETE CASCADE,
    expiry_date DATE NOT NULL,
    strike_price NUMERIC(18, 4) NOT NULL,
    spot_price NUMERIC(18, 4),
    ce_instrument_key TEXT,
    ce_ltp NUMERIC(18, 4),
    ce_oi BIGINT,
    ce_prev_oi BIGINT,
    ce_volume BIGINT,
    ce_iv NUMERIC(10, 4),
    ce_delta NUMERIC(10, 6),
    ce_gamma NUMERIC(10, 6),
    ce_theta NUMERIC(10, 4),
    ce_vega NUMERIC(10, 4),
    pe_instrument_key TEXT,
    pe_ltp NUMERIC(18, 4),
    pe_oi BIGINT,
    pe_prev_oi BIGINT,
    pe_volume BIGINT,
    pe_iv NUMERIC(10, 4),
    pe_delta NUMERIC(10, 6),
    pe_gamma NUMERIC(10, 6),
    pe_theta NUMERIC(10, 4),
    pe_vega NUMERIC(10, 4),
    source TEXT NOT NULL DEFAULT 'upstox',
    fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(underlying_key, expiry_date, strike_price)
);
CREATE INDEX IF NOT EXISTS idx_options_lookup ON options_snapshots(underlying_key, expiry_date, strike_price);

CREATE TABLE IF NOT EXISTS watchlists (
    id BIGSERIAL PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    category TEXT NOT NULL DEFAULT 'Core Equity',
    description TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS watchlist_items (
    id BIGSERIAL PRIMARY KEY,
    watchlist_id BIGINT NOT NULL REFERENCES watchlists(id) ON DELETE CASCADE,
    instrument_key TEXT NOT NULL REFERENCES instruments(instrument_key) ON DELETE CASCADE,
    notes TEXT,
    added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(watchlist_id, instrument_key)
);

CREATE TABLE IF NOT EXISTS portfolio_holdings (
    id BIGSERIAL PRIMARY KEY,
    instrument_key TEXT NOT NULL REFERENCES instruments(instrument_key) ON DELETE RESTRICT,
    quantity NUMERIC(18, 4) NOT NULL CHECK (quantity > 0),
    avg_buy_price NUMERIC(18, 4) NOT NULL CHECK (avg_buy_price >= 0),
    account_label TEXT NOT NULL DEFAULT 'Family Core',
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS research_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'General Research',
    instrument_key TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS research_messages (
    id BIGSERIAL PRIMARY KEY,
    session_id UUID NOT NULL REFERENCES research_sessions(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
    content TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS research_results (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id UUID REFERENCES research_sessions(id) ON DELETE SET NULL,
    question TEXT NOT NULL,
    category TEXT NOT NULL,
    instrument_key TEXT,
    structured_json JSONB NOT NULL,
    worker_a_model TEXT,
    worker_b_model TEXT,
    synthesis_model TEXT,
    total_tokens INTEGER NOT NULL DEFAULT 0,
    needs_continuation BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title TEXT NOT NULL,
    format TEXT NOT NULL CHECK (format IN ('pdf', 'xlsx')),
    category TEXT NOT NULL,
    instrument_key TEXT,
    file_name TEXT NOT NULL,
    storage_object_path TEXT NOT NULL,
    file_size_bytes BIGINT NOT NULL DEFAULT 0,
    research_result_id UUID REFERENCES research_results(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_reports_created ON reports(created_at DESC);

CREATE TABLE IF NOT EXISTS ai_usage (
    id BIGSERIAL PRIMARY KEY,
    key_slot TEXT NOT NULL CHECK (key_slot IN ('key_1', 'key_2')),
    task_type TEXT NOT NULL,
    model TEXT NOT NULL,
    prompt_tokens INTEGER NOT NULL DEFAULT 0,
    completion_tokens INTEGER NOT NULL DEFAULT 0,
    max_tokens_requested INTEGER NOT NULL DEFAULT 2000,
    estimated_cost_usd NUMERIC(12, 6) NOT NULL DEFAULT 0,
    latency_ms INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL CHECK (status IN ('success', 'error', 'timeout', 'rate_limited')),
    error_message TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ai_usage_created ON ai_usage(created_at DESC);

CREATE TABLE IF NOT EXISTS integration_status (
    service TEXT PRIMARY KEY,
    configured BOOLEAN NOT NULL DEFAULT FALSE,
    validated BOOLEAN NOT NULL DEFAULT FALSE,
    status_label TEXT NOT NULL DEFAULT 'Not Configured',
    last_checked_at TIMESTAMPTZ,
    last_success_at TIMESTAMPTZ,
    last_error TEXT,
    latency_ms INTEGER
);

CREATE TABLE IF NOT EXISTS audit_logs (
    id BIGSERIAL PRIMARY KEY,
    event_type TEXT NOT NULL,
    severity TEXT NOT NULL DEFAULT 'info',
    ip_address TEXT,
    details TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
