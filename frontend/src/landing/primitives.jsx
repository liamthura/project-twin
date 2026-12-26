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
        gutter && "px-4 sm:px-6 md:px-16 lg:px-20",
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
          "font-display text-[32px] font-semibold leading-[1.06] tracking-[-0.025em] sm:text-[42px] md:text-[50px]",
          inverse ? "text-on-inverse" : "text-foreground",
        )}
      >
        {headline}
      </h2>
      {sub ? (
        <p
          className={cn(
            "mt-4 max-w-[60ch] text-base leading-relaxed md:text-[17px]",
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
        "px-4 py-16 sm:px-6 md:px-16 md:py-24 lg:px-20",
        className,
      )}
      {...props}
    >
      <Column gutter={false}>{children}</Column>
    </section>
  );
}

/**
 * Copy text to the clipboard, falling back to a temporary textarea when the
 * Async Clipboard API is unavailable (e.g. non-HTTPS self-hosted LAN origins).
 */
export async function copyToClipboard(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fall through to execCommand fallback below.
    }
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  try {
    document.execCommand?.("copy");
  } finally {
    textarea.remove();
  }
}
