import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const toastMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    exportPersona: vi.fn(async (level = "standard") => ({
      filename: "LIAM.md",
      level,
      text: `<!-- MyGist export: LIAM.md, ${level}, 11 December 2026 -->\n# Liam\n\nContent for ${level}.`,
      chars: 82,
      lines: 4,
      rendered_on: "2026-12-11",
      empty: false,
    })),
    exportCard: vi.fn(async (level = "standard") => ({
      schema: "mygist-card/v1",
      exported_at: "2026-12-24T00:00:00Z",
      level,
      sections: { profile: { name: "Liam" } },
    })),
    exportPrime: vi.fn(async (budget = 600) => ({
      filename: "MYGIST-PRIME.md",
      text: `# Liam — MyGist Prime\nGenerated: 2026-12-25T00:00:00Z | Version: abcdef123456\n\nBudget ${budget}`,
      tokens_estimate: 25,
      budget,
      truncated: false,
      generated_at: "2026-12-25T00:00:00Z",
      persona_version: "abcdef123456",
    })),
    getImportPrompt: vi.fn(async () => ({
      prompt: "List every durable fact you have saved about me.",
      instructions: "Paste into ChatGPT, Claude, or Gemini.",
    })),
    importMemory: vi.fn(async () => ({
      batch_id: "11111111-1111-1111-1111-111111111111",
      source: "claude",
      format: "markdown",
      counts: {
        pending: 3,
        quarantined: 1,
        duplicate_pending: 0,
        previously_rejected: 0,
        skipped_existing: 1,
        truncated: 0,
      },
    })),
    saveExportFilename: vi.fn(async (filename) => ({ export_filename: filename })),
  };
});

vi.mock("@/components/ui/use-toast", () => ({
  useToast: () => ({ toast: toastMock }),
}));

import {
  exportCard,
  exportPersona,
  exportPrime,
  getImportPrompt,
  importMemory,
  saveExportFilename,
} from "@/lib/api.js";
import { PortabilityPanel } from "./PortabilityPanel";

const CAPABILITIES = {
  skills: [
    {
      name: "prime",
      uri: "skill://mygist/prime/SKILL.md",
      description: "Bounded persona card loading rules",
      digest: "sha256:9f4c11223344556677889900aabbccdde81b",
      size: 1840,
    },
    {
      name: "propose",
      uri: "skill://mygist/propose/SKILL.md",
      description: "Non-destructive proposal formatting",
      digest: "sha256:3a7111223344556677889900aabbccddc04d",
      size: 2150,
    },
    {
      name: "review",
      uri: "skill://mygist/review/SKILL.md",
      description: "MRTR review rules (excludes quarantined rows)",
      digest: "sha256:7c2211223344556677889900aabbccdd9a10",
      size: 1920,
    },
    {
      name: "setup",
      uri: "skill://mygist/setup/SKILL.md",
      description: "First-run connection checklist",
      digest: "sha256:5b1011223344556677889900aabbccdd4f02",
      size: 1410,
    },
  ],
  prompts: [
    { name: "introduce_me", title: "Introduce me", scope: "persona:read" },
    { name: "propose_session_notes", title: "Propose session notes", scope: "persona:propose" },
    { name: "audit_persona", title: "Audit persona", scope: "persona:write" },
  ],
};

beforeEach(() => vi.clearAllMocks());

