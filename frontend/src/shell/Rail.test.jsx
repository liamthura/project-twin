import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { Rail } from "./Rail";
import packs from "@/__fixtures__/packs.json";
import { outline } from "@/renderers/paths";

const preferences = packs.find((p) => p.key === "preferences");
const profile = packs.find((p) => p.key === "profile");
const learningLog = packs.find((p) => p.key === "learning_log");
const PACKS = [profile, preferences, learningLog];

const rail = () => screen.getByRole("navigation", { name: "Sections" });
const item = (name) => screen.getByRole("button", { name: new RegExp(name) });

function renderRail(props = {}) {
  return render(
    <Rail
      packs={PACKS}
      activeSection="preferences"
      activeBand={null}
      pendingCount={0}
      onNavigate={vi.fn()}
      {...props}
    />
  );
}

afterEach(() => {
  localStorage.clear();
  vi.useRealTimers();
});

describe("Rail", () => {
  it("lists Workspace (Overview, Review, Time Machine), Persona packs, and MCP Control", () => {
    renderRail();
    const workspaceNames = within(rail())
      .getAllByRole("button", { name: /^(Overview|Review|Time Machine)$/ })
      .map((b) => b.getAttribute("aria-label"));
    expect(workspaceNames).toEqual(["Overview", "Review", "Time Machine"]);
    for (const p of PACKS) expect(item(p.title)).toBeInTheDocument();
    expect(item("Assistants")).toBeInTheDocument();
    expect(item("Skills & Cards")).toBeInTheDocument();
    expect(item("Trust & Privacy")).toBeInTheDocument();
    expect(item("Settings")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Sections$/ })).not.toBeInTheDocument();
  });

  it("shows compact Quarantine !N tag whenever quarantined > 0, even when pending is 0", () => {
    renderRail({ pendingCount: 0, quarantinedCount: 2 });
    const review = item("Review");
    const tag = within(review).getByLabelText("2 quarantined");
    expect(tag).toHaveTextContent("!2");
    expect(tag.className).toContain("rounded-sm");
    expect(tag.className).not.toContain("rounded-full");
  });

  it("collapses and expands the Persona pillar on toggle", async () => {
    const user = userEvent.setup();
    renderRail();
    expect(item("Profile")).toBeInTheDocument();
    const toggle = within(rail()).getByRole("button", { name: /^Persona$/i });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: /Profile/ })).not.toBeInTheDocument();
    await user.click(toggle);
    expect(item("Profile")).toBeInTheDocument();
  });

  it("links to Settings -> Sections, where sections are switched on and off", async () => {
    const onNavigate = vi.fn();
    renderRail({ onNavigate });
    await userEvent.click(screen.getByRole("button", { name: "Manage sections" }));
    expect(onNavigate).toHaveBeenCalledWith("settings", "sections");
  });

  it("marks the active section, and only it", () => {
    renderRail();
    expect(item("Preferences")).toHaveAttribute("aria-current", "page");
    expect(item("Profile")).not.toHaveAttribute("aria-current");
  });

  it("expands the active section's bands, and no others", () => {
    renderRail();
    for (const band of outline(preferences)) {
      expect(screen.getByRole("button", { name: band.label })).toBeInTheDocument();
    }
    // Profile is not active, so its bands must not be on screen -- the
    // prototype is explicit that switching collapses the previous section.
    expect(screen.queryByRole("button", { name: "Work experience" })).not.toBeInTheDocument();
  });

  it("expands nothing for a section whose children are all untitled", () => {
    renderRail({ activeSection: "learning_log" });
    expect(outline(learningLog)).toEqual([]);
    expect(document.querySelector("[data-spy-marker]")).toBeNull();
  });

  it("expands nothing for Review and Sections, which are not packs", () => {
    renderRail({ activeSection: "review" });
    expect(screen.queryByRole("button", { name: "Code style" })).not.toBeInTheDocument();
  });

  it("shows the marker only once a band is current", () => {
    const { rerender } = renderRail();
    expect(document.querySelector("[data-spy-marker]")).toBeNull();
    rerender(
      <Rail
        packs={PACKS}
        activeSection="preferences"
        activeBand="code-style"
        pendingCount={0}
        onNavigate={vi.fn()}
      />
    );
    expect(document.querySelector("[data-spy-marker]")).not.toBeNull();
  });

  it("moves the marker by whole rows, so it slides rather than cuts", () => {
    // One element translated between rows. Two markers, one per row, could not
    // animate between each other at all -- CSS has nothing to interpolate.
    renderRail({ activeBand: "learning-style" });
    const marker = document.querySelector("[data-spy-marker]");
    // Learning style is index 1 of Preferences' four bands.
    expect(marker.style.transform).toBe("translateY(32px)");
    expect(marker.className).toContain("duration-medium");
    expect(marker.className).toContain("ease-standard");
  });

  it("marks the current band on its own row too, not only with the marker", () => {
    renderRail({ activeBand: "communication" });
    expect(screen.getByRole("button", { name: "Communication" })).toHaveAttribute(
      "aria-current",
      "true"
    );
    expect(screen.getByRole("button", { name: "Code style" })).not.toHaveAttribute("aria-current");
  });

  it("reports a section click with a null band", async () => {
    const onNavigate = vi.fn();
    renderRail({ onNavigate });
    await userEvent.click(item("Profile"));
    expect(onNavigate).toHaveBeenCalledWith("profile", null);
  });

  it("reports a band click with the section and the band id", async () => {
    const onNavigate = vi.fn();
    renderRail({ onNavigate });
    await userEvent.click(screen.getByRole("button", { name: "Likes & dislikes" }));
    expect(onNavigate).toHaveBeenCalledWith("preferences", "likes-dislikes");
  });

  it("shows Review's pending count as a number", () => {
    renderRail({ pendingCount: 3 });
    expect(within(item("Review")).getByText("3")).toBeInTheDocument();
  });

  it("shows no count at all when nothing is pending", () => {
    renderRail({ pendingCount: 0 });
    expect(within(item("Review")).queryByText("0")).not.toBeInTheDocument();
  });

  it("rules Review and Sections off from the persona sections", () => {
    // The divider carries meaning: those two are not sections of the profile and
    // must not read as though they were.
    renderRail();
    expect(rail().querySelector("hr")).not.toBeNull();
  });

  it("sticks below the header rather than scrolling away with the page", () => {
    renderRail();
    expect(rail().className).toContain("sticky");
    expect(rail().className).toContain("top-[74px]");
    expect(rail().className).toContain("mygist-sidebar");
    expect(rail()).toHaveAttribute("data-collapsed", "false");
    expect(rail()).toHaveAttribute("data-guide", "sections");
    expect(rail()).toHaveAttribute("data-slot", "sidebar");
  });
});

