import { useEffect, useState } from "react";
import { ClockCounterClockwiseIcon } from "@phosphor-icons/react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { HistoryPanel } from "@/components/settings/HistoryPanel";
import { listHistoryBatches } from "@/lib/api.js";
import { formatShortDate, formatSourceLabel } from "@/lib/overviewMetrics.js";

/**
 * Wave 1B Time Machine workspace shell (#/history).
 * Full left-to-right Today-first visual timeline scrubber lands in Wave 3.
 */
export function TimeMachineView({ packs = [], onRestored }) {
  const enabledPacks = packs.filter((p) => p.enabled !== false);
  const [selectedSection, setSelectedSection] = useState(
    () => enabledPacks[0]?.key || "profile",
  );
  const [batches, setBatches] = useState([]);

  useEffect(() => {
    let cancelled = false;
    listHistoryBatches(10)
      .then((rows) => {
        if (!cancelled) setBatches(Array.isArray(rows) ? rows : []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const activePack = enabledPacks.find((p) => p.key === selectedSection) || enabledPacks[0];

  return (
    <div data-slot="time-machine-page" className="space-y-5">
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <ClockCounterClockwiseIcon
            size={20}
            weight="regular"
            className="text-primary"
            aria-hidden="true"
          />
          <h1 className="text-[22px] font-semibold leading-[1.25] tracking-[-0.025em] text-foreground">
            Time Machine
          </h1>
        </div>
        <p className="max-w-prose text-[13.5px] text-muted-foreground">
          Browse section snapshots and recent imports. Restoring a snapshot is always reversible.
        </p>
      </div>

      {batches.length > 0 && (
        <section
          aria-label="Recent imports and runs"
          className="rounded-lg border border-border bg-card"
        >
          <div className="border-b border-border px-4 py-3">
            <h2 className="text-sm font-semibold text-foreground">Recent imports &amp; runs</h2>
          </div>
          <ul className="divide-y divide-border">
            {batches.map((b, idx) => (
              <li
                key={b.batch_id || b.id || idx}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-[13px]"
              >
                <div className="flex items-center gap-2.5">
                  <Badge variant="neutral">Import</Badge>
                  <span className="font-medium text-foreground">
                    {formatSourceLabel(b.source || b.client)}
                  </span>
                </div>
                <span className="font-mono text-xs text-muted-foreground tabular-nums">
                  {b.entity_count ?? b.count ?? 0} entries
                  {b.applied_at ? ` · ${formatShortDate(b.applied_at)}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {enabledPacks.length > 0 && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Choose section history">
            {enabledPacks.map((pack) => (
              <Button
                key={pack.key}
                variant={pack.key === activePack?.key ? "default" : "secondary"}
                size="sm"
                onClick={() => setSelectedSection(pack.key)}
              >
                {pack.title || pack.key}
              </Button>
            ))}
          </div>

          {activePack && (
            <div className="rounded-lg border border-border bg-card p-4">
              <HistoryPanel
                fixedSection={activePack.key}
                sectionTitle={activePack.title || activePack.key}
                pack={activePack}
                onRestored={onRestored}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
