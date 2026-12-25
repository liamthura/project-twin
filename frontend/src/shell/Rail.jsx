import { Fragment, useState } from "react";
import {
  CaretDownIcon,
  CaretRightIcon,
  SlidersHorizontalIcon,
} from "@phosphor-icons/react";

import { FOCUS_RING } from "@/components/controls";
import { outline } from "@/renderers/paths";
import {
  ASSISTANTS_ICON,
  HISTORY_ICON,
  OVERVIEW_ICON,
  PORTABILITY_ICON,
  REVIEW_ICON,
  SETTINGS_ICON,
  TRUST_ICON,
  packIcon,
  packIconName,
} from "./packIcons";

/** Sub-item row height, in px. The marker's travel is computed from it, so the
 *  two cannot drift: change `h-8` below and change this. */
const BAND_ROW_PX = 32;

const ITEM_CLASS =
  "mygist-nav-item flex h-9 w-full items-center gap-2 rounded-md px-2.5 text-left text-[13.5px] leading-[1.3] " +
  `transition-colors duration-fast ease-standard ${FOCUS_RING}`;

const PILLAR_LABEL_CLASS =
  "px-2.5 pb-1.5 text-[11px] font-medium leading-[1.3] tracking-[0.04em] uppercase text-muted-foreground";

