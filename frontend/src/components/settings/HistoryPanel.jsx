/**
 * Previous versions of a section, and a way back to one (MYGIST-42).
 *
 * Surfaces each snapshot's actor badge and inline change summary directly from
 * GET /api/history/{file_type} before clicking "Restore this", and deep-links
 * into the full Time Machine view for that section.
 */
import { useEffect, useState } from "react";
import {
  ArrowCounterClockwiseIcon,
  CircleNotchIcon,
  ClockCounterClockwiseIcon,
} from "@phosphor-icons/react";

import { resolveSnapshotActor } from "@/components/TimelineScrubber";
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
import { useToast } from "@/components/ui/use-toast";
import { api, getHistoryVersion, listHistory, revertHistory } from "@/lib/api.js";
import { formatInstant } from "@/renderers/isoDate";
import { restoreChanges } from "./historyDiff";

const whenText = (iso) => formatInstant(iso, { time: true });

const ACTOR_BADGE_VARIANT = {
  assistant: "verdigris",
  curator: "clay",
  import: "neutral",
  web: "neutral",
};

/**
 * `fixedSection` scopes the panel to one section and drops the picker: opened
 * from a section's own header, the section is the one you are looking at.
 * `onRestored(section)` lets the page refetch it -- without that, the editor
 * keeps showing the pre-restore data, and the next autosave writes it back
 * over the version that was just restored.
 */
