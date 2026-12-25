import { useEffect, useState, Fragment } from "react";
import {
  CaretDownIcon,
  CheckIcon,
  WarningIcon,
  XIcon,
} from "@phosphor-icons/react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { FOCUS_RING } from "@/components/controls";
import { FocusDeckCard } from "@/components/ui/focus-deck-card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { fillFields } from "@/lib/api";
import { formatSourceLabel } from "@/lib/overviewMetrics.js";
import { formatInstant } from "@/renderers/isoDate";
import {
  proposalSummary, entityPlace, humanise, renderValue, updateChanges,
} from "./proposalSummary";

const ACTION_VERB = { add: "Add", update: "Update", remove: "Remove" };

/**
 * One inbox item, rendered as the active Qount Stacked Focus Deck card.
 *
 * Approving does not require expanding. The face carries the five-line
 * evidence-first anatomy: metadata, proposed change, inset evidence well,
 * rationale/flags, and footer actions. The field-by-field detail stays behind
 * the chevron.
 */
// Text and numbers are edited as text, a list of strings as one comma-separated
// line. Anything else (an object, a boolean) is shown, not edited: agents rarely
// propose one, and the server validates whatever is sent either way.
const isEditable = (value) =>
  typeof value === "string" ||
  typeof value === "number" ||
  (Array.isArray(value) && value.every((v) => typeof v === "string"));

// Sentence case, as every other label in the app: "Start date", not "start date".
const fieldName = (field) => {
  const words = humanise(field);
  return words.charAt(0).toUpperCase() + words.slice(1);
};

const shown = (value) => renderValue(value ?? "") || "(empty)";

// "Notes: Paused → Weekly call". The arrow is drawn, and read out as a word.
function Change({ from, to }) {
  return (
    <>
      <span className="text-muted-foreground">{shown(from)}</span>
      <span className="text-muted-foreground" aria-hidden="true"> → </span>
      <span className="sr-only"> becomes </span>
      {shown(to)}
    </>
  );
}

const toText = (value) => (Array.isArray(value) ? value.join(", ") : String(value ?? ""));

// The draft back into the shapes the proposal arrived in, plus any field a
// tidy added that the assistant left out.
export function fromDraft(data, draft) {
  const kept = Object.entries(data).map(([field, value]) => {
    if (!(field in draft)) return [field, value];
    const text = draft[field];
    if (Array.isArray(value)) return [field, text.split(",").map((t) => t.trim()).filter(Boolean)];
    if (typeof value === "number" && text.trim() !== "" && !Number.isNaN(Number(text))) {
      return [field, Number(text)];
    }
    return [field, text];
  });
  const added = Object.entries(draft).filter(([field, text]) => !(field in data) && String(text).trim());
  return Object.fromEntries([...kept, ...added]);
}

/**
 * What tidying a suggested entry would change: the assistant put a sentence
 * where a name goes, and filling (backend/filling.py) found the name in it.
 */
export function tidyChanges(data, target, fill) {
  const name = (target?.fields || []).find((f) => f.identifier)?.key;
  const found = fill?.values || {};
  const was = String(data?.[name] ?? "");
  if (!name || !found[name] || found[name].length >= was.length) return null;
  const changes = {};
  for (const f of target.fields) {
    const value = found[f.key];
    if (value == null || value === "") continue;
    if (f.key === name || !String(data?.[f.key] ?? "").trim()) changes[f.key] = value;
  }
  return changes;
}

// A name the length of a sentence is what an assistant writes when it means
// a note: worth asking filling about. Five words is past most real names.
const SENTENCE_WORDS = 5;

const CATEGORY_LABEL = {
  secret: "Secret",
  injection: "Prompt injection",
  pii: "PII",
  instruction_field: "Standing instruction",
};

const WARNING_BADGE_CLASS =
  "gap-1 border-warning-border bg-warning-tint text-xs font-medium text-warning-ink";

const cleanSource = (raw) => {
  if (!raw) return "";
  return formatSourceLabel(raw);
};

function originTag(row) {
  const raw = row.proposed_by || "";
  if (row.origin === "imported" || /^import:/i.test(raw)) {
    return { label: `Imported${raw ? ` · ${cleanSource(raw)}` : ""}`, variant: "clay" };
  }
  if (raw) return { label: `Suggested · ${cleanSource(raw)}`, variant: "neutral" };
  return { label: "Suggested", variant: "neutral" };
}

