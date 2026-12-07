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
export const REFRESH_TIMEOUT_MS = 15_000;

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

/** Narrow fetch surface so tests can drive refresh without a native runtime. */
export type RefreshFetch = (
  input: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
) => Promise<Response>;

export type RefreshRequestOptions = {
  baseUrl?: string;
  timeoutMs?: number;
  fetch?: RefreshFetch;
};

export type SessionChangeReason = "signed-in" | "signed-out";
export type SessionChangeEvent = { reason: SessionChangeReason };
export type SessionChangeListener = (event: SessionChangeEvent) => void;

const sessionChangeListeners = new Set<SessionChangeListener>();

/**
 * Subscribe to local session transitions (sign-in, sign-out, or a terminal
 * 401 cleanup) so navigation can react without polling SecureStore.
 */
export function subscribeSessionChange(listener: SessionChangeListener): () => void {
  sessionChangeListeners.add(listener);
  return () => {
    sessionChangeListeners.delete(listener);
  };
}

function emitSessionChange(reason: SessionChangeReason): void {
  for (const listener of [...sessionChangeListeners]) {
    try {
      listener({ reason });
    } catch {
      // One broken listener must not block the others or the caller.
    }
  }
}

async function defaultStorage(): Promise<TokenStorage> {
  // Lazy so pure unit tests never load the native SecureStore module.
  const { secureStoreTokenStorage } = await import("./secure-store");
  return secureStoreTokenStorage;
}

/**
 * Build the refresh request with a bounded timeout, matching the HTTP
 * transport. A stalled network can therefore never hang the single-flight
 * refresh forever.
 */
export function createRefreshRequest(options: RefreshRequestOptions = {}): RefreshRequest {
  const baseUrl = options.baseUrl ?? API_BASE_URL;
  const timeoutMs = options.timeoutMs ?? REFRESH_TIMEOUT_MS;
  const fetchImpl: RefreshFetch =
    options.fetch ?? ((input, init) => globalThis.fetch(input, init));

  return async (refreshToken) => {
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    if (timeoutMs > 0) {
      timeout = setTimeout(() => controller.abort(new Error("Refresh timed out.")), timeoutMs);
    }

    try {
      const response = await fetchImpl(`${baseUrl}/api/auth/refresh`, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken }),
        signal: controller.signal,
      });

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
    } catch {
      // Offline, aborted, or timed out: keep the session for a later retry.
      return { status: "unavailable" };
    } finally {
      if (timeout !== undefined) clearTimeout(timeout);
    }
  };
}

const defaultRefreshRequest = createRefreshRequest();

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
  emitSessionChange("signed-in");
}

/** Logout/local sign-out: removes both token entries and notifies listeners. */
export async function clearSession(): Promise<void> {
  try {
    await (await defaultStorage()).clear();
  } finally {
    emitSessionChange("signed-out");
  }
}
