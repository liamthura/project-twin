import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import packsFixture from "@/__fixtures__/packs.json";

vi.mock("@/lib/api.js", () => ({
  getHealthDigest: vi.fn(),
  getInstanceEgress: vi.fn(),
  listCuratorRuns: vi.fn(),
  listHistoryBatches: vi.fn(),
  listQuarantinedProposals: vi.fn(),
  listStale: vi.fn(),
  runCurator: vi.fn(),
  getImportPrompt: vi.fn(),
  importMemory: vi.fn(),
}));

vi.mock("@/lib/watchtower.js", () => ({
  getWatchtower: vi.fn(),
}));

import {
  getHealthDigest,
  getInstanceEgress,
  listCuratorRuns,
  listHistoryBatches,
  listQuarantinedProposals,
  listStale,
  runCurator,
} from "@/lib/api.js";
import { getWatchtower } from "@/lib/watchtower.js";
import { splitQuarantineFlags } from "@/lib/overviewMetrics.js";
import { OverviewPage } from "./OverviewPage";

const POPULATED_DIGEST = {
  generated_at: "2026-12-25T10:00:00Z",
  tokens: {
    minimal: 320,
    professional: 880,
    full: 2400,
    by_section: [
      { section: "profile", entities: 6, chars: 800, tokens: 200, disabled: false },
      { section: "preferences", entities: 8, chars: 1100, tokens: 275, disabled: false },
      { section: "projects", entities: 9, chars: 1400, tokens: 350, disabled: false },
      { section: "goals", entities: 4, chars: 600, tokens: 150, disabled: false },
      { section: "knowledge", entities: 5, chars: 700, tokens: 175, disabled: false },
      { section: "lifestyle", entities: 2, chars: 300, tokens: 75, disabled: false },
      { section: "circle", entities: 0, chars: 0, tokens: 0, disabled: false },
      { section: "learning_log", entities: 3, chars: 450, tokens: 112, disabled: false },
    ],
  },
  hygiene: {
    stale_count: 1,
    duplicate_candidates: 0,
    passed_goals: 0,
    dangling_links: 0,
    overlong_fields: 0,
  },
  queue: {
    pending_entity: 2,
    pending_note: 1,
    quarantined: 2,
    open_batches: 1,
  },
  provenance: {
    total_entities: 37,
    user_authored: 20,
    assistant_approved: 10,
    imported: 4,
    curator_approved: 1,
    agent_direct: 2,
    assistant_approvals_total: 14,
    human_verified_entities: 35,
    unverified_direct_writes: 2,
  },
  recent_changes_7d: 14,
  last_curator_run: {
    id: "run_1",
    trigger: "manual",
    found_count: 1,
    filed_count: 1,
    completed_at: "2026-12-25T09:00:00Z",
  },
};

