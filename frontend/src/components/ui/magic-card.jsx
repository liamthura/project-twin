import { useCallback, useEffect } from "react";
import { motion, useMotionTemplate, useMotionValue, useReducedMotion } from "motion/react";

import { cn } from "@/lib/utils";

const SPOTLIGHT_SIZE = 200;

export function MagicCard({ children, className }) {
  const reduced = useReducedMotion();

  const mouseX = useMotionValue(-SPOTLIGHT_SIZE);
  const mouseY = useMotionValue(-SPOTLIGHT_SIZE);

  const reset = useCallback(() => {
    mouseX.set(-SPOTLIGHT_SIZE);
    mouseY.set(-SPOTLIGHT_SIZE);
  }, [mouseX, mouseY]);

  const handlePointerMove = useCallback(
    (e) => {
      const rect = e.currentTarget.getBoundingClientRect();
      mouseX.set(e.clientX - rect.left);
      mouseY.set(e.clientY - rect.top);
    },
    [mouseX, mouseY],
  );

  useEffect(() => {
    const clear = () => reset();
    const handleVisibilityChange = () => {
      if (document.visibilityState !== "visible") {
        clear();
      }
    };
    window.addEventListener("blur", clear);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.removeEventListener("blur", clear);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [reset]);

  const border = useMotionTemplate`
    linear-gradient(var(--background) 0 0) padding-box,
    radial-gradient(${SPOTLIGHT_SIZE}px circle at ${mouseX}px ${mouseY}px,
      color-mix(in srgb, var(--primary) 50%, transparent),
      var(--border) 100%
    ) border-box
  `;

  const spotlight = useMotionTemplate`
    radial-gradient(${SPOTLIGHT_SIZE}px circle at ${mouseX}px ${mouseY}px,
      color-mix(in srgb, var(--muted-foreground) 12%, transparent),
      transparent 100%
    )
  `;

  if (reduced) {
    return (
      <div
        data-slot="magic-card"
        className={cn("relative overflow-hidden rounded-lg border border-border", className)}
      >
        {children}
      </div>
    );
  }

  return (
    <motion.div
      data-slot="magic-card"
      className={cn(
        "group relative isolate overflow-hidden rounded-lg border border-transparent",
        className,
      )}
      onPointerMove={handlePointerMove}
      onPointerLeave={reset}
      style={{ background: border }}
    >
      <div className="absolute inset-px z-20 rounded-[inherit] bg-background" />
      <motion.div
        className="pointer-events-none absolute inset-px z-30 rounded-[inherit] opacity-0 transition-opacity duration-200 group-hover:opacity-100"
        style={{ background: spotlight }}
      />
      <div className="relative z-40">{children}</div>
    </motion.div>
  );
}
