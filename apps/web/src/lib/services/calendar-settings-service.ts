import { isVerifiedCalendarDestination } from "@ega/application";
import {
  DEFAULT_CALENDAR_REMINDER_MINUTES,
  normalizeCalendarReminderMinutes,
} from "@ega/domain";

import { getVerifiedUserId } from "@/lib/services/auth-service";
import { createClient } from "@/lib/supabase/server";
import { encryptCalendarToken } from "@/lib/services/calendar-token-crypto";

type SupabaseServerClient = Awaited<ReturnType<typeof createClient>>;

export const GOOGLE_CALENDAR_PROVIDER = "google";
export {
  DEFAULT_CALENDAR_REMINDER_MINUTES,
  MAX_CALENDAR_REMINDER_MINUTES,
  normalizeCalendarReminderMinutes,
} from "@ega/domain";

export type CalendarIntegrationSettingsView = {
  connected: boolean;
  needsReconnect: boolean;
  googleAccountEmail: string | null;
  scheduledTaskSyncEnabled: boolean;
  defaultReminderMinutes: number;
  calendarId?: string;
};

export type CalendarTaskFormDefaults = {
  calendarSyncEnabled: boolean;
  calendarReminderMinutes: number;
};

type CalendarSettingsSafeRow = {
  owner_user_id: string;
  provider: string;
  google_account_email: string | null;
  google_account_subject: string | null;
  reconnect_required_at: string | null;
  scheduled_task_sync_enabled: boolean | null;
  default_reminder_minutes: number | null;
  calendar_id: string | null;
  connected_at: string | null;
  disconnected_at: string | null;
};

type CalendarSettingsSecretRow = CalendarSettingsSafeRow & {
  updated_at: string;
  access_token_encrypted: string | null;
  refresh_token_encrypted: string | null;
  token_expires_at: string | null;
};

export type GoogleCalendarTokenConnectionInput = {
  accessToken: string;
  refreshToken?: string | null;
  expiresInSeconds?: number | null;
  googleAccountEmail?: string | null;
  googleAccountSubject?: string | null;
};

const CALENDAR_SETTINGS_SAFE_SELECT =
  "owner_user_id, provider, google_account_email, google_account_subject, reconnect_required_at, scheduled_task_sync_enabled, default_reminder_minutes, calendar_id, connected_at, disconnected_at";

function getDisconnectedSettings(): CalendarIntegrationSettingsView {
  return {
    connected: false,
    needsReconnect: false,
    googleAccountEmail: null,
    scheduledTaskSyncEnabled: false,
    defaultReminderMinutes: DEFAULT_CALENDAR_REMINDER_MINUTES,
  };
}

function normalizeCalendarSettingsRow(
  row: CalendarSettingsSafeRow | null,
): CalendarIntegrationSettingsView {
  if (!row) {
    return getDisconnectedSettings();
  }

  const connected = Boolean(row.connected_at && !row.disconnected_at);

  return {
    connected,
    needsReconnect: connected && Boolean(
      row.reconnect_required_at || !isVerifiedCalendarDestination({
        accountEmail: row.google_account_email,
        accountSubject: row.google_account_subject,
        calendarId: normalizeCalendarId(row.calendar_id),
      }),
    ),
    googleAccountEmail: connected ? row.google_account_email : null,
    scheduledTaskSyncEnabled: Boolean(row.scheduled_task_sync_enabled),
    defaultReminderMinutes: normalizeCalendarReminderMinutes(
      row.default_reminder_minutes,
    ),
    calendarId: normalizeCalendarId(row.calendar_id),
  };
}

async function resolveSupabaseClient(supabase?: SupabaseServerClient) {
  if (supabase) {
    return supabase;
  }

  return createClient();
}

async function resolveCalendarSettingsWriteClient(supabase?: SupabaseServerClient) {
  if (supabase) {
    return supabase;
  }

  const { getSupabaseServiceClient } = await import("@/lib/supabase/service");
  return getSupabaseServiceClient();
}

async function requireAuthenticatedUserId(supabase: SupabaseServerClient) {
  // Explicit verification, memoized only within this request (see auth-service).
  const userId = await getVerifiedUserId({ supabase });

  if (!userId) {
    return {
      errorMessage: "Sign in to manage Calendar settings.",
      userId: null,
    };
  }

  return {
    errorMessage: null,
    userId,
  };
}

export function normalizeCalendarId(value: unknown) {
  const normalized = String(value ?? "").trim();
  return normalized.length > 0 ? normalized : "primary";
}

export function getCalendarTaskFormDefaults(
  settings: CalendarIntegrationSettingsView,
): CalendarTaskFormDefaults {
  return {
    calendarSyncEnabled: settings.connected && settings.scheduledTaskSyncEnabled,
    calendarReminderMinutes: settings.defaultReminderMinutes,
  };
}

