import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import packsFixture from "@/__fixtures__/packs.json";

const listHistoryMock = vi.hoisted(() => vi.fn());
const getFileAsOfMock = vi.hoisted(() => vi.fn());
const listHistoryBatchesMock = vi.hoisted(() => vi.fn());
const undoHistoryBatchMock = vi.hoisted(() => vi.fn());
const revertHistoryMock = vi.hoisted(() => vi.fn());
const listEntityHistoryMock = vi.hoisted(() => vi.fn());
const revertEntityRevisionMock = vi.hoisted(() => vi.fn());
const toastMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api.js", async (importOriginal) => ({
  ...(await importOriginal()),
  listHistory: listHistoryMock,
  getFileAsOf: getFileAsOfMock,
  listHistoryBatches: listHistoryBatchesMock,
  undoHistoryBatch: undoHistoryBatchMock,
  revertHistory: revertHistoryMock,
  listEntityHistory: listEntityHistoryMock,
  revertEntityRevision: revertEntityRevisionMock,
}));
vi.mock("@/components/ui/use-toast", () => ({ useToast: () => ({ toast: toastMock }) }));

import { TimeMachineView, collectSectionEntries, describeBatch } from "./TimeMachineView";

const PACKS = packsFixture.filter((p) => p.key === "projects");
const CURRENT = {
  projects: [
    { id: "project_a1b2c3d4", name: "Ledger", notes: "Current notes" },
    { id: "project_other", name: "Second", notes: "Other" },
  ],
};
const SNAPSHOT = {
  projects: [
    { id: "project_a1b2c3d4", name: "Ledger", notes: "Older notes" },
  ],
};
const HISTORY = [
  { id: 31, replaced_at: "2026-12-20T09:00:00Z", written_by: "Claude", entity_count: 2 },
  { id: 30, replaced_at: "2026-12-18T09:00:00Z", written_by: null, entity_count: 1 },
  { id: 29, replaced_at: "2026-12-12T09:00:00Z", written_by: "import:claude", entity_count: 1 },
];
const BATCH = {
  batch_id: "11111111-1111-1111-1111-111111111111",
  origin: "imported",
  written_by: "import:claude",
  applied_at: "2026-12-20T10:00:00Z",
  entity_count: 4,
  sections: ["projects"],
  has_conflicts: false,
};
const REVISIONS = [
  {
    id: 9,
    op: "update",
    file_type: "projects",
    created_at: "2026-12-21T10:00:00Z",
    written_by: "Claude",
    via: "review",
    before_data: { name: "Ledger", notes: "Before" },
    after_data: { name: "Ledger", notes: "After" },
    changed_fields: ["notes"],
  },
  {
    id: 8,
    op: "add",
    file_type: "projects",
    created_at: "2026-12-20T09:00:00Z",
    written_by: null,
    via: "editor",
    before_data: null,
    after_data: { name: "Ledger", notes: "Added" },
    changed_fields: ["name", "notes"],
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  listHistoryMock.mockResolvedValue(HISTORY);
  getFileAsOfMock.mockImplementation((fileType, asOf) =>
    Promise.resolve({ data: asOf ? SNAPSHOT : CURRENT }),
  );
  listHistoryBatchesMock.mockResolvedValue([BATCH]);
  undoHistoryBatchMock.mockResolvedValue({ status: "undone", reverted_entities: ["project_a1b2c3d4"], sections: ["projects"] });
  revertHistoryMock.mockResolvedValue({ status: "reverted" });
  listEntityHistoryMock.mockResolvedValue(REVISIONS);
  revertEntityRevisionMock.mockResolvedValue({ status: "reverted" });
});

