import { useState } from "react";
import { cn } from "@/lib/utils";

const TONE_BG = {
  cobalt: "bg-primary",
  primary: "bg-primary",
  verdigris: "bg-verdigris",
  clay: "bg-clay",
  warning: "bg-warning",
  destructive: "bg-destructive",
  stone: "bg-border-strong",
  muted: "bg-muted-foreground/55",
  ink: "bg-foreground",
};

function ConcentrationChart({
  bars = [],
  metaLabel = "Section concentration",
  defaultReadout = "Section distribution",
  ariaLabel,
}) {
  const [hovered, setHovered] = useState(null);
  const max = Math.max(1, ...bars.map((b) => b.count || 0));

  return (
    <div data-slot="stat-concentration-chart" className="flex flex-col gap-1.5">
      <div
        data-slot="stat-concentration-readout"
        className="flex min-h-[16px] items-center justify-between gap-2 text-[11px] leading-[1.3] text-muted-foreground tabular-nums"
      >
        <span>{metaLabel}</span>
        <span className="truncate font-medium text-foreground">
          {hovered
            ? hovered.count
              ? `${hovered.label} · ${hovered.count} ${hovered.count === 1 ? "entry" : "entries"}`
              : `${hovered.label} · Empty`
            : defaultReadout}
        </span>
      </div>
      <div
        role="group"
        aria-label={ariaLabel || "Section concentration"}
        className="grid items-end gap-1 border-b border-border pb-1 pt-1"
        style={{
          height: "44px",
          gridTemplateColumns: `repeat(${Math.max(1, bars.length)}, minmax(0, 1fr))`,
        }}
      >
        {bars.map((bar) => {
          const empty = !bar.count;
          const ratio = bar.count / max;
          const heightPct = empty ? 12 : Math.max(18, Math.round(ratio * 100));
          const isPeak = !empty && (bar.tier === "peak" || ratio >= 0.85);
          const isLow = !empty && (bar.tier === "low" || ratio <= 0.35);
          return (
            <button
              key={bar.key || bar.label}
              type="button"
              aria-label={
                empty
                  ? `${bar.label}: Empty`
                  : `${bar.label}: ${bar.count} ${bar.count === 1 ? "entry" : "entries"}`
              }
              title={
                empty
                  ? `${bar.label} · Empty`
                  : `${bar.label} · ${bar.count} ${bar.count === 1 ? "entry" : "entries"}`
              }
              onMouseEnter={() => setHovered(bar)}
              onMouseLeave={() => setHovered(null)}
              onFocus={() => setHovered(bar)}
              onBlur={() => setHovered(null)}
              className="group flex h-full w-full items-end rounded-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
            >
              <span
                className={cn(
                  "block w-full transition-opacity",
                  empty
                    ? "h-1 rounded-[var(--r-mark)] border border-dashed border-border-strong bg-transparent"
                    : cn(
                        "rounded-t-[var(--r-meter)] rounded-b-[var(--r-mark)]",
                        isPeak
                          ? "bg-primary/90"
                          : isLow
                            ? "bg-muted-foreground/50"
                            : "bg-foreground/80",
                        "group-hover:bg-primary group-hover:opacity-100",
                      ),
                )}
                style={empty ? undefined : { height: `${heightPct}%` }}
              />
            </button>
          );
        })}
      </div>
    </div>
  );
}

