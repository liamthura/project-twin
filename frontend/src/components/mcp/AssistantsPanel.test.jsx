import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const toastMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    listConnectedApps: vi.fn(),
    revokeConnectedApp: vi.fn(),
    listTokens: vi.fn(),
    createToken: vi.fn(),
    revokeToken: vi.fn(),
  };
});

vi.mock("@/lib/watchtower.js", () => ({
  getWatchtower: vi.fn(),
}));

vi.mock("@/lib/guide.js", () => ({
  showHint: vi.fn(),
}));

vi.mock("@/components/ui/use-toast", () => ({
  useToast: () => ({ toast: toastMock }),
}));

import {
  createToken,
  listConnectedApps,
  listTokens,
  revokeConnectedApp,
  revokeToken,
} from "@/lib/api.js";
import { getWatchtower } from "@/lib/watchtower.js";
import { AssistantsPanel } from "./AssistantsPanel";

const CAPABILITIES = {
  protocol_versions: ["2026-07-28", "2025-11-25"],
  tools: [
    { name: "prime", scope: "persona:read", read_only: true },
    { name: "get_context", scope: "persona:read", read_only: true },
    { name: "search_context", scope: "persona:read", read_only: true },
    { name: "propose_update", scope: "persona:propose", read_only: false },
    { name: "persona_modify", scope: "persona:write", read_only: false },
  ],
  prompts: [],
  skills: [],
};

const GRANTS = [
  {
    id: "grant-1",
    clientId: "claude-code",
    clientName: "Claude Code",
    scopes: ["persona:read", "persona:propose"],
    createdAt: "2026-12-20T09:00:00Z",
  },
];

const TOKENS = [
  {
    id: "tok-1",
    label: "Cursor",
    scopes: ["persona:read", "persona:propose"],
    created_at: "2026-12-18T10:00:00Z",
    last_used_at: "2026-12-25T15:00:00Z",
    expires_at: "2027-01-18T10:00:00Z",
  },
];

