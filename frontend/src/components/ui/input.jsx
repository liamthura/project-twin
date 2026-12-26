import { cn } from "@/lib/utils";

function Input({ className, type, ref, ...props }) {
  return (
    <input
      ref={ref}
      type={type}
      data-slot="input"
      className={cn(
        "mygist-field flex w-full min-w-0 items-center text-base file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-field-placeholder",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
