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

const READ = "persona:read";
const PROPOSE = "persona:propose";
const WRITE = "persona:write";
const DAY = 24 * 60 * 60 * 1000;
const ago = (ms) => new Date(Date.now() - ms).toISOString();
const ahead = (ms) => new Date(Date.now() + ms).toISOString();

function build35Fixture() {
  const grants = [];
  const grantStatus = {};
  const add = (clientName, id, clientId, i, groupSize, { legacy = false } = {}) => {
    const scopes =
      groupSize === 18 && i === 0
        ? [READ, PROPOSE, WRITE]
        : i === 1 || (groupSize === 18 && i === 6)
          ? [READ, PROPOSE]
          : [READ];
    const grant = {
      id,
      clientId,
      clientName,
      scopes,
      createdAt: ago((40 - i) * DAY),
    };
    if (legacy) grant.protocolVersion = "2025-11-25";
    grants.push(grant);
    return grant;
  };

  // 18 Claude Code (mygist) consents: 2 active, 4 idle, 12 never used (1 legacy)
  for (let i = 0; i < 18; i += 1) {
    const id = `grant-cc-${String(i + 1).padStart(2, "0")}`;
    const clientId = `client_cc_${String(i + 1).padStart(2, "0")}`;
    add("Claude Code (mygist)", id, clientId, i, 18, { legacy: i === 17 });
    if (i < 2) {
      grantStatus[clientId] = { has_active_token: true, last_token_at: ago((i + 1) * 60000) };
    } else if (i < 6) {
      grantStatus[clientId] = { has_active_token: false, last_token_at: ago((i + 1) * DAY) };
    } else {
      grantStatus[clientId] = { has_active_token: false, last_token_at: null };
    }
  }

  // 6 Cursor consents: 1 active, 2 idle, 3 never used
  for (let i = 0; i < 6; i += 1) {
    const id = `grant-cur-${String(i + 1).padStart(2, "0")}`;
    const clientId = `client_cur_${String(i + 1).padStart(2, "0")}`;
    add("Cursor IDE", id, clientId, i, 6);
    grantStatus[clientId] =
      i === 0
        ? { has_active_token: true, last_token_at: ago(41 * 60000) }
        : i < 3
          ? { has_active_token: false, last_token_at: ago((i + 1) * DAY) }
          : { has_active_token: false, last_token_at: null };
  }

  // 4 Claude Desktop consents: 1 active, 1 idle, 2 never used
  for (let i = 0; i < 4; i += 1) {
    const id = `grant-cd-${String(i + 1).padStart(2, "0")}`;
    const clientId = `client_cd_${String(i + 1).padStart(2, "0")}`;
    add("Claude Desktop", id, clientId, i, 4);
    grantStatus[clientId] =
      i === 0
        ? { has_active_token: true, last_token_at: ago(3 * 60 * 60000) }
        : i === 1
          ? { has_active_token: false, last_token_at: ago(9 * DAY) }
          : { has_active_token: false, last_token_at: null };
  }

  // 3 Raycast consents: 1 idle, 2 never used
  for (let i = 0; i < 3; i += 1) {
    const id = `grant-ray-${String(i + 1).padStart(2, "0")}`;
    const clientId = `client_ray_${String(i + 1).padStart(2, "0")}`;
    add("Raycast AI", id, clientId, i, 3);
    grantStatus[clientId] =
      i === 0
        ? { has_active_token: false, last_token_at: ago(11 * DAY) }
        : { has_active_token: false, last_token_at: null };
  }

  const tokens = [
    {
      id: "tok-8a2e11",
      label: "CI Persona Sync",
      scopes: [READ],
      created_at: ago(20 * DAY),
      last_used_at: ago(5 * DAY),
      expires_at: ahead(120 * DAY),
    },
    {
      id: "tok-4c19aa",
      label: "Home Lab CLI",
      scopes: [READ, PROPOSE],
      created_at: ago(18 * DAY),
      last_used_at: null,
      expires_at: null,
    },
    {
      id: "tok-9b03bb",
      label: "Obsidian Bridge",
      scopes: [READ],
      created_at: ago(16 * DAY),
      last_used_at: null,
      expires_at: null,
    },
    {
      id: "tok-1d77cc",
      label: "Legacy Script Key",
      scopes: [READ],
      created_at: ago(14 * DAY),
      last_used_at: null,
      expires_at: ahead(90 * DAY),
    },
  ];

  const watchtower = {
    grant_status: grantStatus,
    activity: [
      {
        client: "Claude Code (mygist)",
        method: "tools/list",
        tool: null,
        calls: 2,
        last_seen: ago(4 * 60000),
        tokens_returned_total: 0,
        tokens_baseline_total: 0,
      },
      {
        client: "Claude Code (mygist)",
        method: "tools/call",
        tool: "prime",
        calls: 12,
        last_seen: ago(2 * 60000),
        tokens_returned_total: 4800,
        tokens_baseline_total: 54000,
      },
      {
        client: "ChatGPT Desktop",
        method: "tools/call",
        tool: "get_context",
        calls: 3,
        last_seen: ago(26 * 60 * 60000),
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

  return { grants, tokens, watchtower };
}

function smallFixture() {
  return {
    grants: [
      {
        id: "grant-1",
        clientId: "claude-code",
        clientName: "Claude Code",
        scopes: [READ, PROPOSE],
        createdAt: ago(5 * DAY),
      },
    ],
    tokens: [
      {
        id: "tok-1",
        label: "Cursor",
        scopes: [READ, PROPOSE],
        created_at: ago(8 * DAY),
        last_used_at: ago(2 * 60 * 60000),
        expires_at: ahead(20 * DAY),
      },
    ],
    watchtower: {
      grant_status: {
        "claude-code": { has_active_token: true, last_token_at: ago(2 * 60000) },
      },
      activity: [
        {
          client: "ChatGPT Desktop",
          method: "tools/call",
          tool: "get_context",
          calls: 2,
          last_seen: ago(3 * 60 * 60000),
          tokens_returned_total: 420,
          tokens_baseline_total: 4000,
        },
      ],
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  const fx = smallFixture();
  listConnectedApps.mockResolvedValue(fx.grants);
  listTokens.mockResolvedValue(fx.tokens);
  getWatchtower.mockResolvedValue(fx.watchtower);
  revokeConnectedApp.mockResolvedValue(undefined);
  revokeToken.mockResolvedValue({});
  createToken.mockResolvedValue({ id: "tok-new", label: "Zed", token: "mg_secret_token_123" });
});

afterEach(() => {
  vi.useRealTimers();
});

async function render35() {
  const fx = build35Fixture();
  listConnectedApps.mockResolvedValue(fx.grants);
  listTokens.mockResolvedValue(fx.tokens);
  getWatchtower.mockResolvedValue(fx.watchtower);
  const utils = render(<AssistantsPanel capabilities={CAPABILITIES} />);
  await screen.findByText(/35 connected assistants/);
  return { ...fx, ...utils };
}

describe("AssistantsPanel — MYGIST-35 scannable ledger", () => {
  it("renders 35+ connections as a compact ledger grouped by client family, capping >3 never-used grants behind a 1-click expander", async () => {
    const user = userEvent.setup();
    await render35();

    expect(
      screen.getByText("35 connected assistants · 4 active · 9 idle · 22 never used"),
    ).toBeInTheDocument();

    const claudeGroup = screen.getByRole("region", { name: "Claude Code (mygist) group" });
    expect(within(claudeGroup).getByText("18")).toBeInTheDocument();
    expect(within(claudeGroup).getByText("2 active")).toBeInTheDocument();
    expect(within(claudeGroup).getByText("12 unused")).toBeInTheDocument();

    // 2 active + 4 idle are visible; 12 never-used rows are tucked behind the expander.
    expect(claudeGroup.querySelectorAll('[data-slot="assistant-row"]')).toHaveLength(6);
    const more = within(claudeGroup).getByRole("button", {
      name: /Show 12 never-used Claude Code \(mygist\) grants…/,
    });
    await user.click(more);
    expect(claudeGroup.querySelectorAll('[data-slot="assistant-row"]')).toHaveLength(18);
    expect(within(claudeGroup).queryByRole("button", { name: /Show 12 never-used/ })).not.toBeInTheDocument();

    // Truthful status labels + read-only scope micro-rects + mono disambiguators.
    expect(within(claudeGroup).getAllByText("Active").length).toBeGreaterThanOrEqual(2);
    expect(within(claudeGroup).getAllByText("Idle").length).toBeGreaterThanOrEqual(4);
    expect(within(claudeGroup).getAllByText("Never used").length).toBeGreaterThanOrEqual(11);
    expect(within(claudeGroup).getByText("Legacy")).toBeInTheDocument();
    expect(within(claudeGroup).getAllByText("Guarded write").length).toBeGreaterThan(0);
    expect(within(claudeGroup).getAllByText("Read + Propose").length).toBeGreaterThan(0);
    expect(within(claudeGroup).getAllByText("Read only").length).toBeGreaterThan(0);
    expect(within(claudeGroup).getAllByText(/#[a-z0-9]{4} · OAuth consent/).length).toBe(18);

    // Bearer tokens are their own client family with tok_* disambiguators.
    const tokenGroup = screen.getByRole("region", { name: "Bearer tokens group" });
    expect(within(tokenGroup).getAllByText(/tok_[a-z0-9]{4} · Bearer token/)).toHaveLength(4);

    // Stale banner offers the Unused quick filter.
    expect(screen.getByText(/22 connections have never been used/)).toBeInTheDocument();
  });

  it("filters with --field-* search and All/Active/Idle/Unused segmented buttons, and toggles Grouped vs Recent flat ledger", async () => {
    const user = userEvent.setup();
    const { container } = await render35();

    const search = screen.getByRole("searchbox", { name: "Filter connected assistants" });
    expect(search.className).toContain("mygist-field");

    await user.type(search, "Bearer");
    expect(screen.queryByRole("region", { name: "Claude Code (mygist) group" })).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Bearer tokens group" })).toBeInTheDocument();
    await user.clear(search);

    const statusFilter = screen.getByRole("group", { name: "Filter by connection status" });
    // Below 380px the four status buttons become a 2x2 grid so "Unused 22" never clips.
    expect(statusFilter.className).toContain("grid-cols-2");
    expect(statusFilter.className).toContain("min-[380px]:grid-cols-4");

    await user.click(screen.getByRole("button", { name: /^Unused/ }));
    const ledger = () => container.querySelector('[data-slot="assistants-list"]');
    let rows = ledger().querySelectorAll('[data-slot="assistant-row"]');
    expect(rows).toHaveLength(22);
    rows.forEach((row) => expect(row).toHaveAttribute("data-assistant-status", "unused"));

    await user.click(screen.getByRole("button", { name: /^Active/ }));
    rows = ledger().querySelectorAll('[data-slot="assistant-row"]');
    expect(rows).toHaveLength(4);
    rows.forEach((row) => expect(row).toHaveAttribute("data-assistant-status", "active"));

    await user.click(screen.getByRole("button", { name: /^Idle/ }));
    rows = ledger().querySelectorAll('[data-slot="assistant-row"]');
    expect(rows).toHaveLength(9);
    rows.forEach((row) => expect(row).toHaveAttribute("data-assistant-status", "idle"));

    await user.click(screen.getByRole("button", { name: /^All/ }));
    expect(ledger()).toHaveAttribute("data-view", "grouped");

    // Recent is a flat list, active-first, without family headers.
    await user.click(screen.getByRole("button", { name: "Recent" }));
    expect(ledger()).toHaveAttribute("data-view", "recent");
    expect(ledger().querySelectorAll(".mygist-family-header")).toHaveLength(0);
    rows = ledger().querySelectorAll('[data-slot="assistant-row"]');
    expect(rows).toHaveLength(35);
    expect(rows[0]).toHaveAttribute("data-assistant-status", "active");

    await user.click(screen.getByRole("button", { name: "Grouped" }));
    expect(ledger()).toHaveAttribute("data-view", "grouped");
    expect(screen.getByRole("region", { name: "Claude Code (mygist) group" })).toBeInTheDocument();
  });

  it("shows one collapsed Scope Matrix that expands to scope → tool tiers", async () => {
    const user = userEvent.setup();
    await render35();

    expect(screen.queryByRole("region", { name: "Effective Scope to Tool Matrix" })).not.toBeInTheDocument();
    const toggle = screen.getByRole("button", { name: "Scope matrix" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const matrix = screen.getByRole("region", { name: "Effective Scope to Tool Matrix" });
    expect(within(matrix).getAllByText("Read only").length).toBeGreaterThan(0);
    expect(within(matrix).getByText("Read + Propose")).toBeInTheDocument();
    expect(within(matrix).getByText("Guarded write")).toBeInTheDocument();
    expect(within(matrix).getByText("Quarantine release")).toBeInTheDocument();
    expect(within(matrix).getByText("Browser only")).toBeInTheDocument();
    expect(within(matrix).getByText("Integrity Guard screened")).toBeInTheDocument();

    await user.click(toggle);
    expect(screen.queryByRole("region", { name: "Effective Scope to Tool Matrix" })).not.toBeInTheDocument();
  });

  it("removes fake client-only Paused/Remove and per-card Autonomy dropdowns, keeping only server-backed revoke", async () => {
    const user = userEvent.setup();
    const { container } = render(<AssistantsPanel capabilities={CAPABILITIES} />);

    await screen.findByText(/2 connected assistants/);
    expect(screen.queryByRole("button", { name: /Disconnect/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Remove/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Pause|Resume/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: /Autonomy mode for/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/Disconnect pauses access/)).not.toBeInTheDocument();

    const row = container.querySelector('[data-assistant-uid="grant:grant-1"]');
    const toggle = row.querySelector('button[aria-expanded]');
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");

    const detail = row.querySelector('[data-slot="assistant-detail"]');
    expect(within(detail).getByText("OAuth 2.1 grant")).toBeInTheDocument();
    const grantIdValue = within(detail).getByText(/grant-1 · claude-code/);
    expect(grantIdValue).toBeInTheDocument();
    expect(grantIdValue.className).toContain("font-mono");
    expect(within(detail).getByText(/Revoking OAuth consent stops new tokens/)).toBeInTheDocument();
    expect(within(detail).getByRole("button", { name: /Hold for 1\.2 seconds to revoke OAuth consent for Claude Code/ })).toBeInTheDocument();
  });

  it("requires a 1.2s Hold-to-Confirm for server revoke, cancels on early release, and revokes on keyboard hold", async () => {
    const { container } = render(<AssistantsPanel capabilities={CAPABILITIES} />);
    await screen.findByText(/2 connected assistants/);

    const row = container.querySelector('[data-assistant-uid="grant:grant-1"]');
    fireEvent.click(row.querySelector("button[aria-expanded]"));
    const holdBtn = within(row).getByRole("button", {
      name: /Hold for 1\.2 seconds to revoke OAuth consent for Claude Code/,
    });

    vi.useFakeTimers();

    // Early release after 500ms must NOT revoke.
    fireEvent.pointerDown(holdBtn, { button: 0 });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    fireEvent.pointerUp(holdBtn);
    expect(revokeConnectedApp).not.toHaveBeenCalled();

    // Full 1.2s keyboard Enter hold revokes the OAuth consent on the server.
    fireEvent.keyDown(holdBtn, { key: "Enter" });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1250);
    });
    expect(revokeConnectedApp).toHaveBeenCalledWith("grant-1");

    // Bearer token row revokes via revokeToken.
    vi.useRealTimers();
  });

  it("revokes a bearer token via Hold-to-Confirm and uses token id", async () => {
    const { container } = render(<AssistantsPanel capabilities={CAPABILITIES} />);
    await screen.findByText(/2 connected assistants/);

    const row = container.querySelector('[data-assistant-uid="token:tok-1"]');
    fireEvent.click(row.querySelector("button[aria-expanded]"));
    const holdBtn = within(row).getByRole("button", {
      name: /Hold for 1\.2 seconds to revoke bearer token for Cursor/,
    });
    vi.useFakeTimers();
    fireEvent.keyDown(holdBtn, { key: "Enter" });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1250);
    });
    expect(revokeToken).toHaveBeenCalledWith("tok-1");
  });

  it("moves unmatched historical activity into a collapsed Past client activity disclosure, excluded from the connected count", async () => {
    const user = userEvent.setup();
    const onAssistantsCountChange = vi.fn();
    render(
      <AssistantsPanel
        capabilities={CAPABILITIES}
        onAssistantsCountChange={onAssistantsCountChange}
      />,
    );

    await screen.findByText(/2 connected assistants/);
    expect(onAssistantsCountChange).toHaveBeenLastCalledWith(2);
    const disclosure = screen.getByRole("region", {
      name: "Past client activity (no active credential)",
    });
    expect(within(disclosure).getByRole("button", { name: /Past client activity/ })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.queryByText("ChatGPT Desktop")).not.toBeInTheDocument();

    await user.click(within(disclosure).getByRole("button", { name: /Past client activity/ }));
    expect(within(disclosure).getByText("ChatGPT Desktop")).toBeInTheDocument();
    expect(within(disclosure).getByText(/2 calls · 2 reads/)).toBeInTheDocument();
  });

  it("reports Expired for expired bearer tokens and Legacy for 2025-11-25 clients, and falls back to activity when grant_status is absent", async () => {
    listConnectedApps.mockResolvedValue([
      {
        id: "grant-a",
        clientId: "client-a",
        clientName: "Active via activity",
        scopes: [READ],
        createdAt: ago(5 * DAY),
      },
      {
        id: "grant-b",
        clientId: "client-b",
        clientName: "Idle via activity",
        scopes: [READ],
        createdAt: ago(5 * DAY),
      },
      {
        id: "grant-legacy",
        clientId: "client-legacy",
        clientName: "Old Client",
        scopes: [READ],
        createdAt: ago(5 * DAY),
        protocolVersion: "2025-11-25",
      },
      {
        id: "grant-new",
        clientId: "client-new",
        clientName: "Fresh Client",
        scopes: [READ],
        createdAt: ago(5 * DAY),
      },
    ]);
    listTokens.mockResolvedValue([
      {
        id: "tok-expired",
        label: "Expired Token",
        scopes: [READ],
        created_at: ago(60 * DAY),
        last_used_at: ago(40 * DAY),
        expires_at: ago(2 * DAY),
      },
    ]);
    getWatchtower.mockResolvedValue({
      // No grant_status map yet (backwards-compatible before PR 1 merges).
      activity: [
        { client: "Active via activity", method: "tools/list", calls: 1, last_seen: ago(60 * 1000) },
        { client: "Active via activity", method: "tools/call", tool: "prime", calls: 1, last_seen: ago(2 * 60 * 1000) },
        { client: "Idle via activity", method: "tools/list", calls: 1, last_seen: ago(6 * DAY) },
        { client: "Idle via activity", method: "tools/call", tool: "prime", calls: 2, last_seen: ago(5 * DAY) },
      ],
    });

    const { container } = render(<AssistantsPanel capabilities={CAPABILITIES} />);
    await screen.findByText(/5 connected assistants/);

    const rowFor = (uid) => container.querySelector(`[data-assistant-uid="${uid}"]`);
    expect(within(rowFor("grant:grant-a")).getByText("Active")).toBeInTheDocument();
    expect(within(rowFor("grant:grant-b")).getByText("Idle")).toBeInTheDocument();
    // Old Client has no activity and no grant_status -> unused, displayed Legacy.
    expect(within(rowFor("grant:grant-legacy")).getByText("Legacy")).toBeInTheDocument();
    expect(within(rowFor("grant:grant-new")).getByText("Never used")).toBeInTheDocument();
    const expired = rowFor("token:tok-expired");
    expect(within(expired).getByText("Expired")).toBeInTheDocument();
    expect(within(expired).getByText(/Expired ·/)).toBeInTheDocument();
  });

  it("classifies OAuth grants omitted from watchtower.grant_status as Never used even when their clientName family has active traffic", async () => {
    const user = userEvent.setup();
    // PR #117 list_grant_status only emits client_ids present in oauthAccessToken /
    // oauthRefreshToken; never-used consents are omitted from grant_status.
    listConnectedApps.mockResolvedValue([
      {
        id: "grant-cc-active",
        clientId: "client_cc_active",
        clientName: "Claude Code (mygist)",
        scopes: [READ, PROPOSE],
        createdAt: ago(10 * DAY),
      },
      {
        id: "grant-cc-unused-1",
        clientId: "client_cc_unused_1",
        clientName: "Claude Code (mygist)",
        scopes: [READ],
        createdAt: ago(9 * DAY),
      },
      {
        id: "grant-cc-unused-2",
        clientId: "client_cc_unused_2",
        clientName: "Claude Code (mygist)",
        scopes: [READ],
        createdAt: ago(8 * DAY),
      },
      {
        id: "grant-cc-unused-3",
        clientId: "client_cc_unused_3",
        clientName: "Claude Code (mygist)",
        scopes: [READ],
        createdAt: ago(7 * DAY),
      },
      {
        id: "grant-cc-unused-4",
        clientId: "client_cc_unused_4",
        clientName: "Claude Code (mygist)",
        scopes: [READ],
        createdAt: ago(6 * DAY),
      },
    ]);
    listTokens.mockResolvedValue([]);
    getWatchtower.mockResolvedValue({
      grant_status: {
        client_cc_active: { has_active_token: true, last_token_at: ago(2 * 60000) },
      },
      activity: [
        {
          client: "Claude Code (mygist)",
          method: "tools/list",
          tool: null,
          calls: 1,
          last_seen: ago(2 * 60000),
        },
        {
          client: "Claude Code (mygist)",
          method: "tools/call",
          tool: "prime",
          calls: 8,
          last_seen: ago(60000),
        },
      ],
    });

    const { container } = render(<AssistantsPanel capabilities={CAPABILITIES} />);
    await screen.findByText("5 connected assistants · 1 active · 0 idle · 4 never used");

    const claudeGroup = screen.getByRole("region", { name: "Claude Code (mygist) group" });
    expect(within(claudeGroup).getByText("1 active")).toBeInTheDocument();
    expect(within(claudeGroup).getByText("4 unused")).toBeInTheDocument();
    // >3 unused collapse hides the 4 omitted grants until expanded.
    expect(claudeGroup.querySelectorAll('[data-slot="assistant-row"]')).toHaveLength(1);

    await user.click(
      within(claudeGroup).getByRole("button", {
        name: /Show 4 never-used Claude Code \(mygist\) grants…/,
      }),
    );
    expect(claudeGroup.querySelectorAll('[data-slot="assistant-row"]')).toHaveLength(5);

    const rowFor = (uid) => container.querySelector(`[data-assistant-uid="${uid}"]`);
    expect(rowFor("grant:grant-cc-active")).toHaveAttribute("data-assistant-status", "active");
    expect(within(rowFor("grant:grant-cc-active")).getByText("Active")).toBeInTheDocument();

    for (let i = 1; i <= 4; i += 1) {
      const row = rowFor(`grant:grant-cc-unused-${i}`);
      expect(row).toHaveAttribute("data-assistant-status", "unused");
      expect(within(row).getByText("Never used")).toBeInTheDocument();
      expect(within(row).queryByText("Active")).not.toBeInTheDocument();
    }
  });

  it("generates a scoped bearer token using AlignedSelect and reveals the secret once", async () => {
    const user = userEvent.setup();
    render(<AssistantsPanel capabilities={CAPABILITIES} />);

    await screen.findByText(/2 connected assistants/);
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

  it("renders loading errors without losing the generate-token form", async () => {
    listConnectedApps.mockRejectedValue(new Error("Could not load connections."));
    render(<AssistantsPanel capabilities={CAPABILITIES} />);
    expect(await screen.findByText("Could not load connections.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Generate scoped token" })).toBeInTheDocument();
  });
});
