import {
  createEgaApiClient as createBaseApiClient,
  type ApiErrorPayload,
  type ApiResult,
  type EgaApiClient,
} from "@ega/api-client";

import { API_BASE_URL } from "./config";
import { clearSession, getAccessToken, refreshAccessToken } from "./session";

export type AuthErrorDependencies = {
  clearSession: () => Promise<void>;
  clearQueryCaches: () => Promise<void>;
  /** Optional so older callers and tests stay source-compatible. */
  clearOutbox?: () => Promise<void>;
  /** Optional so older callers and tests stay source-compatible. */
  clearWidgetSnapshot?: () => Promise<void>;
};

const defaultAuthErrorDependencies: AuthErrorDependencies = {
  clearSession,
  async clearQueryCaches() {
    // Lazy: tests and non-cache callers never load AsyncStorage/expo-network.
    const { clearQueryCaches } = await import("./query-client");
    await clearQueryCaches();
  },
  async clearOutbox() {
    const { clearOutbox } = await import("./outbox");
    await clearOutbox();
  },
  async clearWidgetSnapshot() {
    // Lazy + guarded: a missing widget module must not block auth cleanup.
    try {
      const { clearWidgetSnapshot } = await import("../../modules/ega-widgets");
      clearWidgetSnapshot();
    } catch {
      // No widget module on this platform/build: nothing to wipe.
    }
  },
};

/**
 * Terminal auth failure: clear both SecureStore tokens and the in-memory plus
 * persisted TanStack Query caches. Dependencies are injectable for tests.
 */
export async function handleAuthError(
  dependencies: AuthErrorDependencies = defaultAuthErrorDependencies,
): Promise<void> {
  // A terminal auth failure must not leave one user's queued captures for the
  // next signed-in user to flush under their token, nor their tasks on the
  // home-screen widget.
  const work = [dependencies.clearSession(), dependencies.clearQueryCaches()];
  if (dependencies.clearOutbox) work.push(dependencies.clearOutbox());
  if (dependencies.clearWidgetSnapshot) work.push(dependencies.clearWidgetSnapshot());
  await Promise.allSettled(work);
}

/** Typed error thrown at the TanStack Query boundary. */
export class EgaApiError extends Error {
  readonly code: ApiErrorPayload["code"];
  readonly status: number;

  constructor(payload: ApiErrorPayload) {
    super(payload.message);
    this.name = "EgaApiError";
    this.code = payload.code;
    this.status = payload.status;
  }
}

/** Turn an ApiResult into data or a thrown typed error for query/mutation fns. */
export function unwrapApiResult<T>(result: ApiResult<T>): T {
  if (result.ok) return result.data;
  throw new EgaApiError(result.error);
}

let client: EgaApiClient | null = null;

/** Single mobile API client wired to SecureStore session state. */
export function createEgaApiClient(): EgaApiClient {
  return createBaseApiClient({
    baseUrl: API_BASE_URL,
    getAccessToken: () => getAccessToken(),
    refreshAccessToken: () => refreshAccessToken(),
    onAuthError: () => {
      void handleAuthError();
    },
  });
}

export function getApiClient(): EgaApiClient {
  client ??= createEgaApiClient();
  return client;
}

export type { EgaApiClient };
