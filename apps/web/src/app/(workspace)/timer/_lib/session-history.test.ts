import assert from "node:assert/strict";
import test from "node:test";

import {
  filterTimerSessionHistory,
  groupTimerSessionsByLocalDay,
  parseTimerSessionRange,
} from "./session-history";

const rows = [
  {
    id: "utc-tomorrow",
    projectName: "LIFE",
    startedAt: "2026-11-28T02:00:00.000Z",
    durationSeconds: 600,
  },
  {
    id: "today",
    projectName: "EGA House",
    startedAt: "2026-11-27T18:00:00.000Z",
    durationSeconds: 1800,
  },
  {
    id: "eight-days-ago",
    projectName: "LIFE",
    startedAt: "2026-11-20T18:00:00.000Z",
    durationSeconds: 3600,
  },
];

test("parseTimerSessionRange accepts known presets and falls back to all time", () => {
  assert.equal(parseTimerSessionRange("today"), "today");
  assert.equal(parseTimerSessionRange("7d"), "7d");
  assert.equal(parseTimerSessionRange("30d"), "30d");
  assert.equal(parseTimerSessionRange("all"), "all");
  assert.equal(parseTimerSessionRange(undefined), "all");
  assert.equal(parseTimerSessionRange("bogus"), "all");
});

test("today filter uses the owner-local calendar day", () => {
  const base = {
    project: null,
    range: "today" as const,
    today: "2026-11-27",
  };

  // 02:00Z on Nov 28 is still Nov 27 in Los Angeles.
  const losAngeles = filterTimerSessionHistory(rows, {
    ...base,
    timezone: "America/Los_Angeles",
  });
  assert.deepEqual(
    losAngeles.map((row) => row.id),
    ["utc-tomorrow", "today"],
  );

  const utc = filterTimerSessionHistory(rows, { ...base, timezone: "UTC" });
  assert.deepEqual(
    utc.map((row) => row.id),
    ["today"],
  );
});

test("7-day range includes the local today and six prior calendar days", () => {
  const filtered = filterTimerSessionHistory(rows, {
    project: null,
    range: "7d",
    timezone: "UTC",
    today: "2026-11-27",
  });

  assert.deepEqual(
    filtered.map((row) => row.id),
    ["utc-tomorrow", "today"],
  );

  const thirtyDays = filterTimerSessionHistory(rows, {
    project: null,
    range: "30d",
    timezone: "UTC",
    today: "2026-11-27",
  });
  assert.deepEqual(
    thirtyDays.map((row) => row.id),
    ["utc-tomorrow", "today", "eight-days-ago"],
  );
});

test("project filter narrows by exact project name", () => {
  const filtered = filterTimerSessionHistory(rows, {
    project: "LIFE",
    range: "all",
    timezone: "UTC",
    today: "2026-11-27",
  });

  assert.deepEqual(
    filtered.map((row) => row.id),
    ["utc-tomorrow", "eight-days-ago"],
  );
});

test("groupTimerSessionsByLocalDay preserves order and sums daily durations", () => {
  const history = [
    rows[0],
    rows[1],
    { ...rows[1], id: "same-day", durationSeconds: 90 },
    rows[2],
  ];
  const groups = groupTimerSessionsByLocalDay(history, "America/Los_Angeles");

  assert.deepEqual(
    groups.map((group) => group.date),
    ["2026-11-27", "2026-11-20"],
  );
  assert.equal(groups[0].totalSeconds, 600 + 1800 + 90);
  assert.deepEqual(
    groups[0].rows.map((row) => row.id),
    ["utc-tomorrow", "today", "same-day"],
  );
  assert.equal(groups[1].totalSeconds, 3600);
});

test("history helpers both drop sessions with an unparseable start instant", () => {
  const invalid = {
    id: "not-a-date",
    projectName: "LIFE",
    startedAt: "not-a-date",
    durationSeconds: 60,
  };
  const filter = {
    project: null,
    range: "all" as const,
    timezone: "UTC",
    today: "2026-11-27",
  };

  assert.deepEqual(
    filterTimerSessionHistory([invalid, ...rows], filter).map((row) => row.id),
    rows.map((row) => row.id),
  );

  const groups = groupTimerSessionsByLocalDay([invalid, ...rows], "UTC");
  assert.deepEqual(
    groups.map((group) => group.date),
    ["2026-11-28", "2026-11-27", "2026-11-20"],
  );
  assert.deepEqual(
    groups.flatMap((group) => group.rows.map((row) => row.id)),
    rows.map((row) => row.id),
  );
});