describe("PortabilityPanel", () => {
  describe("SEP-2640 Skills & Prompts Inspector (read-only)", () => {
    it("renders all 4 published skills with SHA-256 copyable digests and 3 prompts without raw persona:* scopes", async () => {
      const writeText = vi.fn(async () => {});
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText },
        configurable: true,
      });

      const { container } = render(<PortabilityPanel capabilities={CAPABILITIES} />);
      expect(container.querySelectorAll('[data-slot="skill-row"]')).toHaveLength(4);
      expect(container.querySelectorAll('[data-slot="prompt-row"]')).toHaveLength(3);
      expect(screen.getByText("skill://mygist/prime/SKILL.md")).toBeInTheDocument();
      expect(screen.getByText("1.8 KB")).toBeInTheDocument();
      expect(container.textContent).not.toMatch(/persona:(read|propose|write)/);

      fireEvent.click(screen.getByRole("button", { name: /Copy SHA-256 digest for prime/i }));
      await waitFor(() =>
        expect(writeText).toHaveBeenCalledWith("sha256:9f4c11223344556677889900aabbccdde81b"),
      );
    });
  });

  describe("Prime card (MYGIST-PRIME.md)", () => {
    it("copies and downloads MYGIST-PRIME.md at the selected budget with data-state=idle swap button", async () => {
      const writeText = vi.fn(async () => {});
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText },
        configurable: true,
      });
      window.URL.createObjectURL = vi.fn(() => "blob:prime");
      window.URL.revokeObjectURL = vi.fn();

      render(<PortabilityPanel />);
      expect(screen.getByRole("button", { name: /^600 tokens$/i })).toHaveAttribute(
        "aria-pressed",
        "true",
      );

      const copyBtn = screen.getByRole("button", { name: /Copy MYGIST-PRIME\.md/i });
      expect(copyBtn).toHaveAttribute("data-state", "idle");

      fireEvent.click(screen.getByRole("button", { name: /^1200 tokens$/i }));
      fireEvent.click(copyBtn);

      await waitFor(() => expect(exportPrime).toHaveBeenCalledWith(1200));
      await waitFor(() =>
        expect(writeText).toHaveBeenCalledWith(expect.stringContaining("Budget 1200")),
      );

      fireEvent.click(screen.getByRole("button", { name: /^2000 tokens$/i }));
      fireEvent.click(screen.getByRole("button", { name: /Download MYGIST-PRIME\.md/i }));
      await waitFor(() => expect(exportPrime).toHaveBeenCalledWith(2000));
    });

    it("shows the 422 credential hard-block message without leaking", async () => {
      const credErr = new Error("credential_like_text");
      credErr.status = 422;
      credErr.code = "credential_like_text";
      credErr.field = "profile.bio";
      exportPrime.mockRejectedValueOnce(credErr);

      render(<PortabilityPanel />);
      fireEvent.click(screen.getByRole("button", { name: /Copy MYGIST-PRIME\.md/i }));

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(/Remove it from About in the editor/i);
    });

    it("previews MYGIST-PRIME.md with token usage, version stamp, and truncation notice", async () => {
      exportPrime
        .mockResolvedValueOnce({
          filename: "MYGIST-PRIME.md",
          text: "# Liam — MyGist Prime\nBounded summary.",
          tokens_estimate: 580,
          budget: 600,
          truncated: true,
          persona_version: "abcdef123456",
        })
        .mockResolvedValueOnce({
          filename: "MYGIST-PRIME.md",
          text: "# Liam — MyGist Prime\nExpanded summary for 1200.",
          tokens_estimate: 840,
          budget: 1200,
          truncated: false,
          persona_version: "abcdef123456",
        });

      render(<PortabilityPanel />);
      fireEvent.click(screen.getByRole("button", { name: /preview card/i }));

      expect(await screen.findByText(/Bounded summary\./)).toBeInTheDocument();
      expect(screen.getByText(/~580 \/ 600 tokens/i)).toBeInTheDocument();
      expect(screen.getByText(/v:abcdef12/i)).toBeInTheDocument();
      expect(screen.getByText(/Trimmed to stay within the 600-token budget/i)).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: /^1200 tokens$/i }));
      expect(await screen.findByText(/Expanded summary for 1200\./)).toBeInTheDocument();
      expect(screen.queryByText(/Trimmed to stay within/i)).not.toBeInTheDocument();
    });
  });

  describe("Bring your memory", () => {
    it("copies export prompt, imports pasted text with source selection, and hides auto-classify unless routingEnabled", async () => {
      const writeText = vi.fn(async () => {});
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText },
        configurable: true,
      });
      const onImported = vi.fn();

      const { rerender } = render(
        <PortabilityPanel onImported={onImported} routingEnabled={false} />,
      );
      expect(screen.queryByLabelText(/auto-classify/i)).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: /copy memory prompt/i }));
      await waitFor(() => expect(getImportPrompt).toHaveBeenCalled());
      await waitFor(() =>
        expect(writeText).toHaveBeenCalledWith("List every durable fact you have saved about me."),
      );

      fireEvent.click(screen.getByRole("button", { name: /^ChatGPT$/i }));
      fireEvent.change(screen.getByLabelText(/paste memory text/i), {
        target: { value: "- I use Rust and Postgres." },
      });
      fireEvent.click(screen.getByRole("button", { name: /import pasted text/i }));

      await waitFor(() =>
        expect(importMemory).toHaveBeenCalledWith({
          text: "- I use Rust and Postgres.",
          file: null,
          source: "chatgpt",
          autoClassify: false,
        }),
      );
      expect(
        await screen.findByText(/3 pending · 1 quarantined · 1 already in persona/i),
      ).toBeInTheDocument();
      expect(onImported).toHaveBeenCalled();

      rerender(<PortabilityPanel routingEnabled />);
      fireEvent.click(screen.getByLabelText(/auto-classify/i));
      const file = new File(["- Uses Neovim"], "memories.md", { type: "text/markdown" });
      fireEvent.change(screen.getByTestId("memory-import-file"), { target: { files: [file] } });
      await waitFor(() =>
        expect(importMemory).toHaveBeenCalledWith({
          text: "",
          file,
          source: "chatgpt",
          autoClassify: true,
        }),
      );
    });
  });

  describe("MyGist Card & Markdown export", () => {
    it("previews, updates filename, copies Markdown, and downloads MyGist Card JSON", async () => {
      const writeText = vi.fn(async () => {});
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText },
        configurable: true,
      });
      window.URL.createObjectURL = vi.fn(() => "blob:card");
      window.URL.revokeObjectURL = vi.fn();

      render(<PortabilityPanel exportFilename="LIAM.md" />);
      const input = screen.getByLabelText(/file name/i);
      fireEvent.change(input, { target: { value: "NOTES.md" } });
      fireEvent.blur(input);
      await waitFor(() => expect(saveExportFilename).toHaveBeenCalledWith("NOTES.md"));

      fireEvent.click(screen.getByRole("button", { name: /^preview$/i }));
      expect(await screen.findByText(/Content for standard\./)).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: /^minimal$/i }));
      await waitFor(() => expect(exportPersona).toHaveBeenCalledWith("minimal"));

      fireEvent.click(screen.getByRole("button", { name: /Download MyGist Card \(JSON\)/i }));
      await waitFor(() => expect(exportCard).toHaveBeenCalledWith("minimal"));
    });
  });
});
