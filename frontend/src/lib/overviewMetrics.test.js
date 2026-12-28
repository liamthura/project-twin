import { describe, expect, it } from "vitest";
import { computeOverviewMetrics, resolveWatchtowerAssistants } from "./overviewMetrics.js";

const DIGEST = {
  tokens: {
    by_section: [
      { section: "projects", entities: 3, chars: 100, tokens: 25, disabled: false },
    ],
  },
  hygiene: { stale_count: 0, duplicate_candidates: 0, passed_goals: 0, dangling_links: 0 },
  queue: { pending_entity: 0, pending_note: 0, quarantined: 0, open_batches: 0 },
  provenance: {
    total_entities: 163,
    user_authored: 118,
    assistant_approved: 39,
    imported: 6,
    curator_approved: 0,
    agent_direct: 0,
    assistant_approvals_total: 45,
    human_verified_entities: 163,
    unverified_direct_writes: 0,
  },
};

describe("computeOverviewMetrics provenance", () => {
  it("uses digest.provenance rather than historyBatches", () => {
    const metrics = computeOverviewMetrics({
      packs: [],
      digest: DIGEST,
      historyBatches: [{ entity_count: 99 }],
    });
    expect(metrics.provenance.userAuthored).toBe(118);
    expect(metrics.provenance.assistantApproved).toBe(39);
    expect(metrics.provenance.imported).toBe(6);
    expect(metrics.provenance.curatorApproved).toBe(0);
    expect(metrics.provenance.agentDirect).toBe(0);
    expect(metrics.provenance.assistantApprovalsTotal).toBe(45);
    expect(metrics.provenance.humanVerifiedEntities).toBe(163);
    expect(metrics.provenance.unverifiedDirectWrites).toBe(0);
    expect(metrics.provenance.youAuthoredPct).toBe(72);
    expect(metrics.provenance.humanVerifiedPct).toBe(100);
  });

  it("reports unverified direct writes truthfully and computes human-verified percentage", () => {
    const metrics = computeOverviewMetrics({
      packs: [],
      digest: {
        ...DIGEST,
        provenance: {
          ...DIGEST.provenance,
          total_entities: 10,
          user_authored: 4,
          assistant_approved: 3,
          imported: 1,
          agent_direct: 2,
          human_verified_entities: 8,
          unverified_direct_writes: 2,
        },
      },
    });
    expect(metrics.provenance.humanVerifiedPct).toBe(80);
    expect(metrics.provenance.unverifiedDirectWrites).toBe(2);
    expect(metrics.provenance.youAuthoredPct).toBe(40);
  });

  it("uses a neutral zero fallback before digest.provenance arrives", () => {
    const metrics = computeOverviewMetrics({
      packs: [],
      digest: { tokens: DIGEST.tokens, queue: DIGEST.queue },
      historyBatches: [{ entity_count: 99 }],
    });
    expect(metrics.provenance.assistantApproved).toBe(0);
    expect(metrics.provenance.userAuthored).toBe(0);
    expect(metrics.provenance.imported).toBe(0);
    expect(metrics.provenance.youAuthoredPct).toBe(0);
    expect(metrics.provenance.humanVerifiedPct).toBe(0);
    expect(metrics.provenance.unverifiedDirectWrites).toBe(0);
  });
});

describe("resolveWatchtowerAssistants and MYGIST-40 metrics", () => {
  it("reads real watchtower.clients, counts clients.length, and deduplicates names case-insensitively", () => {
    const watchtower = {
      clients: [
        { id: "g1", client_id: "c1", name: "Gemini", kind: "oauth", status: "active" },
        { id: "g2", client_id: "c2", name: "gemini", kind: "oauth", status: "idle" },
        { id: "t1", client_id: "t1", name: "Claude Code", kind: "token", status: "active" },
      ],
      connection: { state: "connected", name: "Gemini", kind: "grant", total: 3 },
      assistant: { called: true, read: true, suggested: false },
    };

    const resolved = resolveWatchtowerAssistants(watchtower);
    expect(resolved.assistantCount).toBe(3);
    expect(resolved.assistantNames).toEqual(["Gemini", "Claude Code"]);

    const metrics = computeOverviewMetrics({
      packs: [],
      digest: DIGEST,
      watchtower,
    });
    expect(metrics.provenance.assistantCount).toBe(3);
    expect(metrics.provenance.assistantNames).toEqual(["Gemini", "Claude Code"]);
  });

  it("falls back cleanly to watchtower.connection.total and connection.name when clients is absent", () => {
    const watchtower = {
      connection: { state: "connected", name: "Cursor", kind: "grant", total: 4 },
      assistant: { called: true, read: true },
    };

    const resolved = resolveWatchtowerAssistants(watchtower);
    expect(resolved.assistantCount).toBe(4);
    expect(resolved.assistantNames).toEqual(["Cursor"]);

    const nameless = resolveWatchtowerAssistants({
      connection: { state: "waiting", name: null, kind: "token", total: 2 },
    });
    expect(nameless.assistantCount).toBe(2);
    expect(nameless.assistantNames).toEqual([]);
  });
});

describe("buildRecentChanges curator filed_count (MYGIST-39)", () => {
  it("uses filed_count rather than found_count so a 0-filed run reports All checks clean", () => {
    const metrics = computeOverviewMetrics({
      packs: [],
      digest: {
        ...DIGEST,
        hygiene: { stale_count: 0, duplicate_candidates: 0, passed_goals: 0, dangling_links: 0 },
      },
      curatorRuns: [
        {
          id: "run-clean",
          found_count: 11,
          filed_count: 0,
          completed_at: "2026-12-28T10:00:00Z",
        },
      ],
    });
    const curatorRow = metrics.recentChanges.find((r) => r.tag === "Curator");
    expect(curatorRow).toBeDefined();
    expect(curatorRow.meta).toContain("All checks clean");
    expect(curatorRow.meta).not.toContain("11 findings filed");
  });

  it("reports filed_count when new findings were filed", () => {
    const metrics = computeOverviewMetrics({
      packs: [],
      digest: {
        ...DIGEST,
        hygiene: { stale_count: 0, duplicate_candidates: 0, passed_goals: 0, dangling_links: 0 },
      },
      curatorRuns: [
        {
          id: "run-filed",
          found_count: 5,
          filed_count: 2,
          completed_at: "2026-12-28T10:00:00Z",
        },
      ],
    });
    const curatorRow = metrics.recentChanges.find((r) => r.tag === "Curator");
    expect(curatorRow.meta).toContain("2 findings filed");
  });
});
