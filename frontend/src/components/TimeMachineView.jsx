import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowCounterClockwiseIcon,
  CircleNotchIcon,
  ClockCounterClockwiseIcon,
} from "@phosphor-icons/react";

import { EntityHistoryList } from "@/components/ProvenanceDrawer";
import {
  TimelineScrubber,
  buildMilestones,
  resolveSnapshotActor,
} from "@/components/TimelineScrubber";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/use-toast";
import {
  getFileAsOf,
  listHistory,
  listHistoryBatches,
  revertHistory,
  undoHistoryBatch,
} from "@/lib/api.js";
import { formatShortDate, formatSourceLabel } from "@/lib/overviewMetrics.js";
import { formatInstant } from "@/renderers/isoDate";
import { getAt, normalizeUi } from "@/renderers/paths";
import { restoreChanges } from "@/components/settings/historyDiff";

const ROLE_BADGE = {
  assistant: { label: "Assistant", variant: "verdigris" },
  curator: { label: "Curator", variant: "clay" },
  import: { label: "Import", variant: "neutral" },
  web: { label: "Web app", variant: "neutral" },
};

/** Flatten indexed entries from a section so single-entry history is reachable. */
export function collectSectionEntries(pack, data) {
  if (!pack || !data) return [];
  const out = [];
  const seen = new Set();
  const visit = (nodes) => {
    for (const node of nodes || []) {
      if (node?.kind === "group") {
        visit(node.sections);
        continue;
      }
      if (node?.kind !== "list" || !Array.isArray(node.path)) continue;
      const value = getAt(data, node.path);
      if (!Array.isArray(value)) continue;
      const titleField =
        node.element?.fields?.find((f) => f.role === "title")?.name ||
        node.element?.fields?.find((f) => f.identifier)?.name ||
        "title";
      for (const item of value) {
        if (!item || typeof item !== "object" || !item.id || seen.has(item.id)) continue;
        seen.add(item.id);
        out.push({
          id: String(item.id),
          title: String(item[titleField] ?? item.title ?? item.name ?? item.id),
          nodeTitle: node.title || "",
        });
      }
    }
  };
  visit(normalizeUi(pack).sections);
  return out;
}

/** Clean batch labels — no raw import: prefix, batch IDs or internal jargon. */
export function describeBatch(batch, sectionTitles = {}) {
  const origin = String(batch?.origin || "");
  const written = String(batch?.written_by || batch?.proposed_by || batch?.source || "");
  const isImport = origin === "imported" || origin === "import" || /^import:/i.test(written);
  const isCurator = origin === "curator" || /curator/i.test(written);
  const count = Number(batch?.entity_count ?? batch?.count ?? 0);
  const sections = Array.isArray(batch?.sections)
    ? batch.sections.map((s) => sectionTitles[s] || formatSourceLabel(s)).join(", ")
    : "";
  const stamp = formatShortDate(batch?.applied_at || batch?.created_at);
  const meta = [
    `${count} ${count === 1 ? "entry" : "entries"}`,
    sections,
    stamp ? `Saved ${stamp}` : "",
    batch?.has_conflicts ? "Has later edits" : "Can be undone cleanly",
  ]
    .filter(Boolean)
    .join(" · ");
  if (isImport) {
    const source = formatSourceLabel(written || batch?.source || "import");
    return {
      tag: "Import",
      variant: "neutral",
      title: `${source} import`,
      actionLabel: "Undo import",
      meta,
    };
  }
  if (isCurator) {
    return { tag: "Curator", variant: "clay", title: "Curator run", actionLabel: "Undo run", meta };
  }
  const clean = formatSourceLabel(written || origin || "assistant");
  return { tag: "Assistant", variant: "verdigris", title: `${clean} run`, actionLabel: "Undo run", meta };
}

function summarizeDiff(groups) {
  let bringBack = 0;
  let changed = 0;
  let removed = 0;
  for (const group of groups || []) {
    bringBack += group.back?.length || 0;
    removed += group.removed?.length || 0;
    for (const change of group.changed || []) changed += change.fields?.length || 0;
  }
  return { bringBack, changed, removed, total: bringBack + changed + removed };
}

