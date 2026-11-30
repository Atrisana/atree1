# AF Intelligence
**Private AI-Powered Financial Intelligence & Market Research Platform**

AF Intelligence is a private, read-only financial research terminal combining Indian market data (Upstox v2/v3), deterministic quantitative & technical indicators, options derivatives analytics, dual-key parallel OpenRouter AI research, portfolio & risk monitoring, and private PDF/Excel report generation.

## Key Capabilities Implemented
- **Single Master Access Key Gate**: Argon2id hashing, HTTP-only Secure SameSite=None Partitioned session cookies, IP rate limiting & lockout, CSRF protection, key rotation with full session invalidation, and audit logging.
- **15-Module Terminal Interface**: Overview Dashboard, Indian Markets, Stock Intelligence, Options Intelligence, Historical Analysis, Technical Analysis, AI Research Lab, Stock Comparison, Watchlists, Portfolio Monitor (read-only), Risk Analytics, Reports Centre, Research Library, Settings, and Administration.
- **TradingView Lightweight Charts v5**: Interactive candlestick, volume, SMA 20/50, and Bollinger Band overlays.
- **Deterministic Quantitative Engines**: SMA, EMA, RSI, MACD, Bollinger Bands, VWAP, ATR, ADX, Stochastic, OBV, Pivot Support/Resistance, Returns, Volatility, Drawdown, Options PCR, Max Pain, Black-Scholes Greeks, Sharpe, Sortino, Beta, VaR/CVaR, and HHI.
- **Dual-Key Parallel OpenRouter AI Gateway**: Executes Worker A (`OPENROUTER_API_KEY_1`) and Worker B (`OPENROUTER_API_KEY_2`) concurrently with automatic failover, Synthesis cross-validation, and strict server-side **2,000-token maximum output enforcement** per request.
- **PDF & Excel Report Centre**: Branded multi-page PDFs and multi-worksheet formatted `.xlsx` workbooks stored privately behind authenticated downloads.
- **Complete Production Repository**: Includes both the live full-stack Node/Express/React runtime (`server.ts` + `src/`) AND the modular FastAPI + Supabase PostgreSQL + ReportLab + OpenPyXL + Docker deployment codebase (`backend/`, `database/`, `deployment/`, `docs/`).

## Quick Start (Live Full-Stack Runtime)
```bash
npm install
cp .env.example .env
npm run dev
```

## Running Automated Tests
```bash
# Node backend + analytics + security + AI + reporting tests
npm test

# Python backend tests
python3 -m unittest backend/tests/test_af_backend.py -v
```

## External Integrations & Permissions Disclosure
- **Upstox Market Data**: Requires an authorized read-only `UPSTOX_ACCESS_TOKEN`. No simulated prices are shown when unconfigured.
- **OpenRouter Dual-Key AI**: Requires `OPENROUTER_API_KEY_1` and `OPENROUTER_API_KEY_2` for full parallel execution (single-key fallback works if only one key is set).
- **Corporate Fundamentals Feed**: Financial statements (P/E, EPS, Revenue, Balance Sheet) display `"Data unavailable"` until an authorized corporate filings provider is connected.
- **Supabase PostgreSQL (Production)**: Local preview uses SQLite (`data/af_intelligence.db`) with identical 17-table relational schema; `database/schema.sql` and `backend/` target Supabase PostgreSQL in managed production hosting.