export function HistoryPanel({
  fixedSection = null,
  sectionTitle = null,
  pack = null,
  onRestored,
  onOpenTimeMachine,
} = {}) {
  const { toast } = useToast();

  const [packs, setPacks] = useState([]);
  const [section, setSection] = useState(fixedSection || "");
  const [versions, setVersions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [reverting, setReverting] = useState(null);
  // { id, groups } once loaded; groups null when it could not be worked out.
  const [preview, setPreview] = useState(null);

  useEffect(() => {
    if (fixedSection) setSection(fixedSection);
  }, [fixedSection]);

  useEffect(() => {
    if (fixedSection) return undefined;
    let cancelled = false;
    api("/settings")
      .then((s) => {
        if (cancelled) return;
        const enabled = (s.packs || []).filter((p) => p.enabled);
        setPacks(enabled);
        const preferred = enabled.find((p) => p.key === "projects") || enabled[0];
        if (preferred) setSection(preferred.key);
        else setLoading(false);
      })
      .catch(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [fixedSection]);

  const load = async (key) => {
    if (!key) return;
    setLoading(true);
    try {
      setVersions(await listHistory(key));
    } catch (error) {
      toast({
        title: "Could not load history",
        description: error.message,
        variant: "destructive",
      });
      setVersions([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setPreview(null);
    load(section);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section]);

  const openPreview = async (version) => {
    setPreview({ id: version.id, loading: true });
    try {
      const { version: then, current } = await getHistoryVersion(section, version.id);
      setPreview({ id: version.id, groups: pack ? restoreChanges(pack, current, then) : null });
    } catch {
      setPreview({ id: version.id, groups: null });
    }
  };

  const handleRevert = async (version) => {
    setReverting(version.id);
    try {
      await revertHistory(section, version.id);
      toast({
        title: "Section restored",
        description: `${sectionTitle || section} is back to how it was on ${whenText(
          version.replaced_at,
        )}. This is itself undoable.`,
        variant: "success",
      });
      onRestored?.(section);
      setPreview(null);
      await load(section);
    } catch (error) {
      toast({
        title: "Restore failed",
        description: "Nothing was changed. Try again in a moment.",
        variant: "destructive",
      });
    } finally {
      setReverting(null);
    }
  };

  return (
    <div className="space-y-4">
      {!fixedSection && (
        <div className="space-y-2">
          <Label htmlFor="history-section">Section</Label>
          <Select value={section} onValueChange={setSection}>
            <SelectTrigger id="history-section">
              <SelectValue placeholder="Choose a section" />
            </SelectTrigger>
            <SelectContent>
              {packs.map((p) => (
                <SelectItem key={p.key} value={p.key}>
                  {p.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            The last {versions.length === 1 ? "version" : "versions"} of this
            section, kept automatically whenever anything writes to it. Restoring
            one can itself be undone.
          </p>
        </div>
      )}

      {onOpenTimeMachine && section && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">
            Compare saves by day or undo a past import in Time Machine.
          </p>
          <Button
            variant="secondary"
            size="sm"
            data-slot="history-open-time-machine"
            onClick={() => onOpenTimeMachine(section)}
            className="w-full shrink-0 sm:w-auto"
          >
            <ClockCounterClockwiseIcon size={14} weight="regular" aria-hidden="true" />
            Open in Time Machine
          </Button>
        </div>
      )}

      {loading ? (
        <div role="status" className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
          <CircleNotchIcon size={16} weight="regular" className="animate-spin" aria-hidden="true" />
          Loading history…
        </div>
      ) : versions.length === 0 ? (
        <EmptyState>
          <ClockCounterClockwiseIcon
            size={20}
            weight="regular"
            className="mx-auto mb-2 opacity-60"
            aria-hidden="true"
          />
          Nothing to restore yet. A version appears here the next time something
          changes this section.
        </EmptyState>
      ) : (
        <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
          {versions.map((version, index) => {
            const { actor, actorRole } = resolveSnapshotActor(version);
            const badgeVariant = ACTOR_BADGE_VARIANT[actorRole] || "neutral";
            const items = Array.isArray(version.change_summary?.items)
              ? version.change_summary.items
              : [];
            const total = Number(version.change_summary?.total ?? items.length);
            const visibleItems = items.slice(0, 3);
            const isOldestEmpty =
              index === versions.length - 1 && Number(version.entity_count ?? 0) === 0;

            return (
              <div key={version.id} data-slot="history-version-row">
                <div className="flex flex-wrap items-start justify-between gap-3 p-3 sm:flex-nowrap">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-medium leading-[1.35] tabular-nums text-foreground">
                        {whenText(version.replaced_at)}
                      </p>
                      <Badge variant={badgeVariant}>{actor}</Badge>
                      <span className="text-xs leading-[1.35] tabular-nums text-muted-foreground">
                        {version.entity_count}{" "}
                        {version.entity_count === 1 ? "entry" : "entries"}
                      </span>
                    </div>

                    <div data-slot="history-version-changes" className="space-y-1">
                      {visibleItems.length > 0 ? (
                        <>
                          {visibleItems.map((item, idx) => (
                            <p
                              key={`${version.id}:c:${idx}`}
                              className="flex flex-wrap items-center gap-1.5 text-xs leading-[1.4] text-muted-foreground"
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
                                  <span className="font-medium text-foreground">
                                    {item.entry || item.field || item.group}
                                  </span>
                                )}
                              </span>
                            </p>
                          ))}
                          {total > visibleItems.length && (
                            <p className="text-xs text-muted-foreground tabular-nums">
                              +{total - visibleItems.length} more
                            </p>
                          )}
                        </>
                      ) : (
                        <p className="text-xs text-muted-foreground">
                          {isOldestEmpty ? "Initial snapshot" : "No field differences recorded"}
                        </p>
                      )}
                    </div>
                  </div>

                  {preview?.id !== version.id && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="w-full shrink-0 border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive sm:w-auto"
                      disabled={reverting !== null}
                      onClick={() => openPreview(version)}
                    >
                      <ArrowCounterClockwiseIcon
                        size={14}
                        weight="regular"
                        className="shrink-0"
                        aria-hidden="true"
                      />
                      Restore this
                    </Button>
                  )}
                </div>
                {preview?.id === version.id && (
                  <RestorePreview
                    preview={preview}
                    reverting={reverting === version.id}
                    onCancel={() => setPreview(null)}
                    onRestore={() => handleRevert(version)}
                  />
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// What restoring one version would do, and the button that does it.
function RestorePreview({ preview, reverting, onCancel, onRestore }) {
  const { loading, groups } = preview;
  const matches = Array.isArray(groups) && groups.length === 0;
  return (
    <div data-restore-preview className="space-y-3 border-t border-border bg-muted/30 p-3 text-sm">
      {loading ? (
        <p role="status" className="flex items-center gap-2 text-muted-foreground">
          <CircleNotchIcon size={16} weight="regular" className="animate-spin" aria-hidden="true" />
          Working out what would change…
        </p>
      ) : groups === null ? (
        <p className="text-muted-foreground">
          Couldn&apos;t show what would change. You can still restore it, and undo that
          from this list.
        </p>
      ) : matches ? (
        <p className="text-muted-foreground">This version matches what you have now.</p>
      ) : (
        <>
          <p className="font-medium">Restoring this would:</p>
          {groups.map((g) => (
            <div key={g.title} className="space-y-1">
              <p className="text-xs font-medium text-muted-foreground">{g.title}</p>
              <ul className="space-y-1">
                {g.back.map((name) => (
                  <li key={`b:${name}`} className="break-words [overflow-wrap:anywhere]">
                    <span className="font-medium text-success-ink">Bring back</span> {name}
                  </li>
                ))}
                {g.removed.map((name) => (
                  <li key={`r:${name}`} className="break-words [overflow-wrap:anywhere]">
                    <span className="font-medium text-destructive">Remove</span> {name}{" "}
                    <span className="text-muted-foreground">(added since)</span>
                  </li>
                ))}
                {g.changed.map((c) => (
                  <li key={`c:${c.name}`} className="break-words [overflow-wrap:anywhere]">
                    {c.name && (
                      <>
                        <span className="font-medium">Change</span> {c.name}
                      </>
                    )}
                    <ul className={c.name ? "mt-0.5 pl-4" : ""}>
                      {c.fields.map((f) => (
                        <li key={f.field} className="break-words [overflow-wrap:anywhere] text-xs text-muted-foreground">
                          {f.field}: {f.from}
                          <span aria-hidden="true"> → </span>
                          <span className="sr-only"> becomes </span>
                          {f.to}
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          variant="destructive"
          size="sm"
          disabled={loading || matches || reverting}
          onClick={onRestore}
        >
          {reverting ? (
            <CircleNotchIcon size={14} weight="regular" className="animate-spin" aria-hidden="true" />
          ) : (
            <ArrowCounterClockwiseIcon size={14} weight="regular" className="shrink-0" aria-hidden="true" />
          )}
          Restore this
        </Button>
      </div>
    </div>
  );
}
