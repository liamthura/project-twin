import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowCounterClockwiseIcon,
  CaretRightIcon,
  CircleNotchIcon,
  DownloadSimpleIcon,
  ShieldCheckIcon,
  UploadSimpleIcon,
} from "@phosphor-icons/react";

import { FOCUS_RING } from "@/components/controls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SwapActionButton } from "@/components/ui/swap-action-button";
import { useToast } from "@/components/ui/use-toast";
import {
  exportData,
  getInstanceEgress,
  importData,
  listIntegrityAudit,
} from "@/lib/api.js";
import { getWatchtower } from "@/lib/watchtower.js";

const AUDIT_TITLES = {
  secret_blocked: "Blocked secret write",
  integrity_secret_quarantined: "Blocked secret in proposal",
  quarantined: "Quarantined proposal",
  proposal_quarantined: "Quarantined proposal",
  import_quarantined: "Quarantined import item",
  import_completed: "Completed memory import",
  released: "Released after review",
  quarantine_released: "Released after review",
  approved: "Approved proposal",
};

function describeAuditEvent(ev) {
  const key = String(ev?.event_type || ev?.action || "").toLowerCase();
  const flags = Array.isArray(ev?.flags) ? ev.flags : [];
  const hasSecret = flags.some((f) => f?.category === "secret" || f?.severity === "hard_block");
  const hasQuarantine = flags.some(
    (f) => f?.severity === "quarantine" || ["injection", "pii", "instruction_field"].includes(f?.category),
  );

  const actor = ev?.actor ? String(ev.actor).replace(/^import:/i, "") : null;

  let title = AUDIT_TITLES[key];
  if (!title) {
    if (hasSecret) title = "Blocked secret write";
    else if (hasQuarantine) title = "Quarantined flagged item";
    else if (key) {
      title = key.replace(/[_-]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());
    } else {
      title = "Integrity check recorded";
    }
  }
  if (actor && !title.toLowerCase().includes(actor.toLowerCase())) {
    title = `${title} · ${actor}`;
  }

  let statusLabel = "Applied";
  let statusVariant = "success";
  if (hasSecret || key.includes("secret") || key.includes("block")) {
    statusLabel = "Blocked";
    statusVariant = "destructive";
  } else if (hasQuarantine || key.includes("quarantine")) {
    statusLabel = "Quarantined";
    statusVariant = "warning";
  } else if (key.includes("fail") || key.includes("reject")) {
    statusLabel = "Failed";
    statusVariant = "destructive";
  }

  const ruleSummary = flags
    .map((f) => [f.category, f.rule].filter(Boolean).join(":") + (f.field ? ` (${f.field})` : ""))
    .filter(Boolean)
    .join(", ");

  // Safe receipt payload: rule & field metadata ONLY (never raw secret or proposal prose)
  const safeReceipt = {
    id: ev?.id ?? null,
    event_type: ev?.event_type || ev?.action || null,
    source: ev?.source || null,
    actor: ev?.actor || null,
    target_id: ev?.target_id || null,
    flags: flags.map((f) => ({
      category: f?.category ?? null,
      rule: f?.rule ?? null,
      field: f?.field ?? null,
      severity: f?.severity ?? null,
    })),
    created_at: ev?.created_at || null,
  };

  return { title, statusLabel, statusVariant, ruleSummary, safeReceipt };
}

function formatTimestamp(iso) {
  if (!iso) return null;
  return String(iso).slice(0, 19).replace("T", " ");
}

/**
 * MCP Control Room — Trust & Privacy surface (#/mcp/trust).
 *
 * Houses the quiet hardware-spec 3-row Data boundaries ledger (Local only),
 * truthful Active Protections posture (Applied / Pending / Failed),
 * human-readable Integrity Audit Log with manual Refresh + expandable raw
 * receipts, and Full Account Backup .zip export/restore.
 */
