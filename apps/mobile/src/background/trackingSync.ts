/**
 * Reload the timer and tasks, then replan every local notification.
 * Called after any timer change, on foreground, by the background task, and by
 * the headless Stop. Never throws.
 */
export async function syncTracking(): Promise<void> {
  // Implemented by the background sync slice.
}
