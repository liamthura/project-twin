import { useState } from "react";
import { AlertTriangle, FolderInput, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { FOCUS_RING } from "@/components/controls";

const CATEGORY_LABEL = {
  secret: "Secret",
  injection: "Prompt injection",
  pii: "PII",
  instruction_field: "Standing instruction",
};

const WARNING_BADGE_CLASS =
  "gap-1 border-amber-300 bg-amber-50 text-xs font-medium text-amber-800 hover:bg-amber-50 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300";

/**
 * One observation, laid out as an inbox row is: one header line saying what
 * it is, where and from whom, then the note, the reasoning and the reader's
 * own words, with the actions on the right. It used its own card, chip and
 * button weights, and read as a different product one tab over.
 *
 * Nothing sits behind a chevron: there are no fields to show, and promoting
 * one opens a dialog that asks where it goes.
 */
export default function ObservationCard({
  row, busy, canPromote, onPromote, onDelete, selected = false, onSelect, focusProps, place,
}) {
  const [acknowledged, setAcknowledged] = useState(false);
  const flags = Array.isArray(row.integrity_flags) ? row.integrity_flags : [];
  const isQuarantined = row.status === "quarantined" || flags.length > 0;
  const hasSecret = flags.some((f) => f.category === "secret");
  const promoteBlocked = isQuarantined && !hasSecret && !acknowledged;

  return (
    <div
      {...focusProps}
      role="group"
      aria-label={`Observation: ${row.note}`}
      className={`rounded-lg border ${
        isQuarantined
          ? hasSecret
            ? "border-destructive/50 bg-destructive/[0.04]"
            : "border-amber-500/50 bg-amber-50/40 dark:border-amber-500/40 dark:bg-amber-950/20"
          : ""
      } ${FOCUS_RING}`}
    >
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2 px-3 py-2.5 text-sm sm:flex-nowrap">
        <div className="flex min-w-0 basis-full items-start gap-3 sm:flex-1 sm:basis-auto">
          {onSelect && (
            <Checkbox
              checked={selected}
              onCheckedChange={(v) => onSelect(v === true)}
              aria-label={`Select ${row.note}`}
              className="tap-target mt-0.5"
            />
          )}
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="break-words text-xs text-muted-foreground">
              <span className="font-medium text-foreground">Observation</span>
              {/* "suggested for", not a bare place: this is where the agent
                  thinks it belongs, and you choose the real destination on
                  promote. A plain destination read as a promise the promote
                  dialog then broke. */}
              {place && <> · suggested for {place}</>}
              {row.proposed_by && <> · from {row.proposed_by}</>}
              {row.seen_count > 1 && <> · seen {row.seen_count}×</>}
            </p>
            <p className="break-words [overflow-wrap:anywhere] font-medium">{row.note}</p>
            {row.rationale && <p className="break-words [overflow-wrap:anywhere] text-muted-foreground">{row.rationale}</p>}
            {row.evidence && (
              <p className="break-words [overflow-wrap:anywhere] italic text-muted-foreground">“{row.evidence}”</p>
            )}
            {flags.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                {flags.map((f, idx) => (
                  <Badge
                    key={`${f.category}-${f.rule}-${f.field}-${idx}`}
                    variant={f.category === "secret" ? "destructive" : "outline"}
                    className={
                      f.category === "secret"
                        ? "gap-1 text-xs font-medium"
                        : WARNING_BADGE_CLASS
                    }
                  >
                    <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span className="break-all">
                      {CATEGORY_LABEL[f.category] || f.category}
                      {f.field ? ` · ${f.field}` : ""}
                    </span>
                  </Badge>
                ))}
              </div>
            )}
            {isQuarantined && hasSecret && (
              <p
                role="alert"
                className="mt-1.5 rounded-md border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-xs font-medium text-destructive"
              >
                Secret detected — edit and remove the secret when promoting.
              </p>
            )}
            {isQuarantined && !hasSecret && (
              <div className="mt-1.5 flex items-center gap-2 rounded-md border border-amber-300/70 bg-amber-50/70 px-2.5 py-1.5 dark:border-amber-800/70 dark:bg-amber-950/40">
                <Checkbox
                  id={`ack-obs-${row.id}`}
                  className="tap-target"
                  checked={acknowledged}
                  onCheckedChange={(v) => setAcknowledged(v === true)}
                />
                <Label htmlFor={`ack-obs-${row.id}`} className="text-xs font-medium text-foreground">
                  I reviewed this warning — approve anyway
                </Label>
              </div>
            )}
          </div>
        </div>

        {/* The inbox row's weights: tinted, not filled. Delete is the same call
            and the same tombstone as Reject, so it looks the same. */}
        <span className="ml-auto flex shrink-0 items-center gap-1">
          <Button
            size="sm" variant="ghost" disabled={busy || !canPromote || promoteBlocked}
            onClick={() => onPromote(isQuarantined)} data-guide="promote"
            className="text-primary hover:bg-primary/10 hover:text-primary"
            aria-label={`Promote ${row.note}`}
          >
            <FolderInput className="h-4 w-4 shrink-0" aria-hidden="true" />
            Promote
          </Button>
          <Button
            size="sm" variant="ghost" disabled={busy} onClick={onDelete}
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            aria-label={`Delete ${row.note}`}
          >
            <X className="h-4 w-4 shrink-0" aria-hidden="true" />
            Delete
          </Button>
        </span>
      </div>
    </div>
  );
}
