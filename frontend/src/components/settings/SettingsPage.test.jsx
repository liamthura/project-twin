import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/lib/api.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    whoami: vi.fn(),
    getConfig: vi.fn(() => null),
    getApiBase: vi.fn(() => "/api"),
    getHealthDigest: vi.fn(async () => ({
      tokens: {
        by_section: [
          { section: "profile", entities: 4, tokens: 120 },
          { section: "goals", entities: 6, tokens: 240 },
        ],
      },
    })),
    getInstanceEgress: vi.fn(async () => ({
      embeddings: "none",
      routing_fill: "none",
      email: "none",
    })),
    saveHealthDigestEmail: vi.fn(async () => ({ status: "saved" })),
  };
});

vi.mock("@/lib/session.js", () => ({
  signOut: vi.fn(async () => {}),
  getSession: vi.fn(async () => null),
  isPlaceholderEmail: vi.fn(() => false),
  listAccounts: vi.fn(async () => []),
  SSO_PROVIDER_ID: "authentik",
  SSO_LABEL: "TDev Door",
  startSsoLink: vi.fn(async () => {}),
  unlinkAccount: vi.fn(async () => ({})),
}));

vi.mock("@/lib/onboarding.js", () => ({
  getOnboarding: vi.fn(async () => ({ dismissed: false, steps: {} })),
  saveOnboarding: vi.fn(async () => {}),
}));

vi.mock("@/components/ui/use-toast", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

import { whoami, saveHealthDigestEmail } from "@/lib/api.js";
import { SettingsPage } from "./SettingsPage";

const PACKS = [
  { key: "profile", title: "Profile", core: true, enabled: true },
  { key: "goals", title: "Goals", core: false, enabled: true, description: "What you're working toward" },
  { key: "media", title: "Media", core: false, enabled: false },
];

const page = (props = {}) =>
  render(<SettingsPage tab="account" onTabChange={vi.fn()} packs={PACKS} {...props} />);

beforeEach(() => {
  vi.clearAllMocks();
  whoami.mockResolvedValue({ user_id: "u-1", username: "Liam" });
});

describe("SettingsPage (slimmed Wave 2)", () => {
  it("has three slim tabs: Account, Sections, Server", () => {
    page();
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual([
      "Account",
      "Sections",
      "Server",
    ]);
  });

  it("opens on Account, names who is signed in, and exposes Weekly Persona Health email opt-in (default OFF)", async () => {
    const user = userEvent.setup();
    const onHealthDigestEmailChange = vi.fn();
    page({ healthDigestEmail: false, onHealthDigestEmailChange });

    expect(await screen.findByText(/Liam/)).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Account" })).toHaveAttribute("aria-selected", "true");

    const digestSwitch = screen.getByRole("switch", { name: "Weekly Persona Health email" });
    expect(digestSwitch).not.toBeChecked();
    expect(screen.getByText(/sanitized titles and counts only/i)).toBeInTheDocument();

    await user.click(digestSwitch);
    await waitFor(() => expect(saveHealthDigestEmail).toHaveBeenCalledWith(true));
    expect(onHealthDigestEmailChange).toHaveBeenCalledWith(true);
  });

  it("reports a tab change rather than keeping it, since the tab is the route", async () => {
    const onTabChange = vi.fn();
    const user = userEvent.setup();
    page({ onTabChange });
    await user.click(screen.getByRole("tab", { name: "Server" }));
    expect(onTabChange).toHaveBeenCalledWith("server");
  });

  it("renders ServerPanel directly on the Server tab", async () => {
    page({ tab: "server" });
    expect(screen.getByRole("tab", { name: "Server" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText(/This instance/i)).toBeInTheDocument();
  });

  it("offers a way to sign out", async () => {
    page();
    expect(await screen.findByRole("button", { name: /sign out/i })).toBeInTheDocument();
  });
});

describe("the Sections tab", () => {
  it("lists optional sections with entry/token footprint and excludes token estimates from Always on (MYGIST-43)", async () => {
    const { container } = page({ tab: "sections" });
    expect(screen.getByRole("switch", { name: "Goals" })).toBeChecked();
    expect(screen.getByRole("switch", { name: "Media" })).not.toBeChecked();
    expect(screen.queryByRole("switch", { name: "Profile" })).not.toBeInTheDocument();
    expect(await screen.findByText(/6 entries · ~240t/)).toBeInTheDocument();

    const alwaysOn = container.querySelector('[data-slot="sections-always-on"]');
    expect(alwaysOn).toBeInTheDocument();
    expect(alwaysOn.textContent).toBe("Always on: Profile (4 entries).");
    expect(alwaysOn.textContent).not.toMatch(/~\d[\d,]*t/);
    expect(alwaysOn.textContent).not.toMatch(/\)\s+\./);
  });

  it("says what switching one off does to AI clients", () => {
    page({ tab: "sections" });
    expect(screen.getByText(/AI clients can no longer read or change it/)).toBeInTheDocument();
  });

  it("switches a section on or off through the app", async () => {
    const onTogglePack = vi.fn();
    const user = userEvent.setup();
    page({ tab: "sections", onTogglePack });
    await user.click(screen.getByRole("switch", { name: "Media" }));
    expect(onTogglePack).toHaveBeenCalledWith("media", true);
  });
});
