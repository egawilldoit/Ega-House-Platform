import { createHash } from "node:crypto";
import { PostgrestClient } from "@supabase/postgrest-js";
import type { SupabaseClient } from "@supabase/supabase-js";

const DEFAULT_TOKEN_CACHE_TTL_MS = 30_000;
const DEFAULT_TIMEZONE_CACHE_TTL_MS = 60_000;
const MAX_CACHE_ENTRIES = 512;

type CachedVerification = { userId: string; expiresAtMs: number };
type CachedTimezone = { value: { iana_timezone: string } | null; expiresAtMs: number };

/**
 * Extract the bearer token from an Authorization header value.
 *
 * Returns null when the header is missing, uses a scheme other than Bearer,
 * or carries an empty token. Identity is NEVER taken from a JSON body, URL,
 * query string, or custom user-id header — the bearer header is the only
 * accepted identity channel.
 */
export function extractBearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match) return null;
  const token = match[1].trim();
  return token.length > 0 ? token : null;
}

/**
 * Decode ONLY the untrusted `exp` claim of a JWT so cache TTL never outlives
 * the token's own expiration. Never used to trust `sub` or derive identity.
 */
function readJwtExpMs(token: string): number | null {
  const firstDot = token.indexOf(".");
  if (firstDot === -1) return null;
  const secondDot = token.indexOf(".", firstDot + 1);
  if (secondDot === -1) return null;
  try {
    const payload = JSON.parse(
      Buffer.from(token.slice(firstDot + 1, secondDot), "base64url").toString("utf8"),
    ) as { exp?: unknown };
    return typeof payload.exp === "number" && Number.isFinite(payload.exp)
      ? payload.exp * 1000
      : null;
  } catch {
    return null;
  }
}

function tokenCacheKey(token: string): string {
  return createHash("sha256").update(token).digest("base64url");
}

function evictOldestIfFull<K, V>(map: Map<K, V>, maxEntries: number, key: K): void {
  if (map.size >= maxEntries && !map.has(key)) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
}

export class VerifiedTokenCache {
  private readonly entries = new Map<string, CachedVerification>();

  constructor(
    private readonly ttlMs = DEFAULT_TOKEN_CACHE_TTL_MS,
    private readonly maxEntries = MAX_CACHE_ENTRIES,
  ) {}

  get(token: string, nowMs = Date.now()): string | null {
    const key = tokenCacheKey(token);
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (entry.expiresAtMs <= nowMs) {
      this.entries.delete(key);
      return null;
    }
    return entry.userId;
  }

  set(token: string, userId: string, nowMs = Date.now()): void {
    const jwtExpMs = readJwtExpMs(token);
    const expiresAtMs = jwtExpMs !== null
      ? Math.min(nowMs + this.ttlMs, jwtExpMs)
      : nowMs + this.ttlMs;
    if (expiresAtMs <= nowMs) return;

    const key = tokenCacheKey(token);
    evictOldestIfFull(this.entries, this.maxEntries, key);
    this.entries.set(key, { userId, expiresAtMs });
  }

  invalidate(token: string): void {
    this.entries.delete(tokenCacheKey(token));
  }
}

export class TimezoneCache {
  private readonly entries = new Map<string, CachedTimezone>();

  constructor(
    private readonly ttlMs = DEFAULT_TIMEZONE_CACHE_TTL_MS,
    private readonly maxEntries = MAX_CACHE_ENTRIES,
  ) {}

  get(userId: string, nowMs = Date.now()): { hit: true; value: { iana_timezone: string } | null } | { hit: false } {
    const entry = this.entries.get(userId);
    if (!entry) return { hit: false };
    if (entry.expiresAtMs <= nowMs) {
      this.entries.delete(userId);
      return { hit: false };
    }
    return { hit: true, value: entry.value };
  }

  set(userId: string, value: { iana_timezone: string } | null, nowMs = Date.now()): void {
    evictOldestIfFull(this.entries, this.maxEntries, userId);
    this.entries.set(userId, { value, expiresAtMs: nowMs + this.ttlMs });
  }

  invalidate(userId: string): void {
    this.entries.delete(userId);
  }
}

function authBaseUrl(url: string): string {
  return `${url.replace(/\/+$/, "")}/auth/v1`;
}

function restBaseUrl(url: string): string {
  return `${url.replace(/\/+$/, "")}/rest/v1`;
}


