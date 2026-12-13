import { useRef, useState } from "react";
import { Check, Copy, FileText, ShieldCheck } from "lucide-react";

import { cn } from "@/lib/utils";
import { EXPORT_SHOWCASE } from "./content";
import { Section, SectionHeader } from "./primitives";

/**
 * Interactive multi-level NAME.md export showcase.
 *
 * Demonstrates the four nested export levels (Minimal, Standard, Professional,
 * Full) from `docs/superpowers/specs/2026-12-11-persona-export-design.md`,
 * pairing the level selector and exclusion guarantees on the left with a flat,
 * single-surface Markdown specimen on the right (zero nested cards).
 */
export function ExportShowcase() {
  const [selectedKey, setSelectedKey] = useState("standard");
  const [copied, setCopied] = useState(false);
  const tabRefs = useRef([]);

  const levels = EXPORT_SHOWCASE.levels;
  const activeIndex = Math.max(
    0,
    levels.findIndex((level) => level.key === selectedKey),
  );
  const active = levels[activeIndex];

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
    try {
      await navigator.clipboard?.writeText(active.markdown);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable in non-secure contexts; stay quiet.
    }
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
                  <p className="text-sm leading-snug text-muted-foreground">
                    {level.bestFor}
                  </p>
                </button>
              );
            })}
          </div>

          <div className="mt-8">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <ShieldCheck
                className="h-4 w-4 shrink-0 text-primary"
                aria-hidden="true"
              />
              <span>{EXPORT_SHOWCASE.neverExportedTitle}</span>
            </h3>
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
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-secondary/70 px-5 py-3.5">
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
              <span className="flex items-center gap-2 font-mono text-sm font-medium text-foreground">
                <FileText
                  className="h-4 w-4 shrink-0 text-primary"
                  aria-hidden="true"
                />
                <span>{EXPORT_SHOWCASE.filename}</span>
              </span>
              <span
                className="font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]"
                title={active.uri}
              >
                {active.uri}
              </span>
            </div>

            <button
              type="button"
              onClick={handleCopy}
              className="landing-press inline-flex shrink-0 items-center gap-1.5 rounded-full border border-input bg-background px-3.5 py-1.5 text-xs font-medium text-foreground hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                  <span>Copy sample</span>
                </>
              )}
            </button>
          </div>

          <div className="p-5 sm:p-6">
            <pre
              key={active.key}
              data-motion="fade"
              className="overflow-x-auto whitespace-pre-wrap font-mono text-[13px] leading-relaxed text-foreground [overflow-wrap:anywhere]"
            >
              {active.markdown}
            </pre>
          </div>

          <div className="border-t border-border px-5 py-3.5 text-xs text-muted-foreground sm:px-6">
            {EXPORT_SHOWCASE.appSurface}
          </div>
        </div>
      </div>
    </Section>
  );
}
