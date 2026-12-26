import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";

function DrawnCheckmark() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      <path className="mygist-check-path" d="M5 13l4 4L19 7" />
    </svg>
  );
}

function PendingSpinner() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
      className="mygist-spin-icon shrink-0"
    >
      <path d="M21 12a9 9 0 1 1-6.219-8.56" />
    </svg>
  );
}

const SHEEN_VARIANTS = new Set([undefined, "default", "secondary", "outline"]);

/**
 * Width-locked text-swap & 4-state action button (grid-area: 1/1).
 * Explicitly initializes `data-state="idle"` so labels always render at
 * `opacity: 1` with 0.0px width shift across idle -> pending -> done / error.
 */
function SwapActionButton({
  state: controlledState,
  idleLabel,
  pendingLabel,
  doneLabel = "Done",
  waitingLabel,
  errorLabel = "Failed",
  showCheck = true,
  resetMs = 2000,
  onAction,
  onClick,
  variant = "secondary",
  size = "default",
  disabled = false,
  className,
  ref,
  ...props
}) {
  const [internalState, setInternalState] = useState("idle");
  const resetTimerRef = useRef(null);

  const activeState = controlledState ?? internalState;
  const hasSheen = SHEEN_VARIANTS.has(variant);

  const clearResetTimer = useCallback(() => {
    if (resetTimerRef.current !== null) {
      clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearResetTimer, [clearResetTimer]);

  const handleClick = async (event) => {
    onClick?.(event);
    if (event.defaultPrevented || !onAction || controlledState !== undefined) return;
    if (internalState === "pending") return;

    clearResetTimer();
    if (pendingLabel) {
      setInternalState("pending");
    }
    try {
      await onAction(event);
      setInternalState("done");
      if (resetMs > 0) {
        resetTimerRef.current = setTimeout(() => {
          resetTimerRef.current = null;
          setInternalState("idle");
        }, resetMs);
      }
    } catch {
      setInternalState("error");
      if (resetMs > 0) {
        resetTimerRef.current = setTimeout(() => {
          resetTimerRef.current = null;
          setInternalState("idle");
        }, resetMs);
      }
    }
  };

  const liveMessage =
    activeState === "pending"
      ? pendingLabel || "Working…"
      : activeState === "done"
        ? doneLabel
        : activeState === "error"
          ? errorLabel
          : activeState === "waiting"
            ? waitingLabel || ""
            : "";

  return (
    <>
      <button
        ref={ref}
        type="button"
        disabled={disabled || activeState === "pending"}
        data-slot="swap-action-button"
        data-state={activeState}
        aria-busy={activeState === "pending" || undefined}
        onClick={handleClick}
        className={cn(
          buttonVariants({ variant, size }),
          "mygist-btn-swap",
          className,
        )}
        {...props}
      >
        {hasSheen && <span className="mygist-btn__bg" aria-hidden="true" />}

        <span
          data-slot="swap-face"
          data-face="idle"
          aria-hidden={activeState !== "idle" || undefined}
          className="mygist-swap-face"
        >
          {idleLabel}
        </span>

        {pendingLabel !== undefined && (
          <span
            data-slot="swap-face"
            data-face="pending"
            aria-hidden={activeState !== "pending" || undefined}
            className="mygist-swap-face"
          >
            <PendingSpinner />
            <span>{pendingLabel}</span>
          </span>
        )}

        <span
          data-slot="swap-face"
          data-face="done"
          aria-hidden={activeState !== "done" || undefined}
          className="mygist-swap-face"
        >
          {showCheck && <DrawnCheckmark />}
          <span>{doneLabel}</span>
        </span>

        {waitingLabel !== undefined && (
          <span
            data-slot="swap-face"
            data-face="waiting"
            aria-hidden={activeState !== "waiting" || undefined}
            className="mygist-swap-face"
          >
            {waitingLabel}
          </span>
        )}

        {errorLabel !== undefined && (
          <span
            data-slot="swap-face"
            data-face="error"
            aria-hidden={activeState !== "error" || undefined}
            className="mygist-swap-face"
          >
            {errorLabel}
          </span>
        )}
      </button>
      <span role={liveMessage ? "status" : undefined} aria-live="polite" className="sr-only">
        {liveMessage}
      </span>
    </>
  );
}

export { SwapActionButton };
