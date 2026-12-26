import { useId, useState } from "react";
import { CaretDownIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { FAQ } from "./content";
import { Section, SectionHeader } from "./primitives";
import { cn } from "@/lib/utils";

/**
 * The FAQ, on the verdigris tint.
 *
 * Every question ships closed so the three groups scan cleanly as nine
 * questions. Answers animate open/closed with a 200ms exponential ease-out
 * grid-rows transition and remain hidden from the accessibility tree while
 * collapsed.
 */
export function Faq() {
  return (
    <Section id="faq" ground="verdigris">
      <SectionHeader headline={FAQ.headline} sub={FAQ.sub} />

      <div className="mt-14 space-y-12">
        {FAQ.groups.map((group) => (
          <div key={group.label} className="md:flex md:gap-12">
            <h3 className="mb-4 shrink-0 text-sm font-semibold text-foreground md:sticky md:top-24 md:mb-0 md:w-[220px] md:self-start md:pt-5">
              {group.label}
            </h3>
            <div className="min-w-0 flex-1">
              {group.items.map((item) => (
                <FaqItem key={item.q} item={item} />
              ))}
            </div>
          </div>
        ))}
      </div>

      <ContactCard />
    </Section>
  );
}

function FaqItem({ item }) {
  const [open, setOpen] = useState(false);
  const id = useId();

  return (
    <div>
      <h4>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls={id}
          className="flex w-full items-start justify-between gap-6 border-t border-foreground/15 py-5 text-left transition-colors duration-fast hover:text-link focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-verdigris-tint"
        >
          <span className="text-[17px] font-medium text-foreground">
            {item.q}
          </span>
          <CaretDownIcon
            aria-hidden="true"
            className={cn(
              "mt-1 h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-medium [transition-timing-function:var(--ease-out-strong)] motion-reduce:transition-none",
              open && "rotate-180 text-foreground",
            )}
          />
        </button>
      </h4>
      <div
        id={id}
        className={cn(
          "grid transition-[grid-template-rows] duration-medium [transition-timing-function:var(--ease-out-strong)] motion-reduce:transition-none",
          open ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
        )}
      >
        <div className="overflow-hidden">
          <p
            data-motion="fade"
            className={cn(
              "max-w-[56ch] pb-6 text-[15px] leading-relaxed text-muted-foreground transition-opacity duration-medium",
              open ? "opacity-100" : "opacity-0",
            )}
            aria-hidden={!open}
          >
            {item.a}
          </p>
        </div>
      </div>
    </div>
  );
}

function ContactCard() {
  return (
    <div className="mt-14 flex flex-col gap-6 rounded-xl border border-border bg-card px-6 py-6 sm:px-8 md:flex-row md:items-center md:justify-between">
      <div>
        <h3 className="text-lg font-semibold text-foreground">
          {FAQ.contact.title}
        </h3>
        <p className="mt-1 text-sm text-muted-foreground">{FAQ.contact.sub}</p>
      </div>
      <div className="flex flex-col gap-3 sm:flex-row">
        {FAQ.contact.options.map((option) => (
          <Button
            key={option.label}
            asChild
            variant={option.primary ? "default" : "outline"}
            className={cn(
              "landing-press rounded-full px-5",
              !option.primary && "hover:bg-secondary hover:text-foreground",
            )}
          >
            <a href={option.href}>{option.label}</a>
          </Button>
        ))}
      </div>
    </div>
  );
}