export default function InboxRow({
  row, packs, packData, busy, onApprove, onReject, selected = false, onSelect, onAdvance, focusProps,
  drift = null, stacked = true,
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const data = row.data || {};
  const flags = Array.isArray(row.integrity_flags) ? row.integrity_flags : [];
  const isQuarantined = row.status === "quarantined" || flags.length > 0;
  const hasSecret = flags.some((f) => f.category === "secret");
  const approveBlocked = isQuarantined && (hasSecret ? !draft : !acknowledged);
  const approve = () => {
    if (approveBlocked) return;
    const edited = draft ? fromDraft(data, draft) : undefined;
    if (isQuarantined) {
      onApprove(edited, { acknowledgeFlags: true });
    } else {
      onApprove(edited);
    }
  };
  const { lead, trail, extra } = proposalSummary(row, packs);
  const changes = updateChanges(row, packs, packData);
  const pack = row.action === "add"
    ? (packs || []).find((p) => (p.promotable || []).some((t) => t.entity === row.entity))
    : null;
  const target = pack?.promotable.find((t) => t.entity === row.entity);
  const [tidy, setTidy] = useState(null);
  const startEdit = () => {
    setDraft(
      Object.fromEntries(
        Object.entries(data).filter(([, v]) => isEditable(v)).map(([f, v]) => [f, toText(v)]),
      ),
    );
    const name = target?.fields.find((f) => f.identifier)?.key;
    if (!name || String(data[name] ?? "").trim().split(/\s+/).length < SENTENCE_WORDS) return;
    fillFields(row.id, pack.key, row.entity)
      .then((res) => setTidy(tidyChanges(data, target, res)))
      .catch(() => {
        // No offer is the form as it always was.
      });
  };
  const applyTidy = () => {
    setDraft((d) => ({ ...d, ...Object.fromEntries(Object.entries(tidy).map(([k, v]) => [k, String(v)])) }));
    setTidy(null);
  };
  const sentence = String(data[target?.fields?.find((f) => f.identifier)?.key] ?? "");
  const labelOf = (key) => target?.fields.find((f) => f.key === key)?.label || fieldName(key);
  const extras = draft ? Object.keys(draft).filter((k) => !(k in data)) : [];
  const tag = originTag(row);
  const confidencePct =
    typeof row.confidence === "number"
      ? Math.max(8, Math.min(100, Math.round(row.confidence * 100)))
      : 50;

  useEffect(() => {
    if (draft && selected) onSelect?.(false);
  }, [draft, selected, onSelect]);

  const onKeyDown = (e) => {
    if (e.target !== e.currentTarget || e.metaKey || e.ctrlKey || e.altKey) return;
    const run = {
      a: () => !busy && !approveBlocked && (onAdvance?.(), approve()),
      r: () => !busy && (onAdvance?.(), onReject()),
      e: () => { setOpen(true); if (!draft) startEdit(); },
      Enter: () => setOpen((v) => !v),
    }[e.key];
    if (run) {
      e.preventDefault();
      run();
    }
  };

  return (
    <FocusDeckCard
      {...focusProps}
      role="group"
      aria-label={`${ACTION_VERB[row.action] || row.action} ${lead}`}
      data-selectable={!draft}
      onKeyDown={onKeyDown}
      severity={hasSecret ? "secret" : isQuarantined ? "standing" : "default"}
      stacked={stacked && !isQuarantined}
      className={`${FOCUS_RING} rounded-lg`}
      cardClassName={`p-4 sm:p-[18px] ${isQuarantined ? (hasSecret ? "bg-destructive-tint" : "bg-warning-tint") : ""}`}
    >
      <div className="flex items-start gap-2.5">
        {onSelect && (
          <Checkbox
            checked={selected}
            disabled={!!draft}
            onCheckedChange={(v) => onSelect(v === true)}
            aria-label={`Select ${lead}`}
            className="tap-target mt-0.5"
          />
        )}
        <div className="min-w-0 flex-1 space-y-1">
          <p className="text-xs leading-[1.3] text-muted-foreground">
            <span className="font-medium text-foreground">
              {ACTION_VERB[row.action] || row.action}
            </span>
            {" · "}
            {entityPlace(row.entity, packs)}
            {row.proposed_by && <>{" · "}from {cleanSource(row.proposed_by)}</>}
          </p>
          <h3 className="break-words text-[15px] font-semibold leading-[1.3] tracking-[-0.015em] text-foreground [overflow-wrap:anywhere]">
            {lead}
            {trail && !changes && (
              <>
                <span className="font-normal text-muted-foreground"> → </span>
                {trail}
              </>
            )}
            {extra > 0 && !changes && (
              <span className="ml-2 text-xs font-normal text-muted-foreground">+{extra} more</span>
            )}
          </h3>
          {changes?.length === 0 && (
            <p className="text-sm text-muted-foreground">Matches what is already there.</p>
          )}
        </div>
      </div>

      {/* 3px monochrome progress meter with 2px radius */}
      <div
        aria-hidden="true"
        className="mt-3 h-[3px] w-full overflow-hidden rounded-[var(--r-meter)] bg-[var(--meter-track)]"
      >
        <div
          className="h-full rounded-[var(--r-meter)] bg-[var(--meter-fill)]"
          style={{ width: `${confidencePct}%` }}
        />
      </div>

      {drift && (
        <div
          role="status"
          data-slot="drift-warning"
          className="mt-3 flex items-start gap-2 rounded-[var(--r-inset)] border border-warning-border bg-warning-tint px-2.5 py-2 text-xs font-medium leading-[1.35] text-warning-ink"
        >
          <WarningIcon size={14} weight="regular" className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>
            Live entry was edited {formatInstant(drift.changedAt, { time: true })} after this
            suggestion was created. Review the latest values before approving.
          </span>
        </div>
      )}

      <div
        data-slot="deck-evidence"
        className="mt-3 space-y-2 rounded-[var(--r-inset)] bg-secondary px-3.5 py-3 shadow-[inset_0_0_0_1px_var(--border)]"
      >
        {changes?.length > 0 && (
          <p className="break-words font-mono text-xs leading-[1.4] [overflow-wrap:anywhere]">
            <span className="text-muted-foreground">{fieldName(changes[0].field)}: </span>
            <Change {...changes[0]} />
            {changes.length > 1 && (
              <span className="ml-2 text-muted-foreground">+{changes.length - 1} more</span>
            )}
          </p>
        )}
        {row.evidence && (
          <p className={`break-words [overflow-wrap:anywhere] text-[12.5px] italic leading-[1.4] text-muted-foreground ${open ? "" : "line-clamp-3"}`}>
            “{row.evidence}”
          </p>
        )}
        {row.rationale && (
          <p className="break-words [overflow-wrap:anywhere] border-t border-border pt-2 text-[12.5px] leading-[1.4] text-muted-foreground">
            {row.rationale}
          </p>
        )}
      </div>

      {flags.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-2">
          {flags.map((f, idx) => (
            <Badge
              key={`${f.category}-${f.rule}-${f.field}-${idx}`}
              variant={f.category === "secret" ? "destructive" : "warning"}
              mark
              className={f.category === "secret" ? "gap-1 text-xs font-medium" : WARNING_BADGE_CLASS}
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

      {isQuarantined && hasSecret && !draft && (
        <div
          role="alert"
          className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-[var(--r-inset)] border border-destructive-border bg-destructive-tint px-2.5 py-1.5 text-xs text-destructive-ink"
        >
          <span className="font-medium">
            Secret detected — edit and remove the secret before approving.
          </span>
          <Button
            type="button"
            variant="link"
            size="sm"
            className="h-auto p-0 text-xs font-semibold text-destructive-ink underline underline-offset-4 coarse:min-h-0 coarse:min-w-0"
            onClick={() => {
              setOpen(true);
              startEdit();
            }}
          >
            Edit to remove secret
          </Button>
        </div>
      )}
      {isQuarantined && !hasSecret && (
        <div className="mt-2 flex items-center gap-2 rounded-[var(--r-inset)] border border-warning-border bg-warning-tint px-2.5 py-1.5">
          <Checkbox
            id={`ack-${row.id}`}
            className="tap-target"
            checked={acknowledged}
            onCheckedChange={(v) => setAcknowledged(v === true)}
          />
          <Label htmlFor={`ack-${row.id}`} className="text-xs font-medium text-foreground">
            I reviewed this warning — approve anyway
          </Label>
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <Badge variant={tag.variant} mark className="shrink-0">
          {tag.label}
        </Badge>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="sm" variant="ghost" disabled={busy || approveBlocked} onClick={approve} data-guide="approve"
            className="text-emerald-700 hover:bg-success/10 hover:text-emerald-700 dark:text-emerald-300 dark:hover:text-emerald-300"
            aria-label={`Approve ${lead}`}
          >
            <CheckIcon size={15} weight="regular" className="h-4 w-4 shrink-0" aria-hidden="true" />
            Approve
          </Button>
          <Button
            size="sm" variant="ghost" disabled={busy} onClick={onReject} data-guide="reject"
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            aria-label={`Reject ${lead}`}
          >
            <XIcon size={15} weight="regular" className="h-4 w-4 shrink-0" aria-hidden="true" />
            Reject
          </Button>
          <Button
            size="sm" variant="ghost" onClick={() => setOpen((v) => !v)}
            aria-expanded={open} aria-label={`Details for ${lead}`}
          >
            <CaretDownIcon
              size={15}
              weight="regular"
              className={`h-4 w-4 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
              aria-hidden="true"
            />
          </Button>
        </div>
      </div>

      {open && (
        <div className="mt-3 space-y-3 border-t border-border pt-3">
          {row.seen_count > 1 && (
            <p className="text-xs text-muted-foreground">seen {row.seen_count}×</p>
          )}
          {draft ? (
            <div className="space-y-3">
              {tidy && Object.keys(tidy).length > 0 && (
                <div role="status" className="space-y-2 rounded-[var(--r-inset)] bg-secondary p-3 text-sm">
                  <p>
                    This reads like a note in the {labelOf(target.fields.find((f) => f.identifier).key).toLowerCase()} field.
                    Tidy it to{" "}
                    {Object.entries(tidy).map(([k, v], i, all) => (
                      <Fragment key={k}>
                        {i > 0 && (i === all.length - 1 ? " and " : ", ")}
                        {String(v) === String(data[k] ?? "") || String(v) === sentence
                          ? <>the sentence in {labelOf(k)}</>
                          : <>{labelOf(k)} <span className="font-medium">“{String(v).replace(/_/g, " ")}”</span></>}
                      </Fragment>
                    ))}
                    ?
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" onClick={applyTidy}>Tidy</Button>
                    <Button size="sm" variant="ghost" onClick={() => setTidy(null)}>Keep as written</Button>
                  </div>
                </div>
              )}
              {Object.entries(data).map(([field, value]) =>
                isEditable(value) ? (
                  <div key={field} className="space-y-1.5">
                    <Label htmlFor={`edit-${row.id}-${field}`}>{fieldName(field)}</Label>
                    <Input
                      id={`edit-${row.id}-${field}`}
                      value={draft[field]}
                      onChange={(e) => setDraft({ ...draft, [field]: e.target.value })}
                    />
                    {changes?.some((c) => c.field === field) && (
                      <p className="text-xs text-muted-foreground">
                        Now: {shown(changes.find((c) => c.field === field).from)}
                      </p>
                    )}
                  </div>
                ) : (
                  <p key={field} className="text-sm">
                    <span className="text-muted-foreground">{fieldName(field)}</span>{" "}
                    {renderValue(value)}
                  </p>
                ),
              )}
              {extras.map((field) => (
                <div key={field} className="space-y-1.5">
                  <Label htmlFor={`edit-${row.id}-${field}`}>{labelOf(field)}</Label>
                  <Input
                    id={`edit-${row.id}-${field}`}
                    value={draft[field]}
                    onChange={(e) => setDraft({ ...draft, [field]: e.target.value })}
                  />
                </div>
              ))}
            </div>
          ) : (
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm">
              {Object.entries(data).map(([field, value]) => {
                const change = changes?.find((c) => c.field === field);
                return (
                  <Fragment key={field}>
                    <dt className="shrink-0 text-muted-foreground">{fieldName(field)}</dt>
                    <dd className="min-w-0 break-words [overflow-wrap:anywhere]">
                      {change ? <Change {...change} /> : renderValue(value)}
                    </dd>
                  </Fragment>
                );
              })}
            </dl>
          )}
          <div className="flex flex-wrap gap-2">
            {draft ? (
              <>
                <Button size="sm" disabled={busy || (isQuarantined && !hasSecret && !acknowledged)} onClick={approve}>
                  Approve with changes
                </Button>
                <Button size="sm" variant="ghost" onClick={() => { setDraft(null); setTidy(null); }}>
                  Discard changes
                </Button>
              </>
            ) : (
              <Button size="sm" variant="outline" onClick={startEdit}>
                Edit before approving
              </Button>
            )}
          </div>
        </div>
      )}
    </FocusDeckCard>
  );
}
