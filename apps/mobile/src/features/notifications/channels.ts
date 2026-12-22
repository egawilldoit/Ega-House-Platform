/**
 * Android notification channels and categories shared by the native timer
 * module and the JS registration code. Kept dependency-free so unit tests can
 * assert the IDs.
 */
export const ACTIVE_TIMER_CHANNEL_ID = "ega_active_timer_v2";
export const REMINDERS_CHANNEL_ID = "ega_reminders";
export const TRACKING_NUDGES_CHANNEL_ID = "ega_tracking_nudges";

export const TRACKING_NUDGE_CATEGORY_ID = "ega_tracking_nudge";
export const TRACKING_ACTION_CONTINUE = "continue";
export const TRACKING_ACTION_NOT_TODAY = "not-today";
