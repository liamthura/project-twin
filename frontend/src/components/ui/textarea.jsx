import { cn } from "@/lib/utils";

function Textarea({ className, ref, ...props }) {
  return (
    <textarea
      ref={ref}
      data-slot="textarea"
      className={cn(
        "mygist-textarea flex max-h-96 w-full min-w-0 [field-sizing:content] text-base placeholder:text-field-placeholder",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
