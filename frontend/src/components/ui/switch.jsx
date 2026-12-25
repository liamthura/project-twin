import { cn } from "@/lib/utils";
import { FOCUS_RING } from "@/components/controls";

// An on/off control for a stored JSON boolean.
// Zero-pill architectural geometry (8aab5cc): 4px switch track / 2px thumb.
export function Switch({ checked, onCheckedChange, className, ref, ...props }) {
  return (
    <button
      ref={ref}
      type="button"
      role="switch"
      data-slot="switch"
      data-state={checked ? "checked" : "unchecked"}
      aria-checked={checked}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        "tap-target relative inline-flex h-6 w-11 shrink-0 items-center rounded-sm",
        "border transition-colors duration-200",
        "disabled:cursor-not-allowed disabled:opacity-50",
        checked
          ? "border-link bg-link"
          : "border-input bg-muted-foreground/25 hover:bg-muted-foreground/40",
        FOCUS_RING,
        className,
      )}
      {...props}
    >
      <span
        data-slot="switch-thumb"
        className={cn(
          "pointer-events-none block h-5 w-5 rounded-[var(--r-meter)] bg-card shadow-xs ring-1 ring-black/5",
          "transition-transform duration-200 ease-out",
          checked ? "translate-x-[21px]" : "translate-x-[1px]",
        )}
      />
    </button>
  );
}
