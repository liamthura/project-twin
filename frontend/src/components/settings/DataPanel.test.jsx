import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";

vi.mock("@/lib/api.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    exportData: vi.fn(async () => ({ filename: "mygist-backup.zip" })),
    importData: vi.fn(async () => ({ imported_files: ["profile.json"] })),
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
    listIntegrityAudit: vi.fn(async () => ([
      {
        id: 1,
        event_type: "import_completed",
        source: "import_memory",
        target_id: "batch-1",
        flags: [{ category: "injection", rule: "role_override", field: "note", severity: "quarantine" }],
        actor: "import:claude",
        created_at: "2026-12-24T12:00:00Z",
      },
    ])),
    saveExportFilename: vi.fn(async (filename) => ({ export_filename: filename })),
  };
});

const toastMock = vi.fn();
vi.mock("@/components/ui/use-toast", () => ({
  useToast: () => ({ toast: toastMock }),
}));

import {
  exportCard,
  exportData,
  exportPrime,
  getImportPrompt,
  importData,
  importMemory,
  listIntegrityAudit,
  exportPersona,
  saveExportFilename,
} from "@/lib/api.js";
import { DataPanel } from "./DataPanel";

beforeEach(() => vi.clearAllMocks());

describe("DataPanel", () => {
  it("exports on click", async () => {
    render(<DataPanel />);
    fireEvent.click(screen.getByRole("button", { name: /export/i }));
    await waitFor(() => expect(exportData).toHaveBeenCalled());
  });

  it("imports the chosen file in the chosen mode", async () => {
    render(<DataPanel />);
    fireEvent.click(screen.getByRole("button", { name: /^merge$/i }));

    const file = new File(["zip"], "backup.zip", { type: "application/zip" });
    fireEvent.change(screen.getByTestId("import-file"), { target: { files: [file] } });

    await waitFor(() => expect(importData).toHaveBeenCalledWith(file, "merge"));
  });

  it("asks before a replace import, naming the file, and cancel imports nothing", async () => {
    render(<DataPanel />);
    fireEvent.click(screen.getByRole("button", { name: /^replace$/i }));

    const file = new File(["zip"], "backup.zip", { type: "application/zip" });
    fireEvent.change(screen.getByTestId("import-file"), { target: { files: [file] } });

    expect(screen.getByText(/backup\.zip/)).toBeInTheDocument();
    expect(importData).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /^cancel$/i }));
    expect(importData).not.toHaveBeenCalled();

    fireEvent.change(screen.getByTestId("import-file"), { target: { files: [file] } });
    // Two buttons read "Replace" now: the mode toggle and the confirm. The
    // confirm is the destructive one without aria-pressed.
    const confirm = screen.getAllByRole("button", { name: /^replace$/i })
      .find((b) => !b.hasAttribute("aria-pressed"));
    fireEvent.click(confirm);
    await waitFor(() => expect(importData).toHaveBeenCalledWith(file, "replace"));
  });

  it("defaults to merge, the mode that cannot lose anything", () => {
    render(<DataPanel />);
    expect(screen.getByText(/Merge adds/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^merge$/i }))
      .toHaveAttribute("aria-pressed", "true");
  });

  it("describes replace once replace is chosen", () => {
    render(<DataPanel />);
    fireEvent.click(screen.getByRole("button", { name: /^replace$/i }));
    expect(screen.getByText(/Replace overwrites/i)).toBeInTheDocument();
  });

  describe("Export as Markdown", () => {
    it("defaults to Standard and shows the preview returned for the chosen level", async () => {
      render(<DataPanel exportFilename="LIAM.md" />);
      expect(screen.getByRole("button", { name: /^standard$/i }))
        .toHaveAttribute("aria-pressed", "true");

      fireEvent.click(screen.getByRole("button", { name: /^preview$/i }));

      await waitFor(() => expect(exportPersona).toHaveBeenCalledWith("standard"));
      expect(await screen.findByText(/Content for standard\./)).toBeInTheDocument();
      expect(screen.getByText(/82 characters/i)).toBeInTheDocument();
      expect(
        screen.getByText(/This is a copy\. It does not update itself/i),
      ).toBeInTheDocument();
    });

    it("changing the level updates the preview", async () => {
      render(<DataPanel exportFilename="LIAM.md" />);
      fireEvent.click(screen.getByRole("button", { name: /^preview$/i }));
      await screen.findByText(/Content for standard\./);

      fireEvent.click(screen.getByRole("button", { name: /^minimal$/i }));
      await waitFor(() => expect(exportPersona).toHaveBeenCalledWith("minimal"));
      expect(await screen.findByText(/Content for minimal\./)).toBeInTheDocument();
    });

    it("copy uses the file name the user set", async () => {
      const writeText = vi.fn(async () => {});
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText },
        configurable: true,
      });

      exportPersona.mockImplementation(async (level = "standard") => ({
        filename: "NOTES.md",
        level,
        text: `<!-- MyGist export: NOTES.md, ${level}, 11 December 2026 -->\n# Liam`,
        chars: 67,
        lines: 2,
        rendered_on: "2026-12-11",
        empty: false,
      }));

      render(<DataPanel exportFilename="LIAM.md" />);
      const input = screen.getByLabelText(/file name/i);
      fireEvent.change(input, { target: { value: "NOTES.md" } });
      fireEvent.blur(input);
      await waitFor(() => expect(saveExportFilename).toHaveBeenCalledWith("NOTES.md"));

      fireEvent.click(screen.getByRole("button", { name: /^preview$/i }));
      await screen.findByText(/MyGist export: NOTES\.md/);

      fireEvent.click(screen.getByRole("button", { name: /^copy$/i }));
      await waitFor(() => expect(writeText).toHaveBeenCalled());
      expect(writeText.mock.calls[0][0]).toContain("NOTES.md");
      expect(toastMock).toHaveBeenCalledWith(
        expect.objectContaining({ description: expect.stringContaining("NOTES.md") }),
      );
    });

    it("shows the credential message naming the field on 422", async () => {
      const credErr = new Error("credential_like_text");
      credErr.status = 422;
      credErr.code = "credential_like_text";
      credErr.field = "profile.bio";
      exportPersona.mockRejectedValueOnce(credErr);

      render(<DataPanel exportFilename="LIAM.md" />);
      fireEvent.click(screen.getByRole("button", { name: /^preview$/i }));

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(
        /This looks like it contains a password or a key, so MyGist will not export it\. Remove it from About in the editor\./i,
      );
    });

    it("prompts to fill in Profile and Preferences when the persona is empty", async () => {
      exportPersona.mockResolvedValueOnce({
        filename: "MYGIST.md",
        level: "standard",
        text: "<!-- MyGist export: MYGIST.md, standard, 11 December 2026 -->\n# Persona",
        chars: 70,
        lines: 2,
        rendered_on: "2026-12-11",
        empty: true,
      });

      render(<DataPanel />);
      fireEvent.click(screen.getByRole("button", { name: /^preview$/i }));

      const emptyNotice = await screen.findByText(/in MyGist first/i);
      expect(emptyNotice).toHaveTextContent(
        /Fill in Profile and Preferences in MyGist first/i,
      );
      expect(screen.getByRole("link", { name: "Profile" })).toHaveAttribute("href", "#/profile");
      expect(screen.getByRole("link", { name: "Preferences" })).toHaveAttribute(
        "href",
        "#/preferences",
      );
    });

    it("downloads MyGist Card (JSON) at the selected level", async () => {
      const createObjectURL = vi.fn(() => "blob:card");
      const revokeObjectURL = vi.fn();
      window.URL.createObjectURL = createObjectURL;
      window.URL.revokeObjectURL = revokeObjectURL;

      render(<DataPanel />);
      fireEvent.click(screen.getByRole("button", { name: /^minimal$/i }));
      fireEvent.click(screen.getByRole("button", { name: /Download MyGist Card \(JSON\)/i }));

      await waitFor(() => expect(exportCard).toHaveBeenCalledWith("minimal"));
      expect(toastMock).toHaveBeenCalledWith(
        expect.objectContaining({ description: expect.stringContaining("mygist-card-minimal.json") }),
      );
    });
  });

  describe("Bring your memory & Integrity log", () => {
    it("copies the export prompt and imports pasted text with source selection", async () => {
      const writeText = vi.fn(async () => {});
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText },
        configurable: true,
      });
      const onImported = vi.fn();

      render(<DataPanel onImported={onImported} />);

      fireEvent.click(screen.getByRole("button", { name: /copy memory prompt/i }));
      await waitFor(() => expect(getImportPrompt).toHaveBeenCalled());
      await waitFor(() => expect(writeText).toHaveBeenCalledWith("List every durable fact you have saved about me."));

      fireEvent.click(screen.getByRole("button", { name: /^ChatGPT$/i }));
      const textarea = screen.getByLabelText(/paste memory text/i);
      fireEvent.change(textarea, { target: { value: "- I use Rust and Postgres." } });
      fireEvent.click(screen.getByRole("button", { name: /import pasted text/i }));

      await waitFor(() =>
        expect(importMemory).toHaveBeenCalledWith({
          text: "- I use Rust and Postgres.",
          file: null,
          source: "chatgpt",
          autoClassify: false,
        }),
      );
      expect(await screen.findByText(/3 pending · 1 quarantined · 1 already in persona/i)).toBeInTheDocument();
      expect(onImported).toHaveBeenCalled();
    });

    it("uploads a file and hides auto-classify unless routingEnabled is true", async () => {
      const { rerender } = render(<DataPanel routingEnabled={false} />);
      expect(screen.queryByLabelText(/auto-classify/i)).not.toBeInTheDocument();

      rerender(<DataPanel routingEnabled />);
      const toggle = screen.getByLabelText(/auto-classify/i);
      fireEvent.click(toggle);

      const file = new File(["- Uses Neovim"], "memories.md", { type: "text/markdown" });
      fireEvent.change(screen.getByTestId("memory-import-file"), { target: { files: [file] } });

      await waitFor(() =>
        expect(importMemory).toHaveBeenCalledWith({
          text: "",
          file,
          source: "claude",
          autoClassify: true,
        }),
      );
    });

    it("shows an error alert when transcript archive is rejected", async () => {
      const err = new Error("Import failed: 400");
      err.status = 400;
      err.code = "transcript_archive_not_supported";
      err.detail = "MyGist imports memory summaries, not raw conversation transcripts.";
      importMemory.mockRejectedValueOnce(err);

      render(<DataPanel />);
      fireEvent.change(screen.getByLabelText(/paste memory text/i), {
        target: { value: "raw transcript" },
      });
      fireEvent.click(screen.getByRole("button", { name: /import pasted text/i }));

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(/not raw conversation transcripts/i);
    });

    it("loads and displays Integrity log entries when expanded", async () => {
      render(<DataPanel />);
      fireEvent.click(screen.getByRole("button", { name: /integrity log/i }));

      await waitFor(() => expect(listIntegrityAudit).toHaveBeenCalledWith(50));
      expect(await screen.findByText(/import_completed/i)).toBeInTheDocument();
      expect(screen.getByText(/injection:role_override \(note\)/i)).toBeInTheDocument();
    });
  });

  describe("Prime card (MYGIST-PRIME.md)", () => {
    it("copies and downloads MYGIST-PRIME.md at the selected budget", async () => {
      const writeText = vi.fn(async () => {});
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText },
        configurable: true,
      });
      window.URL.createObjectURL = vi.fn(() => "blob:prime");
      window.URL.revokeObjectURL = vi.fn();

      render(<DataPanel />);
      expect(screen.getByRole("button", { name: /^600 tokens$/i }))
        .toHaveAttribute("aria-pressed", "true");

      fireEvent.click(screen.getByRole("button", { name: /^1200 tokens$/i }));
      fireEvent.click(screen.getByRole("button", { name: /Copy MYGIST-PRIME\.md/i }));

      await waitFor(() => expect(exportPrime).toHaveBeenCalledWith(1200));
      await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining("Budget 1200")));
      expect(toastMock).toHaveBeenCalledWith(
        expect.objectContaining({ description: expect.stringContaining("MYGIST-PRIME.md") }),
      );

      fireEvent.click(screen.getByRole("button", { name: /^2000 tokens$/i }));
      fireEvent.click(screen.getByRole("button", { name: /Download MYGIST-PRIME\.md/i }));
      await waitFor(() => expect(exportPrime).toHaveBeenCalledWith(2000));
      expect(toastMock).toHaveBeenCalledWith(
        expect.objectContaining({ description: expect.stringContaining("Downloaded MYGIST-PRIME.md") }),
      );
    });

    it("shows the credential message on 422 without leaking", async () => {
      const credErr = new Error("credential_like_text");
      credErr.status = 422;
      credErr.code = "credential_like_text";
      credErr.field = "profile.bio";
      exportPrime.mockRejectedValueOnce(credErr);

      render(<DataPanel />);
      fireEvent.click(screen.getByRole("button", { name: /Copy MYGIST-PRIME\.md/i }));

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(
        /This looks like it contains a password or a key, so MyGist will not export it\. Remove it from About in the editor\./i,
      );
    });

    it("previews MYGIST-PRIME.md with token usage, version stamp, and truncation notice", async () => {
      exportPrime
        .mockResolvedValueOnce({
          filename: "MYGIST-PRIME.md",
          text: "# Liam — MyGist Prime\nBounded summary.",
          tokens_estimate: 580,
          budget: 600,
          truncated: true,
          generated_at: "2026-12-25T00:00:00Z",
          persona_version: "abcdef123456",
        })
        .mockResolvedValueOnce({
          filename: "MYGIST-PRIME.md",
          text: "# Liam — MyGist Prime\nExpanded summary for 1200.",
          tokens_estimate: 840,
          budget: 1200,
          truncated: false,
          generated_at: "2026-12-25T00:00:00Z",
          persona_version: "abcdef123456",
        });

      render(<DataPanel />);
      fireEvent.click(screen.getByRole("button", { name: /preview card/i }));

      expect(await screen.findByText(/Bounded summary\./)).toBeInTheDocument();
      expect(screen.getByText(/~580 \/ 600 tokens/i)).toBeInTheDocument();
      expect(screen.getByText(/v:abcdef12/i)).toBeInTheDocument();
      expect(screen.getByText(/Trimmed to stay within the 600-token budget/i)).toBeInTheDocument();

      // Changing the budget while preview is open refreshes the preview automatically.
      fireEvent.click(screen.getByRole("button", { name: /^1200 tokens$/i }));
      expect(await screen.findByText(/Expanded summary for 1200\./)).toBeInTheDocument();
      expect(screen.queryByText(/Trimmed to stay within/i)).not.toBeInTheDocument();
    });
  });
});
