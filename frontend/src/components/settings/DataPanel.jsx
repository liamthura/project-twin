/**
 * Export and import, as a tab of their own.
 *
 * The prototype has no Data tab and never designed either operation -- the word
 * backup appears in it once, as the name of an example token. Both work today,
 * so this keeps them rather than folding them into Account, which would
 * otherwise hold email, password, sign out, two preferences, export and import.
 */
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, ChevronDown, ChevronRight, Copy, Download, Loader2, Shield, Upload } from "lucide-react";

import { FOCUS_RING } from "@/components/controls";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { segmentClass } from "@/components/ui/segmented-control";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/use-toast";
import {
  exportCard,
  exportData,
  exportPersona,
  exportPrime,
  getImportPrompt,
  importData,
  importMemory,
  listIntegrityAudit,
  saveExportFilename,
} from "@/lib/api.js";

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

function downloadTextBlob(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  window.URL.revokeObjectURL(url);
  document.body.removeChild(a);
}

const FIELD_LABELS = {
  "profile.bio": "About",
  "profile.current_role": "Role",
  "profile.location": "Based in",
  "profile.organisation": "Organisation",
  "profile.preferred_name": "Preferred name",
  "profile.name": "Name",
  "profile.languages_spoken": "Languages",
  "profile.work_experience": "Work experience",
  "profile.education": "Education",
  "preferences.communication.default.tone": "Communication tone",
  "preferences.communication.default.detail_level": "Communication detail level",
  "preferences.communication.default.locale": "Communication locale",
  "preferences.communication.mood_overrides": "Mood overrides",
  "preferences.response_format": "Response format",
  "preferences.code_style.preferred_languages": "Preferred languages",
  "preferences.code_style.frameworks": "Frameworks",
  "preferences.code_style.tools": "Tools",
  "preferences.likes_dislikes": "Likes & dislikes",
  "preferences.learning_style.preferred": "Preferred learning methods",
  "preferences.learning_style.avoid": "Learning methods to avoid",
  "projects.top_of_mind": "Top of mind",
  "projects.projects": "Projects",
  "goals.goals": "Goals",
  "knowledge.domains": "Skills & domains",
  "knowledge.mental_tabs": "Mental tabs",
  "lifestyle.hobbies": "Hobbies & activities",
  "lifestyle.interests": "Interests",
  "lifestyle.personality_traits": "Personality traits",
  "lifestyle.values": "Values",
  "lifestyle.wellness": "Wellness",
  "learning_log.entries": "Learning log",
  "inventory.items": "Inventory",
  "media.items": "Media",
  "aesthetics.styles": "Aesthetics",
};

function labelForField(field) {
  return FIELD_LABELS[field] || field || "your persona";
}

/**
 * `advanced` is the Server panel, passed in by the dialog: which instance the
 * app talks to is set once if ever, so it sits here collapsed rather than as a
 * tab of its own.
 */
