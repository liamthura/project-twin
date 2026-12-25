import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const toastMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    exportPrime: vi.fn(),
    previewMcpContext: vi.fn(),
  };
});

vi.mock("@/components/ui/use-toast", () => ({
  useToast: () => ({ toast: toastMock }),
}));

import { exportPrime, previewMcpContext } from "@/lib/api.js";
import { AssistantPreviewDrawer } from "./AssistantPreviewDrawer";

beforeEach(() => {
  vi.clearAllMocks();
  exportPrime.mockImplementation(async (budget = 600) => ({
    filename: "MYGIST-PRIME.md",
    text: `# Liam — Prime (${budget}t)\nCompact summary.`,
    tokens_estimate: Math.min(412, budget),
    budget,
    truncated: budget === 600,
    persona_version: "a1b2c3d4e5f6",
  }));
  previewMcpContext.mockImplementation(async ({ scope, detail } = {}) => ({
    profile: { name: "Liam" },
    scope,
    detail: detail ?? "default",
    receipt: {
      tokens_returned: 320,
      tokens_baseline: 3600,
      saved_pct: 91.1,
    },
  }));
});

describe("AssistantPreviewDrawer", () => {
  it("renders inside a 5px MatPanel, switches Prime budgets, and omits detail for Minimal/Professional", async () => {
    render(
      <AssistantPreviewDrawer
        open
        onOpenChange={vi.fn()}
        defaultSection="projects"
        sectionTitle="Projects"
      />,
    );

    expect(await screen.findByText(/Compact summary\./)).toBeInTheDocument();
    expect(document.querySelector('[data-slot="mat-panel"]')).toBeInTheDocument();
    expect(screen.getByText(/412 \/ 600t · 0 secrets/i)).toBeInTheDocument();
    expect(screen.getByText(/Excluded: quarantined items, secrets/i)).toBeInTheDocument();

    // Switch Prime budget to 1200t
    fireEvent.click(screen.getByRole("button", { name: "1200t" }));
    await waitFor(() => expect(exportPrime).toHaveBeenCalledWith(1200));

    // Switch to Minimal -> omits `detail` so backend uses scope-aware default
    fireEvent.click(screen.getByRole("button", { name: "Minimal" }));
    await waitFor(() => expect(previewMcpContext).toHaveBeenCalledWith({ scope: "minimal" }));
    expect(await screen.findByText(/91% smaller than full scope/i)).toBeInTheDocument();

    // Switch to Section titles -> passes explicit detail: "titles" for active section
    fireEvent.click(screen.getByRole("button", { name: "Section titles" }));
    await waitFor(() =>
      expect(previewMcpContext).toHaveBeenCalledWith({
        scope: "projects",
        detail: "titles",
      }),
    );
  });

  it("renders tokens_full_persona and trim_reason from /api/mcp/preview receipts", async () => {
    previewMcpContext.mockResolvedValueOnce({
      profile: { name: "Liam" },
      receipt: {
        tokens_returned: 300,
        tokens_full_persona: 4000,
        saved_pct: 92.0,
        trim_reason: "budget",
      },
    });

    render(<AssistantPreviewDrawer open onOpenChange={vi.fn()} />);
    await screen.findByText(/Compact summary\./);

    fireEvent.click(screen.getByRole("button", { name: "Minimal" }));
    expect(await screen.findByText(/300 \/ 4,000t · 0 secrets/i)).toBeInTheDocument();
    expect(screen.getByText(/92% smaller than full scope/i)).toBeInTheDocument();
    expect(
      screen.getByText(/Trimmed to stay within the requested context scope/i),
    ).toBeInTheDocument();
  });

  it("hard-blocks 422 credential_like_text without rendering secret content", async () => {
    const err = new Error("credential_like_text");
    err.status = 422;
    err.code = "credential_like_text";
    err.field = "profile.bio";
    exportPrime.mockRejectedValueOnce(err);

    render(<AssistantPreviewDrawer open onOpenChange={vi.fn()} />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/blocked because it contains a password or key/i);
    expect(alert).toHaveTextContent(/About/i);
  });

  it("copies and downloads the live preview payload", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    window.URL.createObjectURL = vi.fn(() => "blob:preview");
    window.URL.revokeObjectURL = vi.fn();

    render(<AssistantPreviewDrawer open onOpenChange={vi.fn()} />);
    await screen.findByText(/Compact summary\./);

    fireEvent.click(screen.getByRole("button", { name: /Copy Prime/i }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(expect.stringContaining("Compact summary.")),
    );

    fireEvent.click(screen.getByRole("button", { name: /Download/i }));
    expect(window.URL.createObjectURL).toHaveBeenCalled();
  });
});
