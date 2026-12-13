import { useId, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  FileText,
  ShieldCheck,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { EXPORT_SHOWCASE } from "./content";
import { Section, SectionHeader } from "./primitives";

function normalizeFirstName(raw) {
  const cleaned = raw.replace(/[^A-Za-z0-9 _-]/g, "").trim();
  if (!cleaned) return { display: "Liam", fileStem: "LIAM" };
  const firstWord = cleaned.split(/\s+/)[0].slice(0, 24);
  const display =
    firstWord.charAt(0).toUpperCase() + firstWord.slice(1).toLowerCase();
  const fileStem = firstWord.replace(/[^A-Za-z0-9_-]/g, "").toUpperCase() || "MYGIST";
  return { display, fileStem };
}

/**
 * Interactive multi-level NAME.md export showcase.
 *
 * Demonstrates the four nested export levels (Minimal, Standard, Professional,
 * Full) from `docs/superpowers/specs/2026-12-11-persona-export-design.md`,
 * complete with live filename personalisation, copy & download actions, and
 * a playable credential-guard check.
 */
export function ExportShowcase() {
  const [selectedKey, setSelectedKey] = useState("standard");
  const [customName, setCustomName] = useState("Liam");
  const [simulateSecret, setSimulateSecret] = useState(false);
  const [copied, setCopied] = useState(false);
  const nameInputId = useId();
  const tabRefs = useRef([]);

  const levels = EXPORT_SHOWCASE.levels;
  const activeIndex = Math.max(
    0,
    levels.findIndex((level) => level.key === selectedKey),
  );
  const active = levels[activeIndex];

  const { display, fileStem } = useMemo(
    () => normalizeFirstName(customName),
    [customName],
  );
  const filename = `${fileStem}.md`;

  const renderedMarkdown = useMemo(() => {
    return active.markdown
      .replaceAll("LIAM.md", filename)
      .replaceAll("Liam's", `${display}'s`)
      .replaceAll("# Liam", `# ${display}`)
      .replaceAll("**Call them** Liam.", `**Call them** ${display}.`);
  }, [active.markdown, display, filename]);

  const liveLineCount = useMemo(
    () => renderedMarkdown.split("\n").length,
    [renderedMarkdown],
  );

  const handleKeyDown = (event, index) => {
    let nextIndex = null;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextIndex = (index + 1) % levels.length;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextIndex = (index - 1 + levels.length) % levels.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = levels.length - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    setSelectedKey(levels[nextIndex].key);
    setCopied(false);
    tabRefs.current[nextIndex]?.focus();
  };

  const handleCopy = async () => {
    if (simulateSecret) return;
    try {
      await navigator.clipboard?.writeText(renderedMarkdown);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  };

  const handleDownload = () => {
    if (simulateSecret || typeof URL?.createObjectURL !== "function") return;
    const blob = new Blob([renderedMarkdown], {
      type: "text/markdown;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <Section id="export" ground="paper">
      <SectionHeader
        headline={EXPORT_SHOWCASE.headline}
        sub={EXPORT_SHOWCASE.sub}
      />

      <div className="mt-14 grid gap-10 lg:grid-cols-12 lg:items-start lg:gap-12">
        {/* Left rail: interactive level tabs + hard exclusion ledger */}
        <div className="min-w-0 lg:col-span-5">
          <div
            role="tablist"
            aria-label="Export detail levels"
            className="divide-y divide-border border-y border-border"
          >
            {levels.map((level, index) => {
              const isSelected = level.key === active.key;
              return (
                <button
                  key={level.key}
                  ref={(el) => {
                    tabRefs.current[index] = el;
                  }}
                  type="button"
                  role="tab"
                  id={`export-tab-${level.key}`}
                  aria-label={level.label}
                  aria-selected={isSelected}
                  aria-controls={`export-panel-${level.key}`}
                  tabIndex={isSelected ? 0 : -1}
                  onClick={() => {
                    setSelectedKey(level.key);
                    setCopied(false);
                  }}
                  onKeyDown={(e) => handleKeyDown(e, index)}
                  className={cn(
                    "landing-press flex w-full flex-col gap-1 px-4 py-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    isSelected
                      ? "bg-secondary text-foreground"
                      : "bg-transparent text-muted-foreground hover:bg-secondary/60 hover:text-foreground",
                  )}
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-base font-semibold text-foreground">
                      {level.label}
                    </span>
                    <span className="font-mono text-xs tabular-nums text-muted-foreground">
                      {level.budget}
                    </span>
                  </div>
                  <p className="text-sm leading-normal text-muted-foreground">
                    {level.bestFor}
                  </p>
                </button>
              );
            })}
          </div>

          <div className="mt-8">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <ShieldCheck
                  className="h-4 w-4 shrink-0 text-primary"
                  aria-hidden="true"
                />
                <span>{EXPORT_SHOWCASE.neverExportedTitle}</span>
              </h3>
              <button
                type="button"
                aria-pressed={simulateSecret}
                onClick={() => setSimulateSecret((v) => !v)}
                className={cn(
                  "landing-press rounded-full px-3 py-1 text-xs font-medium leading-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                  simulateSecret
                    ? "bg-destructive text-destructive-foreground"
                    : "border border-input bg-background text-foreground hover:bg-secondary",
                )}
              >
                {simulateSecret ? "Clear test secret" : "Test credential guard"}
              </button>
            </div>
            <dl className="mt-4 space-y-3">
              {EXPORT_SHOWCASE.neverExported.map((rule) => (
                <div key={rule.label} className="text-sm">
                  <dt className="font-medium text-foreground">{rule.label}</dt>
                  <dd className="mt-0.5 leading-relaxed text-muted-foreground">
                    {rule.detail}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </div>

        {/* Right rail: single flat document specimen (no nested cards) */}
        <div
          role="tabpanel"
          id={`export-panel-${active.key}`}
          aria-labelledby={`export-tab-${active.key}`}
          className="min-w-0 overflow-hidden rounded-xl border border-border bg-card lg:col-span-7"
        >
          {/* File header + live name personaliser + Copy/Download controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-secondary/70 px-5 py-3.5">
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
              <span className="flex items-center gap-2 font-mono text-sm font-medium text-foreground">
                <FileText
                  className="h-4 w-4 shrink-0 text-primary"
                  aria-hidden="true"
                />
                <span>{filename}</span>
              </span>
              <span
                className="font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]"
                title={active.uri}
              >
                {active.uri}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor={nameInputId} className="sr-only">
                Your first name for the sample export
              </label>
              <input
                id={nameInputId}
                type="text"
                value={customName}
                maxLength={24}
                onChange={(e) => setCustomName(e.target.value)}
                placeholder="Your name"
                aria-label="Your first name for the sample export"
                className="h-8 w-28 rounded-full border border-input bg-background px-3 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card"
              />
              <button
                type="button"
                disabled={simulateSecret}
                onClick={handleCopy}
                className="landing-press inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-input bg-background px-3.5 text-xs font-medium text-foreground hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-not-allowed disabled:opacity-50"
              >
                {copied ? (
                  <>
                    <Check
                      className="h-3.5 w-3.5 text-success"
                      aria-hidden="true"
                    />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy
                      className="h-3.5 w-3.5 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <span>Copy sample</span>
                  </>
                )}
              </button>
              <button
                type="button"
                disabled={simulateSecret}
                onClick={handleDownload}
                className="landing-press inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-primary px-3.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Download</span>
              </button>
            </div>
          </div>

          {/* Document body or credential-guard refusal */}
          <div className="p-5 sm:p-6">
            {simulateSecret ? (
              <div role="alert" className="py-4">
                <div className="flex items-start gap-3">
                  <AlertTriangle
                    className="mt-0.5 h-5 w-5 shrink-0 text-destructive"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold leading-normal text-destructive">
                      Export paused · Potential key or password found
                    </p>
                    <p className="mt-2 text-sm font-medium leading-relaxed text-foreground">
                      This looks like it contains a password or a key, so MyGist
                      will not export it. Remove it from About in the editor.
                    </p>
                    <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                      MyGist checks for tokens, keys and passwords before
                      anything leaves your account, and never repeats the secret
                      back.
                    </p>
                  </div>
                </div>
              </div>
            ) : (
              <pre
                key={`${active.key}-${fileStem}`}
                data-motion="fade"
                className="overflow-x-auto whitespace-pre-wrap font-mono text-[13px] leading-relaxed text-foreground [overflow-wrap:anywhere]"
              >
                {renderedMarkdown}
              </pre>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-5 py-3.5 text-xs text-muted-foreground sm:px-6">
            <span>{EXPORT_SHOWCASE.appSurface}</span>
            <span className="font-mono tabular-nums">
              {simulateSecret
                ? "Nothing exported"
                : `${renderedMarkdown.length.toLocaleString()} chars · ${liveLineCount} lines`}
            </span>
          </div>
        </div>
      </div>
    </Section>
  );
}