export function Rail({
  packs = [],
  activeSection,
  activeBand,
  pendingCount = 0,
  quarantinedCount = 0,
  assistantCount = 0,
  sectionCounts = {},
  onNavigate,
}) {
  const [personaExpanded, setPersonaExpanded] = useState(true);

  const activePack = packs.find((p) => p.key === activeSection);
  const bandsByPack = new Map(packs.map((p) => [p.key, outline(p)]));
  const bands = activePack ? bandsByPack.get(activePack.key) : [];
  const activeIndex = bands.findIndex((b) => b.id === activeBand);

  const navItem = ({
    key,
    band = null,
    title,
    Icon,
    iconName,
    extra = null,
    accentVar = "--nav-icon-cobalt",
    isActive,
    hasBands = false,
  }) => (
    <li key={band ? `${key}:${band}` : key}>
      <button
        type="button"
        onClick={() => onNavigate(key, band)}
        aria-current={isActive ? "page" : undefined}
        style={{ "--nav-accent": `var(${accentVar})` }}
        className={`${ITEM_CLASS} ${
          isActive ? "font-medium text-foreground" : "text-muted-foreground"
        }`}
      >
        <span
          data-caret-slot
          aria-hidden="true"
          className="flex h-3.5 w-3.5 shrink-0 items-center justify-center"
        >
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
          data-pack-icon={iconName || packIconName(key)}
          className="h-4 w-4 shrink-0"
          style={isActive ? { color: `var(${accentVar})` } : undefined}
          aria-hidden="true"
        />
        <span className="min-w-0 flex-1 truncate">{title}</span>
        {extra}
      </button>
    </li>
  );

  const reviewBadges =
    pendingCount > 0 || quarantinedCount > 0 ? (
      <span className="ml-auto flex shrink-0 items-center gap-1.5">
        {pendingCount > 0 && (
          <span
            aria-label={`${pendingCount} waiting`}
            className="font-mono text-[12px] font-medium leading-[1.3] text-muted-foreground tabular-nums"
          >
            {pendingCount}
          </span>
        )}
        {quarantinedCount > 0 && (
          <span
            data-slot="rail-quarantine-tag"
            aria-label={`${quarantinedCount} quarantined`}
            className="inline-flex h-[19px] items-center rounded-sm border border-destructive-border bg-destructive-tint px-1.5 font-mono text-[11px] font-semibold leading-[1.3] text-destructive-ink tabular-nums"
          >
            !{quarantinedCount}
          </span>
        )}
      </span>
    ) : null;

  return (
    <nav
      aria-label="Sections"
      data-guide="sections"
      data-slot="sidebar"
      className="sticky top-[60px] hidden w-60 shrink-0 self-start md:block"
    >
      {/* Pillar 1: Workspace */}
      <div>
        <p className={PILLAR_LABEL_CLASS}>Workspace</p>
        <ul className="space-y-0.5">
          {navItem({
            key: "overview",
            title: "Overview",
            Icon: OVERVIEW_ICON,
            iconName: "squares-four",
            accentVar: "--nav-icon-cobalt",
            isActive: activeSection === "overview",
          })}
          {navItem({
            key: "review",
            title: "Review",
            Icon: REVIEW_ICON,
            iconName: "tray",
            extra: reviewBadges,
            accentVar: "--nav-icon-clay",
            isActive: activeSection === "review",
          })}
          {navItem({
            key: "history",
            title: "Time Machine",
            Icon: HISTORY_ICON,
            iconName: "clock-counter-clockwise",
            accentVar: "--nav-icon-cobalt",
            isActive: activeSection === "history",
          })}
        </ul>
      </div>

      <hr className="my-3 border-border" />

      {/* Pillar 2: Persona (collapsible manifest-driven sections) */}
      <div>
        <button
          type="button"
          onClick={() => setPersonaExpanded((v) => !v)}
          aria-expanded={personaExpanded}
          data-slot="rail-persona-toggle"
          className={`mb-1 flex w-full items-center justify-between rounded-md px-2.5 py-1 text-[11px] font-medium leading-[1.3] tracking-[0.04em] uppercase text-muted-foreground transition-colors hover:text-foreground ${FOCUS_RING}`}
        >
          <span>Persona</span>
          {personaExpanded ? (
            <CaretDownIcon size={12} weight="regular" aria-hidden="true" />
          ) : (
            <CaretRightIcon size={12} weight="regular" aria-hidden="true" />
          )}
        </button>

        {personaExpanded && (
          <>
            <ul className="space-y-0.5">
              {packs.map((p) => {
                const count = sectionCounts[p.key];
                const isActive = activeSection === p.key;
                const hasBands = (bandsByPack.get(p.key) || []).length > 0;
                return (
                  <Fragment key={p.key}>
                    {navItem({
                      key: p.key,
                      title: p.title,
                      Icon: packIcon(p.key),
                      iconName: packIconName(p.key),
                      accentVar: "--nav-icon-cobalt",
                      isActive,
                      hasBands,
                      extra:
                        typeof count === "number" && count > 0 ? (
                          <span className="ml-auto shrink-0 font-mono text-[12px] leading-[1.3] text-muted-foreground tabular-nums">
                            {count}
                          </span>
                        ) : null,
                    })}
                    {isActive && bands.length > 0 && (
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
                );
              })}
            </ul>

            <button
              type="button"
              onClick={() => onNavigate("settings", "sections")}
              className={`mt-1.5 flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-[12.5px] leading-[1.3] text-muted-foreground transition-colors duration-fast ease-standard hover:bg-muted/60 hover:text-foreground ${FOCUS_RING}`}
            >
              <span className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <SlidersHorizontalIcon size={14} weight="regular" className="shrink-0" aria-hidden="true" />
              <span>Manage sections</span>
            </button>
          </>
        )}
      </div>

      <hr className="my-3 border-border" />

      {/* Pillar 3: MCP Control */}
      <div>
        <p className={PILLAR_LABEL_CLASS}>MCP Control</p>
        <ul className="space-y-0.5">
          {navItem({
            key: "mcp",
            band: "assistants",
            title: "Assistants",
            Icon: ASSISTANTS_ICON,
            iconName: "arrows-left-right",
            accentVar: "--nav-icon-cobalt",
            isActive: activeSection === "mcp" && (!activeBand || activeBand === "assistants"),
            extra:
              assistantCount > 0 ? (
                <span className="ml-auto shrink-0 font-mono text-[12px] leading-[1.3] text-muted-foreground tabular-nums">
                  {assistantCount}
                </span>
              ) : null,
          })}
          {navItem({
            key: "mcp",
            band: "portability",
            title: "Skills & Cards",
            Icon: PORTABILITY_ICON,
            iconName: "identification-card",
            accentVar: "--nav-icon-cobalt",
            isActive: activeSection === "mcp" && activeBand === "portability",
          })}
          {navItem({
            key: "mcp",
            band: "trust",
            title: "Trust & Privacy",
            Icon: TRUST_ICON,
            iconName: "shield-check",
            accentVar: "--nav-icon-verdigris",
            isActive: activeSection === "mcp" && activeBand === "trust",
          })}
        </ul>
      </div>

      <hr className="my-3 border-border" />

      {/* Footer: Settings */}
      <ul className="space-y-0.5">
        {navItem({
          key: "settings",
          band: "account",
          title: "Settings",
          Icon: SETTINGS_ICON,
          iconName: "gear",
          accentVar: "--nav-icon-cobalt",
          isActive: activeSection === "settings",
        })}
      </ul>
    </nav>
  );
}
