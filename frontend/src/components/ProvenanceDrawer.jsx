import { useCallback, useEffect, useState } from "react";
import {
  ArrowCounterClockwiseIcon,
  CircleNotchIcon,
  ClockCounterClockwiseIcon,
} from "@phosphor-icons/react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { MatPanel } from "@/components/ui/mat-panel";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useToast } from "@/components/ui/use-toast";
import { listEntityHistory, revertEntityRevision } from "@/lib/api.js";
import { formatSourceLabel } from "@/lib/overviewMetrics.js";
import { formatInstant } from "@/renderers/isoDate";
import { humanise, renderValue } from "@/components/proposalSummary";

const BOOKKEEPING = new Set([
  "id",
  "last_updated",
  "added_date",
  "updated_at",
  "created_at",
]);

const shownValue = (value) => {
  if (value === null || value === undefined || value === "") return "—";
  const rendered = renderValue(value);
  return rendered || "—";
};

const fieldName = (field) => {
  const words = humanise(field);
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export function revisionActor(revision) {
  if (revision?.written_by) return formatSourceLabel(revision.written_by);
  switch (revision?.via) {
    case "editor":
      return "you";
    case "review":
      return "Review";
    case "undo":
      return "Undo";
    case "revert":
      return "Restore";
    default:
      return "web app";
  }
}

export function revisionAction(revision) {
  if (revision?.op === "add") return "Added";
  if (revision?.op === "remove") return "Removed";
  return "Updated";
}

export function revisionChanges(revision) {
  const before = revision?.before_data || null;
  const after = revision?.after_data || null;
  const declared = Array.isArray(revision?.changed_fields) ? revision.changed_fields : [];
  const keys = declared.length
    ? declared
    : [...new Set([...Object.keys(before || {}), ...Object.keys(after || {})])].filter(
        (k) => !BOOKKEEPING.has(k),
      );
  return keys.filter((k) => !BOOKKEEPING.has(k)).map((field) => ({
    field,
    from: before?.[field],
    to: after?.[field],
  }));
}

/**
 * Per-entry timeline + field diff + single-entity restore backed by the
 * MYGIST-19 entity history endpoints. Used by the non-destructive Persona
 * provenance drawer and by Time Machine's entry history panel.
 */
export function EntityHistoryList({ entityId, title = null, onReverted }) {
  const { toast } = useToast();
  const [revisions, setRevisions] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [reverting, setReverting] = useState(null);

  const load = useCallback(async () => {
    if (!entityId) {
      setRevisions([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const rows = await listEntityHistory(entityId, 50);
      setRevisions(Array.isArray(rows) ? rows : []);
    } catch (err) {
      setError(err?.detail || err?.message || "Could not load history.");
      setRevisions([]);
    } finally {
      setLoading(false);
    }
  }, [entityId]);

  useEffect(() => {
    load();
  }, [load]);

  const restore = async (revision) => {
    const state = revision.op === "remove" ? "before" : "after";
    setReverting(revision.id);
    try {
      await revertEntityRevision(entityId, revision.id, { state });
      toast({
        title: revision.op === "remove" ? "Entry brought back" : "Entry restored",
        description: `${title || titleForRevision(revision) || "Entry"} was restored. This is itself undoable.`,
        variant: "success",
      });
      await load();
      onReverted?.(revision.file_type);
    } catch (err) {
      toast({
        title: "Restore failed",
        description: err?.detail || err?.message || "Nothing was changed. Try again in a moment.",
        variant: "destructive",
      });
    } finally {
      setReverting(null);
    }
  };

  if (loading && revisions.length === 0) {
    return (
      <div role="status" className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
        <CircleNotchIcon size={16} weight="regular" className="animate-spin" aria-hidden="true" />
        Loading history…
      </div>
    );
  }

  if (error) {
    return (
      <div role="alert" className="space-y-2 py-4 text-sm text-muted-foreground">
        <p>{error}</p>
        <Button variant="secondary" size="sm" onClick={load}>
          Try again
        </Button>
      </div>
    );
  }

  if (revisions.length === 0) {
    return (
      <EmptyState>
        <ClockCounterClockwiseIcon
          size={20}
          weight="regular"
          className="mx-auto mb-2 opacity-60"
          aria-hidden="true"
        />
        No recorded changes yet. Edits to this entry appear here with their field differences.
      </EmptyState>
    );
  }

  return (
    <div data-slot="entity-history-list" className="space-y-2.5">
      {revisions.map((revision) => {
        const changes = revisionChanges(revision);
        const restoring = reverting === revision.id;
        const verb = revisionAction(revision);
        return (
          <article
            key={revision.id}
            data-slot="entity-history-revision"
            className="space-y-2.5 rounded-lg border border-border bg-card p-3"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 space-y-0.5">
                <p className="flex flex-wrap items-center gap-1.5 text-xs leading-[1.35] text-foreground">
                  <Badge
                    variant={
                      revision.op === "add"
                        ? "success"
                        : revision.op === "remove"
                          ? "destructive"
                          : "neutral"
                    }
                  >
                    {verb}
                  </Badge>
                  <span className="text-muted-foreground">by {revisionActor(revision)}</span>
                </p>
                <p className="font-mono text-[11px] leading-[1.3] tabular-nums text-muted-foreground">
                  {formatInstant(revision.created_at, { time: true })}
                </p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                disabled={reverting !== null}
                onClick={() => restore(revision)}
                aria-label={`${revision.op === "remove" ? "Bring back" : "Restore"} ${title || revision.id} (${verb})`}
              >
                {restoring ? (
                  <CircleNotchIcon size={14} weight="regular" className="animate-spin" aria-hidden="true" />
                ) : (
                  <ArrowCounterClockwiseIcon size={14} weight="regular" aria-hidden="true" />
                )}
                {revision.op === "remove" ? "Bring back" : "Restore this version"}
              </Button>
            </div>
            {changes.length > 0 ? (
              <dl className="space-y-1.5 rounded-[var(--r-inset)] bg-secondary px-3 py-2.5 shadow-[inset_0_0_0_1px_var(--border)]">
                {changes.map((change) => (
                  <div key={change.field} className="text-xs leading-[1.4]">
                    <dt className="font-medium text-foreground">{fieldName(change.field)}</dt>
                    <dd className="break-words [overflow-wrap:anywhere] text-muted-foreground">
                      <span className="line-through">{shownValue(change.from)}</span>
                      <span aria-hidden="true"> → </span>
                      <span className="sr-only"> becomes </span>
                      <span className="font-medium text-foreground">{shownValue(change.to)}</span>
                    </dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="text-xs text-muted-foreground">No field differences recorded.</p>
            )}
          </article>
        );
      })}
    </div>
  );
}

function titleForRevision(revision) {
  const after = revision?.after_data || revision?.before_data;
  if (!after || typeof after !== "object") return null;
  return after.name || after.title || after.company || after.item || after.key || null;
}

/** Non-destructive slide-over showing one entry's provenance and revisions. */
export function ProvenanceDrawer({
  open,
  onOpenChange,
  entityId = null,
  title = null,
  section = null,
  onReverted,
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        data-slot="provenance-drawer"
        className="w-full max-w-[480px] overflow-hidden bg-background p-3 sm:p-4"
      >
        <MatPanel className="h-full" stageClassName="flex h-full flex-col">
          <div className="border-b border-border p-4 pr-12">
            <SheetHeader className="pr-0 text-left">
              <SheetTitle>Provenance &amp; history</SheetTitle>
              <SheetDescription>
                {title ? (
                  <>
                    Every recorded change to <span className="font-medium text-foreground">{title}</span>
                    {section ? ` in ${formatSourceLabel(section)}` : ""}.
                  </>
                ) : (
                  "Every recorded change to this entry, with field differences and restore."
                )}
              </SheetDescription>
            </SheetHeader>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {entityId && (
              <EntityHistoryList
                entityId={entityId}
                title={title}
                onReverted={(fileType) => {
                  onReverted?.(fileType || section);
                }}
              />
            )}
          </div>
        </MatPanel>
      </SheetContent>
    </Sheet>
  );
}
