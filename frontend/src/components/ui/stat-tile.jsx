import { useState } from "react";
import { cn } from "@/lib/utils";

const TONE_BG = {
  cobalt: "bg-primary",
  primary: "bg-primary",
  verdigris: "bg-verdigris",
  clay: "bg-clay",
  warning: "bg-warning",
  destructive: "bg-destructive",
  muted: "bg-muted-foreground/55",
  ink: "bg-foreground",
};

function ConcentrationChart({ bars = [] }) {
  const [hovered, setHovered] = useState(null);
  const max = Math.max(1, ...bars.map((b) => b.count || 0));

  return (
    <div data-slot="stat-concentration-chart" className="flex flex-col gap-1.5">
      <div
        className="grid items-end gap-1 pt-1"
        style={{
          height: "44px",
          gridTemplateColumns: `repeat(${Math.max(1, bars.length)}, minmax(0, 1fr))`,
        }}
      >
        {bars.map((bar) => {
          const empty = !bar.count;
          const heightPct = empty ? 18 : Math.max(18, Math.round((bar.count / max) * 100));
          return (
            <button
              key={bar.label}
              type="button"
              aria-label={`${bar.label}: ${bar.count} ${bar.count === 1 ? "entry" : "entries"}`}
              onMouseEnter={() => setHovered(bar)}
              onMouseLeave={() => setHovered(null)}
              onFocus={() => setHovered(bar)}
              onBlur={() => setHovered(null)}
              className="group flex h-full w-full items-end border-b border-border pb-0.5 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
            >
              <span
                className={cn(
                  "block w-full rounded-t-[2px] transition-opacity",
                  empty
                    ? "border border-dashed border-border-strong bg-transparent"
                    : "bg-foreground/80 group-hover:bg-primary",
                )}
                style={{ height: `${heightPct}%` }}
              />
            </button>
          );
        })}
      </div>
      <div
        data-slot="stat-concentration-readout"
        className="flex min-h-[16px] items-center justify-between text-[11px] leading-[1.3] text-muted-foreground tabular-nums"
      >
        {hovered ? (
          <span>
            {hovered.label} · {hovered.count} {hovered.count === 1 ? "entry" : "entries"}
          </span>
        ) : (
          <span>Section distribution</span>
        )}
      </div>
    </div>
  );
}

function FreshnessChart({ segments = [], buckets = [] }) {
  return (
    <div data-slot="stat-freshness-chart" className="flex flex-col gap-2">
      {segments.length > 0 && (
        <div
          className="flex h-[5px] w-full overflow-hidden rounded-[var(--r-meter)] bg-[var(--meter-track)]"
          role="img"
          aria-label="Freshness distribution"
        >
          {segments.map((seg) => (
            <span
              key={seg.label}
              title={`${seg.label}: ${seg.pct}%`}
              className={cn("h-full", TONE_BG[seg.tone] || TONE_BG.verdigris)}
              style={{ width: `${Math.max(0, seg.pct)}%` }}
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
            <div
              key={bucket.label}
              className="flex h-full flex-col items-center justify-end gap-1"
            >
              <div className="flex w-full flex-1 items-end border-b border-border pb-0.5">
                <span
                  className={cn(
                    "block w-full rounded-t-[2px] rounded-b-[1px]",
                    TONE_BG[bucket.tone] || TONE_BG.verdigris,
                  )}
                  style={{ height: `${Math.max(8, Math.min(100, bucket.pct || 0))}%` }}
                />
              </div>
              <span className="font-mono text-[11px] leading-[1.2] text-muted-foreground whitespace-nowrap">
                {bucket.label}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function BreakdownChart({ segments = [] }) {
  const total = Math.max(
    1,
    segments.reduce((acc, seg) => acc + (seg.count || 0), 0),
  );
  return (
    <div data-slot="stat-breakdown-chart" className="flex flex-col gap-2">
      <div
        className="flex h-[5px] w-full overflow-hidden rounded-[var(--r-meter)] bg-[var(--meter-track)]"
        role="img"
        aria-label="Queue breakdown"
      >
        {segments.map((seg) => (
          <span
            key={seg.label}
            className={cn("h-full", TONE_BG[seg.tone] || TONE_BG.cobalt)}
            style={{ width: `${Math.round(((seg.count || 0) / total) * 100)}%` }}
          />
        ))}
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
                  "inline-block h-[5px] w-[5px] shrink-0 rounded-[1px]",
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
  chart,
  footerLeft,
  footerAction,
  children,
  className,
  ref,
  ...props
}) {
  return (
    <div
      ref={ref}
      data-slot="stat-tile"
      className={cn(
        "relative flex flex-col justify-between gap-3 overflow-hidden rounded-lg border border-border bg-card p-4 text-card-foreground shadow-none",
        className,
      )}
      {...props}
    >
      <div className="flex flex-col gap-1">
        <span
          data-slot="stat-tile-label"
          className="text-xs font-medium leading-[1.3] text-muted-foreground"
        >
          {label}
        </span>
        <div className="flex items-baseline justify-between gap-2">
          <span
            data-slot="stat-tile-value"
            className="text-2xl font-semibold leading-[1.15] tracking-tight text-foreground tabular-nums"
          >
            {value}
          </span>
          {meta && (
            <span className="font-mono text-[11.5px] leading-[1.3] text-muted-foreground tabular-nums">
              {meta}
            </span>
          )}
        </div>
      </div>

      {chart?.type === "concentration" && <ConcentrationChart bars={chart.bars} />}
      {chart?.type === "freshness" && (
        <FreshnessChart segments={chart.segments} buckets={chart.buckets} />
      )}
      {chart?.type === "breakdown" && <BreakdownChart segments={chart.segments} />}
      {children}

      {(footerLeft || footerAction) && (
        <div
          data-slot="stat-tile-footer"
          className="flex items-center justify-between gap-2 border-t border-border pt-2.5 text-[11.5px] leading-[1.3] text-muted-foreground tabular-nums"
        >
          <span className="truncate">{footerLeft}</span>
          {footerAction && <span className="shrink-0">{footerAction}</span>}
        </div>
      )}
    </div>
  );
}

export { StatTile };
