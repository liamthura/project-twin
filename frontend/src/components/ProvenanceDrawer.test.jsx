import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const listEntityHistoryMock = vi.hoisted(() => vi.fn());
const revertEntityRevisionMock = vi.hoisted(() => vi.fn());
const toastMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api.js", async (importOriginal) => ({
  ...(await importOriginal()),
  listEntityHistory: listEntityHistoryMock,
  revertEntityRevision: revertEntityRevisionMock,
}));
vi.mock("@/components/ui/use-toast", () => ({ useToast: () => ({ toast: toastMock }) }));

import { EntityHistoryList, ProvenanceDrawer, revisionActor, revisionChanges } from "./ProvenanceDrawer";

const REVISIONS = [
  {
    id: 12,
    op: "update",
    file_type: "projects",
    created_at: "2026-12-21T10:30:00Z",
    written_by: "import:claude",
    via: "review",
    before_data: { name: "Ledger", notes: "Old notes", status: "active" },
    after_data: { name: "Ledger", notes: "New notes", status: "active" },
    changed_fields: ["notes"],
  },
  {
    id: 11,
    op: "remove",
    file_type: "projects",
    created_at: "2026-12-20T09:00:00Z",
    written_by: null,
    via: "editor",
    before_data: { name: "Old project", notes: "Archived" },
    after_data: null,
    changed_fields: ["name", "notes"],
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  listEntityHistoryMock.mockResolvedValue(REVISIONS);
  revertEntityRevisionMock.mockResolvedValue({ status: "reverted" });
});

describe("EntityHistoryList", () => {
  it("loads the entity timeline and shows field diffs with clean actor labels", async () => {
    render(<EntityHistoryList entityId="p1" title="Ledger" />);
    expect(await screen.findByText("Updated")).toBeInTheDocument();
    expect(screen.getByText(/by Claude/)).toBeInTheDocument();
    expect(screen.getAllByText("Notes").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Old notes").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Old notes")[0]).toHaveClass("line-through");
    expect(screen.getByText("New notes")).toBeInTheDocument();
    expect(screen.queryByText(/import:/)).not.toBeInTheDocument();
    expect(listEntityHistoryMock).toHaveBeenCalledWith("p1", 50);
  });

  it("restores a revision via MYGIST-19 and notifies the section", async () => {
    const onReverted = vi.fn();
    const user = userEvent.setup();
    render(<EntityHistoryList entityId="p1" title="Ledger" onReverted={onReverted} />);
    const restore = await screen.findByRole("button", { name: /Restore Ledger \(Updated\)/i });
    await user.click(restore);
    await waitFor(() =>
      expect(revertEntityRevisionMock).toHaveBeenCalledWith("p1", 12, { state: "after" }),
    );
    await waitFor(() => expect(onReverted).toHaveBeenCalledWith("projects"));
    expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({ title: "Entry restored" }));
    expect(listEntityHistoryMock).toHaveBeenCalledTimes(2);
  });

  it("brings back a removed entry using the before state", async () => {
    const user = userEvent.setup();
    render(<EntityHistoryList entityId="p1" title="Ledger" />);
    await user.click(await screen.findByRole("button", { name: /Bring back Ledger \(Removed\)/i }));
    await waitFor(() =>
      expect(revertEntityRevisionMock).toHaveBeenCalledWith("p1", 11, { state: "before" }),
    );
  });

  it("shows an empty state when no revisions exist", async () => {
    listEntityHistoryMock.mockResolvedValueOnce([]);
    render(<EntityHistoryList entityId="p1" />);
    expect(await screen.findByText(/No recorded changes yet/i)).toBeInTheDocument();
  });
});

describe("ProvenanceDrawer", () => {
  it("opens as a mat-framed slide-over with entry history and field diffs", async () => {
    render(
      <ProvenanceDrawer open onOpenChange={vi.fn()} entityId="p1" title="Ledger" section="projects" />,
    );
    const dialog = await screen.findByRole("dialog", { name: "Provenance & history" });
    expect(within(dialog).getByText("Ledger")).toBeInTheDocument();
    expect(await within(dialog).findByText("Updated")).toBeInTheDocument();
    expect(dialog.querySelector('[data-slot="mat-panel"]')).toBeInTheDocument();
  });
});

describe("revision helpers", () => {
  it("names clean actors and changed fields", () => {
    expect(revisionActor({ written_by: "import:claude" })).toBe("Claude");
    expect(revisionActor({ via: "editor" })).toBe("you");
    expect(revisionActor({ via: "undo" })).toBe("Undo");
    expect(revisionChanges(REVISIONS[0])).toEqual([
      { field: "notes", from: "Old notes", to: "New notes" },
    ]);
  });
});
