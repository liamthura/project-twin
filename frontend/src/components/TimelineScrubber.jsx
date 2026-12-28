import { useRef } from "react";

import { formatShortDate, formatSourceLabel } from "@/lib/overviewMetrics.js";
import { formatIsoDate } from "@/renderers/isoDate";

const ACTOR_VERSION_RE = /\s+v?\d[\w.+-]*$/;

/**
 * Normalize actor identity from either enriched backend history items
 * (`actor`, `actor_role`, `via`) or legacy rows with only `written_by`.
 */
export function resolveSnapshotActor(snap) {
  const explicitActor = typeof snap?.actor === "string" ? snap.actor.trim() : "";
  if (explicitActor) {
    return {
      actor: explicitActor,
      actorRole: snap.actor_role || "assistant",
      via: snap.via || "assistant",
    };
  }
  const raw = typeof snap?.written_by === "string" ? snap.written_by.trim() : "";
  if (raw) {
    if (/^import:/i.test(raw)) {
      return {
        actor: formatSourceLabel(raw),
        actorRole: "import",
        via: "review",
      };
    }
    if (/curator/i.test(raw)) {
      return {
        actor: "Curator",
        actorRole: "curator",
        via: "review",
      };
    }
    const cleaned = raw.replace(ACTOR_VERSION_RE, "").trim();
    if (cleaned && cleaned.toLowerCase() !== "unknown") {
      return {
        actor: cleaned,
        actorRole: "assistant",
        via: "assistant",
      };
    }
  }
  return {
    actor: "Web app",
    actorRole: "web",
    via: "editor",
  };
}

/**
 * Compact day-level actor summary for scrubber captions — never "Saved by <Agent>".
 */
export function formatDayActorCaption(snapshots = []) {
  if (!Array.isArray(snapshots) || snapshots.length === 0) return "Current";
  const unique = new Map();
  for (const snap of snapshots) {
    const info = resolveSnapshotActor(snap);
    const key = `${info.actorRole}:${info.actor.toLowerCase()}`;
    if (!unique.has(key)) unique.set(key, info);
  }
  const actors = [...unique.values()];
  if (actors.every((a) => a.actorRole === "web")) return "Web app";
  if (actors.every((a) => a.actorRole === "curator")) return "Curator";
  if (actors.every((a) => a.actorRole === "import")) {
    return actors.length === 1 ? "Import" : `${actors.length} imports`;
  }
  if (actors.every((a) => a.actorRole === "assistant")) {
    return actors.length === 1 ? "1 agent" : `${actors.length} agents`;
  }
  return `${actors.length} ${actors.length === 1 ? "actor" : "actors"}`;
}

/**
 * Build the compact Today-first by-day timeline (MYGIST-37).
 * Index 0 is always Today; indices 1..4 are up to 4 earlier real active days
 * (max 5 nodes total, zero synthetic lookback dates).
 */
