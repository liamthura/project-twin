import { describe, it, expect } from "vitest";
import { entityPlace, entryDrift, proposalSummary, sectionsToCompare, updateChanges } from "./proposalSummary";
import packs from "@/__fixtures__/packs.json";

const PACKS = [
  {
    key: "lifestyle",
    entities: {
      hobby: {
        actions: ["add"], required: ["name"], optional: ["notes"], identifier: "name",
      },
      hobby_specific: {
        actions: ["add"], required: ["hobby_name", "specific"],
        identifier: "specific", parent: "hobby_name",
      },
    },
  },
  {
    key: "profile",
    entities: {
      preference: {
        actions: ["add", "update"], required: ["key"],
        optional: ["category", "value"], identifier: "key",
      },
      work_experience: {
        actions: ["add", "update"], identifier: "company",
        required: ["company", "role", "type", "period"], optional: ["location"],
      },
    },
  },
];

const row = (entity, data) => ({ id: "x", kind: "entity", action: "add", entity, data });

describe("proposalSummary", () => {
  it("shows just the identifier when nothing else carries a value", () => {
    expect(proposalSummary(row("hobby", { name: "bouldering" }), PACKS))
      .toEqual({ lead: "bouldering", trail: "", extra: 0 });
  });

  it("arrows the identifier to the one other field that has a value", () => {
    expect(proposalSummary(row("preference", { key: "tone", value: "direct" }), PACKS))
      .toEqual({ lead: "tone", trail: "direct", extra: 0 });
  });

  it("puts the parent first, because the parent is the context", () => {
    // Checked before the single-other-field rule on purpose. That rule alone
    // would render `bouldering -> climbing`, backwards.
    expect(proposalSummary(
      row("hobby_specific", { hobby_name: "climbing", specific: "bouldering" }), PACKS))
      .toEqual({ lead: "climbing", trail: "bouldering", extra: 0 });
  });

  it("counts what it cannot show when several fields carry values", () => {
    expect(proposalSummary(row("work_experience", {
      company: "Acme", role: "lead", type: "full-time", period: "2021-2024",
    }), PACKS)).toEqual({ lead: "Acme", trail: "", extra: 3 });
  });

  it("ignores fields that are present but empty", () => {
    expect(proposalSummary(row("preference", { key: "tone", value: "", category: null }), PACKS))
      .toEqual({ lead: "tone", trail: "", extra: 0 });
  });

  it("falls back to the first value when the entity resolves to no pack", () => {
    // A disabled pack, a renamed entity, a proposal left over from an older
    // schema. A blank row would look broken, and it is still approvable.
    expect(proposalSummary(row("domain", { name: "Datadog", level: "advanced" }), PACKS))
      .toEqual({ lead: "Datadog", trail: "", extra: 1 });
  });

  it("reads snake_case values as words", () => {
    expect(proposalSummary(row("preference", { key: "detail_level", value: "high" }), PACKS))
      .toEqual({ lead: "detail level", trail: "high", extra: 0 });
  });

  it("survives a row with no data at all", () => {
    expect(proposalSummary({ entity: "hobby", data: {} }, PACKS))
      .toEqual({ lead: "", trail: "", extra: 0 });
  });
});

describe("proposalSummary against every shipped entity", () => {
  const specs = packs.flatMap((p) =>
    Object.entries(p.entities || {}).map(([name, spec]) => [name, spec]),
  );

  it("has entities to check", () => {
    expect(specs.length).toBeGreaterThan(30);
  });

  it.each(specs)("summarises %s without throwing", (name, spec) => {
    if (!spec.identifier) return;
    const data = {};
    for (const f of spec.required || []) data[f] = `${f}-value`;
    const out = proposalSummary({ entity: name, data }, packs);
    expect(typeof out.lead).toBe("string");
    expect(out.lead).not.toBe("");
    expect(out.extra).toBeGreaterThanOrEqual(0);
  });

  it("reaches all three branches with real entities", () => {
    const reached = new Set();
    for (const [name, spec] of specs) {
      if (!spec.identifier) continue;
      const data = {};
      for (const f of spec.required || []) data[f] = `${f}-value`;
      const { trail, extra } = proposalSummary({ entity: name, data }, packs);
      if (spec.parent) reached.add("parent");
      else if (trail) reached.add("single-other");
      else if (extra > 0) reached.add("counted");
      else reached.add("identifier-only");
    }
    expect(reached).toContain("parent");
    expect(reached).toContain("single-other");
    expect(reached).toContain("counted");
    expect(reached).toContain("identifier-only");
  });
});