const WATCHTOWER = {
  activity: [
    {
      client: "Claude Code 2.1",
      method: "tools/list",
      tool: null,
      calls: 2,
      last_seen: "2026-12-25T15:20:00Z",
      tokens_returned_total: 0,
      tokens_baseline_total: 0,
    },
    {
      client: "Claude Code 2.1",
      method: "tools/call",
      tool: "prime",
      calls: 12,
      last_seen: "2026-12-25T15:24:00Z",
      tokens_returned_total: 4800,
      tokens_baseline_total: 54000,
    },
    {
      client: "ChatGPT Desktop",
      method: "tools/call",
      tool: "get_context",
      calls: 3,
      last_seen: "2026-12-25T12:00:00Z",
      tokens_returned_total: 1260,
      tokens_baseline_total: 12000,
    },
  ],
  assistant: {
    called: true,
    read: true,
    suggested: false,
    tokens_returned: 6060,
    tokens_baseline: 66000,
    saved_pct: 90.8,
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  listConnectedApps.mockResolvedValue(GRANTS);
  listTokens.mockResolvedValue(TOKENS);
  getWatchtower.mockResolvedValue(WATCHTOWER);
  revokeConnectedApp.mockResolvedValue(undefined);
  revokeToken.mockResolvedValue({});
  createToken.mockResolvedValue({ id: "tok-new", label: "Zed", token: "mg_secret_token_123" });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("AssistantsPanel", () => {
  it("renders dedicated cards for OAuth, Scoped Tokens, and legacy clients with plain MCP tags and zero raw scopes or protocol dates", async () => {
    const { container } = render(<AssistantsPanel capabilities={CAPABILITIES} />);

    expect(await screen.findByRole("heading", { name: "Claude Code" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Cursor" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "ChatGPT Desktop" })).toBeInTheDocument();

    const cards = container.querySelectorAll('[data-slot="assistant-card"]');
    expect(cards).toHaveLength(3);
    // Dedicated legacy client card has plain MCP tag and older-client guidance
    const legacyCard = container.querySelector('[data-assistant-kind="legacy"]');
    expect(legacyCard).toBeInTheDocument();
    expect(within(legacyCard).getByText("MCP")).toBeInTheDocument();
    expect(within(legacyCard).getAllByText(/Older client/i).length).toBeGreaterThan(0);

    // Zero native <select>, zero raw persona:* scopes, zero protocol version dates in visible text
    expect(container.querySelectorAll("select")).toHaveLength(0);
    expect(container.textContent).not.toMatch(/persona:(read|propose|write)/);
    expect(container.textContent).not.toMatch(/2026-07-28|2025-11-25/);
  });

  it("supports keyboard-accessible AlignedSelect autonomy modes and updates Scope-to-Tool Matrix", async () => {
    const user = userEvent.setup();
    render(<AssistantsPanel capabilities={CAPABILITIES} />);

    const trigger = await screen.findByRole("combobox", { name: /Autonomy mode for Claude Code/i });
    expect(trigger).toHaveTextContent("Observe & propose");

    trigger.focus();
    await user.keyboard("{Enter}");

    const listbox = await screen.findByRole("listbox");
    expect(within(listbox).getByText("Read-only")).toBeInTheDocument();
    expect(within(listbox).getByText("Reads allowed sections only")).toBeInTheDocument();
    expect(within(listbox).getByText("Read, propose & write")).toBeInTheDocument();
    expect(within(listbox).getByText("Direct edits screened by Integrity Guard")).toBeInTheDocument();

    await user.keyboard("{ArrowDown}{Enter}");
    expect(trigger).toHaveTextContent("Read, propose & write");

    // Scope -> Tool Matrix reflects Guarded write and preserves Browser-only Quarantine release
    const matrix = screen.getByRole("region", { name: /Effective Scope to Tool Matrix/i });
    expect(within(matrix).getByText("Allowed")).toBeInTheDocument();
    expect(within(matrix).getByText("Review queue")).toBeInTheDocument();
    expect(within(matrix).getByText("Guarded")).toBeInTheDocument();
    expect(within(matrix).getByText("Quarantine release")).toBeInTheDocument();
    expect(within(matrix).getByText("Browser only")).toBeInTheDocument();
  });

  it("requires 1.2s HoldConfirmButton for irreversible token revoke and cancels on early release or Escape", async () => {
    vi.useFakeTimers();
    render(<AssistantsPanel capabilities={CAPABILITIES} />);

    await act(async () => {
      await vi.runOnlyPendingTimersAsync();
    });

    const holdBtn = screen.getByRole("button", {
      name: /Hold for 1\.2 seconds to revoke Cursor/i,
    });

    // Early release after 500ms must NOT revoke
    fireEvent.pointerDown(holdBtn, { button: 0 });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    fireEvent.pointerUp(holdBtn);
    expect(revokeToken).not.toHaveBeenCalled();

    // Keyboard Space hold cancelled by Escape must NOT revoke
    fireEvent.keyDown(holdBtn, { key: " " });
    act(() => {
      vi.advanceTimersByTime(600);
    });
    fireEvent.keyDown(holdBtn, { key: "Escape" });
    expect(revokeToken).not.toHaveBeenCalled();

    // Full 1.2s keyboard Enter hold revokes the token
    fireEvent.keyDown(holdBtn, { key: "Enter" });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1250);
    });
    expect(revokeToken).toHaveBeenCalledWith("tok-1");
  });

  it("supports distinct Disconnect with OAuth consequence copy and reversible Remove with 8s Undo Toast", async () => {
    const user = userEvent.setup();
    render(<AssistantsPanel capabilities={CAPABILITIES} />);

    // Disconnect OAuth app shows consequence copy before confirming
    await user.click(await screen.findByRole("button", { name: "Disconnect Claude Code" }));
    expect(screen.getByText(/up to 10 minutes/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Confirm disconnect" }));
    await waitFor(() => expect(revokeConnectedApp).toHaveBeenCalledWith("grant-1"));

    // Reversible Remove wires an 8s Undo Toast that restores the card when Undo is clicked
    await user.click(screen.getByRole("button", { name: "Remove ChatGPT Desktop" }));
    expect(screen.queryByRole("heading", { name: "ChatGPT Desktop" })).not.toBeInTheDocument();
    const removeToast = toastMock.mock.calls.find(([arg]) => arg.duration === 8000);
    expect(removeToast).toBeTruthy();
    expect(removeToast[0].description).toMatch(/Undo within 8s/i);
  });

  it("generates a scoped bearer token using AlignedSelect and reveals the secret once", async () => {
    const user = userEvent.setup();
    render(<AssistantsPanel capabilities={CAPABILITIES} />);

    await screen.findByRole("heading", { name: "Cursor" });
    await user.type(screen.getByLabelText("Assistant name"), "Zed");
    await user.click(screen.getByRole("button", { name: "Generate token" }));

    await waitFor(() =>
      expect(createToken).toHaveBeenCalledWith("Zed", ["persona:read", "persona:propose"]),
    );
    expect(await screen.findByText("mg_secret_token_123")).toBeInTheDocument();
    expect(screen.getByText(/won't be shown again/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByText("mg_secret_token_123")).not.toBeInTheDocument();
  });

  it("renders Context efficiency & Watchtower activity as a secondary paired card", async () => {
    render(<AssistantsPanel capabilities={CAPABILITIES} />);

    const effCard = await screen.findByRole("region", { name: "Context efficiency" });
    expect(within(effCard).getByText("91% smaller")).toBeInTheDocument();
    expect(within(effCard).getByText(/Claude Code/i)).toBeInTheDocument();
    expect(within(effCard).getAllByText(/ChatGPT Desktop/i).length).toBeGreaterThan(0);
    // Stale schema notice for legacy client that never called tools/list
    expect(within(effCard).getByText(/not refreshed tool metadata/i)).toBeInTheDocument();
  });
});
