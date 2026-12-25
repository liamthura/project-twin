// @vitest-environment node
//
// parseRoute is pure string work, and routes.js imports nothing -- so this file
// needs no DOM and should not pay ~700ms to build one. The other exports here
// (readRoute, goToRoute) do touch `window` and are covered from App.test.jsx,
// which has a jsdom environment and a matchMedia stub already.
import { describe, it, expect } from "vitest";

import {
  parseRoute,
  resolveLegacySettingsRedirect,
  resolveMcpTab,
  resolveReviewTab,
} from "./routes.js";

describe("parseRoute", () => {
  it("reads a bare section", () => {
    expect(parseRoute("preferences")).toEqual({ section: "preferences", band: null });
  });

  it("reads a section and a band", () => {
    expect(parseRoute("preferences/communication")).toEqual({
      section: "preferences",
      band: "communication",
    });
  });

  it("returns an empty section for an empty route", () => {
    // What readRoute() gives before anything has navigated. The caller decides
    // what to do with it; parseRoute does not invent a default.
    expect(parseRoute("")).toEqual({ section: "", band: null });
  });

  it("treats a trailing slash as no band rather than an empty one", () => {
    // `"review/".split("/")` yields ["review", ""], and an empty-string band
    // would fail band validation and trigger a pointless replaceState.
    expect(parseRoute("review/")).toEqual({ section: "review", band: null });
  });

  it("keeps only the first two segments, so a third cannot smuggle in a band", () => {
    expect(parseRoute("a/b/c")).toEqual({ section: "a", band: "b" });
  });

  it("never throws on a missing argument", () => {
    expect(parseRoute()).toEqual({ section: "", band: null });
    expect(parseRoute(null)).toEqual({ section: "", band: null });
  });
});

describe("Wave 1B route helpers", () => {
  it("resolves MCP tabs with assistants default", () => {
    expect(resolveMcpTab("assistants")).toBe("assistants");
    expect(resolveMcpTab("portability")).toBe("portability");
    expect(resolveMcpTab("trust")).toBe("trust");
    expect(resolveMcpTab("unknown")).toBe("assistants");
    expect(resolveMcpTab(null)).toBe("assistants");
  });

  it("resolves Review tabs and friendly aliases", () => {
    expect(resolveReviewTab("quarantined")).toBe("quarantined");
    expect(resolveReviewTab("quarantine")).toBe("quarantined");
    expect(resolveReviewTab("stale")).toBe("stale");
    expect(resolveReviewTab("inbox")).toBe("entity");
    expect(resolveReviewTab("observations")).toBe("note");
    expect(resolveReviewTab("nope")).toBeNull();
  });

  it("redirects retired Settings tabs into MCP Control Room", () => {
    expect(resolveLegacySettingsRedirect("data")).toEqual({
      section: "mcp",
      band: "portability",
    });
    expect(resolveLegacySettingsRedirect("connections")).toEqual({
      section: "mcp",
      band: "assistants",
    });
    expect(resolveLegacySettingsRedirect("tokens")).toEqual({
      section: "mcp",
      band: "assistants",
    });
    expect(resolveLegacySettingsRedirect("apps")).toEqual({
      section: "mcp",
      band: "assistants",
    });
    expect(resolveLegacySettingsRedirect("account")).toBeNull();
    expect(resolveLegacySettingsRedirect("sections")).toBeNull();
  });
});
