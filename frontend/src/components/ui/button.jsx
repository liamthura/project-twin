import { Slot } from "radix-ui";
import { cva } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "mygist-btn inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md text-[13px] font-medium leading-[1.3] select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none max-md:min-h-[44px] max-md:text-sm coarse:min-h-11 coarse:min-w-11 [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "mygist-btn-primary",
        destructive: "mygist-btn-destructive",
        "danger-outline": "mygist-btn-danger-outline",
        sso: "border border-transparent bg-sso text-sso-foreground hover:bg-sso/90",
        outline: "mygist-btn-secondary",
        secondary: "mygist-btn-secondary",
        ghost: "mygist-btn-ghost",
        inverse: "mygist-btn-inverse",
        link: "border-transparent bg-transparent text-link shadow-none underline-offset-4 hover:underline active:translate-y-0 max-md:h-auto max-md:min-h-0 max-md:text-[13px]",
      },
      size: {
        default: "h-[34px] px-3 max-md:h-11 max-md:px-3.5",
        sm: "h-[34px] px-2.5 text-[12.5px] max-md:h-11 max-md:px-3.5 max-md:text-sm",
        xs: "h-[26px] px-2 text-xs max-md:h-11 max-md:px-3 max-md:text-[13px]",
        lg: "h-10 px-5 text-sm max-md:h-11",
        icon: "h-[34px] w-[34px] p-0 max-md:h-11 max-md:w-11",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

const SHEEN_VARIANTS = new Set([undefined, "default", "secondary", "outline"]);

function Button({
  className,
  variant,
  size,
  asChild = false,
  children,
  ref,
  ...props
}) {
  const classes = cn(buttonVariants({ variant, size, className }));

  if (asChild) {
    return (
      <Slot.Root
        ref={ref}
        data-slot="button"
        data-variant={variant ?? "default"}
        data-size={size ?? "default"}
        className={classes}
        {...props}
      >
        {children}
      </Slot.Root>
    );
  }

  const hasSheen = SHEEN_VARIANTS.has(variant);

  return (
    <button
      ref={ref}
      data-slot="button"
      data-variant={variant ?? "default"}
      data-size={size ?? "default"}
      className={classes}
      {...props}
    >
      {hasSheen && <span className="mygist-btn__bg" aria-hidden="true" />}
      {children}
    </button>
  );
}

export { Button, buttonVariants };
