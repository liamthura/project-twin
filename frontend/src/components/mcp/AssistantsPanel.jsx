import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CaretDownIcon,
  CheckIcon,
  CircleNotchIcon,
  CopyIcon,
  KeyIcon,
  MagnifyingGlassIcon,
  PlusIcon,
  ProhibitIcon,
} from "@phosphor-icons/react";

import { FOCUS_RING } from "@/components/controls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { HoldConfirmButton } from "@/components/ui/hold-confirm-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AlignedSelect } from "@/components/ui/select";
import { SwapActionButton } from "@/components/ui/swap-action-button";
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
  scopesToAutonomyMode,
} from "@/lib/scopes.js";
import { getWatchtower } from "@/lib/watchtower.js";
import { formatInstant } from "@/renderers/isoDate";

const DAY_MS = 24 * 60 * 60 * 1000;

const FALLBACK_TOOLS = [
  { name: "prime", scope: READ, read_only: true },
  { name: "get_context", scope: READ, read_only: true },
  { name: "search_context", scope: READ, read_only: true },
  { name: "get_entity", scope: READ, read_only: true },
  { name: "propose_update", scope: PROPOSE, read_only: false },
  { name: "persona_modify", scope: WRITE, read_only: false },
];

const STATUS_META = {
  active: { label: "Active", variant: "verdigris", square: "verdigris", rank: 0 },
  idle: { label: "Idle", variant: "neutral", square: "cobalt", rank: 1 },
  expired: { label: "Expired", variant: "clay", square: "clay", rank: 2 },
  unused: { label: "Never used", variant: "secondary", square: "muted", rank: 3 },
};

const LEGACY_META = { label: "Legacy", variant: "clay", square: "clay" };

const SCOPE_META = {
  read: {
    label: "Read only",
    variant: "neutral",
    desc: "Reads allowed persona sections only.",
  },
  propose: {
    label: "Read + Propose",
    variant: "cobalt",
    desc: "Reads persona and queues suggestions in Review.",
  },
  write: {
    label: "Guarded write",
    variant: "clay",
    desc: "Direct edits screened by Memory Integrity Guard.",
  },
};

const FILTERS = [
  ["all", "All"],
  ["active", "Active"],
  ["idle", "Idle"],
  ["unused", "Unused"],
];

const formatDate = (iso) => formatInstant(iso) || null;