export function assertCalendarSettingsViewHasNoSecrets(
  settings: CalendarIntegrationSettingsView,
) {
  const serialized = JSON.stringify(settings);
  return (
    !serialized.includes("access_token") &&
    !serialized.includes("refresh_token") &&
    !serialized.includes("tokenExpires")
  );
}

function getTokenExpiresAtIso(
  expiresInSeconds: number | null | undefined,
  nowIso: string,
) {
  if (!expiresInSeconds || !Number.isFinite(expiresInSeconds)) {
    return null;
  }

  return new Date(
    new Date(nowIso).getTime() + Math.max(0, expiresInSeconds) * 1000,
  ).toISOString();
}

export async function getCalendarIntegrationSettings(options?: {
  supabase?: SupabaseServerClient;
}) {
  const supabase = await resolveSupabaseClient(options?.supabase);
  const authResult = await requireAuthenticatedUserId(supabase);

  if (authResult.errorMessage || !authResult.userId) {
    return {
      errorMessage: authResult.errorMessage,
      data: getDisconnectedSettings(),
    };
  }

  const { data, error } = await supabase
    .from("calendar_integration_settings")
    .select(CALENDAR_SETTINGS_SAFE_SELECT)
    .eq("owner_user_id", authResult.userId)
    .eq("provider", GOOGLE_CALENDAR_PROVIDER)
    .maybeSingle();

  if (error) {
    return {
      errorMessage: "Unable to load Calendar settings right now.",
      data: getDisconnectedSettings(),
    };
  }

  return {
    errorMessage: null,
    data: normalizeCalendarSettingsRow(data),
  };
}

export async function getCalendarIntegrationSecretSnapshot(options?: {
  supabase?: SupabaseServerClient;
}) {
  const supabase = await resolveSupabaseClient(options?.supabase);
  const authResult = await requireAuthenticatedUserId(supabase);

  if (authResult.errorMessage || !authResult.userId) {
    return { errorMessage: authResult.errorMessage, data: null };
  }

  const { data, error } = await supabase
    .from("calendar_integration_settings")
    .select(
      `${CALENDAR_SETTINGS_SAFE_SELECT}, access_token_encrypted, refresh_token_encrypted, token_expires_at, updated_at`,
    )
    .eq("owner_user_id", authResult.userId)
    .eq("provider", GOOGLE_CALENDAR_PROVIDER)
    .maybeSingle();

  if (error) {
    return {
      errorMessage: "Unable to load Calendar credentials right now.",
      data: null,
    };
  }

  return {
    errorMessage: null,
    data: data as CalendarSettingsSecretRow | null,
  };
}

export async function getCalendarIntegrationSecretSnapshotForOwner(
  ownerUserId: string,
  options?: { supabase?: SupabaseServerClient },
) {
  const supabase = await resolveSupabaseClient(options?.supabase);
  const normalizedOwnerUserId = ownerUserId.trim();

  if (!normalizedOwnerUserId) {
    return { errorMessage: "Calendar owner is required.", data: null };
  }

  const { data, error } = await supabase
    .from("calendar_integration_settings")
    .select(
      `${CALENDAR_SETTINGS_SAFE_SELECT}, access_token_encrypted, refresh_token_encrypted, token_expires_at, updated_at`,
    )
    .eq("owner_user_id", normalizedOwnerUserId)
    .eq("provider", GOOGLE_CALENDAR_PROVIDER)
    .maybeSingle();

  if (error) {
    return {
      errorMessage: "Unable to load Calendar credentials right now.",
      data: null,
    };
  }

  return {
    errorMessage: null,
    data: data as CalendarSettingsSecretRow | null,
  };
}

export async function updateCalendarIntegrationDefaults(
  input: {
    scheduledTaskSyncEnabled: unknown;
    defaultReminderMinutes: unknown;
    calendarId?: unknown;
  },
  options?: {
    supabase?: SupabaseServerClient;
    updatedAtIso?: string;
  },
) {
  const supabase = await resolveSupabaseClient(options?.supabase);
  const authResult = await requireAuthenticatedUserId(supabase);

  if (authResult.errorMessage || !authResult.userId) {
    return {
      errorMessage: authResult.errorMessage,
      data: getDisconnectedSettings(),
    };
  }

  const updatedAtIso = options?.updatedAtIso ?? new Date().toISOString();
  const updatePayload = {
    owner_user_id: authResult.userId,
    provider: GOOGLE_CALENDAR_PROVIDER,
    scheduled_task_sync_enabled: input.scheduledTaskSyncEnabled === "on",
    default_reminder_minutes: normalizeCalendarReminderMinutes(
      input.defaultReminderMinutes,
    ),
    ...(input.calendarId === undefined
      ? {}
      : { calendar_id: normalizeCalendarId(input.calendarId) }),
    updated_at: updatedAtIso,
  };
  const { data, error } = await supabase
    .from("calendar_integration_settings")
    .upsert(updatePayload, { onConflict: "owner_user_id,provider" })
    .select(CALENDAR_SETTINGS_SAFE_SELECT)
    .maybeSingle();

  if (error) {
    return {
      errorMessage: "Unable to save Calendar settings right now.",
      data: getDisconnectedSettings(),
    };
  }

  return {
    errorMessage: null,
    data: normalizeCalendarSettingsRow(data),
  };
}

