import {
  getLocalDayWindow,
  getLocalWallTimeParts,
  getTimezoneOffsetMinutes,
  zonedWallTimeToUtcIso,
} from "./time-context";

export type RoutineKind = "core" | "optional" | "break";
export type WorkBlockStatus = "planned" | "active" | "completed" | "skipped";

export type RoutineFields = {
  title: string;
  kind: RoutineKind;
  weekdays: number[];
  startLocalTime: string;
  endLocalTime: string;
  budgetMinutes: number;
  projectId: string | null;
  areaId: string | null;
  sortOrder: number;
  enabled: boolean;
};

export type RoutineBlock = RoutineFields & { id: string };
export type WorkBlockFields = Pick<RoutineFields, "title" | "budgetMinutes" | "projectId" | "areaId" | "sortOrder"> & {
  localDate: string;
  routineBlockId: string | null;
  kind: RoutineKind | "meeting";
  startsAt: string;
  endsAt: string;
};
export type DailyWorkBlock = WorkBlockFields & {
  id: string;
  status: WorkBlockStatus;
  updatedAt: string | null;
};

export function validateRoutineBlock(input: RoutineFields): Partial<Record<keyof RoutineFields, string>> {
  const errors: Partial<Record<keyof RoutineFields, string>> = {};
  const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  if (!input.title.trim()) errors.title = "Enter a title.";
  if (!["core", "optional", "break"].includes(input.kind)) errors.kind = "Select a block kind.";
  if (
    !input.weekdays.length ||
    input.weekdays.some((day) => !Number.isInteger(day) || day < 1 || day > 7) ||
    new Set(input.weekdays).size !== input.weekdays.length
  ) errors.weekdays = "Select one or more weekdays.";
  if (!clock.test(input.startLocalTime)) errors.startLocalTime = "Enter a start time.";
  if (!clock.test(input.endLocalTime) || input.endLocalTime <= input.startLocalTime) {
    errors.endLocalTime = "Enter an end time after the start time.";
  }
  if (!Number.isInteger(input.budgetMinutes) || input.budgetMinutes < 0 || input.budgetMinutes > 2147483647) {
    errors.budgetMinutes = "Enter a whole number of minutes between 0 and 2147483647.";
  }
  if (!Number.isInteger(input.sortOrder) || input.sortOrder < 0 || input.sortOrder > 2147483647) {
    errors.sortOrder = "Enter a valid sort position.";
  }
  return errors;
}

function resolveRoutineTime(date: string, time: string, timezone: string): string {
  const wallMs = Date.parse(`${date}T${time}:00Z`);
  const offsets = [-86400000, 0, 86400000].map((shift) =>
    getTimezoneOffsetMinutes(new Date(wallMs + shift), timezone),
  );
  const candidates = offsets.map((offset) => new Date(wallMs - offset * 60000).toISOString());
  const exact = candidates.filter((iso) => {
    const parts = getLocalWallTimeParts(iso, timezone);
    return parts?.date === date && parts.time === time;
  }).sort();
  if (exact[0]) return exact[0];

  // In a gap, move to the first real wall minute after the requested time.
  for (let minute = wallMs + 60000; new Date(minute).toISOString().startsWith(date); minute += 60000) {
    const next = new Date(minute).toISOString().slice(11, 16);
    try {
      return zonedWallTimeToUtcIso({ date, time: next, timezone });
    } catch {
      continue;
    }
  }
  return getLocalDayWindow(timezone, date).endUtcIso;
}

export function projectRoutineBlocks(
  blocks: readonly RoutineBlock[],
  localDate: string,
  requestedTimezone: string,
): DailyWorkBlock[] {
  const { timezone } = getLocalDayWindow(requestedTimezone, localDate);
  const weekday = new Date(`${localDate}T12:00:00Z`).getUTCDay() || 7;
  return blocks.flatMap((block): DailyWorkBlock[] => {
    if (!block.enabled || !block.weekdays.includes(weekday)) return [];
    const startsAt = resolveRoutineTime(localDate, block.startLocalTime, timezone);
    const endsAt = resolveRoutineTime(localDate, block.endLocalTime, timezone);
    if (startsAt >= endsAt) return [];
    return [{
      id: block.id, routineBlockId: block.id, localDate, startsAt, endsAt,
      title: block.title, kind: block.kind, budgetMinutes: block.budgetMinutes,
      projectId: block.projectId, areaId: block.areaId, sortOrder: block.sortOrder,
      status: "planned", updatedAt: null,
    }];
  }).sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));
}

export function canTransitionWorkBlock(from: WorkBlockStatus, to: WorkBlockStatus): boolean {
  return (from === "planned" && to === "active") ||
    ((from === "planned" || from === "active") && (to === "completed" || to === "skipped"));
}
