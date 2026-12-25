import { useEffect, useRef, useState } from "react";
import {
  CircleNotchIcon,
  CopyIcon,
  DownloadSimpleIcon,
  UploadSimpleIcon,
  WarningIcon,
} from "@phosphor-icons/react";

import { FOCUS_RING } from "@/components/controls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SwapActionButton } from "@/components/ui/swap-action-button";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/use-toast";
import {
  exportCard,
  exportPersona,
  exportPrime,
  getImportPrompt,
  importMemory,
  saveExportFilename,
} from "@/lib/api.js";
import { PROPOSE, WRITE } from "@/lib/scopes.js";
import { downloadTextBlob, labelForField } from "./exportHelpers";

const IMPORT_SOURCES = [
  ["chatgpt", "ChatGPT"],
  ["claude", "Claude"],
  ["gemini", "Gemini"],
  ["mygist_card", "MyGist Card"],
  ["other", "Other"],
];

const FALLBACK_IMPORT_PROMPT =
  "List every durable fact you have saved about me — grouped under ## Profile, ## Preferences, ## Projects, ## Skills & Knowledge, ## Goals, and ## Lifestyle & Hobbies — as concise first-person bullet points. Exclude passwords, API keys, payment details, and private contact details of other people.";

const EXPORT_LEVELS = [
  ["minimal", "Minimal"],
  ["standard", "Standard"],
  ["professional", "Professional"],
  ["full", "Full"],
];

const PRIME_BUDGETS = [600, 1200, 2000];

function formatBytes(size) {
  if (typeof size !== "number" || Number.isNaN(size)) return "Ready";
  if (size < 1024) return `${size} B`;
  return `${(size / 1024).toFixed(1)} KB`;
}

function truncateDigest(digest) {
  if (!digest) return "";
  const str = String(digest);
  if (str.length <= 18) return str;
  return `${str.slice(0, 11)}…${str.slice(-4)}`;
}

function formatPromptScope(scope) {
  if (scope === WRITE) return "Write";
  if (scope === PROPOSE) return "Propose";
  return "Read";
}

/**
 * MCP Control Room — Skills & Cards / Portability surface (#/mcp/portability).
 *
 * Replaces the export/import/Prime portions of DataPanel.jsx and pairs them with
 * the read-only SEP-2640 Skills & Prompts inspector (with copyable SHA-256 digests).
 */
