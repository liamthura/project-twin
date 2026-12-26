import { useState } from "react";
import { WarningIcon, XIcon } from "@phosphor-icons/react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { FOCUS_RING } from "@/components/controls";
import { FocusDeckCard } from "@/components/ui/focus-deck-card";
import { formatSourceLabel } from "@/lib/overviewMetrics.js";

const CATEGORY_LABEL = {
  secret: "Secret",
  injection: "Prompt injection",
  pii: "PII",
  instruction_field: "Standing instruction",
};

const WARNING_BADGE_CLASS =
  "gap-1 border-warning-border bg-warning-tint text-xs font-medium text-warning-ink";

/**
 * One observation, laid out as an inbox row is: metadata, note, reasoning and
 * evidence, then actions. Rendered in the same FocusDeckCard family.
 */
export default function ObservationCard({
  row, busy, canPromote, onPromote, onDelete, selected = false, onSelect, focusProps, place,
  stacked = true, deferQuarantineToDialog = false,
}) {
  const [acknowledged, setAcknowledged] = useState(false);
  const flags = Array.isArray(row.integrity_flags) ? row.integrity_flags : [];
  const isQuarantined = row.status === "quarantined" || flags.length > 0;
  const hasSecret = flags.some((f) => f.category === "secret");
  const promoteBlocked =
    isQuarantined && !hasSecret && !acknowledged && !deferQuarantineToDialog;

  return (
    <FocusDeckCard
      {...focusProps}
      role="group"
      aria-label={`Observation: ${row.note}`}
      severity={hasSecret ? "secret" : isQuarantined ? "standing" : "default"}
      stacked={stacked && !isQuarantined}
      className={`${FOCUS_RING} rounded-lg`}
      cardClassName={`p-4 sm:p-[18px] ${isQuarantined ? (hasSecret ? "bg-destructive-tint" : "bg-warning-tint") : ""}`}
    >
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2 text-sm sm:flex-nowrap">
        <div className="flex min-w-0 basis-full items-start gap-3 sm:flex-1 sm:basis-auto">
          {onSelect && (
            <Checkbox
              checked={selected}
              onCheckedChange={(v) => onSelect(v === true)}
              aria-label={`Select ${row.note}`}
              className="tap-target mt-0.5"
            />
          )}
          <div className="min-w-0 flex-1 space-y-1">
            <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs leading-[1.3] text-muted-foreground">
              <span className="font-medium text-foreground">Observation</span>
              {place && (
                <>
                  <span aria-hidden="true">{" · "}</span>
                  <span>suggested for {place}</span>
                </>
              )}
              {row.proposed_by && (
                <>
                  <span aria-hidden="true">{" · "}</span>
                  <span>from {formatSourceLabel(row.proposed_by)}</span>
                </>
              )}
              {row.seen_count > 1 && (
                <>
                  <span aria-hidden="true">{" · "}</span>
                  <span>seen {row.seen_count}×</span>
                </>
              )}
            </p>
            <p className="break-words text-[15px] font-semibold leading-[1.3] tracking-[-0.015em] [overflow-wrap:anywhere]">
              {row.note}
            </p>
            {(row.rationale || row.evidence) && (
              <div className="space-y-2 rounded-[var(--r-inset)] bg-secondary px-3.5 py-3 shadow-[inset_0_0_0_1px_var(--border)]">
                {row.evidence && (
                  <p className="break-words [overflow-wrap:anywhere] text-[12.5px] italic leading-[1.4] text-muted-foreground">
                    “{row.evidence}”
                  </p>
                )}
                {row.rationale && (
                  <p className="break-words [overflow-wrap:anywhere] border-t border-border pt-2 text-[12.5px] leading-[1.4] text-muted-foreground">
                    {row.rationale}
                  </p>
                )}
              </div>
            )}
            {flags.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                {flags.map((f, idx) => (
                  <Badge
                    key={`${f.category}-${f.rule}-${f.field}-${idx}`}
                    variant={f.category === "secret" ? "destructive" : "warning"}
                    mark
                    className={
                      f.category === "secret"
                        ? "gap-1 text-xs font-medium"
                        : WARNING_BADGE_CLASS
                    }
                  >
                    <WarningIcon size={12} weight="regular" className="h-3 w-3 shrink-0" aria-hidden="true" />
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
                className="mt-1.5 rounded-[var(--r-inset)] border border-destructive-border bg-destructive-tint px-2.5 py-1.5 text-xs font-medium text-destructive-ink"
              >
                Secret detected — edit and remove the secret when promoting.
              </p>
            )}
            {isQuarantined && !hasSecret && (
              <div className="mt-1.5 flex items-center gap-2 rounded-[var(--r-inset)] border border-warning-border bg-warning-tint px-2.5 py-1.5">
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

        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          <Button
            size="sm" variant="ghost" disabled={busy || !canPromote || promoteBlocked}
            onClick={() => onPromote(isQuarantined)} data-guide="promote"
            className="text-primary hover:bg-primary/10 hover:text-primary"
            aria-label={`Promote ${row.note}`}
          >
            Promote
          </Button>
          <Button
            size="sm" variant="ghost" disabled={busy} onClick={onDelete}
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            aria-label={`Delete ${row.note}`}
          >
            <XIcon size={15} weight="regular" className="h-4 w-4 shrink-0" aria-hidden="true" />
            Delete
          </Button>
        </span>
      </div>
    </FocusDeckCard>
  );
}
