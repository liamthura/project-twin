import { describe, expect, it } from "vitest";
import { computeOverviewMetrics } from "./overviewMetrics.js";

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
