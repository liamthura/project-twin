import { cn } from "@/lib/utils";

function Textarea({ className, ref, ...props }) {
  return (
    <textarea
      ref={ref}
      data-slot="textarea"
      className={cn(
        "flex min-h-[80px] max-h-96 w-full [field-sizing:content] rounded-md border border-input bg-muted/30 px-3 py-2 text-base transition-colors placeholder:text-muted-foreground hover:bg-muted/40 focus:bg-background focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
