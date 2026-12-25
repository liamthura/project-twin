import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckIcon,
  CircleNotchIcon,
  CopyIcon,
  KeyIcon,
  PlusIcon,
  ProhibitIcon,
  WarningIcon,
} from "@phosphor-icons/react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { HoldConfirmButton } from "@/components/ui/hold-confirm-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AlignedSelect } from "@/components/ui/select";
import { SwapActionButton } from "@/components/ui/swap-action-button";
import { ToastAction } from "@/components/ui/toast";
import { useToast } from "@/components/ui/use-toast";
import {
  createToken,
  listConnectedApps,
  listTokens,
  revokeConnectedApp,
  revokeToken,
} from "@/lib/api.js";
import { showHint } from "@/lib/guide.js";
import {
  AUTONOMY_MODES,
  PROPOSE,
  READ,
  WRITE,
  autonomyModeToScopes,
  getAutonomyModeMeta,
  scopesToAutonomyMode,
} from "@/lib/scopes.js";
import { getWatchtower } from "@/lib/watchtower.js";
import { formatInstant } from "@/renderers/isoDate";

const UNDO_WINDOW_MS = 8000;

const FALLBACK_TOOLS = [
  { name: "prime", scope: READ, read_only: true },
  { name: "get_context", scope: READ, read_only: true },
  { name: "search_context", scope: READ, read_only: true },
  { name: "get_entity", scope: READ, read_only: true },
  { name: "propose_update", scope: PROPOSE, read_only: false },
  { name: "persona_modify", scope: WRITE, read_only: false },
];

const formatDate = (iso) => formatInstant(iso) || null;

