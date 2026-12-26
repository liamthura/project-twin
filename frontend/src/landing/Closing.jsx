import { CLOSING } from "./content";
import { Column } from "./primitives";
import { ClientMarksRow, QuickConnectBar } from "./QuickConnect";
import { WaitlistForm } from "./WaitlistForm";

/**
 * Bookend closing CTA on `ground-inverse`.
 *
 * Mirrors the hero's asymmetric 12-column rhythm, supported AI client marks,
 * waitlist CTA and 1-click copyable MCP/Skill setup bar so bottom-of-page
 * readers get the exact same zero-friction action.
 */
export function Closing({ joined = false, onJoined }) {
  return (
    <section className="border-t border-ground-inverse-border bg-ground-inverse px-4 py-16 sm:px-6 md:px-16 md:py-24 lg:px-20">
      <Column gutter={false}>
        <div className="grid gap-10 lg:grid-cols-12 lg:items-start lg:gap-12">
          <div className="min-w-0 lg:col-span-7">
            <h2 className="font-display text-[32px] font-semibold leading-[1.06] tracking-[-0.025em] text-on-inverse sm:text-[42px] md:text-[50px]">
              {CLOSING.headline}
            </h2>
            {joined ? (
              <p className="mt-4 max-w-[54ch] text-base leading-relaxed text-on-inverse/80 md:text-[17px]">
                {CLOSING.done}
              </p>
            ) : (
              <p className="mt-4 max-w-[54ch] text-base leading-relaxed text-on-inverse/80 md:text-[17px]">
                {CLOSING.sub}
              </p>
            )}

            <ClientMarksRow
              tone="inverse"
              className="mt-7 border-t border-ground-inverse-border pt-5"
            />
          </div>

          <div className="min-w-0 lg:col-span-5 lg:pt-1">
            {!joined ? (
              <>
                <WaitlistForm
                  label={CLOSING.cta}
                  tone="inverse"
                  onJoined={onJoined}
                />
                <p className="mt-3 max-w-[48ch] text-[13px] leading-[1.45] text-on-inverse/80">
                  {CLOSING.note}{" "}
                  <a
                    href={CLOSING.noteLink.href}
                    className="whitespace-nowrap rounded-sm font-medium text-on-inverse underline underline-offset-4"
                  >
                    {CLOSING.noteLink.label}
                  </a>
                  .
                </p>
              </>
            ) : null}

            <QuickConnectBar
              tone="inverse"
              className={joined ? "" : "mt-5"}
            />
          </div>
        </div>
      </Column>
    </section>
  );
}
