import { useEffect, useId, useMemo, useRef, useState } from "react";
import { WarningIcon, CheckIcon, CopyIcon, DownloadSimpleIcon, FileTextIcon, LockIcon, ShieldCheckIcon } from "@phosphor-icons/react";

import { cn } from "@/lib/utils";
import { EXPORT_SHOWCASE, WORKFLOW_CHAPTERS } from "./content";
import { Section, SectionHeader } from "./primitives";

function normalizeFirstName(raw) {
  const cleaned = raw.replace(/[^A-Za-z0-9 _-]/g, "").trim();
  if (!cleaned) return { display: "Liam", fileStem: "LIAM" };
  const firstWord = cleaned.split(/\s+/)[0].slice(0, 24);
  const display =
    firstWord.charAt(0).toUpperCase() + firstWord.slice(1).toLowerCase();
  const fileStem =
    firstWord.replace(/[^A-Za-z0-9_-]/g, "").toUpperCase() || "MYGIST";
  return { display, fileStem };
}

/**
 * Paired Workflow Chapters (01 / 02 / 03) on the warm clay tint.
 *
 * Each chapter pairs a plain-English explanation, a copyable Prompt card and a
 * quiet `MYGIST CALLS` strip on the left with concrete, scannable proof on the
 * right. Chapter 03 elevates the interactive multi-level Markdown export
 * showcase with a dynamic bottom artifact summary bar.
 */
export function WorkflowChapters() {
  const [chapter1, chapter2, chapter3] = WORKFLOW_CHAPTERS.chapters;

  // Chapter 03 interactive export state lifted here so the left-rail
  // `MYGIST CALLS` strip stays live in sync with the active export tier.
  const [selectedKey, setSelectedKey] = useState("standard");
  const [customName, setCustomName] = useState("Liam");
  const [simulateSecret, setSimulateSecret] = useState(false);

  const levels = EXPORT_SHOWCASE.levels;
  const activeIndex = Math.max(
    0,
    levels.findIndex((level) => level.key === selectedKey),
  );
  const activeLevel = levels[activeIndex];

  const exportCalls = [
    activeLevel.uri,
    activeLevel.budget,
    simulateSecret ? "blocked · secret found" : "0 secrets",
  ];
  const exportPrompt = `Export my ${activeLevel.label.toLowerCase()} Markdown profile so I can paste it into a new assistant.`;

  return (
    <Section id="how-it-works" ground="clay">
      <SectionHeader
        headline={WORKFLOW_CHAPTERS.headline}
        sub={WORKFLOW_CHAPTERS.sub}
      />

      <div className="mt-14 space-y-14 md:mt-16 md:space-y-16">
        {/* Chapter 01 — Skip the intro */}
        <ChapterRow
          number={chapter1.number}
          title={chapter1.title}
          explanation={chapter1.explanation}
          prompt={chapter1.prompt}
          calls={chapter1.calls}
        >
          <SkipIntroProof proof={chapter1.proof} />
        </ChapterRow>

        {/* Chapter 02 — Share work, keep life private */}
        <ChapterRow
          number={chapter2.number}
          title={chapter2.title}
          explanation={chapter2.explanation}
          prompt={chapter2.prompt}
          calls={chapter2.calls}
        >
          <ScopedPrivacyProof proof={chapter2.proof} />
        </ChapterRow>

        {/* Chapter 03 — Portable Markdown export */}
        <ChapterRow
          id="export"
          number={chapter3.number}
          title={chapter3.title}
          explanation={chapter3.explanation}
          prompt={exportPrompt}
          calls={exportCalls}
        >
          <ExportProof
            levels={levels}
            active={activeLevel}
            onSelectLevel={setSelectedKey}
            customName={customName}
            onCustomNameChange={setCustomName}
            simulateSecret={simulateSecret}
            onToggleSecret={() => setSimulateSecret((v) => !v)}
          />
        </ChapterRow>
      </div>
    </Section>
  );
}