function groupDaySnapshotsByActor(snapshots = []) {
  const byKey = new Map();
  for (const snap of snapshots || []) {
    const { actor, actorRole, via } = resolveSnapshotActor(snap);
    const key = `${actorRole}:${actor.toLowerCase()}`;
    if (!byKey.has(key)) {
      byKey.set(key, {
        key,
        actor,
        actorRole,
        snapshots: [],
      });
    }
    byKey.get(key).snapshots.push({
      ...snap,
      _actor: actor,
      _actorRole: actorRole,
      _via: via,
    });
  }
  return [...byKey.values()].map((g) => ({
    ...g,
    saveCount: g.snapshots.length,
  }));
}

function sumChangeSummaries(snapshots = []) {
  let added = 0;
  let changed = 0;
  let removed = 0;
  for (const snap of snapshots || []) {
    const cs = snap?.change_summary;
    if (!cs) continue;
    added += Number(cs.added ?? 0);
    changed += Number(cs.changed ?? 0);
    removed += Number(cs.removed ?? 0);
  }
  return { added, changed, removed, total: added + changed + removed };
}

/**
 * Time Machine (#/history and #/history/<section>) — MYGIST-37 & MYGIST-38.
 *
 * Timeline: compact Today-first by-day visual scrubber + same-day multi-agent
 * comparison ledger with actor filtering, per-snapshot and day-level restore.
 * Imports & runs: applied batches with 1-click undo and a 409 conflict prompt.
 */