export function buildMilestones(history = [], now = new Date()) {
  const today = new Date(now);
  const todayKey = formatIsoDate(today);
  const todayLabel = formatShortDate(today.toISOString());

  const grouped = new Map();
  for (const item of Array.isArray(history) ? history : []) {
    if (!item?.replaced_at) continue;
    const at = new Date(item.replaced_at);
    if (Number.isNaN(at.getTime())) continue;
    const dayKey = formatIsoDate(at);
    if (!dayKey) continue;
    if (!grouped.has(dayKey)) grouped.set(dayKey, []);
    grouped.get(dayKey).push(item);
  }

  for (const snaps of grouped.values()) {
    snaps.sort((a, b) => {
      const dt = new Date(b.replaced_at).getTime() - new Date(a.replaced_at).getTime();
      return dt !== 0 ? dt : Number(b.id ?? 0) - Number(a.id ?? 0);
    });
  }

  const todaySnapshots = grouped.get(todayKey) || [];
  const todayCaption =
    todaySnapshots.length > 0
      ? `${todaySnapshots.length} ${todaySnapshots.length === 1 ? "save" : "saves"} · ${formatDayActorCaption(todaySnapshots)}`
      : "Current";

  const milestones = [
    {
      key: "live",
      kind: "live",
      dayKey: todayKey,
      label: todayLabel,
      title: `Today · ${todayLabel}`,
      caption: todayCaption,
      delta: "Live",
      asOf: null,
      historyId: null,
      snapshots: todaySnapshots,
      history: todaySnapshots[todaySnapshots.length - 1] || null,
    },
  ];

  const earlierDays = [...grouped.keys()]
    .filter((k) => k !== todayKey)
    .sort((a, b) => b.localeCompare(a))
    .slice(0, 4);

  for (const dayKey of earlierDays) {
    const snaps = grouped.get(dayKey);
    const oldest = snaps[snaps.length - 1];
    const oldestTs = new Date(oldest.replaced_at).getTime();
    const label = formatShortDate(snaps[0].replaced_at);
    const count = snaps.length;
    milestones.push({
      key: `day:${dayKey}`,
      kind: "day",
      dayKey,
      label,
      title: label,
      delta: `${count} ${count === 1 ? "save" : "saves"}`,
      caption: formatDayActorCaption(snaps),
      // Strictly before the earliest save on that day so as_of resolves to the
      // state entering that day.
      asOf: new Date(oldestTs - 1).toISOString(),
      historyId: oldest.id,
      snapshots: snaps,
      history: oldest,
    });
  }

  return milestones;
}

export const buildDayMilestones = buildMilestones;

/**
 * Left-to-right Today-first visual timeline scrubber with dynamic `--tm-count`,
 * a Cobalt rewind span from Today to the selected day, and a vertical hairline
 * pointer into the comparison card. Collapses to a >=44px vertical rail on
 * mobile via `.mygist-timeline-*` in globals.css.
 */
export function TimelineScrubber({ milestones, selectedIndex, onSelect }) {
  const nodeRefs = useRef([]);
  const count = Math.max(1, milestones.length);

  const onKeyDown = (event) => {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) {
      return;
    }
    event.preventDefault();
    const last = milestones.length - 1;
    let next = selectedIndex;
    if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = Math.max(0, selectedIndex - 1);
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      next = Math.min(last, selectedIndex + 1);
    }
    if (event.key === "Home") next = 0;
    if (event.key === "End") next = last;
    if (next === selectedIndex) return;
    onSelect(next);
    nodeRefs.current[next]?.focus();
  };

  return (
    <div
      data-slot="timeline-scrubber"
      className="mygist-timeline"
      style={{ "--tm-idx": selectedIndex, "--tm-count": count }}
    >
      <div
        className="mygist-timeline-track"
        role="radiogroup"
        aria-label="Persona timeline milestones"
      >
        <div className="mygist-timeline-line" aria-hidden="true" />
        <div className="mygist-timeline-progress" aria-hidden="true" />
        {milestones.map((milestone, index) => {
          const checked = index === selectedIndex;
          return (
            <button
              key={milestone.key}
              ref={(el) => {
                nodeRefs.current[index] = el;
              }}
              type="button"
              role="radio"
              aria-checked={checked}
              aria-label={`${milestone.title}, ${milestone.delta}, ${milestone.caption}`}
              tabIndex={checked ? 0 : -1}
              data-tm-index={index}
              data-milestone={milestone.kind}
              data-day-key={milestone.dayKey}
              onClick={() => onSelect(index)}
              onKeyDown={onKeyDown}
              className={`mygist-timeline-node ${
                index > 0 && index <= selectedIndex ? "is-in-span" : ""
              } ${index === 0 ? "is-today" : ""}`}
            >
              <span className="mygist-timeline-node-top">
                <span>{milestone.title}</span>
                <span className="mygist-timeline-delta">{milestone.delta}</span>
              </span>
              <span className="mygist-timeline-dot" aria-hidden="true" />
              <span className="mygist-timeline-cap">{milestone.caption}</span>
            </button>
          );
        })}
      </div>
      <span
        className="mygist-timeline-pointer"
        aria-hidden="true"
        style={{ "--tm-idx": selectedIndex, "--tm-count": count }}
      />
    </div>
  );
}
