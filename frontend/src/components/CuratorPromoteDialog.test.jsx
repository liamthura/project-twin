import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/lib/api", () => ({
  getCuratorPreview: vi.fn(),
  promoteProposal: vi.fn(),
  rejectProposal: vi.fn(),
}));

import { getCuratorPreview, promoteProposal, rejectProposal } from "@/lib/api";
import CuratorPromoteDialog from "./CuratorPromoteDialog";

const PROPOSAL = { id: "p-curator-1", origin: "curator", kind: "note" };
const DETAILS = "word ".repeat(284);

function overlongPreview(overrides = {}) {
  return {
    proposal_id: PROPOSAL.id,
    check: "field_hygiene",
    subkind: "overlong_field",
    promote_mode: "edit_entity",
    stale_finding: false,
    stale_reason: null,
    target: {
      section: "learning_log",
      section_title: "Learning log",
      entity_type: "learning_entry",
      entity_id: "learn_a1b2c3d4",
      id: "learn_a1b2c3d4",
      title: "Homelab server selection",
      field_name: "details",
    },
    secondary: null,
    current_values: {
      details: "Long original details ".repeat(150),
      key_decisions: [],
      followup_items: [],
    },
    suggested_values: {
      details: DETAILS,
      key_decisions: ["Chose refurbished enterprise nodes"],
      followup_items: ["TODO: Benchmark power draw"],
    },
    fields: [
      {
        key: "details",
        label: "Details",
        type: "longtext",
        required: true,
        recommended_max_chars: 2000,
      },
      { key: "key_decisions", label: "Key decisions", type: "strings", required: false },
      { key: "followup_items", label: "Follow-up items", type: "strings", required: false },
    ],
    diff: [
      {
        field: "details",
        label: "Details",
        before: "x".repeat(3192),
        after: DETAILS,
        before_chars: 3192,
        after_chars: 1420,
        recommended_max_chars: 2000,
      },
    ],
    evidence: {
      text: "Homelab server selection field details is 3192 chars",
      rationale: "Curator (field_hygiene): mechanical consistency finding in your persona.",
      check_label: "Field hygiene · Overlong field",
      source_link_section: "learning_log",
    },
    can_remove: false,
    integrity_flags: [],
    requires_acknowledgement: false,
    ...overrides,
  };
}

function renderDialog(overrides = {}) {
  const onClose = vi.fn();
  const onResolved = vi.fn();
  const utils = render(
    <CuratorPromoteDialog
      open
      proposal={PROPOSAL}
      onClose={onClose}
      onResolved={onResolved}
      {...overrides}
    />,
  );
  return { ...utils, onClose, onResolved };
}

beforeEach(() => {
  vi.clearAllMocks();
  getCuratorPreview.mockResolvedValue(overlongPreview());
  promoteProposal.mockResolvedValue({ status: "promoted", mode: "edit_entity", section: "learning_log" });
  rejectProposal.mockResolvedValue({ status: "rejected", section: null });
});

