export type QuickReminderPreset = "in1h" | "tonight" | "tomorrow9am";

function pad2(value: number): string {
  return value.toString().padStart(2, "0");
}

/** Local `YYYY-MM-DDTHH:mm`, the shape the reminder input accepts. */
function toLocalDateTimeInput(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(
    date.getHours(),
  )}:${pad2(date.getMinutes())}`;
}

/**
 * Resolve a one-tap reminder preset in the device's local time.
 *
 * `tonight` means the next 8 PM: today when it is still ahead, otherwise
 * tomorrow, so a preset never produces a reminder in the past.
 */
export function computeQuickReminderIso(
  preset: QuickReminderPreset,
  now = new Date(),
): string {
  const date = new Date(now.getTime());

  switch (preset) {
    case "in1h":
      date.setTime(now.getTime() + 60 * 60 * 1000);
      break;
    case "tonight":
      date.setHours(20, 0, 0, 0);
      if (date.getTime() <= now.getTime()) date.setDate(date.getDate() + 1);
      break;
    case "tomorrow9am":
      date.setDate(date.getDate() + 1);
      date.setHours(9, 0, 0, 0);
      break;
  }

  return toLocalDateTimeInput(date);
}
