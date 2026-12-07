import { cache } from "react";
import type { Session, User } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";

export type AuthenticatedIdentity = Readonly<{ id: string; email: string | null }>;

type SupabaseServerClient = Awaited<ReturnType<typeof createClient>>;

export class AuthServiceError extends Error {
  readonly code: "UNAUTHENTICATED";

  constructor(message = "Authentication required.") {
    super(message);
    this.name = "AuthServiceError";
    this.code = "UNAUTHENTICATED";
  }
}

type AuthServiceOptions = {
  supabase?: SupabaseServerClient;
};

async function resolveSupabaseClient(options?: AuthServiceOptions) {
  if (options?.supabase) {
    return options.supabase;
  }

  return createClient();
}

export function toAuthenticatedIdentity(user: User): AuthenticatedIdentity {
  return {
    id: user.id,
    email: user.email ?? null,
  };
}

/**
 * Verified user for one specific (already-resolved) client instance.
 *
 * Keyed by client identity: `createClient()` is itself request-memoized, so
 * every service that resolved the default client in this request shares this
 * entry and pays one `auth.getUser()` round trip total. An injected client
 * (tests, explicit callers) resolves against that client exactly as before.
 * A verification error fails closed to `null`, matching every caller that
 * previously treated `error` as unauthenticated. This is the single
 * `auth.getUser()` call site in this module.
 */
const getUserForClient = cache(
  async (supabase: SupabaseServerClient): Promise<User | null> => {
    // Official Supabase SSR fast path: verify asymmetric JWT locally against
    // cached JWKS (getClaims) with zero Auth server network RTT when available.
    const auth = supabase.auth as typeof supabase.auth & {
      getClaims?: () => Promise<{
        data: { claims?: Record<string, unknown> } | null;
        error: unknown;
      }>;
    };
    if (typeof auth.getClaims === "function") {
      const { data: claimsData, error: claimsError } = await auth.getClaims();
      const claims = claimsData?.claims;
      if (!claimsError && claims && typeof claims.sub === "string" && claims.sub.length > 0) {
        return {
          id: claims.sub,
          email: typeof claims.email === "string" ? claims.email : undefined,
          role: typeof claims.role === "string" ? claims.role : undefined,
          aud: typeof claims.aud === "string" ? claims.aud : "authenticated",
          app_metadata:
            claims.app_metadata && typeof claims.app_metadata === "object"
              ? (claims.app_metadata as Record<string, unknown>)
              : {},
          user_metadata:
            claims.user_metadata && typeof claims.user_metadata === "object"
              ? (claims.user_metadata as Record<string, unknown>)
              : {},
          created_at: "",
        } as User;
      }
    }

    const { data, error } = await supabase.auth.getUser();

    return error ? null : data.user;
  },
);

/**
 * Verified identity for the current request.
 *
 * Delegates to `getUserForClient` with the request-memoized default client,
 * so the no-argument path (e.g. the workspace layout/shell) and the explicit
 * client path (services resolving `createClient()`) share the same cache
 * entry: one verification per request total, never two. Memoization is
 * request-scoped only, so one user's identity is never reused across
 * requests or users.
 */
const getRequestUser = cache(async (): Promise<User | null> => {
  return getUserForClient(await createClient());
});

export async function getCurrentUser(options?: AuthServiceOptions): Promise<User | null> {
  // Callers/tests that inject a client keep resolving against that client; the
  // shared request path is used only when no explicit client is supplied.
  if (!options?.supabase) {
    return getRequestUser();
  }

  return getUserForClient(options.supabase);
}

/** Verified user id for the current request, or `null` when unauthenticated. */
export async function getVerifiedUserId(
  options?: AuthServiceOptions,
): Promise<string | null> {
  const user = await getCurrentUser(options);

  return user?.id ?? null;
}

export async function getCurrentIdentity(
  options?: AuthServiceOptions,
): Promise<AuthenticatedIdentity | null> {
  const user = await getCurrentUser(options);
  return user ? toAuthenticatedIdentity(user) : null;
}

export async function getCurrentSession(
  options?: AuthServiceOptions,
): Promise<Session | null> {
  const supabase = await resolveSupabaseClient(options);
  const {
    data: { session },
  } = await supabase.auth.getSession();

  return session;
}

export async function requireAuthenticatedUser(options?: AuthServiceOptions): Promise<User> {
  const user = await getCurrentUser(options);

  if (!user) {
    throw new AuthServiceError();
  }

  return user;
}

export async function requireAuthenticatedIdentity(
  options?: AuthServiceOptions,
): Promise<AuthenticatedIdentity> {
  const identity = await getCurrentIdentity(options);

  if (!identity) {
    throw new AuthServiceError();
  }

  return identity;
}

export function isAuthServiceError(error: unknown): error is AuthServiceError {
  return error instanceof AuthServiceError;
}
