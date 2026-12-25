import { cn } from "@/lib/utils";

function Input({ className, type, ref, ...props }) {
  return (
    <input
      ref={ref}
      type={type}
      data-slot="input"
      className={cn(
        "flex h-10 w-full rounded-md border border-input bg-muted/30 px-3 py-2 text-base transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground hover:bg-muted/40 focus:bg-background focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 sm:text-sm coarse:min-h-11",
        "aria-[invalid=true]:border-destructive aria-[invalid=true]:focus-visible:outline-destructive",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
