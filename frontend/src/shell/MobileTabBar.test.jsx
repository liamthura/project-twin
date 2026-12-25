import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import packsFixture from "@/__fixtures__/packs.json";
import { MobileTabBar } from "./MobileTabBar";

const PACKS = packsFixture.filter((p) => ["profile", "preferences", "projects"].includes(p.key));

describe("MobileTabBar", () => {
  it("renders 4 fixed bottom tabs with >=44px touch targets and zero pills on tabs", () => {
    render(
      <MobileTabBar
        packs={PACKS}
        activeSection="overview"
        pendingCount={0}
        quarantinedCount={0}
        onNavigate={vi.fn()}
      />,
    );

    const nav = screen.getByRole("navigation", { name: "Mobile navigation" });
    const tabs = within(nav).getAllByRole("button");
    expect(tabs).toHaveLength(4);
    expect(tabs.map((t) => t.textContent)).toEqual(["Overview", "Review", "Persona", "MCP"]);
    for (const tab of tabs) {
      expect(tab.className).toContain("min-h-[56px]");
      expect(tab.className).not.toContain("rounded-full");
    }
    expect(tabs[0]).toHaveAttribute("aria-current", "page");
  });

  it("shows a 6px status dot on Review when pending or quarantined items exist", () => {
    const { container } = render(
      <MobileTabBar
        packs={PACKS}
        activeSection="overview"
        pendingCount={0}
        quarantinedCount={2}
        onNavigate={vi.fn()}
      />,
    );

    const dot = container.querySelector('[data-slot="mobile-review-dot"]');
    expect(dot).toBeInTheDocument();
    expect(dot.className).toContain("rounded-full");
    expect(dot.className).toContain("bg-destructive");
    expect(screen.getByRole("button", { name: /2 quarantined/i })).toBeInTheDocument();
  });

  it("opens the Persona and MCP bottom sheets and navigates on selection", async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn();

    render(
      <MobileTabBar
        packs={PACKS}
        activeSection="overview"
        assistantCount={3}
        onNavigate={onNavigate}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Persona" }));
    const dialog = await screen.findByRole("dialog", { name: "Persona sections" });
    const projectsBtn = within(dialog).getByRole("button", { name: /Projects/ });
    expect(projectsBtn.className).toContain("min-h-[44px]");
    await user.click(projectsBtn);
    expect(onNavigate).toHaveBeenCalledWith("projects", null);

    await user.click(screen.getByRole("button", { name: "MCP" }));
    const mcpDialog = await screen.findByRole("dialog", { name: "MCP Control Room" });
    const trustBtn = within(mcpDialog).getByRole("button", { name: "Trust & Privacy" });
    expect(trustBtn.className).toContain("min-h-[44px]");
    await user.click(trustBtn);
    expect(onNavigate).toHaveBeenCalledWith("mcp", "trust");
  });

  it("aligns the active MCP tab accent indicator and icon onto the same Cobalt semantic token", () => {
    render(
      <MobileTabBar
        packs={PACKS}
        activeSection="mcp"
        activeBand="assistants"
        onNavigate={vi.fn()}
      />,
    );

    const mcpTab = screen.getByRole("button", { name: "MCP" });
    expect(mcpTab).toHaveAttribute("aria-current", "page");
    expect(mcpTab.style.getPropertyValue("--mobile-tab-accent")).toBe("var(--nav-icon-cobalt)");
    const svg = mcpTab.querySelector("svg");
    expect(svg.style.color).toBe("var(--nav-icon-cobalt)");
  });
});