describe("TimeMachineView Timeline", () => {
  it("renders Today-first 4-milestone scrubber with default earlier snapshot and as-of diff preview", async () => {
    const { container } = render(<TimeMachineView packs={PACKS} />);

    // Four milestones ordered Today first on the left. History arrives after
    // the first paint (fallback lookback dates), so wait for the real snapshot
    // label before asserting the milestone order — otherwise a run on a date
    // whose lookback happens to differ becomes flaky.
    const initialNodes = await screen.findAllByRole("radio");
    expect(initialNodes).toHaveLength(4);
    await waitFor(() => expect(screen.getAllByRole("radio")[1]).toHaveAccessibleName(/Dec 20/));
    const nodes = screen.getAllByRole("radio");
    expect(nodes[0]).toHaveAccessibleName(/Today/);
    expect(nodes[0]).toHaveAttribute("aria-checked", "false");
    expect(nodes[1]).toHaveAccessibleName(/Dec 20/);
    await waitFor(() => expect(nodes[1]).toHaveAttribute("aria-checked", "true"));
    expect(container.querySelector('[data-slot="timeline-scrubber"]')).toBeInTheDocument();

    // as-of preview reads the selected historical point via the wrapper.
    await waitFor(() =>
      expect(getFileAsOfMock).toHaveBeenCalledWith("projects", expect.any(String)),
    );
    expect(await screen.findByText(/Comparing Dec 20 with Today · 2 differences/i)).toBeInTheDocument();
    expect(screen.getByText(/0 bring back · 1 change · 1 remove/i)).toBeInTheDocument();
    expect(screen.getByText("Change")).toBeInTheDocument();
    expect(screen.getByText("Remove")).toBeInTheDocument();
  });

  it("moves between milestones with ArrowLeft/ArrowRight and restores a section snapshot", async () => {
    const onRestored = vi.fn();
    const user = userEvent.setup();
    render(<TimeMachineView packs={PACKS} onRestored={onRestored} />);
    await screen.findByText(/Comparing Dec 20 with Today/i);
    const nodes = await screen.findAllByRole("radio");
    await waitFor(() => expect(nodes[1]).toHaveAttribute("aria-checked", "true"));
    nodes[1].focus();
    fireEvent.keyDown(nodes[1], { key: "ArrowRight" });
    await waitFor(() => expect(nodes[2]).toHaveAttribute("aria-checked", "true"));
    expect(nodes[2]).toHaveFocus();
    fireEvent.keyDown(nodes[2], { key: "ArrowLeft" });
    await waitFor(() => expect(nodes[1]).toHaveAttribute("aria-checked", "true"));

    const restore = await screen.findByRole("button", { name: /restore this snapshot/i });
    await waitFor(() => expect(restore).toBeEnabled());
    await user.click(restore);
    expect(revertHistoryMock).toHaveBeenCalledWith("projects", 31);
    await waitFor(() => expect(onRestored).toHaveBeenCalledWith("projects"));
  });

  it("normalises labels and never exposes raw as_of or batch ID jargon in visible UI", async () => {
    const { container } = render(<TimeMachineView packs={PACKS} />);
    await screen.findByText(/Comparing .* with Today/i);
    const visible = container.textContent;
    expect(visible).not.toMatch(/as_of|as-of/i);
    expect(visible).not.toMatch(/11111111-1111/);
    expect(visible).not.toMatch(/import:claude/);
  });

  it("lists section entries and restores a single entity revision via MYGIST-19", async () => {
    const user = userEvent.setup();
    const onRestored = vi.fn();
    render(<TimeMachineView packs={PACKS} onRestored={onRestored} />);
    expect(await screen.findByText("Entry history")).toBeInTheDocument();
    expect(await screen.findByText("Updated")).toBeInTheDocument();
    const restoreButtons = await screen.findAllByRole("button", { name: /restore .*updated/i });
    await user.click(restoreButtons[0]);
    await waitFor(() => expect(revertEntityRevisionMock).toHaveBeenCalledWith("project_a1b2c3d4", 9, { state: "after" }));
    await waitFor(() => expect(onRestored).toHaveBeenCalledWith("projects"));
  });

  it("maps entries from a pack's lists", () => {
    expect(collectSectionEntries(PACKS[0], CURRENT)).toEqual([
      expect.objectContaining({ id: "project_a1b2c3d4", title: "Ledger" }),
      expect.objectContaining({ id: "project_other", title: "Second" }),
    ]);
  });
});

describe("TimeMachineView Imports & runs", () => {
  it("renders clean batch labels and undoes a batch in one click", async () => {
    const user = userEvent.setup();
    const onRestored = vi.fn();
    render(<TimeMachineView packs={PACKS} onRestored={onRestored} />);
    await user.click(screen.getByRole("tab", { name: /Imports & runs/i }));
    expect(await screen.findByText("Claude import")).toBeInTheDocument();
    expect(screen.getByText(/4 entries · Projects · Saved Dec 20 · Can be undone cleanly/i)).toBeInTheDocument();
    expect(screen.queryByText(/import:claude/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/11111111-1111/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /undo import/i }));
    await waitFor(() => expect(undoHistoryBatchMock).toHaveBeenCalledWith(BATCH.batch_id, { force: false }));
    await waitFor(() => expect(onRestored).toHaveBeenCalledWith("projects"));
    expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({ title: "Import undone" }));
  });

  it("shows a subsequent-edits conflict dialog on 409 with Cancel and Force undo", async () => {
    const err = Object.assign(new Error("conflict"), {
      status: 409,
      code: "subsequent_edits_conflict",
      conflicts: [
        { entity_id: "project_a1b2c3d4", file_type: "projects", latest_at: "2026-12-22T12:00:00Z" },
      ],
    });
    undoHistoryBatchMock.mockRejectedValueOnce(err);
    const user = userEvent.setup();
    render(<TimeMachineView packs={PACKS} />);
    await user.click(screen.getByRole("tab", { name: /Imports & runs/i }));
    await user.click(await screen.findByRole("button", { name: /undo import/i }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Some entries changed after this run/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/Projects · changed Dec 22/)).toBeInTheDocument();
    expect(within(dialog).queryByText(/project_a1b2c3d4/)).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(undoHistoryBatchMock).toHaveBeenCalledTimes(1);

    undoHistoryBatchMock.mockRejectedValueOnce(err);
    await user.click(screen.getByRole("button", { name: /undo import/i }));
    const dialog2 = await screen.findByRole("dialog");
    await user.click(within(dialog2).getByRole("button", { name: /force undo/i }));
    await waitFor(() =>
      expect(undoHistoryBatchMock).toHaveBeenLastCalledWith(BATCH.batch_id, { force: true }),
    );
  });

  it("describes curator runs cleanly", () => {
    expect(describeBatch({ origin: "curator", written_by: null, entity_count: 2, sections: ["projects"], applied_at: "2026-12-22T18:05:00Z" }, { projects: "Projects" })).toMatchObject({
      tag: "Curator",
      title: "Curator run",
      actionLabel: "Undo run",
    });
  });
});
