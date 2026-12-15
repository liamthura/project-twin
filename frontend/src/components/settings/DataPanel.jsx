/**
 * Export and import, as a tab of their own.
 *
 * The prototype has no Data tab and never designed either operation -- the word
 * backup appears in it once, as the name of an example token. Both work today,
 * so this keeps them rather than folding them into Account, which would
 * otherwise hold email, password, sign out, two preferences, export and import.
 */
import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, ChevronRight, Copy, Download, Loader2, Upload } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { segmentClass } from "@/components/ui/segmented-control";
import { useToast } from "@/components/ui/use-toast";
import { exportData, exportPersona, importData, saveExportFilename } from "@/lib/api.js";

const EXPORT_LEVELS = [
  ["minimal", "Minimal"],
  ["standard", "Standard"],
  ["professional", "Professional"],
  ["full", "Full"],
];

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
} = {}) {
  const { toast } = useToast();

  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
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
    const blob = new Blob([current.text], { type: "text/markdown;charset=utf-8" });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = activeName;
    document.body.appendChild(a);
    a.click();
    window.URL.revokeObjectURL(url);
    document.body.removeChild(a);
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
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <>
                <Download className="h-4 w-4" />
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
            <label htmlFor="export-filename" className="text-xs font-medium">
              File name
            </label>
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
            <div className="flex rounded-lg bg-muted p-0.5">
              {EXPORT_LEVELS.map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={level === key}
                  onClick={() => handleLevelChange(key)}
                  className={segmentClass(level === key, false)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div>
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
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                "Preview"
              )}
            </Button>
          </div>

          {previewOpen && (
            <div className="space-y-2.5 rounded-lg border bg-muted/30 p-3">
              {previewLoading && !preview && !previewError && (
                <p className="text-xs text-muted-foreground">Rendering preview…</p>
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
                  <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span className="font-mono">{preview.filename}</span>
                    <span>{preview.chars.toLocaleString()} characters</span>
                  </div>
                  <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-md border bg-background p-3 font-mono text-xs leading-relaxed">
                    {preview.text}
                  </pre>
                  <p className="text-xs text-muted-foreground">
                    This is a copy. It does not update itself, so export it again
                    when your persona changes.
                  </p>
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleCopyMarkdown}
                      disabled={previewLoading}
                    >
                      {copied ? (
                        <Check className="h-4 w-4" />
                      ) : (
                        <Copy className="h-4 w-4" />
                      )}
                      Copy
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleDownloadMarkdown}
                      disabled={previewLoading}
                    >
                      <Download className="h-4 w-4" />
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
            <div className="flex rounded-lg bg-muted p-0.5">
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
            <div className="space-y-2 rounded-lg border border-destructive/40 p-3">
              <p className="text-sm">
                Replace your persona with <strong>{pendingFile.name}</strong>? Your
                current data is backed up first.
              </p>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={() => runImport(pendingFile)}
                  disabled={importing}
                >
                  {importing ? <Loader2 className="h-4 w-4 animate-spin" /> : "Replace"}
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
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <>
                  <Upload className="h-4 w-4" />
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

      {advanced && (
        <div className="border-t pt-4">
          <button
            type="button"
            aria-expanded={advancedOpen}
            onClick={() => onAdvancedOpenChange?.(!advancedOpen)}
            className="flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground"
          >
            {advancedOpen ? (
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            )}
            Advanced: server
          </button>
          {advancedOpen && <div className="mt-3">{advanced}</div>}
        </div>
      )}
    </div>
  );
}
