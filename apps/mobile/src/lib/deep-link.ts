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
