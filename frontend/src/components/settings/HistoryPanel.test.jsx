import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import packs from "@/__fixtures__/packs.json";

const settings = {
  packs: [
    { key: "profile", title: "Profile", enabled: true },
    { key: "projects", title: "Projects", enabled: true },
    { key: "media", title: "Media", enabled: false },
  ],
};

vi.mock("@/lib/api.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    api: vi.fn(async () => settings),
    listHistory: vi.fn(async () => [
      {
        id: 7,
        replaced_at: "2026-08-17T09:30:00+00:00",
        written_by: "Claude Code 1.2.3",
        entity_count: 3,
        actor: "Claude Code",
        actor_role: "assistant",
        via: "assistant",
        change_summary: {
          added: 2,
          changed: 2,
          removed: 1,
          total: 5,
          items: [
            { op: "added", group: "Projects", entry: "Atlas", field: null, from: null, to: null },
            { op: "changed", group: "Projects", entry: "Ledger", field: "Notes", from: "Old", to: "New" },
            { op: "removed", group: "Projects", entry: "Draft", field: null, from: null, to: null },
            { op: "added", group: "Projects", entry: "Extra 1", field: null, from: null, to: null },
            { op: "changed", group: "Projects", entry: "Extra 2", field: "Status", from: "idea", to: "active" },
          ],
        },
      },
      {
        id: 6,
        replaced_at: "2026-08-16T09:30:00+00:00",
        written_by: null,
        entity_count: 1,
        actor: "Web app",
        actor_role: "web",
        via: "editor",
        change_summary: { added: 0, changed: 0, removed: 0, total: 0, items: [] },
      },
    ]),
    revertHistory: vi.fn(async () => ({ status: "reverted" })),
    getHistoryVersion: vi.fn(async () => ({
      version: { projects: [{ id: "p1", name: "Ledger" }, { id: "p2", name: "Twine" }] },
      current: { projects: [{ id: "p1", name: "Ledger" }] },
    })),
  };
});

