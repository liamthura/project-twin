import { Fragment } from "react";
import {
  CaretDownIcon,
  CaretRightIcon,
  SlidersHorizontalIcon,
} from "@phosphor-icons/react";

import { Badge } from "@/components/ui/badge";
import { FOCUS_RING } from "@/components/controls";
import { outline } from "@/renderers/paths";
import { REVIEW_ICON, packIcon, packIconName } from "./packIcons";

/** Sub-item row height, in px. The marker's travel is computed from it, so the
 *  two cannot drift: change `h-8` below and change this. */
const BAND_ROW_PX = 32;

const ITEM_CLASS =
  "mygist-nav-item flex h-9 w-full items-center gap-2 rounded-md px-3 text-left text-sm " +
  `transition-colors duration-fast ease-standard ${FOCUS_RING}`;

export function Rail({
  packs = [],
  activeSection,
  activeBand,
  pendingCount = 0,
  onNavigate,
}) {
  const activePack = packs.find((p) => p.key === activeSection);
  const bandsByPack = new Map(packs.map((p) => [p.key, outline(p)]));
  const bands = activePack ? bandsByPack.get(activePack.key) : [];
  const activeIndex = bands.findIndex((b) => b.id === activeBand);

  const sectionItem = (key, title, Icon, extra, accentVar) => {
    const isActive = activeSection === key;
    const hasBands = (bandsByPack.get(key) || []).length > 0;
    return (
      <li key={key}>
        <button
          type="button"
          onClick={() => onNavigate(key, null)}
          aria-current={isActive ? "page" : undefined}
          style={accentVar ? { "--nav-accent": `var(${accentVar})` } : undefined}
          className={`${ITEM_CLASS} ${
            isActive ? "font-medium text-foreground" : "text-muted-foreground"
          }`}
        >
          <span data-caret-slot aria-hidden="true" className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
            {hasBands &&
              (isActive ? (
                <CaretDownIcon size={14} weight="regular" data-caret="down" />
              ) : (
                <CaretRightIcon size={14} weight="regular" data-caret="right" />
              ))}
          </span>
          <Icon
            size={16}
            weight="regular"
            data-pack-icon={packIconName(key)}
            className="h-4 w-4 shrink-0"
            style={accentVar && isActive ? { color: `var(${accentVar})` } : undefined}
            aria-hidden="true"
          />
          <span className="truncate">{title}</span>
          {extra}
        </button>
      </li>
    );
  };

  return (
    <nav
      aria-label="Sections"
      data-guide="sections"
      className="sticky top-[60px] hidden w-60 shrink-0 self-start md:block"
    >
      <ul className="space-y-0.5">
        {sectionItem(
          "review",
          "Review",
          REVIEW_ICON,
          pendingCount > 0 ? (
            <Badge
              variant="secondary"
              aria-label={`${pendingCount} waiting`}
              className="ml-auto shrink-0 px-1.5 tabular-nums"
            >
              {pendingCount}
            </Badge>
          ) : null,
          "--nav-icon-clay",
        )}
      </ul>
      <hr className="my-2 border-border" />
      <ul className="space-y-0.5">
        {packs.map((p) => (
          <Fragment key={p.key}>
            {sectionItem(p.key, p.title, packIcon(p.key), null, "--nav-icon-cobalt")}
            {p.key === activeSection && bands.length > 0 && (
              <li key={`${p.key}:bands`}>
                <div className="relative ml-6 border-l border-border pl-3">
                  {activeIndex >= 0 && (
                    <span
                      data-spy-marker
                      aria-hidden="true"
                      className="absolute -left-px top-0 h-8 w-0.5 bg-primary transition-transform duration-medium ease-standard"
                      style={{ transform: `translateY(${activeIndex * BAND_ROW_PX}px)` }}
                    />
                  )}
                  <ul>
                    {bands.map((band) => (
                      <li key={band.id}>
                        <button
                          type="button"
                          onClick={() => onNavigate(p.key, band.id)}
                          aria-current={band.id === activeBand ? "true" : undefined}
                          className={`flex h-8 w-full items-center rounded-md px-2 text-left text-[13px] transition-colors duration-fast ease-standard hover:bg-muted/60 ${FOCUS_RING} ${
                            band.id === activeBand
                              ? "font-medium text-foreground"
                              : "text-muted-foreground"
                          }`}
                        >
                          <span className="truncate">{band.label}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              </li>
            )}
          </Fragment>
        ))}
      </ul>

      <button
        type="button"
        onClick={() => onNavigate("settings", "sections")}
        className={`mt-3 flex h-8 w-full items-center gap-2 rounded-md px-3 text-left text-[13px] text-muted-foreground transition-colors duration-fast ease-standard hover:bg-muted/60 hover:text-foreground ${FOCUS_RING}`}
      >
        <SlidersHorizontalIcon size={14} weight="regular" className="shrink-0" aria-hidden="true" />
        Manage sections
      </button>
    </nav>
  );
}
