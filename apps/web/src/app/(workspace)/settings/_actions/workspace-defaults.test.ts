import { expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((href: string) => {
    throw new Error(href);
  }),
}));
vi.mock("@/lib/services/user-preferences-service", () => ({
  updateWebUserPreferences: vi.fn(async () => ({ errorMessage: null })),
}));

import { updateWebUserPreferences } from "@/lib/services/user-preferences-service";
import { updateWorkspacePreferencesAction } from "./workspace-preferences-actions";

it("saves visible workspace defaults without changing the stored task layout", async () => {
  const form = new FormData();
  form.set("launchPage", "today");
  form.set("taskOpenMode", "panel");

  await expect(updateWorkspacePreferencesAction(form)).rejects.toThrow(
    "/settings?tab=preferences&success=Workspace+preferences+saved.",
  );
  expect(updateWebUserPreferences).toHaveBeenCalledWith({
    launchPage: "today",
    taskOpenMode: "panel",
  });
});
