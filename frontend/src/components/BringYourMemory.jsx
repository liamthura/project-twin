import { useRef, useState } from "react";
import {
  CircleNotchIcon,
  CopyIcon,
  UploadSimpleIcon,
  WarningIcon,
} from "@phosphor-icons/react";

import { FOCUS_RING } from "@/components/controls";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { SwapActionButton } from "@/components/ui/swap-action-button";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/use-toast";
import { getImportPrompt, importMemory } from "@/lib/api.js";

const IMPORT_SOURCES = [
  ["chatgpt", "ChatGPT"],
  ["claude", "Claude"],
  ["gemini", "Gemini"],
  ["mygist_card", "MyGist Card"],
  ["other", "Other"],
];

const FALLBACK_IMPORT_PROMPT =
  "List every durable fact you have saved about me — grouped under ## Profile, ## Preferences, ## Projects, ## Skills & Knowledge, ## Goals, and ## Lifestyle & Hobbies — as concise first-person bullet points. Exclude passwords, API keys, payment details, and private contact details of other people.";

/**
 * Bring-Your-Memory 3-step import, shared by MCP Portability, Overview's
 * waiting state and onboarding. Imports only ever land in Review as pending
 * suggestions — nothing is approved or written to the persona here.
 */
export function BringYourMemory({
  routingEnabled = false,
  onImported,
  onOpenReview,
  headingId = "bring-memory-heading",
  embedded = false,
  hideHeading = false,
}) {
  const { toast } = useToast();
  const [memorySource, setMemorySource] = useState("claude");
  const [memoryText, setMemoryText] = useState("");
  const [autoClassify, setAutoClassify] = useState(false);
  const [memoryImporting, setMemoryImporting] = useState(false);
  const [memoryResult, setMemoryResult] = useState(null);
  const [memoryError, setMemoryError] = useState(null);
  const [promptText, setPromptText] = useState(FALLBACK_IMPORT_PROMPT);
  const memoryFileInput = useRef(null);

  const handleCopyImportPrompt = async () => {
    let textToCopy = promptText;
    try {
      const res = await getImportPrompt();
      if (res?.prompt) {
        textToCopy = res.prompt;
        setPromptText(res.prompt);
      }
    } catch {
      // Fallback prompt stays ready offline.
    }
    try {
      await navigator.clipboard.writeText(textToCopy);
      toast({
        title: "Prompt copied",
        description: "Paste it into ChatGPT, Claude, or Gemini.",
        variant: "success",
      });
    } catch (error) {
      toast({
        title: "Copy failed",
        description: error.message,
        variant: "destructive",
      });
      throw error;
    }
  };

  const runMemoryImport = async ({ text = "", file = null }) => {
    setMemoryImporting(true);
    setMemoryError(null);
    setMemoryResult(null);
    try {
      const res = await importMemory({
        text,
        file,
        source: memorySource,
        autoClassify: routingEnabled ? autoClassify : false,
      });
      setMemoryResult(res);
      if (!file) setMemoryText("");
      onImported?.();
      const pending = res?.counts?.pending ?? 0;
      const quarantined = res?.counts?.quarantined ?? 0;
      toast({
        title: "Imported to Review",
        description: `${pending} ready to review${quarantined ? `, ${quarantined} quarantined` : ""}.`,
        variant: "success",
      });
    } catch (error) {
      setMemoryError(error.detail || error.message || "Memory import failed.");
    } finally {
      setMemoryImporting(false);
    }
  };

  const handleMemoryFileChosen = (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    runMemoryImport({ file });
  };

  const content = (
    <>
      {!hideHeading && (
        <div className="space-y-1">
          <h2 id={headingId} className="text-[14.5px] font-semibold leading-[1.3] text-foreground">
            Bring your memory
          </h2>
          <p className="text-xs leading-[1.45] text-muted-foreground">
            Import saved memories from ChatGPT, Claude, Gemini, or a MyGist Card. Everything lands
            in Review first — nothing is added until you approve it.
          </p>
        </div>
      )}

      <div role="group" aria-labelledby="memory-source-label" className="space-y-2">
        <p id="memory-source-label" className="text-xs font-medium text-foreground">
          Source
        </p>
        <div className="mygist-seg-track flex flex-wrap gap-0.5">
          {IMPORT_SOURCES.map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={memorySource === key}
              onClick={() => setMemorySource(key)}
              className={`mygist-seg-thumb inline-flex h-[30px] flex-auto items-center justify-center whitespace-nowrap px-2.5 text-xs font-medium max-md:h-11 max-md:min-h-[44px] max-md:text-sm ${FOCUS_RING}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-2 rounded-md border border-border bg-secondary/40 p-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs font-medium text-foreground">
            Step 1: Ask your assistant for its memory
          </p>
          <SwapActionButton
            variant="secondary"
            size="sm"
            idleLabel={
              <>
                <CopyIcon size={14} weight="regular" aria-hidden="true" />
                <span>Copy memory prompt</span>
              </>
            }
            doneLabel="Copied"
            onAction={handleCopyImportPrompt}
            className="w-full shrink-0 sm:w-[172px]"
          />
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">{promptText}</p>
      </div>

      <div className="space-y-2.5">
        <Label htmlFor="memory-import-text" className="text-xs font-medium">
          Step 2: Paste memory text or upload a file
        </Label>
        <Textarea
          id="memory-import-text"
          value={memoryText}
          onChange={(e) => {
            setMemoryText(e.target.value);
            if (memoryError) setMemoryError(null);
          }}
          placeholder="Paste your exported memory bullets, Markdown, or MyGist Card JSON…"
          rows={4}
          disabled={memoryImporting}
          className="text-xs"
        />
        {routingEnabled && (
          <div className="flex items-center gap-2">
            <Checkbox
              id="memory-auto-classify"
              className="tap-target"
              checked={autoClassify}
              onCheckedChange={(v) => setAutoClassify(v === true)}
            />
            <Label htmlFor="memory-auto-classify" className="text-xs font-normal">
              Auto-classify notes into sections
            </Label>
          </div>
        )}
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <Button
            variant="default"
            size="sm"
            onClick={() => runMemoryImport({ text: memoryText })}
            disabled={memoryImporting || !memoryText.trim()}
            className="w-full sm:w-auto"
          >
            {memoryImporting ? (
              <CircleNotchIcon size={14} weight="regular" className="animate-spin" aria-hidden="true" />
            ) : (
              "Import pasted text"
            )}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => memoryFileInput.current?.click()}
            disabled={memoryImporting}
            className="w-full sm:w-auto"
          >
            <UploadSimpleIcon size={14} weight="regular" aria-hidden="true" />
            Upload .md / .txt / .json / .zip
          </Button>
          <input
            ref={memoryFileInput}
            data-testid="memory-import-file"
            type="file"
            accept=".md,.txt,.json,.zip"
            onChange={handleMemoryFileChosen}
            className="hidden"
          />
        </div>
      </div>

      {memoryError && (
        <p role="alert" className="text-xs text-destructive">
          {memoryError}
        </p>
      )}

      <div className="space-y-1 rounded-md border border-border bg-secondary/40 p-3 text-xs leading-relaxed text-muted-foreground">
        <p className="font-medium text-foreground">Step 3: Review before anything is saved</p>
        <p>
          Imports are queued as pending suggestions in Review. Approve or reject them there;
          flagged items stay quarantined until you decide.
        </p>
      </div>

      {memoryResult?.counts && (
        <div
          role="status"
          className={`space-y-1.5 rounded-md border p-3 text-xs ${
            memoryResult.counts.quarantined > 0
              ? "border-warning-border bg-warning-tint"
              : "border-border bg-secondary/40"
          }`}
        >
          <p className="flex items-center gap-1.5 font-medium text-foreground">
            {memoryResult.counts.quarantined > 0 && (
              <WarningIcon
                size={14}
                weight="regular"
                className="shrink-0 text-warning-ink"
                aria-hidden="true"
              />
            )}
            Queued for review ({memoryResult.format})
          </p>
          <p className="tabular-nums text-muted-foreground">
            {memoryResult.counts.pending} pending
            {memoryResult.counts.quarantined > 0 && ` · ${memoryResult.counts.quarantined} quarantined`}
            {memoryResult.counts.skipped_existing > 0 && ` · ${memoryResult.counts.skipped_existing} already in persona`}
            {memoryResult.counts.duplicate_pending > 0 && ` · ${memoryResult.counts.duplicate_pending} duplicate`}
            {memoryResult.counts.previously_rejected > 0 && ` · ${memoryResult.counts.previously_rejected} previously rejected`}
            {memoryResult.counts.truncated > 0 && ` · ${memoryResult.counts.truncated} truncated (100-item batch cap)`}
          </p>
          {memoryResult.counts.quarantined > 0 && (
            <p className="font-medium text-warning-ink">
              Flagged items are held in the Quarantined tab for explicit review.
            </p>
          )}
          {onOpenReview ? (
            <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={onOpenReview}>
              Open Review queue
            </Button>
          ) : (
            <a href="#/review" className="inline-block text-xs underline hover:text-foreground">
              Open Review queue
            </a>
          )}
        </div>
      )}
    </>
  );

  if (embedded) return <div className="space-y-3.5">{content}</div>;

  return (
    <section
      aria-labelledby={hideHeading ? undefined : headingId}
      data-slot="bring-memory-section"
      className="space-y-3.5 rounded-lg border border-border bg-card p-4"
    >
      {content}
    </section>
  );
}
