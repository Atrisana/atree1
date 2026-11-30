# AF Intelligence — API v1 Reference

All routes are mounted under `/api/v1`. Every route except `/health`, `/access/status`, `/access/setup`, `/access/verify`, and `/access/logout` requires a valid authenticated session cookie and CSRF header (`X-Requested-With: AF-Intelligence` or matching `Origin`).

## Authentication & Access Control
- `GET /api/v1/health` — Public health & DB status check.
- `GET /api/v1/access/status` — Returns `{ authenticated, expiresAt, firstRunSetupRequired, envKeyManaged }`.
- `POST /api/v1/access/setup` — One-time first-run master key initialization when `AF_MASTER_ACCESS_KEY` is unset.
- `POST /api/v1/access/verify` — Rate-limited Argon2id master key verification; sets HttpOnly session cookie.
- `POST /api/v1/access/logout` — Revokes active session and clears cookie.

## Market Data, Stocks, Historical & Options
- `GET /api/v1/market/overview` — Benchmarks, market breadth, gainers/losers/volume leaders, integration status.
- `POST /api/v1/market/refresh` — Refreshes Upstox quotes for specified or default instruments.
- `GET /api/v1/market/quotes?keys=...` — Batch market quote lookup.
- `GET /api/v1/stocks/search?q=...&exchange=...` — Search instrument master.
- `GET /api/v1/stocks/:symbol` — Quote, historical candles, deterministic indicators, and fundamentals availability status.
- `GET /api/v1/historical/candles` — Historical OHLCV series + deterministic indicators.
- `POST /api/v1/historical/import` — Import verified OHLCV candles for deterministic analysis.
- `GET /api/v1/options/chain` & `GET /api/v1/options/analysis` — Live option chain, PCR, Max Pain, and Greeks.

## AI Research, Comparison, Watchlists, Portfolio, Risk & Reports
- `POST /api/v1/research/ask` — Dual-key parallel AI research pipeline (enforces `max_tokens <= 2000`).
- `POST /api/v1/research/compare` — Side-by-side company comparison.
- `GET /api/v1/research/history` — Saved research results.
- `GET / POST / DELETE /api/v1/watchlists` — Watchlist & item persistence.
- `GET / POST / DELETE /api/v1/portfolio/holdings` — Read-only portfolio holdings ledger.
- `POST /api/v1/risk/analyze` — Deterministic portfolio risk analytics.
- `POST /api/v1/reports/pdf` & `POST /api/v1/reports/excel` — Generate private PDF / Excel reports.
- `GET / DELETE /api/v1/reports` & `GET /api/v1/reports/:id/download` — Authenticated report retrieval.

## Administration & Settings
- `GET /api/v1/admin/integrations` — Health, AI usage, tokens, cost, and session counts.
- `POST /api/v1/admin/integrations/configure` — Encrypt and save write-only API tokens.
- `POST /api/v1/admin/integrations/validate` — Validate live connectivity for Upstox and OpenRouter keys.
- `POST /api/v1/admin/access/rotate` — Rotate master key and revoke all active sessions.
- `GET /api/v1/admin/audit-logs` — Security & configuration audit log.
- `GET / POST /api/v1/admin/settings` — Model routing and analytics parameters.