describe("entityPlace", () => {
  it("names the section and the list, in the editor's words", () => {
    expect(entityPlace("domain", packs)).toBe("Knowledge › Skills & domains");
    expect(entityPlace("response_format", packs)).toBe("Preferences › Response format");
  });

  it("names the section alone when its one list has no title of its own", () => {
    expect(entityPlace("goal", packs)).toBe("Goals");
  });

  it("names the section alone when two nodes share the entity", () => {
    expect(entityPlace("sleep", packs)).toBe("Lifestyle");
  });

  it("falls back to the section for an entity no node binds, and to words for an unknown one", () => {
    expect(entityPlace("hobby_reference", packs)).toBe("Lifestyle");
    expect(entityPlace("old_thing", packs)).toBe("old thing");
  });
});

describe("updateChanges", () => {
  const goals = { goals: [{ id: "g1", title: "Speak French", notes: "Paused for now.", status: "active" }] };
  const update = (data) => ({ action: "update", entity: "goal", data });

  it("says what each proposed field replaces, matching the entry case-insensitively", () => {
    const row = update({ title: "speak french", notes: "Weekly tutor.", status: "active" });
    // status is proposed as it already is, so it is not a change.
    expect(updateChanges(row, packs, { goals })).toEqual([
      { field: "notes", from: "Paused for now.", to: "Weekly tutor." },
    ]);
  });

  it("is empty when the update matches what is there, and null when it cannot tell", () => {
    expect(updateChanges(update({ title: "Speak French", notes: "Paused for now." }), packs, { goals })).toEqual([]);
    // No such goal, an add, and a child row with a parent: nothing to compare.
    expect(updateChanges(update({ title: "Run a marathon", notes: "x" }), packs, { goals })).toBeNull();
    expect(updateChanges({ ...update({ title: "Speak French" }), action: "add" }, packs, { goals })).toBeNull();
    expect(updateChanges({ action: "update", entity: "hobby_specific", data: { hobby_name: "a", specific: "b" } }, packs, {})).toBeNull();
  });
});

describe("sectionsToCompare", () => {
  it("names each section an update is shown against, once, and nothing for adds", () => {
    const rows = [
      { action: "update", entity: "goal", data: {} },
      { action: "update", entity: "goal", data: {} },
      { action: "update", entity: "domain", data: {} },
      { action: "add", entity: "hobby", data: {} },
      { action: "update", entity: "no_such_entity", data: {} },
    ];
    expect(sectionsToCompare(rows, packs)).toEqual(["goals", "knowledge"]);
    expect(sectionsToCompare([], packs)).toEqual([]);
  });
});

describe("entryDrift", () => {
  it("warns when the live target entry was updated after the proposal was created", () => {
    const live = { goals: { goals: [{ id: "g1", title: "Speak French", notes: "Changed", last_updated: "2026-12-24T14:00:00Z" }] } };
    const row = { kind: "entity", action: "update", entity: "goal", data: { title: "Speak French", notes: "Weekly tutor." }, created_at: "2026-12-24T12:00:00Z" };
    expect(entryDrift(row, packs, live)).toEqual({
      changedAt: "2026-12-24T14:00:00Z",
      item: expect.objectContaining({ title: "Speak French" }),
    });
  });

  it("stays quiet when the live entry is older than the proposal or has no timestamp", () => {
    const row = { kind: "entity", action: "update", entity: "goal", data: { title: "Speak French", notes: "Weekly tutor." }, created_at: "2026-12-24T12:00:00Z" };
    expect(entryDrift(row, packs, { goals: { goals: [{ id: "g1", title: "Speak French", last_updated: "2026-12-24T11:00:00Z" }] } })).toBeNull();
    expect(entryDrift(row, packs, { goals: { goals: [{ id: "g1", title: "Speak French" }] } })).toBeNull();
    expect(entryDrift(row, packs, {})).toBeNull();
  });
});