type JwkEntry = JsonWebKey & { kid?: string; alg?: string };
const JWKS_TTL_MS = 10 * 60_000;
const jwksCache = new Map<string, { expiresAtMs: number; keys: Map<string, CryptoKey> }>();

const WEB_CRYPTO_ALGS: Record<string, { importAlg: EcKeyImportParams | RsaHashedImportParams; verifyAlg: EcdsaParams | AlgorithmIdentifier }> = {
  ES256: { importAlg: { name: "ECDSA", namedCurve: "P-256" }, verifyAlg: { name: "ECDSA", hash: "SHA-256" } },
  ES384: { importAlg: { name: "ECDSA", namedCurve: "P-384" }, verifyAlg: { name: "ECDSA", hash: "SHA-384" } },
  RS256: { importAlg: { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, verifyAlg: "RSASSA-PKCS1-v1_5" },
};

async function loadJwksKeys(url: string, anonKey: string): Promise<Map<string, CryptoKey> | null> {
  const endpoint = `${authBaseUrl(url)}/.well-known/jwks.json`;
  const now = Date.now();
  const cached = jwksCache.get(endpoint);
  if (cached && cached.expiresAtMs > now) return cached.keys;

  try {
    const res = await fetch(endpoint, { headers: { apikey: anonKey } });
    if (!res.ok) return null;
    const body = (await res.json()) as { keys?: JwkEntry[] };
    const keys = new Map<string, CryptoKey>();
    for (const jwk of body.keys ?? []) {
      const alg = jwk.alg ?? (jwk.kty === "EC" ? "ES256" : jwk.kty === "RSA" ? "RS256" : "");
      const spec = WEB_CRYPTO_ALGS[alg];
      if (!spec || !jwk.kid) continue;
      try {
        const key = await crypto.subtle.importKey("jwk", jwk, spec.importAlg, false, ["verify"]);
        keys.set(`${alg}:${jwk.kid}`, key);
      } catch {
        // Ignore unsupported keys
      }
    }
    jwksCache.set(endpoint, { expiresAtMs: now + JWKS_TTL_MS, keys });
    return keys;
  } catch {
    return null;
  }
}

async function verifyAsymmetricJwtLocal(
  url: string,
  anonKey: string,
  token: string,
): Promise<string | null | undefined> {
  const parts = token.split(".");
  if (parts.length !== 3) return undefined;
  let header: { alg?: unknown; kid?: unknown } | null;
  let payload: { sub?: unknown; exp?: unknown; nbf?: unknown } | null;
  try {
    header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    return undefined;
  }
  if (typeof header?.alg !== "string" || typeof header.kid !== "string") return undefined;
  const spec = WEB_CRYPTO_ALGS[header.alg];
  if (!spec) return undefined;

  const keys = await loadJwksKeys(url, anonKey);
  const key = keys?.get(`${header.alg}:${header.kid}`);
  if (!key) return undefined;

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload?.exp !== "number" || !Number.isFinite(payload.exp) || payload.exp <= nowSec) return null;
  if (typeof payload.nbf === "number" && payload.nbf > nowSec) return null;
  if (typeof payload.sub !== "string" || payload.sub.length === 0) return null;

  const data = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const signature = Buffer.from(parts[2], "base64url");
  const valid = await crypto.subtle.verify(spec.verifyAlg, key, signature, data);
  return valid ? payload.sub : null;
}

/**
 * Verify a Supabase access token locally via asymmetric JWKS when the project
 * uses ES256/RS256 signing keys (official Supabase getClaims pattern), falling
 * back to `/auth/v1/user` + bounded VerifiedTokenCache for legacy HS256 tokens.
 */
export async function verifyAccessTokenDirect(
  url: string,
  anonKey: string,
  token: string,
  cache?: VerifiedTokenCache,
): Promise<string | null> {
  const cached = cache?.get(token);
  if (cached) return cached;

  const localResult = await verifyAsymmetricJwtLocal(url, anonKey, token);
  if (localResult !== undefined) {
    if (localResult) cache?.set(token, localResult);
    return localResult;
  }

  const response = await fetch(`${authBaseUrl(url)}/user`, {
    method: "GET",
    headers: { apikey: anonKey, Authorization: `Bearer ${token}` },
  });
  if (!response.ok) return null;

  const data = (await response.json().catch(() => null)) as { id?: unknown } | null;
  const userId = typeof data?.id === "string" && data.id.length > 0 ? data.id : null;
  if (userId) cache?.set(token, userId);
  return userId;
}

