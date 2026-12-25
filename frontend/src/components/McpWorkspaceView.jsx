import { useEffect, useState } from "react";
import { ArrowCounterClockwiseIcon, EyeIcon, ShieldCheckIcon } from "@phosphor-icons/react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ConnectionsPanel } from "@/components/settings/ConnectionsPanel";
import { DataPanel } from "@/components/settings/DataPanel";
import { ServerPanel } from "@/components/settings/ServerPanel";
import {
  getInstanceEgress,
  getMcpCapabilities,
  listIntegrityAudit,
} from "@/lib/api.js";
import { resolveMcpTab } from "@/lib/routes.js";

const MCP_TAB_ITEMS = [
  { id: "assistants", label: "Assistants" },
  { id: "portability", label: "Skills & Cards" },
  { id: "trust", label: "Trust & Privacy" },
];

const AUDIT_LABELS = {
  quarantined: "Quarantined proposal",
  secret_blocked: "Blocked secret write",
  released: "Released after review",
  approved: "Approved proposal",
};

function formatAuditAction(event) {
  const key = String(event?.action || event?.event_type || "").toLowerCase();
  if (AUDIT_LABELS[key]) return AUDIT_LABELS[key];
  return key
    ? key.replace(/[_-]+/g, " ").replace(/^\w/, (c) => c.toUpperCase())
    : "Integrity event";
}

/**
 * Wave 1B MCP Control Room wrapper (#/mcp/assistants | portability | trust).
 *
 * Keeps DataPanel.jsx intact (decomposition is Wave 2) while wiring live
 * Wave 1A parity endpoints (GET /api/mcp/capabilities) with graceful fallback.
 */
