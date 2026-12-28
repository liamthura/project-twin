import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  CaretDownIcon,
  CaretRightIcon,
  SidebarSimpleIcon,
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

const STORAGE_KEY = "mygist.sidebar.collapsed";

const ITEM_CLASS =
  "mygist-nav-item flex h-9 w-full items-center gap-2 rounded-md px-2.5 text-left text-[13.5px] leading-[1.3] " +
  `transition-colors duration-fast ease-standard ${FOCUS_RING}`;

function readCollapsed() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored === "true" || stored === "1";
  } catch {
    return false;
  }
}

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
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [tooltip, setTooltip] = useState(null);
  const tooltipTimerRef = useRef(null);

  const activePack = packs.find((p) => p.key === activeSection);
  const bandsByPack = new Map(packs.map((p) => [p.key, outline(p)]));
  const bands = activePack ? bandsByPack.get(activePack.key) : [];
  const activeIndex = bands.findIndex((b) => b.id === activeBand);

  const hideTooltip = useCallback(() => {
    clearTimeout(tooltipTimerRef.current);
    tooltipTimerRef.current = null;
    setTooltip(null);
  }, []);

  const toggleCollapsed = useCallback(() => {
    hideTooltip();
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(STORAGE_KEY, next ? "true" : "false");
      } catch {
        // Storage may be unavailable (private mode / quota); collapse still works.
      }
      return next;
    });
  }, [hideTooltip]);

  // `[` toggles the desktop sidebar, except while typing in a form field.
  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key !== "[" || event.metaKey || event.ctrlKey || event.altKey) return;
      const el = event.target;
      const tag = (el?.tagName || "").toLowerCase();
      const editable =
        el?.isContentEditable ||
        (typeof el?.closest === "function" && el.closest('[contenteditable="true"]'));
      if (tag === "input" || tag === "textarea" || tag === "select" || editable) {
        return;
      }
      event.preventDefault();
      toggleCollapsed();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [toggleCollapsed]);

  useEffect(() => {
    if (!tooltip) return undefined;
    const onKeyDown = (event) => {
      if (event.key === "Escape") hideTooltip();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [tooltip, hideTooltip]);

  useEffect(
    () => () => {
      clearTimeout(tooltipTimerRef.current);
    },
    [],
  );

  const showTooltip = useCallback(
    (el, immediate = false) => {
      if (!el) return;
      const isToggle = el.getAttribute("data-slot") === "sidebar-toggle";
      if (!collapsed && !isToggle) return;
      const label = el.getAttribute("data-tooltip");
      if (!label) return;
      const open = () => {
        const rect = el.getBoundingClientRect();
        setTooltip({
          targetId: el.getAttribute("data-tooltip-id"),
          label,
          meta: el.getAttribute("data-tooltip-meta") || "",
          kbd: el.getAttribute("data-tooltip-kbd") || "",
          left: Math.round(rect.right + 10),
          top: Math.round(rect.top + rect.height / 2 - 15),
        });
      };
      clearTimeout(tooltipTimerRef.current);
      if (immediate || tooltip) open();
      else tooltipTimerRef.current = setTimeout(open, 160);
    },
    [collapsed, tooltip],
  );

  const tooltipProps = (id, label, { meta = "", kbd = "" } = {}) => ({
    "data-tooltip-id": id,
    "data-tooltip": label,
    "data-tooltip-meta": meta,
    "data-tooltip-kbd": kbd,
    "aria-describedby": tooltip?.targetId === id ? "mygist-tray-tooltip" : undefined,
    onPointerEnter: (event) => showTooltip(event.currentTarget, false),
    onPointerLeave: hideTooltip,
    onFocus: (event) => showTooltip(event.currentTarget, true),
    onBlur: hideTooltip,
  });

  const navItem = ({
    key,
    band = null,
    title,
    Icon,
    iconName,
    count = null,
    pendingCount: itemPending = 0,
    quarantinedCount: itemQuarantined = 0,
    tooltipMeta = "",
    trayLabel = "",
    accentVar = "--nav-icon-cobalt",
    isActive,
    hasBands = false,
  }) => {
    const trayBadge =
      itemQuarantined > 0
        ? {
            text: `!${itemQuarantined}`,
            tone: "destructive",
            label: `${itemQuarantined} quarantined`,
          }
        : count > 0
          ? {
              text: count > 99 ? "99+" : String(count),
              tone: key === "review" ? "clay" : "neutral",
              label:
                trayLabel ||
                (key === "review" ? `${count} waiting` : `${count} entries`),
            }
          : null;

    const hasMeta = Boolean(
      !collapsed && (count > 0 || itemPending > 0 || itemQuarantined > 0),
    );

    return (
      <li key={band ? `${key}:${band}` : key}>
        <button
          type="button"
          onClick={() => onNavigate(key, band)}
          aria-current={isActive ? "page" : undefined}
          aria-label={title}
          style={{ "--nav-accent": `var(${accentVar})` }}
          className={`${ITEM_CLASS} ${
            isActive ? "font-medium text-foreground" : "text-muted-foreground"
          }`}
          {...tooltipProps(band ? `${key}:${band}` : key, title, {
            meta: tooltipMeta,
          })}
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
          <span className="mygist-nav-icon flex h-4 w-4 shrink-0 items-center justify-center">
            <Icon
              size={16}
              weight="regular"
              data-pack-icon={iconName || packIconName(key)}
              className="h-4 w-4 shrink-0"
              style={isActive ? { color: `var(${accentVar})` } : undefined}
              aria-hidden="true"
            />
          </span>
          <span className="mygist-nav-label min-w-0 flex-1 truncate">{title}</span>
          {hasMeta && (
            <span className="mygist-nav-meta ml-auto flex shrink-0 items-center gap-1.5">
              {itemPending > 0 && (
                <span
                  aria-label={`${itemPending} waiting`}
                  className="font-mono text-[12px] font-medium leading-[1.3] text-muted-foreground tabular-nums"
                >
                  {itemPending}
                </span>
              )}
              {itemQuarantined > 0 && (
                <span
                  data-slot="rail-quarantine-tag"
                  aria-label={`${itemQuarantined} quarantined`}
                  className="inline-flex h-[19px] items-center rounded-sm border border-destructive-border bg-destructive-tint px-1.5 font-mono text-[11px] font-semibold leading-[1.3] text-destructive-ink tabular-nums"
                >
                  !{itemQuarantined}
                </span>
              )}
              {count > 0 && key !== "review" && (
                <span
                  aria-label={`${count} entries`}
                  className="font-mono text-[12px] leading-[1.3] text-muted-foreground tabular-nums"
                >
                  {count}
                </span>
              )}
            </span>
          )}
          {collapsed && trayBadge && (
            <span
              data-slot="tray-badge"
              aria-label={trayBadge.label}
              className={`mygist-tray-badge tone-${trayBadge.tone}`}
            >
              {trayBadge.text}
            </span>
          )}
        </button>
      </li>
    );
  };

  // Collapsed tray tooltip metadata mirrors the expanded counts.
  const reviewMeta = [
    pendingCount > 0 ? `${pendingCount} waiting` : null,
    quarantinedCount > 0 ? `${quarantinedCount} flagged` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <>
      <nav
        aria-label="Sections"
        data-guide="sections"
        data-slot="sidebar"
        data-collapsed={collapsed ? "true" : "false"}
        className="mygist-sidebar sticky top-[74px] hidden shrink-0 self-start md:flex md:flex-col"
      >
        <div className="mygist-sidebar-header">
          <span className="mygist-sidebar-title">Navigation</span>
          <button
            id="sidebar-collapse-btn"
            type="button"
            data-slot="sidebar-toggle"
            aria-expanded={!collapsed}
            aria-controls="mygist-sidebar-body"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            onClick={toggleCollapsed}
            className={`mygist-sidebar-toggle ${FOCUS_RING}`}
            {...tooltipProps("sidebar-toggle", collapsed ? "Expand sidebar" : "Collapse sidebar", {
              kbd: "[",
            })}
          >
            <SidebarSimpleIcon size={16} weight="regular" aria-hidden="true" />
          </button>
        </div>

        <div id="mygist-sidebar-body" className="mygist-sidebar-scroll">
          {/* Pillar 1: Workspace */}
          <div>
            <p className="mygist-pillar-label">Workspace</p>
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
                count: pendingCount,
                pendingCount,
                quarantinedCount,
                tooltipMeta: reviewMeta,
                trayLabel: quarantinedCount > 0 ? `${quarantinedCount} quarantined` : `${pendingCount} waiting`,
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

          <hr className="mygist-sidebar-divider" />

          {/* Pillar 2: Persona (collapsible manifest-driven sections) */}
          <div>
            <button
              type="button"
              onClick={() => setPersonaExpanded((v) => !v)}
              aria-expanded={personaExpanded}
              data-slot="rail-persona-toggle"
              className={`mygist-persona-toggle mygist-pillar-label mb-1 flex w-full items-center justify-between rounded-md px-2.5 py-1 text-left transition-colors hover:text-foreground ${FOCUS_RING}`}
            >
              <span>Persona</span>
              {personaExpanded ? (
                <CaretDownIcon size={12} weight="regular" aria-hidden="true" />
              ) : (
                <CaretRightIcon size={12} weight="regular" aria-hidden="true" />
              )}
            </button>

            {(collapsed || personaExpanded) && (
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
                          count: typeof count === "number" ? count : null,
                          tooltipMeta:
                            typeof count === "number" && count > 0
                              ? `${count} ${count === 1 ? "entry" : "entries"}`
                              : "",
                          accentVar: "--nav-icon-cobalt",
                          isActive,
                          hasBands,
                        })}
                        {!collapsed && isActive && bands.length > 0 && (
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
                  aria-label="Manage sections"
                  className={`mygist-nav-item mt-1.5 flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-[12.5px] leading-[1.3] text-muted-foreground transition-colors duration-fast ease-standard hover:bg-muted/60 hover:text-foreground ${FOCUS_RING}`}
                  {...tooltipProps("manage-sections", "Manage sections")}
                >
                  <span className="h-3.5 w-3.5 shrink-0" aria-hidden="true" data-caret-slot />
                  <span className="mygist-nav-icon flex h-4 w-4 shrink-0 items-center justify-center">
                    <SlidersHorizontalIcon size={14} weight="regular" className="shrink-0" aria-hidden="true" />
                  </span>
                  <span className="mygist-manage-sections-label">Manage sections</span>
                </button>
              </>
            )}
          </div>

          <hr className="mygist-sidebar-divider" />

          {/* Pillar 3: MCP Control */}
          <div>
            <p className="mygist-pillar-label">MCP Control</p>
            <ul className="space-y-0.5">
              {navItem({
                key: "mcp",
                band: "assistants",
                title: "Assistants",
                Icon: ASSISTANTS_ICON,
                iconName: "arrows-left-right",
                count: assistantCount,
                tooltipMeta: assistantCount > 0 ? `${assistantCount} connected` : "",
                trayLabel: `${assistantCount} connected`,
                accentVar: "--nav-icon-cobalt",
                isActive:
                  activeSection === "mcp" && (!activeBand || activeBand === "assistants"),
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
        </div>

        <div className="mygist-sidebar-footer">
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
        </div>
      </nav>

      {tooltip &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            id="mygist-tray-tooltip"
            role="tooltip"
            data-open="true"
            className="mygist-tray-tooltip"
            style={{ left: `${tooltip.left}px`, top: `${tooltip.top}px` }}
          >
            <span>{tooltip.label}</span>
            {tooltip.meta && (
              <span className="mygist-tray-tooltip-meta">· {tooltip.meta}</span>
            )}
            {tooltip.kbd && <kbd>{tooltip.kbd}</kbd>}
          </div>,
          document.body,
        )}
    </>
  );
}
