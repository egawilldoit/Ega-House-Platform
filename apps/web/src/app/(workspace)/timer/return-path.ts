const TIMER_PATH = "/timer";
const WORKSPACE_ROOTS = [
  "/timer",
  "/dashboard",
  "/tasks",
  "/today",
  "/goals",
  "/review",
  "/analytics",
  "/favorites",
  "/money",
  "/settings",
] as const;
const RETURN_PATH_BASE_URL = "https://egawilldoit.online";

export function getTimerActionReturnPath(rawReturnTo: unknown) {
  const returnTo = String(rawReturnTo ?? "").trim();

  if (returnTo.startsWith("/") && !returnTo.startsWith("//")) {
    try {
      const pathname = new URL(returnTo, RETURN_PATH_BASE_URL).pathname;
      if (
        WORKSPACE_ROOTS.some(
          (root) => pathname === root || pathname.startsWith(`${root}/`),
        )
      ) {
        return returnTo;
      }
    } catch {
      return TIMER_PATH;
    }
  }

  return TIMER_PATH;
}