export function PortabilityPanel({
  capabilities = null,
  exportFilename = "",
  onExportFilenameSaved,
  routingEnabled = false,
  onImported,
  onOpenReview,
}) {
  const { toast } = useToast();

  // Prime card state
  const [primeBudget, setPrimeBudget] = useState(600);
  const [primeDownloading, setPrimeDownloading] = useState(false);
  const [primePreviewOpen, setPrimePreviewOpen] = useState(false);
  const [primePreviewLoading, setPrimePreviewLoading] = useState(false);
  const [primePreview, setPrimePreview] = useState(null);
  const [primeError, setPrimeError] = useState(null);

  // Bring-Your-Memory state
  const [memorySource, setMemorySource] = useState("claude");
  const [memoryText, setMemoryText] = useState("");
  const [autoClassify, setAutoClassify] = useState(false);
  const [memoryImporting, setMemoryImporting] = useState(false);
  const [memoryResult, setMemoryResult] = useState(null);
  const [memoryError, setMemoryError] = useState(null);
  const [promptText, setPromptText] = useState(FALLBACK_IMPORT_PROMPT);
  const memoryFileInput = useRef(null);

  // MyGist Card & Markdown persona export state
  const [filename, setFilename] = useState(exportFilename || "");
  const [savedFilename, setSavedFilename] = useState(exportFilename || "");
  const [filenameError, setFilenameError] = useState(null);
  const [savingFilename, setSavingFilename] = useState(false);
  const [level, setLevel] = useState("standard");
  const [downloadingCard, setDownloadingCard] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [preview, setPreview] = useState(null);
  const [previewError, setPreviewError] = useState(null);

  useEffect(() => {
    if (exportFilename && !savedFilename) {
      setFilename(exportFilename);
      setSavedFilename(exportFilename);
    }
  }, [exportFilename, savedFilename]);

  // --- Prime Card handlers ---
  const fetchPrimeCard = async (targetBudget = primeBudget) => {
    setPrimeError(null);
    try {
      return await exportPrime(targetBudget);
    } catch (error) {
      if (error.status === 422 && error.code === "credential_like_text") {
        setPrimeError(
          `This looks like it contains a password or a key, so MyGist will not export it. Remove it from ${labelForField(error.field)} in the editor.`,
        );
      } else {
        setPrimeError(error.detail || error.message || "Could not render Prime card.");
      }
      return null;
    }
  };

  const fetchPrimePreview = async (targetBudget = primeBudget) => {
    setPrimePreviewOpen(true);
    setPrimePreviewLoading(true);
    try {
      const res = await fetchPrimeCard(targetBudget);
      setPrimePreview(res);
      return res;
    } finally {
      setPrimePreviewLoading(false);
    }
  };

  const handlePrimeBudgetChange = (nextBudget) => {
    setPrimeBudget(nextBudget);
    if (primeError) setPrimeError(null);
    if (primePreviewOpen) {
      fetchPrimePreview(nextBudget);
    }
  };

  const handleCopyPrime = async () => {
    const res = await fetchPrimeCard();
    if (!res?.text) throw new Error("Prime card unavailable");
    await navigator.clipboard.writeText(res.text);
    toast({
      title: "Copied to clipboard",
      description: `Copied ${res.filename || "MYGIST-PRIME.md"}`,
      variant: "success",
    });
  };

  const handleDownloadPrime = async () => {
    setPrimeDownloading(true);
    try {
      const res = await fetchPrimeCard();
      if (!res?.text) return;
      const targetName = res.filename || "MYGIST-PRIME.md";
      downloadTextBlob(res.text, targetName, "text/markdown;charset=utf-8");
      toast({
        title: "Download started",
        description: `Downloaded ${targetName}`,
        variant: "success",
      });
    } finally {
      setPrimeDownloading(false);
    }
  };

  // --- Bring-Your-Memory handlers ---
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

  // --- MyGist Card & Markdown Export handlers ---
  const fetchPreview = async (targetLevel) => {
    setPreviewOpen(true);
    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const result = await exportPersona(targetLevel);
      setPreview(result);
      if (result.filename && !filename) {
        setFilename(result.filename);
        setSavedFilename(result.filename);
      }
      return result;
    } catch (error) {
      setPreview(null);
      if (error.status === 422 && error.code === "credential_like_text") {
        setPreviewError(
          `This looks like it contains a password or a key, so MyGist will not export it. Remove it from ${labelForField(error.field)} in the editor.`,
        );
      } else {
        setPreviewError(error.detail || error.message || "Could not render preview.");
      }
      return null;
    } finally {
      setPreviewLoading(false);
    }
  };

  const commitFilename = async () => {
    const trimmed = filename.trim();
    if (!trimmed || trimmed === savedFilename) {
      setFilenameError(null);
      return true;
    }
    setSavingFilename(true);
    setFilenameError(null);
    try {
      const res = await saveExportFilename(trimmed);
      const persisted = res?.export_filename || trimmed;
      setFilename(persisted);
      setSavedFilename(persisted);
      onExportFilenameSaved?.(persisted);
      if (previewOpen) {
        await fetchPreview(level);
      }
      return true;
    } catch (error) {
      setFilenameError(error.detail || error.message || "Invalid file name.");
      return false;
    } finally {
      setSavingFilename(false);
    }
  };

  const handleLevelChange = (nextLevel) => {
    setLevel(nextLevel);
    if (previewOpen) {
      fetchPreview(nextLevel);
    }
  };

  const handleCopyMarkdown = async () => {
    if (!preview?.text) return;
    let current = preview;
    if (filename.trim() && filename.trim() !== savedFilename) {
      const ok = await commitFilename();
      if (!ok) throw new Error("Invalid file name");
      const refreshed = await fetchPreview(level);
      if (!refreshed) throw new Error("Preview unavailable");
      current = refreshed;
    }
    const activeName = current.filename || filename.trim() || "MYGIST.md";
    try {
      await navigator.clipboard.writeText(current.text);
      toast({
        title: "Copied to clipboard",
        description: `Copied ${activeName}`,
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

  const handleDownloadMarkdown = async () => {
    if (!preview?.text) return;
    let current = preview;
    if (filename.trim() && filename.trim() !== savedFilename) {
      const ok = await commitFilename();
      if (!ok) return;
      const refreshed = await fetchPreview(level);
      if (!refreshed) return;
      current = refreshed;
    }
    const activeName = current.filename || filename.trim() || "MYGIST.md";
    downloadTextBlob(current.text, activeName, "text/markdown;charset=utf-8");
    toast({
      title: "Download started",
      description: `Downloaded ${activeName}`,
      variant: "success",
    });
  };

  const handleDownloadCard = async () => {
    setDownloadingCard(true);
    setPreviewError(null);
    try {
      const card = await exportCard(level);
      const cardName = `mygist-card-${level}.json`;
      downloadTextBlob(
        JSON.stringify(card, null, 2),
        cardName,
        "application/json;charset=utf-8",
      );
      toast({
        title: "Download started",
        description: `Downloaded ${cardName}`,
        variant: "success",
      });
    } catch (error) {
      if (error.status === 422 && error.code === "credential_like_text") {
        setPreviewOpen(true);
        setPreviewError(
          `This looks like it contains a password or a key, so MyGist will not export it. Remove it from ${labelForField(error.field)} in the editor.`,
        );
      } else {
        toast({
          title: "Card download failed",
          description: error.detail || error.message,
          variant: "destructive",
        });
      }
    } finally {
      setDownloadingCard(false);
    }
  };

  const skills = Array.isArray(capabilities?.skills) ? capabilities.skills : [];
  const prompts = Array.isArray(capabilities?.prompts) ? capabilities.prompts : [];

  return (
    <div data-slot="portability-panel" className="space-y-5">
      {/* 1. Read-Only SEP-2640 Skills & Prompts Inspector */}
      <section
        aria-label="Published MCP skills and prompts"
        data-slot="skills-inspector"
        className="overflow-hidden rounded-lg border border-border bg-card"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
          <div className="space-y-0.5">
            <h2 className="text-[14.5px] font-semibold leading-[1.3] text-foreground">
              SEP-2640 Skills &amp; Prompts
            </h2>
            <p className="text-xs text-muted-foreground">
              Read-only capability manifests with verified SHA-256 digests.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant="neutral">Read-only</Badge>
            {skills.length > 0 && (
              <Badge variant="verdigris" className="tabular-nums">
                {skills.length} skills
              </Badge>
            )}
          </div>
        </div>

        {skills.length === 0 && prompts.length === 0 ? (
          <p className="px-4 py-4 text-xs text-muted-foreground">
            Skill manifests load automatically from your server&apos;s MCP capabilities endpoint.
          </p>
        ) : (
          <div className="divide-y divide-border">
            {skills.map((skill) => (
              <div
                key={skill.name}
                data-slot="skill-row"
                className="flex flex-col gap-2.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="break-all font-mono text-[12.5px] font-medium text-foreground">
                    {skill.uri || `skill://mygist/${skill.name}/SKILL.md`}
                  </p>
                  {skill.description && (
                    <p className="text-xs leading-[1.4] text-muted-foreground">
                      {skill.description}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
                  <span className="font-mono text-[11.5px] text-muted-foreground tabular-nums">
                    {formatBytes(skill.size)}
                  </span>
                  {skill.digest && (
                    <SwapActionButton
                      variant="secondary"
                      size="sm"
                      idleLabel={
                        <>
                          <CopyIcon size={13} weight="regular" aria-hidden="true" />
                          <span className="font-mono text-[11.5px]">{truncateDigest(skill.digest)}</span>
                        </>
                      }
                      doneLabel="Copied"
                      aria-label={`Copy SHA-256 digest for ${skill.name}`}
                      onAction={async () => {
                        await navigator.clipboard?.writeText(skill.digest);
                        toast({
                          title: "Digest copied",
                          description: `${skill.name} SHA-256 copied to clipboard.`,
                          variant: "success",
                        });
                      }}
                    />
                  )}
                </div>
              </div>
            ))}

            {prompts.length > 0 && (
              <div className="bg-secondary/30 px-4 py-3">
                <p className="mb-2 text-[11px] font-medium uppercase tracking-[0.04em] text-muted-foreground">
                  Published prompts ({prompts.length})
                </p>
                <div className="divide-y divide-border rounded-md border border-border bg-card">
                  {prompts.map((prompt) => (
                    <div
                      key={prompt.name}
                      data-slot="prompt-row"
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <span className="font-mono font-medium text-foreground">{prompt.name}</span>
                        {prompt.title && (
                          <span className="ml-2 text-muted-foreground">{prompt.title}</span>
                        )}
                      </div>
                      <Badge variant="neutral">{formatPromptScope(prompt.scope)}</Badge>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* 2. Prime Card (MYGIST-PRIME.md) */}
      <section
        aria-labelledby="prime-card-heading"
        data-slot="prime-card-section"
        className="space-y-3.5 rounded-lg border border-border bg-card p-4"
      >
        <div className="space-y-1">
          <h2 id="prime-card-heading" className="text-[14.5px] font-semibold text-foreground">
            Prime card (MYGIST-PRIME.md)
          </h2>
          <p className="text-xs leading-[1.45] text-muted-foreground">
            A compact, bounded starting card with a version stamp and MCP pointers. Personal and
            portable — never written into repo AGENTS.md or CLAUDE.md.
          </p>
        </div>

        <div role="group" aria-labelledby="prime-budget-label" className="space-y-2">
          <p id="prime-budget-label" className="text-xs font-medium text-foreground">
            Token budget
          </p>
          <div className="mygist-seg-track grid grid-cols-3 sm:inline-flex">
            {PRIME_BUDGETS.map((b) => (
              <button
                key={b}
                type="button"
                aria-label={`${b} tokens`}
                aria-pressed={primeBudget === b}
                onClick={() => handlePrimeBudgetChange(b)}
                className={`mygist-seg-thumb inline-flex h-[30px] items-center justify-center whitespace-nowrap px-2.5 text-xs font-medium tabular-nums max-md:h-11 max-md:min-h-[44px] max-md:text-sm sm:px-3 ${FOCUS_RING}`}
              >
                {b}t
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => fetchPrimePreview(primeBudget)}
            disabled={primePreviewLoading || primeDownloading}
            className="w-full sm:w-auto"
          >
            {primePreviewLoading ? (
              <CircleNotchIcon size={14} weight="regular" className="animate-spin" aria-hidden="true" />
            ) : (
              "Preview card"
            )}
          </Button>
          <SwapActionButton
            variant="default"
            size="sm"
            idleLabel={
              <>
                <CopyIcon size={14} weight="regular" aria-hidden="true" />
                <span>Copy MYGIST-PRIME.md</span>
              </>
            }
            pendingLabel="Copying…"
            doneLabel="Copied"
            errorLabel="Blocked"
            disabled={primeDownloading}
            onAction={handleCopyPrime}
            className="w-full sm:w-[192px]"
          />
          <Button
            variant="secondary"
            size="sm"
            onClick={handleDownloadPrime}
            disabled={primeDownloading}
            className="w-full sm:w-auto"
          >
            {primeDownloading ? (
              <CircleNotchIcon size={14} weight="regular" className="animate-spin" aria-hidden="true" />
            ) : (
              <DownloadSimpleIcon size={14} weight="regular" aria-hidden="true" />
            )}
            Download MYGIST-PRIME.md
          </Button>
        </div>

        {primeError && (
          <p role="alert" className="text-xs text-destructive">
            {primeError}
          </p>
        )}

        {primePreviewOpen && (
          <div className="space-y-2.5 rounded-md border border-border bg-secondary/40 p-3">
            {primePreviewLoading && !primePreview && !primeError && (
              <p role="status" className="text-xs text-muted-foreground">
                Rendering Prime card…
              </p>
            )}

            {primePreview && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span className="min-w-0 break-all font-mono text-foreground">
                    {primePreview.filename || "MYGIST-PRIME.md"}
                  </span>
                  <div className="flex shrink-0 flex-wrap items-center gap-2 tabular-nums">
                    {typeof primePreview.tokens_estimate === "number" && (
                      <span>
                        ~{primePreview.tokens_estimate.toLocaleString()} / {primePreview.budget} tokens
                      </span>
                    )}
                    {primePreview.persona_version && (
                      <span className="font-mono">v:{primePreview.persona_version.slice(0, 8)}</span>
                    )}
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => setPrimePreviewOpen(false)}
                    >
                      Hide
                    </Button>
                  </div>
                </div>
                {primePreview.truncated && (
                  <p className="text-xs font-medium text-warning-ink">
                    Trimmed to stay within the {primePreview.budget}-token budget.
                  </p>
                )}
                <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-background p-3 font-mono text-xs leading-relaxed">
                  {primePreview.text}
                </pre>
              </>
            )}
          </div>
        )}
      </section>

      {/* 3. Bring Your Memory (3-Step Import) */}
      <section
        aria-labelledby="bring-memory-heading"
        data-slot="bring-memory-section"
        className="space-y-3.5 rounded-lg border border-border bg-card p-4"
      >
        <div className="space-y-1">
          <h2 id="bring-memory-heading" className="text-[14.5px] font-semibold text-foreground">
            Bring your memory
          </h2>
          <p className="text-xs leading-[1.45] text-muted-foreground">
            Import saved memories from ChatGPT, Claude, Gemini, or a MyGist Card. Everything lands
            in Review first — nothing is added until you approve it.
          </p>
        </div>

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
      </section>

      {/* 4. MyGist Card (mygist-card/v1) & NAME.md Multi-Level Export */}
      <section
        aria-labelledby="markdown-export-heading"
        data-slot="markdown-export-section"
        className="space-y-3.5 rounded-lg border border-border bg-card p-4"
      >
        <div className="space-y-1">
          <h2 id="markdown-export-heading" className="text-[14.5px] font-semibold text-foreground">
            MyGist Card (<span className="font-mono text-[13.5px]">mygist-card/v1</span>) &amp;
            Markdown export
          </h2>
          <p className="text-xs leading-[1.45] text-muted-foreground">
            Export a snapshot of your persona as one Markdown file (NAME.md) or a portable
            mygist-card/v1 JSON Card at the detail level you choose.
          </p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="export-filename" className="text-xs font-medium">
            File name
          </Label>
          <Input
            id="export-filename"
            value={filename}
            placeholder="MYGIST.md"
            onChange={(e) => {
              setFilename(e.target.value);
              if (filenameError) setFilenameError(null);
            }}
            onBlur={commitFilename}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commitFilename();
              }
            }}
            disabled={savingFilename}
            className="max-w-xs font-mono text-xs"
          />
          {filenameError && (
            <p role="alert" className="text-xs text-destructive">
              {filenameError}
            </p>
          )}
        </div>

        <div role="group" aria-labelledby="export-level-label" className="space-y-2">
          <p id="export-level-label" className="text-xs font-medium text-foreground">
            Level
          </p>
          <div className="mygist-seg-track grid grid-cols-2 sm:inline-flex">
            {EXPORT_LEVELS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={level === key}
                onClick={() => handleLevelChange(key)}
                className={`mygist-seg-thumb inline-flex h-[30px] items-center justify-center whitespace-nowrap px-3 text-xs font-medium max-md:h-11 max-md:min-h-[44px] max-md:text-sm ${FOCUS_RING}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <Button
            variant="secondary"
            size="sm"
            onClick={async () => {
              if (filename.trim() && filename.trim() !== savedFilename) {
                const ok = await commitFilename();
                if (!ok) return;
              }
              fetchPreview(level);
            }}
            disabled={previewLoading || savingFilename}
            className="w-full sm:w-auto"
          >
            {previewLoading ? (
              <CircleNotchIcon size={14} weight="regular" className="animate-spin" aria-hidden="true" />
            ) : (
              "Preview"
            )}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={handleDownloadCard}
            disabled={downloadingCard || previewLoading}
            className="w-full sm:w-auto"
          >
            {downloadingCard ? (
              <CircleNotchIcon size={14} weight="regular" className="animate-spin" aria-hidden="true" />
            ) : (
              <>
                <DownloadSimpleIcon size={14} weight="regular" aria-hidden="true" />
                Download MyGist Card (JSON)
              </>
            )}
          </Button>
        </div>

        {previewOpen && (
          <div className="space-y-2.5 rounded-md border border-border bg-secondary/40 p-3">
            {previewLoading && !preview && !previewError && (
              <p role="status" className="text-xs text-muted-foreground">
                Rendering preview…
              </p>
            )}

            {previewError && (
              <p role="alert" className="text-xs text-destructive">
                {previewError}
              </p>
            )}

            {preview && preview.empty && (
              <p className="text-xs text-muted-foreground">
                Fill in{" "}
                <a href="#/profile" className="underline hover:text-foreground">
                  Profile
                </a>{" "}
                and{" "}
                <a href="#/preferences" className="underline hover:text-foreground">
                  Preferences
                </a>{" "}
                in MyGist first.
              </p>
            )}

            {preview && !preview.empty && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span className="min-w-0 break-all font-mono text-foreground">
                    {preview.filename}
                  </span>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="tabular-nums">
                      {preview.chars.toLocaleString()} characters
                    </span>
                    <Button variant="ghost" size="xs" onClick={() => setPreviewOpen(false)}>
                      Hide
                    </Button>
                  </div>
                </div>
                <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-background p-3 font-mono text-xs leading-relaxed">
                  {preview.text}
                </pre>
                <p className="text-xs text-muted-foreground">
                  This is a copy. It does not update itself, so export it again when your persona
                  changes.
                </p>
                <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
                  <SwapActionButton
                    variant="secondary"
                    size="sm"
                    idleLabel={
                      <>
                        <CopyIcon size={14} weight="regular" aria-hidden="true" />
                        <span>Copy</span>
                      </>
                    }
                    doneLabel="Copied"
                    disabled={previewLoading}
                    onAction={handleCopyMarkdown}
                    className="w-full sm:w-[96px]"
                  />
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={handleDownloadMarkdown}
                    disabled={previewLoading}
                    className="w-full sm:w-auto"
                  >
                    <DownloadSimpleIcon size={14} weight="regular" aria-hidden="true" />
                    Download
                  </Button>
                </div>
              </>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
