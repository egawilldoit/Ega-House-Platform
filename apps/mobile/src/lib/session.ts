import { isMobileAuthRefreshResponse } from "@ega/contracts/mobile";

import { API_BASE_URL } from "./config";

/**
 * Mobile session authority.
 *
 * Tokens live in two separate SecureStore entries: Android Keystore-backed
 * entries are small, and one >2048-byte session blob is exactly the failure
 * mode we avoid. Refresh is single-flight: concurrent 401s share one
 * `/api/auth/refresh` request.
 */
export const ACCESS_TOKEN_KEY = "ega.auth.access_token";
export const REFRESH_TOKEN_KEY = "ega.auth.refresh_token";

export type TokenPair = {
  accessToken: string;
  /** Rotating refresh token; keep the previous one when the server omits it. */
  refreshToken?: string;
};

export type TokenStorage = {
  getAccessToken(): Promise<string | null>;
  getRefreshToken(): Promise<string | null>;
  setTokens(tokens: TokenPair): Promise<void>;
  clear(): Promise<void>;
};

export type RefreshOutcome =
  | { status: "refreshed"; tokens: TokenPair }
  | { status: "expired" }
  | { status: "unavailable" };

export type RefreshRequest = (refreshToken: string) => Promise<RefreshOutcome>;

export type RefreshDependencies = {
  storage: TokenStorage;
  requestRefresh: RefreshRequest;
};

async function defaultStorage(): Promise<TokenStorage> {
  // Lazy so pure unit tests never load the native SecureStore module.
  const { secureStoreTokenStorage } = await import("./secure-store");
  return secureStoreTokenStorage;
}

async function defaultRefreshRequest(refreshToken: string): Promise<RefreshOutcome> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/api/auth/refresh`, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken }),
    });
  } catch {
    // Offline or transport failure: keep the session, do not sign the user out.
    return { status: "unavailable" };
  }

  if (response.status === 400 || response.status === 401) {
    return { status: "expired" };
  }
  if (!response.ok) {
    return { status: "unavailable" };
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { status: "unavailable" };
  }

  if (!isMobileAuthRefreshResponse(body)) {
    return { status: "unavailable" };
  }

  return {
    status: "refreshed",
    tokens: {
      accessToken: body.session.accessToken,
      refreshToken: body.session.refreshToken,
    },
  };
}

/**
 * Build a single-flight refresh function. Every caller awaiting the same
 * in-flight attempt gets the same promise/result; the next call after it
 * settles starts a new attempt.
 */
export function createSingleFlightRefresh(
  resolveDependencies: () => Promise<RefreshDependencies>,
): () => Promise<boolean> {
  let inFlight: Promise<boolean> | null = null;

  return () => {
    if (inFlight) return inFlight;

    inFlight = (async () => {
      try {
        const { storage, requestRefresh } = await resolveDependencies();
        const refreshToken = await storage.getRefreshToken();
        if (!refreshToken) return false;

        const outcome = await requestRefresh(refreshToken);
        if (outcome.status === "refreshed") {
          await storage.setTokens(outcome.tokens);
          return true;
        }
        if (outcome.status === "expired") {
          await storage.clear();
        }
        return false;
      } catch {
        return false;
      } finally {
        inFlight = null;
      }
    })();

    return inFlight;
  };
}

const refreshSingleFlight = createSingleFlightRefresh(async () => ({
  storage: await defaultStorage(),
  requestRefresh: defaultRefreshRequest,
}));

/** Shared by every 401: at most one refresh request is in flight. */
export function refreshAccessToken(): Promise<boolean> {
  return refreshSingleFlight();
}

export async function getAccessToken(): Promise<string | null> {
  return (await defaultStorage()).getAccessToken();
}

export async function getRefreshToken(): Promise<string | null> {
  return (await defaultStorage()).getRefreshToken();
}

export async function saveSession(tokens: TokenPair): Promise<void> {
  await (await defaultStorage()).setTokens(tokens);
}

/** Logout/local sign-out: removes both token entries. */
export async function clearSession(): Promise<void> {
  await (await defaultStorage()).clear();
}
