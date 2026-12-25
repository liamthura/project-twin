import { useRef } from "react";

import { formatShortDate, formatSourceLabel } from "@/lib/overviewMetrics.js";

const DAY_MS = 86400000;
const FALLBACK_DAYS = [5, 7, 13, 21, 30];

/**
 * Build the four-milestone Today-first timeline. Today sits on the left and
 * earlier snapshots step backwards to the right. Real history versions supply
 * the first three earlier milestones; when fewer exist, relative lookback
 * dates keep the visual scrubber complete and previewable via as-of reads.
 */
export function buildMilestones(history = [], now = new Date()) {
  const today = new Date(now);
  const todayLabel = formatShortDate(today.toISOString());
  const milestones = [
    {
      key: "live",
      kind: "live",
      label: todayLabel,
      title: `Today · ${todayLabel}`,
      caption: "Live",
      delta: "Live",
      asOf: null,
      historyId: null,
      history: null,
    },
  ];

  for (const item of (Array.isArray(history) ? history : []).slice(0, 3)) {
    if (!item?.replaced_at) continue;
    const at = new Date(item.replaced_at);
    if (Number.isNaN(at.getTime())) continue;
    const label = formatShortDate(item.replaced_at);
    const count = Number(item.entity_count ?? 0);
    milestones.push({
      key: `history:${item.id}`,
      kind: "history",
      label,
      title: label,
      caption: item.written_by
        ? `Saved by ${formatSourceLabel(item.written_by)}`
        : "Earlier snapshot",
      delta: count > 0 ? `${count} ${count === 1 ? "entry" : "entries"}` : "Snapshot",
      // Strictly before the replacement instant so as_of resolves to the
      // version that was current up to this snapshot.
      asOf: new Date(at.getTime() - 1).toISOString(),
      historyId: item.id,
      history: item,
    });
  }

  for (const days of FALLBACK_DAYS) {
    if (milestones.length >= 4) break;
    const at = new Date(today.getTime() - days * DAY_MS);
    const label = formatShortDate(at.toISOString());
    if (milestones.some((m) => m.label === label)) continue;
    milestones.push({
      key: `earlier:${days}`,
      kind: "earlier",
      label,
      title: label,
      caption: days === 1 ? "Yesterday" : `${days} days ago`,
      delta: "Snapshot",
      asOf: at.toISOString(),
      historyId: null,
      history: null,
    });
  }

  return milestones.slice(0, 4);
}

/**
 * Left-to-right Today-first visual timeline scrubber with a Cobalt rewind
 * span from Today to the selected snapshot and a vertical hairline pointer
 * into the comparison card. Collapses to a top-to-bottom rail on mobile via
 * `.mygist-timeline-*` in globals.css.
 */
export function TimelineScrubber({ milestones, selectedIndex, onSelect }) {
  const nodeRefs = useRef([]);

  const onKeyDown = (event) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const last = milestones.length - 1;
    let next = selectedIndex;
    if (event.key === "ArrowLeft") next = Math.max(0, selectedIndex - 1);
    if (event.key === "ArrowRight") next = Math.min(last, selectedIndex + 1);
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
      style={{ "--tm-idx": selectedIndex }}
    >
      <div className="mygist-timeline-track" role="radiogroup" aria-label="Persona timeline milestones">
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
        style={{ "--tm-idx": selectedIndex }}
      />
    </div>
  );
}
