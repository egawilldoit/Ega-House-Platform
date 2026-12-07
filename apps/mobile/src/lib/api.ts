import {
  createEgaApiClient as createBaseApiClient,
  type ApiErrorPayload,
  type ApiResult,
  type EgaApiClient,
} from "@ega/api-client";

import { API_BASE_URL } from "./config";
import { clearSession, getAccessToken, refreshAccessToken } from "./session";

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
      void clearSession();
    },
  });
}

export function getApiClient(): EgaApiClient {
  client ??= createEgaApiClient();
  return client;
}

export type { EgaApiClient };
