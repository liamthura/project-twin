import { useCallback, useEffect, useState } from "react";
import { CopyIcon, DownloadSimpleIcon } from "@phosphor-icons/react";

import { FOCUS_RING } from "@/components/controls";
import { Button } from "@/components/ui/button";
import { MatPanel } from "@/components/ui/mat-panel";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { SwapActionButton } from "@/components/ui/swap-action-button";
import { useToast } from "@/components/ui/use-toast";
import { exportPrime, previewMcpContext } from "@/lib/api.js";
import { downloadTextBlob, labelForField } from "@/components/mcp/exportHelpers";

const MODES = [
  { id: "prime", label: "Prime" },
  { id: "minimal", label: "Minimal" },
  { id: "professional", label: "Professional" },
  { id: "titles", label: "Section titles" },
];

const BUDGETS = [600, 1200, 2000];

/**
 * On-demand Preview as Assistant slide-over drawer framed in a 5px concentric
 * MatPanel (17px outer / 12px inner). Reachable from Header, Overview, any
 * Persona section, and MCP Control Room.
 *
 * Uses GET /api/export/prime (for Prime 600/1200/2000t) and GET /api/mcp/preview
 * (for Minimal, Professional, and Section titles), omitting `detail` when unset
 * so backend scope-aware defaults remain intact. Never exposes quarantined
 * content or secrets.
 */
