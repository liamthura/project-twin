import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const toastMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    exportData: vi.fn(async () => ({ filename: "mygist-backup.zip" })),
    importData: vi.fn(async () => ({ imported_files: ["profile.json"] })),
    getInstanceEgress: vi.fn(),
    listIntegrityAudit: vi.fn(),
  };
});

vi.mock("@/lib/watchtower.js", () => ({
  getWatchtower: vi.fn(),
}));

vi.mock("@/components/ui/use-toast", () => ({
  useToast: () => ({ toast: toastMock }),
}));

import {
  exportData,
  getInstanceEgress,
  importData,
  listIntegrityAudit,
} from "@/lib/api.js";
import { getWatchtower } from "@/lib/watchtower.js";
import { TrustPanel } from "./TrustPanel";

beforeEach(() => {
  vi.clearAllMocks();
  getInstanceEgress.mockResolvedValue({
    embeddings: "none",
    routing_fill: "none",
    email: "none",
  });
  getWatchtower.mockResolvedValue({ activity: [] });
  listIntegrityAudit.mockResolvedValue([
    {
      id: 1,
      event_type: "secret_blocked",
      source: "mcp_propose",
      target_id: "prop-42",
      flags: [{ category: "secret", rule: "stripe_live_key", field: "note", severity: "hard_block" }],
      actor: "claude-code",
      created_at: "2026-12-25T15:24:11Z",
    },
    {
      id: 2,
      event_type: "import_completed",
      source: "import_memory",
      target_id: "batch-1",
      flags: [{ category: "injection", rule: "role_override", field: "note", severity: "quarantine" }],
      actor: "import:claude",
      created_at: "2026-12-24T12:00:00Z",
    },
  ]);
});

describe("TrustPanel", () => {
  it("renders the quiet 3-row Data boundaries ledger with plain Local only status and no raw endpoint URLs", async () => {
    const { container } = render(<TrustPanel />);

    const ledger = await screen.findByRole("region", { name: "Data boundaries" });
    expect(within(ledger).getByText("Local only")).toBeInTheDocument();
    expect(within(ledger).getByText("External servers")).toBeInTheDocument();
    expect(within(ledger).getByText("None connected")).toBeInTheDocument();
    expect(within(ledger).getByText("Search & indexing")).toBeInTheDocument();
    expect(within(ledger).getByText("Runs locally on this device")).toBeInTheDocument();
    expect(within(ledger).getByText("Usage telemetry")).toBeInTheDocument();
    expect(within(ledger).getByText("Off")).toBeInTheDocument();
    expect(container.textContent).not.toContain("/api/instance/egress");
  });

  it("shows honest active external providers when configured", async () => {
    getInstanceEgress.mockResolvedValueOnce({
      embeddings: "openai_compat",
      routing_fill: "typesafe",
      email: "none",
    });
    render(<TrustPanel />);

    const ledger = await screen.findByRole("region", { name: "Data boundaries" });
    const status = ledger.querySelector('[data-slot="data-boundaries-status"]');
    expect(status).toHaveTextContent("typesafe · openai_compat");
    expect(within(ledger).getByText("typesafe")).toBeInTheDocument();
    expect(within(ledger).getByText("openai_compat")).toBeInTheDocument();
  });

  it("renders truthful Applied / Pending / Failed posture chips", async () => {
    getWatchtower.mockResolvedValueOnce({
      activity: [
        { client: "ChatGPT Desktop", method: "tools/call", tool: "prime", calls: 2 },
      ],
    });
    render(<TrustPanel healthDigestEmail={false} />);

    const posture = await screen.findByRole("region", { name: "Active protections" });
    expect(within(posture).getByText("Applied")).toBeInTheDocument();
    expect(within(posture).getByText("Pending")).toBeInTheDocument();
    expect(await within(posture).findByText("Failed")).toBeInTheDocument();
  });

  it("displays human-readable Integrity Audit Log with Refresh and expandable raw metadata receipts", async () => {
    render(<TrustPanel />);

    expect(await screen.findByText(/Blocked secret write · claude-code/i)).toBeInTheDocument();
    expect(screen.getByText(/Completed memory import · claude/i)).toBeInTheDocument();
    expect(screen.getByText(/secret:stripe_live_key \(note\)/i)).toBeInTheDocument();
    expect(screen.getByText(/injection:role_override \(note\)/i)).toBeInTheDocument();

    const toggles = screen.getAllByText("Inspect raw receipt");
    expect(toggles).toHaveLength(2);
    fireEvent.click(toggles[0]);
    expect(screen.getByText(/"stripe_live_key"/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Refresh/i }));
    await waitFor(() => expect(listIntegrityAudit).toHaveBeenCalledTimes(2));
  });

  it("exports Backup .zip with data-state=idle swap button and confirms before Replace restore", async () => {
    render(<TrustPanel />);

    const exportBtn = screen.getByRole("button", { name: /Download Backup \.zip/i });
    expect(exportBtn).toHaveAttribute("data-state", "idle");
    fireEvent.click(exportBtn);
    await waitFor(() => expect(exportData).toHaveBeenCalled());

    // Merge is default
    expect(screen.getByRole("button", { name: /^Merge$/i })).toHaveAttribute("aria-pressed", "true");

    // Replace prompts naming the file before importing
    fireEvent.click(screen.getByRole("button", { name: /^Replace$/i }));
    const file = new File(["zip"], "backup.zip", { type: "application/zip" });
    fireEvent.change(screen.getByTestId("import-file"), { target: { files: [file] } });

    expect(screen.getByText(/backup\.zip/)).toBeInTheDocument();
    expect(importData).not.toHaveBeenCalled();

    const confirm = screen
      .getAllByRole("button", { name: /^Replace$/i })
      .find((b) => !b.hasAttribute("aria-pressed"));
    fireEvent.click(confirm);
    await waitFor(() => expect(importData).toHaveBeenCalledWith(file, "replace"));
  });
});
