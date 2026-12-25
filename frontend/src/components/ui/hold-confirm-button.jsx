import { useCallback, useEffect, useId, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * 1.2-second Hold-to-Confirm destructive button sharing the exact 34px / 6px
 * whisper button silhouette. Fills via 1200ms linear clip-path with synced
 * inverted white text, drains in 180ms on early release, cancels immediately
 * on pointerleave / pointercancel / blur / Escape / visibilitychange, and
 * supports Space/Enter keyboard hold with an aria-live="polite" status region.
 */
function HoldConfirmButton({
  label = "Hold to revoke",
  holdingLabel,
  confirmedLabel = "Revoked",
  durationMs = 1200,
  onConfirm,
  disabled = false,
  confirmed: controlledConfirmed,
  className,
  style,
  ref,
  ...props
}) {
  const [phase, setPhase] = useState(controlledConfirmed ? "confirmed" : "idle");
  const [announcement, setAnnouncement] = useState("");
  const timerRef = useRef(null);
  const holdingRef = useRef(false);
  const hintId = useId();

  const isConfirmed =
    controlledConfirmed !== undefined ? Boolean(controlledConfirmed) : phase === "confirmed";
  const effectivePhase = isConfirmed ? "confirmed" : phase;

  const clearHoldTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const cancelHold = useCallback(
    (announceCancel = true) => {
      if (!holdingRef.current) return;
      holdingRef.current = false;
      clearHoldTimer();
      setPhase("idle");
      if (announceCancel) {
        setAnnouncement("Hold cancelled.");
      }
    },
    [clearHoldTimer],
  );

  const startHold = useCallback(() => {
    if (disabled || isConfirmed || holdingRef.current) return;
    holdingRef.current = true;
    setPhase("holding");
    setAnnouncement(`Holding to confirm. Keep holding for ${(durationMs / 1000).toFixed(1)} seconds.`);
    clearHoldTimer();
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      holdingRef.current = false;
      setPhase("confirmed");
      setAnnouncement(confirmedLabel);
      onConfirm?.();
    }, durationMs);
  }, [clearHoldTimer, confirmedLabel, disabled, durationMs, isConfirmed, onConfirm]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState !== "visible") {
        cancelHold(true);
      }
    };
    const handleWindowBlur = () => cancelHold(true);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("blur", handleWindowBlur);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("blur", handleWindowBlur);
      clearHoldTimer();
    };
  }, [cancelHold, clearHoldTimer]);

  useEffect(() => {
    if (controlledConfirmed === false && phase === "confirmed") {
      setPhase("idle");
    }
  }, [controlledConfirmed, phase]);

  const handlePointerDown = (event) => {
    if (event.button !== undefined && event.button !== 0) return;
    startHold();
  };

  const handleKeyDown = (event) => {
    if (event.key === "Escape") {
      if (holdingRef.current) {
        event.preventDefault();
        cancelHold(true);
      }
      return;
    }
    if ((event.key === " " || event.key === "Enter") && !event.repeat) {
      event.preventDefault();
      startHold();
    }
  };

  const handleKeyUp = (event) => {
    if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      cancelHold(true);
    }
  };

  const visibleText =
    effectivePhase === "confirmed"
      ? confirmedLabel
      : effectivePhase === "holding" && holdingLabel
        ? holdingLabel
        : label;

  return (
    <span className="inline-flex items-center">
      <button
        ref={ref}
        type="button"
        disabled={disabled}
        data-slot="hold-confirm-button"
        data-hold-state={effectivePhase}
        aria-describedby={hintId}
        aria-pressed={effectivePhase === "holding" || effectivePhase === "confirmed"}
        onPointerDown={handlePointerDown}
        onPointerUp={() => cancelHold(true)}
        onPointerLeave={() => cancelHold(true)}
        onPointerCancel={() => cancelHold(true)}
        onBlur={() => cancelHold(true)}
        onKeyDown={handleKeyDown}
        onKeyUp={handleKeyUp}
        style={{ "--hold-duration": `${durationMs}ms`, ...style }}
        className={cn(
          "mygist-btn mygist-btn-hold inline-flex h-[34px] items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-3 text-[13px] font-medium leading-[1.3] max-md:h-11 max-md:min-h-[44px] max-md:px-3.5 max-md:text-sm coarse:min-h-11",
          className,
        )}
        {...props}
      >
        <span data-slot="hold-confirm-base" className="inline-flex items-center gap-1.5">
          {visibleText}
        </span>
        <span
          data-slot="hold-confirm-fill"
          className="mygist-btn-hold-fill"
          aria-hidden="true"
        >
          {visibleText}
        </span>
      </button>
      <span id={hintId} className="sr-only">
        Press and hold pointer, Space, or Enter for {(durationMs / 1000).toFixed(1)} seconds to confirm. Press Escape or release early to cancel.
      </span>
      <span role="status" aria-live="polite" className="sr-only">
        {announcement}
      </span>
    </span>
  );
}

export { HoldConfirmButton };
