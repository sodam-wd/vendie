// Deno-side helpers shared by all Vendie Edge Functions.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.120.0';
import {
  HttpError,
  RATE,
  STATUS,
  clientIp,
  corsHeaders,
  parseOrigins,
  pickKey,
  rateKey,
  type ErrorCode,
} from './core.ts';

const env = (k: string) => Deno.env.get(k) ?? undefined;

export const SUPABASE_URL = env('SUPABASE_URL')!;
const SERVICE_KEY = pickKey(env('SUPABASE_SERVICE_ROLE_KEY'), env('SUPABASE_SECRET_KEYS'));
const ANON_KEY = pickKey(env('SUPABASE_ANON_KEY'), env('SUPABASE_PUBLISHABLE_KEYS'));
const ALLOWED = parseOrigins(env('ALLOWED_ORIGINS'));
export const ALIAS_DOMAIN = env('ALIAS_EMAIL_DOMAIN') ?? 'vendie.invalid';
const RATE_SALT = env('RATE_LIMIT_SALT') ?? '';

const noPersist = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };

/** service-role client: bypasses RLS, only inside Edge Functions */
export function admin(): SupabaseClient {
  if (!SUPABASE_URL || !SERVICE_KEY) throw new Error('missing service configuration');
  return createClient(SUPABASE_URL, SERVICE_KEY, noPersist);
}

/** public-key client used for signInWithPassword (returns a user session) */
export function publicClient(): SupabaseClient {
  if (!SUPABASE_URL || !ANON_KEY) throw new Error('missing public configuration');
  return createClient(SUPABASE_URL, ANON_KEY, noPersist);
}

export interface SessionPayload {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  expires_at?: number;
  token_type: string;
}

/** Signs in with the internal alias. Returns null on wrong password. */
export async function signIn(email: string, password: string): Promise<SessionPayload | null> {
  const { data, error } = await publicClient().auth.signInWithPassword({ email, password });
  if (error || !data.session) return null;
  const s = data.session;
  return {
    access_token: s.access_token,
    refresh_token: s.refresh_token,
    expires_in: s.expires_in,
    expires_at: s.expires_at,
    token_type: s.token_type,
  };
}

/** Verifies the caller's JWT; returns user id and the raw token. */
export async function requireUser(req: Request): Promise<{ userId: string; jwt: string }> {
  const auth = req.headers.get('Authorization') ?? '';
  const jwt = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!jwt) throw new HttpError('UNAUTHORIZED');
  const { data, error } = await admin().auth.getUser(jwt);
  if (error || !data.user) throw new HttpError('UNAUTHORIZED');
  return { userId: data.user.id, jwt };
}

/** Revokes every session of a user: admin.signOut(global) when a JWT is known, then DB fallback. */
export async function revokeAllSessions(userId: string, jwt?: string): Promise<void> {
  const a = admin();
  if (jwt) {
    try {
      await a.auth.admin.signOut(jwt, 'global');
    } catch {
      /* fall through to DB fallback */
    }
  }
  const { error } = await a.rpc('svc_revoke_sessions', { p_user: userId });
  if (error) console.error('svc_revoke_sessions failed');
}

type Limit = (typeof RATE)[keyof typeof RATE];

/** true when allowed. `record` = count this call (for fixed per-call limits). */
export async function rateLimit(limit: Limit, record: boolean, ...parts: string[]): Promise<boolean> {
  const key = await rateKey(RATE_SALT, ...parts);
  const { data, error } = await admin().rpc('svc_rate_limit', {
    p_bucket: limit.bucket,
    p_key: key,
    p_max: limit.max,
    p_window_s: limit.windowS,
    p_record: record,
  });
  if (error) throw new Error('rate limiter unavailable');
  return data === true;
}

export async function recordFailure(limit: Limit, ...parts: string[]): Promise<void> {
  const key = await rateKey(RATE_SALT, ...parts);
  await admin().rpc('svc_rate_record', { p_bucket: limit.bucket, p_key: key });
}

export const ip = clientIp;

/** Wraps a POST JSON handler with CORS, origin allow-list, JSON parsing and generic errors. */
export function serve(handler: (body: Record<string, unknown>, req: Request) => Promise<unknown>) {
  Deno.serve(async (req) => {
    const origin = req.headers.get('Origin');
    const cors = corsHeaders(origin, ALLOWED);
    const json = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    // Browsers always send Origin on cross-origin POST; reject origins that are not allow-listed.
    if (origin && !cors['Access-Control-Allow-Origin']) return json(403, { error: 'UNAUTHORIZED' });
    if (req.method !== 'POST') return json(405, { error: 'VALIDATION' });

    let body: Record<string, unknown>;
    try {
      const text = await req.text();
      if (text.length > 10_000) return json(413, { error: 'VALIDATION' });
      body = text ? JSON.parse(text) : {};
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    } catch {
      return json(400, { error: 'VALIDATION' });
    }

    try {
      return json(200, await handler(body, req));
    } catch (e) {
      if (e instanceof HttpError) return json(STATUS[e.code], { error: e.code });
      // never log request bodies (passwords); only the error class/message
      console.error('vendie edge error', e instanceof Error ? e.message : 'unknown');
      return json(500, { error: 'UNKNOWN' satisfies ErrorCode });
    }
  });
}

export interface Alias {
  userId: string;
  email: string;
  profile: { id: string; nickname: string; createdAt: string };
}

/** Re-authenticates the signed-in user with their current password (rate limited per user). */
export async function reauth(userId: string, password: unknown): Promise<Alias> {
  if (!(await rateLimit(RATE.reauthFail, false, userId))) throw new HttpError('RATE_LIMITED');
  const { data: alias, error } = await admin().rpc('svc_get_alias_by_user', { p_user: userId });
  if (error) throw error;
  if (!alias) throw new HttpError('UNAUTHORIZED');
  const s = typeof password === 'string' && password.length <= 72 ? await signIn(alias.email, password) : null;
  if (!s) {
    await recordFailure(RATE.reauthFail, userId);
    throw new HttpError('INVALID_CREDENTIALS');
  }
  // drop the extra session created by the check
  await admin().auth.admin.signOut(s.access_token, 'local').catch(() => {});
  return alias as Alias;
}
