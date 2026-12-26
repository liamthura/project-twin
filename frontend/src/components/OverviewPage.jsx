import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowCounterClockwiseIcon,
  EyeIcon,
  PlugsConnectedIcon,
  UploadSimpleIcon,
  UserIcon,
} from "@phosphor-icons/react";

import { FOCUS_RING } from "@/components/controls";
import { BringYourMemory } from "@/components/BringYourMemory";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { StatTile } from "@/components/ui/stat-tile";
import { SwapActionButton } from "@/components/ui/swap-action-button";
import {
  getHealthDigest,
  getInstanceEgress,
  listCuratorRuns,
  listHistoryBatches,
  listQuarantinedProposals,
  listStale,
  runCurator,
} from "@/lib/api.js";
import { computeOverviewMetrics } from "@/lib/overviewMetrics.js";
import { getWatchtower } from "@/lib/watchtower.js";

/**
 * Answer-First Persona-Health Overview (#/overview) — MYGIST-26 Wave 1B.
 *
 * Leads with a calm, stat-free editorial header locked to 0.0px coordinate
 * shift across Active/Waiting and Run Curator transitions, followed by 3
 * chart-driven Persona Health tiles, a 0.0px-aligned ground-inverse Provenance
 * & Trust strip, a quiet 3px crimson-bar Quarantine attention row (when
 * quarantined > 0), and the Recent changes ledger.
 */