export function TimeMachineView({ packs = [], initialSection = null, onRestored }) {
  const { toast } = useToast();
  const enabledPacks = useMemo(
    () => (packs || []).filter((p) => p.enabled !== false),
    [packs],
  );
  const preferredSection = useCallback(
    (list) => list.find((p) => p.key === "projects")?.key || list[0]?.key || "profile",
    [],
  );
  const [section, setSection] = useState(() => {
    if (initialSection && enabledPacks.some((p) => p.key === initialSection)) {
      return initialSection;
    }
    return preferredSection(enabledPacks);
  });
  const [tab, setTab] = useState("timeline");

  const [history, setHistory] = useState([]);
  const [currentData, setCurrentData] = useState({});
  const [timelineLoading, setTimelineLoading] = useState(true);
  const [timelineError, setTimelineError] = useState(null);
  const [selectedIndex, setSelectedIndex] = useState(1);
  const [actorFilter, setActorFilter] = useState("all");
  const [previewData, setPreviewData] = useState(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState(null);
  const [restoringId, setRestoringId] = useState(null);

  const [batches, setBatches] = useState([]);
  const [batchesLoading, setBatchesLoading] = useState(true);
  const [batchesError, setBatchesError] = useState(null);
  const [batchBusy, setBatchBusy] = useState(null);
  const [conflict, setConflict] = useState(null);
  const [forcing, setForcing] = useState(false);
  const [entityId, setEntityId] = useState("");

  const pack = useMemo(
    () => (packs || []).find((p) => p.key === section),
    [packs, section],
  );
  const sectionTitles = useMemo(
    () => Object.fromEntries((packs || []).map((p) => [p.key, p.title || p.key])),
    [packs],
  );
  const activePack = enabledPacks.find((p) => p.key === section) || enabledPacks[0];

  useEffect(() => {
    if (initialSection && enabledPacks.some((p) => p.key === initialSection)) {
      setSection(initialSection);
      setTab("timeline");
    }
  }, [initialSection, enabledPacks]);

  const loadTimeline = useCallback(async () => {
    setTimelineLoading(true);
    setTimelineError(null);
    try {
      const [rows, current] = await Promise.all([
        listHistory(section).catch(() => []),
        getFileAsOf(section).catch(() => null),
      ]);
      setHistory(Array.isArray(rows) ? rows : []);
      setCurrentData(current?.data && typeof current.data === "object" ? current.data : {});
    } catch (err) {
      setTimelineError(err?.detail || err?.message || "Could not load timeline.");
      setHistory([]);
      setCurrentData({});
    } finally {
      setTimelineLoading(false);
    }
  }, [section]);

  const loadBatches = useCallback(async () => {
    setBatchesLoading(true);
    setBatchesError(null);
    try {
      const rows = await listHistoryBatches(25);
      setBatches(Array.isArray(rows) ? rows : []);
    } catch (err) {
      setBatchesError(err?.detail || err?.message || "Could not load imports and runs.");
      setBatches([]);
    } finally {
      setBatchesLoading(false);
    }
  }, []);

  useEffect(() => {
    loadTimeline();
  }, [loadTimeline]);

  useEffect(() => {
    loadBatches();
  }, [loadBatches]);

  useEffect(() => {
    if (enabledPacks.length && !enabledPacks.some((p) => p.key === section)) {
      setSection(preferredSection(enabledPacks));
    }
  }, [enabledPacks, section, preferredSection]);

  useEffect(() => {
    setSelectedIndex(1);
    setActorFilter("all");
    setPreviewData(null);
    setPreviewError(null);
  }, [section]);

  const milestones = useMemo(() => buildMilestones(history), [history]);
  const activeIndex = Math.max(0, Math.min(milestones.length - 1, selectedIndex));
  const activeMilestone = milestones[activeIndex] || milestones[0];
  const isLive = activeMilestone?.kind === "live";

  useEffect(() => {
    setActorFilter("all");
  }, [activeMilestone?.key]);

  useEffect(() => {
    if (!activeMilestone || isLive || !activeMilestone.asOf) {
      setPreviewData(null);
      setPreviewError(null);
      setPreviewLoading(false);
      return undefined;
    }
    let cancelled = false;
    setPreviewLoading(true);
    setPreviewError(null);
    getFileAsOf(section, activeMilestone.asOf)
      .then((res) => {
        if (cancelled) return;
        setPreviewData(res?.data && typeof res.data === "object" ? res.data : {});
      })
      .catch((err) => {
        if (cancelled) return;
        setPreviewData(null);
        setPreviewError(err?.detail || err?.message || "Could not load this snapshot.");
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeMilestone?.key, isLive, section, activeMilestone?.asOf]);

  const activeSnapshots = activeMilestone?.snapshots || [];
  const actorGroups = useMemo(
    () => groupDaySnapshotsByActor(activeSnapshots),
    [activeSnapshots],
  );
  const visibleActorGroups = useMemo(() => {
    if (actorFilter === "all") return actorGroups;
    return actorGroups.filter((g) => g.key === actorFilter);
  }, [actorGroups, actorFilter]);
  const visibleSnapshots = useMemo(
    () => visibleActorGroups.flatMap((g) => g.snapshots),
    [visibleActorGroups],
  );
  const dayTotals = useMemo(
    () => sumChangeSummaries(visibleSnapshots),
    [visibleSnapshots],
  );

  const netDiffGroups = useMemo(() => {
    if (isLive || !previewData || !pack) return [];
    try {
      return restoreChanges(pack, currentData || {}, previewData || {});
    } catch {
      return [];
    }
  }, [isLive, previewData, pack, currentData]);
  const netDiffSummary = useMemo(() => summarizeDiff(netDiffGroups), [netDiffGroups]);

  const entries = useMemo(() => collectSectionEntries(pack, currentData), [pack, currentData]);
  useEffect(() => {
    if (!entries.some((e) => e.id === entityId)) {
      setEntityId(entries[0]?.id || "");
    }
  }, [entries, entityId]);
  const activeEntity = entries.find((e) => e.id === entityId) || null;

  const restoreById = async (historyId, label) => {
    if (!historyId) return;
    setRestoringId(historyId);
    try {
      await revertHistory(section, historyId);
      toast({
        title: "Snapshot restored",
        description: `${sectionTitles[section] || activePack?.title || section} is back to ${label}. This is itself undoable.`,
        variant: "success",
      });
      onRestored?.(section);
      setSelectedIndex(0);
      await loadTimeline();
    } catch (err) {
      toast({
        title: "Restore failed",
        description: err?.detail || err?.message || "Nothing was changed. Try again in a moment.",
        variant: "destructive",
      });
    } finally {
      setRestoringId(null);
    }
  };

  const finishBatchUndo = async (batch, result) => {
    const touched = Array.isArray(batch?.sections) ? batch.sections : [];
    touched.forEach((s) => onRestored?.(s));
    toast({
      title: batch?.origin === "curator" ? "Run undone" : "Import undone",
      description: `Restored ${result?.reverted_entities?.length ?? batch?.entity_count ?? 0} entries.`,
      variant: "success",
    });
    await Promise.all([loadBatches(), loadTimeline()]);
  };

  const undoBatch = async (batch, { force = false } = {}) => {
    const batchId = batch?.batch_id || batch?.id;
    if (!batchId) return;
    if (force) setForcing(true);
    else setBatchBusy(batchId);
    try {
      const result = await undoHistoryBatch(batchId, { force });
      setConflict(null);
      await finishBatchUndo(batch, result);
    } catch (err) {
      if ((err?.status === 409 || err?.code === "subsequent_edits_conflict") && !force) {
        setConflict({
          batch,
          conflicts: Array.isArray(err.conflicts) ? err.conflicts : [],
        });
      } else {
        toast({
          title: force ? "Force undo failed" : "Undo failed",
          description: err?.detail || err?.message || "Nothing was changed. Try again in a moment.",
          variant: "destructive",
        });
      }
    } finally {
      setBatchBusy(null);
      setForcing(false);
    }
  };

  return (
    <div data-slot="time-machine-page" className="space-y-4">
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <ClockCounterClockwiseIcon
            size={20}
            weight="regular"
            className="text-primary"
            aria-hidden="true"
          />
          <h1 className="text-[22px] font-semibold leading-[1.25] tracking-[-0.025em] text-foreground">
            Time Machine
          </h1>
        </div>
        <p className="max-w-prose text-[13.5px] leading-[1.4] text-muted-foreground">
          Browse earlier snapshots of your persona or undo a past import cleanly.
        </p>
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList indicator data-slot="timemachine-tabs">
          <TabsTrigger
            value="timeline"
            className="h-11 min-w-11 shrink-0 gap-1.5 rounded-none bg-transparent px-3 text-[12.5px] text-muted-foreground data-[state=active]:bg-transparent data-[state=active]:text-foreground sm:px-4"
          >
            Timeline
          </TabsTrigger>
          <TabsTrigger
            value="batches"
            className="h-11 min-w-11 shrink-0 gap-1.5 rounded-none bg-transparent px-3 text-[12.5px] text-muted-foreground data-[state=active]:bg-transparent data-[state=active]:text-foreground sm:px-4"
          >
            Imports &amp; runs
          </TabsTrigger>
        </TabsList>
      </Tabs>

      {tab === "timeline" && (
        <div data-slot="timeline-panel" className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="tm-section" className="text-xs font-medium">
                Section
              </Label>
              <Select value={section} onValueChange={setSection}>
                <SelectTrigger id="tm-section" className="w-full min-w-[180px] sm:w-auto">
                  <SelectValue placeholder="Choose a section" />
                </SelectTrigger>
                <SelectContent>
                  {enabledPacks.map((p) => (
                    <SelectItem key={p.key} value={p.key}>
                      {p.title || p.key}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {timelineLoading && (
              <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
                <CircleNotchIcon size={14} weight="regular" className="animate-spin" aria-hidden="true" />
                Loading snapshots…
              </p>
            )}
          </div>

          {timelineError && (
            <p role="alert" className="text-sm text-destructive">
              {timelineError}
            </p>
          )}

          <TimelineScrubber
            milestones={milestones}
            selectedIndex={activeIndex}
            onSelect={setSelectedIndex}
          />

          <section
            data-slot="snapshot-diff-card"
            aria-label="Snapshot comparison"
            className="space-y-3 rounded-lg border border-border bg-card p-4"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div role="status" aria-live="polite" className="min-w-0 space-y-0.5">
                <p className="text-[13.5px] font-medium leading-[1.35] text-foreground tabular-nums">
                  {activeSnapshots.length > 0
                    ? `Changes on ${activeMilestone.label} · ${activeSnapshots.length} ${activeSnapshots.length === 1 ? "save" : "saves"} across ${actorGroups.length} ${actorGroups.length === 1 ? "actor" : "actors"}`
                    : `Today · ${activeMilestone?.label || ""} · Live`}
                </p>
                {!isLive && (
                  <p className="text-xs leading-[1.35] text-muted-foreground tabular-nums">
                    {previewLoading
                      ? "Comparing with Today…"
                      : previewError
                        ? previewError
                        : `Net vs Today · ${netDiffSummary.total} ${netDiffSummary.total === 1 ? "difference" : "differences"}`}
                  </p>
                )}
              </div>
              {activeSnapshots.length > 0 && (
                <Badge variant="neutral" className="shrink-0 tabular-nums">
                  {dayTotals.added} added · {dayTotals.changed} changed · {dayTotals.removed} removed
                </Badge>
              )}
            </div>

            {actorGroups.length >= 2 && (
              <div
                data-slot="day-actor-filter"
                role="group"
                aria-label="Filter saves by actor"
                className="mygist-seg-track inline-flex max-w-full flex-wrap items-center gap-2 p-1"
              >
                <button
                  type="button"
                  aria-pressed={actorFilter === "all"}
                  onClick={() => setActorFilter("all")}
                  className="mygist-seg-thumb inline-flex h-[30px] items-center justify-center px-2.5 text-xs font-medium tabular-nums max-md:min-h-[44px] max-md:px-3 max-md:text-[13px]"
                >
                  All ({activeSnapshots.length})
                </button>
                {actorGroups.map((group) => (
                  <button
                    key={group.key}
                    type="button"
                    aria-pressed={actorFilter === group.key}
                    onClick={() => setActorFilter(group.key)}
                    className="mygist-seg-thumb inline-flex h-[30px] items-center justify-center px-2.5 text-xs font-medium tabular-nums max-md:min-h-[44px] max-md:px-3 max-md:text-[13px]"
                  >
                    {group.actor} ({group.saveCount})
                  </button>
                ))}
              </div>
            )}

            {isLive && activeSnapshots.length === 0 && (
              <p className="text-sm text-muted-foreground">
                This is your live persona. Choose an earlier day to inspect changes before restoring.
              </p>
            )}

            {activeSnapshots.length > 0 && (
              <div data-slot="day-actor-groups" className="space-y-3">
                {visibleActorGroups.map((group) => {
                  const roleBadge = ROLE_BADGE[group.actorRole] || ROLE_BADGE.assistant;
                  return (
                    <div
                      key={group.key}
                      data-slot="day-actor-group"
                      className="overflow-hidden rounded-[var(--r-inset)] border border-border bg-card"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-secondary px-3.5 py-2">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <span className="text-[13px] font-semibold leading-[1.3] text-foreground">
                            {group.actor}
                          </span>
                          <Badge variant={roleBadge.variant}>{roleBadge.label}</Badge>
                        </div>
                        <span className="text-xs leading-[1.3] text-muted-foreground tabular-nums">
                          {group.saveCount} {group.saveCount === 1 ? "save" : "saves"}
                        </span>
                      </div>

                      <div className="divide-y divide-border">
                        {group.snapshots.map((snap) => {
                          const items = Array.isArray(snap.change_summary?.items)
                            ? snap.change_summary.items
                            : [];
                          const totalChanges = Number(snap.change_summary?.total ?? items.length);
                          const timeLabel = formatInstant(snap.replaced_at, { time: true });
                          const busy = restoringId === snap.id;
                          return (
                            <div key={snap.id} className="space-y-2 px-3.5 py-3">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-xs font-medium leading-[1.35] text-muted-foreground tabular-nums">
                                  {timeLabel}
                                </span>
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  disabled={restoringId !== null}
                                  onClick={() => restoreById(snap.id, timeLabel)}
                                  aria-label={`Restore snapshot from ${group.actor} at ${timeLabel}`}
                                  className="w-full shrink-0 sm:w-auto"
                                >
                                  {busy ? (
                                    <CircleNotchIcon size={14} weight="regular" className="animate-spin" aria-hidden="true" />
                                  ) : (
                                    <ArrowCounterClockwiseIcon size={14} weight="regular" aria-hidden="true" />
                                  )}
                                  Restore
                                </Button>
                              </div>

                              {items.length === 0 ? (
                                <p className="text-xs leading-[1.4] text-muted-foreground">
                                  No field differences recorded
                                </p>
                              ) : (
                                <ul className="space-y-1.5">
                                  {items.map((item, idx) => (
                                    <li
                                      key={`${snap.id}:${idx}`}
                                      className="flex flex-wrap items-center gap-2 text-xs leading-[1.4] text-muted-foreground"
                                    >
                                      {item.op === "added" && <Badge variant="success">Added</Badge>}
                                      {item.op === "changed" && <Badge variant="warning">Changed</Badge>}
                                      {item.op === "removed" && <Badge variant="destructive">Removed</Badge>}
                                      <span className="min-w-0 break-words [overflow-wrap:anywhere]">
                                        {item.op === "changed" ? (
                                          <>
                                            {item.entry && (
                                              <span className="font-medium text-foreground">
                                                {item.entry} ·{" "}
                                              </span>
                                            )}
                                            {item.field && (
                                              <span className="font-medium text-foreground">
                                                {item.field}:{" "}
                                              </span>
                                            )}
                                            <span className="line-through">{item.from ?? "(empty)"}</span>{" "}
                                            <span aria-hidden="true">→</span>{" "}
                                            <span className="sr-only">becomes</span>{" "}
                                            <span className="font-medium text-foreground">
                                              {item.to ?? "(empty)"}
                                            </span>
                                          </>
                                        ) : (
                                          <>
                                            <span className="font-medium text-foreground">
                                              {item.entry || item.field || item.group}
                                            </span>
                                            {item.group && item.entry && item.group !== item.entry && (
                                              <span className="text-muted-foreground"> · {item.group}</span>
                                            )}
                                          </>
                                        )}
                                      </span>
                                    </li>
                                  ))}
                                  {totalChanges > items.length && (
                                    <li className="text-xs text-muted-foreground tabular-nums">
                                      +{totalChanges - items.length} more
                                    </li>
                                  )}
                                </ul>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
              <p className="text-xs leading-[1.35] text-muted-foreground">
                {isLive && activeSnapshots.length === 0
                  ? "Live view · nothing to restore"
                  : "Preview only · Nothing changes until you restore."}
              </p>
              {!isLive && activeMilestone?.historyId && (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={restoringId !== null || previewLoading || netDiffSummary.total === 0}
                  onClick={() => restoreById(activeMilestone.historyId, activeMilestone.label)}
                  className="w-full shrink-0 sm:w-auto"
                >
                  {restoringId === activeMilestone.historyId ? (
                    <CircleNotchIcon size={14} weight="regular" className="animate-spin" aria-hidden="true" />
                  ) : (
                    <ArrowCounterClockwiseIcon size={14} weight="regular" aria-hidden="true" />
                  )}
                  Restore before {activeMilestone.label}
                </Button>
              )}
            </div>
          </section>

          <section
            data-slot="timeline-entry-history"
            aria-labelledby="tm-entry-history-heading"
            className="space-y-3 rounded-lg border border-border bg-card p-4"
          >
            <div className="space-y-1">
              <h2 id="tm-entry-history-heading" className="text-[14.5px] font-semibold leading-[1.3] text-foreground">
                Entry history
              </h2>
              <p className="text-xs leading-[1.4] text-muted-foreground">
                Inspect one entry&apos;s revisions, field differences, and restore it individually.
              </p>
            </div>
            {entries.length > 0 ? (
              <>
                <div className="max-w-sm space-y-1.5">
                  <Label htmlFor="tm-entry" className="text-xs font-medium">
                    Entry
                  </Label>
                  <Select value={entityId} onValueChange={setEntityId}>
                    <SelectTrigger id="tm-entry" className="w-full">
                      <SelectValue placeholder="Choose an entry" />
                    </SelectTrigger>
                    <SelectContent>
                      {entries.map((entry) => (
                        <SelectItem key={entry.id} value={entry.id}>
                          {entry.title}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {entityId && (
                  <EntityHistoryList
                    entityId={entityId}
                    title={activeEntity?.title || null}
                    onReverted={(fileType) => {
                      onRestored?.(fileType || section);
                      loadTimeline();
                    }}
                  />
                )}
              </>
            ) : (
              <EmptyState>
                No indexed entries in this section yet. Entries appear here once they have been saved.
              </EmptyState>
            )}
          </section>
        </div>
      )}

      {tab === "batches" && (
        <div data-slot="batches-panel" className="space-y-3">
          {batchesLoading && (
            <p role="status" className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
              <CircleNotchIcon size={15} weight="regular" className="animate-spin" aria-hidden="true" />
              Loading imports and runs…
            </p>
          )}
          {batchesError && (
            <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
              <span>{batchesError}</span>
              <Button variant="secondary" size="sm" onClick={loadBatches}>
                Try again
              </Button>
            </div>
          )}
          {!batchesLoading && !batchesError && batches.length === 0 && (
            <EmptyState>
              No imports or runs yet. Applied imports and Curator runs appear here so you can undo them cleanly.
            </EmptyState>
          )}
          {!batchesLoading && batches.length > 0 && (
            <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
              {batches.map((batch) => {
                const described = describeBatch(batch, sectionTitles);
                const batchId = batch.batch_id || batch.id;
                const busy = batchBusy === batchId;
                return (
                  <div
                    key={batchId}
                    data-slot="batch-row"
                    className="flex flex-wrap items-center justify-between gap-3 p-3.5 sm:flex-nowrap"
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-2.5">
                      <Badge variant={described.variant} mark className="mt-0.5 shrink-0">
                        {described.tag}
                      </Badge>
                      <div className="min-w-0 space-y-0.5">
                        <p className="break-words text-[13.5px] font-medium leading-[1.35] text-foreground">
                          {described.title}
                        </p>
                        <p className="break-words text-xs leading-[1.35] text-muted-foreground tabular-nums">
                          {described.meta}
                        </p>
                      </div>
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy || forcing}
                      onClick={() => undoBatch(batch)}
                      className="w-full shrink-0 sm:w-auto"
                    >
                      {busy ? (
                        <CircleNotchIcon size={14} weight="regular" className="animate-spin" aria-hidden="true" />
                      ) : (
                        <ArrowCounterClockwiseIcon size={14} weight="regular" aria-hidden="true" />
                      )}
                      {described.actionLabel}
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      <Dialog open={conflict !== null} onOpenChange={(open) => !open && !forcing && setConflict(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Some entries changed after this run</DialogTitle>
            <DialogDescription>
              Later edits exist for entries this batch touched. Undoing anyway will overwrite those later changes.
            </DialogDescription>
          </DialogHeader>
          {conflict?.conflicts?.length > 0 && (
            <ul className="space-y-1.5 rounded-[var(--r-inset)] bg-warning-tint px-3 py-2.5 text-xs leading-[1.4] text-warning-ink">
              {conflict.conflicts.map((item, idx) => (
                <li key={`${item.entity_id || idx}`} className="flex flex-wrap items-center gap-1.5">
                  <Badge variant="warning">Later edit</Badge>
                  <span>
                    {sectionTitles[item.file_type] || formatSourceLabel(item.file_type)}
                    {item.latest_at ? ` · changed ${formatShortDate(item.latest_at)}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <DialogFooter className="gap-2">
            <Button variant="secondary" disabled={forcing} onClick={() => setConflict(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={forcing}
              onClick={() => conflict?.batch && undoBatch(conflict.batch, { force: true })}
            >
              {forcing ? (
                <CircleNotchIcon size={14} weight="regular" className="animate-spin" aria-hidden="true" />
              ) : null}
              Force undo
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