export function DataPanel({
  advanced = null,
  advancedOpen = false,
  onAdvancedOpenChange,
  exportFilename = "",
  onExportFilenameSaved,
  routingEnabled = false,
  onImported,
  onOpenReview,
} = {}) {
  const { toast } = useToast();

  const [exporting, setExporting] = useState(false);
  const [downloadingCard, setDownloadingCard] = useState(false);
  const [primeBudget, setPrimeBudget] = useState(600);
  const [primeCopying, setPrimeCopying] = useState(false);
  const [primeDownloading, setPrimeDownloading] = useState(false);
  const [primeCopied, setPrimeCopied] = useState(false);
  const [primePreviewOpen, setPrimePreviewOpen] = useState(false);
  const [primePreviewLoading, setPrimePreviewLoading] = useState(false);
  const [primePreview, setPrimePreview] = useState(null);
  const [primeError, setPrimeError] = useState(null);
  const [importing, setImporting] = useState(false);
  // Bring-Your-Memory state
  const [memorySource, setMemorySource] = useState("claude");
  const [memoryText, setMemoryText] = useState("");
  const [autoClassify, setAutoClassify] = useState(false);
  const [memoryImporting, setMemoryImporting] = useState(false);
  const [memoryResult, setMemoryResult] = useState(null);
  const [memoryError, setMemoryError] = useState(null);
  const [promptCopied, setPromptCopied] = useState(false);
  const [promptText, setPromptText] = useState(FALLBACK_IMPORT_PROMPT);
  const memoryFileInput = useRef(null);
  // Integrity Audit viewer state
  const [auditOpen, setAuditOpen] = useState(false);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditEvents, setAuditEvents] = useState([]);
  const [auditError, setAuditError] = useState(null);
  // Markdown persona export state
  const [filename, setFilename] = useState(exportFilename || "");
  const [savedFilename, setSavedFilename] = useState(exportFilename || "");
  const [filenameError, setFilenameError] = useState(null);
  const [savingFilename, setSavingFilename] = useState(false);
  const [level, setLevel] = useState("standard");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [preview, setPreview] = useState(null);
  const [previewError, setPreviewError] = useState(null);
  const [copied, setCopied] = useState(false);
  // Merge by default: it is the one that cannot lose anything. Replace is the
  // most destructive action in the app, so it asks once more after the file is
  // chosen, naming the file, rather than firing the moment the picker closes.
  const [importMode, setImportMode] = useState("merge");
  const [pendingFile, setPendingFile] = useState(null);
  // A ref rather than getElementById: two dialogs on one page would both have
  // answered to that id.
  const fileInput = useRef(null);

  useEffect(() => {
    if (exportFilename && !savedFilename) {
      setFilename(exportFilename);
      setSavedFilename(exportFilename);
    }
  }, [exportFilename, savedFilename]);

  const fetchPreview = async (targetLevel) => {
    setPreviewOpen(true);
    setPreviewLoading(true);
    setPreviewError(null);
    setCopied(false);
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
      if (!ok) return;
      const refreshed = await fetchPreview(level);
      if (!refreshed) return;
      current = refreshed;
    }
    const activeName = current.filename || filename.trim() || "MYGIST.md";
    try {
      await navigator.clipboard.writeText(current.text);
      setCopied(true);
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

  const handleExport = async () => {
    setExporting(true);
    try {
      const result = await exportData();
      toast({
        title: "Export complete",
        description: `Downloaded ${result.filename}`,
        variant: "success",
      });
    } catch (error) {
      toast({
        title: "Export failed",
        description: error.message,
        variant: "destructive",
      });
    } finally {
      setExporting(false);
    }
  };

  const runImport = async (file) => {
    setImporting(true);
    try {
      const result = await importData(file, importMode);
      toast({
        title: importMode === "merge" ? "Merge complete" : "Import complete",
        description: `${result.imported_files?.length || 0} files ${
          importMode === "merge" ? "merged" : "imported"
        }`,
        variant: "success",
      });
    } catch (error) {
      toast({
        title: "Import failed",
        description: error.message,
        variant: "destructive",
      });
    } finally {
      setImporting(false);
      setPendingFile(null);
    }
  };

  const handleFileChosen = (e) => {
    const file = e.target.files?.[0];
    // Choosing the same file twice in a row fires no change event otherwise.
    e.target.value = "";
    if (!file) return;
    if (importMode === "replace") setPendingFile(file);
    else runImport(file);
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
    setPrimeCopied(false);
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
    setPrimeCopied(false);
    if (primeError) setPrimeError(null);
    if (primePreviewOpen) {
      fetchPrimePreview(nextBudget);
    }
  };

  const handleCopyPrime = async () => {
    setPrimeCopying(true);
    try {
      const res = await fetchPrimeCard();
      if (!res?.text) return;
      await navigator.clipboard.writeText(res.text);
      setPrimeCopied(true);
      toast({
        title: "Copied to clipboard",
        description: `Copied ${res.filename || "MYGIST-PRIME.md"}`,
        variant: "success",
      });
    } catch (error) {
      toast({
        title: "Copy failed",
        description: error.message,
        variant: "destructive",
      });
    } finally {
      setPrimeCopying(false);
    }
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
      setPromptCopied(true);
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

  const toggleAuditLog = async () => {
    const next = !auditOpen;
    setAuditOpen(next);
    if (!next) return;
    setAuditLoading(true);
    setAuditError(null);
    try {
      const events = await listIntegrityAudit(50);
      setAuditEvents(events);
    } catch (error) {
      setAuditError(error.detail || error.message || "Could not load integrity log.");
    } finally {
      setAuditLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="divide-y rounded-lg border">
        <div className="flex items-center justify-between gap-3 p-3">
          <div className="space-y-0.5">
            <p className="text-sm font-medium">Export backup</p>
            <p className="text-xs text-muted-foreground">
              Download everything as a zip.
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={handleExport}
            disabled={exporting || importing}
            className="shrink-0"
          >
            {exporting ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <>
                <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
                Export
              </>
            )}
          </Button>
        </div>
        <div className="space-y-3 p-3">
          <div className="space-y-0.5">
            <p className="text-sm font-medium">Export as Markdown</p>
            <p className="text-xs text-muted-foreground">
              A copy of your persona as one Markdown file, at the detail level you
              choose. Give it to an assistant or a tool, or keep it with your notes.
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

          <div
            role="group"
            aria-labelledby="export-level-label"
            className="space-y-2"
          >
            <p id="export-level-label" className="text-xs font-medium">
              Level
            </p>
            <div className="grid grid-cols-2 gap-0.5 rounded-lg bg-muted p-0.5 sm:flex">
              {EXPORT_LEVELS.map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={level === key}
                  onClick={() => handleLevelChange(key)}
                  className={`${segmentClass(level === key, false)} whitespace-nowrap`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={async () => {
                if (filename.trim() && filename.trim() !== savedFilename) {
                  const ok = await commitFilename();
                  if (!ok) return;
                }
                fetchPreview(level);
              }}
              disabled={previewLoading || savingFilename}
            >
              {previewLoading ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                "Preview"
              )}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleDownloadCard}
              disabled={downloadingCard || previewLoading}
            >
              {downloadingCard ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <>
                  <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
                  Download MyGist Card (JSON)
                </>
              )}
            </Button>
          </div>

          {previewOpen && (
            <div className="space-y-2.5 rounded-lg bg-muted/40 p-3">
              {previewLoading && !preview && !previewError && (
                <p role="status" className="text-xs text-muted-foreground">Rendering preview…</p>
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
                    <span className="min-w-0 break-all font-mono text-foreground">{preview.filename}</span>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="tabular-nums">{preview.chars.toLocaleString()} characters</span>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                        onClick={() => setPreviewOpen(false)}
                      >
                        Hide
                      </Button>
                    </div>
                  </div>
                  <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md border bg-background p-3 font-mono text-xs leading-relaxed">
                    {preview.text}
                  </pre>
                  <p className="text-xs text-muted-foreground">
                    This is a copy. It does not update itself, so export it again
                    when your persona changes.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleCopyMarkdown}
                      disabled={previewLoading}
                    >
                      {copied ? (
                        <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                      ) : (
                        <Copy className="h-4 w-4 shrink-0" aria-hidden="true" />
                      )}
                      Copy
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleDownloadMarkdown}
                      disabled={previewLoading}
                    >
                      <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
                      Download
                    </Button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
        <div className="space-y-3 p-3">
          <div className="space-y-0.5">
            <p className="text-sm font-medium">Prime card (MYGIST-PRIME.md)</p>
            <p className="text-xs text-muted-foreground">
              A compact, bounded starting card with a version stamp and MCP pointers.
              Personal and portable — never written into repo AGENTS.md or CLAUDE.md.
            </p>
          </div>

          <div
            role="group"
            aria-labelledby="prime-budget-label"
            className="space-y-2"
          >
            <p id="prime-budget-label" className="text-xs font-medium">
              Token budget
            </p>
            <div className="flex gap-0.5 rounded-lg bg-muted p-0.5">
              {PRIME_BUDGETS.map((b) => (
                <button
                  key={b}
                  type="button"
                  aria-pressed={primeBudget === b}
                  onClick={() => handlePrimeBudgetChange(b)}
                  className={`${segmentClass(primeBudget === b, false)} whitespace-nowrap px-2 tabular-nums sm:px-3`}
                >
                  {b} tokens
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => fetchPrimePreview(primeBudget)}
              disabled={primePreviewLoading || primeCopying || primeDownloading}
            >
              {primePreviewLoading ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                "Preview card"
              )}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleCopyPrime}
              disabled={primeCopying || primeDownloading}
            >
              {primeCopying ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : primeCopied ? (
                <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <Copy className="h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              Copy MYGIST-PRIME.md
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleDownloadPrime}
              disabled={primeCopying || primeDownloading}
            >
              {primeDownloading ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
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
            <div className="space-y-2.5 rounded-lg bg-muted/40 p-3">
              {primePreviewLoading && !primePreview && !primeError && (
                <p role="status" className="text-xs text-muted-foreground">Rendering Prime card…</p>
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
                        size="sm"
                        className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                        onClick={() => setPrimePreviewOpen(false)}
                      >
                        Hide
                      </Button>
                    </div>
                  </div>
                  {primePreview.truncated && (
                    <p className="text-xs font-medium text-amber-800 dark:text-amber-300">
                      Trimmed to stay within the {primePreview.budget}-token budget.
                    </p>
                  )}
                  <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md border bg-background p-3 font-mono text-xs leading-relaxed">
                    {primePreview.text}
                  </pre>
                </>
              )}
            </div>
          )}
        </div>
        <div className="space-y-3 p-3">
          <div className="space-y-0.5">
            <p className="text-sm font-medium">Bring your memory</p>
            <p className="text-xs text-muted-foreground">
              Import saved memories from ChatGPT, Claude, Gemini, or a MyGist Card.
              Everything lands in Review first — nothing is added until you approve it.
            </p>
          </div>

          <div role="group" aria-labelledby="memory-source-label" className="space-y-2">
            <p id="memory-source-label" className="text-xs font-medium">
              Source
            </p>
            <div className="flex flex-wrap gap-0.5 rounded-lg bg-muted p-0.5">
              {IMPORT_SOURCES.map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={memorySource === key}
                  onClick={() => setMemorySource(key)}
                  className={`${segmentClass(memorySource === key, false)} flex-auto whitespace-nowrap`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5 rounded-md bg-muted/40 p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-medium">Step 1: Ask your assistant for its memory</p>
              <Button
                variant="outline"
                size="sm"
                className="shrink-0"
                onClick={handleCopyImportPrompt}
              >
                {promptCopied ? (
                  <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                )}
                Copy memory prompt
              </Button>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">{promptText}</p>
          </div>

          <div className="space-y-2">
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
              placeholder="Paste your exported memory bullets, Markdown, or MyGist Card JSON..."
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
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => runMemoryImport({ text: memoryText })}
                disabled={memoryImporting || !memoryText.trim()}
              >
                {memoryImporting ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  "Import pasted text"
                )}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => memoryFileInput.current?.click()}
                disabled={memoryImporting}
              >
                <Upload className="h-4 w-4 shrink-0" aria-hidden="true" />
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

          {memoryResult?.counts && (
            <div
              role="status"
              className={`space-y-1.5 rounded-md border p-2.5 text-xs ${
                memoryResult.counts.quarantined > 0
                  ? "border-amber-400/70 bg-amber-50/50 dark:border-amber-800 dark:bg-amber-950/30"
                  : "bg-muted/30"
              }`}
            >
              <p className="flex items-center gap-1.5 font-medium">
                {memoryResult.counts.quarantined > 0 && (
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden="true" />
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
                <p className="font-medium text-amber-800 dark:text-amber-300">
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
        </div>
        <div className="space-y-3 p-3">
          <div className="space-y-0.5">
            <p className="text-sm font-medium">Import backup</p>
            <p className="text-xs text-muted-foreground">
              Restore from a backup zip. A safety backup is made first.
            </p>
          </div>

          <div
            role="group"
            aria-labelledby="import-mode-label"
            className="space-y-2"
          >
            <p id="import-mode-label" className="text-xs font-medium">
              How to import
            </p>
            <div className="flex gap-0.5 rounded-lg bg-muted p-0.5">
              {[
                ["merge", "Merge"],
                ["replace", "Replace"],
              ].map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={importMode === mode}
                  onClick={() => {
                    setImportMode(mode);
                    setPendingFile(null);
                  }}
                  className={segmentClass(importMode === mode, false)}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              {importMode === "merge"
                ? "Merge adds the backup to what you already have."
                : "Replace overwrites your current persona with the backup."}
            </p>
          </div>

          {pendingFile ? (
            <div className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/[0.04] p-3">
              <p className="break-words text-sm">
                Replace your persona with <strong className="break-all">{pendingFile.name}</strong>? Your
                current data is backed up first.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={() => runImport(pendingFile)}
                  disabled={importing}
                >
                  {importing ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : "Replace"}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setPendingFile(null)}
                  disabled={importing}
                >
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <Button
              variant="outline"
              size="sm"
              onClick={() => fileInput.current?.click()}
              disabled={exporting || importing}
            >
              {importing ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <>
                  <Upload className="h-4 w-4 shrink-0" aria-hidden="true" />
                  Choose file
                </>
              )}
            </Button>
          )}
          <input
            ref={fileInput}
            data-testid="import-file"
            type="file"
            accept=".zip"
            onChange={handleFileChosen}
            className="hidden"
          />
        </div>
      </div>

      <div className="border-t pt-4">
        <button
          type="button"
          aria-expanded={auditOpen}
          onClick={toggleAuditLog}
          className={`tap-target flex items-center gap-1.5 rounded-md text-sm font-medium text-muted-foreground hover:text-foreground coarse:min-h-11 ${FOCUS_RING}`}
        >
          {auditOpen ? (
            <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <Shield className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Integrity log
        </button>
        {auditOpen && (
          <div className="mt-3 space-y-2">
            {auditLoading && (
              <p role="status" className="text-xs text-muted-foreground">Loading integrity log…</p>
            )}
            {auditError && (
              <p role="alert" className="text-xs text-destructive">
                {auditError}
              </p>
            )}
            {!auditLoading && !auditError && auditEvents.length === 0 && (
              <p className="text-xs text-muted-foreground">No integrity events recorded yet.</p>
            )}
            {!auditLoading && !auditError && auditEvents.length > 0 && (
              <ul className="divide-y rounded-lg border text-xs">
                {auditEvents.map((ev) => (
                  <li key={ev.id} className="flex flex-wrap items-start justify-between gap-2 px-3 py-2">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <p className="break-words font-medium">
                        {ev.event_type} · <span className="text-muted-foreground">{ev.source}</span>
                      </p>
                      {Array.isArray(ev.flags) && ev.flags.length > 0 && (
                        <p className="break-words [overflow-wrap:anywhere] text-muted-foreground">
                          {ev.flags.map((f) => `${f.category}:${f.rule} (${f.field})`).join(", ")}
                        </p>
                      )}
                    </div>
                    {ev.created_at && (
                      <span className="shrink-0 font-mono tabular-nums text-muted-foreground">
                        {ev.created_at.slice(0, 19).replace("T", " ")}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      {advanced && (
        <div className="border-t pt-4">
          <button
            type="button"
            aria-expanded={advancedOpen}
            onClick={() => onAdvancedOpenChange?.(!advancedOpen)}
            className={`tap-target flex items-center gap-1.5 rounded-md text-sm font-medium text-muted-foreground hover:text-foreground coarse:min-h-11 ${FOCUS_RING}`}
          >
            {advancedOpen ? (
              <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            Advanced: server
          </button>
          {advancedOpen && <div className="mt-3">{advanced}</div>}
        </div>
      )}
    </div>
  );
}
