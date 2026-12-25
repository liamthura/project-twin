import { cn } from "@/lib/utils";

/**
 * Interior-framed 5px concentric mat panel (17px outer / 12px inner in Soft mode,
 * 0px / 0px in Sharp mode) using semantic CSS tokens.
 */
function MatPanel({
  children,
  className,
  stageClassName,
  as: Comp = "div",
  ref,
  ...props
}) {
  return (
    <Comp
      ref={ref}
      data-slot="mat-panel"
      className={cn("mygist-mat-frame", className)}
      {...props}
    >
      <div
        data-slot="mat-panel-stage"
        className={cn("mygist-mat-stage", stageClassName)}
      >
        {children}
      </div>
    </Comp>
  );
}

export { MatPanel };
