import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowsLeftRightIcon, WarningIcon } from "@phosphor-icons/react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { getCuratorPreview, promoteProposal, rejectProposal } from "@/lib/api";

const FIELD_STYLE = {
  borderColor: "var(--field-border, var(--input))",
  backgroundColor: "var(--field-bg, var(--background))",
  color: "var(--field-text, var(--foreground))",
};
const FIELD_ERROR_STYLE = {
  borderColor: "var(--field-border-error, var(--destructive))",
  backgroundColor: "var(--field-bg, var(--background))",
  color: "var(--field-text, var(--foreground))",
};
const FIELD_CLASS =
  "rounded-[var(--field-radius,var(--r-btn))] focus-visible:outline-[color:var(--field-border-focus,var(--ring))]";

const CATEGORY_LABEL = {
  secret: "Secret",
  injection: "Prompt injection",
  pii: "PII",
  instruction_field: "Standing instruction",
};

const num = (value) => Number(value || 0).toLocaleString("en-US");

function humanize(key) {
  return String(key || "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function cloneValues(values) {
  return JSON.parse(JSON.stringify(values || {}));
}

function fallbackFields(suggested) {
  return Object.entries(suggested || {}).map(([key, value]) => ({
    key,
    label: humanize(key),
    type: Array.isArray(value)
      ? "strings"
      : key === "details" || (typeof value === "string" && value.length > 160)
        ? "longtext"
        : "text",
    required: false,
  }));
}

function flagFieldKey(flag) {
  const raw = String(flag?.field || "");
  return raw.replace(/^data\./, "").replace(/\[\d+\].*$/, "").split(".")[0];
}

function titleForPreview(preview) {
  const section = preview?.target?.section_title || preview?.target?.section || "your persona";
  switch (preview?.promote_mode) {
    case "edit_entity":
      if (preview?.check === "field_hygiene" && preview?.subkind === "overlong_field") {
        return `Trim entry in ${section}`;
      }
      if (preview?.check === "field_hygiene" && preview?.subkind === "blank_title") {
        return `Add title in ${section}`;
      }
      if (preview?.check === "passed_target_dates") {
        return `Update status in ${section}`;
      }
      return `Edit entry in ${section}`;
    case "unlink_entity":
      return `Remove broken link in ${section}`;
    case "keep_or_edit":
      return `Review stale entry in ${section}`;
    case "merge_or_link":
      return `Merge or link duplicate in ${section}`;
    default:
      return `Review curator finding in ${section}`;
  }
}

function primaryLabelFor(preview) {
  if (preview?.stale_finding) return "Dismiss finding";
  switch (preview?.promote_mode) {
    case "unlink_entity":
      return "Remove link";
    case "merge_or_link":
      return "Merge entries";
    default:
      return "Apply edit";
  }
}

export default function CuratorPromoteDialog({
  open,
  proposal: proposalProp,
  row,
  promoting,
  onClose,
  onCancel,
  onResolved,
  onApplied,
  sectionTitles = {},
}) {
  const proposal = proposalProp || row || promoting || null;
  const closeDialog = onClose || onCancel;
  const isOpen = open ?? Boolean(proposal);
  const proposalId = proposal?.id;
  const evidenceId = useId();

  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [values, setValues] = useState({});
  const [initialValues, setInitialValues] = useState({});
  const [showEvidence, setShowEvidence] = useState(false);
  const [showCurrent, setShowCurrent] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [serverFlags, setServerFlags] = useState([]);
  const [needsAck, setNeedsAck] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [swapped, setSwapped] = useState(false);
  const [initialPrimaryId, setInitialPrimaryId] = useState("");
  const [refreshingPrimary, setRefreshingPrimary] = useState(false);
  const previewSeqRef = useRef(0);

  useEffect(() => {
    if (!isOpen || !proposalId) {
      previewSeqRef.current += 1;
      return undefined;
    }
    const seq = ++previewSeqRef.current;
    setPreview(null);
    setLoading(true);
    setError(null);
    setShowEvidence(false);
    setShowCurrent(false);
    setAcknowledged(false);
    setServerFlags([]);
    setNeedsAck(false);
    setSwapped(false);
    setInitialPrimaryId("");
    setRefreshingPrimary(false);
    getCuratorPreview(proposalId)
      .then((data) => {
        if (previewSeqRef.current !== seq) return;
        setPreview(data);
        setInitialPrimaryId(
          data?.target?.entity_id || data?.target?.id || data?.target?.entity || "",
        );
        const next = cloneValues(data?.suggested_values || {});
        setValues(next);
        setInitialValues(cloneValues(next));
      })
      .catch((err) => {
        if (previewSeqRef.current !== seq) return;
        setError(err?.detail || err?.message || "Could not prepare the curator preview.");
      })
      .finally(() => {
        if (previewSeqRef.current !== seq) return;
        setLoading(false);
      });
    return () => {
      previewSeqRef.current += 1;
    };
  }, [isOpen, proposalId]);

  const fields = useMemo(() => {
    if (!preview) return [];
    if (Array.isArray(preview.fields) && preview.fields.length > 0) return preview.fields;
    return fallbackFields(preview.suggested_values);
  }, [preview]);

  const allFlags = useMemo(() => {
    const seen = new Set();
    const out = [];
    for (const flag of [...(preview?.integrity_flags || []), ...serverFlags]) {
      if (!flag || typeof flag !== "object") continue;
      const key = `${flag.category}|${flag.rule}|${flag.field}|${flag.severity}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(flag);
    }
    return out;
  }, [preview, serverFlags]);

  if (!proposal) return null;

  const stale = Boolean(preview?.stale_finding);
  const hasSecret = allFlags.some((f) => f.category === "secret");
  const nonSecretFlags = allFlags.filter((f) => f.category !== "secret");
  const requiresAck =
    Boolean(preview?.requires_acknowledgement) || needsAck || nonSecretFlags.length > 0;
  const edited = JSON.stringify(values) !== JSON.stringify(initialValues);
  const invalidKeys = new Set(
    allFlags
      .filter((f) => f.category === "secret")
      .map(flagFieldKey)
      .filter(Boolean),
  );
  const secretField = Array.from(invalidKeys)[0];

  const sectionTitle =
    preview?.target?.section_title ||
    sectionTitles[preview?.target?.section] ||
    preview?.target?.section ||
    "your persona";
  const title = preview ? titleForPreview(preview) : "Curator finding";
  const primaryMode =
    preview?.promote_mode === "keep_or_edit"
      ? "edit_entity"
      : preview?.promote_mode || "edit_entity";
  const primaryLabel = preview ? primaryLabelFor(preview) : "Apply edit";

  const targetId =
    preview?.target?.entity_id || preview?.target?.id || preview?.target?.entity || "";
  const secondaryId =
    preview?.secondary?.entity_id ||
    preview?.secondary?.id ||
    preview?.secondary?.entity ||
    "";
  const primaryTarget = swapped
    ? preview?.secondary || preview?.target
    : preview?.target || preview?.secondary;
  const secondaryTarget = swapped
    ? preview?.target || preview?.secondary
    : preview?.secondary || preview?.target;
  const effectivePrimaryId = swapped ? secondaryId : targetId;
  const effectiveSecondaryId = swapped ? targetId : secondaryId;
  const primaryIsSwapped = Boolean(
    initialPrimaryId && effectivePrimaryId && effectivePrimaryId !== initialPrimaryId,
  );

  const setFieldValue = (key, value) => {
    setValues((current) => ({ ...current, [key]: value }));
  };

  function buildData() {
    const out = {};
    for (const field of fields) {
      if (!(field.key in values)) continue;
      const val = values[field.key];
      if (field.type === "strings") {
        const lines = Array.isArray(val) ? val : String(val ?? "").split("\n");
        out[field.key] = lines.map((line) => String(line).trim()).filter(Boolean);
      } else if (field.type === "list") {
        out[field.key] = Array.isArray(val) ? val : val;
      } else {
        out[field.key] = val == null ? "" : val;
      }
    }
    return out;
  }

  async function applyMode(mode) {
    if (submitting || refreshingPrimary || !preview || stale) return;
    setSubmitting(true);
    setError(null);
    try {
      const payload = { mode };
      if (mode === "edit_entity") {
        payload.data = buildData();
      } else if (mode === "merge_entities" && (!swapped || edited)) {
        payload.data = buildData();
      }
      if (preview.promote_mode === "merge_or_link") {
        payload.entity_id = effectivePrimaryId;
        payload.secondary_entity_id = effectiveSecondaryId;
      } else if (targetId) {
        payload.entity_id = targetId;
      }
      if (acknowledged) payload.acknowledge_flags = true;
      const result = await promoteProposal(proposal.id, payload);
      const resolved = {
        ...(result || {}),
        id: proposal.id,
        status: result?.status || "promoted",
        mode,
      };
      onResolved?.(resolved);
      onApplied?.(resolved);
      closeDialog?.();
    } catch (err) {
      if (err?.status === 422 || err?.code === "secret_must_be_removed") {
        setServerFlags(Array.isArray(err?.flags) ? err.flags : []);
        setInitialValues(cloneValues(values));
        setError(null);
      } else if (
        err?.status === 409 ||
        err?.code === "quarantine_requires_acknowledgement"
      ) {
        setServerFlags(Array.isArray(err?.flags) ? err.flags : []);
        setNeedsAck(true);
        setError("Review and acknowledge the warning before applying.");
      } else if (err?.status === 403) {
        setError(err?.message || "Sign in to MyGist in a browser to release this item.");
      } else {
        setError(err?.detail || err?.message || "That did not go through. The finding is still in the queue.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function dismissFinding() {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await rejectProposal(proposal.id);
      const resolved = {
        ...(result || {}),
        id: proposal.id,
        status: "rejected",
        section: null,
      };
      onResolved?.(resolved);
      onApplied?.(resolved);
      closeDialog?.();
    } catch (err) {
      setError(err?.detail || err?.message || "Could not dismiss the finding.");
    } finally {
      setSubmitting(false);
    }
  }

  async function swapPrimary() {
    if (!preview || !targetId || !secondaryId || refreshingPrimary || submitting) return;
    const currentPrimary = effectivePrimaryId || targetId;
    const nextPrimary = currentPrimary === targetId ? secondaryId : targetId;
    const prevSwapped = swapped;
    const nextSwappedLocally = nextPrimary === secondaryId;
    const seq = ++previewSeqRef.current;
    setSwapped(nextSwappedLocally);
    setRefreshingPrimary(true);
    setError(null);
    try {
      const data = await getCuratorPreview(proposal.id, {
        primaryEntityId: nextPrimary,
      });
      if (previewSeqRef.current !== seq) return;
      if (data) {
        setPreview(data);
        const next = cloneValues(data?.suggested_values || {});
        setValues(next);
        setInitialValues(cloneValues(next));
        setServerFlags([]);
        setNeedsAck(false);
        setAcknowledged(false);
        const returnedPrimary =
          data?.target?.entity_id || data?.target?.id || data?.target?.entity || "";
        setSwapped(returnedPrimary === nextPrimary ? false : nextSwappedLocally);
      }
    } catch (err) {
      if (previewSeqRef.current !== seq) return;
      setSwapped(prevSwapped);
      setError(err?.detail || err?.message || "Could not refresh the merged draft.");
    } finally {
      if (previewSeqRef.current === seq) {
        setRefreshingPrimary(false);
      }
    }
  }

  const primaryDisabled =
    submitting ||
    loading ||
    refreshingPrimary ||
    !preview ||
    (requiresAck && !acknowledged) ||
    (hasSecret && !edited);

  const renderField = (field) => {
    const id = `curator-field-${field.key}`;
    const value = values[field.key];
    const invalid = invalidKeys.has(field.key);
    const style = invalid ? FIELD_ERROR_STYLE : FIELD_STYLE;
    const label = field.label || humanize(field.key);
    if (field.type === "enum") {
      const options = field.values?.length
        ? field.values
        : ["active", "achieved", "paused", "dropped"];
      return (
        <div key={field.key} className="space-y-1.5">
          <Label htmlFor={id}>{label}</Label>
          <select
            id={id}
            value={value ?? ""}
            aria-invalid={invalid || undefined}
            className={`h-[34px] w-full border px-3 text-sm max-md:h-11 max-md:text-base focus-visible:outline-2 focus-visible:outline-offset-2 ${FIELD_CLASS}`}
            style={style}
            onChange={(e) => setFieldValue(field.key, e.target.value)}
          >
            {options.map((opt) => (
              <option key={opt} value={opt}>
                {humanize(opt)}
              </option>
            ))}
          </select>
          {invalid && (
            <p className="text-xs text-destructive-ink">Remove the secret value from this field.</p>
          )}
        </div>
      );
    }
    if (field.type === "strings") {
      const raw = Array.isArray(value) ? value.join("\n") : String(value ?? "");
      return (
        <div key={field.key} className="space-y-1.5">
          <Label htmlFor={id}>{label}</Label>
          <Textarea
            id={id}
            rows={3}
            value={raw}
            aria-invalid={invalid || undefined}
            placeholder="One item per line"
            className={FIELD_CLASS}
            style={style}
            onChange={(e) => setFieldValue(field.key, e.target.value.split("\n"))}
          />
          <p className="text-[11.5px] text-muted-foreground">One item per line</p>
        </div>
      );
    }
    if (field.type === "longtext") {
      const text = typeof value === "string" ? value : String(value ?? "");
      const recommended = field.recommended_max_chars ?? (field.key === "details" ? 2000 : null);
      const displayTarget = recommended === 2000 ? 1800 : recommended;
      const overRecommended = recommended != null && text.length > recommended;
      return (
        <div key={field.key} className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor={id}>{label}</Label>
            {recommended != null && (
              <span
                className={`text-[11.5px] tabular-nums ${
                  overRecommended ? "text-clay-ink" : "text-verdigris-ink"
                }`}
                data-slot="char-counter"
              >
                {num(text.length)} / {num(displayTarget)} recommended
              </span>
            )}
          </div>
          <Textarea
            id={id}
            rows={6}
            value={text}
            aria-invalid={invalid || undefined}
            className={`min-h-[120px] ${FIELD_CLASS}`}
            style={style}
            onChange={(e) => setFieldValue(field.key, e.target.value)}
          />
          {invalid && (
            <p className="text-xs text-destructive-ink">Remove the secret value from this field.</p>
          )}
        </div>
      );
    }
    if (field.type === "date") {
      return (
        <div key={field.key} className="space-y-1.5">
          <Label htmlFor={id}>{label}</Label>
          <Input
            id={id}
            type="date"
            value={value ?? ""}
            aria-invalid={invalid || undefined}
            className={`min-h-[34px] max-md:min-h-[44px] [color-scheme:light] dark:[color-scheme:dark] ${FIELD_CLASS}`}
            style={style}
            onChange={(e) => setFieldValue(field.key, e.target.value)}
          />
        </div>
      );
    }
    if (field.type === "list") {
      return (
        <div key={field.key} className="space-y-1.5">
          <Label htmlFor={id}>{label}</Label>
          <pre
            id={id}
            className="max-h-[140px] overflow-auto rounded-md border border-border bg-secondary px-3 py-2 text-xs"
          >
            {JSON.stringify(value ?? [], null, 2)}
          </pre>
        </div>
      );
    }
    return (
      <div key={field.key} className="space-y-1.5">
        <Label htmlFor={id}>{label}</Label>
        <Input
          id={id}
          value={value ?? ""}
          aria-invalid={invalid || undefined}
          className={`min-h-[34px] max-md:min-h-[44px] ${FIELD_CLASS}`}
          style={style}
          onChange={(e) => setFieldValue(field.key, e.target.value)}
        />
        {invalid && (
          <p className="text-xs text-destructive-ink">Remove the secret value from this field.</p>
        )}
      </div>
    );
  };

  const shortValue = (value) => {
    const text = String(value ?? "").replace(/\s+/g, " ").trim();
    if (!text) return "(empty)";
    return text.length > 60 ? `${text.slice(0, 59).trimEnd()}…` : text;
  };
  const diffEntries = preview?.diff || [];
  const activeStringLength = (diff) => {
    if (diff.field in values && typeof values[diff.field] === "string") {
      return values[diff.field].length;
    }
    return Number(diff.after_chars ?? String(diff.after ?? "").length);
  };
  const isOverlongDiff = (diff) => {
    if (
      typeof diff?.before !== "string" ||
      typeof diff?.after !== "string" ||
      diff.recommended_max_chars == null
    ) {
      return false;
    }
    const beforeChars = Number(diff.before_chars ?? diff.before.length);
    const afterChars = activeStringLength(diff);
    return (
      preview?.subkind === "overlong_field" ||
      beforeChars > diff.recommended_max_chars ||
      afterChars > diff.recommended_max_chars
    );
  };
  const stringDiff = diffEntries.find(isOverlongDiff);
  const relatedDiff = diffEntries.find((d) => d.field === "related");
  const relatedBefore = Array.isArray(relatedDiff?.before) ? relatedDiff.before : [];
  const relatedAfterIds = new Set(
    (Array.isArray(relatedDiff?.after) ? relatedDiff.after : []).map((item) =>
      typeof item === "string" ? item : item?.id,
    ),
  );

  return (
    <Dialog open={Boolean(isOpen)} onOpenChange={(o) => !o && !submitting && closeDialog?.()}>
      <DialogContent
        data-slot="curator-promote-dialog"
        className="max-w-[660px] gap-0 overflow-y-auto p-6 max-md:inset-x-0 max-md:bottom-0 max-md:top-auto max-md:max-h-[92dvh] max-md:w-full max-md:max-w-none max-md:translate-x-0 max-md:translate-y-0 max-md:rounded-b-none max-md:rounded-t-[var(--r-card)]"
      >
        <DialogHeader className="pr-8">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription asChild>
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
              <span>
                {sectionTitle}
                {(preview?.target?.entity_id || preview?.target?.id)
                  ? ` · ${preview.target.entity_id || preview.target.id}`
                  : ""}
                {preview?.target?.title ? ` · ${preview.target.title}` : ""}
              </span>
              {preview?.evidence?.check_label && (
                <span className="inline-flex items-center rounded-sm border border-border bg-secondary px-1.5 py-0.5 text-[11px] font-medium text-foreground">
                  {preview.evidence.check_label}
                </span>
              )}
            </div>
          </DialogDescription>
        </DialogHeader>

        {loading && (
          <div className="space-y-3 py-6" data-slot="curator-loading">
            <div
              role="progressbar"
              aria-label="Preparing curator preview"
              className="h-[2px] w-full overflow-hidden rounded-sm bg-secondary"
            >
              <div className="h-[2px] w-1/3 bg-primary motion-reduce:w-full motion-reduce:transition-none" />
            </div>
            <p className="text-sm text-muted-foreground">Preparing structured preview…</p>
          </div>
        )}

        {!loading && !preview && error && (
          <div role="alert" className="my-4 rounded-md border border-destructive-border bg-destructive-tint p-3 text-sm text-destructive-ink">
            {error}
          </div>
        )}

        {!loading && preview && (
          <div className="space-y-4 py-4">
            {/* Collapsed evidence / source observation strip */}
            <div className="rounded-md border border-border bg-secondary px-3 py-2.5" data-slot="evidence-strip">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-medium text-muted-foreground">
                  {preview.evidence?.check_label || "Curator observation"}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  aria-expanded={showEvidence}
                  aria-controls={evidenceId}
                  onClick={() => setShowEvidence((v) => !v)}
                  className="shrink-0 text-primary"
                >
                  View full observation
                </Button>
              </div>
              {!showEvidence ? (
                <p className="mt-1 line-clamp-2 text-[12.5px] italic leading-[1.4] text-muted-foreground">
                  {preview.evidence?.text}
                </p>
              ) : (
                <div
                  id={evidenceId}
                  className="mt-2 max-h-[160px] space-y-2 overflow-y-auto rounded-sm border border-border bg-background px-2.5 py-2 text-[12.5px] leading-[1.4] text-muted-foreground"
                >
                  <p className="italic">{preview.evidence?.text}</p>
                  {preview.evidence?.rationale && (
                    <p className="border-t border-border pt-2">{preview.evidence.rationale}</p>
                  )}
                </div>
              )}
            </div>

            {stale ? (
              <div
                data-slot="curator-stale"
                className="space-y-1.5 rounded-md border border-warning-border bg-warning-tint px-3.5 py-3 text-sm text-warning-ink"
              >
                <p className="font-medium">This finding is out of date.</p>
                <p className="text-[13px] leading-[1.4]">
                  {preview.stale_reason || "This entry changed since Curator ran."}
                </p>
              </div>
            ) : (
              <>
                {/* Integrity Guard branches */}
                {hasSecret && (
                  <div
                    role="alert"
                    data-slot="secret-block"
                    className="space-y-2 rounded-md border border-destructive-border bg-destructive-tint px-3.5 py-3 text-sm text-destructive-ink"
                  >
                    <div className="flex items-start gap-2">
                      <WarningIcon size={16} weight="regular" className="mt-0.5 shrink-0" aria-hidden="true" />
                      <p className="font-medium">
                        Secret detected in {secretField || "this entry"} — remove the secret
                        value below before applying.
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {allFlags
                        .filter((f) => f.category === "secret")
                        .map((f, i) => (
                          <span
                            key={`${f.category}-${f.rule}-${f.field}-${i}`}
                            className="inline-flex items-center rounded-sm border border-destructive-border bg-background px-1.5 py-0.5 text-[11px] font-medium text-destructive-ink"
                          >
                            {CATEGORY_LABEL[f.category] || f.category}
                            {f.field ? ` · ${f.field}` : ""}
                          </span>
                        ))}
                    </div>
                  </div>
                )}

                {requiresAck && !hasSecret && (
                  <div
                    data-slot="quarantine-ack"
                    className="space-y-2 rounded-md border border-warning-border bg-warning-tint px-3 py-2.5 text-xs text-warning-ink"
                  >
                    <div className="flex flex-wrap gap-1.5">
                      {nonSecretFlags.map((f, i) => (
                        <span
                          key={`${f.category}-${f.rule}-${f.field}-${i}`}
                          className="inline-flex items-center gap-1 rounded-sm border border-warning-border bg-background px-1.5 py-0.5 text-[11px] font-medium"
                        >
                          <WarningIcon size={11} weight="regular" aria-hidden="true" />
                          {CATEGORY_LABEL[f.category] || f.category}
                          {f.field ? ` · ${f.field}` : ""}
                        </span>
                      ))}
                    </div>
                    <label
                      htmlFor={`curator-ack-${proposal.id}`}
                      className="flex min-h-[44px] cursor-pointer items-center gap-2.5 text-[13px] font-medium text-foreground"
                    >
                      <Checkbox
                        id={`curator-ack-${proposal.id}`}
                        aria-label="I reviewed this warning — apply anyway"
                        className="tap-target"
                        checked={acknowledged}
                        onCheckedChange={(v) => setAcknowledged(v === true)}
                      />
                      I reviewed this warning — apply anyway
                    </label>
                  </div>
                )}

                {/* Diff summary strip */}
                {diffEntries.length > 0 && (
                  <div className="flex flex-wrap gap-2" data-slot="diff-summary">
                    {diffEntries.map((diff) => {
                      const diffLabel = diff.label || humanize(diff.field);
                      if (isOverlongDiff(diff)) {
                        const afterChars = activeStringLength(diff);
                        const beforeChars = Number(
                          diff.before_chars ?? diff.before.length,
                        );
                        const recommended = diff.recommended_max_chars;
                        const target = recommended === 2000 ? 1800 : recommended;
                        const underTarget = afterChars <= target;
                        const overRecommended = afterChars > recommended;
                        return (
                          <span
                            key={diff.field}
                            className={`inline-flex items-center rounded-sm border px-2 py-0.5 text-[11.5px] font-medium tabular-nums ${
                              overRecommended
                                ? "border-clay-border bg-clay-tint text-clay-ink"
                                : "border-verdigris-border bg-verdigris-tint text-verdigris-ink"
                            }`}
                          >
                            {num(beforeChars)} → {num(afterChars)} chars ·{" "}
                            {underTarget
                              ? `under ${num(target)} limit`
                              : overRecommended
                                ? `over ${num(recommended)} recommended`
                                : `under ${num(recommended)} limit`}
                          </span>
                        );
                      }
                      if (typeof diff.before === "string" && typeof diff.after === "string") {
                        const afterVal =
                          diff.field in values && typeof values[diff.field] === "string"
                            ? values[diff.field]
                            : diff.after;
                        return (
                          <span
                            key={diff.field}
                            className="inline-flex max-w-full items-center gap-1 rounded-sm border border-border bg-secondary px-2 py-0.5 text-[11.5px] font-medium text-foreground"
                            data-slot="diff-value"
                          >
                            <span className="shrink-0">{diffLabel}:</span>{" "}
                            <span className="truncate">{shortValue(diff.before)}</span>{" "}
                            <span aria-hidden="true">→</span>{" "}
                            <span className="truncate">{shortValue(afterVal)}</span>
                          </span>
                        );
                      }
                      if (diff.field === "related") {
                        return (
                          <span
                            key={diff.field}
                            className="inline-flex items-center rounded-sm border border-verdigris-border bg-verdigris-tint px-2 py-0.5 text-[11.5px] font-medium text-verdigris-ink"
                          >
                            {diff.label || "Related"} link updated
                          </span>
                        );
                      }
                      return (
                        <span
                          key={diff.field}
                          className="inline-flex items-center rounded-sm border border-border bg-secondary px-2 py-0.5 text-[11.5px] font-medium text-foreground"
                        >
                          {diff.label || humanize(diff.field)} updated
                        </span>
                      );
                    })}
                  </div>
                )}

                {stringDiff && (
                  <div className="space-y-1.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      aria-expanded={showCurrent}
                      onClick={() => setShowCurrent((v) => !v)}
                      className="px-0 text-muted-foreground"
                    >
                      Current field ({num(stringDiff.before_chars ?? stringDiff.before.length)} chars)
                    </Button>
                    {showCurrent && (
                      <div className="max-h-[160px] overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-border bg-secondary px-3 py-2 text-[12.5px] leading-[1.45] text-muted-foreground">
                        {stringDiff.before}
                      </div>
                    )}
                  </div>
                )}

                {preview.promote_mode === "unlink_entity" ? (
                  <div className="space-y-2 rounded-md border border-border bg-card px-3.5 py-3" data-slot="unlink-preview">
                    <p className="text-sm font-medium text-foreground">
                      {primaryTarget?.title || preview.target?.title}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {relatedBefore.map((link) => {
                        const id = typeof link === "string" ? link : link?.id;
                        const removed = !relatedAfterIds.has(id);
                        return (
                          <span
                            key={String(id)}
                            className={`inline-flex items-center rounded-sm border px-2 py-0.5 font-mono text-[11.5px] ${
                              removed
                                ? "border-clay-border bg-clay-tint text-clay-ink line-through"
                                : "border-border bg-secondary text-foreground"
                            }`}
                          >
                            {removed ? `- ${id}` : id}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <>
                    {preview.promote_mode === "merge_or_link" && (
                      <div className="space-y-2" data-slot="duplicate-comparison">
                        <div className="grid gap-2 sm:grid-cols-2">
                          {[primaryTarget, secondaryTarget].filter(Boolean).map((entry, idx) => (
                            <div
                              key={`${entry?.entity_id || entry?.id || idx}`}
                              className="rounded-md border border-border bg-secondary px-3 py-2"
                            >
                              <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                                {idx === 0 ? "Primary" : "Secondary"}
                              </p>
                              <p className="line-clamp-2 text-[13px] font-medium text-foreground">
                                {entry?.title || entry?.entity_id || entry?.id}
                              </p>
                              <p className="font-mono text-[11px] text-muted-foreground">
                                {entry?.entity_id || entry?.id}
                              </p>
                            </div>
                          ))}
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={swapPrimary}
                          disabled={refreshingPrimary || submitting}
                          aria-pressed={primaryIsSwapped}
                          aria-busy={refreshingPrimary || undefined}
                        >
                          <ArrowsLeftRightIcon size={14} weight="regular" aria-hidden="true" />
                          Swap primary
                        </Button>
                      </div>
                    )}
                    <div className="space-y-3">{fields.map(renderField)}</div>
                  </>
                )}

                {error && (
                  <p role="alert" className="text-sm text-destructive-ink">
                    {error}
                  </p>
                )}
              </>
            )}
          </div>
        )}

        <DialogFooter className="sticky -bottom-6 -mx-6 -mb-6 mt-4 flex flex-col gap-2 border-t bg-background px-6 py-4 md:flex-row md:items-center md:justify-between">
          {!loading && (
            <span className="hidden text-xs text-muted-foreground md:inline">
              {stale
                ? "Dismissing removes this outdated finding from Review"
                : `Updates ${sectionTitle} · Reversible in Time Machine`}
            </span>
          )}
          <div className="flex flex-col-reverse gap-2 max-md:w-full max-md:[&>*]:min-h-[44px] md:flex-row md:items-center">
            <Button
              type="button"
              variant="outline"
              onClick={() => !submitting && closeDialog?.()}
              disabled={submitting}
              className="max-md:w-full"
            >
              Cancel
            </Button>
            {preview && stale ? (
              <Button
                type="button"
                onClick={dismissFinding}
                disabled={submitting}
                className="max-md:w-full"
              >
                Dismiss finding
              </Button>
            ) : preview && preview.promote_mode === "merge_or_link" ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => applyMode("link_entities")}
                  disabled={primaryDisabled}
                  className="max-md:w-full"
                >
                  Keep separate & link
                </Button>
                <Button
                  type="button"
                  onClick={() => applyMode("merge_entities")}
                  disabled={primaryDisabled}
                  className="max-md:w-full"
                >
                  Merge entries
                </Button>
              </>
            ) : preview && preview.promote_mode === "keep_or_edit" ? (
              <>
                {preview.can_remove && (
                  <Button
                    type="button"
                    variant="danger-outline"
                    onClick={() => applyMode("remove_entity")}
                    disabled={primaryDisabled}
                    className="max-md:w-full"
                  >
                    Remove entry
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => applyMode("keep_entity")}
                  disabled={primaryDisabled}
                  className="max-md:w-full"
                >
                  Keep as is
                </Button>
                <Button
                  type="button"
                  onClick={() => applyMode("edit_entity")}
                  disabled={primaryDisabled}
                  className="max-md:w-full"
                >
                  Apply edit
                </Button>
              </>
            ) : (
              <>
                {preview?.can_remove && (
                  <Button
                    type="button"
                    variant="danger-outline"
                    onClick={() => applyMode("remove_entity")}
                    disabled={primaryDisabled}
                    className="max-md:w-full"
                  >
                    Remove entry
                  </Button>
                )}
                <Button
                  type="button"
                  onClick={() => applyMode(primaryMode)}
                  disabled={primaryDisabled}
                  className="max-md:w-full"
                >
                  {primaryLabel}
                </Button>
              </>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
