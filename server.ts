import 'dotenv/config';
import express from 'express';
import cookieParser from 'cookie-parser';
import path from 'node:path';
import fs from 'node:fs';
import { getDb } from './server/db.ts';
import { createApiV1Router } from './server/routes/apiV1.ts';

const PORT = Number(process.env.PORT || 3000);
const isSeaExe =
  process.execPath.toLowerCase().endsWith('.exe') &&
  !process.execPath.toLowerCase().endsWith('node.exe');
const IS_PROD = isSeaExe || process.env.NODE_ENV === 'production';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  // Security & CORS headers (supports same-origin and GitHub Pages frontend)
  const allowedOrigins = new Set([
    'https://atrisana.github.io',
    'https://af-intelligence-rho.vercel.app',
    'http://localhost:3000',
    'http://127.0.0.1:3000',
  ]);
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && allowedOrigins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Requested-With');
      res.setHeader('Vary', 'Origin');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());

  const db = getDb();
  app.use('/api/v1', createApiV1Router(db));

  // Global API error sanitizer (never leak stack traces or credentials)
  app.use('/api', (err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[AF Intelligence API Error]', err?.message || 'Unexpected error');
    res.status(err?.status || 500).json({
      error: 'An internal server error occurred while processing the request.',
    });
  });

  return app;
}

async function startServer() {
  const app = createApp();

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const cwdDist = path.resolve(process.cwd(), 'dist');
    const exeDist = path.resolve(path.dirname(process.execPath), 'dist');
    const distDir = fs.existsSync(cwdDist) ? cwdDist : exeDist;
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AF Intelligence server listening on http://0.0.0.0:${PORT}`);
  });
}

// Only auto-start when executed directly as entry point (supports tsx, node, and SEA exe)
const isEntry =
  isSeaExe ||
  process.env.AF_STANDALONE === '1' ||
  (typeof import.meta !== 'undefined' && import.meta.url === `file://${process.argv[1]}`) ||
  process.argv[1]?.endsWith('server.ts') ||
  process.argv[1]?.endsWith('server.cjs');

if (isEntry) {
  startServer().catch((err) => {
    console.error('Failed to start AF Intelligence server:', err);
    process.exit(1);
  });
}
