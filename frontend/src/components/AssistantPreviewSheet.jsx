import { useCallback, useEffect, useState } from "react";
import { CopyIcon } from "@phosphor-icons/react";

import { FOCUS_RING } from "@/components/controls";
import { MatPanel } from "@/components/ui/mat-panel";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { SwapActionButton } from "@/components/ui/swap-action-button";
import { exportPrime, previewMcpContext } from "@/lib/api.js";

const MODES = [
  { id: "prime", label: "Prime" },
  { id: "minimal", label: "Minimal" },
  { id: "professional", label: "Professional" },
];

const BUDGETS = [600, 1200, 2000];

/**
 * Lightweight Wave 1B Preview as Assistant slide-over drawer framed in Wave 0's
 * 5px concentric MatPanel (17px outer / 12px inner). Uses Wave 1A's
 * GET /api/mcp/preview when present and degrades gracefully to GET /api/export/prime.
 */
export function AssistantPreviewSheet({ open, onOpenChange }) {
  const [mode, setMode] = useState("prime");
  const [budget, setBudget] = useState(600);
  const [content, setContent] = useState("");
  const [receipt, setReceipt] = useState(null);
  const [loading, setLoading] = useState(false);

  const loadPreview = useCallback(async () => {
    if (!open) return;
    setLoading(true);
    try {
      if (mode === "prime") {
        const res = await exportPrime(budget);
        setContent(res?.markdown || res?.content || JSON.stringify(res, null, 2));
        setReceipt({
          tokens: res?.estimated_tokens ?? res?.tokens ?? null,
          budget,
          savedPct: res?.saved_pct ?? null,
        });
      } else {
        try {
          const res = await previewMcpContext({ scope: mode, detail: "titles" });
          const { receipt: r, ...payload } = res || {};
          setContent(JSON.stringify(payload, null, 2));
          setReceipt({
            tokens: r?.tokens_returned ?? null,
            budget: r?.tokens_baseline ?? null,
            savedPct: r?.saved_pct ?? null,
          });
        } catch {
          // Graceful degradation when Wave 1A parity endpoint is unavailable
          const fallback = await exportPrime(budget);
          setContent(fallback?.markdown || fallback?.content || "");
          setReceipt({
            tokens: fallback?.estimated_tokens ?? null,
            budget,
            savedPct: null,
          });
        }
      }
    } catch {
      setContent("Unable to load assistant preview right now.");
      setReceipt(null);
    } finally {
      setLoading(false);
    }
  }, [open, mode, budget]);

  useEffect(() => {
    loadPreview();
  }, [loadPreview]);

  const handleCopy = async () => {
    if (!content) return;
    await navigator.clipboard?.writeText(content);
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full max-w-lg overflow-y-auto bg-background p-3 sm:p-4"
      >
        <MatPanel className="h-full" stageClassName="flex h-full flex-col">
          <div className="border-b border-border p-4 pr-12">
            <SheetHeader className="text-left">
              <SheetTitle>Preview as Assistant</SheetTitle>
              <SheetDescription>
                Exact payload an assistant receives. Quarantined items and secrets are always excluded.
              </SheetDescription>
            </SheetHeader>

            <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div
                role="group"
                aria-label="Preview scope"
                className="mygist-seg-track grid grid-cols-3 sm:inline-flex"
              >
                {MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    aria-pressed={mode === m.id}
                    onClick={() => setMode(m.id)}
                    className={`mygist-seg-thumb inline-flex h-[30px] items-center justify-center px-2.5 text-xs font-medium max-md:h-11 max-md:min-h-[44px] max-md:text-sm ${FOCUS_RING}`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {mode === "prime" && (
                <div
                  role="group"
                  aria-label="Prime token budget"
                  className="mygist-seg-track grid grid-cols-3 sm:inline-flex"
                >
                  {BUDGETS.map((b) => (
                    <button
                      key={b}
                      type="button"
                      aria-pressed={budget === b}
                      onClick={() => setBudget(b)}
                      className={`mygist-seg-thumb inline-flex h-[30px] items-center justify-center px-2 font-mono text-xs font-medium tabular-nums max-md:h-11 max-md:min-h-[44px] max-md:text-sm ${FOCUS_RING}`}
                    >
                      {b}t
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 border-b border-border bg-secondary/50 px-4 py-2 text-xs text-muted-foreground tabular-nums">
            <span>
              {receipt?.tokens
                ? `${receipt.tokens}${receipt.budget ? ` / ${receipt.budget}t` : "t"} · 0 secrets`
                : "0 secrets · Quarantined excluded"}
            </span>
            {typeof receipt?.savedPct === "number" && (
              <span>{Math.round(receipt.savedPct)}% smaller than full scope</span>
            )}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            <pre className="whitespace-pre-wrap break-words rounded-md bg-secondary/60 p-3 font-mono text-xs leading-relaxed text-foreground">
              {loading ? "Loading preview…" : content || "No entries yet."}
            </pre>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-border p-3.5">
            <SwapActionButton
              variant="default"
              idleLabel={
                <>
                  <CopyIcon size={14} weight="regular" aria-hidden="true" />
                  <span>Copy output</span>
                </>
              }
              doneLabel="Copied"
              disabled={!content || loading}
              onAction={handleCopy}
              className="w-full sm:w-[136px]"
            />
          </div>
        </MatPanel>
      </SheetContent>
    </Sheet>
  );
}
