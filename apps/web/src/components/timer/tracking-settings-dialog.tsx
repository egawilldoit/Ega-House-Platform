"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Bell, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  useWebTrackingSettings,
  updateWebTrackingSettings,
} from "@/lib/tracking/use-web-tracking-settings";
import {
  normalizeWebTrackingSettings,
  type WebTrackingSettings,
} from "@/lib/tracking/settings";

const WEEKDAYS = [
  { value: 1, label: "Mon" },
  { value: 2, label: "Tue" },
  { value: 3, label: "Wed" },
  { value: 4, label: "Thu" },
  { value: 5, label: "Fri" },
  { value: 6, label: "Sat" },
  { value: 7, label: "Sun" },
] as const;

const CLOCK_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

type TrackingSettingsPanelProps = {
  initialSettings: WebTrackingSettings;
  onClose: () => void;
};

function FieldCard({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2 rounded-[var(--radius-md)] border border-[var(--ega-border)] bg-[var(--ega-surface-subtle)] p-4">
      <p className="glass-label">{label}</p>
      {children}
    </section>
  );
}

function TrackingSettingsPanel({
  initialSettings,
  onClose,
}: TrackingSettingsPanelProps) {
  const formId = useId();
  const [draft, setDraft] = useState(initialSettings);
  const [nudgeValue, setNudgeValue] = useState(
    String(initialSettings.schedule.nudgeMinutes),
  );
  const [scheduleError, setScheduleError] = useState<string | null>(null);
  const [notificationMessage, setNotificationMessage] = useState<string | null>(
    null,
  );
  // Read browser notification support after hydration so server and first
  // client markup agree; the panel is only mounted when opened on the client.
  const [browserChecked, setBrowserChecked] = useState(false);
  const [permissionOverride, setPermissionOverride] =
    useState<NotificationPermission | null>(null);
  useEffect(() => {
    setBrowserChecked(true);
  }, []);

  const persistPatch = (
    partial: Partial<WebTrackingSettings>,
  ): WebTrackingSettings => {
    const next = updateWebTrackingSettings(partial);
    setDraft(next);
    return next;
  };

  const updateSchedule = (patch: Partial<WebTrackingSettings["schedule"]>) => {
    const nextSchedule = { ...draft.schedule, ...patch };
    if (
      !CLOCK_PATTERN.test(nextSchedule.start) ||
      !CLOCK_PATTERN.test(nextSchedule.end)
    ) {
      setDraft({ ...draft, schedule: nextSchedule });
      setScheduleError("Choose a valid start and end time.");
      return;
    }
    if (nextSchedule.start >= nextSchedule.end) {
      setDraft({ ...draft, schedule: nextSchedule });
      setScheduleError("End time must be after the start time.");
      return;
    }
    setScheduleError(null);
    const normalized = normalizeWebTrackingSettings({
      ...draft,
      schedule: nextSchedule,
    });
    setDraft(normalized);
    updateWebTrackingSettings(normalized);
    setNudgeValue(String(normalized.schedule.nudgeMinutes));
  };

  let permission: NotificationPermission | null = null;
  if (browserChecked && typeof Notification !== "undefined") {
    permission = permissionOverride ?? Notification.permission;
  }
  const notificationsSupported = permission !== null;
  const notificationsOn =
    draft.notifications && permission === "granted";

  const requestNotifications = () => {
    if (typeof Notification === "undefined") {
      persistPatch({ notifications: false });
      setNotificationMessage("This browser does not support notifications.");
      return;
    }
    if (Notification.permission === "denied") {
      setPermissionOverride("denied");
      persistPatch({ notifications: false });
      setNotificationMessage(
        "Notifications are blocked in your browser settings.",
      );
      return;
    }
    if (Notification.permission === "granted") {
      setPermissionOverride("granted");
      persistPatch({ notifications: true });
      setNotificationMessage(null);
      return;
    }
    try {
      let handled = false;
      const handlePermission = (nextPermission: NotificationPermission) => {
        if (handled) return;
        handled = true;
        setPermissionOverride(nextPermission);
        if (nextPermission === "granted") {
          persistPatch({ notifications: true });
          setNotificationMessage(null);
        } else if (nextPermission === "denied") {
          persistPatch({ notifications: false });
          setNotificationMessage(
            "Notifications are blocked in your browser settings.",
          );
        } else {
          persistPatch({ notifications: false });
          setNotificationMessage("Notifications were not enabled.");
        }
      };
      Promise.resolve(Notification.requestPermission())
        .then(handlePermission)
        .catch(() => {
          if (handled) return;
          handled = true;
          persistPatch({ notifications: false });
          setNotificationMessage("Notifications could not be enabled.");
        });
    } catch {
      persistPatch({ notifications: false });
      setNotificationMessage("Notifications could not be enabled.");
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-start justify-between gap-4 border-b border-[var(--ega-border)] px-5 pb-4 pt-5 sm:px-6">
        <div className="min-w-0 space-y-1.5">
          <DialogPrimitive.Title className="text-[length:var(--text-section)] font-semibold tracking-[var(--tracking-tight)] text-[color:var(--ega-text)]">
            Tracking reminders
          </DialogPrimitive.Title>
          <DialogPrimitive.Description className="text-[length:var(--text-body)] leading-[var(--leading-relaxed)] text-[color:var(--ega-text-secondary)]">
            Remind yourself when no timer is running during work hours.
          </DialogPrimitive.Description>
        </div>
        <DialogPrimitive.Close asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-9 w-9 shrink-0 rounded-full p-0"
            aria-label="Close tracking reminders"
            onClick={onClose}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </DialogPrimitive.Close>
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4 sm:px-6">
        <FieldCard label="Reminders">
          <label className="flex items-center gap-2 text-[length:var(--text-body)] text-[color:var(--ega-text)]">
            <input
              type="checkbox"
              checked={draft.enabled}
              onChange={(event) =>
                persistPatch({ enabled: event.target.checked })
              }
              className="h-4 w-4 accent-[var(--ega-accent)]"
            />
            Show the no-timer bar and send nudges
          </label>
        </FieldCard>

        <FieldCard label="Work days">
          <fieldset>
            <legend className="sr-only">Work days</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {WEEKDAYS.map((day) => {
                const checked = draft.schedule.weekdays.includes(day.value);
                return (
                  <label
                    key={day.value}
                    className="flex items-center gap-1.5 text-[length:var(--text-meta-lg)] text-[color:var(--ega-text)]"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(event) => {
                        const nextDays = event.target.checked
                          ? [...draft.schedule.weekdays, day.value]
                          : draft.schedule.weekdays.filter(
                              (value) => value !== day.value,
                            );
                        updateSchedule({ weekdays: nextDays });
                      }}
                      className="h-4 w-4 accent-[var(--ega-accent)]"
                    />
                    {day.label}
                  </label>
                );
              })}
            </div>
          </fieldset>
        </FieldCard>

        <FieldCard label="Work hours">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${formId}-start`} className="form-label">
                Start time
              </label>
              <input
                id={`${formId}-start`}
                type="time"
                value={draft.schedule.start}
                onChange={(event) =>
                  updateSchedule({ start: event.target.value })
                }
                className="input-instrument h-9 w-full text-sm"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${formId}-end`} className="form-label">
                End time
              </label>
              <input
                id={`${formId}-end`}
                type="time"
                value={draft.schedule.end}
                onChange={(event) =>
                  updateSchedule({ end: event.target.value })
                }
                className="input-instrument h-9 w-full text-sm"
              />
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${formId}-nudge`} className="form-label">
              Nudge every (minutes)
            </label>
            <input
              id={`${formId}-nudge`}
              type="number"
              min={15}
              max={720}
              step={15}
              value={nudgeValue}
              onChange={(event) => {
                const nextValue = event.target.value;
                setNudgeValue(nextValue);
                const parsed = Number(nextValue);
                if (
                  nextValue.trim() !== "" &&
                  Number.isInteger(parsed) &&
                  parsed >= 15 &&
                  parsed <= 720
                ) {
                  setScheduleError(null);
                  const next = normalizeWebTrackingSettings({
                    ...draft,
                    schedule: { ...draft.schedule, nudgeMinutes: parsed },
                  });
                  setDraft(next);
                  updateWebTrackingSettings(next);
                }
              }}
              onBlur={() => {
                setNudgeValue(String(draft.schedule.nudgeMinutes));
              }}
              aria-describedby={`${formId}-nudge-help`}
              className="input-instrument h-9 w-full max-w-[10rem] text-sm"
            />
            <p
              id={`${formId}-nudge-help`}
              className="text-[length:var(--text-meta)] text-[color:var(--ega-text-tertiary)]"
            >
              15 to 720 minutes, counted from the last stop or work-day start.
            </p>
          </div>
          {scheduleError ? (
            <p role="alert" className="feedback-block feedback-block-error px-3 py-2">
              {scheduleError}
            </p>
          ) : null}
        </FieldCard>

        <FieldCard label="Browser notifications">
          <p className="text-[length:var(--text-meta-lg)] text-[color:var(--ega-text-secondary)]">
            {!notificationsSupported
              ? "This browser does not support notifications."
              : permission === "denied"
                ? "Notifications are blocked in your browser settings."
                : notificationsOn
                  ? "Browser notifications are on while a workspace tab is open."
                  : "Off. Enable to get nudges while a workspace tab is open."}
          </p>
          {notificationsOn ? (
            <div>
              <Button
                type="button"
                variant="muted"
                size="sm"
                onClick={() => {
                  persistPatch({ notifications: false });
                  setNotificationMessage(null);
                }}
              >
                Turn off notifications
              </Button>
            </div>
          ) : (
            <div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={!notificationsSupported || permission === "denied"}
                onClick={requestNotifications}
              >
                Enable browser notifications
              </Button>
            </div>
          )}
          {notificationMessage ? (
            <p role="status" className="text-[length:var(--text-meta)] text-[color:var(--ega-text-secondary)]">
              {notificationMessage}
            </p>
          ) : null}
        </FieldCard>
      </div>

      <div className="flex shrink-0 items-center justify-end border-t border-[var(--ega-border)] px-5 py-4 sm:px-6">
        <DialogPrimitive.Close asChild>
          <Button type="button" size="md" onClick={onClose}>
            Done
          </Button>
        </DialogPrimitive.Close>
      </div>
    </div>
  );
}

export function TrackingSettingsDialog() {
  const settings = useWebTrackingSettings();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const wasOpenRef = useRef(false);
  const [initialSettings, setInitialSettings] =
    useState<WebTrackingSettings>(settings);

  useEffect(() => {
    if (wasOpenRef.current && !open) {
      triggerRef.current?.focus();
    }
    wasOpenRef.current = open;
  }, [open]);

  return (
    <DialogPrimitive.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (nextOpen) {
          setInitialSettings(settings);
        }
        setOpen(nextOpen);
      }}
    >
      <DialogPrimitive.Trigger asChild>
        <Button
          ref={triggerRef}
          type="button"
          variant="muted"
          size="md"
          className="flex h-8 items-center gap-1.5 px-3 text-sm"
          aria-label="Reminders"
          title="Reminders"
        >
          <Bell className="h-3.5 w-3.5" aria-hidden="true" />
          Reminders
        </Button>
      </DialogPrimitive.Trigger>

      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[90] bg-[var(--ega-overlay)] transition-opacity" />
        <DialogPrimitive.Content
          aria-label="Tracking reminders"
          onCloseAutoFocus={(event) => {
            if (!triggerRef.current) return;
            event.preventDefault();
            triggerRef.current.focus();
          }}
          className="fixed left-1/2 top-1/2 z-[91] flex max-h-[min(50rem,calc(100dvh-2rem))] w-[calc(100vw-2rem)] max-w-[32rem] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl border border-[var(--ega-border)] bg-[var(--ega-surface)] shadow-[var(--ega-shadow-lg)] outline-none"
        >
          {open ? (
            <TrackingSettingsPanel
              initialSettings={initialSettings}
              onClose={() => setOpen(false)}
            />
          ) : null}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