export function McpWorkspaceView({
  tab,
  onTabChange,
  exportFilename = "",
  onExportFilenameSaved,
  routingEnabled = false,
  onImported,
  onOpenReview,
  onConnect,
  onConnectionChange,
  onPreviewAssistant,
}) {
  const active = resolveMcpTab(tab);
  const [capabilities, setCapabilities] = useState(null);
  const [egress, setEgress] = useState(null);
  const [auditEvents, setAuditEvents] = useState([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getMcpCapabilities()
      .then((res) => {
        if (!cancelled && res && typeof res === "object") setCapabilities(res);
      })
      .catch(() => {
        // Graceful degradation when Wave 1A endpoint is unavailable
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const loadTrust = () => {
    setAuditLoading(true);
    Promise.all([
      getInstanceEgress().catch(() => null),
      listIntegrityAudit(20).catch(() => []),
    ])
      .then(([egressRes, eventsRes]) => {
        if (egressRes) setEgress(egressRes);
        setAuditEvents(Array.isArray(eventsRes) ? eventsRes : []);
      })
      .finally(() => setAuditLoading(false));
  };

  useEffect(() => {
    if (active === "trust") loadTrust();
  }, [active]);

  const isLocalOnly =
    !egress ||
    ((!egress.embeddings || egress.embeddings === "none") &&
      (!egress.routing_fill || egress.routing_fill === "none"));

  return (
    <div data-slot="mcp-control-room" className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[22px] font-semibold leading-[1.25] tracking-[-0.025em] text-foreground">
              MCP Control Room
            </h1>
            <Badge variant="cobalt">MCP</Badge>
          </div>
          <p className="max-w-prose text-[13.5px] text-muted-foreground">
            Manage connected assistants, portable cards, and local data boundaries.
          </p>
        </div>
        {onPreviewAssistant && (
          <Button
            variant="secondary"
            onClick={onPreviewAssistant}
            className="w-full sm:w-auto"
          >
            <EyeIcon size={15} weight="regular" aria-hidden="true" />
            Preview as Assistant
          </Button>
        )}
      </div>

      <Tabs value={active} onValueChange={onTabChange}>
        <TabsList className="flex-nowrap">
          {MCP_TAB_ITEMS.map((item) => (
            <TabsTrigger key={item.id} value={item.id} className="px-3 max-md:min-h-[44px] sm:px-4">
              {item.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {active === "assistants" && (
        <div className="max-w-2xl space-y-4">
          {capabilities && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-4 py-3 text-xs text-muted-foreground tabular-nums">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="verdigris" mark>
                  MCP
                </Badge>
                <span>
                  {capabilities.tools?.length ?? 0} tools ·{" "}
                  {capabilities.prompts?.length ?? 0} prompts ·{" "}
                  {capabilities.skills?.length ?? 0} skills published
                </span>
              </div>
              <span>Scoped read / propose / write</span>
            </div>
          )}
          <ConnectionsPanel onConnect={onConnect} />
        </div>
      )}

      {active === "portability" && (
        <div className="max-w-2xl space-y-5">
          {capabilities?.skills?.length > 0 && (
            <section
              aria-label="Published MCP skills"
              className="rounded-lg border border-border bg-card p-4"
            >
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-foreground">Published skills</h2>
                <Badge variant="neutral">{capabilities.skills.length} skills</Badge>
              </div>
              <div className="divide-y divide-border">
                {capabilities.skills.map((skill) => (
                  <div
                    key={skill.name}
                    className="flex flex-col gap-1 py-2.5 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <p className="text-[13px] font-medium text-foreground">{skill.name}</p>
                      {skill.description && (
                        <p className="text-xs text-muted-foreground">{skill.description}</p>
                      )}
                    </div>
                    <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
                      {skill.size ? `${skill.size} B` : "Ready"}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}
          <DataPanel
            exportFilename={exportFilename}
            onExportFilenameSaved={onExportFilenameSaved}
            routingEnabled={routingEnabled}
            onImported={onImported}
            onOpenReview={onOpenReview}
            advanced={
              <ServerPanel isSignedIn onConnectionChange={onConnectionChange} onClose={() => {}} />
            }
            advancedOpen={advancedOpen}
            onAdvancedOpenChange={setAdvancedOpen}
          />
        </div>
      )}

      {active === "trust" && (
        <div className="max-w-2xl space-y-5">
          {/* Quiet Hardware-Spec Data boundaries ledger */}
          <section
            aria-label="Data boundaries"
            className="rounded-lg border border-border bg-card"
          >
            <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
              <div className="flex items-center gap-2">
                <ShieldCheckIcon
                  size={16}
                  weight="regular"
                  className="text-verdigris"
                  aria-hidden="true"
                />
                <h2 className="text-sm font-semibold text-foreground">Data boundaries</h2>
              </div>
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
                <span
                  aria-hidden="true"
                  className={`h-1.5 w-1.5 rounded-full ${isLocalOnly ? "bg-verdigris" : "bg-clay"}`}
                />
                {isLocalOnly ? "Local only" : "External services active"}
              </span>
            </div>
            <div className="divide-y divide-border text-[13px]">
              <div className="flex items-center justify-between gap-4 px-4 py-2.5">
                <span className="text-muted-foreground">External servers</span>
                <span className="font-medium text-foreground">
                  {egress?.routing_fill && egress.routing_fill !== "none"
                    ? egress.routing_fill
                    : "None"}
                </span>
              </div>
              <div className="flex items-center justify-between gap-4 px-4 py-2.5">
                <span className="text-muted-foreground">Search &amp; indexing</span>
                <span className="font-medium text-foreground">
                  {egress?.embeddings && egress.embeddings !== "none"
                    ? egress.embeddings
                    : "Local full-text only"}
                </span>
              </div>
              <div className="flex items-center justify-between gap-4 px-4 py-2.5">
                <span className="text-muted-foreground">Usage telemetry</span>
                <span className="font-medium text-foreground">Off</span>
              </div>
            </div>
          </section>

          {/* Integrity Audit Log */}
          <section
            aria-label="Integrity audit log"
            className="rounded-lg border border-border bg-card"
          >
            <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
              <div>
                <h2 className="text-sm font-semibold text-foreground">Integrity audit log</h2>
                <p className="text-xs text-muted-foreground">
                  Rule and field metadata only. Secrets are never recorded.
                </p>
              </div>
              <Button variant="secondary" size="sm" onClick={loadTrust} disabled={auditLoading}>
                <ArrowCounterClockwiseIcon size={14} weight="regular" aria-hidden="true" />
                Refresh
              </Button>
            </div>
            {auditEvents.length === 0 ? (
              <p className="px-4 py-5 text-sm text-muted-foreground">
                No integrity events recorded yet.
              </p>
            ) : (
              <ul className="divide-y divide-border">
                {auditEvents.map((ev, idx) => (
                  <li
                    key={ev.id || idx}
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-[13px]"
                  >
                    <span className="font-medium text-foreground">{formatAuditAction(ev)}</span>
                    <span className="font-mono text-[11.5px] text-muted-foreground tabular-nums">
                      {[ev.section, ev.rule].filter(Boolean).join(" · ") || "Verified"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
