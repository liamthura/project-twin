import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getEntityAsOf,
  getFileAsOf,
  getHealthDigest,
  getMcpCapabilities,
  listCuratorRuns,
  listEntityHistory,
  listHistoryBatches,
  previewMcpContext,
  revertEntityRevision,
  runCurator,
  saveHealthDigestEmail,
  undoHistoryBatch,
} from "./api";

describe("Wave 0 MYGIST-18/19 & MCP parity API wrappers", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    localStorage.setItem(
      "mygist_config",
      JSON.stringify({ serverUrl: "https://api.example.test/api", token: "tok_test" }),
    );
  });

  afterEach(() => {
    localStorage.clear();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  function mockJson(payload, status = 200) {
    const fn = vi.fn(async () => ({
      ok: status >= 200 && status < 300,
      status,
      json: async () => payload,
      text: async () => JSON.stringify(payload),
    }));
    globalThis.fetch = fn;
    return fn;
  }

  it("calls Curator & Health Digest routes with exact payloads", async () => {
    let fetchMock = mockJson({ status: "ok", proposals_created: 2 });
    const runRes = await runCurator({ dryRun: true, cap: 5 });
    expect(runRes.proposals_created).toBe(2);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.example.test/api/curator/run",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ dry_run: true, cap: 5 }),
      }),
    );

    fetchMock = mockJson({ runs: [{ id: 1 }] });
    const runs = await listCuratorRuns(10);
    expect(runs).toEqual([{ id: 1 }]);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.example.test/api/curator/runs?limit=10",
      expect.any(Object),
    );

    fetchMock = mockJson({ total_entries: 42 });
    const digest = await getHealthDigest();
    expect(digest.total_entries).toBe(42);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.example.test/api/health-digest",
      expect.any(Object),
    );

    fetchMock = mockJson({ status: "saved" });
    await saveHealthDigestEmail(true);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.example.test/api/settings",
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({ health_digest_email: true }),
      }),
    );
  });

  it("calls Time Machine history, batch undo, entity revert, and as-of routes", async () => {
    let fetchMock = mockJson({ batches: [{ batch_id: "b1" }] });
    expect(await listHistoryBatches(15)).toEqual([{ batch_id: "b1" }]);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.example.test/api/history/batches?limit=15",
      expect.any(Object),
    );

    fetchMock = mockJson({ undone: 3 });
    await undoHistoryBatch("batch/1", { force: true });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.example.test/api/history/batches/batch%2F1/undo",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ force: true }),
      }),
    );

    fetchMock = mockJson({ entity_id: "e1", revisions: [{ id: 7 }] });
    expect(await listEntityHistory("ent/1", 25)).toEqual([{ id: 7 }]);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.example.test/api/history/entity/ent%2F1?limit=25",
      expect.any(Object),
    );

    fetchMock = mockJson({ entity_id: "ent/1", value: {} });
    await getEntityAsOf("ent/1", "2026-12-20T00:00:00Z");
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.example.test/api/history/entity/ent%2F1/as-of?at=2026-12-20T00%3A00%3A00Z",
      expect.any(Object),
    );

    fetchMock = mockJson({ status: "reverted" });
    await revertEntityRevision("ent/1", 7, { state: "before" });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.example.test/api/history/entity/ent%2F1/revert/7",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ state: "before" }),
      }),
    );

    fetchMock = mockJson({ file_type: "profile", data: {} });
    await getFileAsOf("profile", "2026-12-20T00:00:00Z");
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.example.test/api/files/profile?as_of=2026-12-20T00%3A00%3A00Z",
      expect.any(Object),
    );
  });

  it("calls optional Wave 1A MCP capability & preview routes", async () => {
    let fetchMock = mockJson({ tools: [], skills: [] });
    await getMcpCapabilities();
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.example.test/api/mcp/capabilities",
      expect.any(Object),
    );

    fetchMock = mockJson({ content: "", receipt: {} });
    await previewMcpContext({
      scope: "professional",
      detail: "full",
      asOf: "2026-12-20T00:00:00Z",
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.example.test/api/mcp/preview?scope=professional&detail=full&as_of=2026-12-20T00%3A00%3A00Z",
      expect.any(Object),
    );

    fetchMock = mockJson({ content: "", receipt: {} });
    await previewMcpContext({ scope: "minimal" });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.example.test/api/mcp/preview?scope=minimal",
      expect.any(Object),
    );
  });
});