function FreshnessChart({ segments = [], buckets = [], defaultReadout }) {
  const [hovered, setHovered] = useState(null);

  return (
    <div data-slot="stat-freshness-chart" className="flex flex-col gap-1.5">
      {(defaultReadout || hovered) && (
        <div
          data-slot="stat-freshness-readout"
          className="flex min-h-[16px] items-center justify-between gap-2 text-[11px] leading-[1.3] text-muted-foreground tabular-nums"
        >
          <span className={cn("truncate", hovered && "font-medium text-foreground")}>
            {hovered
              ? hovered.readout || `${hovered.label} · ${hovered.count ?? 0} entries`
              : defaultReadout}
          </span>
        </div>
      )}
      {segments.length > 0 && (
        <div
          className="flex h-1 w-full gap-0.5 overflow-hidden rounded-[var(--r-meter)] bg-[var(--meter-track)]"
          role="img"
          aria-label="Freshness distribution"
        >
          {segments
            .filter((seg) => (seg.pct || 0) > 0)
            .map((seg) => (
              <span
                key={seg.label}
                title={`${seg.label}: ${seg.pct}%`}
                className={cn("h-full rounded-[var(--r-mark)]", TONE_BG[seg.tone] || TONE_BG.verdigris)}
                style={{ width: `${Math.max(0, seg.pct)}%`, minWidth: seg.pct > 0 ? "4px" : undefined }}
              />
            ))}
        </div>
      )}
      {buckets.length > 0 && (
        <div
          className="grid h-[44px] items-end gap-1.5 pt-0.5"
          style={{
            gridTemplateColumns: `repeat(${buckets.length}, minmax(0, 1fr))`,
          }}
        >
          {buckets.map((bucket) => (
            <button
              key={bucket.label}
              type="button"
              aria-label={bucket.readout || `${bucket.label}: ${bucket.count ?? 0} entries`}
              onMouseEnter={() => setHovered(bucket)}
              onMouseLeave={() => setHovered(null)}
              onFocus={() => setHovered(bucket)}
              onBlur={() => setHovered(null)}
              className="group flex h-full flex-col items-center justify-end gap-1 rounded-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
            >
              <span className="flex w-full flex-1 items-end border-b border-border pb-0.5">
                <span
                  className={cn(
                    "block w-full rounded-t-[var(--r-meter)] rounded-b-[var(--r-mark)] transition-opacity group-hover:opacity-100",
                    bucket.count === 0
                      ? "bg-border"
                      : TONE_BG[bucket.tone] || TONE_BG.verdigris,
                    bucket.tone === "muted" ? "opacity-60" : "opacity-85",
                  )}
                  style={{ height: `${Math.max(8, Math.min(100, bucket.pct || 0))}%` }}
                />
              </span>
              <span className="font-mono text-[11px] leading-[1.2] text-muted-foreground whitespace-nowrap">
                {bucket.label}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function BreakdownChart({ segments = [] }) {
  const sum = segments.reduce((acc, seg) => acc + (seg.count || 0), 0);
  const total = Math.max(1, sum);
  return (
    <div data-slot="stat-breakdown-chart" className="flex flex-col gap-2">
      <div
        className="flex h-1 w-full gap-0.5 overflow-hidden rounded-[var(--r-meter)] bg-[var(--meter-track)]"
        role="img"
        aria-label="Queue breakdown"
      >
        {sum > 0 ? (
          segments
            .filter((seg) => (seg.count || 0) > 0)
            .map((seg) => (
              <span
                key={seg.label}
                className={cn("h-full rounded-[var(--r-mark)]", TONE_BG[seg.tone] || TONE_BG.cobalt)}
                style={{ width: `${Math.round(((seg.count || 0) / total) * 100)}%`, minWidth: "4px" }}
              />
            ))
        ) : (
          <span className="h-full w-full rounded-[var(--r-mark)] bg-verdigris/40" />
        )}
      </div>
      <div className="flex flex-col gap-1">
        {segments.map((seg) => (
          <div
            key={seg.label}
            className="flex items-center justify-between gap-2 text-[11.5px] leading-[1.3] text-muted-foreground tabular-nums"
          >
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <span
                aria-hidden="true"
                className={cn(
                  "inline-block h-[5px] w-[5px] shrink-0 rounded-[var(--r-mark)]",
                  TONE_BG[seg.tone] || TONE_BG.cobalt,
                )}
              />
              <span className="truncate">{seg.label}</span>
            </span>
            <span className="font-mono font-medium text-foreground">{seg.count}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * 12px Persona Health metric tile supporting monochrome ink metrics plus
 * optional Cobalt/Clay/Verdigris chart slots (concentration, freshness,
 * breakdown, or custom children).
 */
function StatTile({
  label,
  value,
  meta,
  topRight,
  alertAccent = false,
  chart,
  footerLeft,
  footerAction,
  children,
  className,
  ref,
  ...props
}) {
  return (
    <article
      ref={ref}
      data-slot="stat-tile"
      className={cn(
        "relative flex flex-col justify-between gap-3 overflow-hidden rounded-lg border border-border bg-card p-4 text-card-foreground shadow-none",
        alertAccent && "mygist-stat-alert",
        className,
      )}
      {...props}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-1">
          <span
            data-slot="stat-tile-value"
            className="text-[28px] font-semibold leading-[1.08] tracking-tight text-foreground tabular-nums"
          >
            {value}
          </span>
          <span
            data-slot="stat-tile-label"
            className="text-[12.5px] font-medium leading-[1.3] text-muted-foreground"
          >
            {label}
          </span>
        </div>
        {topRight ? (
          <div className="shrink-0">{topRight}</div>
        ) : (
          meta && (
            <span className="shrink-0 font-mono text-[11.5px] leading-[1.3] text-muted-foreground tabular-nums">
              {meta}
            </span>
          )
        )}
      </div>

      <div className="flex min-h-[76px] flex-col justify-end gap-1.5">
        {chart?.type === "concentration" && (
          <ConcentrationChart
            bars={chart.bars}
            metaLabel={chart.metaLabel}
            defaultReadout={chart.defaultReadout}
            ariaLabel={chart.ariaLabel}
          />
        )}
        {chart?.type === "freshness" && (
          <FreshnessChart
            segments={chart.segments}
            buckets={chart.buckets}
            defaultReadout={chart.defaultReadout}
          />
        )}
        {chart?.type === "breakdown" && <BreakdownChart segments={chart.segments} />}
        {children}
      </div>

      {(footerLeft || footerAction) && (
        <div
          data-slot="stat-tile-footer"
          className="flex min-h-[36px] items-center justify-between gap-2 border-t border-border pt-2.5 text-xs leading-[1.3] text-muted-foreground tabular-nums"
        >
          <span className="truncate">{footerLeft}</span>
          {footerAction && <span className="shrink-0">{footerAction}</span>}
        </div>
      )}
    </article>
  );
}

export { StatTile };
