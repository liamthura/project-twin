import { cva } from "class-variance-authority";
import { cn } from "@/lib/utils";

const focusDeckVariants = cva("mygist-deck-card p-[18px]", {
  variants: {
    severity: {
      default: "border-border",
      secret: "border-destructive-border",
      standing: "border-warning-border",
    },
    stacked: {
      true: "",
      false: "shadow-none",
    },
  },
  defaultVariants: {
    severity: "default",
    stacked: true,
  },
});

/**
 * Qount 2-layer stacked focus deck card for Review & Quarantine items.
 * Renders 2 peeking deck layers behind the active card using tuned light/dark
 * tokens (`--deck-layer-1-bg`, `--deck-layer-2-bg`, `--deck-layer-border`).
 */
function FocusDeckCard({
  children,
  severity = "default",
  stacked = true,
  className,
  cardClassName,
  ref,
  ...props
}) {
  return (
    <div
      ref={ref}
      data-slot="focus-deck-card"
      data-severity={severity}
      data-stacked={stacked ? "true" : "false"}
      className={cn(stacked && "mygist-deck-stack", className)}
      {...props}
    >
      <div
        data-slot="focus-deck-surface"
        className={cn(focusDeckVariants({ severity, stacked }), cardClassName)}
      >
        {children}
      </div>
    </div>
  );
}

export { FocusDeckCard, focusDeckVariants };