describe("Phase 13 MYGIST-34 sidebar container & floating icon tray", () => {
  const toggle = () => within(rail()).getByRole("button", { name: /sidebar$/i });

  it("renders an expanded 248px card container with a collapse control by default", () => {
    renderRail();
    expect(rail()).toHaveAttribute("data-collapsed", "false");
    const btn = within(rail()).getByRole("button", { name: "Collapse sidebar" });
    expect(btn).toHaveAttribute("aria-expanded", "true");
    expect(btn).toHaveAttribute("aria-controls", "mygist-sidebar-body");
    expect(document.getElementById("mygist-sidebar-body")).toBeInTheDocument();
  });

  it("collapses to the floating tray, persists to localStorage, and restores on remount", async () => {
    const user = userEvent.setup();
    const { unmount } = renderRail();
    const btn = within(rail()).getByRole("button", { name: "Collapse sidebar" });
    await user.click(btn);

    expect(rail()).toHaveAttribute("data-collapsed", "true");
    expect(btn).toHaveAttribute("aria-expanded", "false");
    expect(btn).toHaveAttribute("aria-label", "Expand sidebar");
    expect(localStorage.getItem("mygist.sidebar.collapsed")).toBe("true");

    unmount();
    renderRail();
    expect(rail()).toHaveAttribute("data-collapsed", "true");
    expect(within(rail()).getByRole("button", { name: "Expand sidebar" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("toggles via the [ shortcut, but ignores it while focus is in a form field", async () => {
    const user = userEvent.setup();
    render(
      <>
        <Rail packs={PACKS} activeSection="preferences" onNavigate={vi.fn()} />
        <input aria-label="Search" />
        <textarea aria-label="Notes" />
        <div contentEditable aria-label="Rich note" suppressContentEditableWarning />
      </>,
    );

    await user.click(screen.getByLabelText("Search"));
    fireEvent.keyDown(screen.getByLabelText("Search"), { key: "[" });
    expect(rail()).toHaveAttribute("data-collapsed", "false");

    await user.click(screen.getByLabelText("Notes"));
    fireEvent.keyDown(screen.getByLabelText("Notes"), { key: "[" });
    expect(rail()).toHaveAttribute("data-collapsed", "false");

    const richNote = screen.getByLabelText("Rich note");
    fireEvent.keyDown(richNote, { key: "[" });
    expect(rail()).toHaveAttribute("data-collapsed", "false");

    // Ctrl/Cmd-modified brackets are not the sidebar shortcut either.
    fireEvent.keyDown(document.body, { key: "[", ctrlKey: true });
    expect(rail()).toHaveAttribute("data-collapsed", "false");

    fireEvent.keyDown(document.body, { key: "[" });
    expect(rail()).toHaveAttribute("data-collapsed", "true");
    expect(localStorage.getItem("mygist.sidebar.collapsed")).toBe("true");
    fireEvent.keyDown(document.body, { key: "[" });
    expect(rail()).toHaveAttribute("data-collapsed", "false");
    expect(localStorage.getItem("mygist.sidebar.collapsed")).toBe("false");
  });

  it("retains every nav button's accessible name when collapsed and disambiguates Preferences from Settings", async () => {
    const user = userEvent.setup();
    renderRail();
    await user.click(toggle());

    for (const name of [
      "Overview",
      "Review",
      "Time Machine",
      "Profile",
      "Preferences",
      "Learning log",
      "Assistants",
      "Skills & Cards",
      "Trust & Privacy",
      "Settings",
    ]) {
      expect(within(rail()).getByRole("button", { name })).toBeInTheDocument();
    }
    expect(item("Preferences")).toHaveAttribute("aria-current", "page");
    expect(item("Preferences").querySelector('[data-pack-icon="faders"]')).not.toBeNull();
    expect(item("Settings").querySelector('[data-pack-icon="gear"]')).not.toBeNull();
  });

  it("caps collapsed tray count badges at 99+ and uses a quarantine micro-rect", async () => {
    const user = userEvent.setup();
    const { unmount } = renderRail({ pendingCount: 130, assistantCount: 120 });
    await user.click(toggle());
    expect(within(item("Review")).getByText("99+")).toBeInTheDocument();
    expect(within(item("Assistants")).getByText("99+")).toBeInTheDocument();
    unmount();
    localStorage.clear();

    renderRail({ pendingCount: 0, quarantinedCount: 2 });
    await user.click(toggle());
    const review = item("Review");
    const badge = within(review).getByText("!2");
    expect(badge.className).toContain("mygist-tray-badge");
    expect(badge.className).toContain("tone-destructive");
    expect(within(review).getByLabelText("2 quarantined")).toBeInTheDocument();
  });

  it("shows an unclipped role=tooltip popover on keyboard focus and dismisses it with Escape", async () => {
    const user = userEvent.setup();
    renderRail({ assistantCount: 35 });
    await user.click(toggle());

    const assistantBtn = item("Assistants");
    fireEvent.focus(assistantBtn);
    const tooltip = screen.getByRole("tooltip");
    expect(tooltip).toHaveTextContent("Assistants");
    expect(tooltip).toHaveTextContent("35 connected");
    expect(assistantBtn).toHaveAttribute("aria-describedby", "mygist-tray-tooltip");

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(assistantBtn).not.toHaveAttribute("aria-describedby");
  });

  it("shows the collapse shortcut tooltip on the toggle while expanded", () => {
    renderRail();
    const btn = within(rail()).getByRole("button", { name: "Collapse sidebar" });
    fireEvent.focus(btn);
    const tooltip = screen.getByRole("tooltip");
    expect(tooltip).toHaveTextContent("Collapse sidebar");
    expect(tooltip).toHaveTextContent("[");
  });

  it("still shows Persona pack icons in the collapsed tray even if Persona was collapsed first", async () => {
    const user = userEvent.setup();
    renderRail();

    const personaToggle = within(rail()).getByRole("button", { name: /^Persona$/i });
    await user.click(personaToggle);
    expect(personaToggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: "Profile" })).not.toBeInTheDocument();

    await user.click(toggle());
    expect(rail()).toHaveAttribute("data-collapsed", "true");
    for (const p of PACKS) {
      expect(within(rail()).getByRole("button", { name: p.title })).toBeInTheDocument();
    }
    expect(within(rail()).getByRole("button", { name: "Manage sections" })).toBeInTheDocument();

    // Expanding the sidebar restores the user's collapsed Persona section state.
    await user.click(toggle());
    expect(rail()).toHaveAttribute("data-collapsed", "false");
    expect(personaToggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: "Profile" })).not.toBeInTheDocument();
  });
});

describe("the disclosure caret", () => {
  it("appears on a section that actually has sub-items", () => {
    renderRail();
    expect(item("Preferences").querySelector('[data-caret="down"]')).not.toBeNull();
    expect(item("Profile").querySelector('[data-caret="right"]')).not.toBeNull();
  });

  it("does not appear on Review, which has none", () => {
    // A caret promises something to expand. Review is not a persona section
    // and has no bands, so the promise is false.
    renderRail();
    for (const name of ["Review"]) {
      expect(item(name).querySelector('[data-caret="down"]')).toBeNull();
      expect(item(name).querySelector('[data-caret="right"]')).toBeNull();
    }
  });

  it("does not appear on a pack whose children are all untitled", () => {
    // learning_log's shape: one untitled list, named by the Card's own header.
    // outline() returns nothing for it, so there is nothing to disclose -- and
    // this is the case a hardcoded "packs get carets, the rest do not" rule
    // would get wrong.
    renderRail();
    expect(outline(learningLog)).toEqual([]);
    const learning = item("Learning log");
    expect(learning.querySelector('[data-caret="down"]')).toBeNull();
    expect(learning.querySelector('[data-caret="right"]')).toBeNull();
  });

  it("keeps the icons aligned whether or not a caret is drawn", () => {
    // Dropping the caret entirely would shift those rows' icons left of the
    // others; the slot stays and only its contents go.
    renderRail();
    const withCaret = item("Profile").querySelector("[data-caret-slot]");
    const without = item("Review").querySelector("[data-caret-slot]");
    expect(withCaret).not.toBeNull();
    expect(without).not.toBeNull();
    expect(without.className).toBe(withCaret.className);
  });
});
