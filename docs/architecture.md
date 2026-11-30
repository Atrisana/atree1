# AF Intelligence — System Architecture

## Overview
AF Intelligence is a private, read-only financial intelligence and market research platform engineered with strict separation between:
1. **Presentation Layer (`src/`)**: React 19 + TypeScript + Tailwind CSS v4 + TradingView Lightweight Charts v5.
2. **Backend API & Orchestration (`server.ts`, `server/`, and `backend/app/`)**: Session-gated `/api/v1/*` routes enforcing Argon2id key verification, CSRF protection, rate limiting, and server-side secret isolation.
3. **Deterministic Quantitative Engines (`server/analytics/`, `backend/app/analytics/`)**: Pure mathematical calculation of technical indicators (SMA, EMA, RSI, MACD, Bollinger Bands, VWAP, ATR, ADX, Stochastic, OBV, Support/Resistance), options analytics (PCR, Max Pain, Black-Scholes fallback Greeks), and portfolio risk (Volatility, Drawdown, Sharpe, Sortino, Beta, Correlation, VaR, CVaR).
4. **External Integrations**:
   - **Upstox v2/v3 REST Client (Read-Only)**: Market quotes, historical/intraday candles, option contracts, and option chains with response caching and explicit freshness states (`LIVE`, `CACHED`, `DELAYED`, `UNAVAILABLE`).
   - **OpenRouter Dual-Key Parallel AI Gateway**: Simultaneous execution of Worker A (`OPENROUTER_API_KEY_1`) and Worker B (`OPENROUTER_API_KEY_2`) followed by cross-validation in the Synthesis Worker, strictly capped at 2,000 output tokens per request.
5. **Private Reporting & Persistence (`server/reports/`, `database/schema.sql`)**: Branded multi-page PDF and multi-worksheet formatted Excel generators stored in private storage and gated behind authenticated sessions.
