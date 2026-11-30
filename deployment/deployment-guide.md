# AF Intelligence — Deployment & Configuration Guide

## 1. Prerequisites
- Node.js 22+ (for the full-stack Vite/React + Express runtime on port 3000)
- Python 3.11+ (for the FastAPI / Pandas / NumPy / ReportLab / OpenPyXL analytics service)
- Supabase PostgreSQL project (for production PostgreSQL + private object storage)
- Upstox Developer API read-only access token (optional until live market quotes/options are enabled)
- Two OpenRouter API keys (`OPENROUTER_API_KEY_1` and `OPENROUTER_API_KEY_2`) for parallel dual-key AI research

## 2. Database Setup (Supabase PostgreSQL)
1. Create a new Supabase project.
2. Execute `database/schema.sql` via the Supabase SQL Editor or `psql "$DATABASE_URL" -f database/schema.sql`.
3. Seed reference NSE/BSE instrument keys: `python3 database/seed.py`.
4. Create a private Supabase Storage bucket named `af-reports` (do NOT enable public bucket access).

## 3. Environment Configuration Checklist
Copy `.env.example` to `.env` and populate all required secrets:
- `AF_MASTER_ACCESS_KEY`: Permanent private master key (recommended >= 16 characters). If omitted in local preview, use the First-Run Master Key Claim screen on boot.
- `UPSTOX_ACCESS_TOKEN`: Read-only Upstox bearer token (never exposed to browser).
- `OPENROUTER_API_KEY_1`: Independent key for Worker A (Fundamentals & Valuation).
- `OPENROUTER_API_KEY_2`: Independent key for Worker B (Technicals & Risk).
- `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`: Server-side only credentials.

## 4. Production Hosting
### Live Full-Stack Applet (Node 22 + Express + React)
```bash
npm install
npm run build
NODE_ENV=production npm start
```

### Python FastAPI Microservice (Docker / Render / Fly.io / Cloud Run)
```bash
cd backend
pip install -r requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

## 5. Post-Deployment Verification
1. Open the app URL and confirm the Master Access Key gate is shown.
2. Authenticate and navigate to **Administration**.
3. Click **Validate Connections** to confirm Upstox and both OpenRouter keys validate without error.
4. Rotate the Master Access Key once in Administration to verify all prior sessions invalidate immediately.
