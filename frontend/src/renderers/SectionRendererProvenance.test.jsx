import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const getProvenanceMock = vi.hoisted(() => vi.fn());
const listEntityHistoryMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api.js", async (importOriginal) => ({
  ...(await importOriginal()),
  getProvenance: getProvenanceMock,
  listEntityHistory: listEntityHistoryMock,
  revertEntityRevision: vi.fn(),
}));

import packs from "@/__fixtures__/packs.json";
import projectsData from "@/__fixtures__/data/projects.json";
import SectionRenderer from "./SectionRenderer";
import { forgetProvenance } from "./provenance";

const PROJECTS = packs.find((p) => p.key === "projects");

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  forgetProvenance();
  getProvenanceMock.mockResolvedValue({
    entries: {
      project_a1b2c3d4: {
        id: "project_a1b2c3d4",
        title: "MyGist",
        origin: "imported",
        stale: false,
        checked: "2026-12-20",
        updated_at: "2026-12-20",
        added: { by: "Claude", via: "review", at: "2026-12-20" },
        changed: null,
      },
    },
  });
  listEntityHistoryMock.mockResolvedValue([
    {
      id: 7,
      op: "update",
      file_type: "projects",
      created_at: "2026-12-21T10:00:00Z",
      written_by: "Claude",
      via: "review",
      before_data: { name: "MyGist", notes: "Old" },
      after_data: { name: "MyGist", notes: "New" },
      changed_fields: ["notes"],
    },
  ]);
});

describe("SectionRenderer provenance enhancements", () => {
  it("highlights AI/imported entries with a label and textual tag, never colour alone", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <SectionRenderer pack={PROJECTS} data={projectsData} onChange={vi.fn()} />,
    );
    const toggle = screen.getByRole("button", { name: "Highlight AI & imported entries" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(await screen.findByText("Imported · Claude")).toBeInTheDocument();
    const highlighted = container.querySelector('[data-provenance="ai"]');
    expect(highlighted).toBeInTheDocument();
    expect(highlighted).toHaveClass("bg-clay-tint");
    // Toggling off removes both tint and tag.
    await user.click(toggle);
    expect(screen.queryByText("Imported · Claude")).not.toBeInTheDocument();
    expect(container.querySelector('[data-provenance="ai"]')).not.toBeInTheDocument();
  });

  it("opens the non-destructive per-entry provenance/history drawer from an entry", async () => {
    const user = userEvent.setup();
    render(<SectionRenderer pack={PROJECTS} data={projectsData} onChange={vi.fn()} />);
    await screen.findByText("MyGist");
    // Expand the project row to reach its origin footer.
    const rowButton = screen.getAllByRole("button", { name: /MyGist/i })[0];
    await user.click(rowButton);
    const historyButton = await screen.findByRole("button", { name: "History for MyGist" });
    await user.click(historyButton);
    const dialog = await screen.findByRole("dialog", { name: "Provenance & history" });
    expect(await within(dialog).findByText("Updated")).toBeInTheDocument();
    expect(within(dialog).getByText("Notes")).toBeInTheDocument();
    expect(listEntityHistoryMock).toHaveBeenCalledWith("project_a1b2c3d4", 50);
    await waitFor(() =>
      expect(within(dialog).getByRole("button", { name: /Restore MyGist \(Updated\)/i })).toBeInTheDocument(),
    );
  });
});
