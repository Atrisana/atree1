import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { argon2id } from '@noble/hashes/argon2.js';

export const SESSION_COOKIE_NAME = 'af_session';
const SESSION_TTL_HOURS = 24;
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_WINDOW_MS = 15 * 60 * 1000;

// Ephemeral in-memory fallback secret for session HMAC / runtime secret wrapping when env secret is unset
const EPHEMERAL_RUNTIME_SECRET = crypto.randomBytes(32);

function getRuntimeSecretKey(): Buffer {
  const raw = process.env.AF_SESSION_SECRET || process.env.AF_MASTER_ACCESS_KEY;
  if (raw && raw.length > 0) {
    return crypto.createHash('sha256').update(raw).digest();
  }
  return EPHEMERAL_RUNTIME_SECRET;
}

// --- Argon2id Hashing & Verification ---

export function hashMasterKeyArgon2id(plainKey: string): string {
  const salt = crypto.randomBytes(16);
  const hash = argon2id(Buffer.from(plainKey, 'utf8'), salt, {
    t: 3,
    m: 65536,
    p: 4,
    dkLen: 32,
  });
  return `argon2id$v=19$m=65536,t=3,p=4$${salt.toString('base64')}$${Buffer.from(hash).toString('base64')}`;
}

export function verifyMasterKeyArgon2id(plainKey: string, encodedHash: string): boolean {
  try {
    const parts = encodedHash.split('$');
    if (parts.length !== 5 || parts[0] !== 'argon2id') return false;
    const paramStr = parts[2];
    const salt = Buffer.from(parts[3], 'base64');
    const expected = Buffer.from(parts[4], 'base64');

    const params: Record<string, number> = {};
    for (const pair of paramStr.split(',')) {
      const [k, v] = pair.split('=');
      params[k] = Number(v);
    }

    const derived = argon2id(Buffer.from(plainKey, 'utf8'), salt, {
      t: params.t || 3,
      m: params.m || 65536,
      p: params.p || 4,
      dkLen: expected.length,
    });
    const derivedBuf = Buffer.from(derived);
    if (derivedBuf.length !== expected.length) return false;
    return crypto.timingSafeEqual(derivedBuf, expected);
  } catch {
    return false;
  }
}

// --- Runtime Secret Encryption (for Admin-entered Upstox / OpenRouter keys when not in env) ---

