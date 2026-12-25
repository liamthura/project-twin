import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Select as SelectPrimitive } from "radix-ui";
import { CaretDownIcon, CaretUpIcon, CheckIcon } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";

function Select({ ...props }) {
  return <SelectPrimitive.Root data-slot="select" {...props} />;
}

function SelectGroup({ ...props }) {
  return <SelectPrimitive.Group data-slot="select-group" {...props} />;
}

function SelectValue({ ...props }) {
  return <SelectPrimitive.Value data-slot="select-value" {...props} />;
}

function SelectTrigger({ className, children, ref, ...props }) {
  return (
    <SelectPrimitive.Trigger
      ref={ref}
      data-slot="select-trigger"
      className={cn(
        "mygist-select-trigger flex h-[34px] w-full items-center justify-between gap-2 rounded-md px-3 text-[13px] font-medium leading-[1.3] placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-100 max-md:h-11 max-md:min-h-[44px] max-md:text-sm coarse:min-h-11 [&>span]:line-clamp-1",
        className,
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon asChild>
        <CaretDownIcon
          size={14}
          weight="regular"
          className="shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

function SelectScrollUpButton({ className, ref, ...props }) {
  return (
    <SelectPrimitive.ScrollUpButton
      ref={ref}
      data-slot="select-scroll-up-button"
      className={cn("flex cursor-default items-center justify-center py-1", className)}
      {...props}
    >
      <CaretUpIcon size={14} weight="regular" aria-hidden="true" />
    </SelectPrimitive.ScrollUpButton>
  );
}

function SelectScrollDownButton({ className, ref, ...props }) {
  return (
    <SelectPrimitive.ScrollDownButton
      ref={ref}
      data-slot="select-scroll-down-button"
      className={cn("flex cursor-default items-center justify-center py-1", className)}
      {...props}
    >
      <CaretDownIcon size={14} weight="regular" aria-hidden="true" />
    </SelectPrimitive.ScrollDownButton>
  );
}

function SelectContent({ className, children, position = "popper", ref, ...props }) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content
        ref={ref}
        data-slot="select-content"
        className={cn(
          "mygist-select-menu relative z-50 max-h-96 min-w-[8rem] overflow-hidden text-popover-foreground",
          position === "popper" &&
            "data-[side=bottom]:translate-y-1 data-[side=left]:-translate-x-1 data-[side=right]:translate-x-1 data-[side=top]:-translate-y-1",
          className,
        )}
        position={position}
        {...props}
      >
        <SelectScrollUpButton />
        <SelectPrimitive.Viewport
          className={cn(
            "p-1",
            position === "popper" &&
              "h-[var(--radix-select-trigger-height)] w-full min-w-[var(--radix-select-trigger-width)]",
          )}
        >
          {children}
        </SelectPrimitive.Viewport>
        <SelectScrollDownButton />
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  );
}

function SelectLabel({ className, ref, ...props }) {
  return (
    <SelectPrimitive.Label
      ref={ref}
      data-slot="select-label"
      className={cn("py-1.5 pl-8 pr-2 text-xs font-semibold text-muted-foreground", className)}
      {...props}
    />
  );
}

function SelectItem({ className, children, description, ref, ...props }) {
  return (
    <SelectPrimitive.Item
      ref={ref}
      data-slot="select-item"
      className={cn(
        "relative flex w-full cursor-default select-none flex-col justify-center rounded-md py-1.5 pl-8 pr-2.5 text-[13px] leading-[1.3] outline-none focus:bg-secondary focus:text-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
        className,
      )}
      {...props}
    >
      <span className="absolute left-2 top-2 flex h-3.5 w-3.5 items-center justify-center text-primary">
        <SelectPrimitive.ItemIndicator>
          <CheckIcon size={14} weight="regular" aria-hidden="true" />
        </SelectPrimitive.ItemIndicator>
      </span>
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
      {description && (
        <span className="mt-0.5 text-[11.5px] leading-[1.35] font-normal text-muted-foreground">
          {description}
        </span>
      )}
    </SelectPrimitive.Item>
  );
}

function SelectSeparator({ className, ref, ...props }) {
  return (
    <SelectPrimitive.Separator
      ref={ref}
      data-slot="select-separator"
      className={cn("-mx-1 my-1 h-px bg-border", className)}
      {...props}
    />
  );
}

/**
 * Custom aligned-select dropdown (8aab5cc): 34px tonal trigger, 8px floating
 * menu, 70ms open / 0ms instant close, option title + 1-line helper subtitle +
 * active checkmark, full keyboard navigation (Enter/Space/Arrows/Home/End/Esc)
 * and click-outside dismissal.
 */
function AlignedSelect({
  options = [],
  value,
  onValueChange,
  placeholder = "Select…",
  align = "end",
  disabled = false,
  id,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  className,
  menuClassName,
  ref,
}) {
  const [open, setOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const optionRefs = useRef([]);
  const generatedId = useId();
  const listboxId = `${id || generatedId}-listbox`;

  const selectedIndex = options.findIndex((opt) => opt.value === value);
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : null;

  const findNextEnabled = useCallback(
    (start, step) => {
      if (!options.length) return -1;
      for (let i = 0; i < options.length; i += 1) {
        const idx = (start + step * i + options.length) % options.length;
        if (!options[idx]?.disabled) return idx;
      }
      return -1;
    },
    [options],
  );

  const openMenu = useCallback(
    (initialIndex) => {
      if (disabled) return;
      const fallback =
        selectedIndex >= 0 && !options[selectedIndex]?.disabled
          ? selectedIndex
          : findNextEnabled(0, 1);
      const next =
        typeof initialIndex === "number" && initialIndex >= 0 ? initialIndex : fallback;
      setHighlightedIndex(next);
      setOpen(true);
    },
    [disabled, findNextEnabled, options, selectedIndex],
  );

  const closeMenu = useCallback((returnFocus = false) => {
    setOpen(false);
    if (returnFocus) {
      triggerRef.current?.focus();
    }
  }, []);

  const commitSelection = useCallback(
    (opt) => {
      if (!opt || opt.disabled) return;
      onValueChange?.(opt.value);
      closeMenu(true);
    },
    [closeMenu, onValueChange],
  );

  useEffect(() => {
    if (!open) return undefined;
    const handlePointerDown = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) {
        closeMenu(false);
      }
    };
    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeMenu(true);
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, closeMenu]);

  useEffect(() => {
    if (open && highlightedIndex >= 0) {
      optionRefs.current[highlightedIndex]?.focus();
    }
  }, [open, highlightedIndex]);

  const handleTriggerKeyDown = (event) => {
    if (disabled) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      openMenu(
        selectedIndex >= 0 ? findNextEnabled(selectedIndex, 1) : findNextEnabled(0, 1),
      );
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      openMenu(
        selectedIndex >= 0
          ? findNextEnabled(selectedIndex, -1)
          : findNextEnabled(options.length - 1, -1),
      );
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (open) closeMenu(true);
      else openMenu();
    }
  };

  const handleListKeyDown = (event) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setHighlightedIndex((prev) => findNextEnabled((prev < 0 ? 0 : prev) + 1, 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setHighlightedIndex((prev) =>
        findNextEnabled((prev < 0 ? options.length : prev) - 1, -1),
      );
    } else if (event.key === "Home") {
      event.preventDefault();
      setHighlightedIndex(findNextEnabled(0, 1));
    } else if (event.key === "End") {
      event.preventDefault();
      setHighlightedIndex(findNextEnabled(options.length - 1, -1));
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (highlightedIndex >= 0) {
        commitSelection(options[highlightedIndex]);
      }
    } else if (event.key === "Tab") {
      closeMenu(false);
    }
  };

  const setCombinedTriggerRef = (node) => {
    triggerRef.current = node;
    if (typeof ref === "function") ref(node);
    else if (ref) ref.current = node;
  };

  return (
    <div
      ref={rootRef}
      data-slot="aligned-select"
      data-state={open ? "open" : "closed"}
      className={cn("relative inline-block", className)}
    >
      <button
        ref={setCombinedTriggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        disabled={disabled}
        data-slot="aligned-select-trigger"
        data-state={open ? "open" : "closed"}
        onClick={() => (open ? closeMenu(false) : openMenu())}
        onKeyDown={handleTriggerKeyDown}
        className={cn(
          "mygist-select-trigger inline-flex h-[34px] min-w-[184px] items-center justify-between gap-2.5 rounded-md px-3 text-[12.5px] font-medium leading-[1.3] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-100 disabled:bg-[var(--btn-disabled-bg)] disabled:text-[var(--btn-disabled-fg)] disabled:shadow-none max-md:h-11 max-md:min-h-[44px] max-md:text-sm coarse:min-h-11",
        )}
      >
        <span className={cn("truncate", !selectedOption && "text-muted-foreground")}>
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <CaretDownIcon
          size={14}
          weight="regular"
          className="shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
      </button>

      {open && (
        <div
          id={listboxId}
          role="listbox"
          aria-label={ariaLabel}
          data-slot="aligned-select-menu"
          data-state="open"
          onKeyDown={handleListKeyDown}
          className={cn(
            "mygist-select-menu absolute top-[calc(100%+8px)] z-50 min-w-[min(272px,calc(100vw-2.5rem))] max-w-[calc(100vw-2rem)] p-1",
            align === "start" ? "left-0" : "right-0",
            menuClassName,
          )}
        >
          {options.map((opt, idx) => {
            const isSelected = opt.value === value;
            const isHighlighted = idx === highlightedIndex;
            return (
              <button
                key={opt.value}
                ref={(el) => {
                  optionRefs.current[idx] = el;
                }}
                type="button"
                role="option"
                aria-selected={isSelected}
                aria-disabled={opt.disabled || undefined}
                disabled={opt.disabled}
                tabIndex={isHighlighted ? 0 : -1}
                data-slot="aligned-select-option"
                data-highlighted={isHighlighted ? "true" : undefined}
                onMouseEnter={() => {
                  if (!opt.disabled) setHighlightedIndex(idx);
                }}
                onClick={() => commitSelection(opt)}
                className={cn(
                  "flex w-full flex-col gap-0.5 rounded-md px-2.5 py-2 text-left text-foreground outline-none transition-colors duration-[60ms] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50",
                  isHighlighted ? "bg-secondary" : "bg-transparent",
                )}
              >
                <span className="flex w-full items-center justify-between gap-2.5 text-[12.5px] font-medium leading-[1.3]">
                  <span>{opt.label}</span>
                  <CheckIcon
                    size={14}
                    weight="regular"
                    aria-hidden="true"
                    className={cn(
                      "shrink-0 text-primary transition-opacity",
                      isSelected ? "opacity-100" : "opacity-0",
                    )}
                  />
                </span>
                {opt.description && (
                  <span className="text-[11.5px] font-normal leading-[1.35] text-muted-foreground">
                    {opt.description}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export {
  Select,
  SelectGroup,
  SelectValue,
  SelectTrigger,
  SelectContent,
  SelectLabel,
  SelectItem,
  SelectSeparator,
  SelectScrollUpButton,
  SelectScrollDownButton,
  AlignedSelect,
};