describe("CuratorPromoteDialog", () => {
  it("shows loading progress while the preview request is in flight", async () => {
    getCuratorPreview.mockReturnValue(new Promise(() => {}));
    renderDialog();
    expect(screen.getByText("Preparing structured preview…")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toBeInTheDocument();
  });

  it("renders the overlong preview modal with collapsed evidence, diff, editable fields and max-w-[660px]", async () => {
    const user = userEvent.setup();
    renderDialog();

    const dialog = await screen.findByRole("dialog");
    expect(dialog.className).toContain("max-w-[660px]");
    expect(dialog.className).toContain("max-sm:bottom-0");
    expect(screen.getByRole("heading", { name: "Trim entry in Learning log" })).toBeInTheDocument();
    expect(screen.getByText(/learn_a1b2c3d4/)).toBeInTheDocument();
    expect(screen.getAllByText("Field hygiene · Overlong field").length).toBeGreaterThan(0);
    expect(screen.getByText("3,192 → 1,420 chars · under 1,800 limit")).toBeInTheDocument();
    expect(screen.getByText("1,420 / 1,800 recommended")).toBeInTheDocument();
    expect(screen.getByText(/Updates Learning log · Reversible in Time Machine/)).toBeInTheDocument();

    const evidenceBtn = screen.getByRole("button", { name: "View full observation" });
    expect(evidenceBtn).toHaveAttribute("aria-expanded", "false");
    await user.click(evidenceBtn);
    expect(evidenceBtn).toHaveAttribute("aria-expanded", "true");
    const expanded = document.getElementById(evidenceBtn.getAttribute("aria-controls"));
    expect(expanded).toHaveClass("max-h-[160px]");
    expect(expanded).toHaveTextContent("mechanical consistency finding");

    const details = screen.getByLabelText("Details");
    expect(details).toHaveValue(DETAILS);
    await user.clear(details);
    await user.type(details, "Trimmed details");
    expect(screen.getByText("15 / 1,800 recommended")).toBeInTheDocument();

    const decisions = screen.getByLabelText("Key decisions");
    await user.type(decisions, "\nPicked DDR5 ECC RDIMMs");

    await user.click(screen.getByRole("button", { name: "Apply edit" }));
    await waitFor(() => expect(promoteProposal).toHaveBeenCalledTimes(1));
    expect(promoteProposal).toHaveBeenCalledWith(
      PROPOSAL.id,
      expect.objectContaining({
        mode: "edit_entity",
        entity_id: "learn_a1b2c3d4",
        data: expect.objectContaining({
          details: "Trimmed details",
          key_decisions: ["Chose refurbished enterprise nodes", "Picked DDR5 ECC RDIMMs"],
          followup_items: ["TODO: Benchmark power draw"],
        }),
      }),
    );
    expect(getCuratorPreview).toHaveBeenCalledWith(PROPOSAL.id);
  });

  it("shows the stale finding branch and dismisses via reject", async () => {
    const user = userEvent.setup();
    getCuratorPreview.mockResolvedValue(
      overlongPreview({
        stale_finding: true,
        stale_reason: "This entry's details field is already under 2,000 characters.",
        suggested_values: {},
        fields: [],
        diff: [],
      }),
    );
    const { onResolved, onClose } = renderDialog();
    await screen.findByText("This entry's details field is already under 2,000 characters.");
    expect(screen.getByText("This finding is out of date.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Apply edit" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Dismiss finding" }));
    await waitFor(() => expect(rejectProposal).toHaveBeenCalledWith(PROPOSAL.id));
    expect(onResolved).toHaveBeenCalledWith(
      expect.objectContaining({ id: PROPOSAL.id, status: "rejected" }),
    );
    expect(onClose).toHaveBeenCalled();
  });

  it("blocks a secret finding until edited and highlights the field on 422", async () => {
    const user = userEvent.setup();
    const secretFlags = [
      { category: "secret", rule: "aws_access_key", field: "data.details", severity: "block" },
    ];
    getCuratorPreview.mockResolvedValue(
      overlongPreview({
        integrity_flags: secretFlags,
        requires_acknowledgement: false,
      }),
    );
    promoteProposal.mockRejectedValueOnce({
      status: 422,
      code: "secret_must_be_removed",
      flags: secretFlags,
      message: "API Error 422",
    });
    renderDialog();
    expect(await screen.findByText(/Secret detected in details/)).toBeInTheDocument();
    const button = screen.getByRole("button", { name: "Apply edit" });
    expect(button).toBeDisabled();
    const details = screen.getByLabelText("Details");
    await user.clear(details);
    await user.type(details, "Clean short details");
    expect(button).not.toBeDisabled();
    await user.click(button);
    await waitFor(() => expect(promoteProposal).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(details).toHaveAttribute("aria-invalid", "true"));
    expect(screen.getByText(/Secret detected in details/)).toBeInTheDocument();
  });

  it("requires acknowledgement for a non-secret quarantine flag and sends acknowledge_flags", async () => {
    const user = userEvent.setup();
    getCuratorPreview.mockResolvedValue(
      overlongPreview({
        integrity_flags: [
          { category: "injection", rule: "role_override", field: "note", severity: "quarantine" },
        ],
        requires_acknowledgement: true,
      }),
    );
    renderDialog();
    await screen.findByText(/Prompt injection/);
    const button = screen.getByRole("button", { name: "Apply edit" });
    expect(button).toBeDisabled();
    const ack = screen.getByLabelText("I reviewed this warning — apply anyway");
    expect(ack.className).toContain("tap-target");
    await user.click(ack);
    expect(button).not.toBeDisabled();
    await user.click(button);
    await waitFor(() => expect(promoteProposal).toHaveBeenCalledTimes(1));
    expect(promoteProposal).toHaveBeenCalledWith(
      PROPOSAL.id,
      expect.objectContaining({ acknowledge_flags: true }),
    );
  });

  it("renders unlink preview with struck broken link and removes the link", async () => {
    const user = userEvent.setup();
    getCuratorPreview.mockResolvedValue({
      ...overlongPreview(),
      check: "dangling_links",
      subkind: null,
      promote_mode: "unlink_entity",
      target: {
        section: "projects",
        section_title: "Projects",
        entity_id: "project_1",
        id: "project_1",
        title: "Holder",
      },
      current_values: { related: ["domain_deadbeef", "domain_alive0001"] },
      suggested_values: { related: ["domain_alive0001"] },
      fields: [{ key: "related", label: "Related", type: "strings", required: false }],
      diff: [
        {
          field: "related",
          label: "Related",
          before: ["domain_deadbeef", "domain_alive0001"],
          after: ["domain_alive0001"],
        },
      ],
    });
    renderDialog();
    expect(await screen.findByRole("heading", { name: "Remove broken link in Projects" })).toBeInTheDocument();
    expect(screen.getByText("- domain_deadbeef")).toBeInTheDocument();
    expect(screen.getByText("- domain_deadbeef").className).toContain("line-through");
    await user.click(screen.getByRole("button", { name: "Remove link" }));
    await waitFor(() =>
      expect(promoteProposal).toHaveBeenCalledWith(
        PROPOSAL.id,
        expect.objectContaining({ mode: "unlink_entity", entity_id: "project_1" }),
      ),
    );
  });

  it("supports duplicate merge/link with primary swap", async () => {
    const user = userEvent.setup();
    getCuratorPreview.mockResolvedValue({
      ...overlongPreview(),
      check: "duplicates",
      subkind: "exact",
      promote_mode: "merge_or_link",
      target: {
        section: "circle",
        section_title: "Circle",
        entity_id: "connection_a",
        id: "connection_a",
        title: "Ada Lovelace",
      },
      secondary: {
        section: "circle",
        entity_title: "Circle",
        entity_id: "connection_b",
        id: "connection_b",
        title: "Ada Lovelace!",
      },
      current_values: { name: "Ada Lovelace", notes: "First" },
      suggested_values: { name: "Ada Lovelace", notes: "First\n\nSecond" },
      fields: [
        { key: "name", label: "Name", type: "text", required: true },
        { key: "notes", label: "Notes", type: "longtext", required: false },
      ],
      diff: [],
    });
    renderDialog();
    expect(await screen.findByRole("heading", { name: "Merge or link duplicate in Circle" })).toBeInTheDocument();
    expect(screen.getByText("connection_a")).toBeInTheDocument();
    expect(screen.getByText("connection_b")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Swap primary" }));
    await user.click(screen.getByRole("button", { name: "Keep separate & link" }));
    await waitFor(() =>
      expect(promoteProposal).toHaveBeenCalledWith(
        PROPOSAL.id,
        expect.objectContaining({
          mode: "link_entities",
          entity_id: "connection_b",
          secondary_entity_id: "connection_a",
        }),
      ),
    );
    expect(screen.getByRole("button", { name: "Merge entries" })).toBeInTheDocument();
  });

  it("supports gone-quiet keep as is and edit modes", async () => {
    const user = userEvent.setup();
    getCuratorPreview.mockResolvedValue({
      ...overlongPreview(),
      check: "gone_quiet",
      subkind: null,
      promote_mode: "keep_or_edit",
      target: {
        section: "projects",
        section_title: "Projects",
        entity_id: "project_old",
        id: "project_old",
        title: "Old project",
      },
      current_values: { name: "Old project", description: "Still true" },
      suggested_values: { name: "Old project", description: "Still true" },
      fields: [
        { key: "name", label: "Name", type: "text", required: true },
        { key: "description", label: "Description", type: "longtext", required: false },
      ],
      diff: [],
      can_remove: true,
    });
    renderDialog();
    expect(await screen.findByRole("heading", { name: "Update status in Projects" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Keep as is" }));
    await waitFor(() =>
      expect(promoteProposal).toHaveBeenCalledWith(
        PROPOSAL.id,
        expect.objectContaining({ mode: "keep_entity" }),
      ),
    );
    expect(screen.getByRole("button", { name: "Remove entry" })).toBeInTheDocument();
  });
});
