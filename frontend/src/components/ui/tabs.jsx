import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { Tabs as TabsPrimitive } from "radix-ui";
import { cn } from "@/lib/utils";

function Tabs({ className, ...props }) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      className={cn(className)}
      {...props}
    />
  );
}

function TabsList({ className, indicator = false, onKeyDown, ref, children, ...props }) {
  const listRef = useRef(null);
  const [box, setBox] = useState(null);
  const [instant, setInstant] = useState(false);
  const resetTimer = useRef(null);

  const setListRef = useCallback((node) => {
    listRef.current = node;
    if (typeof ref === "function") ref(node);
    else if (ref) ref.current = node;
  }, [ref]);

  useLayoutEffect(() => {
    if (!indicator || !listRef.current) return undefined;
    const list = listRef.current;
    const measure = () => {
      const active = list.querySelector('[role="tab"][data-state="active"]');
      if (!active) return;
      setBox((prev) => {
        const next = { left: active.offsetLeft, width: active.offsetWidth };
        if (prev && prev.left === next.left && prev.width === next.width) return prev;
        return next;
      });
    };
    measure();
    const mo = new MutationObserver(measure);
    mo.observe(list, { subtree: true, attributes: true, attributeFilter: ["data-state"] });
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(list);
    window.addEventListener("resize", measure);
    return () => {
      mo.disconnect();
      ro?.disconnect();
      window.removeEventListener("resize", measure);
      if (resetTimer.current) clearTimeout(resetTimer.current);
    };
  }, [indicator]);

  return (
    <TabsPrimitive.List
      ref={setListRef}
      data-slot="tabs-list"
      data-sliding-indicator={indicator ? "true" : undefined}
      className={cn(
        indicator
          ? "relative inline-flex h-auto w-full flex-nowrap items-center justify-start gap-1 overflow-x-auto border-b border-border rounded-none bg-transparent p-0 text-muted-foreground scrollbar-none"
          : "inline-flex h-auto flex-wrap items-center justify-start gap-2 bg-transparent p-0 text-muted-foreground",
        className,
      )}
      onKeyDown={(e) => {
        if (indicator && ["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) {
          setInstant(true);
          if (resetTimer.current) clearTimeout(resetTimer.current);
          resetTimer.current = setTimeout(() => setInstant(false), 260);
        }
        onKeyDown?.(e);
      }}
      {...props}
    >
      {children}
      {indicator && box && (
        <span
          data-slot="tab-indicator"
          aria-hidden="true"
          className="pointer-events-none absolute bottom-[-1px] left-0 h-[2px] bg-primary"
          style={{
            width: `${box.width}px`,
            transform: `translateX(${box.left}px)`,
            transition: instant ? "none" : "transform 250ms var(--ease-out-quint)",
          }}
        />
      )}
    </TabsPrimitive.List>
  );
}

function TabsTrigger({ className, ref, ...props }) {
  return (
    <TabsPrimitive.Trigger
      ref={ref}
      data-slot="tabs-trigger"
      className={cn(
        "inline-flex h-[34px] items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-3 text-[13px] font-medium leading-[1.3] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 data-[state=active]:bg-accent data-[state=active]:text-accent-foreground max-md:min-h-[44px] coarse:min-h-11",
        className,
      )}
      {...props}
    />
  );
}

function TabsContent({ className, ref, ...props }) {
  return (
    <TabsPrimitive.Content
      ref={ref}
      data-slot="tabs-content"
      className={cn(
        "mt-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        className,
      )}
      {...props}
    />
  );
}

export { Tabs, TabsList, TabsTrigger, TabsContent };
