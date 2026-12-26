import { ShieldCheckIcon } from "@phosphor-icons/react";

import { Badge } from "@/components/ui/badge";
import { PRIVACY_RECEIPT } from "./content";
import { Section, SectionHeader } from "./primitives";

/**
 * 4-Row Privacy & Budget "Receipt" Table aligned with shipped MYGIST-1.
 *
 * Uses `sm:grid-cols-[minmax(0,1fr)_auto]` with generous column gap and
 * single-column mobile stacking so monospace descriptions never collide with
 * right-aligned tier/budget tags at narrow viewports.
 */
export function PrivacyReceipt() {
  return (
    <Section id="budgets" ground="paper">
      <SectionHeader
        headline={PRIVACY_RECEIPT.headline}
        sub={PRIVACY_RECEIPT.sub}
      />

      <div className="mt-12 overflow-hidden rounded-xl border border-border bg-card">
        <div
          aria-hidden="true"
          className="hidden border-b border-border bg-secondary/50 px-6 py-3 font-mono text-xs font-medium leading-[1.3] text-muted-foreground sm:grid sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-x-8"
        >
          <span>Level &amp; included context</span>
          <span className="text-right">Budget</span>
        </div>

        <dl className="divide-y divide-border">
          {PRIVACY_RECEIPT.rows.map((row) => (
            <div
              key={row.level}
              className="grid grid-cols-1 gap-x-8 gap-y-2.5 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-baseline sm:px-6 sm:py-5"
            >
              <div className="min-w-0">
                <dt className="text-base font-semibold text-foreground">
                  {row.level}
                </dt>
                <dd className="mt-1 font-mono text-xs leading-relaxed text-muted-foreground sm:text-[13px] [overflow-wrap:anywhere]">
                  {row.description}
                </dd>
              </div>
              <dd className="shrink-0 sm:text-right">
                <Badge variant="neutral" className="font-mono text-foreground">
                  {row.budget}
                </Badge>
              </dd>
            </div>
          ))}
        </dl>

        <div className="flex items-start gap-3 border-t border-border bg-secondary/35 px-5 py-4 sm:px-6">
          <ShieldCheckIcon
            className="mt-0.5 h-4 w-4 shrink-0 text-verdigris"
            aria-hidden="true"
          />
          <p className="min-w-0 max-w-[64ch] text-xs leading-relaxed text-muted-foreground sm:text-sm">
            <span className="font-medium text-foreground">
              {PRIVACY_RECEIPT.footnoteLead}
            </span>{" "}
            {PRIVACY_RECEIPT.footnote}
          </p>
        </div>
      </div>
    </Section>
  );
}