function ChapterRow({
  id,
  number,
  title,
  explanation,
  prompt,
  calls,
  children,
}) {
  return (
    <div
      id={id}
      className="grid gap-8 border-t border-foreground/15 pt-10 lg:grid-cols-12 lg:items-start lg:gap-12 lg:pt-12"
    >
      <div className="min-w-0 lg:col-span-5">
        <div className="flex items-baseline gap-3">
          <span className="shrink-0 font-mono text-sm font-semibold tabular-nums text-link">
            {number}
          </span>
          <h3 className="text-2xl font-semibold leading-snug tracking-tight text-foreground sm:text-[26px]">
            {title}
          </h3>
        </div>

        <p className="mt-3 max-w-[46ch] text-[15px] leading-relaxed text-muted-foreground">
          {explanation}
        </p>

        <PromptCard prompt={prompt} chapterNumber={number} />

        <div className="mt-4">
          <p className="font-mono text-[11px] font-medium tracking-[0.06em] text-muted-foreground">
            MYGIST CALLS
          </p>
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {calls.map((call) => (
              <li
                key={call}
                className="rounded-md border border-foreground/15 bg-background/85 px-2.5 py-1 font-mono text-xs leading-normal text-foreground [overflow-wrap:anywhere]"
              >
                {call}
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="min-w-0 lg:col-span-7">{children}</div>
    </div>
  );
}

function PromptCard({ prompt, chapterNumber }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    try {
      await navigator.clipboard?.writeText(prompt);
      setCopied(true);
      if (timerRef.current) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  };

  return (
    <div className="mt-6 overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex items-center justify-between gap-3 border-b border-border bg-secondary/45 px-4 py-2">
        <span className="font-mono text-[11px] font-medium text-muted-foreground">
          Prompt
        </span>
        <button
          type="button"
          onClick={handleCopy}
          aria-label={`Copy chapter ${chapterNumber} prompt`}
          className="landing-press inline-flex shrink-0 items-center gap-1.5 rounded-full border border-input bg-background px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card"
        >
          {copied ? (
            <>
              <CheckIcon className="h-3 w-3 text-success" aria-hidden="true" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <CopyIcon className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <p className="px-4 py-3.5 text-sm leading-relaxed text-foreground">
        &ldquo;{prompt}&rdquo;
      </p>
      <span className="sr-only" aria-live="polite">
        {copied ? "Prompt copied to clipboard." : ""}
      </span>
    </div>
  );
}

function SkipIntroProof({ proof }) {
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-secondary/50 px-5 py-3">
        <span className="text-xs font-medium text-foreground">
          {proof.headerLeft}
        </span>
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <span aria-hidden="true" className="h-2 w-2 rounded-full bg-verdigris" />
          <span>{proof.headerRight}</span>
        </span>
      </div>

      <div className="space-y-4 p-5 sm:p-6">
        <p className="text-sm font-medium leading-relaxed text-foreground sm:text-[15px]">
          {proof.answerLead}
        </p>

        <ul className="space-y-2 border-y border-border py-3.5 text-sm leading-relaxed text-foreground">
          {proof.points.map((point) => (
            <li key={point} className="flex items-start gap-2.5">
              <CheckIcon
                className="mt-1 h-3.5 w-3.5 shrink-0 text-primary"
                aria-hidden="true"
              />
              <span>{point}</span>
            </li>
          ))}
        </ul>

        <p className="text-sm leading-relaxed text-muted-foreground">
          {proof.answerFollow}
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-secondary/35 px-5 py-3 font-mono text-xs text-muted-foreground">
        <span>{proof.footerLeft}</span>
        <span className="tabular-nums text-foreground">{proof.footerRight}</span>
      </div>
    </div>
  );
}

function ScopedPrivacyProof({ proof }) {
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-secondary/50 px-5 py-3">
        <span className="text-xs font-medium text-foreground">
          {proof.headerLeft}
        </span>
        <span className="font-mono text-xs text-link">{proof.headerRight}</span>
      </div>

      {/* Included work slice */}
      <div className="px-5 py-4 sm:px-6">
        <p className="flex items-center gap-2 text-xs font-semibold text-foreground">
          <CheckIcon className="h-3.5 w-3.5 shrink-0 text-verdigris" aria-hidden="true" />
          <span>{proof.includedLabel}</span>
        </p>
        <ul className="mt-3 divide-y divide-border">
          {proof.included.map((item) => (
            <li
              key={item.field}
              className="grid grid-cols-1 gap-x-4 gap-y-0.5 py-2.5 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-baseline"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">
                  {item.field}
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                  {item.detail}
                </p>
              </div>
              <span className="shrink-0 font-mono text-xs font-medium text-verdigris">
                Loaded
              </span>
            </li>
          ))}
        </ul>
      </div>

      {/* Excluded private groups */}
      <div className="border-t border-border bg-secondary/30 px-5 py-4 sm:px-6">
        <p className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
          <LockIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{proof.excludedLabel}</span>
        </p>
        <ul className="mt-3 divide-y divide-border">
          {proof.excluded.map((item) => (
            <li
              key={item.field}
              className="grid grid-cols-1 gap-x-4 gap-y-0.5 py-2.5 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-baseline"
            >
              <div className="min-w-0">
                <p className="font-mono text-xs font-medium text-foreground/85">
                  {item.field}
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                  {item.detail}
                </p>
              </div>
              <span className="shrink-0 font-mono text-xs text-muted-foreground">
                Locked out
              </span>
            </li>
          ))}
        </ul>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-secondary/45 px-5 py-3 font-mono text-xs text-muted-foreground">
        <span>{proof.footerLeft}</span>
        <span className="tabular-nums text-foreground">{proof.footerRight}</span>
      </div>
    </div>
  );
}

function ExportProof({
  levels,
  active,
  onSelectLevel,
  customName,
  onCustomNameChange,
  simulateSecret,
  onToggleSecret,
}) {
  const [copied, setCopied] = useState(false);
  const nameInputId = useId();
  const tabRefs = useRef([]);
  const copyTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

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
    onSelectLevel(levels[nextIndex].key);
    setCopied(false);
    tabRefs.current[nextIndex]?.focus();
  };

  const handleCopy = async () => {
    if (simulateSecret) return;
    try {
      await navigator.clipboard?.writeText(renderedMarkdown);
      setCopied(true);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1800);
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

  const artifactBarText = simulateSecret
    ? `${filename} · Blocked · credential detected · nothing exported`
    : `${filename} · ${active.label} · ${active.artifactSummary} · 0 secrets`;

  return (
    <div className="min-w-0 overflow-hidden rounded-xl border border-border bg-card">
      {/* Tier tabs + credential guard toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border bg-secondary/60 px-4 py-3 sm:px-5">
        <div
          role="tablist"
          aria-label="Export detail levels"
          className="flex flex-wrap items-center gap-1"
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
                  onSelectLevel(level.key);
                  setCopied(false);
                }}
                onKeyDown={(e) => handleKeyDown(e, index)}
                className={cn(
                  "landing-press rounded-full px-3 py-1 text-xs font-medium leading-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card",
                  isSelected
                    ? "bg-primary text-primary-foreground"
                    : "bg-background text-foreground hover:bg-secondary",
                )}
              >
                {level.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          aria-pressed={simulateSecret}
          onClick={onToggleSecret}
          className={cn(
            "landing-press inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium leading-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card",
            simulateSecret
              ? "bg-destructive text-destructive-foreground"
              : "border border-input bg-background text-foreground hover:bg-secondary",
          )}
        >
          <ShieldCheckIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            {simulateSecret ? "Clear test secret" : "Test credential guard"}
          </span>
        </button>
      </div>

      {/* File toolbar: filename + live name input + Copy / Download */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-secondary/25 px-4 py-3 sm:px-5">
        <span className="flex min-w-0 items-center gap-2 font-mono text-sm font-medium text-foreground">
          <FileTextIcon
            className="h-4 w-4 shrink-0 text-primary"
            aria-hidden="true"
          />
          <span className="truncate">{filename}</span>
        </span>

        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={nameInputId} className="sr-only">
            Your first name for the sample export
          </label>
          <input
            id={nameInputId}
            type="text"
            value={customName}
            maxLength={24}
            onChange={(e) => onCustomNameChange(e.target.value)}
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
                <CheckIcon
                  className="h-3.5 w-3.5 text-success"
                  aria-hidden="true"
                />
                <span>Copied</span>
              </>
            ) : (
              <>
                <CopyIcon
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
            <DownloadSimpleIcon className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Download</span>
          </button>
        </div>
      </div>

      {/* Document body or credential-guard refusal */}
      <div
        role="tabpanel"
        id={`export-panel-${active.key}`}
        aria-labelledby={`export-tab-${active.key}`}
        className="p-5 sm:p-6"
      >
        {simulateSecret ? (
          <div role="alert" className="py-4">
            <div className="flex items-start gap-3">
              <WarningIcon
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
                  MyGist checks for tokens, keys and passwords before anything
                  leaves your account, and never repeats the secret back.
                </p>
              </div>
            </div>
          </div>
        ) : (
          <pre
            key={`${active.key}-${fileStem}`}
            data-motion="fade"
            className="max-h-[270px] overflow-auto whitespace-pre-wrap font-mono text-[12.5px] leading-[1.58] text-foreground [overflow-wrap:anywhere]"
          >
            {renderedMarkdown}
          </pre>
        )}
      </div>

      {/* Monid-style bottom artifact summary bar */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-t border-border bg-ground-inverse px-5 py-3.5 font-mono text-xs text-on-inverse">
        <span className="flex min-w-0 items-center gap-2 [overflow-wrap:anywhere]">
          <span
            aria-hidden="true"
            className={cn(
              "h-2 w-2 shrink-0 rounded-full",
              simulateSecret ? "bg-destructive" : "bg-verdigris",
            )}
          />
          <span>{artifactBarText}</span>
        </span>
        <span className="shrink-0 tabular-nums text-on-inverse/80">
          {simulateSecret
            ? "Nothing exported"
            : `${renderedMarkdown.length.toLocaleString()} chars · ${liveLineCount} lines`}
        </span>
      </div>
    </div>
  );
}
