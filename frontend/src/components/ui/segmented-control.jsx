// Recessed rectangular segmented-control button classes (6px track / 4px thumb).
import { FOCUS_RING } from "@/components/controls";

export function segmentClass(active, disabled) {
  if (disabled) {
    return "flex flex-1 items-center justify-center gap-2 rounded-sm border border-transparent px-3 py-1.5 text-sm font-medium text-muted-foreground/50 cursor-not-allowed max-md:min-h-[44px] coarse:min-h-11";
  }
  return `mygist-seg-thumb flex flex-1 items-center justify-center gap-2 rounded-sm border px-3 py-1.5 text-sm font-medium transition-colors max-md:min-h-[44px] coarse:min-h-11 ${FOCUS_RING} ${
    active
      ? "border-border bg-card text-foreground shadow-xs"
      : "border-transparent text-muted-foreground hover:text-foreground"
  }`;
}