export function encryptRuntimeSecret(plainText: string): string {
  const key = getRuntimeSecretKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptRuntimeSecret(payload: string): string | null {
  try {
    if (!payload.startsWith('enc:v1:')) return null;
    const [, , ivB64, tagB64, dataB64] = payload.split(':');
    const key = getRuntimeSecretKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataB64, 'base64')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

// --- Master Access Key Status & Verification ---

let cachedEnvKeySource: string | null = null;
let cachedEnvKeyHash: string | null = null;

export function hasEnvMasterKey(): boolean {
  return Boolean(process.env.AF_MASTER_ACCESS_KEY && process.env.AF_MASTER_ACCESS_KEY.trim().length > 0);
}

export function isFirstRunSetupRequired(db: DatabaseSync): boolean {
  if (hasEnvMasterKey()) return false;
  const row = db
    .prepare('SELECT id FROM master_access_credentials WHERE is_active = 1 AND revoked_at IS NULL LIMIT 1')
    .get() as { id: number } | undefined;
  return !row;
}

export function verifyMasterKey(db: DatabaseSync, candidateKey: string): { valid: boolean; credentialId: number | null } {
  if (!candidateKey || candidateKey.length < 4) {
    return { valid: false, credentialId: null };
  }

  // Env-configured master key always takes precedence when present
  const envKey = process.env.AF_MASTER_ACCESS_KEY?.trim();
  if (envKey && envKey.length > 0) {
    if (cachedEnvKeySource !== envKey || !cachedEnvKeyHash) {
      cachedEnvKeySource = envKey;
      cachedEnvKeyHash = hashMasterKeyArgon2id(envKey);
    }
    const valid = verifyMasterKeyArgon2id(candidateKey, cachedEnvKeyHash);
    return { valid, credentialId: null };
  }

  // Otherwise check active DB credential hash
  const rows = db
    .prepare('SELECT id, key_hash FROM master_access_credentials WHERE is_active = 1 AND revoked_at IS NULL')
    .all() as Array<{ id: number; key_hash: string }>;

  for (const row of rows) {
    if (verifyMasterKeyArgon2id(candidateKey, row.key_hash)) {
      return { valid: true, credentialId: row.id };
    }
  }
  return { valid: false, credentialId: null };
}

export function setupInitialMasterKey(db: DatabaseSync, newKey: string): { ok: boolean; error?: string } {
  if (hasEnvMasterKey()) {
    return { ok: false, error: 'Master key is already configured via environment variables.' };
  }
  if (!newKey || newKey.trim().length < 12) {
    return { ok: false, error: 'Master access key must be at least 12 characters long.' };
  }

  const existing = db
    .prepare('SELECT id FROM master_access_credentials WHERE is_active = 1 AND revoked_at IS NULL LIMIT 1')
    .get();
  if (existing) {
    return { ok: false, error: 'Master access key has already been initialized.' };
  }

  const keyHash = hashMasterKeyArgon2id(newKey.trim());
  db.prepare(
    `INSERT INTO master_access_credentials (key_hash, algorithm, label, is_active) VALUES (?, 'argon2id', 'Primary Master Key', 1)`
  ).run(keyHash);

  logAuditEvent(db, 'MASTER_KEY_INITIALIZED', 'info', 'system', 'Initial master access key claimed via first-run setup.');
  return { ok: true };
}

export function rotateMasterKey(db: DatabaseSync, newKey: string | null, ip: string): { ok: boolean; revokedSessions: number; error?: string } {
  if (hasEnvMasterKey() && newKey) {
    return {
      ok: false,
      revokedSessions: 0,
      error: 'AF_MASTER_ACCESS_KEY is controlled by environment secrets. Update the secret in your hosting environment and restart, or revoke active sessions.',
    };
  }

  if (newKey !== null && newKey.trim().length < 12) {
    return { ok: false, revokedSessions: 0, error: 'Replacement master key must be at least 12 characters.' };
  }

  const now = new Date().toISOString();
  db.exec('BEGIN TRANSACTION');
  try {
    if (newKey) {
      db.prepare(`UPDATE master_access_credentials SET is_active = 0, rotated_at = ?, revoked_at = ? WHERE is_active = 1`).run(now, now);
      const hash = hashMasterKeyArgon2id(newKey.trim());
      db.prepare(`INSERT INTO master_access_credentials (key_hash, algorithm, label, is_active) VALUES (?, 'argon2id', 'Rotated Master Key', 1)`).run(hash);
    }
    const res = db.prepare(`UPDATE access_sessions SET revoked_at = ? WHERE revoked_at IS NULL`).run(now);
    db.exec('COMMIT');
    const revokedSessions = Number(res.changes || 0);
    logAuditEvent(db, newKey ? 'MASTER_KEY_ROTATED' : 'ALL_SESSIONS_REVOKED', 'warning', ip, `Revoked ${revokedSessions} active sessions.`);
    return { ok: true, revokedSessions };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// --- Rate Limiter & Lockout ---

interface AttemptRecord {
  failures: number;
  firstFailureAt: number;
  lockedUntil: number | null;
}

const attemptMap = new Map<string, AttemptRecord>();

export function checkRateLimit(ip: string): { allowed: boolean; retryAfterSec?: number } {
  const now = Date.now();
  const rec = attemptMap.get(ip);
  if (!rec) return { allowed: true };

  if (rec.lockedUntil && now < rec.lockedUntil) {
    return { allowed: false, retryAfterSec: Math.ceil((rec.lockedUntil - now) / 1000) };
  }
  if (now - rec.firstFailureAt > LOCKOUT_WINDOW_MS) {
    attemptMap.delete(ip);
    return { allowed: true };
  }
  return { allowed: true };
}

export function recordFailedAttempt(ip: string): { locked: boolean; attemptsRemaining: number; retryAfterSec?: number } {
  const now = Date.now();
  let rec = attemptMap.get(ip);
  if (!rec || now - rec.firstFailureAt > LOCKOUT_WINDOW_MS) {
    rec = { failures: 1, firstFailureAt: now, lockedUntil: null };
  } else {
    rec.failures += 1;
  }

  if (rec.failures >= MAX_FAILED_ATTEMPTS) {
    rec.lockedUntil = now + LOCKOUT_WINDOW_MS;
    attemptMap.set(ip, rec);
    return { locked: true, attemptsRemaining: 0, retryAfterSec: Math.ceil(LOCKOUT_WINDOW_MS / 1000) };
  }

  attemptMap.set(ip, rec);
  return { locked: false, attemptsRemaining: MAX_FAILED_ATTEMPTS - rec.failures };
}

export function clearFailedAttempts(ip: string): void {
  attemptMap.delete(ip);
}

// --- Session Management ---

export function hashSessionToken(token: string): string {
  return crypto.createHmac('sha256', getRuntimeSecretKey()).update(token).digest('hex');
}

export function createSession(
  db: DatabaseSync,
  credentialId: number | null,
  ip: string,
  userAgent: string
): { rawToken: string; sessionId: string; expiresAt: string } {
  const sessionId = crypto.randomUUID();
  const expMs = Date.now() + SESSION_TTL_HOURS * 3600 * 1000;
  const expiresAt = new Date(expMs).toISOString();
  const nonce = crypto.randomBytes(16).toString('base64url');
  const payloadB64 = Buffer.from(JSON.stringify({ sid: sessionId, exp: expMs, n: nonce }), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getRuntimeSecretKey()).update(payloadB64).digest('base64url');
  const rawToken = `${payloadB64}.${sig}`;
  const tokenHash = hashSessionToken(rawToken);

  db.prepare(`
    INSERT INTO access_sessions (id, token_hash, credential_id, ip_address, user_agent, expires_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(sessionId, tokenHash, credentialId, ip, userAgent.slice(0, 255), expiresAt);

  return { rawToken, sessionId, expiresAt };
}

export function setSessionCookie(res: Response, rawToken: string): void {
  const maxAge = SESSION_TTL_HOURS * 3600;
  // Emit HttpOnly; Secure; SameSite=None; Partitioned for iframe compatibility
  const cookieParts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    `Max-Age=${maxAge}`,
    'HttpOnly',
    'Secure',
    'SameSite=None',
    'Partitioned',
  ];
  res.setHeader('Set-Cookie', cookieParts.join('; '));
}

export function clearSessionCookie(res: Response): void {
  const cookieParts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'Max-Age=0',
    'HttpOnly',
    'Secure',
    'SameSite=None',
    'Partitioned',
  ];
  res.setHeader('Set-Cookie', cookieParts.join('; '));
}

export function extractSessionToken(req: Request): string | null {
  const cookieToken = req.cookies?.[SESSION_COOKIE_NAME];
  if (typeof cookieToken === 'string' && cookieToken.length > 0) {
    return cookieToken;
  }
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer.length > 0) return bearer;
  }
  return null;
}

export function validateSession(db: DatabaseSync, rawToken: string): { valid: boolean; sessionId?: string; expiresAt?: string } {
  if (!rawToken) return { valid: false };
  const tokenHash = hashSessionToken(rawToken);
  const now = new Date().toISOString();
  const row = db
    .prepare(`
      SELECT id, expires_at, revoked_at
      FROM access_sessions
      WHERE token_hash = ?
      LIMIT 1
    `)
    .get(tokenHash) as { id: string; expires_at: string; revoked_at: string | null } | undefined;

  if (row) {
    if (row.revoked_at) return { valid: false };
    if (row.expires_at <= now) {
      db.prepare('UPDATE access_sessions SET revoked_at = ? WHERE id = ?').run(now, row.id);
      return { valid: false };
    }

    // Sliding renewal when less than 12 hours remain
    const remainingMs = new Date(row.expires_at).getTime() - Date.now();
    let updatedExpiry = row.expires_at;
    if (remainingMs < 12 * 3600 * 1000) {
      updatedExpiry = new Date(Date.now() + SESSION_TTL_HOURS * 3600 * 1000).toISOString();
      db.prepare('UPDATE access_sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?').run(now, updatedExpiry, row.id);
    } else {
      db.prepare('UPDATE access_sessions SET last_seen_at = ? WHERE id = ?').run(now, row.id);
    }

    return { valid: true, sessionId: row.id, expiresAt: updatedExpiry };
  }

  // Stateless HMAC fallback for serverless instances where /tmp SQLite is ephemeral
  const dotIdx = rawToken.indexOf('.');
  if (dotIdx <= 0) return { valid: false };
  const payloadB64 = rawToken.slice(0, dotIdx);
  const sigB64 = rawToken.slice(dotIdx + 1);
  if (!payloadB64 || !sigB64) return { valid: false };

  try {
    const expectedSig = crypto.createHmac('sha256', getRuntimeSecretKey()).update(payloadB64).digest('base64url');
    const actualBuf = Buffer.from(sigB64, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
      return { valid: false };
    }
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as { sid?: string; exp?: number };
    if (!payload.sid || typeof payload.exp !== 'number' || payload.exp <= Date.now()) {
      return { valid: false };
    }
    return { valid: true, sessionId: payload.sid, expiresAt: new Date(payload.exp).toISOString() };
  } catch {
    return { valid: false };
  }
}

export function revokeSession(db: DatabaseSync, rawToken: string): void {
  if (!rawToken) return;
  const tokenHash = hashSessionToken(rawToken);
  db.prepare('UPDATE access_sessions SET revoked_at = ? WHERE token_hash = ?').run(new Date().toISOString(), tokenHash);
}

// --- Express Middleware (Auth + CSRF) ---

export function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim();
  }
  return req.ip || req.socket.remoteAddress || 'unknown';
}

export function verifyCsrfProtection(req: Request): boolean {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase())) return true;
  // Require either matching Origin/Host or explicit X-Requested-With header
  const xrw = req.headers['x-requested-with'];
  if (typeof xrw === 'string' && xrw.toLowerCase() === 'af-intelligence') {
    return true;
  }
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] as string) || req.headers.host;
  if (origin && host) {
    try {
      const originUrl = new URL(origin);
      return originUrl.host === host;
    } catch {
      return false;
    }
  }
  // Allow Bearer-authenticated non-browser API calls when no session cookie is used
  if (!req.cookies?.[SESSION_COOKIE_NAME] && req.headers.authorization?.startsWith('Bearer ')) {
    return true;
  }
  return false;
}

export function requireAuthMiddleware(db: DatabaseSync) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!verifyCsrfProtection(req)) {
      res.status(403).json({ error: 'CSRF verification failed. Missing valid Origin or X-Requested-With header.' });
      return;
    }
    const token = extractSessionToken(req);
    if (!token) {
      res.status(401).json({ error: 'Authentication required. Please verify your master access key.' });
      return;
    }
    const session = validateSession(db, token);
    if (!session.valid) {
      clearSessionCookie(res);
      res.status(401).json({ error: 'Session expired or revoked. Please re-enter the master access key.' });
      return;
    }
    (req as Request & { sessionId?: string }).sessionId = session.sessionId;
    next();
  };
}

// --- Audit Logging ---

export function logAuditEvent(
  db: DatabaseSync,
  eventType: string,
  severity: 'info' | 'warning' | 'error',
  ipAddress: string,
  details: string
): void {
  try {
    db.prepare(`
      INSERT INTO audit_logs (event_type, severity, ip_address, details)
      VALUES (?, ?, ?, ?)
    `).run(eventType, severity, ipAddress.slice(0, 64), details.slice(0, 500));
  } catch {
    // Non-blocking audit log guard
  }
}
