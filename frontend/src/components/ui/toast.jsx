import { createContext, useContext } from "react";
import { toast as sonner } from "sonner";
import { XIcon } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";

// Which toast a button sits in, so ToastAction can close its own.
const ToastIdContext = createContext(null);

function hover(el, on) {
  const list = el?.closest?.("[data-sonner-toaster]");
  if (!list || (!on && pointerOnToasts)) return;
  el.dispatchEvent(
    new MouseEvent(on ? "mouseover" : "mouseout", {
      bubbles: true,
      relatedTarget: on ? null : document.body,
    }),
  );
}

let pointerOnToasts = false;
if (typeof document !== "undefined") {
  document.addEventListener(
    "pointerover",
    (e) => {
      pointerOnToasts = Boolean(e.target?.closest?.("[data-sonner-toaster]"));
    },
    true,
  );
  document.documentElement.addEventListener("pointerleave", () => {
    pointerOnToasts = false;
  });
}

const buttonClass =
  "mygist-btn mygist-btn-secondary inline-flex h-[34px] shrink-0 items-center justify-center rounded-md px-3 text-[12.5px] font-medium leading-[1.3] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none coarse:h-11 coarse:px-4";

/** A button in a toast. Closes the toast it sits in once its own work is done. */
function ToastAction({ className, onClick, altText, children, ref, ...props }) {
  const id = useContext(ToastIdContext);
  return (
    <button
      ref={ref}
      type="button"
      data-slot="toast-action"
      aria-label={altText && altText !== children ? altText : undefined}
      className={cn(buttonClass, className)}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented || id == null) return;
        hover(e.currentTarget, false);
        sonner.dismiss(id);
      }}
      {...props}
    >
      {children}
    </button>
  );
}

/**
 * One toast, drawn by us inside Sonner's stack. Supports 8s Undo toasts with
 * visible countdown bar pausing on hover or keyboard focus.
 */
function ToastCard({ id, title, description, action, variant, duration, timed }) {
  const destructive = variant === "destructive";
  return (
    <div
      data-slot="toast-card"
      data-toast-card=""
      onFocus={(e) => hover(e.currentTarget, true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) hover(e.currentTarget, false);
      }}
      className={cn(
        "relative flex w-full flex-wrap items-center justify-between gap-x-4 gap-y-3 overflow-hidden rounded-lg border p-4 pr-10 shadow-[var(--shadow-deck)] coarse:pr-14",
        destructive
          ? "border-destructive bg-destructive text-destructive-foreground"
          : "border-border bg-card text-foreground",
      )}
    >
      <div className="grid min-w-0 flex-1 basis-44 gap-1">
        {title && <p className="text-sm font-medium">{title}</p>}
        {description && <p className="text-sm opacity-90">{description}</p>}
      </div>
      {action && (
        <ToastIdContext.Provider value={id}>
          <div className="flex shrink-0 flex-wrap gap-2">{action}</div>
        </ToastIdContext.Provider>
      )}
      <button
        type="button"
        aria-label="Close"
        data-slot="toast-close"
        onClick={(e) => {
          hover(e.currentTarget, false);
          sonner.dismiss(id);
        }}
        className={cn(
          "absolute right-2 top-2 inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring coarse:right-1 coarse:top-1 coarse:h-11 coarse:w-11",
          destructive
            ? "text-destructive-foreground/80 hover:text-destructive-foreground"
            : "text-foreground/60 hover:text-foreground",
        )}
      >
        <XIcon size={15} weight="regular" aria-hidden="true" />
      </button>
      {timed && Number.isFinite(duration) && (
        <span
          aria-hidden="true"
          data-toast-time=""
          className="absolute inset-x-0 bottom-0 h-[3px] origin-left animate-toast-time bg-primary/60"
          style={{ animationDuration: `${duration}ms` }}
        />
      )}
    </div>
  );
}

export { ToastAction, ToastCard };
