/** Shape shared by expo-linking's parse result and test fixtures. */
export type ParsedDeepLink = {
  hostname?: string | null;
  path?: string | null;
  queryParams?: Record<string, string | string[] | undefined> | null;
};

/**
 * `egahouse://timer?stopSessionId=...` parses with hostname `timer`; a
 * `egahouse:///timer` form puts it in the path. Accept both, nothing else.
 */
export function timerStopSessionId(parsed: ParsedDeepLink): string | null {
  const route = parsed.hostname || parsed.path?.replace(/^\/+/, "");
  if (route !== "timer") return null;

  const stopSessionId = parsed.queryParams?.stopSessionId;
  return typeof stopSessionId === "string" && stopSessionId.length > 0
    ? stopSessionId
    : null;
}

export type WidgetDeepLink =
  | { kind: "open-tasks" }
  | { kind: "create-task" }
  | { kind: "create-note" }
  | { kind: "open-timer" }
  | { kind: "continue-timer" };

/**
 * Home-screen widget routes. Accepts both the double-slash hostname form and
 * the triple-slash path form. A timer link carrying `stopSessionId` is left
 * to [timerStopSessionId] so the notification Stop flow stays the sole owner.
 */
export function parseWidgetDeepLink(parsed: ParsedDeepLink): WidgetDeepLink | null {
  const route = normalizedRoute(parsed);
  if (!route) return null;

  const action = parsed.queryParams?.action;
  const wantsCreate = action === "new";

  if (route === "tasks") return wantsCreate ? { kind: "create-task" } : { kind: "open-tasks" };
  if (route === "tasks/new") return { kind: "create-task" };
  if (route === "notes/new" || (route === "notes" && wantsCreate)) {
    return { kind: "create-note" };
  }
  if (route === "timer") {
    if (timerStopSessionId(parsed)) return null;
    const continueParam = parsed.queryParams?.continue;
    const wantsContinue =
      continueParam === "1" || (Array.isArray(continueParam) && continueParam.includes("1"));
    return wantsContinue ? { kind: "continue-timer" } : { kind: "open-timer" };
  }
  return null;
}

function normalizedRoute(parsed: ParsedDeepLink): string | null {
  const path = parsed.path?.replace(/^\/+/, "").replace(/\/+$/, "") ?? "";
  const hostname = parsed.hostname?.replace(/\/+$/, "") ?? "";
  const route = hostname ? (path ? `${hostname}/${path}` : hostname) : path;
  return route.length > 0 ? route : null;
}
