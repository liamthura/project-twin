import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Landing from "./Landing";
import { FAQ, FOOTER } from "./content";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Reduced motion, deliberately, and only in this file.
//
// The section entrances start at opacity 0 and animate in. jsdom runs no
// animation frames, so without this every assertion about content inside a
// section fails toBeVisible() on an element that is present and correct.
// Reporting reduced motion takes blur-fade's plain-div path -- which is the
// branch these tests should exercise anyway, since they assert on content
// rather than on whether a transition played.
//
// Scoped here rather than added to src/test/setup.js: a global stub overrides
// the per-file ones other suites already install, and doing that broke 29
// tests across six files that depend on their own matchMedia answers.
beforeAll(() => {
  window.matchMedia = (query) => ({
    matches: /prefers-reduced-motion/.test(query),
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  });
});

describe("Landing: the FAQ disclosure", () => {
  it("ships every question closed", () => {
    render(<Landing />);

    for (const group of FAQ.groups) {
      for (const item of group.items) {
        expect(screen.getByRole("button", { name: item.q })).toHaveAttribute(
          "aria-expanded",
          "false",
        );
      }
    }
  });

  it("keeps collapsed answers out of the accessibility tree", () => {
    // grid-rows-[0fr] hides an answer visually. Without aria-hidden a screen
    // reader still reads all nine straight through, which is the opposite of
    // what a disclosure is for.
    render(<Landing />);
    const answer = screen.getByText(FAQ.groups[0].items[0].a);
    expect(answer).toHaveAttribute("aria-hidden", "true");
  });

  it("reveals an answer when its question is activated", async () => {
    const user = userEvent.setup();
    render(<Landing />);

    const item = FAQ.groups[0].items[0];
    await user.click(screen.getByRole("button", { name: item.q }));

    expect(screen.getByRole("button", { name: item.q })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByText(item.a)).not.toHaveAttribute("aria-hidden", "true");
  });

  it("closes again on a second activation", async () => {
    const user = userEvent.setup();
    render(<Landing />);

    const item = FAQ.groups[1].items[0];
    const toggle = screen.getByRole("button", { name: item.q });
    await user.click(toggle);
    await user.click(toggle);

    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText(item.a)).toHaveAttribute("aria-hidden", "true");
  });
});