function normaliseClientKey(name) {
  return String(name || "")
    .toLowerCase()
    .replace(/\s+\d[\w.-]*$/, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function shortHandle(value) {
  const clean = String(value || "").replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
  return clean.slice(-4) || "----";
}

function parseTime(iso) {
  if (!iso) return null;
  const ts = Date.parse(iso);
  return Number.isNaN(ts) ? null : ts;
}

function formatRelative(iso) {
  if (!iso) return null;
  const ts = parseTime(iso);
  if (ts === null) return formatDate(iso);
  const diffMin = Math.max(0, Math.round((Date.now() - ts) / 60000));
  if (diffMin < 1) return "just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.round(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  return formatDate(iso) || `${diffDay}d ago`;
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
    if (row.last_seen && (!prev.lastSeen || row.last_seen > prev.lastSeen)) {
      prev.lastSeen = row.last_seen;
    }
    byKey.set(key, prev);
  }
  return byKey;
}

function buildScopeMatrixRows(capabilities) {
  const tools =
    Array.isArray(capabilities?.tools) && capabilities.tools.length > 0
      ? capabilities.tools
      : FALLBACK_TOOLS;
  const namesFor = (predicate) => {
    const names = tools.filter(predicate).map((t) => t.name);
    return names.length > 0 ? names.join(", ") : "None";
  };
  return [
    {
      key: "read",
      scopeLabel: SCOPE_META.read.label,
      scopeVariant: SCOPE_META.read.variant,
      toolsLabel: namesFor((t) => t.read_only || t.scope === READ),
      boundary: "Read only",
    },
    {
      key: "propose",
      scopeLabel: SCOPE_META.propose.label,
      scopeVariant: SCOPE_META.propose.variant,
      toolsLabel: namesFor((t) => t.scope === PROPOSE),
      boundary: "Queued in Review",
    },
    {
      key: "write",
      scopeLabel: SCOPE_META.write.label,
      scopeVariant: SCOPE_META.write.variant,
      toolsLabel: namesFor((t) => t.scope === WRITE),
      boundary: "Integrity Guard screened",
    },
    {
      key: "quarantine",
      scopeLabel: "Quarantine release",
      scopeVariant: "destructive",
      toolsLabel: "None (MCP disabled)",
      boundary: "Browser only",
    },
  ];
}

function effectiveStatusTag(row) {
  return row.isLegacy ? LEGACY_META : STATUS_META[row.status] || STATUS_META.unused;
}

function lastActiveLabel(row) {
  const relative = row.lastUsedAt ? formatRelative(row.lastUsedAt) : null;
  if (row.status === "active") {
    if (row.hasActiveToken) {
      return relative ? `Active token · ${relative}` : "Active token";
    }
    return relative ? `Last used ${relative}` : "Active";
  }
  if (row.status === "idle") {
    return relative ? `Last used ${relative}` : "Idle";
  }
  if (row.status === "expired") {
    const expires = formatDate(row.expires_at);
    return expires ? `Expired · ${expires}` : "Expired";
  }
  const created = formatDate(row.created_at);
  return created ? `Never used · ${created}` : "Never used";
}

function detailStatusText(row) {
  const relative = row.lastUsedAt ? formatRelative(row.lastUsedAt) : null;
  const reads = `${row.reads} ${row.reads === 1 ? "read" : "reads"}`;
  const proposals =
    row.proposals > 0
      ? ` · ${row.proposals} ${row.proposals === 1 ? "proposal" : "proposals"}`
      : "";
  if (row.status === "expired") {
    return `Expired · ${reads}${proposals}`;
  }
  if (row.hasActiveToken) {
    return `Active token${relative ? ` · last issued ${relative}` : ""} · ${reads}${proposals}`;
  }
  if (row.lastUsedTs) {
    return `${row.status === "active" ? "Active" : "Idle"} · last used ${relative} · ${reads}${proposals}`;
  }
  return `No tokens issued / never used${reads === "0 reads" ? "" : ` · ${reads}`}`;
}

function AssistantRow({ row, expanded, onToggle, onRevoke }) {
  const scope = SCOPE_META[row.scopeKey] || SCOPE_META.read;
  const status = effectiveStatusTag(row);
  const detailId = `assistant-detail-${row.uid}`;
  const created = formatDate(row.created_at);
  const expires = row.expires_at ? formatDate(row.expires_at) : null;
  const consequence =
    row.kind === "oauth"
      ? "Revoking OAuth consent stops new tokens immediately; an active token ends within 10 minutes. To change scopes, revoke and reconnect."
      : "Revoking this bearer token invalidates it immediately. Generate a new scoped token to change permissions.";
  const revokeLabel =
    row.kind === "oauth" ? "Hold to revoke consent" : "Hold to revoke token";
  const ariaRevokeLabel =
    row.kind === "oauth"
      ? `Hold for 1.2 seconds to revoke OAuth consent for ${row.name} ${row.handle}`
      : `Hold for 1.2 seconds to revoke bearer token for ${row.name} ${row.handle}`;

  return (
    <article
      className="mygist-asst-row-wrap"
      data-slot="assistant-row"
      data-assistant-kind={row.kind}
      data-assistant-status={row.status}
      data-assistant-uid={row.uid}
      data-guide={row.kind === "oauth" ? "app" : undefined}
    >
      <button
        type="button"
        className="mygist-asst-row-btn"
        aria-expanded={expanded}
        aria-controls={detailId}
        onClick={onToggle}
      >
        <span className="mygist-asst-identity">
          <span
            className={`mygist-status-square tone-${status.square}`}
            aria-hidden="true"
          />
          <span className="mygist-asst-name-col">
            <span className="mygist-asst-name">{row.name}</span>
            <span className="mygist-asst-handle">
              {row.handle} · {row.authLabel}
            </span>
          </span>
        </span>
        <span className="mygist-asst-status-col">
          <Badge variant={status.variant}>{status.label}</Badge>
        </span>
        <span className="mygist-asst-scope-col">
          <Badge variant={scope.variant}>{scope.label}</Badge>
        </span>
        <span className="mygist-asst-last tabular-nums">{lastActiveLabel(row)}</span>
        <CaretDownIcon
          size={14}
          weight="regular"
          className="mygist-asst-chev"
          aria-hidden="true"
        />
      </button>

      {expanded && (
        <div
          id={detailId}
          className="mygist-asst-detail"
          data-slot="assistant-detail"
        >
          <div className="mygist-asst-meta-grid">
            <div className="mygist-asst-meta-item">
              <span className="mygist-asst-meta-k">Credential</span>
              <span className="mygist-asst-meta-v">
                {row.kind === "oauth" ? "OAuth 2.1 grant" : "Scoped Bearer Token"}
              </span>
            </div>
            <div className="mygist-asst-meta-item">
              <span className="mygist-asst-meta-k">
                {row.kind === "oauth" ? "Grant / Client ID" : "Token / Handle ID"}
              </span>
              <span className="mygist-asst-meta-v font-mono">
                {row.kind === "oauth" ? `${row.id} · ${row.clientId}` : row.id}
              </span>
            </div>
            <div className="mygist-asst-meta-item">
              <span className="mygist-asst-meta-k">Created / Expires</span>
              <span className="mygist-asst-meta-v tabular-nums">
                {created || "Unknown"} · {expires || "No expiry"}
              </span>
            </div>
            <div className="mygist-asst-meta-item">
              <span className="mygist-asst-meta-k">Token &amp; activity status</span>
              <span className="mygist-asst-meta-v tabular-nums">
                {detailStatusText(row)}
              </span>
            </div>
          </div>

          <div className="text-[12.5px] leading-[1.45] text-foreground">
            <strong>Granted scope:</strong>{" "}
            <Badge variant={scope.variant} className="mx-1 align-middle">
              {scope.label}
            </Badge>
            <span className="text-muted-foreground">
              {scope.desc} To change scopes, revoke this grant and reconnect.
            </span>
          </div>

          <div className="mygist-asst-detail-footer">
            <span className="mygist-asst-consequence">{consequence}</span>
            <HoldConfirmButton
              label={
                <>
                  <ProhibitIcon size={14} weight="regular" aria-hidden="true" />
                  <span>{revokeLabel}</span>
                </>
              }
              confirmedLabel="Revoked"
              durationMs={1200}
              onConfirm={() => onRevoke(row)}
              aria-label={ariaRevokeLabel}
              className="w-full sm:w-auto"
            />
          </div>
        </div>
      )}
    </article>
  );
}

/**
 * MCP Control Room — Connected Assistants ledger (#/mcp/assistants).
 *
 * MYGIST-35: compact scannable ledger (50px desktop / >=58px mobile) grouped
 * by client family with a Recent flat toggle, --field-* search, All/Active/
 * Idle/Unused filter driven by watchtower.grant_status + tokens.last_used_at +
 * mcp_activity, read-only scope micro-rects, one collapsible Scope Matrix,
 * inline accordion detail, and 1.2s Hold-to-Confirm server revoke.
 *
 * Fake client-only Paused/Remove and the non-saving per-card Autonomy
 * dropdown are intentionally removed — only server-backed actions remain.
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

  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [view, setView] = useState("grouped");
  const [scopeMatrixOpen, setScopeMatrixOpen] = useState(false);
  const [expandedRows, setExpandedRows] = useState(() => new Set());
  const [collapsedFamilies, setCollapsedFamilies] = useState(() => new Set());
  const [showAllUnusedFamilies, setShowAllUnusedFamilies] = useState(() => new Set());
  const [pastActivityOpen, setPastActivityOpen] = useState(false);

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

    if (appsRes.status === "fulfilled") {
      setGrants(Array.isArray(appsRes.value) ? appsRes.value : []);
    } else {
      setAppsError(appsRes.reason?.message || "Could not load connected apps.");
    }

    if (tokensRes.status === "fulfilled") {
      setTokens(Array.isArray(tokensRes.value) ? tokensRes.value : []);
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

  const grantStatus =
    watchtower?.grant_status && typeof watchtower.grant_status === "object"
      ? watchtower.grant_status
      : null;

  const { rows, pastActivity, counts } = useMemo(() => {
    const matchedActivityKeys = new Set();
    const nextRows = [];

    for (const grant of grants) {
      const norm = normaliseClientKey(grant.clientName);
      const act = activityByKey.get(norm) || null;
      if (act) matchedActivityKeys.add(act.key);

      const gs =
        (grantStatus && (grantStatus[grant.clientId] || grantStatus[grant.id])) || null;
      const lastTokenAt = gs?.last_token_at || null;
      const hasActiveToken = gs?.has_active_token === true;
      // grant_status is the per-grant truth once PR 1's /api/watchtower field
      // lands (never-used consents are omitted from the map). Until then
      // (/api/watchtower has no map) fall back defensively to client-level
      // activity so the panel still renders truthful states.
      const lastUsedAt = grantStatus ? lastTokenAt : act?.lastSeen || null;
      const lastUsedTs = parseTime(lastUsedAt);
      const recent = lastUsedTs !== null && Date.now() - lastUsedTs <= DAY_MS;
      const status =
        hasActiveToken || recent ? "active" : lastUsedTs !== null ? "idle" : "unused";
      const isLegacy = Boolean(
        grant.legacy ||
          grant.protocolVersion === "2025-11-25" ||
          (act && act.calls > 0 && !act.fetchedToolsList),
      );
      const scopes = grant.scopes || [READ];

      nextRows.push({
        uid: `grant:${grant.id}`,
        id: grant.id,
        clientId: grant.clientId || grant.id,
        kind: "oauth",
        authLabel: "OAuth consent",
        name: grant.clientName || grant.clientId || "Connected assistant",
        family: grant.clientName || grant.clientId || "Connected assistant",
        handle: `#${shortHandle(grant.id || grant.clientId)}`,
        scopes,
        scopeKey: scopesToAutonomyMode(scopes),
        created_at: grant.createdAt,
        expires_at: null,
        lastUsedAt,
        lastUsedTs,
        hasActiveToken,
        status,
        isLegacy,
        reads: act?.reads ?? 0,
        proposals: act?.proposals ?? 0,
      });
    }

    for (const tok of tokens) {
      const norm = normaliseClientKey(tok.label);
      const act = activityByKey.get(norm) || null;
      if (act) matchedActivityKeys.add(act.key);

      const expiresTs = parseTime(tok.expires_at);
      const expired = expiresTs !== null && expiresTs <= Date.now();
      const lastUsedTs = parseTime(tok.last_used_at);
      const recent = lastUsedTs !== null && Date.now() - lastUsedTs <= DAY_MS;
      const status = expired
        ? "expired"
        : recent
          ? "active"
          : lastUsedTs !== null
            ? "idle"
            : "unused";
      const isLegacy = Boolean(
        tok.legacy ||
          tok.protocol_version === "2025-11-25" ||
          (act && act.calls > 0 && !act.fetchedToolsList),
      );
      const scopes = tok.scopes || [READ];

      nextRows.push({
        uid: `token:${tok.id}`,
        id: tok.id,
        clientId: tok.id,
        kind: "token",
        authLabel: "Bearer token",
        name: tok.label || "Unnamed token",
        family: "Bearer tokens",
        handle: `tok_${shortHandle(tok.id)}`,
        scopes,
        scopeKey: scopesToAutonomyMode(scopes),
        created_at: tok.created_at,
        expires_at: tok.expires_at,
        lastUsedAt: tok.last_used_at || null,
        lastUsedTs,
        hasActiveToken: false,
        status,
        isLegacy,
        reads: act?.reads ?? 0,
        proposals: act?.proposals ?? 0,
      });
    }

    nextRows.sort((a, b) => {
      const rankDiff =
        (STATUS_META[a.status]?.rank ?? 9) - (STATUS_META[b.status]?.rank ?? 9);
      if (rankDiff !== 0) return rankDiff;
      const aTs = a.lastUsedTs ?? parseTime(a.created_at) ?? 0;
      const bTs = b.lastUsedTs ?? parseTime(b.created_at) ?? 0;
      return bTs - aTs;
    });

    const past = Array.from(activityByKey.values())
      .filter((act) => act.key !== "unknown" && !matchedActivityKeys.has(act.key))
      .sort((a, b) => String(b.lastSeen || "").localeCompare(String(a.lastSeen || "")));

    return {
      rows: nextRows,
      pastActivity: past,
      counts: {
        all: nextRows.length,
        active: nextRows.filter((r) => r.status === "active").length,
        idle: nextRows.filter((r) => r.status === "idle" || r.status === "expired").length,
        unused: nextRows.filter((r) => r.status === "unused").length,
      },
    };
  }, [grants, tokens, activityByKey, grantStatus]);

  useEffect(() => {
    onAssistantsCountChange?.(rows.length);
  }, [rows.length, onAssistantsCountChange]);

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows
      .filter((row) => {
        if (statusFilter === "all") return true;
        if (statusFilter === "idle") return row.status === "idle" || row.status === "expired";
        return row.status === statusFilter;
      })
      .filter((row) => {
        if (!q) return true;
        const haystack = `${row.name} ${row.handle} ${row.clientId} ${row.id} ${row.authLabel} ${row.family}`;
        return haystack.toLowerCase().includes(q);
      });
  }, [rows, statusFilter, query]);

  const groupedFamilies = useMemo(() => {
    const groups = new Map();
    for (const row of filteredRows) {
      if (!groups.has(row.family)) groups.set(row.family, []);
      groups.get(row.family).push(row);
    }
    return Array.from(groups.entries());
  }, [filteredRows]);

  const isFiltering = statusFilter !== "all" || query.trim().length > 0;

  const toggleInSet = (setter, key) => {
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleHoldRevoke = async (row) => {
    try {
      if (row.kind === "token") {
        await revokeToken(row.id);
        toast({
          title: `${row.name} token revoked`,
          description: "Anything using this token stops working straight away.",
          variant: "success",
        });
      } else {
        await revokeConnectedApp(row.id);
        toast({
          title: `${row.name} access revoked`,
          description:
            "It can no longer get new access. A request already in flight may continue for up to 10 minutes.",
          variant: "success",
        });
      }
      await loadAll();
    } catch (err) {
      toast({
        title:
          row.kind === "token"
            ? "Failed to revoke token"
            : "Failed to revoke connection",
        description: err.message,
        variant: "destructive",
      });
    }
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
    () => buildScopeMatrixRows(capabilities),
    [capabilities],
  );

  const summaryText =
    rows.length === 0
      ? "0 connected assistants"
      : `${counts.all} connected ${counts.all === 1 ? "assistant" : "assistants"} · ${counts.active} active · ${counts.idle} idle · ${counts.unused} never used`;

  return (
    <div data-slot="assistants-panel" className="space-y-4">
      {/* Header: single-line summary + collapsible Scope Matrix toggle + Connect */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <p
          data-slot="assistants-summary"
          className="text-[13px] leading-[1.4] text-muted-foreground tabular-nums"
        >
          {summaryText}
        </p>
        <div className="grid grid-cols-1 gap-2 min-[360px]:grid-cols-2 sm:flex sm:items-center">
          <Button
            variant="secondary"
            size="sm"
            aria-expanded={scopeMatrixOpen}
            aria-controls="mygist-scope-matrix"
            onClick={() => setScopeMatrixOpen((open) => !open)}
            className="w-full sm:w-auto"
          >
            Scope matrix
          </Button>
          {onConnect && (
            <Button
              variant="default"
              size="sm"
              onClick={onConnect}
              className="w-full sm:w-auto"
            >
              <PlusIcon size={15} weight="regular" aria-hidden="true" />
              Connect assistant
            </Button>
          )}
        </div>
      </div>

      {/* One Collapsible Scope Matrix (collapsed by default) */}
      {scopeMatrixOpen && (
        <section
          id="mygist-scope-matrix"
          aria-label="Effective Scope to Tool Matrix"
          data-slot="scope-tool-matrix"
          className="mygist-family-group"
        >
          <div className="flex min-h-[46px] items-center justify-between gap-2 border-b border-border px-4 py-2.5">
            <h2 className="text-[13.5px] font-semibold leading-[1.3] text-foreground">
              Effective Scope → Tool Matrix
            </h2>
            <Badge variant="neutral">Server-enforced</Badge>
          </div>
          <div className="overflow-x-auto">
            <table className="mygist-matrix-table">
              <thead>
                <tr>
                  <th>Scope label</th>
                  <th>MCP tools allowed</th>
                  <th className="text-right">Write boundary</th>
                </tr>
              </thead>
              <tbody>
                {matrixRows.map((row) => (
                  <tr key={row.key}>
                    <td>
                      {row.key === "quarantine" ? (
                        <strong>{row.scopeLabel}</strong>
                      ) : (
                        <Badge variant={row.scopeVariant}>{row.scopeLabel}</Badge>
                      )}
                    </td>
                    <td className="font-mono text-xs text-muted-foreground">
                      {row.toolsLabel}
                    </td>
                    <td className="text-right">
                      {row.key === "quarantine" ? (
                        <Badge variant="destructive">{row.boundary}</Badge>
                      ) : (
                        row.boundary
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Loading / Errors */}
      {loading && (
        <div
          role="status"
          className="flex items-center justify-center gap-2 rounded-lg border border-border bg-card py-8 text-sm text-muted-foreground"
        >
          <CircleNotchIcon
            size={18}
            weight="regular"
            className="animate-spin"
            aria-hidden="true"
          />
          <span>Loading connected assistants…</span>
        </div>
      )}

      {!loading && appsError && (
        <p
          role="alert"
          className="rounded-lg border border-destructive-border bg-destructive-tint px-4 py-3 text-xs text-destructive-ink"
        >
          {appsError}
        </p>
      )}
      {!loading && tokensError && (
        <p
          role="alert"
          className="rounded-lg border border-destructive-border bg-destructive-tint px-4 py-3 text-xs text-destructive-ink"
        >
          {tokensError}
        </p>
      )}

      {!loading && (
        <>
          {/* Search + status filter + Grouped/Recent layout toggle */}
          <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center">
            <div className="mygist-search-wrap">
              <MagnifyingGlassIcon size={14} weight="regular" aria-hidden="true" />
              <Input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Filter by assistant name, handle (#9f3c), or auth type…"
                aria-label="Filter connected assistants"
              />
            </div>
            <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center">
              <div
                className="mygist-seg-track grid grid-cols-2 items-center min-[380px]:grid-cols-4 sm:inline-flex"
                role="group"
                aria-label="Filter by connection status"
              >
                {FILTERS.map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={statusFilter === key}
                    onClick={() => setStatusFilter(key)}
                    className={`mygist-seg-thumb inline-flex h-[30px] min-w-0 items-center justify-center gap-1 px-2 text-[12px] font-medium leading-[1.3] transition-colors max-md:h-11 max-md:min-h-[44px] max-md:text-sm ${FOCUS_RING}`}
                  >
                    <span>{label}</span>
                    <span className="font-mono text-[11px] tabular-nums max-md:text-xs">
                      {counts[key]}
                    </span>
                  </button>
                ))}
              </div>
              <div
                className="mygist-seg-track grid grid-cols-2 items-center sm:inline-flex"
                role="group"
                aria-label="Assistants layout view"
              >
                <button
                  type="button"
                  aria-pressed={view === "grouped"}
                  onClick={() => setView("grouped")}
                  className={`mygist-seg-thumb inline-flex h-[30px] items-center justify-center px-2.5 text-[12px] font-medium leading-[1.3] transition-colors max-md:h-11 max-md:min-h-[44px] max-md:text-sm ${FOCUS_RING}`}
                >
                  Grouped
                </button>
                <button
                  type="button"
                  aria-pressed={view === "recent"}
                  onClick={() => setView("recent")}
                  className={`mygist-seg-thumb inline-flex h-[30px] items-center justify-center px-2.5 text-[12px] font-medium leading-[1.3] transition-colors max-md:h-11 max-md:min-h-[44px] max-md:text-sm ${FOCUS_RING}`}
                >
                  Recent
                </button>
              </div>
            </div>
          </div>

          {counts.unused > 3 && (
            <div className="mygist-stale-bar" data-slot="unused-banner">
              <span className="tabular-nums">
                {counts.unused} connections have never been used · historical OAuth
                re-registrations or unused tokens.
              </span>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setStatusFilter("unused")}
                className="w-full sm:w-auto"
              >
                Review unused
              </Button>
            </div>
          )}

          {rows.length === 0 ? (
            <div
              data-slot="assistants-empty"
              className="rounded-lg border border-border bg-card px-4 py-8 text-center text-sm text-muted-foreground"
            >
              No assistants connected yet. Connect via browser sign-in or generate a
              scoped token below.
            </div>
          ) : filteredRows.length === 0 ? (
            <div
              data-slot="assistants-no-matches"
              className="rounded-lg border border-border bg-card px-4 py-8 text-center text-sm text-muted-foreground"
            >
              No connected assistants match this filter.
            </div>
          ) : view === "recent" ? (
            <div
              className="mygist-family-group"
              data-slot="assistants-list"
              data-view="recent"
            >
              {filteredRows.map((row) => (
                <AssistantRow
                  key={row.uid}
                  row={row}
                  expanded={expandedRows.has(row.uid)}
                  onToggle={() => toggleInSet(setExpandedRows, row.uid)}
                  onRevoke={handleHoldRevoke}
                />
              ))}
            </div>
          ) : (
            <div
              className="space-y-3"
              data-slot="assistants-list"
              data-view="grouped"
            >
              {groupedFamilies.map(([family, familyRows]) => {
                const collapsed = !isFiltering && collapsedFamilies.has(family);
                const familyActive = familyRows.filter((r) => r.status === "active").length;
                const unusedRows = familyRows.filter((r) => r.status === "unused");
                const capUnused =
                  !isFiltering &&
                  !showAllUnusedFamilies.has(family) &&
                  unusedRows.length > 3;
                const visibleRows = capUnused
                  ? familyRows.filter((r) => r.status !== "unused")
                  : familyRows;
                const familyBodyId = `family-body-${String(family)
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, "-")
                  .replace(/^-+|-+$/g, "")}`;

                return (
                  <section
                    key={family}
                    className="mygist-family-group"
                    data-slot="assistant-family"
                    data-family={family}
                    aria-label={`${family} group`}
                  >
                    <button
                      type="button"
                      className={`mygist-family-header ${FOCUS_RING}`}
                      aria-expanded={!collapsed}
                      aria-controls={familyBodyId}
                      onClick={() => toggleInSet(setCollapsedFamilies, family)}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="truncate">{family}</span>
                        <Badge variant="neutral">{familyRows.length}</Badge>
                      </span>
                      <span className="flex shrink-0 items-center gap-2 text-xs font-normal text-muted-foreground tabular-nums">
                        {familyActive > 0 && (
                          <Badge variant="verdigris">{familyActive} active</Badge>
                        )}
                        {unusedRows.length > 0 && (
                          <span>{unusedRows.length} unused</span>
                        )}
                        <CaretDownIcon
                          size={14}
                          weight="regular"
                          aria-hidden="true"
                          className={`transition-transform ${collapsed ? "" : "rotate-180"}`}
                        />
                      </span>
                    </button>
                    {!collapsed && (
                      <div id={familyBodyId}>
                        {visibleRows.map((row) => (
                          <AssistantRow
                            key={row.uid}
                            row={row}
                            expanded={expandedRows.has(row.uid)}
                            onToggle={() => toggleInSet(setExpandedRows, row.uid)}
                            onRevoke={handleHoldRevoke}
                          />
                        ))}
                        {capUnused && (
                          <button
                            type="button"
                            className={`mygist-family-more-btn ${FOCUS_RING}`}
                            onClick={() =>
                              toggleInSet(setShowAllUnusedFamilies, family)
                            }
                          >
                            Show {unusedRows.length} never-used {family} grants…
                          </button>
                        )}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          )}

          {/* Unmatched historical MCP activity (no live credential) */}
          {pastActivity.length > 0 && (
            <section
              className="mygist-family-group"
              data-slot="past-client-activity"
              aria-label="Past client activity (no active credential)"
            >
              <button
                type="button"
                className={`mygist-family-header ${FOCUS_RING}`}
                aria-expanded={pastActivityOpen}
                aria-controls="mygist-past-activity"
                onClick={() => setPastActivityOpen((open) => !open)}
              >
                <span>Past client activity (no active credential)</span>
                <span className="flex shrink-0 items-center gap-2 text-xs font-normal text-muted-foreground tabular-nums">
                  {pastActivity.length}
                  <CaretDownIcon
                    size={14}
                    weight="regular"
                    aria-hidden="true"
                    className={`transition-transform ${pastActivityOpen ? "rotate-180" : ""}`}
                  />
                </span>
              </button>
              {pastActivityOpen && (
                <div id="mygist-past-activity">
                  {pastActivity.map((act) => (
                    <div
                      key={act.key}
                      data-slot="past-activity-row"
                      className="flex min-h-[50px] flex-col gap-1 border-t border-border px-4 py-2.5 first:border-t-0 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-[13.5px] font-medium text-foreground">
                          {act.name}
                        </p>
                        <p className="text-[11.5px] text-muted-foreground tabular-nums">
                          {act.calls} {act.calls === 1 ? "call" : "calls"} · {act.reads}{" "}
                          {act.reads === 1 ? "read" : "reads"}
                          {act.proposals > 0
                            ? ` · ${act.proposals} ${
                                act.proposals === 1 ? "proposal" : "proposals"
                              }`
                            : ""}
                        </p>
                      </div>
                      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                        {act.lastSeen ? formatRelative(act.lastSeen) : "No recent calls"}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </>
      )}

      {/* Generate Scoped Bearer Token Card */}
      <section
        aria-labelledby="generate-token-heading"
        data-slot="generate-token-card"
        className="rounded-lg border border-border bg-card p-4"
      >
        {revealed ? (
          <div className="space-y-4">
            <div className="flex items-center gap-2 rounded-md border border-border bg-secondary/50 p-3 text-sm">
              <CheckIcon
                size={16}
                weight="regular"
                className="shrink-0 text-primary"
                aria-hidden="true"
              />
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
                This token won&apos;t be shown again. Save it in a password manager or
                somewhere safe.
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
                  <CircleNotchIcon
                    size={14}
                    weight="regular"
                    className="animate-spin"
                    aria-hidden="true"
                  />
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
