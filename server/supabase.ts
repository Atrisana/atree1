/**
 * AF Intelligence — Supabase Client
 * Uses the service-role key (server-side only — never exposed to browser).
 * Provides a singleton createClient instance for all backend DB operations.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let _supabase: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient {
  if (_supabase) return _supabase;

  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    throw new Error(
      'Supabase is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in your .env file.'
    );
  }

  _supabase = createClient(url, key, {
    auth: {
      // Server-side: disable auto session persistence
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
    db: {
      schema: 'public',
    },
  });

  return _supabase;
}

/**
 * Returns true if Supabase credentials are present in env.
 */
export function isSupabaseConfigured(): boolean {
  return !!(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
}

/**
 * Quick connectivity test — queries system_settings table.
 * Returns { ok: true, latencyMs } or { ok: false, error }.
 */
export async function testSupabaseConnection(): Promise<
  { ok: true; latencyMs: number } | { ok: false; error: string }
> {
  const start = Date.now();
  try {
    const sb = getSupabaseClient();
    const { error } = await sb
      .from('system_settings')
      .select('key')
      .limit(1)
      .single();

    // PGRST116 = no rows — that's fine, table exists
    if (error && error.code !== 'PGRST116') {
      return { ok: false, error: error.message };
    }
    return { ok: true, latencyMs: Date.now() - start };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