export function AssistantPreviewDrawer({
  open,
  onOpenChange,
  defaultSection = null,
  sectionTitle = null,
}) {
  const { toast } = useToast();
  const [mode, setMode] = useState("prime");
  const [budget, setBudget] = useState(600);
  const [content, setContent] = useState("");
  const [filename, setFilename] = useState("MYGIST-PRIME.md");
  const [receipt, setReceipt] = useState(null);
  const [errorMsg, setErrorMsg] = useState(null);
  const [loading, setLoading] = useState(false);

  const loadPreview = useCallback(async () => {
    if (!open) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      if (mode === "prime") {
        const res = await exportPrime(budget);
        const body = res?.text || res?.markdown || res?.content || "";
        setContent(body);
        setFilename(res?.filename || "MYGIST-PRIME.md");
        setReceipt({
          tokens: res?.tokens_estimate ?? res?.estimated_tokens ?? res?.tokens ?? null,
          budget: res?.budget ?? budget,
          savedPct: typeof res?.saved_pct === "number" ? res.saved_pct : null,
          trimmed: Boolean(res?.truncated),
          trimReason: res?.truncated
            ? `Trimmed to stay within the ${res?.budget ?? budget}-token budget.`
            : null,
          version: res?.persona_version ? res.persona_version.slice(0, 8) : null,
          endpoint: "mygist://export/prime",
        });
      } else {
        const requestArgs =
          mode === "titles"
            ? { scope: defaultSection || "full", detail: "titles" }
            : { scope: mode };
        try {
          const res = await previewMcpContext(requestArgs);
          const { receipt: r, ...payload } = res || {};
          setContent(JSON.stringify(payload, null, 2));
          setFilename(
            mode === "titles"
              ? `mygist-preview-${defaultSection || "sections"}-titles.json`
              : `mygist-preview-${mode}.json`,
          );
          setReceipt({
            tokens: r?.tokens_returned ?? null,
            budget: r?.tokens_full_persona ?? r?.tokens_baseline ?? null,
            savedPct: typeof r?.saved_pct === "number" ? r.saved_pct : null,
            trimmed: Boolean(r?.trimmed || r?.trim_reason),
            trimReason:
              r?.trim_reason === "budget"
                ? "Trimmed to stay within the requested context scope."
                : r?.trim_reason || (r?.trimmed ? "Trimmed to fit the requested context scope." : null),
            version: null,
            endpoint: `mygist://mcp/preview/${requestArgs.scope}`,
          });
        } catch (err) {
          if (err?.status === 422 && err?.code === "credential_like_text") {
            throw err;
          }
          // Graceful degradation when Wave 1A parity endpoint is unavailable
          const fallback = await exportPrime(budget);
          setContent(fallback?.text || fallback?.markdown || fallback?.content || "");
          setFilename(fallback?.filename || "MYGIST-PRIME.md");
          setReceipt({
            tokens: fallback?.tokens_estimate ?? fallback?.estimated_tokens ?? null,
            budget: fallback?.budget ?? budget,
            savedPct: null,
            trimmed: Boolean(fallback?.truncated),
            trimReason: null,
            version: fallback?.persona_version ? fallback.persona_version.slice(0, 8) : null,
            endpoint: "mygist://export/prime",
          });
        }
      }
    } catch (error) {
      setContent("");
      setReceipt(null);
      if (error?.status === 422 && error?.code === "credential_like_text") {
        setErrorMsg(
          `This preview was blocked because it contains a password or key. Remove it from ${labelForField(error.field)} in the editor.`,
        );
      } else {
        setErrorMsg(error?.detail || error?.message || "Unable to load assistant preview right now.");
      }
    } finally {
      setLoading(false);
    }
  }, [open, mode, budget, defaultSection]);

  useEffect(() => {
    loadPreview();
  }, [loadPreview]);

  const handleCopy = async () => {
    if (!content) throw new Error("Nothing to copy");
    await navigator.clipboard?.writeText(content);
    toast({
      title: "Copied to clipboard",
      description: `Copied ${filename}`,
      variant: "success",
    });
  };

  const handleDownload = () => {
    if (!content) return;
    const mime = filename.endsWith(".json")
      ? "application/json;charset=utf-8"
      : "text/markdown;charset=utf-8";
    downloadTextBlob(content, filename, mime);
    toast({
      title: "Download started",
      description: `Downloaded ${filename}`,
      variant: "success",
    });
  };

  const fillPct =
    receipt?.tokens && receipt?.budget
      ? Math.max(4, Math.min(100, Math.round((receipt.tokens / receipt.budget) * 100)))
      : 0;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        data-slot="assistant-preview-drawer"
        className="w-full max-w-lg overflow-hidden bg-background p-3 sm:p-4"
      >
        <MatPanel className="h-full" stageClassName="flex h-full flex-col">
          {/* Drawer Header + Recessed Mode & Budget Switchers */}
          <div className="border-b border-border p-4 pr-12">
            <SheetHeader className="pr-0 text-left">
              <SheetTitle>Preview as Assistant</SheetTitle>
              <SheetDescription>
                Exact payload delivered over MCP
                {mode === "titles" && sectionTitle ? ` · ${sectionTitle}` : ""}.
              </SheetDescription>
            </SheetHeader>

            <div className="mt-3 space-y-2">
              <div
                role="group"
                aria-label="Preview scope"
                className="mygist-seg-track grid grid-cols-2 gap-0.5 sm:grid-cols-4"
              >
                {MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    aria-pressed={mode === m.id}
                    onClick={() => setMode(m.id)}
                    className={`mygist-seg-thumb inline-flex h-[30px] items-center justify-center whitespace-nowrap px-2 text-xs font-medium max-md:h-11 max-md:min-h-[44px] max-md:text-sm ${FOCUS_RING}`}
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
                      className={`mygist-seg-thumb inline-flex h-[30px] items-center justify-center px-3 font-mono text-xs font-medium tabular-nums max-md:h-11 max-md:min-h-[44px] max-md:text-sm ${FOCUS_RING}`}
                    >
                      {b}t
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Flattened Single-Border Receipt Bar (zero card-in-card double border) */}
          <div
            data-slot="drawer-receipt-bar"
            className="space-y-2 border-b border-border bg-secondary/40 px-4 py-2.5 text-xs tabular-nums"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-foreground">
                {receipt?.tokens !== null && receipt?.tokens !== undefined
                  ? `${receipt.tokens.toLocaleString()}${
                      receipt.budget ? ` / ${receipt.budget.toLocaleString()}t` : "t"
                    } · 0 secrets`
                  : "0 secrets · Quarantined excluded"}
              </span>
              <span className="text-muted-foreground">
                {typeof receipt?.savedPct === "number"
                  ? `${Math.round(receipt.savedPct)}% smaller than full scope`
                  : receipt?.version
                    ? `v:${receipt.version}`
                    : "Live MCP view"}
              </span>
            </div>

            {fillPct > 0 && (
              <div className="h-[3px] w-full overflow-hidden rounded-[var(--r-meter)] bg-[var(--meter-track)]">
                <div
                  className="h-full rounded-[var(--r-meter)] bg-[var(--meter-fill)] transition-[width] duration-medium ease-out-quint"
                  style={{ width: `${fillPct}%` }}
                />
              </div>
            )}

            {receipt?.trimmed && receipt?.trimReason && (
              <p className="text-[11.5px] font-medium text-warning-ink">{receipt.trimReason}</p>
            )}

            <p className="text-[11.5px] leading-[1.35] text-muted-foreground">
              Excluded: quarantined items, secrets, circle, contact, nationality, and disabled
              sections.
            </p>
          </div>

          {/* Payload Body */}
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {errorMsg ? (
              <div
                role="alert"
                className="rounded-md border border-destructive-border bg-destructive-tint p-3 text-xs leading-relaxed text-destructive-ink"
              >
                {errorMsg}
              </div>
            ) : (
              <pre className="whitespace-pre-wrap break-words rounded-md bg-secondary/60 p-3 font-mono text-xs leading-relaxed text-foreground">
                {loading ? "Loading preview…" : content || "No entries yet."}
              </pre>
            )}
          </div>

          {/* Drawer Footer */}
          <div className="flex flex-col gap-2 border-t border-border p-3.5 sm:flex-row sm:items-center sm:justify-between">
            <span className="truncate font-mono text-[11.5px] text-muted-foreground">
              {receipt?.endpoint || "mygist://export/prime"}
            </span>
            <div className="grid grid-cols-2 gap-2 sm:flex sm:shrink-0 sm:items-center">
              <Button
                variant="secondary"
                size="sm"
                onClick={handleDownload}
                disabled={!content || loading}
                className="w-full sm:w-[112px]"
              >
                <DownloadSimpleIcon size={14} weight="regular" aria-hidden="true" />
                Download
              </Button>
              <SwapActionButton
                variant="default"
                size="sm"
                idleLabel={
                  <>
                    <CopyIcon size={14} weight="regular" aria-hidden="true" />
                    <span>{mode === "prime" ? "Copy Prime" : "Copy"}</span>
                  </>
                }
                doneLabel="Copied"
                disabled={!content || loading}
                onAction={handleCopy}
                className="w-full sm:w-[126px]"
              />
            </div>
          </div>
        </MatPanel>
      </SheetContent>
    </Sheet>
  );
}