describe("Landing: the waitlist field", () => {
  beforeEach(() => {
    vi.spyOn(global, "fetch").mockResolvedValue({ ok: true, status: 200 });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** The hero form. Scoped deliberately: the nav CTA carries the same
   *  accessible name, because it is the same action. */
  function heroWaitlist() {
    const field = screen.getAllByRole("textbox", { name: /email address/i })[0];
    const form = field.closest("form");
    return { field, form, submit: within(form).getByRole("button") };
  }

  it("rejects a malformed address without calling the server", async () => {
    const user = userEvent.setup();
    render(<Landing />);

    const { field, submit } = heroWaitlist();
    await user.type(field, "not-an-email");
    await user.click(submit);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /does not look like an email address/i,
    );
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("confirms in place once the address is accepted", async () => {
    const user = userEvent.setup();
    render(<Landing />);

    const { field, submit } = heroWaitlist();
    await user.type(field, "maya@example.com");
    await user.click(submit);

    expect(await screen.findByRole("status")).toHaveTextContent(/you're on the list/i);
    expect(global.fetch).toHaveBeenCalledWith(
      "/api/waitlist",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("surfaces a failure rather than pretending it worked", async () => {
    global.fetch.mockResolvedValue({ ok: false, status: 500, json: async () => null });
    const user = userEvent.setup();
    render(<Landing />);

    const { field, submit } = heroWaitlist();
    await user.type(field, "maya@example.com");
    await user.click(submit);

    expect(await screen.findByRole("alert")).toHaveTextContent(/something went wrong/i);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("repeats the server's reason when it rejects the address", async () => {
    global.fetch.mockResolvedValue({
      ok: false,
      status: 422,
      json: async () => ({ detail: "That does not look like an email address." }),
    });
    const user = userEvent.setup();
    render(<Landing />);

    // Passes this component's own check, so only the server can reject it.
    const { field, submit } = heroWaitlist();
    await user.type(field, "maya@example.x");
    await user.click(submit);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /does not look like an email address/i,
    );
  });
});

describe("Landing: links that have nowhere to go", () => {
  it("renders a destinationless link as text, not as a dead anchor", () => {
    render(<Landing />);
    const footer = screen.getByRole("contentinfo");

    const undestined = FOOTER.groups
      .flatMap((g) => g.links)
      .filter((l) => l.href === null)
      .map((l) => l.label);

    // Privacy has a real page now and Terms was removed rather than left
    // greyed out, so GitHub is the only one left -- the repository is still
    // private, which is the reason recorded next to it in content.js.
    expect(undestined).toEqual(["GitHub"]);
    for (const label of undestined) {
      expect(within(footer).getByText(label).tagName).not.toBe("A");
    }
  });

  it("points Privacy at a page that exists", () => {
    // The last thing a visitor saw, directly after handing over an email
    // address, used to be a greyed-out Privacy link. For a UK product
    // collecting addresses that is a gap, not just a missing nicety.
    render(<Landing />);
    const footer = screen.getByRole("contentinfo");

    expect(within(footer).getByRole("link", { name: "Privacy" })).toHaveAttribute(
      "href",
      "/docs/privacy",
    );
    expect(within(footer).queryByText("Terms")).toBeNull();
  });
});

describe("Landing: sign in", () => {
  it("hands over rather than handling auth itself", async () => {
    const user = userEvent.setup();
    const onSignIn = vi.fn();
    render(<Landing onSignIn={onSignIn} />);

    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(onSignIn).toHaveBeenCalledTimes(1);
  });
});

describe("Landing: the hero pair", () => {
  it("keeps both mock frames out of the accessibility tree", () => {
    // The frames are decorative product imagery. Without aria-hidden the
    // editor mock's own headings land between the hero h1 and the first
    // section h2, and its invented persona strings read out as if they were
    // the visitor's own. That shipped once: the real outline was
    // `h1 -> h3 Profile -> h2 Three steps.`
    render(<Landing />);

    const outline = screen
      .getAllByRole("heading")
      .map((h) => Number(h.tagName.slice(1)));

    expect(outline[0]).toBe(1);
    // No h3 before the first h2 -- i.e. nothing from a mock jumped the queue.
    expect(outline.indexOf(2)).toBeLessThan(outline.indexOf(3));

    // And every string the frames invent sits inside an aria-hidden subtree.
    // Checked via closest() rather than queryByText returning null: text
    // queries do not filter on aria-hidden, so a null assertion here would
    // pass just as happily if the copy had been deleted.
    for (const copy of [/Northgate newsletter feedback/, /No exclamation marks/]) {
      expect(screen.getByText(copy).closest('[aria-hidden="true"]')).not.toBeNull();
    }
  });

  it("names no chat client in the assistant frame", () => {
    // docs-site/public/screenshots/README.md: no client's chrome, no product
    // name. The frame is drawn precisely so the page is not claiming a
    // partnership or borrowing somebody's trademark.
    const { container } = render(<Landing />);
    const assistant = container.querySelector('[aria-hidden="true"] [data-hero-frame="assistant"]');

    expect(assistant).not.toBeNull();
    for (const name of ["Claude", "ChatGPT", "Cursor", "Codex", "Copilot"]) {
      expect(assistant.textContent).not.toContain(name);
    }
  });
});

describe("Landing: multi-level NAME.md export showcase", () => {
  it("defaults to Standard and switches levels on click", async () => {
    const user = userEvent.setup();
    render(<Landing />);

    const standardTab = screen.getByRole("tab", { name: "Standard" });
    expect(standardTab).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("mygist://export/standard")).toBeInTheDocument();

    const minimalTab = screen.getByRole("tab", { name: "Minimal" });
    await user.click(minimalTab);
    expect(minimalTab).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("mygist://export/minimal")).toBeInTheDocument();

    const fullTab = screen.getByRole("tab", { name: "Full" });
    await user.click(fullTab);
    expect(fullTab).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("mygist://export/full")).toBeInTheDocument();
  });

  it("supports keyboard navigation across export level tabs", async () => {
    const user = userEvent.setup();
    render(<Landing />);

    const standardTab = screen.getByRole("tab", { name: "Standard" });
    standardTab.focus();

    await user.keyboard("{ArrowRight}");
    const professionalTab = screen.getByRole("tab", { name: "Professional" });
    expect(professionalTab).toHaveFocus();
    expect(professionalTab).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("mygist://export/professional")).toBeInTheDocument();

    await user.keyboard("{Home}");
    expect(screen.getByRole("tab", { name: "Minimal" })).toHaveFocus();
    expect(screen.getByText("mygist://export/minimal")).toBeInTheDocument();

    await user.keyboard("{End}");
    expect(screen.getByRole("tab", { name: "Full" })).toHaveFocus();
    expect(screen.getByText("mygist://export/full")).toBeInTheDocument();
  });

  it("copies the active level Markdown when Copy sample is clicked", async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    render(<Landing />);

    await user.click(screen.getByRole("button", { name: /Copy sample/i }));
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toContain("MyGist export: LIAM.md, standard");
    expect(screen.getByRole("button", { name: /Copied/i })).toBeInTheDocument();
    writeText.mockRestore();
  });

  it("stays aligned with MCP-first + Markdown export positioning and keeps internal paths out of copy", () => {
    const { container } = render(<Landing />);
    expect(container.textContent).not.toContain("AGENTS.md");
    expect(container.textContent).not.toContain("NAME.md");
    expect(container.textContent).not.toContain("backend/");
    expect(container.textContent).not.toContain("secret_patterns.py");
    expect(container.textContent).toContain("Agent Skills");
    expect(container.textContent).toContain("Markdown file");
  });
});

describe("Landing: waitlist sync, worst-case email, and theme toggle", () => {
  beforeEach(() => {
    vi.spyOn(global, "fetch").mockResolvedValue({ ok: true, status: 200 });
    document.documentElement.classList.remove("dark");
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.documentElement.classList.remove("dark");
  });

  it("trims and accepts a long realistic email and synchronises nav and closing CTA", async () => {
    const user = userEvent.setup();
    render(<Landing />);

    const longEmail =
      "bartholomew.fitzgerald@northwind-industries-holdings.example.com";
    const field = screen.getAllByRole("textbox", { name: /email address/i })[0];
    const form = field.closest("form");
    await user.type(field, `  ${longEmail}  `);
    await user.click(within(form).getByRole("button"));

    expect(await screen.findByRole("status")).toHaveTextContent(/you're on the list/i);
    expect(global.fetch).toHaveBeenCalledWith(
      "/api/waitlist",
      expect.objectContaining({
        body: JSON.stringify({ email: longEmail }),
      }),
    );
    // Closing form disappears and nav reflects joined state.
    expect(screen.queryAllByRole("textbox", { name: /email address/i })).toHaveLength(0);
    expect(screen.getByText(/you’re on the list/i)).toBeInTheDocument();
  });

  it("toggles dark mode from the footer control", async () => {
    const user = userEvent.setup();
    render(<Landing />);

    const toggle = screen.getByRole("button", { name: /Dark theme/i });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    await user.click(toggle);

    expect(document.documentElement.classList.contains("dark")).toBe(true);
    const lightToggle = screen.getByRole("button", { name: /Light theme/i });
    expect(lightToggle).toHaveAttribute("aria-pressed", "true");
  });
});

describe("Landing: interactive Hero and Export demos", () => {
  it("switches hero communication presets and updates both editor and assistant reply", async () => {
    const user = userEvent.setup();
    render(<Landing />);

    await user.click(screen.getByRole("button", { name: "Warm & thorough" }));
    expect(
      screen.getByText(/Warm, unhurried, plain British English\./i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/moving the full events calendar onto the website/i),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Decisions only" }));
    expect(screen.getByText(/Agreed: June ran too long\./i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Code review" }));
    expect(
      screen.getByText(/Why is our nightly Postgres audit query timing out\?/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/CREATE INDEX CONCURRENTLY/i)).toBeInTheDocument();
  });

  it("personalises NAME.md filename live and demonstrates the credential guard", async () => {
    const user = userEvent.setup();
    render(<Landing />);

    const nameInput = screen.getByRole("textbox", {
      name: /Your first name for the sample export/i,
    });
    await user.clear(nameInput);
    await user.type(nameInput, "alex");

    expect(screen.getByText("ALEX.md")).toBeInTheDocument();
    expect(screen.getByText(/MyGist export: ALEX\.md, standard/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Test credential guard/i }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      /contains a password or a key, so MyGist will not export it/i,
    );
    expect(screen.getByRole("button", { name: /Copy sample/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Download/i })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: /Clear test secret/i }));
    expect(screen.getByRole("button", { name: /Copy sample/i })).toBeEnabled();
  });
});

describe("Landing: interactive feature demos", () => {
  it("Scoped reads: switches context slices and toggles overview/full detail", async () => {
    const user = userEvent.setup();
    render(<Landing />);

    expect(screen.getByText(/Work slice · Compact summaries/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Overview only" }));
    expect(screen.getByText(/Work slice · Full entries/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Learning" }));
    expect(screen.getByText(/Postgres vector index tuning/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Minimal" }));
    expect(screen.getByText(/Minimal slice · Full entries/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Full detail" })).toBeDisabled();
  });

  it("Smart search: filters entries and expands clean note details on click", async () => {
    const user = userEvent.setup();
    render(<Landing />);

    await user.click(screen.getByRole("button", { name: "postgres" }));
    const hit = screen.getByRole("button", { name: /Query audit pipeline/i });
    await user.click(hit);

    expect(
      screen.getByText(/Automated Postgres schema and migration checks\./i),
    ).toBeInTheDocument();
  });

  it("Approval-gated suggestions: edits, approves, rejects and replays queue", async () => {
    const user = userEvent.setup();
    render(<Landing />);

    await user.click(screen.getByRole("button", { name: "Edit" }));
    const editInput = screen.getByRole("textbox", { name: /Edit suggested value/i });
    await user.clear(editInput);
    await user.type(editInput, "Maya owns Northgate from July.");
    await user.click(screen.getByRole("button", { name: /Save & approve/i }));

    expect(screen.getByText(/Python test style/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Reject" }));

    expect(
      screen.getByText(/Review queue clear · 1 approved, 1 rejected/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/Maya owns Northgate from July\./i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Replay queue/i }));
    expect(screen.getByText(/suggested by Claude \(2 pending\)/i)).toBeInTheDocument();
  });

  it("Permissions: toggles assistant access while keeping Read locked", async () => {
    const user = userEvent.setup();
    render(<Landing />);

    const readSwitch = screen.getByRole("switch", { name: "Read your persona" });
    const proposeSwitch = screen.getByRole("switch", {
      name: "Suggest changes for your approval",
    });
    const writeSwitch = screen.getByRole("switch", {
      name: "Change your persona directly",
    });

    expect(readSwitch).toBeDisabled();
    expect(proposeSwitch).toHaveAttribute("aria-checked", "true");

    await user.click(proposeSwitch);
    expect(proposeSwitch).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText(/Read-only connection/i)).toBeInTheDocument();

    await user.click(writeSwitch);
    expect(writeSwitch).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText(/Read \+ Direct edit/i)).toBeInTheDocument();
  });

  it("Open Agent Skills: inspects all four plain-English guides", async () => {
    const user = userEvent.setup();
    render(<Landing />);

    await user.click(screen.getByRole("button", { name: "Proposing" }));
    expect(
      screen.getByText(/Only suggest facts worth remembering next month\./i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Will this still be true a month from now\?/i),
    ).toBeInTheDocument();
  });

  it("Customisable sections: toggles optional packs and adds a custom section", async () => {
    const user = userEvent.setup();
    render(<Landing />);

    expect(screen.getByText("10 sections enabled")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Media" }));
    expect(screen.getByText("9 sections enabled")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Coffee log" }));
    expect(screen.getByText("10 sections enabled")).toBeInTheDocument();
    expect(screen.getByText(/"key": "coffee_log"/)).toBeInTheDocument();
  });

  it("Self-host terminal: switches commands and copies to clipboard", async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    render(<Landing />);

    await user.click(screen.getByRole("button", { name: "MCP CLI" }));
    expect(screen.getByText(/claude mcp add --transport http mygist/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Copy MCP CLI command" }));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("claude mcp add"));
    writeText.mockRestore();
  });
});

describe("Landing: interactive web editor showcase", () => {
  it("edits preferences and adds/removes stack tools live", async () => {
    const user = userEvent.setup();
    render(<Landing />);

    const editorSection = document.getElementById("editor");
    expect(editorSection).not.toBeNull();
    const scoped = within(editorSection);

    const toneInput = scoped.getByLabelText("Tone");
    await user.clear(toneInput);
    await user.type(toneInput, "Concise and friendly.");
    expect(toneInput).toHaveValue("Concise and friendly.");

    const addToolInput = scoped.getByLabelText("Add a language or tool");
    await user.type(addToolInput, "Go{Enter}");
    expect(scoped.getByText("Go")).toBeInTheDocument();

    await user.click(scoped.getByRole("button", { name: "Remove Docker" }));
    expect(scoped.queryByText("Docker")).not.toBeInTheDocument();
  });

  it("approves a suggestion in Review and reflects it live in Projects", async () => {
    const user = userEvent.setup();
    render(<Landing />);

    const editorSection = document.getElementById("editor");
    const scoped = within(editorSection);

    // Open Review inbox from the desktop rail
    const rail = scoped.getByRole("navigation", { name: "App editor navigation" });
    await user.click(within(rail).getByRole("button", { name: /Review/i }));
    expect(scoped.getByText(/suggested by Claude/i)).toBeInTheDocument();

    const approveButtons = scoped.getAllByRole("button", { name: "Approve" });
    await user.click(approveButtons[0]);

    // Jump straight to Projects via the confirmation link
    await user.click(scoped.getByRole("button", { name: "View in Projects" }));
    expect(
      scoped.getByText("Maya owns this end to end from June."),
    ).toBeInTheDocument();
  });

  it("switches to Profile and adds a new project in Projects", async () => {
    const user = userEvent.setup();
    render(<Landing />);

    const editorSection = document.getElementById("editor");
    const scoped = within(editorSection);
    const rail = scoped.getByRole("navigation", { name: "App editor navigation" });

    await user.click(within(rail).getByRole("button", { name: "Profile" }));
    const nameInput = scoped.getByLabelText("Preferred name");
    await user.clear(nameInput);
    await user.type(nameInput, "Sam");
    expect(scoped.getByText("Sam")).toBeInTheDocument();

    await user.click(within(rail).getByRole("button", { name: "Projects" }));
    await user.click(scoped.getByRole("button", { name: /Add project/i }));
    await user.type(scoped.getByLabelText("Project name"), "Solterra");
    await user.type(scoped.getByLabelText("Notes"), "Solar output tracker.");
    await user.click(scoped.getByRole("button", { name: "Save project" }));

    expect(scoped.getByText("Solterra")).toBeInTheDocument();
    expect(scoped.getByText("Solar output tracker.")).toBeInTheDocument();
  });

  it("uses button-group semantics (role=group + aria-pressed) for the mobile section strip", async () => {
    const user = userEvent.setup();
    render(<Landing />);

    const editorSection = document.getElementById("editor");
    const scoped = within(editorSection);
    const mobileStrip = scoped.getByRole("group", { name: "Web editor sections" });

    expect(within(mobileStrip).queryAllByRole("tab")).toHaveLength(0);
    const prefsBtn = within(mobileStrip).getByRole("button", { name: "Preferences" });
    const reviewBtn = within(mobileStrip).getByRole("button", { name: /Review/i });
    const projectsBtn = within(mobileStrip).getByRole("button", { name: "Projects" });

    expect(prefsBtn).toHaveAttribute("aria-pressed", "true");
    expect(reviewBtn).toHaveAttribute("aria-pressed", "false");

    await user.click(reviewBtn);
    expect(reviewBtn).toHaveAttribute("aria-pressed", "true");
    expect(prefsBtn).toHaveAttribute("aria-pressed", "false");
    expect(scoped.getByText(/suggested by Claude/i)).toBeInTheDocument();

    await user.click(projectsBtn);
    expect(projectsBtn).toHaveAttribute("aria-pressed", "true");
    expect(reviewBtn).toHaveAttribute("aria-pressed", "false");
    expect(scoped.getByRole("button", { name: /Add project/i })).toBeInTheDocument();
  });

  it("only announces the settled Saved state in the editor aria-live region", async () => {
    const user = userEvent.setup();
    render(<Landing />);

    const editorSection = document.getElementById("editor");
    const scoped = within(editorSection);
    const liveRegion = editorSection.querySelector('[aria-live="polite"]');
    expect(liveRegion).not.toBeNull();
    expect(liveRegion).toHaveTextContent("");

    const toneInput = scoped.getByLabelText("Tone");
    await user.type(toneInput, " Direct.");

    // Visual indicator shows Saving… during edit, while the polite live region
    // avoids firing per-keystroke "Saving…" announcements.
    expect(liveRegion).toHaveTextContent("");

    await waitFor(
      () => {
        expect(liveRegion).toHaveTextContent("Saved");
      },
      { timeout: 1500 },
    );
  });
});

describe("Landing: agent-native quick connect, workflow chapters, and privacy receipt", () => {
  it("renders the 1-click MCP setup prompt bar and ChatGPT export qualifier in both Hero and Closing", async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    render(<Landing />);

    expect(screen.getAllByText("(export)")).toHaveLength(2);
    const copyButtons = screen.getAllByRole("button", { name: "Copy MCP setup prompt" });
    expect(copyButtons).toHaveLength(2);

    await user.click(copyButtons[0]);
    expect(writeText).toHaveBeenCalledWith(
      expect.stringContaining("get_context(minimal)"),
    );
    expect(within(copyButtons[0]).getByText("Copied")).toBeInTheDocument();

    writeText.mockRestore();
  });

  it("renders Workflow Chapters 01-03 with copyable prompts, MYGIST CALLS pills, and dynamic artifact summary bar", async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    render(<Landing />);

    // Chapter 01 copyable prompt + MYGIST CALLS
    const ch1Copy = screen.getByRole("button", { name: "Copy chapter 01 prompt" });
    await user.click(ch1Copy);
    expect(writeText).toHaveBeenCalledWith(
      expect.stringContaining("weekly status update"),
    );
    expect(screen.getByText("get_context(minimal)")).toBeInTheDocument();

    // Chapter 02 Included vs Excluded scoped retrieval
    expect(screen.getByText("Loaded for this chat")).toBeInTheDocument();
    expect(screen.getByText("Kept out of scope")).toBeInTheDocument();
    expect(screen.getByText('get_context(scope="professional")')).toBeInTheDocument();

    // Chapter 03 dynamic bottom artifact summary bar tracks tier, name & secret guard
    expect(
      screen.getByText("LIAM.md · Standard · short reviewed profile · 0 secrets"),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Professional" }));
    expect(
      screen.getByText("LIAM.md · Professional · work-scoped profile · 0 secrets"),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Test credential guard/i }));
    expect(
      screen.getByText("LIAM.md · Blocked · credential detected · nothing exported"),
    ).toBeInTheDocument();

    writeText.mockRestore();
  });

  it("renders the 4-row MYGIST-1 Privacy & Budget receipt table and privacy footnote", () => {
    render(<Landing />);
    const receipt = document.getElementById("budgets");
    expect(receipt).not.toBeNull();
    const scoped = within(receipt);

    expect(scoped.getByText("Minimal")).toBeInTheDocument();
    expect(scoped.getByText("≤2,000 chars · 25 lines")).toBeInTheDocument();
    expect(scoped.getByText("Standard")).toBeInTheDocument();
    expect(scoped.getByText("≤4,000 chars · 40 lines")).toBeInTheDocument();
    expect(scoped.getByText("Professional")).toBeInTheDocument();
    expect(scoped.getByText("≤32,000 chars · work only")).toBeInTheDocument();
    expect(scoped.getByText("Full")).toBeInTheDocument();
    expect(scoped.getByText("No limit · all enabled")).toBeInTheDocument();
    expect(
      scoped.getByText(/circle, contact details, and nationality are never exported/i),
    ).toBeInTheDocument();
  });
});

describe("Landing: Option A+ v0.6.0 design system & craft guards", () => {
  it("renders the 5px OKLab edge strip, concentric MatPanels, and idle-initialized SwapActionButtons", () => {
    const { container } = render(<Landing />);

    expect(container.querySelector(".mygist-edge-strip")).not.toBeNull();
    expect(container.querySelectorAll('[data-slot="mat-panel"]').length).toBeGreaterThanOrEqual(4);

    const swapButtons = container.querySelectorAll('[data-slot="swap-action-button"]');
    expect(swapButtons.length).toBeGreaterThanOrEqual(6);
    for (const btn of swapButtons) {
      expect(btn).toHaveAttribute("data-state", "idle");
    }
  });

  it("keeps v0.6.0 truths accurate and excludes protocol version dates or internal jargon", () => {
    const { container } = render(<Landing />);
    const text = container.textContent || "";

    expect(text).toContain("MYGIST-PRIME.md");
    expect(text).toContain("Quarantine");
    expect(text).toContain("Time Machine");
    expect(text).toContain("Agent Skills");

    for (const forbidden of [
      "2026-07-28",
      "2025-11-25",
      "CLAUDE.md",
      "AGENTS.md",
      "NAME.md",
      "persona:",
      "as_of",
    ]) {
      expect(text).not.toContain(forbidden);
    }
  });

  it("enforces zero lucide-react, zero raw hex, zero raw rounded-[Npx], and zero capsule pills in src/landing/", () => {
    const files = fs
      .readdirSync(__dirname)
      .filter((f) => f.endsWith(".jsx") && !f.includes(".test."));

    const lucideOffenders = [];
    const hexOffenders = [];
    const rawRadiusOffenders = [];
    const pillOffenders = [];

    for (const file of files) {
      const src = fs.readFileSync(path.join(__dirname, file), "utf8");
      if (src.includes("lucide-react")) lucideOffenders.push(file);
      if (/#[0-9a-fA-F]{3,8}\b/.test(src)) hexOffenders.push(file);
      if (/rounded-\[\d+px\]/.test(src)) rawRadiusOffenders.push(file);

      // Every rounded-full occurrence in landing JSX must sit strictly on a
      // 6px circular status dot (h-1.5 w-1.5) or the 28px circular avatar (h-7 w-7).
      const lines = src.split("\n");
      lines.forEach((line, idx) => {
        if (!line.includes("rounded-full")) return;
        const allowedCircle =
          (line.includes("h-1.5") && line.includes("w-1.5")) ||
          (line.includes("h-7") && line.includes("w-7"));
        if (!allowedCircle) {
          pillOffenders.push(`${file}:${idx + 1}`);
        }
      });
    }

    expect(lucideOffenders).toEqual([]);
    expect(hexOffenders).toEqual([]);
    expect(rawRadiusOffenders).toEqual([]);
    expect(pillOffenders).toEqual([]);
  });
});
