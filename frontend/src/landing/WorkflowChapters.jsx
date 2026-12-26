import { useId, useMemo, useRef, useState } from "react";
import {
  CheckIcon,
  CopyIcon,
  DownloadSimpleIcon,
  FileTextIcon,
  LockIcon,
  ShieldCheckIcon,
  WarningIcon,
} from "@phosphor-icons/react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MatPanel } from "@/components/ui/mat-panel";
import { SwapActionButton } from "@/components/ui/swap-action-button";
import { cn } from "@/lib/utils";
import { EXPORT_SHOWCASE, WORKFLOW_CHAPTERS } from "./content";
import { copyToClipboard, Section, SectionHeader } from "./primitives";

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
          <p className="font-mono text-[11px] font-medium leading-[1.3] tracking-[0.06em] text-muted-foreground">
            MYGIST CALLS
          </p>
          <ul className="mt-2 flex flex-wrap gap-2">
            {calls.map((call) => (
              <li key={call}>
                <Badge
                  variant="neutral"
                  className="h-auto min-h-[22px] bg-card py-0.5 font-mono text-foreground whitespace-normal [overflow-wrap:anywhere]"
                >
                  {call}
                </Badge>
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
  const handleCopy = async () => {
    await copyToClipboard(prompt);
  };

  return (
    <div className="mt-6 overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex items-center justify-between gap-3 border-b border-border bg-secondary/45 px-4 py-2">
        <span className="font-mono text-[11px] font-medium leading-[1.3] text-muted-foreground">
          Prompt
        </span>
        <SwapActionButton
          variant="secondary"
          size="sm"
          onAction={handleCopy}
          resetMs={1800}
          aria-label={`Copy chapter ${chapterNumber} prompt`}
          idleLabel={
            <>
              <CopyIcon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span>Copy</span>
            </>
          }
          doneLabel="Copied"
          className="shrink-0"
        />
      </div>
      <p className="px-4 py-3.5 text-sm leading-relaxed text-foreground">
        &ldquo;{prompt}&rdquo;
      </p>
    </div>
  );
}

function SkipIntroProof({ proof }) {
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-secondary/50 px-5 py-3">
        <span className="text-xs font-medium leading-[1.3] text-foreground">
          {proof.headerLeft}
        </span>
        <span className="inline-flex items-center gap-1.5 text-xs font-medium leading-[1.3] text-muted-foreground">
          <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-verdigris" />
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

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-secondary/35 px-5 py-3 font-mono text-xs leading-[1.3] text-muted-foreground">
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
        <span className="text-xs font-medium leading-[1.3] text-foreground">
          {proof.headerLeft}
        </span>
        <span className="font-mono text-xs leading-[1.3] text-link">{proof.headerRight}</span>
      </div>

      {/* Included work slice */}
      <div className="px-5 py-4 sm:px-6">
        <p className="flex items-center gap-2 text-xs font-semibold leading-[1.3] text-foreground">
          <CheckIcon className="h-3.5 w-3.5 shrink-0 text-verdigris" aria-hidden="true" />
          <span>{proof.includedLabel}</span>
        </p>
        <ul className="mt-3 divide-y divide-border">
          {proof.included.map((item) => (
            <li
              key={item.field}
              className="grid grid-cols-1 gap-x-4 gap-y-1.5 py-2.5 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-baseline"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">
                  {item.field}
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                  {item.detail}
                </p>
              </div>
              <Badge variant="verdigris" mark className="w-fit shrink-0 font-mono">
                Loaded
              </Badge>
            </li>
          ))}
        </ul>
      </div>

      {/* Excluded private groups */}
      <div className="border-t border-border bg-secondary/30 px-5 py-4 sm:px-6">
        <p className="flex items-center gap-2 text-xs font-semibold leading-[1.3] text-muted-foreground">
          <LockIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{proof.excludedLabel}</span>
        </p>
        <ul className="mt-3 divide-y divide-border">
          {proof.excluded.map((item) => (
            <li
              key={item.field}
              className="grid grid-cols-1 gap-x-4 gap-y-1.5 py-2.5 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-baseline"
            >
              <div className="min-w-0">
                <p className="font-mono text-xs font-medium text-foreground/85">
                  {item.field}
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                  {item.detail}
                </p>
              </div>
              <Badge variant="neutral" className="w-fit shrink-0 font-mono">
                Locked out
              </Badge>
            </li>
          ))}
        </ul>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-secondary/45 px-5 py-3 font-mono text-xs leading-[1.3] text-muted-foreground">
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
  const nameInputId = useId();
  const tabRefs = useRef([]);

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
    tabRefs.current[nextIndex]?.focus();
  };

  const handleCopy = async () => {
    if (simulateSecret) return;
    await copyToClipboard(renderedMarkdown);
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
    <MatPanel className="min-w-0">
      {/* Tier tabs + credential guard toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border bg-secondary/50 px-4 py-3 sm:px-5">
        <div
          role="tablist"
          aria-label="Export detail levels"
          className="mygist-seg-track grid w-full grid-cols-2 gap-1 sm:inline-flex sm:w-auto sm:items-center"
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
                onClick={() => onSelectLevel(level.key)}
                onKeyDown={(e) => handleKeyDown(e, index)}
                className="mygist-seg-thumb inline-flex h-[30px] items-center justify-center px-3 text-[12.5px] font-medium leading-[1.3] max-md:min-h-[44px] max-md:text-[13px]"
              >
                {level.label}
              </button>
            );
          })}
        </div>

        <Button
          type="button"
          size="sm"
          variant={simulateSecret ? "destructive" : "secondary"}
          aria-pressed={simulateSecret}
          onClick={onToggleSecret}
          className="shrink-0 max-sm:w-full"
        >
          <ShieldCheckIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            {simulateSecret ? "Clear test secret" : "Test credential guard"}
          </span>
        </Button>
      </div>

      {/* File toolbar: filename + live name input + Copy / Download */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border bg-secondary/25 px-4 py-3 sm:px-5">
        <span className="flex min-w-0 items-center gap-2 font-mono text-sm font-medium leading-[1.3] text-foreground">
          <FileTextIcon
            className="h-4 w-4 shrink-0 text-primary"
            aria-hidden="true"
          />
          <span className="truncate">{filename}</span>
        </span>

        <div className="flex flex-wrap items-center gap-2 max-sm:w-full">
          <label htmlFor={nameInputId} className="sr-only">
            Your first name for the sample export
          </label>
          <Input
            id={nameInputId}
            type="text"
            value={customName}
            maxLength={24}
            onChange={(e) => onCustomNameChange(e.target.value)}
            placeholder="Your name"
            aria-label="Your first name for the sample export"
            className="h-[34px] w-32 rounded-md border-input bg-card px-3 text-[13px] leading-[1.3] max-md:h-11 max-md:text-sm max-sm:w-full"
          />
          <SwapActionButton
            key={active.key}
            variant="secondary"
            size="sm"
            disabled={simulateSecret}
            onAction={handleCopy}
            resetMs={1800}
            idleLabel={
              <>
                <CopyIcon
                  className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
                <span>Copy sample</span>
              </>
            }
            doneLabel="Copied"
            className="shrink-0 max-sm:flex-1"
          />
          <Button
            type="button"
            variant="default"
            size="sm"
            disabled={simulateSecret}
            onClick={handleDownload}
            className="shrink-0 max-sm:flex-1"
          >
            <DownloadSimpleIcon className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Download</span>
          </Button>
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
          <div role="alert" className="border-l-[3px] border-destructive py-1 pl-4">
            <div className="flex items-start gap-3">
              <WarningIcon
                className="mt-0.5 h-5 w-5 shrink-0 text-destructive"
                aria-hidden="true"
              />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="destructive" mark>
                    Quarantined
                  </Badge>
                  <p className="text-xs font-semibold leading-[1.3] text-destructive-ink">
                    Export paused · Potential key or password found
                  </p>
                </div>
                <p className="mt-2 max-w-[60ch] text-sm font-medium leading-relaxed text-foreground">
                  This looks like it contains a password or a key, so MyGist
                  will not export it. Remove it from About in the editor.
                </p>
                <p className="mt-1.5 max-w-[60ch] text-xs leading-relaxed text-muted-foreground">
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
            className="max-h-[292px] overflow-auto whitespace-pre-wrap pb-1 font-mono text-[12.5px] leading-[20px] text-foreground [overflow-wrap:anywhere]"
          >
            {renderedMarkdown}
          </pre>
        )}
      </div>

      {/* Bottom artifact summary bar */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-t border-ground-inverse-border bg-ground-inverse px-5 py-3.5 font-mono text-xs leading-[1.3] text-on-inverse">
        <span className="flex min-w-0 items-center gap-2 [overflow-wrap:anywhere]">
          <span
            aria-hidden="true"
            className={cn(
              "h-1.5 w-1.5 shrink-0 rounded-full",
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
    </MatPanel>
  );
}
