import { cn } from "@/lib/utils";

function Card({ className, ref, ...props }) {
  return (
    <div
      ref={ref}
      data-slot="card"
      className={cn(
        "rounded-lg border border-border bg-card text-card-foreground shadow-none",
        className,
      )}
      {...props}
    />
  );
}

function CardHeader({ className, ref, ...props }) {
  return (
    <div
      ref={ref}
      data-slot="card-header"
      className={cn("flex flex-col space-y-1.5 p-6", className)}
      {...props}
    />
  );
}

function CardTitle({ className, ref, ...props }) {
  return (
    <h3
      ref={ref}
      data-slot="card-title"
      className={cn(
        "text-lg font-semibold leading-none tracking-tight",
        className,
      )}
      {...props}
    />
  );
}

function CardDescription({ className, ref, ...props }) {
  return (
    <p
      ref={ref}
      data-slot="card-description"
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  );
}

function CardContent({ className, ref, ...props }) {
  return (
    <div
      ref={ref}
      data-slot="card-content"
      className={cn("p-6 pt-5", className)}
      {...props}
    />
  );
}

function CardFooter({ className, ref, ...props }) {
  return (
    <div
      ref={ref}
      data-slot="card-footer"
      className={cn("flex items-center p-6 pt-0", className)}
      {...props}
    />
  );
}

export { Card, CardHeader, CardFooter, CardTitle, CardDescription, CardContent };
