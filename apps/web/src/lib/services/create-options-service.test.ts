import { createClient } from "@supabase/supabase-js";
import { expect, test, vi } from "vitest";

import type { Database } from "@/lib/supabase/database.types";
import { getCreateOptions } from "./create-options-service";

vi.mock("./calendar-settings-service", () => ({
  DEFAULT_CALENDAR_REMINDER_MINUTES: 10,
  getCalendarIntegrationSettings: vi.fn(async () => null),
}));

test("Create requests active projects in descending creation order", async () => {
  const projects = [{ id: "new", name: "Zeta" }, { id: "old", name: "Alpha" }];
  const requests: URL[] = [];
  const supabase = createClient<Database>("https://example.test", "test-key", {
    global: {
      fetch: async (input) => {
        const url = new URL(String(input));
        requests.push(url);
        return Response.json(url.pathname.endsWith("/projects") ? projects : []);
      },
    },
  });

  const result = await getCreateOptions({ supabase });
  const projectRequest = requests.find((url) => url.pathname.endsWith("/projects"));

  expect(projectRequest?.searchParams.get("status")).toBe("eq.active");
  expect(projectRequest?.searchParams.get("order")).toBe("created_at.desc,id.desc");
  expect(result.projects).toEqual(projects);
});
