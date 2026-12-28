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

const PACKS = packsFixture.filter((p) => p.key === "projects" || p.key === "preferences");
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
// 3 same-day saves on Dec 26 by Gemini 1.0.0, Claude, Web app + 1 earlier day Dec 20 (single actor)
const HISTORY = [
  {
    id: 43,
    replaced_at: "2026-12-26T18:30:00Z",
    written_by: null,
    entity_count: 2,
    actor: "Web app",
    actor_role: "web",
    via: "editor",
    change_summary: {
      added: 0,
      changed: 1,
      removed: 0,
      total: 1,
      items: [
        {
          op: "changed",
          group: "Projects",
          entry: "Ledger",
          field: "Notes",
          from: "Older notes",
          to: "Current notes",
        },
      ],
    },
  },
  {
    id: 42,
    replaced_at: "2026-12-26T16:10:00Z",
    written_by: null,
    entity_count: 1,
    actor: "Claude",
    actor_role: "assistant",
    via: "review",
    change_summary: {
      added: 1,
      changed: 0,
      removed: 0,
      total: 1,
      items: [
        {
          op: "added",
          group: "Projects",
          entry: "Second",
          field: null,
          from: null,
          to: null,
        },
      ],
    },
  },
  {
    id: 41,
    replaced_at: "2026-12-26T14:00:00Z",
    written_by: "Gemini 1.0.0",
    entity_count: 1,
    actor: "Gemini",
    actor_role: "assistant",
    via: "assistant",
    change_summary: {
      added: 0,
      changed: 0,
      removed: 1,
      total: 1,
      items: [
        {
          op: "removed",
          group: "Projects",
          entry: "Old Draft",
          field: null,
          from: null,
          to: null,
        },
      ],
    },
  },
  {
    id: 30,
    replaced_at: "2026-12-20T15:00:00Z",
    written_by: "import:claude",
    entity_count: 1,
    actor: "Claude",
    actor_role: "import",
    via: "review",
    change_summary: {
      added: 0,
      changed: 0,
      removed: 0,
      total: 0,
      items: [],
    },
  },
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
  undoHistoryBatchMock.mockResolvedValue({
    status: "undone",
    reverted_entities: ["project_a1b2c3d4"],
    sections: ["projects"],
  });
  revertHistoryMock.mockResolvedValue({ status: "reverted" });
  listEntityHistoryMock.mockResolvedValue(REVISIONS);
  revertEntityRevisionMock.mockResolvedValue({ status: "reverted" });
});