function setupPopulatedMocks() {
  getHealthDigest.mockResolvedValue(POPULATED_DIGEST);
  listQuarantinedProposals.mockResolvedValue([
    {
      id: "q1",
      status: "quarantined",
      integrity_flags: [
        { category: "secret", rule: "github_token", field: "data.notes", severity: "block" },
      ],
    },
    {
      id: "q2",
      status: "quarantined",
      integrity_flags: [
        { category: "instruction_injection", rule: "role_override", field: "data.notes", severity: "quarantine" },
      ],
    },
  ]);
  listStale.mockResolvedValue([{ entity_id: "g1", title: "Old goal" }]);
  listHistoryBatches.mockResolvedValue([
    {
      batch_id: "b1",
      source: "import:claude",
      entity_count: 14,
      sections: ["preferences", "projects"],
      applied_at: "2026-12-25T09:14:00Z",
    },
  ]);
  listCuratorRuns.mockResolvedValue([POPULATED_DIGEST.last_curator_run]);
  getInstanceEgress.mockResolvedValue({
    embeddings: "none",
    routing_fill: "none",
    email: "none",
  });
  getWatchtower.mockResolvedValue({
    clients: [{ name: "Claude Code" }, { name: "Cursor" }],
  });
  runCurator.mockResolvedValue({ filed_count: 1, found_count: 1 });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("OverviewPage", () => {
  it("renders stat-free header, 3 Persona Health tiles, ground-inverse Provenance strip, Quarantine row, and Recent changes", async () => {
    setupPopulatedMocks();
    const onNavigate = vi.fn();
    const user = userEvent.setup();

    render(
      <OverviewPage
        packs={packsFixture.filter((p) => p.enabled)}
        proposalCounts={{ entity: 2, note: 1, quarantined: 2, total: 3 }}
        onNavigate={onNavigate}
      />,
    );

    // Stat-free editorial header
    expect(screen.getByRole("heading", { name: "Overview", level: 1 })).toBeInTheDocument();
    expect(
      screen.getByText("Review flagged suggestions and keep your profile current."),
    ).toBeInTheDocument();

    // 3 Persona-Health tiles
    expect(await screen.findByText("Persona coverage")).toBeInTheDocument();
    expect(screen.getByText("Freshness & hygiene")).toBeInTheDocument();
    expect(screen.getByText("Review & integrity")).toBeInTheDocument();

    // Interactive concentration bar readout
    const projectsBar = await screen.findByRole("button", { name: "Projects: 9 entries" });
    fireEvent.mouseEnter(projectsBar);
    expect(screen.getByText("Projects · 9 entries")).toBeInTheDocument();

    // Ground-inverse Provenance & Trust strip
    const strip = screen.getByLabelText("Persona provenance and trust summary");
    expect(strip).toHaveClass("mygist-provenance-strip");
    expect(strip).toHaveTextContent("You-authored");
    expect(strip).toHaveTextContent("54%");
    expect(strip).toHaveTextContent("20 written by you · 10 approved from assistants · 4 imported");
    expect(strip).toHaveTextContent("Human-verified");
    expect(strip).toHaveTextContent("95%");
    expect(strip).toHaveTextContent("35 reviewed · 2 direct assistant writes");
    expect(strip).not.toHaveTextContent("100% Human-verified");
    expect(strip).not.toHaveTextContent("0 unverified writes");
    expect(strip).toHaveTextContent("2 Assistants");
    expect(strip).toHaveTextContent("Zero egress");

    // Quiet architectural Quarantine attention row
    const quarantineRow = screen.getByRole("region", { name: "Quarantine attention" });
    expect(quarantineRow).toHaveClass("mygist-quarantine-row");
    expect(quarantineRow).toHaveTextContent("2 flagged proposals waiting for review");
    expect(quarantineRow).toHaveTextContent(
      "1 secret must be edited before approval. 1 standing instruction requires confirmation.",
    );

    // Review & integrity breakdown reflects real backend integrity_flags split
    const secretLabel = screen.getByText("Secret blocked");
    expect(secretLabel.closest("div")).toHaveTextContent("Secret blocked1");
    const standingLabel = screen.getByText("Standing instruction");
    expect(standingLabel.closest("div")).toHaveTextContent("Standing instruction1");

    await user.click(screen.getByRole("button", { name: "Open Quarantine" }));
    expect(onNavigate).toHaveBeenCalledWith("review", "quarantined");

    // Recent changes strips `import:` prefix
    expect(screen.getByText("Claude · 14 entries applied")).toBeInTheDocument();
    expect(screen.getByText("Persona Health check completed")).toBeInTheDocument();
  });

  it("shows assistant approvals total when historical approvals were updates, and zero direct writes copy", async () => {
    setupPopulatedMocks();
    getHealthDigest.mockResolvedValue({
      ...POPULATED_DIGEST,
      provenance: {
        total_entities: 163,
        user_authored: 163,
        assistant_approved: 0,
        imported: 0,
        curator_approved: 0,
        agent_direct: 0,
        assistant_approvals_total: 45,
        human_verified_entities: 163,
        unverified_direct_writes: 0,
      },
    });
    render(
      <OverviewPage
        packs={packsFixture.filter((p) => p.enabled)}
        proposalCounts={{ entity: 2, note: 1, quarantined: 2, total: 3 }}
        onNavigate={vi.fn()}
      />,
    );
    const strip = await screen.findByLabelText("Persona provenance and trust summary");
    expect(strip).toHaveTextContent("100%");
    expect(strip).toHaveTextContent("163 written by you · 45 assistant edits approved");
    expect(strip).toHaveTextContent("Every assistant edit reviewed · 0 direct writes");
  });

  it("hides the Quarantine attention row when quarantined count is 0", async () => {
    setupPopulatedMocks();
    getHealthDigest.mockResolvedValue({
      ...POPULATED_DIGEST,
      queue: { pending_entity: 1, pending_note: 0, quarantined: 0, open_batches: 0 },
    });
    listQuarantinedProposals.mockResolvedValue([]);

    render(
      <OverviewPage
        packs={packsFixture.filter((p) => p.enabled)}
        proposalCounts={{ entity: 1, note: 0, quarantined: 0, total: 1 }}
        onNavigate={vi.fn()}
      />,
    );

    await screen.findByText("Persona coverage");
    expect(screen.queryByRole("region", { name: "Quarantine attention" })).not.toBeInTheDocument();
  });

  it("runs Curator via width-locked 4-state SwapActionButton initialized to idle", async () => {
    setupPopulatedMocks();
    const user = userEvent.setup();

    render(
      <OverviewPage
        packs={packsFixture.filter((p) => p.enabled)}
        proposalCounts={{ entity: 2, note: 1, quarantined: 2, total: 3 }}
        onNavigate={vi.fn()}
      />,
    );

    const curatorBtn = screen.getByRole("button", { name: /Run Curator/i });
    expect(curatorBtn).toHaveAttribute("data-state", "idle");
    expect(curatorBtn.className).toContain("max-md:min-h-[44px]");

    await user.click(curatorBtn);
    await waitFor(() => expect(runCurator).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(curatorBtn).toHaveAttribute("data-state", "done"));
  });

  it("MYGIST-39: shows 'All clean' when all findings were dismissed, '3 in Review' when already open, and '2 filed' when newly filed", async () => {
    const user = userEvent.setup();

    // Case 1: all 11 dismissed -> All clean (never "11 found")
    setupPopulatedMocks();
    runCurator.mockResolvedValue({
      filed: 0,
      found: 0,
      already_open: 0,
      dismissed: 11,
      suppressed: 11,
    });
    const { unmount } = render(
      <OverviewPage
        packs={packsFixture.filter((p) => p.enabled)}
        proposalCounts={{ entity: 0, note: 0, quarantined: 0, total: 0 }}
        onNavigate={vi.fn()}
      />,
    );
    const btn1 = screen.getByRole("button", { name: /Run Curator/i });
    await user.click(btn1);
    await waitFor(() => expect(btn1).toHaveAttribute("data-state", "done"));
    expect(btn1).toHaveTextContent("All clean");
    expect(btn1).not.toHaveTextContent("11 found");
    unmount();

    // Case 2: 0 new filed, 3 already open -> "3 in Review"
    setupPopulatedMocks();
    runCurator.mockResolvedValue({
      filed: 0,
      found: 3,
      already_open: 3,
      dismissed: 8,
      suppressed: 11,
    });
    const r2 = render(
      <OverviewPage
        packs={packsFixture.filter((p) => p.enabled)}
        proposalCounts={{ entity: 0, note: 3, quarantined: 0, total: 3 }}
        onNavigate={vi.fn()}
      />,
    );
    const btn2 = screen.getByRole("button", { name: /Run Curator/i });
    await user.click(btn2);
    await waitFor(() => expect(btn2).toHaveAttribute("data-state", "done"));
    expect(btn2).toHaveTextContent("3 in Review");
    r2.unmount();

    // Case 3: 2 newly filed -> "2 filed"
    setupPopulatedMocks();
    runCurator.mockResolvedValue({
      filed: 2,
      found: 5,
      already_open: 3,
      dismissed: 0,
      suppressed: 3,
    });
    render(
      <OverviewPage
        packs={packsFixture.filter((p) => p.enabled)}
        proposalCounts={{ entity: 0, note: 5, quarantined: 0, total: 5 }}
        onNavigate={vi.fn()}
      />,
    );
    const btn3 = screen.getByRole("button", { name: /Run Curator/i });
    await user.click(btn3);
    await waitFor(() => expect(btn3).toHaveAttribute("data-state", "done"));
    expect(btn3).toHaveTextContent("2 filed");
  });

  it("MYGIST-40: renders real watchtower.clients count, deduplicated client names, and syncs assistantCount via onDataLoaded", async () => {
    setupPopulatedMocks();
    const onDataLoaded = vi.fn();
    getWatchtower.mockResolvedValue({
      clients: [
        { id: "g1", client_id: "c1", name: "Gemini", kind: "oauth", status: "active" },
        { id: "g2", client_id: "c2", name: "Gemini", kind: "oauth", status: "idle" },
        { id: "t1", client_id: "t1", name: "Claude Code", kind: "token", status: "active" },
      ],
      connection: { state: "connected", name: "Gemini", kind: "grant", total: 3 },
      grant_status: { c1: { has_active_token: true, last_token_at: "2026-12-28T10:00:00Z" } },
      assistant: { called: true, read: true, suggested: false, last_seen: "2026-12-28T10:00:00Z" },
    });

    render(
      <OverviewPage
        packs={packsFixture.filter((p) => p.enabled)}
        proposalCounts={{ entity: 2, note: 1, quarantined: 2, total: 3 }}
        onNavigate={vi.fn()}
        onDataLoaded={onDataLoaded}
      />,
    );

    const strip = await screen.findByLabelText("Persona provenance and trust summary");
    await waitFor(() => expect(strip).toHaveTextContent("3 Assistants"));
    expect(strip).toHaveTextContent("Gemini, Claude Code · Local storage only");
    expect(strip).not.toHaveTextContent("Gemini, Gemini");
    expect(onDataLoaded).toHaveBeenCalledWith(
      expect.objectContaining({ assistantCount: 3 }),
    );
  });

  it("MYGIST-40: renders +N overflow when more than 3 distinct client names are connected", async () => {
    setupPopulatedMocks();
    getWatchtower.mockResolvedValue({
      clients: [
        { id: "g1", name: "Gemini", kind: "oauth", status: "active" },
        { id: "g2", name: "Claude Code", kind: "oauth", status: "active" },
        { id: "g3", name: "Cursor", kind: "oauth", status: "idle" },
        { id: "t1", name: "Codex", kind: "token", status: "active" },
        { id: "t2", name: "Windsurf", kind: "token", status: "unused" },
      ],
      connection: { state: "connected", name: "Gemini", kind: "grant", total: 5 },
      assistant: { called: true, read: true },
    });

    render(
      <OverviewPage
        packs={packsFixture.filter((p) => p.enabled)}
        proposalCounts={{ entity: 2, note: 1, quarantined: 2, total: 3 }}
        onNavigate={vi.fn()}
      />,
    );

    const strip = await screen.findByLabelText("Persona provenance and trust summary");
    await waitFor(() => expect(strip).toHaveTextContent("5 Assistants"));
    expect(strip).toHaveTextContent("Gemini, Claude Code, Cursor +2 · Local storage only");
  });

  it("auto-renders the empty-account launchpad without any Active/Waiting toggle", async () => {
    getHealthDigest.mockResolvedValue({
      tokens: {
        minimal: 0,
        professional: 0,
        full: 0,
        by_section: [{ section: "profile", entities: 0, chars: 0, tokens: 0, disabled: false }],
      },
      hygiene: { stale_count: 0, duplicate_candidates: 0, passed_goals: 0, dangling_links: 0 },
      queue: { pending_entity: 0, pending_note: 0, quarantined: 0, open_batches: 0 },
      recent_changes_7d: 0,
      last_curator_run: null,
    });
    listQuarantinedProposals.mockResolvedValue([]);
    listStale.mockResolvedValue([]);
    listHistoryBatches.mockResolvedValue([]);
    listCuratorRuns.mockResolvedValue([]);
    getInstanceEgress.mockResolvedValue({ embeddings: "none", routing_fill: "none" });
    getWatchtower.mockResolvedValue({ clients: [] });

    render(
      <OverviewPage
        packs={packsFixture.filter((p) => p.enabled)}
        proposalCounts={{ entity: 0, note: 0, quarantined: 0, total: 0 }}
        onNavigate={vi.fn()}
      />,
    );

    expect(
      await screen.findByText("Import memories or connect an assistant to get started."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Import memory or card" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Connect an assistant" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Build profile" })).toBeInTheDocument();

    // MYGIST-31: the leftover prototype Active | Waiting toggle is gone.
    expect(document.querySelector('[data-slot="overview-state-toggle"]')).toBeNull();
    expect(screen.queryByRole("group", { name: "Overview activity state" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Waiting" })).not.toBeInTheDocument();
    expect(document.querySelector('[data-slot="overview-waiting"]')).not.toBeNull();
  });

  it("never renders the waiting launchpad or state toggle for a populated account", async () => {
    setupPopulatedMocks();

    render(
      <OverviewPage
        packs={packsFixture.filter((p) => p.enabled)}
        proposalCounts={{ entity: 2, note: 1, quarantined: 2, total: 3 }}
        onNavigate={vi.fn()}
      />,
    );

    await screen.findByText("Persona coverage");
    expect(document.querySelector('[data-slot="overview-state-toggle"]')).toBeNull();
    expect(document.querySelector('[data-slot="overview-waiting"]')).toBeNull();
    expect(screen.queryByRole("button", { name: "Active" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Waiting" })).not.toBeInTheDocument();
  });

  it("classifies multiple backend integrity_flags secrets with plural copy and exact Secret blocked count", async () => {
    setupPopulatedMocks();
    getHealthDigest.mockResolvedValue({
      ...POPULATED_DIGEST,
      queue: { pending_entity: 1, pending_note: 0, quarantined: 3, open_batches: 1 },
    });
    listQuarantinedProposals.mockResolvedValue([
      {
        id: "q1",
        status: "quarantined",
        integrity_flags: [
          { category: "secret", rule: "openai_key", field: "data.notes", severity: "block" },
        ],
      },
      {
        id: "q2",
        status: "quarantined",
        integrity_flags: [
          { category: "secret", rule: "aws_access_key", field: "data.summary", severity: "block" },
        ],
      },
      {
        id: "q3",
        status: "quarantined",
        integrity_flags: [
          { category: "instruction_injection", rule: "system_prompt", field: "data.notes", severity: "quarantine" },
        ],
      },
    ]);

    render(
      <OverviewPage
        packs={packsFixture.filter((p) => p.enabled)}
        proposalCounts={{ entity: 1, note: 0, quarantined: 3, total: 1 }}
        onNavigate={vi.fn()}
      />,
    );

    const quarantineRow = await screen.findByRole("region", { name: "Quarantine attention" });
    expect(quarantineRow).toHaveTextContent("3 flagged proposals waiting for review");
    expect(quarantineRow).toHaveTextContent(
      "2 secrets must be edited before approval. 1 standing instruction requires confirmation.",
    );
    expect(screen.getByText("Secret blocked").closest("div")).toHaveTextContent("Secret blocked2");
    expect(screen.getByText("Standing instruction").closest("div")).toHaveTextContent(
      "Standing instruction1",
    );
  });
});

describe("splitQuarantineFlags", () => {
  it("detects secrets authoritatively from backend integrity_flags category and falls back for legacy flags", () => {
    expect(
      splitQuarantineFlags(
        [
          {
            id: "a",
            integrity_flags: [
              { category: "secret", rule: "generic_env", field: "data.notes", severity: "block" },
            ],
          },
          {
            id: "b",
            integrity_flags: [
              {
                category: "instruction_injection",
                rule: "ignore_secret_prompt",
                field: "data.notes",
                severity: "quarantine",
              },
            ],
          },
          {
            id: "c",
            flags: ["secret_pattern"],
          },
        ],
        3,
      ),
    ).toEqual({ secretBlocked: 2, standingInstruction: 1 });
  });

  it("integrates Bring-Your-Memory import and a Watchtower connection check in the waiting state without auto-approval", async () => {
    getHealthDigest.mockResolvedValue({
      tokens: { minimal: 0, professional: 0, full: 0, by_section: [] },
      hygiene: { stale_count: 0, duplicate_candidates: 0, passed_goals: 0, dangling_links: 0 },
      queue: { pending_entity: 0, pending_note: 0, quarantined: 0, open_batches: 0 },
      recent_changes_7d: 0,
      last_curator_run: null,
    });
    listQuarantinedProposals.mockResolvedValue([]);
    listStale.mockResolvedValue([]);
    listHistoryBatches.mockResolvedValue([]);
    listCuratorRuns.mockResolvedValue([]);
    getInstanceEgress.mockResolvedValue({ embeddings: "none", routing_fill: "none" });
    getWatchtower.mockResolvedValue({ clients: [], connection: { state: "none", total: 0 } });
    const onNavigate = vi.fn();
    const user = userEvent.setup();
    render(
      <OverviewPage
        packs={packsFixture.filter((p) => p.enabled)}
        proposalCounts={{ entity: 0, note: 0, quarantined: 0, total: 0 }}
        onNavigate={onNavigate}
      />,
    );
    expect(await screen.findByText(/Watchtower sees no assistant calls yet/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Import memory or card" }));
    const dialog = await screen.findByRole("dialog", { name: /import memory or mygist card/i });
    expect(within(dialog).getByLabelText(/paste memory text/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/Nothing is approved or saved to your persona automatically/i)).toBeInTheDocument();
    expect(onNavigate).not.toHaveBeenCalled();
  });
});
