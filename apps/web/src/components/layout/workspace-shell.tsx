"use client";

import { useState, type ReactNode } from "react";

import type { ShellIdentity, WorkspaceShellMetrics } from "@/lib/workspace-shell";
import { OfflineBanner } from "./offline-banner";
import { Sidebar, type SidebarFavorite, type SidebarProject } from "./sidebar";
import { SidebarMobileDrawer } from "./sidebar-mobile-drawer";
import { TopBar } from "./top-bar";

type WorkspaceShellProps = {
  favorites?: SidebarFavorite[];
  children: ReactNode;
  projects?: SidebarProject[];
  metrics: WorkspaceShellMetrics;
  identity: ShellIdentity;
  /** Global live timer pill owned by the layout's active-timer provider. */
  topBarTimer?: ReactNode;
  /** Client chrome owned higher in the provider tree (e.g. Quick Notes). */
  topBarExtra?: ReactNode;
  /** Optional global reminder bar rendered directly under the top bar. */
  noTimerBar?: ReactNode;
};

/**
 * The authenticated workspace frame.
 *
 * Owns the single collapse state shared by the sidebar and the content column.
 * Server components pass data and page children in; only chrome is interactive.
 */
export function WorkspaceShell({
  children,
  favorites = [],
  projects = [],
  metrics,
  identity,
  topBarTimer,
  topBarExtra,
  noTimerBar,
}: WorkspaceShellProps) {
  const [collapsed, setCollapsed] = useState(false);

  return (
    <div
      data-workspace-theme="workspace"
      data-ega-shell-root
      className="ega-app-shell app-shell"
      data-collapsed={collapsed ? "true" : "false"}
    >
      <Sidebar
        favorites={favorites}
        projects={projects}
        metrics={metrics}
        collapsed={collapsed}
        onCollapsedChange={setCollapsed}
      />

      <main className="app-main workspace-main" style={{ maxWidth: "100%" }}>
        <OfflineBanner />
        <TopBar
          metrics={metrics}
          identity={identity}
          topBarTimer={topBarTimer}
          topBarExtra={topBarExtra}
          mobileNavigation={<SidebarMobileDrawer projects={projects} metrics={metrics} />}
        />

        {noTimerBar}

        <div className="app-page ega-shell-max">
          <div className="app-content">{children}</div>
        </div>
      </main>
    </div>
  );
}
