// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { StatusBadge } from "./status-badge";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe("StatusBadge", () => {
  it("uses the error tone for canceled work so the icon and badge never clash", async () => {
    await act(async () => {
      root.render(<StatusBadge status="canceled" />);
    });

    const badge = container.querySelector("span");
    expect(badge?.textContent).toContain("Canceled");
    expect(badge?.className).toContain("status-badge-error");
    expect(badge?.className).not.toContain("status-badge-warn");
  });
});
