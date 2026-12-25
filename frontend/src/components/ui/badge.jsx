import { cva } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex h-[22px] items-center gap-1.5 rounded-sm border px-[7px] text-[11.5px] font-medium leading-[1.3] tabular-nums whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
  {
    variants: {
      variant: {
        default: "border-accent/40 bg-accent text-accent-foreground",
        cobalt: "border-accent/40 bg-accent text-accent-foreground",
        secondary: "border-border bg-secondary text-muted-foreground",
        neutral: "border-border bg-secondary text-muted-foreground",
        destructive:
          "border-destructive-border bg-destructive-tint text-destructive-ink",
        warning: "border-warning-border bg-warning-tint text-warning-ink",
        success: "border-success-border bg-success-tint text-success-ink",
        clay: "border-clay-border bg-clay-tint text-clay-ink",
        verdigris:
          "border-verdigris-border bg-verdigris-tint text-verdigris-ink",
        outline: "border-border bg-transparent text-foreground",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

const MARK_TONE = {
  default: "bg-primary",
  cobalt: "bg-primary",
  secondary: "bg-muted-foreground",
  neutral: "bg-muted-foreground",
  destructive: "bg-destructive",
  warning: "bg-warning",
  success: "bg-success",
  clay: "bg-clay",
  verdigris: "bg-verdigris",
  outline: "bg-foreground",
};

function Badge({ className, variant, mark = false, children, ref, ...props }) {
  const tone = variant ?? "default";
  return (
    <span
      ref={ref}
      data-slot="badge"
      data-variant={tone}
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    >
      {mark && (
        <span
          data-slot="badge-mark"
          aria-hidden="true"
          className={cn(
            "inline-block h-[5px] w-[5px] shrink-0 rounded-[1px]",
            MARK_TONE[tone] || MARK_TONE.default,
          )}
        />
      )}
      {children}
    </span>
  );
}

export { Badge, badgeVariants };
