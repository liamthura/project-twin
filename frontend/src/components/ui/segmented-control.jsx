// Segmented-control button classes, shared by the import-mode toggle in
// settings and the server toggle in WelcomeAuth. The settings tab row used
// these until it became a real Radix tablist.
import { FOCUS_RING } from "@/components/controls";

export function segmentClass(active, disabled) {
  if (disabled) {
    return "flex flex-1 items-center justify-center gap-2 rounded-md border border-transparent px-3 py-1.5 text-sm font-medium text-muted-foreground/50 cursor-not-allowed coarse:min-h-11";
  }
  return `flex flex-1 items-center justify-center gap-2 rounded-md border px-3 py-1.5 text-sm font-medium transition-colors coarse:min-h-11 ${FOCUS_RING} ${
    active
      ? "border-border bg-card text-foreground"
      : "border-transparent text-muted-foreground hover:text-foreground"
  }`;
}
