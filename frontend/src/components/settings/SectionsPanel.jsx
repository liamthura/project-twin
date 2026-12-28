/**
 * Which sections are on, in one place, with per-section entry & token footprint
 * from GET /api/health-digest (MYGIST-27 Wave 2).
 */
import { useEffect, useState } from "react";

import { Switch } from "@/components/ui/switch";
import { getHealthDigest } from "@/lib/api.js";

function formatFootprint(stats) {
  if (!stats) return null;
  const entries = Number(stats.entities ?? 0);
  const tokens = Number(stats.tokens ?? 0);
  if (entries === 0 && tokens === 0) return "Empty";
  const entryLabel = `${entries} ${entries === 1 ? "entry" : "entries"}`;
  return tokens > 0 ? `${entryLabel} · ~${tokens.toLocaleString()}t` : entryLabel;
}

function formatEntryCount(stats) {
  if (!stats) return null;
  const entries = Number(stats.entities ?? 0);
  if (entries === 0) return "Empty";
  return `${entries} ${entries === 1 ? "entry" : "entries"}`;
}

export function SectionsPanel({ packs = [], onTogglePack }) {
  const [footprintBySection, setFootprintBySection] = useState({});

  useEffect(() => {
    let cancelled = false;
    getHealthDigest()
      .then((digest) => {
        if (cancelled) return;
        const rows = digest?.tokens?.by_section;
        if (!Array.isArray(rows)) return;
        const next = {};
        for (const row of rows) {
          if (row?.section) {
            next[row.section] = {
              entities: Number(row.entities ?? 0),
              tokens: Number(row.tokens ?? 0),
            };
          }
        }
        setFootprintBySection(next);
      })
      .catch(() => {
        // Non-fatal: switches still work without digest footprint metadata.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const optional = packs.filter((p) => !p.core);
  const alwaysOn = packs.filter((p) => p.core);

  return (
    <div data-slot="sections-panel" className="space-y-5">
      <p className="max-w-prose text-sm text-muted-foreground">
        A section that is off leaves the editor, and AI clients can no longer read
        or change it. Nothing in it is deleted: switch it back on and it returns
        exactly as it was.
      </p>

      <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
        {optional.map((p) => {
          const footprint = formatFootprint(footprintBySection[p.key]);
          return (
            <li key={p.key} className="flex items-center justify-between gap-4 p-4">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <p className="text-sm font-medium text-foreground">{p.title}</p>
                  {footprint && (
                    <span className="font-mono text-[11.5px] text-muted-foreground tabular-nums">
                      {footprint}
                    </span>
                  )}
                </div>
                {p.description && (
                  <p className="text-xs leading-relaxed text-muted-foreground">{p.description}</p>
                )}
              </div>
              <Switch
                checked={p.enabled}
                onCheckedChange={(next) => onTogglePack?.(p.key, next)}
                aria-label={p.title}
                className="shrink-0"
              />
            </li>
          );
        })}
      </ul>

      {alwaysOn.length > 0 && (
        <p data-slot="sections-always-on" className="text-xs text-muted-foreground">
          {`Always on: ${alwaysOn
            .map((p) => {
              const count = formatEntryCount(footprintBySection[p.key]);
              return count ? `${p.title} (${count})` : p.title;
            })
            .join(", ")}.`}
        </p>
      )}
    </div>
  );
}
