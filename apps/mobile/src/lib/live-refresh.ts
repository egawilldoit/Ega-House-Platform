/**
 * Work also happens in the browser, and nothing pushes those changes to the
 * phone, so visible data is re-read while the app is in the foreground.
 * TanStack pauses these intervals when the app is in the background.
 *
 * The timer workspace is the one fast poll: a changed session refreshes
 * today's sessions, the tasks, and the planned nudges (`useTimerReconciliation`).
 */
export const TIMER_REFRESH_MS = 10_000;
export const TASKS_REFRESH_MS = 20_000;
export const SECONDARY_REFRESH_MS = 60_000;