export async function connectGoogleCalendarWithTokens(
  input: GoogleCalendarTokenConnectionInput,
  options?: {
    supabase?: SupabaseServerClient;
    updatedAtIso?: string;
  },
) {
  const supabase = await resolveSupabaseClient(options?.supabase);
  const authResult = await requireAuthenticatedUserId(supabase);

  if (authResult.errorMessage || !authResult.userId) {
    return {
      errorMessage: authResult.errorMessage,
      data: getDisconnectedSettings(),
    };
  }

  const accessToken = input.accessToken.trim();
  const refreshToken = input.refreshToken?.trim() ?? null;

  if (!accessToken) {
    return {
      errorMessage: "Google Calendar did not return an access token.",
      data: getDisconnectedSettings(),
    };
  }

  if (!refreshToken) {
    return {
      errorMessage:
        "Google Calendar did not return a refresh token. Reconnect and approve offline Calendar access.",
      data: getDisconnectedSettings(),
    };
  }

  const updatedAtIso = options?.updatedAtIso ?? new Date().toISOString();
  let data: CalendarSettingsSafeRow | null = null;
  let error: unknown = null;

  try {
    const writeSupabase = await resolveCalendarSettingsWriteClient(
      options?.supabase,
    );
    // A reconnect may replace the account represented by this owner's tokens.
    // Never retain a previous identity when the new token response did not
    // verify one; an unverified identity would make a later queue write look
    // destination-bound when the credentials are not.
    const writeResult = await writeSupabase
      .from("calendar_integration_settings")
      .upsert(
        {
          owner_user_id: authResult.userId,
          provider: GOOGLE_CALENDAR_PROVIDER,
          google_account_email: input.googleAccountEmail?.trim() || null,
          google_account_subject: input.googleAccountSubject?.trim() || null,
          access_token_encrypted: encryptCalendarToken(accessToken),
          refresh_token_encrypted: encryptCalendarToken(refreshToken),
          token_expires_at: getTokenExpiresAtIso(
            input.expiresInSeconds,
            updatedAtIso,
          ),
          connected_at: updatedAtIso,
          disconnected_at: null,
          reconnect_required_at: null,
          reconnect_required_reason: null,
          updated_at: updatedAtIso,
        },
        { onConflict: "owner_user_id,provider" },
      )
      .select(CALENDAR_SETTINGS_SAFE_SELECT)
      .maybeSingle();
    data = writeResult.data;
    error = writeResult.error;
  } catch (writeError) {
    error = writeError;
  }

  if (error) {
    return {
      errorMessage: "Unable to connect Google Calendar right now.",
      data: getDisconnectedSettings(),
    };
  }

  return {
    errorMessage: null,
    data: normalizeCalendarSettingsRow(data),
  };
}

export async function disconnectGoogleCalendar(options?: {
  supabase?: SupabaseServerClient;
  updatedAtIso?: string;
}) {
  const supabase = await resolveSupabaseClient(options?.supabase);
  const authResult = await requireAuthenticatedUserId(supabase);

  if (authResult.errorMessage || !authResult.userId) {
    return {
      errorMessage: authResult.errorMessage,
      data: getDisconnectedSettings(),
    };
  }

  const updatedAtIso = options?.updatedAtIso ?? new Date().toISOString();
  const { data, error } = await supabase
    .from("calendar_integration_settings")
    .upsert(
      {
        owner_user_id: authResult.userId,
        provider: GOOGLE_CALENDAR_PROVIDER,
        google_account_email: null,
        google_account_subject: null,
        access_token_encrypted: null,
        refresh_token_encrypted: null,
        token_expires_at: null,
        connected_at: null,
        disconnected_at: updatedAtIso,
        reconnect_required_at: null,
        reconnect_required_reason: null,
        scheduled_task_sync_enabled: false,
        updated_at: updatedAtIso,
      },
      { onConflict: "owner_user_id,provider" },
    )
    .select(CALENDAR_SETTINGS_SAFE_SELECT)
    .maybeSingle();

  if (error) {
    return {
      errorMessage: "Unable to disconnect Google Calendar right now.",
      data: getDisconnectedSettings(),
    };
  }

  return {
    errorMessage: null,
    data: normalizeCalendarSettingsRow(data),
  };
}
