import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ user: vi.fn(), client: vi.fn(), timezone: vi.fn(), list: vi.fn() }));
vi.mock("@/lib/services/auth-service", () => ({ getCurrentUser: mocks.user }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.client }));
vi.mock("@ega/application/shared/time-context", () => ({ resolveEffectiveTimezone: mocks.timezone }));
vi.mock("@ega/data-access", () => ({ SupabaseTimeContextRepository: class {} }));
vi.mock("@ega/data-access/analytics/work-adapter", () => ({ SupabaseWorkAnalyticsRepository: class { listWorkDrilldownSlice = mocks.list; } }));
import { fetchWorkDrilldownAction } from "./actions";

describe("work drilldown action", () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.user.mockResolvedValue({ id: "owner" }); mocks.client.mockResolvedValue({}); mocks.timezone.mockResolvedValue({ ok: true, data: { timezone: "UTC" } }); mocks.list.mockResolvedValue({ ok: true, value: { rows: [], hasMore: false, limit: 50 } }); });
  it("rejects unauthenticated requests", async () => { mocks.user.mockResolvedValue(null); expect(await fetchWorkDrilldownAction({ range: "30d", actor: "owner", drilldown: { kind: "day", localDate: "2026-06-15" } })).toMatchObject({ ok: false }); expect(mocks.list).not.toHaveBeenCalled(); });
  it.each([
    { range: "bad", actor: "owner", drilldown: { kind: "day", localDate: "2026-06-15" } },
    { range: "30d", actor: "owner", drilldown: { kind: "bad" } },
    { range: "30d", actor: "owner", drilldown: { kind: "day", localDate: "2026-02-30" } },
    { range: "30d", actor: "owner", drilldown: { kind: "heatmapCell", dayOfWeek: 0, hour: 24 } },
  ])("rejects invalid input", async (input) => { expect(await fetchWorkDrilldownAction(input as Parameters<typeof fetchWorkDrilldownAction>[0])).toMatchObject({ ok: false }); expect(mocks.list).not.toHaveBeenCalled(); });
  it.each([{ kind: "day", localDate: "2026-06-15" }, { kind: "week", weekStart: "2026-06-15" }, { kind: "heatmapCell", dayOfWeek: 0, hour: 9 }, { kind: "project", id: "p1" }] as const)("pins the verified owner for $kind", async (drilldown) => { expect(await fetchWorkDrilldownAction({ range: "30d", actor: "all", drilldown })).toMatchObject({ ok: true }); expect(mocks.list).toHaveBeenCalledWith(expect.objectContaining({ userId: "owner" }), expect.objectContaining({ drilldown, limit: 50 })); });
  it("hides adapter errors", async () => { mocks.list.mockResolvedValue({ ok: false, error: { message: "private database detail" } }); expect(await fetchWorkDrilldownAction({ range: "30d", actor: "owner", drilldown: { kind: "day", localDate: "2026-06-15" } })).toEqual({ ok: false, errorMessage: "Unable to load sessions right now." }); });
});
