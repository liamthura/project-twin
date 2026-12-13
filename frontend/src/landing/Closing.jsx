import { CLOSING } from "./content";
import { Column } from "./primitives";
import { WaitlistForm } from "./WaitlistForm";

/**
 * The closing CTA, on ground-inverse.
 *
 * Mirrors the hero's asymmetric 12-column rhythm on a clean solid inverse
 * surface so text never composites over background imagery and contrast stays
 * deterministically high in both colour modes.
 */
export function Closing({ joined = false, onJoined }) {
  return (
    <section className="border-t border-on-inverse/10 bg-ground-inverse px-6 py-20 md:px-16 md:py-28 lg:px-20">
      <Column gutter={false}>
        <div className="grid gap-10 lg:grid-cols-12 lg:items-end lg:gap-12">
          <div className="min-w-0 lg:col-span-7">
            <h2 className="font-display text-[36px] font-semibold leading-[1.05] tracking-[-0.025em] text-on-inverse sm:text-[44px] md:text-[52px]">
              {CLOSING.headline}
            </h2>
            {joined ? (
              <p className="mt-4 max-w-[52ch] text-base leading-relaxed text-on-inverse/80 md:text-lg">
                {CLOSING.done}
              </p>
            ) : (
              <p className="mt-4 max-w-[52ch] text-base leading-relaxed text-on-inverse/80 md:text-lg">
                {CLOSING.sub}
              </p>
            )}
          </div>

          {!joined ? (
            <div className="min-w-0 lg:col-span-5 lg:pb-1">
              <WaitlistForm
                label={CLOSING.cta}
                tone="inverse"
                onJoined={onJoined}
              />
              <p className="mt-3 max-w-[48ch] text-sm text-on-inverse/80">
                {CLOSING.note}{" "}
                <a
                  href={CLOSING.noteLink.href}
                  className="rounded font-medium text-on-inverse underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-ground-inverse"
                >
                  {CLOSING.noteLink.label}
                </a>
                .
              </p>
            </div>
          ) : null}
        </div>
      </Column>
    </section>
  );
}