/**
 * Verify a Supabase access token server-side and return the verified user id.
 */
export async function verifyAccessToken(
  client: SupabaseClient,
  token: string,
): Promise<string | null> {
  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user?.id) return null;
  return data.user.id;
}

export type DirectSessionResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_at?: number | null;
  expires_in?: number | null;
  user?: { id?: string | null; email?: string | null } | null;
};

async function postAuthToken(
  url: string,
  anonKey: string,
  grantType: "password" | "refresh_token",
  payload: Record<string, string>,
): Promise<DirectSessionResponse | null> {
  const response = await fetch(`${authBaseUrl(url)}/token?grant_type=${grantType}`, {
    method: "POST",
    headers: { apikey: anonKey, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) return null;
  return (await response.json().catch(() => null)) as DirectSessionResponse | null;
}

export function signInWithPasswordDirect(
  url: string,
  anonKey: string,
  email: string,
  password: string,
): Promise<DirectSessionResponse | null> {
  return postAuthToken(url, anonKey, "password", { email, password });
}

export function refreshSessionDirect(
  url: string,
  anonKey: string,
  refreshToken: string,
): Promise<DirectSessionResponse | null> {
  return postAuthToken(url, anonKey, "refresh_token", { refresh_token: refreshToken });
}

export async function signOutDirect(
  url: string,
  anonKey: string,
  token: string,
): Promise<void> {
  const response = await fetch(`${authBaseUrl(url)}/logout`, {
    method: "POST",
    headers: { apikey: anonKey, Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { msg?: string; message?: string } | null;
    throw new Error(`Sign-out failed: ${body?.msg ?? body?.message ?? response.statusText}`);
  }
}

function attachTimezoneCache(client: PostgrestClient, cache: TimezoneCache): PostgrestClient {
  const originalFrom = client.from.bind(client);
  (client as unknown as { from: (relation: string) => unknown }).from = (relation: string) => {
    const builder = originalFrom(relation);
    if (relation !== "user_time_context") return builder;

    return {
      select(columns?: string) {
        const selectBuilder = builder.select(columns);
        if (columns !== "iana_timezone") return selectBuilder;
        const origEq = selectBuilder.eq.bind(selectBuilder);
        return {
          ...selectBuilder,
          eq(column: string, value: unknown) {
            const eqBuilder = origEq(column, value);
            if (column !== "user_id" || typeof value !== "string") return eqBuilder;
            const userId = value;
            const origMaybeSingle = eqBuilder.maybeSingle.bind(eqBuilder);
            return {
              ...eqBuilder,
              async maybeSingle() {
                const cached = cache.get(userId);
                if (cached.hit) {
                  return { data: cached.value, error: null, count: null, status: 200, statusText: "OK" };
                }
                const res = await origMaybeSingle();
                if (!res.error) {
                  cache.set(userId, (res.data as { iana_timezone: string } | null) ?? null);
                }
                return res;
              },
            };
          },
        };
      },
      upsert(values: Record<string, unknown>, options?: Record<string, unknown>) {
        if (typeof values?.user_id === "string") cache.invalidate(values.user_id);
        return builder.upsert(values as never, options as never);
      },
    };
  };
  return client;
}

/**
 * Build the request-scoped PostgREST client that carries the SAME verified
 * access token on every PostgREST call, so RLS evaluates as that user.
 *
 * Uses `@supabase/postgrest-js` directly instead of the full umbrella client.
 * Normal product requests never use a service-role client or raw DB shortcut.
 */
export function createAuthenticatedClient(
  url: string,
  anonKey: string,
  token: string,
  timezoneCache?: TimezoneCache,
): SupabaseClient {
  const client = new PostgrestClient(restBaseUrl(url), {
    headers: { apikey: anonKey, Authorization: `Bearer ${token}` },
  });
  return (timezoneCache ? attachTimezoneCache(client, timezoneCache) : client) as unknown as SupabaseClient;
}

export function createStatelessClient(url: string, anonKey: string): SupabaseClient {
  return new PostgrestClient(restBaseUrl(url), {
    headers: { apikey: anonKey },
  }) as unknown as SupabaseClient;
}
