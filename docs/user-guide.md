# AF Intelligence — User Guide

## First-Time Unlock
1. Open the AF Intelligence terminal.
2. If `AF_MASTER_ACCESS_KEY` is configured in environment variables, enter it to unlock. Otherwise, create your initial permanent master key (>= 12 characters) on the First-Run Setup screen.

## Connecting Market Data & AI Research
1. Navigate to **Administration**.
2. Enter your read-only **Upstox Access Token** and both **OpenRouter API Keys** (`OPENROUTER_API_KEY_1` and `OPENROUTER_API_KEY_2`).
3. Click **Encrypt & Store Credentials**, then click **Validate Connections**.

## Importing Historical OHLCV Data (Without Live Upstox)
In **Stock Intelligence**, **Historical Analysis**, or **Technical Analysis**, click **Import Verified OHLCV** and paste standard CSV rows (`YYYY-MM-DD,open,high,low,close,volume`) to immediately render TradingView charts and deterministic technical indicators.

## Generating PDF & Excel Reports
Use **AI Research Lab** (Export PDF / Export Excel) or **Reports Centre** to generate branded multi-page PDF briefings and multi-sheet Excel workbooks, then manage or download them in **Research Library**.
