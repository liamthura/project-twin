import { cn } from "@/lib/utils";

/**
 * The one content column.
 *
 * 1280px max width with consistent gutters so every section aligns on one
 * vertical editorial rail. When rendered inside `Section`, the horizontal
 * gutter lives on the section itself so coloured grounds always inset their
 * children cleanly.
 */
export function Column({ className, gutter = true, children, ...props }) {
  return (
    <div
      className={cn(
        "mx-auto w-full max-w-[1280px]",
        gutter && "px-6 md:px-16 lg:px-20",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

/**
 * Section header: display headline and optional supporting line.
 *
 * Deliberately carries no uppercase eyebrow label above the heading; the
 * display heading carries its own weight and hierarchy.
 */
export function SectionHeader({ headline, sub, tone = "default", className }) {
  const inverse = tone === "inverse";
  return (
    <header className={cn("max-w-[740px]", className)}>
      <h2
        className={cn(
          "font-display text-[36px] font-semibold leading-[1.06] tracking-[-0.025em] sm:text-[44px] md:text-[52px]",
          inverse ? "text-on-inverse" : "text-foreground",
        )}
      >
        {headline}
      </h2>
      {sub ? (
        <p
          className={cn(
            "mt-4 max-w-[60ch] text-base leading-relaxed md:text-lg",
            inverse ? "text-on-inverse/80" : "text-muted-foreground",
          )}
        >
          {sub}
        </p>
      ) : null}
    </header>
  );
}

/**
 * Tonal grounds preserving MyGist's deliberate page arc:
 * paper -> warm clay -> paper -> cool verdigris -> dark inverse.
 */
const GROUNDS = {
  paper: "bg-background",
  clay: "bg-clay-tint",
  verdigris: "bg-verdigris-tint",
  inverse: "bg-ground-inverse",
};

export function Section({ ground = "paper", className, children, ...props }) {
  return (
    <section
      className={cn(
        GROUNDS[ground],
        "px-6 py-20 md:px-16 md:py-28 lg:px-20",
        className,
      )}
      {...props}
    >
      <Column gutter={false}>{children}</Column>
    </section>
  );
}
