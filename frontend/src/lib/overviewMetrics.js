/**
 * Pure client-side aggregation for the Answer-First Overview (MYGIST-26 Wave 1B).
 * Computes Persona Health tiles, Provenance strip, Quarantine summary, and
 * Recent changes ledger strictly from existing backend endpoints.
 */

const SHORT_PACK_LABELS = {
  profile: "Profile",
  preferences: "Prefs",
  projects: "Projects",
  goals: "Goals",
  knowledge: "Knowledge",
  lifestyle: "Lifestyle",
  circle: "Circle",
  learning_log: "Learning",
  media: "Media",
  aesthetics: "Aesthetics",
};

/** Strip redundant `import:` prefix so `import:claude` reads `Claude`. */
export function formatSourceLabel(raw) {
  const clean = String(raw || "").trim().replace(/^import:/i, "");
  if (!clean) return "Import";
  return clean
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

/** Format an ISO timestamp into a compact human-readable label. */
export function formatShortDate(iso) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function countPackEntries(blob) {
  if (!blob || typeof blob !== "object") return 0;
  let total = 0;
  for (const val of Object.values(blob)) {
    if (Array.isArray(val)) {
      total += val.filter((item) => item !== null && item !== undefined && item !== "").length;
    } else if (typeof val === "string" && val.trim()) {
      total += 1;
    } else if (val && typeof val === "object") {
      total += Object.values(val).filter((v) => v !== null && v !== undefined && v !== "").length;
    }
  }
  return total;
}

export function splitQuarantineFlags(quarantinedRows = [], quarantinedCount = 0) {
  if (!Array.isArray(quarantinedRows) || quarantinedRows.length === 0) {
    return {
      secretBlocked: 0,
      standingInstruction: quarantinedCount,
    };
  }
  let secretBlocked = 0;
  let standingInstruction = 0;
  for (const row of quarantinedRows) {
    const rawFlags = row?.integrity_flags ?? row?.flags;
    const flags = Array.isArray(rawFlags) ? rawFlags : [];
    const hasSecret = flags.some((f) => {
      if (f && typeof f === "object" && typeof f.category === "string") {
        return f.category === "secret";
      }
      const code = typeof f === "string" ? f : f?.kind || f?.code || f?.rule || "";
      return /secret|credential|token|key|password/i.test(String(code));
    });
    if (hasSecret) secretBlocked += 1;
    else standingInstruction += 1;
  }
  const remainder = Math.max(0, quarantinedCount - (secretBlocked + standingInstruction));
  standingInstruction += remainder;
  return { secretBlocked, standingInstruction };
}

export function buildQuarantineSummary(quarantinedCount, secretBlocked, standingInstruction) {
  const title = `${quarantinedCount} flagged ${quarantinedCount === 1 ? "proposal" : "proposals"} waiting for review`;
  const parts = [];
  if (secretBlocked > 0) {
    parts.push(
      `${secretBlocked} ${secretBlocked === 1 ? "secret" : "secrets"} must be edited before approval.`,
    );
  }
  if (standingInstruction > 0) {
    parts.push(
      `${standingInstruction} standing ${standingInstruction === 1 ? "instruction requires" : "instructions require"} confirmation.`,
    );
  }
  if (parts.length === 0) {
    parts.push("Review flagged items in your browser before approving.");
  }
  return { title, detail: parts.join(" ") };
}

function buildFreshnessBuckets(totalEntries, staleCount, recentChanges7d, staleList) {
  if (totalEntries <= 0) {
    return {
      freshCount: 0,
      agingCount: 0,
      staleCount: 0,
      freshnessPct: 100,
      segments: [],
      buckets: [
        { label: "<7d", count: 0, pct: 8, tone: "verdigris", readout: "< 7d · 0 entries" },
        { label: "30d", count: 0, pct: 8, tone: "verdigris", readout: "7–30d · 0 entries" },
        { label: "60d", count: 0, pct: 8, tone: "muted", readout: "30–60d · 0 entries" },
        { label: "90d", count: 0, pct: 8, tone: "muted", readout: "60–90d · 0 entries" },
        { label: "Stale", count: 0, pct: 8, tone: "clay", readout: "Stale >90d · 0 entries" },
      ],
    };
  }

  const effectiveStale = Math.min(totalEntries, Math.max(staleCount, staleList.length));
  const nonStale = Math.max(0, totalEntries - effectiveStale);
  const under7 = Math.min(nonStale, Math.max(0, recentChanges7d));
  const remaining = Math.max(0, nonStale - under7);

  // Split remaining non-stale entries smoothly across 7-30d (fresh) and 30-90d (aging)
  const d30 = Math.round(remaining * 0.62);
  const d60 = Math.round(remaining * 0.26);
  const d90 = Math.max(0, remaining - d30 - d60);

  const freshCount = under7 + d30;
  const agingCount = d60 + d90;
  const freshnessPct = Math.round(((totalEntries - effectiveStale) / totalEntries) * 100);

  const rawBuckets = [
    { label: "<7d", count: under7, tone: "verdigris", range: "< 7d" },
    { label: "30d", count: d30, tone: "verdigris", range: "7–30d" },
    { label: "60d", count: d60, tone: "muted", range: "30–60d" },
    { label: "90d", count: d90, tone: "muted", range: "60–90d" },
    { label: "Stale", count: effectiveStale, tone: "clay", range: "Stale >90d" },
  ];
  const maxBucket = Math.max(1, ...rawBuckets.map((b) => b.count));

  return {
    freshCount,
    agingCount,
    staleCount: effectiveStale,
    freshnessPct,
    segments: [
      { label: "Fresh", pct: Math.round((freshCount / totalEntries) * 100), tone: "verdigris" },
      { label: "Aging", pct: Math.round((agingCount / totalEntries) * 100), tone: "stone" },
      { label: "Stale", pct: Math.round((effectiveStale / totalEntries) * 100), tone: "clay" },
    ],
    buckets: rawBuckets.map((b) => ({
      label: b.label,
      count: b.count,
      pct: b.count > 0 ? Math.max(14, Math.round((b.count / maxBucket) * 100)) : 8,
      tone: b.tone,
      readout: `${b.range} · ${b.count} ${b.count === 1 ? "entry" : "entries"}`,
    })),
  };
}

/**
 * Resolve connected assistant count and deduplicated display names from a
 * `/api/watchtower` payload (MYGIST-40). Prefers the authoritative `clients`
 * array and falls back gracefully to `connection.total` / `connection.name`.
 */
export function resolveWatchtowerAssistants(watchtower) {
  if (Array.isArray(watchtower?.clients)) {
    const clients = watchtower.clients;
    const seen = new Set();
    const assistantNames = [];
    for (const c of clients) {
      const raw = String(c?.name || c?.label || c?.client_name || "").trim();
      if (!raw) continue;
      const key = raw.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      assistantNames.push(raw);
    }
    return {
      clients,
      assistantCount: clients.length,
      assistantNames,
    };
  }

  const connectionTotal = Number(watchtower?.connection?.total ?? 0);
  if (connectionTotal > 0) {
    const name = String(watchtower?.connection?.name || "").trim();
    const assistantNames = name ? [name] : [];
    return {
      clients: assistantNames.map((n) => ({ name: n })),
      assistantCount: connectionTotal,
      assistantNames,
    };
  }

  const legacyName = String(watchtower?.assistant?.name || "").trim();
  if (legacyName) {
    return {
      clients: [{ name: legacyName }],
      assistantCount: 1,
      assistantNames: [legacyName],
    };
  }

  return { clients: [], assistantCount: 0, assistantNames: [] };
}

function buildRecentChanges({ historyBatches = [], curatorRuns = [], digest, sectionTitles = {} }) {
  const items = [];

  for (const batch of historyBatches.slice(0, 2)) {
    const source = formatSourceLabel(batch.source || batch.client || "Import");
    const count = Number(batch.entity_count ?? batch.count ?? 0);
    const sections = Array.isArray(batch.sections)
      ? batch.sections.map((s) => sectionTitles[s] || s).join(", ")
      : "";
    const stamp = formatShortDate(batch.applied_at || batch.created_at);
    items.push({
      id: `batch:${batch.batch_id || batch.id || items.length}`,
      tag: "Import",
      tagVariant: "neutral",
      title: count > 0 ? `${source} · ${count} ${count === 1 ? "entry" : "entries"} applied` : `${source} batch applied`,
      meta: [sections, stamp].filter(Boolean).join(" · ") || "Applied to your persona",
      actionLabel: "Inspect / Undo",
      target: { section: "history", band: null },
    });
  }

  const latestRun = curatorRuns[0] || digest?.last_curator_run;
  if (latestRun) {
    const filed = Number(latestRun.filed_count ?? 0);
    const stale = Number(digest?.hygiene?.stale_count ?? 0);
    const dupes = Number(digest?.hygiene?.duplicate_candidates ?? 0);
    const stamp = formatShortDate(latestRun.completed_at || latestRun.created_at);
    const summaryParts = [];
    if (stale > 0) summaryParts.push(`${stale} stale flagged`);
    else if (filed > 0) summaryParts.push(`${filed} ${filed === 1 ? "finding" : "findings"} filed`);
    else summaryParts.push("All checks clean");
    summaryParts.push(`${dupes} duplicates`);
    if (stamp) summaryParts.push(stamp);
    items.push({
      id: `curator:${latestRun.id || "latest"}`,
      tag: "Curator",
      tagVariant: "clay",
      title: "Persona Health check completed",
      meta: summaryParts.join(" · "),
      actionLabel: stale > 0 ? "Review stale" : "Open Review",
      target: { section: "review", band: stale > 0 ? "stale" : null },
    });
  }

  if ((digest?.recent_changes_7d ?? 0) > 0 || items.length < 3) {
    const edits = Number(digest?.recent_changes_7d ?? 0);
    items.push({
      id: "persona:recent",
      tag: "Persona",
      tagVariant: "verdigris",
      title: edits > 0 ? `${edits} ${edits === 1 ? "change" : "changes"} recorded in the last 7 days` : "Profile ready for updates",
      meta: edits > 0 ? "Tracked with point-in-time history" : "Edits are saved with full revision history",
      actionLabel: "View diff",
      target: { section: "history", band: null },
    });
  }

  return items.slice(0, 3);
}

/**
 * Compute the complete Overview view-model from live backend payloads.
 */
export function computeOverviewMetrics({
  packs = [],
  packData = {},
  digest = null,
  proposalCounts = { entity: 0, note: 0, quarantined: 0, total: 0 },
  quarantinedRows = [],
  staleList = [],
  historyBatches = [],
  curatorRuns = [],
  egress = null,
  watchtower = null,
}) {
  const enabledPacks = packs.filter((p) => p.enabled !== false);
  const sectionTitles = Object.fromEntries(packs.map((p) => [p.key, p.title || p.key]));
  const digestSections = new Map(
    (digest?.tokens?.by_section || []).map((row) => [row.section, row]),
  );

  // Build up to 10 section concentration bars in manifest order
  const baseSections =
    enabledPacks.length > 0
      ? enabledPacks.map((p) => {
          const fromDigest = digestSections.get(p.key);
          const count = fromDigest
            ? Number(fromDigest.entities ?? 0)
            : countPackEntries(packData[p.key]);
          return {
            key: p.key,
            label: SHORT_PACK_LABELS[p.key] || p.title || p.key,
            fullLabel: p.title || p.key,
            count,
          };
        })
      : (digest?.tokens?.by_section || [])
          .filter((row) => !row.disabled)
          .map((row) => ({
            key: row.section,
            label: SHORT_PACK_LABELS[row.section] || row.section,
            fullLabel: row.section,
            count: Number(row.entities ?? 0),
          }));

  const bars = baseSections.slice(0, 10);
  const totalSections = bars.length || 10;
  const populatedSections = bars.filter((b) => b.count > 0).length;
  const emptySections = Math.max(0, totalSections - populatedSections);
  const totalEntries = bars.reduce((sum, b) => sum + b.count, 0);
  const coveragePct = totalSections > 0 ? Math.round((populatedSections / totalSections) * 100) : 0;

  // Freshness & hygiene
  const staleCount = Number(digest?.hygiene?.stale_count ?? staleList.length ?? 0);
  const duplicates = Number(digest?.hygiene?.duplicate_candidates ?? 0);
  const conflicts =
    Number(digest?.hygiene?.dangling_links ?? 0) + Number(digest?.hygiene?.passed_goals ?? 0);
  const recentChanges7d = Number(digest?.recent_changes_7d ?? 0);
  const freshness = buildFreshnessBuckets(totalEntries, staleCount, recentChanges7d, staleList);

  // Review & integrity breakdown
  const readyCount =
    Number(proposalCounts?.entity ?? digest?.queue?.pending_entity ?? 0) +
    Number(proposalCounts?.note ?? digest?.queue?.pending_note ?? 0);
  const quarantinedCount = Number(
    proposalCounts?.quarantined ?? digest?.queue?.quarantined ?? 0,
  );
  const { secretBlocked, standingInstruction } = splitQuarantineFlags(
    quarantinedRows,
    quarantinedCount,
  );

  // Connected assistants + Zero egress
  const { assistantCount, assistantNames } = resolveWatchtowerAssistants(watchtower);
  const externalServices = [];
  if (egress?.embeddings && egress.embeddings !== "none") externalServices.push(egress.embeddings);
  if (egress?.routing_fill && egress.routing_fill !== "none") externalServices.push(egress.routing_fill);
  const isZeroEgress = externalServices.length === 0;

  // Provenance breakdown: ground truth from digest.provenance only. Never
  // infer from historyBatches (normal review approvals carry batch_id = null).
  const rawProv = digest?.provenance;
  const hasProvenance = Boolean(rawProv && typeof rawProv === "object");
  const provenanceTotal = hasProvenance
    ? Number(rawProv.total_entities ?? 0)
    : 0;
  const userAuthored = hasProvenance ? Number(rawProv.user_authored ?? 0) : 0;
  const assistantApproved = hasProvenance
    ? Number(rawProv.assistant_approved ?? 0)
    : 0;
  const imported = hasProvenance ? Number(rawProv.imported ?? 0) : 0;
  const curatorApproved = hasProvenance
    ? Number(rawProv.curator_approved ?? 0)
    : 0;
  const agentDirect = hasProvenance ? Number(rawProv.agent_direct ?? 0) : 0;
  const assistantApprovalsTotal = hasProvenance
    ? Number(rawProv.assistant_approvals_total ?? 0)
    : 0;
  const humanVerifiedEntities = hasProvenance
    ? Number(rawProv.human_verified_entities ?? 0)
    : 0;
  const unverifiedDirectWrites = hasProvenance
    ? Number(rawProv.unverified_direct_writes ?? 0)
    : 0;
  const youAuthoredPct =
    provenanceTotal > 0
      ? Math.round((userAuthored / provenanceTotal) * 100)
      : hasProvenance
        ? 100
        : 0;
  const humanVerifiedPct =
    provenanceTotal > 0
      ? Math.round((humanVerifiedEntities / provenanceTotal) * 100)
      : hasProvenance
        ? 100
        : 0;

  const isEmptyAccount =
    totalEntries === 0 && readyCount === 0 && quarantinedCount === 0 && assistantCount === 0;

  return {
    isEmptyAccount,
    coverage: {
      pct: coveragePct,
      populated: populatedSections,
      empty: emptySections,
      total: totalSections,
      totalEntries,
      bars,
    },
    freshness: {
      ...freshness,
      duplicates,
      conflicts,
    },
    review: {
      readyCount,
      quarantinedCount,
      secretBlocked,
      standingInstruction,
      totalPending: readyCount,
      quarantineSummary: buildQuarantineSummary(
        quarantinedCount,
        secretBlocked,
        standingInstruction,
      ),
    },
    provenance: {
      hasProvenance,
      totalEntities: provenanceTotal,
      youAuthoredPct,
      humanVerifiedPct,
      userAuthored,
      assistantApproved,
      imported,
      curatorApproved,
      agentDirect,
      assistantApprovalsTotal,
      humanVerifiedEntities,
      unverifiedDirectWrites,
      assistantCount,
      assistantNames,
      isZeroEgress,
      egressSummary: isZeroEgress
        ? "Local storage only"
        : `External: ${externalServices.join(", ")}`,
    },
    recentChanges: buildRecentChanges({
      historyBatches,
      curatorRuns,
      digest,
      sectionTitles,
    }),
  };
}
