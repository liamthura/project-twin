import { STEPS } from "./content";
import { Section, SectionHeader } from "./primitives";

/**
 * Three-step editorial ledger directly on the warm clay tint.
 *
 * Uses hairline top rules instead of a row of identical boxed cards, keeping
 * the warm ground breathing and giving sequence cues without oversized
 * decorative numerals.
 */
export function HowItWorks() {
  return (
    <Section id="how-it-works" ground="clay">
      <SectionHeader headline={STEPS.headline} sub={STEPS.sub} />

      <ol className="mt-14 grid gap-10 md:grid-cols-3 md:gap-12">
        {STEPS.items.map((item) => (
          <li
            key={item.title}
            className="min-w-0 border-t border-foreground/15 pt-6"
          >
            <p className="font-mono text-xs font-medium tabular-nums text-muted-foreground">
              {item.step}
            </p>
            <h3 className="mt-3 text-xl font-semibold tracking-tight text-foreground">
              {item.title}
            </h3>
            <p className="mt-2.5 max-w-[38ch] text-[15px] leading-relaxed text-muted-foreground">
              {item.body}
            </p>
          </li>
        ))}
      </ol>
    </Section>
  );
}