export function TrustPanel({
  healthDigestEmail = false,
  egress: initialEgress = null,
  watchtower: initialWatchtower = null,
}) {
  const { toast } = useToast();

  const [egress, setEgress] = useState(initialEgress);
  const [watchtower, setWatchtower] = useState(initialWatchtower);
  const [auditEvents, setAuditEvents] = useState([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState(null);

  // Full Account Backup export & restore state (migrated from DataPanel)
  const [importing, setImporting] = useState(false);
  const [importMode, setImportMode] = useState("merge");
  const [pendingFile, setPendingFile] = useState(null);
  const fileInput = useRef(null);

  const loadTrust = useCallback(async () => {
    setAuditLoading(true);
    setAuditError(null);
    const [egressRes, auditRes, wtRes] = await Promise.allSettled([
      getInstanceEgress(),
      listIntegrityAudit(50),
      getWatchtower(),
    ]);

    if (egressRes.status === "fulfilled" && egressRes.value) {
      setEgress(egressRes.value);
    }
    if (auditRes.status === "fulfilled") {
      setAuditEvents(Array.isArray(auditRes.value) ? auditRes.value : []);
    } else {
      setAuditError(auditRes.reason?.detail || auditRes.reason?.message || "Could not load integrity log.");
    }
    if (wtRes.status === "fulfilled" && wtRes.value) {
      setWatchtower(wtRes.value);
    }
    setAuditLoading(false);
  }, []);

  useEffect(() => {
    loadTrust();
  }, [loadTrust]);

  useEffect(() => {
    if (initialEgress) setEgress(initialEgress);
  }, [initialEgress]);

  useEffect(() => {
    if (initialWatchtower) setWatchtower(initialWatchtower);
  }, [initialWatchtower]);

  const externalServers = [];
  if (egress?.routing_fill && egress.routing_fill !== "none") {
    externalServers.push(egress.routing_fill);
  }
  if (egress?.email && egress.email !== "none") {
    externalServers.push(`Email (${egress.email})`);
  }
  const hasExternalEmbeddings = Boolean(egress?.embeddings && egress.embeddings !== "none");
  const activeProviderNames = [];
  if (egress?.routing_fill && egress.routing_fill !== "none") {
    activeProviderNames.push(egress.routing_fill);
  }
  if (egress?.email && egress.email !== "none") {
    activeProviderNames.push(egress.email);
  }
  if (hasExternalEmbeddings) {
    activeProviderNames.push(egress.embeddings);
  }
  const isLocalOnly = activeProviderNames.length === 0;

  // Determine honest MCP schema sync posture from watchtower activity
  const activityRows = Array.isArray(watchtower?.activity) ? watchtower.activity : [];
  const clientMap = new Map();
  for (const row of activityRows) {
    const client = row.client || "unknown";
    if (client === "unknown") continue;
    const prev = clientMap.get(client) || { fetchedTools: false, calls: 0 };
    prev.calls += Number(row.calls || 0);
    if (row.method === "tools/list") prev.fetchedTools = true;
    clientMap.set(client, prev);
  }
  const staleClients = Array.from(clientMap.entries())
    .filter(([, info]) => info.calls > 0 && !info.fetchedTools)
    .map(([name]) => name);

  const schemaSyncPosture =
    staleClients.length > 0
      ? {
          status: "Failed",
          variant: "destructive",
          detail: `${staleClients[0]} is on an older client — update app to refresh available skills.`,
        }
      : clientMap.size > 0
        ? {
            status: "Applied",
            variant: "success",
            detail: "Connected MCP clients are reading current tool and skill definitions.",
          }
        : {
            status: "Pending",
            variant: "warning",
            detail: "Waiting for your first connected MCP client call.",
          };

  const handleExportBackup = async () => {
    try {
      const result = await exportData();
      toast({
        title: "Export complete",
        description: `Downloaded ${result.filename}`,
        variant: "success",
      });
    } catch (error) {
      toast({
        title: "Export failed",
        description: error.message,
        variant: "destructive",
      });
      throw error;
    }
  };

  const runImport = async (file) => {
    setImporting(true);
    try {
      const result = await importData(file, importMode);
      toast({
        title: importMode === "merge" ? "Merge complete" : "Import complete",
        description: `${result.imported_files?.length || 0} files ${
          importMode === "merge" ? "merged" : "imported"
        }`,
        variant: "success",
      });
    } catch (error) {
      toast({
        title: "Import failed",
        description: error.message,
        variant: "destructive",
      });
    } finally {
      setImporting(false);
      setPendingFile(null);
    }
  };

  const handleFileChosen = (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (importMode === "replace") setPendingFile(file);
    else runImport(file);
  };

  return (
    <div data-slot="trust-panel" className="space-y-5">
      {/* 1. Quiet Hardware-Spec 3-Row Data Boundaries Ledger */}
      <section
        aria-label="Data boundaries"
        data-slot="data-boundaries-ledger"
        className="overflow-hidden rounded-lg border border-border bg-card"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
          <div className="flex items-center gap-2">
            <ShieldCheckIcon
              size={16}
              weight="regular"
              className="shrink-0 text-verdigris"
              aria-hidden="true"
            />
            <h2 className="text-[14.5px] font-semibold leading-[1.3] text-foreground">
              Data boundaries
            </h2>
          </div>
          <span
            data-slot="data-boundaries-status"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground"
          >
            <span
              aria-hidden="true"
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                isLocalOnly ? "bg-verdigris" : "bg-clay"
              }`}
            />
            {isLocalOnly ? "Local only" : activeProviderNames.join(" · ")}
          </span>
        </div>

        <div className="divide-y divide-border text-[13px]">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
            <span className="text-muted-foreground">External servers</span>
            <span className="font-medium text-foreground">
              {externalServers.length > 0 ? externalServers.join(", ") : "None connected"}
            </span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
            <span className="text-muted-foreground">Search &amp; indexing</span>
            <span className="font-medium text-foreground">
              {hasExternalEmbeddings ? egress.embeddings : "Runs locally on this device"}
            </span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
            <span className="text-muted-foreground">Usage telemetry</span>
            <span className="font-medium text-foreground">Off</span>
          </div>
        </div>
      </section>

      {/* 2. Active Protections Posture (Truthful Applied / Pending / Failed Chips) */}
      <section
        aria-label="Active protections"
        data-slot="watchtower-posture"
        className="overflow-hidden rounded-lg border border-border bg-card"
      >
        <div className="border-b border-border px-4 py-3">
          <h2 className="text-[14.5px] font-semibold leading-[1.3] text-foreground">
            Active protections
          </h2>
        </div>
        <div className="divide-y divide-border">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="text-[13.5px] font-medium text-foreground">
                Secret &amp; prompt-injection Integrity Guard
              </p>
              <p className="text-xs leading-[1.4] text-muted-foreground">
                Hard-blocks credentials (422) and holds flagged instructions in browser-only
                Quarantine — never releasable over MCP.
              </p>
            </div>
            <Badge variant="success">Applied</Badge>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="text-[13.5px] font-medium text-foreground">
                Weekly Persona Health Digest email
              </p>
              <p className="text-xs leading-[1.4] text-muted-foreground">
                Opt-in summary of stale entries and persona coverage using sanitized titles only.
              </p>
            </div>
            <Badge variant={healthDigestEmail ? "success" : "warning"}>
              {healthDigestEmail ? "Applied" : "Pending"}
            </Badge>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="text-[13.5px] font-medium text-foreground">
                MCP client skill sync
              </p>
              <p className="text-xs leading-[1.4] text-muted-foreground">
                {schemaSyncPosture.detail}
              </p>
            </div>
            <Badge variant={schemaSyncPosture.variant}>{schemaSyncPosture.status}</Badge>
          </div>
        </div>
      </section>

      {/* 3. Human-Readable Integrity Audit Log + Refresh + Expandable Raw Receipts */}
      <section
        aria-label="Integrity audit log"
        data-slot="integrity-audit-log"
        className="overflow-hidden rounded-lg border border-border bg-card"
      >
        <div className="flex flex-col gap-2.5 border-b border-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-0.5">
            <h2 className="text-[14.5px] font-semibold leading-[1.3] text-foreground">
              Integrity audit log
            </h2>
            <p className="text-xs text-muted-foreground">
              Rule and field metadata only. Secrets and raw prose are never recorded.
            </p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={loadTrust}
            disabled={auditLoading}
            className="w-full shrink-0 sm:w-auto"
          >
            <ArrowCounterClockwiseIcon
              size={14}
              weight="regular"
              className={auditLoading ? "animate-spin" : undefined}
              aria-hidden="true"
            />
            Refresh
          </Button>
        </div>

        {auditLoading && auditEvents.length === 0 ? (
          <p role="status" className="px-4 py-5 text-xs text-muted-foreground">
            Loading integrity log…
          </p>
        ) : auditError ? (
          <p role="alert" className="px-4 py-4 text-xs text-destructive">
            {auditError}
          </p>
        ) : auditEvents.length === 0 ? (
          <p className="px-4 py-5 text-xs text-muted-foreground">
            No integrity events recorded yet.
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {auditEvents.map((ev, idx) => {
              const { title, statusLabel, statusVariant, ruleSummary, safeReceipt } =
                describeAuditEvent(ev);
              return (
                <li
                  key={ev.id ?? idx}
                  data-slot="audit-event-row"
                  className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-[13.5px] font-medium leading-[1.35] text-foreground">
                      {title}
                    </p>
                    <p className="break-words text-xs leading-[1.4] text-muted-foreground tabular-nums">
                      {[ruleSummary || ev.source, formatTimestamp(ev.created_at)]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    <details className="group pt-0.5">
                      <summary
                        className={`inline-flex cursor-pointer list-none items-center gap-1 rounded-sm text-xs font-medium text-muted-foreground hover:text-foreground ${FOCUS_RING}`}
                      >
                        <CaretRightIcon
                          size={12}
                          weight="regular"
                          className="shrink-0 transition-transform group-open:rotate-90"
                          aria-hidden="true"
                        />
                        <span>Inspect raw receipt</span>
                      </summary>
                      <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-words rounded-md border border-border bg-secondary/50 p-2.5 font-mono text-[11px] leading-[1.45] text-foreground">
                        {JSON.stringify(safeReceipt, null, 2)}
                      </pre>
                    </details>
                  </div>
                  <Badge variant={statusVariant} className="w-fit shrink-0">
                    {statusLabel}
                  </Badge>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* 4. Full Account Backup .zip Export & Restore */}
      <section
        aria-label="Full account backup"
        data-slot="account-backup-section"
        className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card"
      >
        <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-0.5">
            <h2 className="text-[14.5px] font-semibold text-foreground">Export backup</h2>
            <p className="text-xs text-muted-foreground">
              Download your full persona archive as a zip file.
            </p>
          </div>
          <SwapActionButton
            variant="secondary"
            size="sm"
            idleLabel={
              <>
                <DownloadSimpleIcon size={14} weight="regular" aria-hidden="true" />
                <span>Download Backup .zip</span>
              </>
            }
            pendingLabel="Exporting…"
            doneLabel="Backup ready"
            errorLabel="Export failed"
            disabled={importing}
            onAction={handleExportBackup}
            className="w-full shrink-0 sm:w-[186px]"
          />
        </div>

        <div className="space-y-3 p-4">
          <div className="space-y-0.5">
            <h3 className="text-[14px] font-semibold text-foreground">Import backup</h3>
            <p className="text-xs text-muted-foreground">
              Restore from a backup zip. A safety backup is made first.
            </p>
          </div>

          <div role="group" aria-labelledby="import-mode-label" className="space-y-2">
            <p id="import-mode-label" className="text-xs font-medium text-foreground">
              How to import
            </p>
            <div className="mygist-seg-track grid grid-cols-2 sm:inline-flex">
              {[
                ["merge", "Merge"],
                ["replace", "Replace"],
              ].map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={importMode === mode}
                  onClick={() => {
                    setImportMode(mode);
                    setPendingFile(null);
                  }}
                  className={`mygist-seg-thumb inline-flex h-[30px] items-center justify-center px-4 text-xs font-medium max-md:h-11 max-md:min-h-[44px] max-md:text-sm ${FOCUS_RING}`}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              {importMode === "merge"
                ? "Merge adds the backup to what you already have."
                : "Replace overwrites your current persona with the backup."}
            </p>
          </div>

          {pendingFile ? (
            <div className="space-y-2.5 rounded-md border border-destructive-border bg-destructive-tint p-3">
              <p className="break-words text-sm text-foreground">
                Replace your persona with <strong className="break-all">{pendingFile.name}</strong>?
                Your current data is backed up first.
              </p>
              <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={() => runImport(pendingFile)}
                  disabled={importing}
                  className="w-full sm:w-auto"
                >
                  {importing ? (
                    <CircleNotchIcon size={14} weight="regular" className="animate-spin" aria-hidden="true" />
                  ) : (
                    "Replace"
                  )}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setPendingFile(null)}
                  disabled={importing}
                  className="w-full sm:w-auto"
                >
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => fileInput.current?.click()}
              disabled={importing}
              className="w-full sm:w-auto"
            >
              {importing ? (
                <CircleNotchIcon size={14} weight="regular" className="animate-spin" aria-hidden="true" />
              ) : (
                <>
                  <UploadSimpleIcon size={14} weight="regular" aria-hidden="true" />
                  Choose file
                </>
              )}
            </Button>
          )}

          <input
            ref={fileInput}
            data-testid="import-file"
            type="file"
            accept=".zip"
            onChange={handleFileChosen}
            className="hidden"
          />
        </div>
      </section>
    </div>
  );
}
