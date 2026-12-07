/**
 * HTTP mechanics for @ega/api-client.
 *
 * Pure global-fetch request plumbing: URL building, Authorization header
 * injection from caller-supplied token callbacks, JSON body handling, and
 * mapping of the server's error envelope to typed ApiResult values. The
 * client owns NO storage, platform SDK, or session state.
 */

import {
  errorResult,
  okResult,
  parseErrorEnvelope,
  type ApiErrorPayload,
  type ApiResult,
} from "./errors";

export type FetchLike = (
  input: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
) => Promise<Response>;

/** Bounded default so a stalled request cannot hang a mobile screen forever. */
export const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;

export type TokenProvider = () => string | Promise<string | null>;
export type RefreshAccessToken = () => boolean | Promise<boolean>;
export type AuthErrorHandler = (error: ApiErrorPayload) => void;

export type HttpClientOptions = {
  baseUrl: string;
  getAccessToken: TokenProvider;
  /** Caller-owned refresh operation. Returns true only when a fresh token is available. */
  refreshAccessToken?: RefreshAccessToken;
  onAuthError?: AuthErrorHandler;
  fetch?: FetchLike;
};

/** The six codes the transport can answer with. */
export type ServerErrorCode =
  | "UNAUTHENTICATED"
  | "VALIDATION"
  | "NOT_FOUND"
  | "CONFLICT"
  | "FORBIDDEN"
  | "INTERNAL";

export type HttpRequestOptions = {
  /** Relative path under the base URL, e.g. `/api/projects`. */
  path: string;
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  /** Repeatable query values (e.g. several `filter` entries) are supported. */
  query?: Record<string, string | string[] | undefined>;
  body?: unknown;
  /** Requests outside `/api/*` (e.g. `/health`) do not carry a token. */
  authenticated?: boolean;
  headers?: Record<string, string>;
  /** Caller cancellation, combined with the bounded timeout below. */
  signal?: AbortSignal;
  /**
   * Upper bound for this attempt. Defaults to 15s; pass `0` to disable the
   * bound and rely on the caller signal alone.
   */
  timeoutMs?: number;
};

export class HttpClient {
  private readonly baseUrl: string;
  private readonly getAccessToken: TokenProvider;
  private readonly refreshAccessToken: RefreshAccessToken | undefined;
  private readonly onAuthError: AuthErrorHandler | undefined;
  private readonly fetch: FetchLike;

  constructor(options: HttpClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.getAccessToken = options.getAccessToken;
    this.refreshAccessToken = options.refreshAccessToken;
    this.onAuthError = options.onAuthError;
    this.fetch = options.fetch ?? (globalThis.fetch as FetchLike);
  }

  private buildUrl(
    path: string,
    query: Record<string, string | string[] | undefined> | undefined,
  ): string {
    const url = `${this.baseUrl}${path.startsWith("/") ? path : `/${path}`}`;
    if (!query) return url;

    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined) continue;
      if (Array.isArray(value)) {
        for (const entry of value) params.append(key, entry);
      } else {
        params.set(key, value);
      }
    }
    const encoded = params.toString();
    return encoded.length > 0 ? `${url}?${encoded}` : url;
  }

  async request<T>(options: HttpRequestOptions): Promise<ApiResult<T>> {
    return this.requestAttempt<T>(options, true);
  }

  private async requestAttempt<T>(
    options: HttpRequestOptions,
    allowRefresh: boolean,
  ): Promise<ApiResult<T>> {
    const {
      path,
      method = "GET",
      query,
      body,
      authenticated = true,
      headers: extraHeaders,
      signal,
      timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
    } = options;

    if (signal?.aborted) {
      return errorResult({
        code: "NETWORK",
        message: "Request was aborted.",
        status: 0,
      });
    }

    let token: string | null = null;
    if (authenticated) {
      try {
        token = await this.getAccessToken();
      } catch {
        token = null;
      }
      if (!token) {
        return errorResult({
          code: "UNAUTHENTICATED",
          message: "Authentication required.",
          status: 401,
        });
      }
    }

    const headers: Record<string, string> = { Accept: "application/json", ...(extraHeaders ?? {}) };
    if (authenticated && token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";

    // Combine caller cancellation with a bounded timeout on one controller.
    // The timer is always cleared, including when fetch rejects or resolves.
    const controller = new AbortController();
    let timedOut = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const abortFromCaller = () => controller.abort(signal?.reason);
    if (signal) {
      if (signal.aborted) controller.abort(signal.reason);
      else signal.addEventListener("abort", abortFromCaller, { once: true });
    }
    if (timeoutMs > 0 && !controller.signal.aborted) {
      timeout = setTimeout(() => {
        timedOut = true;
        controller.abort(new Error("Request timed out."));
      }, timeoutMs);
    }

    let response: Response;
    try {
      response = await this.fetch(this.buildUrl(path, query), {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: controller.signal,
      });
    } catch {
      if (timedOut) {
        return errorResult({
          code: "TIMEOUT",
          message: `Request timed out after ${timeoutMs}ms.`,
          status: 0,
        });
      }
      return errorResult({
        code: "NETWORK",
        message: signal?.aborted ? "Request was aborted." : "Network request failed.",
        status: 0,
      });
    } finally {
      if (timeout !== undefined) clearTimeout(timeout);
      signal?.removeEventListener("abort", abortFromCaller);
    }

    let parsed: unknown = null;
    try {
      parsed = await response.json();
    } catch {
      parsed = null;
    }

    if (response.status >= 200 && response.status < 300) {
      return okResult(parsed as T);
    }

    const payload = parseErrorEnvelope(parsed, response.status);

    if (
      payload.code === "UNAUTHENTICATED" &&
      authenticated &&
      allowRefresh &&
      this.refreshAccessToken
    ) {
      let refreshed = false;
      try {
        refreshed = await this.refreshAccessToken();
      } catch {
        refreshed = false;
      }

      if (refreshed) {
        // One retry only. The retry reacquires the token from the caller-owned
        // provider and cannot refresh recursively.
        return this.requestAttempt<T>(options, false);
      }
    }

    if (payload.code === "UNAUTHENTICATED") {
      this.onAuthError?.(payload);
    }

    return errorResult(payload);
  }
}

export type { ApiResult };