describe("TimeMachineView Timeline (MYGIST-37 & MYGIST-38)", () => {
  it("groups same-day saves into one day milestone with dynamic --tm-count and zero synthetic fallback dates", async () => {
    const { container } = render(<TimeMachineView packs={PACKS} />);

    // 3 nodes total: Today + Dec 26 (3 saves grouped) + Dec 20 (1 save). No synthetic 4th node.
    await waitFor(() => {
      const loaded = screen.getAllByRole("radio");
      expect(loaded).toHaveLength(3);
      expect(loaded[1]).toHaveAttribute("data-day-key", "2026-12-26");
    });

    const scrubber = container.querySelector('[data-slot="timeline-scrubber"]');
    expect(scrubber).toBeInTheDocument();
    expect(scrubber.style.getPropertyValue("--tm-count")).toBe("3");

    const nodes = screen.getAllByRole("radio");
    expect(nodes[0]).toHaveAccessibleName(/Today/);
    expect(nodes[0]).toHaveAttribute("aria-checked", "false");
    expect(nodes[1]).toHaveAttribute("aria-checked", "true");
    expect(nodes[1]).toHaveTextContent(/Dec 26/);
    expect(nodes[1]).toHaveTextContent(/3 saves/);
    expect(nodes[1]).toHaveTextContent(/3 actors/);
    expect(nodes[2]).toHaveAttribute("data-day-key", "2026-12-20");
    expect(nodes[2]).toHaveTextContent(/1 save/);

    // Never render verbose "Saved by ..." captions on the scrubber
    expect(scrubber.textContent).not.toMatch(/Saved by/i);
  });

  it("renders same-day multi-agent comparison, actor filter strip, field deltas, and quiet empty fallback", async () => {
    const user = userEvent.setup();
    const { container } = render(<TimeMachineView packs={PACKS} />);

    // Header summary + Net vs Today + 4px diff count badge
    expect(await screen.findByText(/Changes on Dec 26 · 3 saves across 3 actors/i)).toBeInTheDocument();
    expect(await screen.findByText(/Net vs Today · 2 differences/i)).toBeInTheDocument();
    expect(screen.getByText(/1 added · 1 changed · 1 removed/i)).toBeInTheDocument();
    expect(screen.getByText(/Preview only · Nothing changes until you restore\./i)).toBeInTheDocument();

    // Actor filter strip shown because 3 distinct actors touched Dec 26
    const filterStrip = container.querySelector('[data-slot="day-actor-filter"]');
    expect(filterStrip).toBeInTheDocument();
    expect(within(filterStrip).getByRole("button", { name: /All \(3\)/i })).toHaveAttribute("aria-pressed", "true");
    expect(within(filterStrip).getByRole("button", { name: /Web app \(1\)/i })).toBeInTheDocument();
    expect(within(filterStrip).getByRole("button", { name: /Claude \(1\)/i })).toBeInTheDocument();
    expect(within(filterStrip).getByRole("button", { name: /Gemini \(1\)/i })).toBeInTheDocument();

    // Actor groups ledger shows all 3 groups with role badges, op badges, and field deltas
    const groupsContainer = container.querySelector('[data-slot="day-actor-groups"]');
    expect(groupsContainer).toBeInTheDocument();
    expect(groupsContainer.querySelectorAll('[data-slot="day-actor-group"]')).toHaveLength(3);
    expect(within(groupsContainer).getByText("Added")).toBeInTheDocument();
    expect(within(groupsContainer).getByText("Changed")).toBeInTheDocument();
    expect(within(groupsContainer).getByText("Removed")).toBeInTheDocument();
    expect(within(groupsContainer).getByText(/Older notes/)).toBeInTheDocument();
    expect(within(groupsContainer).getByText(/Current notes/)).toBeInTheDocument();
    expect(within(groupsContainer).getAllByText("Assistant").length).toBeGreaterThanOrEqual(2);

    // Filtering by Gemini narrows to 1 actor group
    await user.click(within(filterStrip).getByRole("button", { name: /Gemini \(1\)/i }));
    expect(groupsContainer.querySelectorAll('[data-slot="day-actor-group"]')).toHaveLength(1);
    expect(within(groupsContainer).getByText("Old Draft")).toBeInTheDocument();
    expect(within(groupsContainer).queryByText("Second")).not.toBeInTheDocument();

    // Switching to Dec 20 (1 actor, empty change_summary) hides filter strip and shows quiet fallback
    const nodes = screen.getAllByRole("radio");
    await user.click(nodes[2]);
    expect(await screen.findByText(/Changes on Dec 20 · 1 save across 1 actor/i)).toBeInTheDocument();
    expect(container.querySelector('[data-slot="day-actor-filter"]')).not.toBeInTheDocument();
    expect(screen.getByText(/No field differences recorded/i)).toBeInTheDocument();
  });

  it("supports keyboard navigation and both per-snapshot and day-level restore", async () => {
    const onRestored = vi.fn();
    const user = userEvent.setup();
    render(<TimeMachineView packs={PACKS} onRestored={onRestored} />);
    await screen.findByText(/Changes on Dec 26/i);

    const nodes = await screen.findAllByRole("radio");
    await waitFor(() => expect(nodes[1]).toHaveAttribute("aria-checked", "true"));
    nodes[1].focus();
    fireEvent.keyDown(nodes[1], { key: "ArrowRight" });
    await waitFor(() => expect(nodes[2]).toHaveAttribute("aria-checked", "true"));
    expect(nodes[2]).toHaveFocus();
    fireEvent.keyDown(nodes[2], { key: "ArrowLeft" });
    await waitFor(() => expect(nodes[1]).toHaveAttribute("aria-checked", "true"));

    // Per-snapshot restore on Claude's save (id 42)
    const snapRestoreBtn = await screen.findByRole("button", { name: /restore snapshot from claude/i });
    await user.click(snapRestoreBtn);
    await waitFor(() => expect(revertHistoryMock).toHaveBeenCalledWith("projects", 42));
    await waitFor(() => expect(onRestored).toHaveBeenCalledWith("projects"));

    // Select Dec 26 again and test day-level restore (oldest snapshot on Dec 26 is id 41)
    const nodesAfter = await screen.findAllByRole("radio");
    await user.click(nodesAfter[1]);
    const dayRestoreBtn = await screen.findByRole("button", { name: /restore before dec 26/i });
    await waitFor(() => expect(dayRestoreBtn).toBeEnabled());
    await user.click(dayRestoreBtn);
    await waitFor(() => expect(revertHistoryMock).toHaveBeenLastCalledWith("projects", 41));
  });

  it("accepts initialSection prop to pre-select a section for MYGIST-42 deep-links", async () => {
    render(<TimeMachineView packs={PACKS} initialSection="preferences" />);
    await waitFor(() => expect(listHistoryMock).toHaveBeenCalledWith("preferences"));
  });

  it("renders only Today (--tm-count: 1) when history is empty", async () => {
    listHistoryMock.mockResolvedValueOnce([]);
    const { container } = render(<TimeMachineView packs={PACKS} />);
    await waitFor(() => {
      const nodes = screen.getAllByRole("radio");
      expect(nodes).toHaveLength(1);
    });
    const scrubber = container.querySelector('[data-slot="timeline-scrubber"]');
    expect(scrubber.style.getPropertyValue("--tm-count")).toBe("1");
    expect(screen.getByText(/This is your live persona/i)).toBeInTheDocument();
  });

  it("normalises labels and never exposes raw as_of or batch ID jargon in visible UI", async () => {
    const { container } = render(<TimeMachineView packs={PACKS} />);
    await screen.findByText(/Changes on Dec 26/i);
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
    await waitFor(() =>
      expect(revertEntityRevisionMock).toHaveBeenCalledWith("project_a1b2c3d4", 9, { state: "after" }),
    );
    await waitFor(() => expect(onRestored).toHaveBeenCalledWith("projects"));
  });

  it("maps entries from a pack's lists", () => {
    const projectsPack = PACKS.find((p) => p.key === "projects");
    expect(collectSectionEntries(projectsPack, CURRENT)).toEqual([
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
    expect(
      describeBatch(
        {
          origin: "curator",
          written_by: null,
          entity_count: 2,
          sections: ["projects"],
          applied_at: "2026-12-22T18:05:00Z",
        },
        { projects: "Projects" },
      ),
    ).toMatchObject({
      tag: "Curator",
      title: "Curator run",
      actionLabel: "Undo run",
    });
  });
});