vi.mock("@/components/ui/use-toast", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

import { getHistoryVersion, listHistory, revertHistory } from "@/lib/api.js";
import { HistoryPanel } from "./HistoryPanel";

beforeEach(() => vi.clearAllMocks());

const projects = packs.find((p) => p.key === "projects");

// Restore this opens the preview; the restore happens from the preview.
async function restoreFrom(index) {
  const buttons = await screen.findAllByRole("button", { name: /restore this/i });
  fireEvent.click(buttons[index]);
  const preview = await waitFor(() => {
    const el = document.querySelector("[data-restore-preview]");
    expect(within(el).getByRole("button", { name: /restore this/i })).toBeEnabled();
    return el;
  });
  fireEvent.click(within(preview).getByRole("button", { name: /restore this/i }));
}

describe("HistoryPanel (MYGIST-42)", () => {
  it("opens on projects, the section most worth being able to undo", async () => {
    render(<HistoryPanel />);
    await waitFor(() => expect(listHistory).toHaveBeenCalledWith("projects"));
  });

  it("renders version rows with actor badge, entry count, and up to 3 change lines plus +N more", async () => {
    const { container } = render(<HistoryPanel />);
    const rows = await waitFor(() => {
      const found = container.querySelectorAll('[data-slot="history-version-row"]');
      expect(found).toHaveLength(2);
      return found;
    });

    // First row: Claude Code badge, 3 entries, 3 rendered diff items + "+2 more"
    expect(within(rows[0]).getByText("Claude Code")).toBeInTheDocument();
    expect(within(rows[0]).getByText(/3 entries/)).toBeInTheDocument();
    const changes0 = rows[0].querySelector('[data-slot="history-version-changes"]');
    expect(changes0).toBeInTheDocument();
    expect(within(changes0).getByText(/Atlas/)).toBeInTheDocument();
    expect(within(changes0).getByText(/Ledger/)).toBeInTheDocument();
    expect(within(changes0).getByText(/Old/)).toBeInTheDocument();
    expect(within(changes0).getByText(/New/)).toBeInTheDocument();
    expect(within(changes0).getByText(/Draft/)).toBeInTheDocument();
    expect(within(changes0).queryByText(/Extra 1/)).not.toBeInTheDocument();
    expect(within(changes0).getByText(/\+2 more/)).toBeInTheDocument();

    // Second row: Web app badge, 1 entry, quiet empty fallback
    expect(within(rows[1]).getByText("Web app")).toBeInTheDocument();
    expect(within(rows[1]).getByText(/1 entry/)).toBeInTheDocument();
    const changes1 = rows[1].querySelector('[data-slot="history-version-changes"]');
    expect(within(changes1).getByText(/No field differences recorded/i)).toBeInTheDocument();
  });

  it("shows Initial snapshot for the oldest empty row when change_summary is absent", async () => {
    listHistory.mockResolvedValueOnce([
      { id: 1, replaced_at: "2026-08-15T09:30:00+00:00", written_by: null, entity_count: 0 },
    ]);
    render(<HistoryPanel fixedSection="projects" />);
    expect(await screen.findByText(/Initial snapshot/i)).toBeInTheDocument();
  });

  it("renders Open in Time Machine deep-link button when onOpenTimeMachine is passed", async () => {
    const onOpenTimeMachine = vi.fn();
    const { container } = render(
      <HistoryPanel
        fixedSection="preferences"
        sectionTitle="Preferences"
        onOpenTimeMachine={onOpenTimeMachine}
      />,
    );
    await waitFor(() => expect(listHistory).toHaveBeenCalledWith("preferences"));
    const btn = container.querySelector('[data-slot="history-open-time-machine"]');
    expect(btn).toBeInTheDocument();
    expect(btn).toHaveTextContent(/Open in Time Machine/i);
    fireEvent.click(btn);
    expect(onOpenTimeMachine).toHaveBeenCalledWith("preferences");
  });

  it("restores the version whose button was pressed", async () => {
    render(<HistoryPanel />);
    await restoreFrom(1);
    await waitFor(() => expect(revertHistory).toHaveBeenCalledWith("projects", 6));
  });

  it("reloads the list after a restore, because the restore is itself a version", async () => {
    render(<HistoryPanel />);
    await screen.findAllByRole("button", { name: /restore this/i });
    expect(listHistory).toHaveBeenCalledTimes(1);
    await restoreFrom(0);
    await waitFor(() => expect(listHistory).toHaveBeenCalledTimes(2));
  });

  it("shows what restoring would change, and restores nothing until asked", async () => {
    render(<HistoryPanel fixedSection="projects" pack={projects} />);
    const [first] = await screen.findAllByRole("button", { name: /restore this/i });
    fireEvent.click(first);
    expect(await screen.findByText("Restoring this would:")).toBeInTheDocument();
    expect(screen.getByText("Twine")).toBeInTheDocument();
    expect(screen.getByText("Bring back")).toBeInTheDocument();
    expect(getHistoryVersion).toHaveBeenCalledWith("projects", 7);
    expect(revertHistory).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText("Restoring this would:")).not.toBeInTheDocument();
    expect(revertHistory).not.toHaveBeenCalled();
  });

  it("will not restore a version that matches what is there now", async () => {
    getHistoryVersion.mockResolvedValueOnce({
      version: { projects: [{ id: "p1", name: "Ledger" }] },
      current: { projects: [{ id: "p1", name: "Ledger" }] },
    });
    render(<HistoryPanel fixedSection="projects" pack={projects} />);
    const [first] = await screen.findAllByRole("button", { name: /restore this/i });
    fireEvent.click(first);
    expect(await screen.findByText("This version matches what you have now.")).toBeInTheDocument();
    const preview = document.querySelector("[data-restore-preview]");
    expect(within(preview).getByRole("button", { name: /restore this/i })).toBeDisabled();
  });

  it("says nothing is there yet rather than showing an empty list", async () => {
    listHistory.mockResolvedValueOnce([]);
    render(<HistoryPanel />);
    expect(await screen.findByText(/nothing to restore yet/i)).toBeInTheDocument();
  });

  it("scoped to a section, lists only that section and offers no picker", async () => {
    render(<HistoryPanel fixedSection="preferences" sectionTitle="Preferences" />);
    await waitFor(() => expect(listHistory).toHaveBeenCalledWith("preferences"));
    expect(listHistory).not.toHaveBeenCalledWith("projects");
    expect(screen.queryByLabelText("Section")).not.toBeInTheDocument();
  });

  it("tells the page which section it restored, so the editor can refetch it", async () => {
    const onRestored = vi.fn();
    render(<HistoryPanel fixedSection="preferences" onRestored={onRestored} />);
    await restoreFrom(0);
    await waitFor(() => expect(onRestored).toHaveBeenCalledWith("preferences"));
  });

  it("clears an open restore preview when switching sections", async () => {
    const { rerender } = render(<HistoryPanel fixedSection="projects" pack={projects} />);
    const [first] = await screen.findAllByRole("button", { name: /restore this/i });
    fireEvent.click(first);
    expect(await screen.findByText("Restoring this would:")).toBeInTheDocument();

    rerender(<HistoryPanel fixedSection="profile" pack={packs.find((p) => p.key === "profile")} />);
    expect(screen.queryByText("Restoring this would:")).not.toBeInTheDocument();
  });
});
