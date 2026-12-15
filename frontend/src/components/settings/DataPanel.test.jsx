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
    saveExportFilename: vi.fn(async (filename) => ({ export_filename: filename })),
  };
});

const toastMock = vi.fn();
vi.mock("@/components/ui/use-toast", () => ({
  useToast: () => ({ toast: toastMock }),
}));

import { exportData, importData, exportPersona, saveExportFilename } from "@/lib/api.js";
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
  });
});