function normaliseClientKey(name) {
  return String(name || "")
    .toLowerCase()
    .replace(/\s+\d[\w.-]*$/, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function formatRelativeTime(iso) {
  if (!iso) return null;
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return formatDate(iso);
  const diffMin = Math.max(0, Math.round((Date.now() - ts) / 60000));
  if (diffMin < 1) return "just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return formatDate(iso) || `${Math.round(diffHr / 24)}d ago`;
}

function summariseClientActivity(rows) {
  const byKey = new Map();
  for (const row of rows || []) {
    const rawName = row.client || "Unknown assistant";
    const key = normaliseClientKey(rawName) || rawName;
    const prev = byKey.get(key) || {
      key,
      name: rawName.replace(/\s+\d[\w.-]*$/, "").trim() || rawName,
      calls: 0,
      reads: 0,
      proposals: 0,
      tokensReturned: 0,
      tokensBaseline: 0,
      fetchedToolsList: false,
      lastSeen: null,
    };
    const calls = Number(row.calls || 0);
    prev.calls += calls;
    if (row.method === "tools/list") {
      prev.fetchedToolsList = true;
    }
    if (row.method === "tools/call") {
      if (row.tool === "propose_update") prev.proposals += calls;
      else prev.reads += calls;
    }
    prev.tokensReturned += Number(row.tokens_returned_total || 0);
    prev.tokensBaseline += Number(row.tokens_baseline_total || 0);
    if (row.last_seen && (!prev.lastSeen || row.last_seen > prev.lastSeen)) {
      prev.lastSeen = row.last_seen;
    }
    byKey.set(key, prev);
  }
  return byKey;
}

function buildEffectiveMatrixRows(capabilities, previewMode) {
  const tools = Array.isArray(capabilities?.tools) && capabilities.tools.length > 0
    ? capabilities.tools
    : FALLBACK_TOOLS;

  const readNames = tools
    .filter((t) => t.scope === READ || t.read_only)
    .map((t) => t.name);
  const proposeNames = tools
    .filter((t) => t.scope === PROPOSE)
    .map((t) => t.name);
  const writeNames = tools
    .filter((t) => t.scope === WRITE)
    .map((t) => t.name);

  const canPropose = previewMode === "propose" || previewMode === "write";
  const canWrite = previewMode === "write";

  return [
    {
      id: "read",
      toolsLabel:
        readNames.length > 0
          ? readNames.slice(0, 3).join(", ") + (readNames.length > 3 ? ` +${readNames.length - 3}` : "")
          : "prime, get_context",
      scopeLabel: "Read",
      effect: "Allowed",
      variant: "success",
    },
    {
      id: "propose",
      toolsLabel: proposeNames.length > 0 ? proposeNames.join(", ") : "propose_update",
      scopeLabel: "Propose",
      effect: canPropose ? "Review queue" : "Disabled",
      variant: canPropose ? "neutral" : "secondary",
    },
    {
      id: "write",
      toolsLabel: writeNames.length > 0 ? writeNames.join(", ") : "persona_modify",
      scopeLabel: "Write",
      effect: canWrite ? "Guarded" : "Disabled",
      variant: canWrite ? "warning" : "secondary",
    },
    {
      id: "quarantine",
      toolsLabel: "Quarantine release",
      scopeLabel: "None",
      effect: "Browser only",
      variant: "destructive",
      emphasis: true,
    },
  ];
}

/**
 * MCP Control Room — Assistants surface (#/mcp/assistants).
 *
 * Unifies connected OAuth apps, Scoped Bearer Tokens, and legacy/activity MCP
 * clients into dedicated 34px-aligned cards (44px on mobile) with plain 4px MCP
 * tags, custom AlignedSelect autonomy modes, 1.2s HoldConfirmButton revoke, 8s
 * Undo Toast on Remove, Scope-to-Tool Effective Access Matrix, and quiet
 * Context efficiency / Watchtower activity telemetry.
 */
export function AssistantsPanel({
  capabilities = null,
  watchtower: initialWatchtower = null,
  onConnect,
  onAssistantsCountChange,
}) {
  const { toast } = useToast();

  const [grants, setGrants] = useState([]);
  const [tokens, setTokens] = useState([]);
  const [watchtower, setWatchtower] = useState(initialWatchtower);
  const [loading, setLoading] = useState(true);
  const [appsError, setAppsError] = useState(null);
  const [tokensError, setTokensError] = useState(null);

  // Local autonomy overrides (updates Scope -> Tool Matrix live & shows scope-change guidance)
  const [modeOverrides, setModeOverrides] = useState({});
  const [selectedMatrixMode, setSelectedMatrixMode] = useState("propose");
  const [scopeGuidanceId, setScopeGuidanceId] = useState(null);

  // Distinct Disconnect / Revoke / Remove state
  const [disconnectConfirmId, setDisconnectConfirmId] = useState(null);
  const [disconnectingId, setDisconnectingId] = useState(null);
  const [pausedIds, setPausedIds] = useState({});
  const [removedIds, setRemovedIds] = useState({});
  const undoRefs = useRef(new Map());

  // Generate Scoped Token state
  const [newLabel, setNewLabel] = useState("");
  const [newTokenMode, setNewTokenMode] = useState("propose");
  const [generating, setGenerating] = useState(false);
  const [revealed, setRevealed] = useState(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setAppsError(null);
    setTokensError(null);

    const [appsRes, tokensRes, wtRes] = await Promise.allSettled([
      listConnectedApps(),
      listTokens(),
      getWatchtower(),
    ]);

    let nextGrants = [];
    let nextTokens = [];

    if (appsRes.status === "fulfilled") {
      nextGrants = Array.isArray(appsRes.value) ? appsRes.value : [];
      setGrants(nextGrants);
    } else {
      setAppsError(appsRes.reason?.message || "Could not load connected apps.");
    }

    if (tokensRes.status === "fulfilled") {
      nextTokens = Array.isArray(tokensRes.value) ? tokensRes.value : [];
      setTokens(nextTokens);
    } else {
      setTokensError(tokensRes.reason?.message || "Could not load tokens.");
    }

    if (wtRes.status === "fulfilled" && wtRes.value) {
      setWatchtower(wtRes.value);
    }

    setLoading(false);
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (initialWatchtower) setWatchtower(initialWatchtower);
  }, [initialWatchtower]);

  // First-app onboarding hint preserved from AppsPanel
  useEffect(() => {
    const first = grants[0];
    if (!first) return;
    const scopes = first.scopes || [];
    const can = scopes.includes(WRITE)
      ? " and change it directly"
      : scopes.includes(PROPOSE)
        ? " and suggest changes for your approval"
        : "";
    showHint("hint:first-app", {
      element: '[data-guide="app"]',
      title: `What ${first.clientName || "this app"} can do`,
      description: `It can read your persona${can}. Disconnect it here whenever you like.`,
    });
  }, [grants]);

  const activityByKey = useMemo(
    () => summariseClientActivity(watchtower?.activity || []),
    [watchtower],
  );

  // Build unified dedicated assistant cards (OAuth apps + Bearer Tokens + Legacy/unmatched activity clients)
  const assistantCards = useMemo(() => {
    const matchedActivityKeys = new Set();
    const cards = [];

    for (const grant of grants) {
      const norm = normaliseClientKey(grant.clientName);
      const act = activityByKey.get(norm) || null;
      if (act) matchedActivityKeys.add(act.key);
      const isLegacy = Boolean(
        grant.legacy ||
          grant.protocolVersion === "2025-11-25" ||
          (act && act.calls > 0 && !act.fetchedToolsList),
      );
      cards.push({
        uid: `grant:${grant.id}`,
        id: grant.id,
        kind: "oauth",
        name: grant.clientName || grant.clientId || "Connected assistant",
        scopes: grant.scopes || [READ],
        createdAt: grant.createdAt,
        lastSeen: act?.lastSeen || null,
        reads: act?.reads ?? 0,
        proposals: act?.proposals ?? 0,
        isLegacy,
      });
    }

    for (const tok of tokens) {
      const norm = normaliseClientKey(tok.label);
      const act = activityByKey.get(norm) || null;
      if (act) matchedActivityKeys.add(act.key);
      const isLegacy = Boolean(
        tok.legacy ||
          tok.protocol_version === "2025-11-25" ||
          (act && act.calls > 0 && !act.fetchedToolsList),
      );
      cards.push({
        uid: `token:${tok.id}`,
        id: tok.id,
        kind: "token",
        name: tok.label || "Unnamed token",
        scopes: tok.scopes || [READ],
        createdAt: tok.created_at,
        lastUsedAt: tok.last_used_at,
        expiresAt: tok.expires_at,
        lastSeen: act?.lastSeen || tok.last_used_at || null,
        reads: act?.reads ?? 0,
        proposals: act?.proposals ?? 0,
        isLegacy,
      });
    }

    // Legacy or activity-seen MCP clients not already represented by an OAuth grant or token
    for (const [key, act] of activityByKey.entries()) {
      if (matchedActivityKeys.has(key)) continue;
      if (key === "unknown") continue;
      const isLegacy = !act.fetchedToolsList;
      cards.push({
        uid: `client:${key}`,
        id: key,
        kind: isLegacy ? "legacy" : "activity",
        name: act.name,
        scopes: act.proposals > 0 ? [READ, PROPOSE] : [READ],
        lastSeen: act.lastSeen,
        reads: act.reads,
        proposals: act.proposals,
        isLegacy,
      });
    }

    return cards.filter((c) => !removedIds[c.uid]);
  }, [grants, tokens, activityByKey, removedIds]);

  useEffect(() => {
    onAssistantsCountChange?.(assistantCards.length);
  }, [assistantCards.length, onAssistantsCountChange]);

  const handleModeChange = (card, nextMode) => {
    setModeOverrides((prev) => ({ ...prev, [card.uid]: nextMode }));
    setSelectedMatrixMode(nextMode);
    const currentServerMode = scopesToAutonomyMode(card.scopes);
    if (nextMode !== currentServerMode) {
      setScopeGuidanceId(card.uid);
    } else if (scopeGuidanceId === card.uid) {
      setScopeGuidanceId(null);
    }
  };

  const handleDisconnect = async (card) => {
    if (card.kind === "oauth") {
      setDisconnectingId(card.uid);
      try {
        await revokeConnectedApp(card.id);
        setDisconnectConfirmId(null);
        toast({
          title: `${card.name} disconnected`,
          description:
            "It can no longer get new access. A request already in flight may continue for up to 10 minutes.",
          variant: "success",
        });
        await loadAll();
      } catch (err) {
        toast({
          title: "Failed to disconnect assistant",
          description: err.message,
          variant: "destructive",
        });
      } finally {
        setDisconnectingId(null);
      }
      return;
    }

    setPausedIds((prev) => ({ ...prev, [card.uid]: !prev[card.uid] }));
    setDisconnectConfirmId(null);
    toast({
      title: pausedIds[card.uid] ? `${card.name} resumed` : `${card.name} paused locally`,
      description:
        card.kind === "token"
          ? "To permanently stop a bearer token on the server, press and hold Revoke."
          : "Activity tracking paused. Re-connect anytime from your assistant client.",
    });
  };

  const handleHoldRevoke = async (card) => {
    if (card.kind === "token") {
      try {
        await revokeToken(card.id);
        toast({
          title: `${card.name} token revoked`,
          description: "Anything using this token stops working straight away.",
          variant: "success",
        });
        await loadAll();
      } catch (err) {
        toast({
          title: "Failed to revoke token",
          description: err.message,
          variant: "destructive",
        });
      }
      return;
    }

    if (card.kind === "oauth") {
      try {
        await revokeConnectedApp(card.id);
        toast({
          title: `${card.name} access revoked`,
          description:
            "It can no longer get new access. A request already in flight may continue for up to 10 minutes.",
          variant: "success",
        });
        await loadAll();
      } catch (err) {
        toast({
          title: "Failed to revoke connection",
          description: err.message,
          variant: "destructive",
        });
      }
      return;
    }

    // Legacy / activity-only card revoke clears it from active list
    setRemovedIds((prev) => ({ ...prev, [card.uid]: true }));
    toast({
      title: `${card.name} revoked`,
      description: "Client session entry cleared.",
      variant: "success",
    });
  };

  const handleRemoveWithUndo = (card) => {
    setRemovedIds((prev) => ({ ...prev, [card.uid]: true }));
    const record = { undone: false };
    undoRefs.current.set(card.uid, record);

    toast({
      title: `Removed ${card.name} from view`,
      description: "Clears history from this list. Undo within 8s.",
      duration: UNDO_WINDOW_MS,
      action: (
        <ToastAction
          altText={`Undo removing ${card.name}`}
          onClick={() => {
            record.undone = true;
            setRemovedIds((prev) => {
              const next = { ...prev };
              delete next[card.uid];
              return next;
            });
          }}
        >
          Undo
        </ToastAction>
      ),
      onClose: () => {
        undoRefs.current.delete(card.uid);
      },
    });
  };

  const handleGenerateToken = async (e) => {
    e?.preventDefault();
    setGenerating(true);
    try {
      const scopes = autonomyModeToScopes(newTokenMode);
      const created = await createToken(newLabel.trim() || "Unnamed token", scopes);
      setRevealed(created);
    } catch (err) {
      toast({
        title: "Failed to generate token",
        description: err.message,
        variant: "destructive",
      });
    } finally {
      setGenerating(false);
    }
  };

  const handleCopyRevealed = async () => {
    if (!revealed?.token) return;
    await navigator.clipboard?.writeText(revealed.token);
  };

  const handleDoneReveal = () => {
    setRevealed(null);
    setNewLabel("");
    setNewTokenMode("propose");
    loadAll();
  };

  const matrixRows = useMemo(
    () => buildEffectiveMatrixRows(capabilities, selectedMatrixMode),
    [capabilities, selectedMatrixMode],
  );

  // Context efficiency & Watchtower activity breakdown (secondary, quiet)
  const efficiencySummary = useMemo(() => {
    const clients = Array.from(activityByKey.values()).filter((c) => c.key !== "unknown");
    const totalReads = clients.reduce((sum, c) => sum + c.reads + c.proposals, 0);
    const tokensReturned = Number(
      watchtower?.assistant?.tokens_returned ??
        clients.reduce((sum, c) => sum + c.tokensReturned, 0),
    );
    const tokensBaseline = Number(
      watchtower?.assistant?.tokens_baseline ??
        clients.reduce((sum, c) => sum + c.tokensBaseline, 0),
    );
    const savedPct =
      typeof watchtower?.assistant?.saved_pct === "number"
        ? watchtower.assistant.saved_pct
        : tokensBaseline > 0
          ? Math.round(Math.max(0, Math.min(100, (1 - tokensReturned / tokensBaseline) * 100)))
          : 0;
    const staleClients = clients.filter((c) => c.calls > 0 && !c.fetchedToolsList);
    return {
      clients,
      totalReads,
      tokensReturned,
      tokensBaseline,
      savedPct,
      staleClients,
    };
  }, [activityByKey, watchtower]);

  return (
    <div data-slot="assistants-panel" className="space-y-5">
      {/* Top Action Row */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="text-[13px] text-muted-foreground">
          {assistantCards.length > 0 ? (
            <span className="tabular-nums">
              {assistantCards.length} connected{" "}
              {assistantCards.length === 1 ? "assistant" : "assistants"} · Scoped read, propose, and
              guarded write
            </span>
          ) : (
            <span>No assistants connected yet. Connect via browser sign-in or generate a scoped token below.</span>
          )}
        </div>
        {onConnect && (
          <Button
            variant="default"
            size="sm"
            onClick={onConnect}
            className="w-full shrink-0 sm:w-auto"
          >
            <PlusIcon size={15} weight="regular" aria-hidden="true" />
            Connect an assistant
          </Button>
        )}
      </div>

      {/* Loading / Errors */}
      {loading && (
        <div role="status" className="flex items-center justify-center gap-2 rounded-lg border border-border bg-card py-8 text-sm text-muted-foreground">
          <CircleNotchIcon size={18} weight="regular" className="animate-spin" aria-hidden="true" />
          <span>Loading connected assistants…</span>
        </div>
      )}

      {!loading && appsError && (
        <p role="alert" className="rounded-lg border border-destructive-border bg-destructive-tint px-4 py-3 text-xs text-destructive-ink">
          {appsError}
        </p>
      )}
      {!loading && tokensError && (
        <p role="alert" className="rounded-lg border border-destructive-border bg-destructive-tint px-4 py-3 text-xs text-destructive-ink">
          {tokensError}
        </p>
      )}

      {/* Dedicated Assistant Cards (OAuth + Scoped Tokens + Legacy Clients) */}
      {!loading && assistantCards.length > 0 && (
        <div className="space-y-3" data-slot="assistant-cards-list">
          {assistantCards.map((card) => {
            const serverMode = scopesToAutonomyMode(card.scopes);
            const effectiveMode = modeOverrides[card.uid] ?? serverMode;
            const modeMeta = getAutonomyModeMeta(effectiveMode);
            const isPaused = Boolean(pausedIds[card.uid]);
            const isConfirmingDisconnect = disconnectConfirmId === card.uid;
            const selectLabelId = `lbl-autonomy-${card.uid}`;

            const metaParts = [];
            if (card.lastSeen) metaParts.push(`Last seen ${formatRelativeTime(card.lastSeen)}`);
            else if (card.createdAt) metaParts.push(`Created ${formatDate(card.createdAt)}`);
            if (card.reads > 0) metaParts.push(`${card.reads} ${card.reads === 1 ? "read" : "reads"}`);
            if (card.proposals > 0) {
              metaParts.push(`${card.proposals} ${card.proposals === 1 ? "proposal" : "proposals"}`);
            }
            if (card.kind === "token" && !card.lastUsedAt && !card.lastSeen) {
              metaParts.push("Not used yet");
            }
            if (card.expiresAt && formatDate(card.expiresAt)) {
              metaParts.push(`Expires ${formatDate(card.expiresAt)}`);
            }
            if (card.isLegacy) {
              metaParts.push("Older client · Update app to enable skills");
            }

            return (
              <article
                key={card.uid}
                data-slot="assistant-card"
                data-assistant-kind={card.kind}
                data-guide={card.kind === "oauth" ? "app" : undefined}
                className="rounded-lg border border-border bg-card"
              >
                {/* Card Top: Identity + Plain MCP tag + Custom AlignedSelect Autonomy */}
                <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="truncate text-[14.5px] font-semibold leading-[1.3] text-foreground">
                        {card.name}
                      </h2>
                      <Badge variant="verdigris" mark>
                        MCP
                      </Badge>
                      {isPaused && <Badge variant="warning">Paused</Badge>}
                    </div>
                    <p className="text-xs leading-[1.4] text-muted-foreground tabular-nums">
                      {metaParts.length > 0 ? metaParts.join(" · ") : modeMeta.description}
                    </p>
                  </div>

                  <div className="flex w-full flex-col gap-1.5 sm:w-auto sm:flex-row sm:items-center sm:gap-2.5">
                    <span
                      id={selectLabelId}
                      className="text-xs font-medium leading-[1.3] text-muted-foreground"
                    >
                      Autonomy
                    </span>
                    <AlignedSelect
                      aria-label={`Autonomy mode for ${card.name}`}
                      value={effectiveMode}
                      onValueChange={(next) => handleModeChange(card, next)}
                      options={AUTONOMY_MODES}
                      align="end"
                      className="w-full sm:w-auto [&>button]:w-full sm:[&>button]:w-auto"
                    />
                  </div>
                </div>

                {/* Honest scope-change guidance when user previews a different mode */}
                {scopeGuidanceId === card.uid && effectiveMode !== serverMode && (
                  <div
                    role="status"
                    className="mx-4 mb-3 rounded-md border border-border bg-secondary/50 px-3 py-2 text-xs leading-[1.4] text-muted-foreground"
                  >
                    Previewing <strong className="font-medium text-foreground">{modeMeta.label}</strong>{" "}
                    in the Scope → Tool Matrix below.{" "}
                    {card.kind === "oauth"
                      ? "To apply a new scope to an OAuth connection, disconnect and re-authorize this assistant."
                      : "Scoped tokens are immutable once minted — generate a replacement token below and revoke this one."}
                  </div>
                )}

                {/* Card Bottom: Consequence copy + Distinct Disconnect / Hold-to-Revoke / Remove */}
                <div className="flex flex-col gap-3 border-t border-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <p className="min-w-0 flex-1 text-xs leading-[1.4] text-muted-foreground">
                    {isConfirmingDisconnect
                      ? card.kind === "oauth"
                        ? "Disconnecting stops new access immediately. An active token in flight may continue for up to 10 minutes."
                        : "Pause local tracking for this client. Hold Revoke to permanently invalidate its credential."
                      : card.isLegacy
                        ? "Older client · Update app to enable skills and direct proposals."
                        : "Disconnect pauses access; Revoke invalidates token; Remove clears history."}
                  </p>

                  {isConfirmingDisconnect ? (
                    <div className="grid grid-cols-2 gap-2 sm:flex sm:shrink-0 sm:items-center">
                      <Button
                        variant="destructive"
                        size="sm"
                        onClick={() => handleDisconnect(card)}
                        disabled={disconnectingId === card.uid}
                        className="w-full sm:w-auto"
                      >
                        {disconnectingId === card.uid ? (
                          <CircleNotchIcon size={14} weight="regular" className="animate-spin" aria-hidden="true" />
                        ) : (
                          "Confirm disconnect"
                        )}
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setDisconnectConfirmId(null)}
                        disabled={disconnectingId === card.uid}
                        className="w-full sm:w-auto"
                      >
                        Cancel
                      </Button>
                    </div>
                  ) : (
                    <div className="flex flex-col gap-2 sm:flex-row sm:shrink-0 sm:items-center">
                      <div className="grid grid-cols-1 gap-2 min-[360px]:grid-cols-2 sm:flex sm:items-center">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() =>
                            card.kind === "oauth"
                              ? setDisconnectConfirmId(card.uid)
                              : handleDisconnect(card)
                          }
                          aria-label={`Disconnect ${card.name}`}
                          className="w-full sm:w-auto"
                        >
                          {isPaused ? "Resume" : "Disconnect"}
                        </Button>

                        <HoldConfirmButton
                          label={
                            <>
                              <ProhibitIcon size={14} weight="regular" aria-hidden="true" />
                              <span>Hold to revoke</span>
                            </>
                          }
                          confirmedLabel="Revoked"
                          durationMs={1200}
                          onConfirm={() => handleHoldRevoke(card)}
                          aria-label={`Hold for 1.2 seconds to revoke ${card.name}`}
                          className="w-full sm:w-auto"
                        />
                      </div>

                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleRemoveWithUndo(card)}
                        aria-label={`Remove ${card.name}`}
                        className="w-full sm:w-auto"
                      >
                        Remove
                      </Button>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Paired 2-Column Governance Grid (Equalized Header Heights) */}
      <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
        {/* Card 1: Scope-to-Tool Effective Access Matrix */}
        <section
          aria-label="Effective Scope to Tool Matrix"
          data-slot="scope-tool-matrix"
          className="overflow-hidden rounded-lg border border-border bg-card"
        >
          <div
            data-slot="governance-card-header"
            className="flex min-h-[46px] items-center justify-between gap-2 border-b border-border px-4 py-2.5"
          >
            <h2 className="text-[13.5px] font-semibold leading-[1.3] text-foreground">
              Effective Scope → Tool Matrix
            </h2>
            <Badge variant="neutral">Enforced</Badge>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-[12.5px]">
              <thead>
                <tr className="border-b border-border bg-secondary/40 text-[11px] font-medium uppercase tracking-[0.04em] text-muted-foreground">
                  <th className="px-3 py-2 font-medium sm:px-4">Tool / Action</th>
                  <th className="hidden px-3 py-2 font-medium min-[360px]:table-cell">Scope</th>
                  <th className="px-3 py-2 text-right font-medium sm:px-4">Effect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {matrixRows.map((row) => (
                  <tr key={row.id}>
                    <td
                      className={`px-3 py-2.5 sm:px-4 ${
                        row.emphasis ? "font-semibold text-foreground" : "font-mono text-xs text-foreground"
                      }`}
                    >
                      <span>{row.toolsLabel}</span>
                      <span className="mt-0.5 block font-sans text-[11px] font-normal text-muted-foreground min-[360px]:hidden">
                        Scope: {row.scopeLabel}
                      </span>
                    </td>
                    <td className="hidden px-3 py-2.5 font-mono text-xs text-muted-foreground min-[360px]:table-cell">
                      {row.scopeLabel}
                    </td>
                    <td className="px-3 py-2.5 text-right sm:px-4">
                      <Badge variant={row.variant}>{row.effect}</Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Card 2: Context Efficiency & Watchtower Activity (Quiet Secondary Detail) */}
        <section
          aria-label="Context efficiency"
          data-slot="context-efficiency-card"
          className="overflow-hidden rounded-lg border border-border bg-card"
        >
          <div
            data-slot="governance-card-header"
            className="flex min-h-[46px] items-center justify-between gap-2 border-b border-border px-4 py-2.5"
          >
            <h2 className="text-[13.5px] font-semibold leading-[1.3] text-foreground">
              Context efficiency
            </h2>
            <Badge variant="neutral" className="tabular-nums">
              {efficiencySummary.tokensBaseline > 0
                ? `${Math.round(efficiencySummary.savedPct)}% smaller`
                : `${efficiencySummary.totalReads} reads`}
            </Badge>
          </div>

          <div className="space-y-3.5 p-4">
            <p className="text-xs leading-[1.4] text-muted-foreground tabular-nums">
              {efficiencySummary.totalReads > 0
                ? `${efficiencySummary.tokensReturned.toLocaleString()}t returned · ${Math.round(
                    efficiencySummary.savedPct,
                  )}% smaller than full scope across ${efficiencySummary.totalReads} ${
                    efficiencySummary.totalReads === 1 ? "read" : "reads"
                  }.`
                : "Token savings and per-client tool activity appear here once an assistant reads your persona."}
            </p>

            {efficiencySummary.clients.length > 0 && (
              <div className="space-y-3">
                {efficiencySummary.clients.slice(0, 4).map((client) => {
                  const calls = Math.max(1, client.reads + client.proposals);
                  const avgTokens =
                    client.tokensReturned > 0 ? Math.round(client.tokensReturned / calls) : null;
                  const savedRatio =
                    client.tokensBaseline > 0
                      ? Math.max(
                          6,
                          Math.min(
                            100,
                            Math.round((1 - client.tokensReturned / client.tokensBaseline) * 100),
                          ),
                        )
                      : 0;
                  return (
                    <div key={client.key} className="space-y-1.5">
                      <div className="flex items-baseline justify-between gap-2 text-[12.5px]">
                        <span className="min-w-0 truncate font-medium text-foreground">
                          {client.name}{" "}
                          <span className="font-normal text-muted-foreground tabular-nums">
                            ({client.reads + client.proposals}{" "}
                            {client.reads + client.proposals === 1 ? "read" : "reads"})
                          </span>
                        </span>
                        <span className="shrink-0 font-mono text-[11.5px] text-muted-foreground tabular-nums">
                          {avgTokens !== null ? `${avgTokens}t avg` : formatRelativeTime(client.lastSeen) || "Active"}
                        </span>
                      </div>
                      <div className="h-[3px] w-full overflow-hidden rounded-[var(--r-meter)] bg-[var(--meter-track)]">
                        <div
                          className="h-full rounded-[var(--r-meter)] bg-[var(--meter-fill)]"
                          style={{ width: `${savedRatio || 35}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {efficiencySummary.staleClients.length > 0 && (
              <div className="flex items-start gap-2 rounded-md border border-warning-border bg-warning-tint px-3 py-2 text-xs text-warning-ink">
                <WarningIcon size={14} weight="regular" className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>
                  {efficiencySummary.staleClients.map((c) => c.name).join(", ")} has not refreshed
                  tool metadata recently. Restart or update that client to pick up new skills.
                </span>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Generate Scoped Bearer Token Card */}
      <section
        aria-labelledby="generate-token-heading"
        data-slot="generate-token-card"
        className="rounded-lg border border-border bg-card p-4"
      >
        {revealed ? (
          <div className="space-y-4">
            <div className="flex items-center gap-2 rounded-md border border-border bg-secondary/50 p-3 text-sm">
              <CheckIcon size={16} weight="regular" className="shrink-0 text-primary" aria-hidden="true" />
              <span>
                Token <strong>{revealed.label}</strong> created.
              </span>
            </div>
            <div className="space-y-2">
              <Label>Token</Label>
              <div className="select-all break-all rounded-md border border-border bg-secondary/50 p-3 font-mono text-sm">
                {revealed.token}
              </div>
              <SwapActionButton
                variant="secondary"
                idleLabel={
                  <>
                    <CopyIcon size={14} weight="regular" aria-hidden="true" />
                    <span>Copy token</span>
                  </>
                }
                doneLabel="Copied"
                onAction={handleCopyRevealed}
                className="w-full"
              />
            </div>
            <div className="flex gap-2 rounded-md border border-border p-3 text-xs text-muted-foreground">
              <KeyIcon size={16} weight="regular" className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>
                This token won&apos;t be shown again. Save it in a password manager or somewhere safe.
              </span>
            </div>
            <Button className="w-full" onClick={handleDoneReveal}>
              Done
            </Button>
          </div>
        ) : (
          <form onSubmit={handleGenerateToken} className="space-y-4">
            <div className="space-y-1">
              <h2 id="generate-token-heading" className="text-[14.5px] font-semibold text-foreground">
                Generate scoped token
              </h2>
              <p className="text-xs leading-[1.4] text-muted-foreground">
                For CLI or desktop assistants that cannot sign in through a browser. Give each
                client its own token so you can revoke one without affecting the rest.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="new-token-label" className="text-xs font-medium">
                  Assistant name
                </Label>
                <Input
                  id="new-token-label"
                  placeholder="e.g. Cursor or Claude Code"
                  value={newLabel}
                  onChange={(e) => setNewLabel(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <span id="new-token-mode-label" className="block text-xs font-medium text-foreground">
                  Autonomy mode
                </span>
                <AlignedSelect
                  aria-label="New token autonomy mode"
                  value={newTokenMode}
                  onValueChange={setNewTokenMode}
                  options={AUTONOMY_MODES}
                  align="start"
                  className="w-full [&>button]:w-full"
                />
              </div>
            </div>

            <Button type="submit" disabled={generating} className="w-full sm:w-auto">
              {generating ? (
                <>
                  <CircleNotchIcon size={14} weight="regular" className="animate-spin" aria-hidden="true" />
                  Generating…
                </>
              ) : (
                "Generate token"
              )}
            </Button>
          </form>
        )}
      </section>
    </div>
  );
}
