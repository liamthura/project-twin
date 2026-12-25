import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import packs from "@/__fixtures__/packs.json";

vi.mock("@/lib/api.js", () => ({ searchEntries: vi.fn(() => Promise.resolve([])) }));

import { searchEntries } from "@/lib/api.js";
import { SearchDialog } from "./SearchDialog";
import ListRenderer from "@/renderers/ListRenderer";
import { FocusEntryContext } from "@/renderers/focusEntry";

const enabled = packs.filter((p) => ["goals", "lifestyle"].includes(p.key));
const data = {
  goals: { goals: [{ id: "goal_1", title: "Lead climb outdoors" }] },
  lifestyle: { hobbies: [{ id: "hobby_1", name: "Bouldering", notes: "Climbing twice a week" }] },
};

function renderDialog(onOpen = vi.fn()) {
  render(<SearchDialog open onOpenChange={() => {}} packs={enabled} packData={data} onOpen={onOpen} />);
  return onOpen;
}

beforeEach(() => {
  vi.clearAllMocks();
  searchEntries.mockResolvedValue([]);
});

describe("SearchDialog", () => {
  it("finds across sections as you type, and opens the active result with Enter", async () => {
    const user = userEvent.setup();
    const onOpen = renderDialog();
    await user.type(screen.getByRole("combobox"), "climb");
    const options = screen.getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual([
      "Lead climb outdoors",
      "BoulderingHobbies & activities · Climbing twice a week",
    ]);
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    // The term is marked wherever it shows, title and snippet alike.
    expect([...options[0].querySelectorAll("mark")].map((m) => m.textContent)).toEqual(["climb"]);
    expect([...options[1].querySelectorAll("mark")].map((m) => m.textContent)).toEqual(["Climb"]);
    // Each result sits in a group named for its section, so "Lead climb
    // outdoors", which has no detail line, is still read with where it is.
    expect(screen.getByRole("group", { name: "Goals" })).toContainElement(options[0]);
    expect(screen.getByRole("group", { name: "Lifestyle" })).toContainElement(options[1]);
    await user.keyboard("{ArrowDown}{Enter}");
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ section: "lifestyle", entityId: "hobby_1" }));
  });

  it("adds what the server relates by meaning, never repeating a word match", async () => {
    searchEntries.mockResolvedValue([
      { entity_id: "goal_1", section: "goals", title: "Lead climb outdoors", snippet: "" },
      { entity_id: "hobby_9", section: "lifestyle", title: "Grip strength basics", snippet: "…hangboard…" },
      { entity_id: "x", section: "media", title: "A section that is turned off", snippet: "" },
    ]);
    const user = userEvent.setup();
    renderDialog();
    await user.type(screen.getByRole("combobox"), "climb");
    expect(await screen.findByText("Related by meaning")).toBeInTheDocument();
    expect(screen.getByText("Grip strength basics")).toBeInTheDocument();
    // Split by the match's <mark>, so counted by the option's whole text.
    expect(screen.getAllByRole("option").filter((o) => o.textContent === "Lead climb outdoors"))
      .toHaveLength(1);
    expect(screen.queryByText(/turned off/)).not.toBeInTheDocument();
  });

  it("takes word matches for sections it has not loaded from the server", async () => {
    // Only goals is loaded: lifestyle has never been opened on this page.
    searchEntries.mockResolvedValue([
      { entity_id: "hobby_1", section: "lifestyle", title: "Bouldering",
        snippet: "Climbing twice a week", match: "words" },
      // Goals is loaded, so the page's own search is the word search there.
      { entity_id: "goal_2", section: "goals", title: "Climb the Old Man", match: "words" },
    ]);
    const user = userEvent.setup();
    render(<SearchDialog open onOpenChange={() => {}} packs={enabled}
      packData={{ goals: data.goals }} onOpen={vi.fn()} />);
    await user.type(screen.getByRole("combobox"), "climb");
    const lifestyle = await screen.findByRole("group", { name: "Lifestyle" });
    expect(lifestyle).toHaveTextContent("Bouldering");
    expect(screen.queryByText(/Old Man/)).not.toBeInTheDocument();
    expect(screen.queryByText("Related by meaning")).not.toBeInTheDocument();
  });

  it("shows no meaning group when the server has none", async () => {
    const user = userEvent.setup();
    renderDialog();
    await user.type(screen.getByRole("combobox"), "climb");
    await waitFor(() => expect(searchEntries).toHaveBeenCalledWith("climb"));
    expect(screen.queryByText("Related by meaning")).not.toBeInTheDocument();
  });

  it("is never empty on open, shows recents + quick actions with shortcut badges, and preserves query", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    const onOpenChange = vi.fn();
    const { rerender } = render(
      <SearchDialog
        open
        onOpenChange={onOpenChange}
        packs={enabled}
        packData={data}
        quarantinedCount={2}
        onOpen={vi.fn()}
        onAction={onAction}
      />,
    );

    expect(screen.getByRole("group", { name: "Recent" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Quick actions" })).toBeInTheDocument();
    expect(screen.getByText("Run Curator now")).toBeInTheDocument();
    expect(screen.getByText("Open Quarantine (2 flagged)")).toBeInTheDocument();

    // Filter locally at 0ms to an action and invoke with Enter
    const input = screen.getByRole("combobox");
    await user.type(input, "curator");
    expect(screen.getByRole("option", { name: /Run Curator now/ })).toBeInTheDocument();
    await user.keyboard("{Enter}");
    expect(onAction).toHaveBeenCalledWith("run_curator");

    // Closing and reopening preserves the query string within the session
    rerender(
      <SearchDialog
        open={false}
        onOpenChange={onOpenChange}
        packs={enabled}
        packData={data}
        quarantinedCount={2}
        onOpen={vi.fn()}
        onAction={onAction}
      />,
    );
    rerender(
      <SearchDialog
        open
        onOpenChange={onOpenChange}
        packs={enabled}
        packData={data}
        quarantinedCount={2}
        onOpen={vi.fn()}
        onAction={onAction}
      />,
    );
    expect(screen.getByRole("combobox")).toHaveValue("curator");
  });
});

describe("opening an entry from outside the list", () => {
  it("opens that row and says it is done", () => {
    const done = vi.fn();
    const goals = enabled.find((p) => p.key === "goals").sections[0];
    render(
      <FocusEntryContext.Provider value={{ id: "goal_2", done }}>
        <ListRenderer
          node={goals}
          items={[{ id: "goal_1", title: "Ship v3" }, { id: "goal_2", title: "Lead climb outdoors" }]}
          onItems={() => {}}
        />
      </FocusEntryContext.Provider>,
    );
    expect(done).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /^Lead climb outdoors/ })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: /^Ship v3/ })).toHaveAttribute("aria-expanded", "false");
  });
});