export function OverviewPage({
  packs = [],
  packData = {},
  proposalCounts = { entity: 0, note: 0, quarantined: 0, total: 0 },
  egress: initialEgress = null,
  onNavigate,
  onRefreshCounts,
  onDataLoaded,
  onPreviewAssistant,
  initialMode,
  routingEnabled = false,
  onImported,
}) {
  const [digest, setDigest] = useState(null);
  const [quarantinedRows, setQuarantinedRows] = useState([]);
  const [staleList, setStaleList] = useState([]);
  const [historyBatches, setHistoryBatches] = useState([]);
  const [curatorRuns, setCuratorRuns] = useState([]);
  const [egress, setEgress] = useState(initialEgress);
  const [watchtower, setWatchtower] = useState(null);
  const [loaded, setLoaded] = useState(false);

  const [modeOverride, setModeOverride] = useState(initialMode ?? null);
  const [curatorDoneText, setCuratorDoneText] = useState("All clean");
  const [importOpen, setImportOpen] = useState(false);

  const loadOverview = useCallback(async () => {
    const [
      digestRes,
      quarantinedRes,
      staleRes,
      batchesRes,
      runsRes,
      egressRes,
      watchtowerRes,
    ] = await Promise.all([
      getHealthDigest().catch(() => null),
      listQuarantinedProposals().catch(() => []),
      listStale().catch(() => []),
      listHistoryBatches(5).catch(() => []),
      listCuratorRuns(5).catch(() => []),
      initialEgress ? Promise.resolve(initialEgress) : getInstanceEgress().catch(() => null),
      getWatchtower().catch(() => null),
    ]);

    setDigest(digestRes);
    setQuarantinedRows(Array.isArray(quarantinedRes) ? quarantinedRes : []);
    setStaleList(Array.isArray(staleRes) ? staleRes : []);
    setHistoryBatches(Array.isArray(batchesRes) ? batchesRes : []);
    setCuratorRuns(Array.isArray(runsRes) ? runsRes : []);
    if (egressRes) setEgress(egressRes);
    setWatchtower(watchtowerRes);
    setLoaded(true);

    if (onDataLoaded) {
      const sectionCounts = Object.fromEntries(
        (digestRes?.tokens?.by_section || []).map((row) => [row.section, Number(row.entities ?? 0)]),
      );
      const clients = Array.isArray(watchtowerRes?.clients)
        ? watchtowerRes.clients
        : watchtowerRes?.assistant?.name
          ? [watchtowerRes.assistant]
          : [];
      onDataLoaded({
        sectionCounts,
        assistantCount: clients.length,
        egress: egressRes,
      });
    }
  }, [initialEgress, onDataLoaded]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (initialEgress) setEgress(initialEgress);
  }, [initialEgress]);

  const metrics = useMemo(
    () =>
      computeOverviewMetrics({
        packs,
        packData,
        digest,
        proposalCounts,
        quarantinedRows,
        staleList,
        historyBatches,
        curatorRuns,
        egress,
        watchtower,
      }),
    [
      packs,
      packData,
      digest,
      proposalCounts,
      quarantinedRows,
      staleList,
      historyBatches,
      curatorRuns,
      egress,
      watchtower,
    ],
  );

  // Honest Waiting default when account is genuinely empty (never fake 0% charts)
  const effectiveMode =
    modeOverride ?? (loaded && metrics.isEmptyAccount ? "waiting" : "active");
  const isWaiting = effectiveMode === "waiting";

  const handleRunCurator = async () => {
    const res = await runCurator();
    const filed = Number(res?.filed_count ?? res?.filed ?? 0);
    const found = Number(res?.found_count ?? res?.found ?? filed);
    if (filed > 0) setCuratorDoneText(`${filed} filed`);
    else if (found > 0) setCuratorDoneText(`${found} found`);
    else setCuratorDoneText("All clean");
    await Promise.all([loadOverview(), onRefreshCounts?.()]);
  };

  const handlePrimaryAction = () => {
    if (isWaiting) {
      onNavigate?.("mcp", "portability");
      return;
    }
    if (metrics.review.quarantinedCount > 0) {
      onNavigate?.("review", "quarantined");
      return;
    }
    onNavigate?.("review", null);
  };

  const firstPackKey = packs.find((p) => p.enabled !== false)?.key || "profile";

  return (
    <div data-slot="overview-page" className="space-y-4">
      {/* Calm, stat-free editorial header — fixed 2-col desktop grid locks 0.0px coordinate shift */}
      <div
        data-slot="overview-header"
        className="grid grid-cols-1 gap-3 pb-1 md:grid-cols-[minmax(0,1fr)_auto] md:items-center md:gap-4"
      >
        <div className="flex flex-col justify-center md:min-h-[54px]">
          <h1 className="text-[22px] font-semibold leading-[1.25] tracking-[-0.025em] text-foreground">
            Overview
          </h1>
          <p className="mt-1 max-w-[58ch] text-[13.5px] leading-[1.4] text-muted-foreground">
            {isWaiting
              ? "Import memories or connect an assistant to get started."
              : "Review flagged suggestions and keep your profile current."}
          </p>
        </div>

        {/* Locked desktop button widths (0.0px shift) + proportional mobile grid (>=44px, >=8px gap) */}
        <div
          data-slot="overview-header-actions"
          className="flex flex-col gap-2 md:flex-row md:flex-nowrap md:items-center"
        >
          <div className="grid grid-cols-2 gap-2 md:flex md:items-center md:gap-2">
            <SwapActionButton
              variant="default"
              state={isWaiting ? "waiting" : "idle"}
              idleLabel={metrics.review.quarantinedCount > 0 ? "Review flagged" : "Open Review"}
              waitingLabel="Import memory"
              doneLabel="Opened"
              showCheck={false}
              onClick={handlePrimaryAction}
              data-slot="overview-primary-btn"
              className="w-full md:w-[140px]"
            />

            <SwapActionButton
              variant="secondary"
              idleLabel={
                <>
                  <ArrowCounterClockwiseIcon size={14} weight="regular" aria-hidden="true" />
                  <span>Run Curator</span>
                </>
              }
              pendingLabel="Scanning…"
              doneLabel={curatorDoneText}
              errorLabel="Scan failed"
              onAction={handleRunCurator}
              data-slot="overview-curator-btn"
              className="w-full md:w-[136px]"
            />
          </div>

          <div
            role="group"
            aria-label="Overview activity state"
            data-slot="overview-state-toggle"
            className="mygist-seg-track grid w-full grid-cols-2 items-center md:inline-flex md:w-auto"
          >
            <button
              type="button"
              aria-pressed={!isWaiting}
              onClick={() => setModeOverride("active")}
              className={`mygist-seg-thumb inline-flex h-[30px] items-center justify-center px-2.5 text-[12.5px] font-medium leading-[1.3] transition-colors max-md:h-11 max-md:min-h-[44px] max-md:text-sm md:w-[68px] ${FOCUS_RING}`}
            >
              Active
            </button>
            <button
              type="button"
              aria-pressed={isWaiting}
              onClick={() => setModeOverride("waiting")}
              className={`mygist-seg-thumb inline-flex h-[30px] items-center justify-center px-2.5 text-[12.5px] font-medium leading-[1.3] transition-colors max-md:h-11 max-md:min-h-[44px] max-md:text-sm md:w-[68px] ${FOCUS_RING}`}
            >
              Waiting
            </button>
          </div>
        </div>
      </div>

      {isWaiting ? (
        /* Honest Waiting State — 3-path Onboarding Launchpad (never fake 0% charts) */
        <section
          data-slot="overview-waiting"
          aria-label="Get started"
          className="rounded-lg border border-border bg-card p-5"
        >
          <h2 className="text-[15px] font-semibold tracking-tight text-foreground">
            Waiting for your first persona entries or assistant connection
          </h2>
          <p className="mt-1.5 max-w-[60ch] text-[13.5px] leading-[1.5] text-muted-foreground">
            Your persona is stored locally with zero external egress. Proposals, provenance tags,
            and hygiene insights appear here as soon as you add entries or connect an assistant.
          </p>
          <div className="mt-4 grid grid-cols-1 gap-2 sm:flex sm:flex-wrap sm:items-center sm:gap-2.5">
            <Button
              variant="default"
              onClick={() => setImportOpen(true)}
              className="w-full sm:w-auto"
            >
              <UploadSimpleIcon size={15} weight="regular" aria-hidden="true" />
              Import memory or card
            </Button>
            <Button
              variant="secondary"
              onClick={() => onNavigate?.("mcp", "assistants")}
              className="w-full sm:w-auto"
            >
              <PlugsConnectedIcon size={15} weight="regular" aria-hidden="true" />
              Connect an assistant
            </Button>
            <Button
              variant="secondary"
              onClick={() => onNavigate?.(firstPackKey, null)}
              className="w-full sm:w-auto"
            >
              <UserIcon size={15} weight="regular" aria-hidden="true" />
              Build profile
            </Button>
          </div>
          <p
            data-slot="overview-connection-check"
            className="mt-3 text-xs leading-[1.4] text-muted-foreground"
          >
            Connection check ·{" "}
            {watchtower?.connection?.state === "connected"
              ? `Watchtower sees ${watchtower.connection.name || "an assistant"} connected.`
              : watchtower?.connection?.state === "waiting"
                ? `Watchtower sees ${watchtower.connection.name || "a connection"} waiting for its first call.`
                : "Watchtower sees no assistant calls yet."}
          </p>
          <Dialog open={importOpen} onOpenChange={setImportOpen}>
            <DialogContent className="max-h-[86dvh] overflow-y-auto sm:max-w-xl">
              <DialogHeader>
                <DialogTitle>Import memory or MyGist Card</DialogTitle>
                <DialogDescription>
                  Bring saved memories into Review. Nothing is approved or saved to your persona automatically.
                </DialogDescription>
              </DialogHeader>
              <BringYourMemory
                routingEnabled={routingEnabled}
                onImported={onImported}
                onOpenReview={() => {
                  setImportOpen(false);
                  onNavigate?.("review", null);
                }}
                hideHeading
                embedded
              />
            </DialogContent>
          </Dialog>
        </section>
      ) : (
        <div data-slot="overview-active" className="space-y-3.5">
          {/* 3-Column Chart-Driven Persona Health Stat Tiles */}
          <div
            data-slot="stat-grid"
            className="grid grid-cols-1 gap-[14px] md:grid-cols-3"
          >
            {/* Tile 1: Persona coverage + 10-bar Section Concentration Chart */}
            <StatTile
              label="Persona coverage"
              value={`${metrics.coverage.pct}%`}
              topRight={
                <Badge variant="verdigris">
                  {metrics.coverage.populated} / {metrics.coverage.total} sections
                </Badge>
              }
              chart={{
                type: "concentration",
                metaLabel: "Section concentration",
                defaultReadout: `${metrics.coverage.totalEntries} ${
                  metrics.coverage.totalEntries === 1 ? "entry" : "entries"
                }`,
                ariaLabel: `Section concentration across ${metrics.coverage.total} persona sections, ${metrics.coverage.totalEntries} entries total`,
                bars: metrics.coverage.bars,
              }}
              footerLeft={`${metrics.coverage.populated} populated · ${metrics.coverage.empty} empty`}
              footerAction={
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => onNavigate?.(firstPackKey, null)}
                >
                  Sections
                </Button>
              }
            />

            {/* Tile 2: Freshness & hygiene + Stacked Bar & 5-Bucket Age Histogram */}
            <StatTile
              label="Freshness & hygiene"
              value={`${metrics.freshness.freshnessPct}%`}
              topRight={
                <Badge variant={metrics.freshness.staleCount > 0 ? "clay" : "verdigris"}>
                  {metrics.freshness.staleCount > 0
                    ? `${metrics.freshness.staleCount} stale`
                    : "All fresh"}
                </Badge>
              }
              chart={{
                type: "freshness",
                defaultReadout: `${metrics.freshness.freshCount} fresh · ${metrics.freshness.agingCount} aging · ${metrics.freshness.staleCount} stale`,
                segments: metrics.freshness.segments,
                buckets: metrics.freshness.buckets,
              }}
              footerLeft={`${metrics.freshness.duplicates} duplicates · ${metrics.freshness.conflicts} conflicts`}
              footerAction={
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => onNavigate?.("review", "stale")}
                >
                  Curator
                </Button>
              }
            />

            {/* Tile 3: Review & integrity + Proportional Breakdown Bar */}
            <StatTile
              label="Review & integrity"
              value={`${metrics.review.readyCount} pending`}
              alertAccent={metrics.review.quarantinedCount > 0}
              topRight={
                metrics.review.quarantinedCount > 0 ? (
                  <Badge variant="destructive" mark>
                    {metrics.review.quarantinedCount} flagged
                  </Badge>
                ) : (
                  <Badge variant="verdigris">All clear</Badge>
                )
              }
              chart={{
                type: "breakdown",
                segments: [
                  {
                    label: "Ready in Inbox",
                    count: metrics.review.readyCount,
                    tone: "cobalt",
                  },
                  {
                    label: "Standing instruction",
                    count: metrics.review.standingInstruction,
                    tone: "warning",
                  },
                  {
                    label: "Secret blocked",
                    count: metrics.review.secretBlocked,
                    tone: "destructive",
                  },
                ],
              }}
              footerLeft="Browser-only Quarantine"
              footerAction={
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() =>
                    onNavigate?.(
                      "review",
                      metrics.review.quarantinedCount > 0 ? "quarantined" : null,
                    )
                  }
                >
                  Inspect
                </Button>
              }
            />
          </div>

          {/* 0.0px-Aligned Ground-Inverse Persona Provenance & Trust Strip */}
          <div
            data-slot="provenance-strip"
            aria-label="Persona provenance and trust summary"
            className="mygist-provenance-strip"
          >
            <div className="mygist-provenance-cell">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-lg font-semibold leading-tight tracking-tight text-on-inverse tabular-nums">
                  {metrics.provenance.youAuthoredPct}%
                </span>
                <span className="inline-flex items-center rounded-sm bg-white/12 px-[7px] py-0.5 text-[11px] font-semibold leading-[1.3] text-on-inverse">
                  You-authored
                </span>
              </div>
              <span className="text-xs leading-[1.35] text-[var(--on-inverse-muted)] tabular-nums">
                {metrics.provenance.hasProvenance ? (
                  <>
                    {metrics.provenance.assistantApproved === 0 &&
                    metrics.provenance.assistantApprovalsTotal > 0
                      ? `${metrics.provenance.userAuthored} written by you · ${metrics.provenance.assistantApprovalsTotal} assistant edits approved`
                      : `${metrics.provenance.userAuthored} written by you · ${metrics.provenance.assistantApproved} approved from assistants${
                          metrics.provenance.imported > 0
                            ? ` · ${metrics.provenance.imported} imported`
                            : ""
                        }`}
                  </>
                ) : (
                  "0 written by you · 0 approved from assistants"
                )}
              </span>
            </div>

            <div className="mygist-provenance-cell">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-lg font-semibold leading-tight tracking-tight text-on-inverse tabular-nums">
                  {metrics.provenance.humanVerifiedPct}%
                </span>
                <span className="inline-flex items-center rounded-sm bg-primary px-[7px] py-0.5 text-[11px] font-semibold leading-[1.3] text-primary-foreground">
                  Human-verified
                </span>
              </div>
              <span className="text-xs leading-[1.35] text-[var(--on-inverse-muted)] tabular-nums">
                {metrics.provenance.hasProvenance
                  ? metrics.provenance.unverifiedDirectWrites === 0
                    ? "Every assistant edit reviewed · 0 direct writes"
                    : `${metrics.provenance.humanVerifiedEntities} reviewed · ${
                        metrics.provenance.unverifiedDirectWrites
                      } direct assistant ${
                        metrics.provenance.unverifiedDirectWrites === 1 ? "write" : "writes"
                      }`
                  : "Loading provenance…"}
              </span>
            </div>

            <div className="mygist-provenance-cell">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-lg font-semibold leading-tight tracking-tight text-on-inverse tabular-nums">
                  {metrics.provenance.assistantCount}{" "}
                  {metrics.provenance.assistantCount === 1 ? "Assistant" : "Assistants"}
                </span>
                <span className="inline-flex items-center rounded-sm bg-white/12 px-[7px] py-0.5 text-[11px] font-semibold leading-[1.3] text-on-inverse">
                  {metrics.provenance.isZeroEgress ? "Zero egress" : "Configured egress"}
                </span>
              </div>
              <span className="text-xs leading-[1.35] text-[var(--on-inverse-muted)]">
                {metrics.provenance.assistantNames.length > 0
                  ? `${metrics.provenance.assistantNames.slice(0, 3).join(", ")} · ${metrics.provenance.egressSummary}`
                  : `No assistants connected yet · ${metrics.provenance.egressSummary}`}
              </span>
            </div>
          </div>

          {/* Quiet Architectural Quarantine Attention Row (ONLY when quarantined > 0) */}
          {metrics.review.quarantinedCount > 0 && (
            <div
              data-slot="quarantine-attention-row"
              role="region"
              aria-label="Quarantine attention"
              className="mygist-quarantine-row flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
                <Badge variant="destructive" mark className="w-fit shrink-0">
                  Quarantine
                </Badge>
                <div className="min-w-0 flex-1">
                  <p className="text-[13.5px] font-medium leading-[1.35] text-foreground">
                    {metrics.review.quarantineSummary.title}
                  </p>
                  <p className="text-xs leading-[1.4] text-muted-foreground">
                    {metrics.review.quarantineSummary.detail}
                  </p>
                </div>
              </div>
              <Button
                variant="secondary"
                onClick={() => onNavigate?.("review", "quarantined")}
                data-slot="quarantine-open-btn"
                className="w-full shrink-0 sm:w-auto"
              >
                Open Quarantine
              </Button>
            </div>
          )}

          {/* Quiet Hairline Recent Changes Ledger */}
          <section aria-labelledby="overview-recent-heading" className="pt-2">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <h2
                id="overview-recent-heading"
                className="text-[14.5px] font-semibold leading-[1.3] tracking-[-0.015em] text-foreground"
              >
                Recent changes
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                {onPreviewAssistant && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={onPreviewAssistant}
                    aria-label="Preview as Assistant"
                    data-slot="overview-preview-btn"
                  >
                    <EyeIcon size={14} weight="regular" aria-hidden="true" />
                    Preview as AI
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => onNavigate?.("history", null)}
                >
                  Open Time Machine
                </Button>
              </div>
            </div>

            <div data-slot="recent-changes-ledger" className="mygist-ledger">
              {metrics.recentChanges.map((row) => (
                <div
                  key={row.id}
                  data-slot="ledger-row"
                  className="mygist-ledger-row flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
                    <Badge
                      variant={row.tagVariant}
                      className="w-[72px] shrink-0 justify-center"
                    >
                      {row.tag}
                    </Badge>
                    <div className="min-w-0 flex-1">
                      <p className="text-[13.5px] font-medium leading-[1.35] text-foreground">
                        {row.title}
                      </p>
                      <p className="text-xs leading-[1.4] text-muted-foreground">{row.meta}</p>
                    </div>
                  </div>
                  <Button
                    variant="secondary"
                    onClick={() => onNavigate?.(row.target.section, row.target.band)}
                    data-slot="ledger-row-btn"
                    className="w-full shrink-0 sm:w-auto"
                  >
                    {row.actionLabel}
                  </Button>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
