// @vitest-environment node
import { describe, it, expect } from "vitest";
import { SETTINGS_TABS, defaultTab, resolveTab } from "./settingsTabs.js";

describe("the slimmed Settings tabs", () => {
  it("are Account, Sections and Server", () => {
    expect(SETTINGS_TABS.map((t) => t.id)).toEqual(["account", "sections", "server"]);
  });

  it("open on Account", () => {
    expect(defaultTab()).toBe("account");
  });
});

describe("resolveTab", () => {
  it("keeps Server as a top-level Settings tab", () => {
    expect(resolveTab("server")).toBe("server");
  });

  it("maps legacy history tab to Account", () => {
    expect(resolveTab("history")).toBe("account");
  });

  it("opens the default for anything it does not know, and for nothing", () => {
    expect(resolveTab("nope")).toBe("account");
    expect(resolveTab(null)).toBe("account");
  });

  it("passes current ids straight through", () => {
    expect(resolveTab("sections")).toBe("sections");
  });
});
