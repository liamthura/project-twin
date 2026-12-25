import { useState } from "react";
import { SlidersHorizontalIcon, UserIcon } from "@phosphor-icons/react";

import { FOCUS_RING } from "@/components/controls";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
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
} from "./packIcons";

export function MobileTabBar({
  packs = [],
  activeSection,
  activeBand,
  pendingCount = 0,
  quarantinedCount = 0,
  assistantCount = 0,
  sectionCounts = {},
  onNavigate,
}) {
  const [sheet, setSheet] = useState(null); // "persona" | "mcp" | null

  const isPersonaActive = packs.some((p) => p.key === activeSection);
  const isMcpActive = activeSection === "mcp" || activeSection === "settings";
  const hasReviewAlert = pendingCount > 0 || quarantinedCount > 0;

  const choose = (section, band = null) => {
    setSheet(null);
    onNavigate(section, band);
  };

  const tabClass = (active) =>
    `mygist-mobile-tab flex min-h-[56px] w-full flex-col items-center justify-center gap-1 rounded-none px-1 py-2 text-[11.5px] font-medium leading-[1.3] transition-colors ${FOCUS_RING} ${
      active ? "text-foreground" : "text-muted-foreground"
    }`;

  const sheetItemClass = (active) =>
    `mygist-nav-item flex min-h-[44px] w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm leading-[1.3] ${FOCUS_RING} ${
      active ? "font-medium text-foreground" : "text-muted-foreground"
    }`;

  return (
    <>
      <nav
        aria-label="Mobile navigation"
        data-mobile-tab-bar
        data-slot="mobile-tab-bar"
        className="mygist-mobile-tabs fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card md:hidden"
      >
        <div className="grid grid-cols-4">
          <button
            type="button"
            onClick={() => choose("overview", null)}
            aria-current={activeSection === "overview" ? "page" : undefined}
            style={{ "--mobile-tab-accent": "var(--nav-icon-cobalt)" }}
            className={tabClass(activeSection === "overview")}
          >
            <OVERVIEW_ICON
              size={20}
              weight="regular"
              style={activeSection === "overview" ? { color: "var(--nav-icon-cobalt)" } : undefined}
              aria-hidden="true"
            />
            <span>Overview</span>
          </button>

          <button
            type="button"
            onClick={() => choose("review", null)}
            aria-current={activeSection === "review" ? "page" : undefined}
            aria-label={
              quarantinedCount > 0
                ? `Review, ${pendingCount} waiting, ${quarantinedCount} quarantined`
                : pendingCount > 0
                  ? `Review, ${pendingCount} waiting`
                  : "Review"
            }
            style={{ "--mobile-tab-accent": "var(--nav-icon-clay)" }}
            className={tabClass(activeSection === "review")}
          >
            <span className="relative inline-flex">
              <REVIEW_ICON
                size={20}
                weight="regular"
                style={activeSection === "review" ? { color: "var(--nav-icon-clay)" } : undefined}
                aria-hidden="true"
              />
              {hasReviewAlert && (
                <span
                  data-slot="mobile-review-dot"
                  aria-hidden="true"
                  className={`absolute -right-1.5 -top-0.5 h-1.5 w-1.5 rounded-full ${
                    quarantinedCount > 0 ? "bg-destructive" : "bg-clay"
                  }`}
                />
              )}
            </span>
            <span>Review</span>
          </button>

          <button
            type="button"
            onClick={() => setSheet("persona")}
            aria-current={isPersonaActive ? "page" : undefined}
            aria-expanded={sheet === "persona"}
            style={{ "--mobile-tab-accent": "var(--nav-icon-cobalt)" }}
            className={tabClass(isPersonaActive)}
          >
            <UserIcon
              size={20}
              weight="regular"
              style={isPersonaActive ? { color: "var(--nav-icon-cobalt)" } : undefined}
              aria-hidden="true"
            />
            <span>Persona</span>
          </button>

          <button
            type="button"
            onClick={() => setSheet("mcp")}
            aria-current={isMcpActive ? "page" : undefined}
            aria-expanded={sheet === "mcp"}
            style={{ "--mobile-tab-accent": "var(--nav-icon-verdigris)" }}
            className={tabClass(isMcpActive)}
          >
            <ASSISTANTS_ICON
              size={20}
              weight="regular"
              style={isMcpActive ? { color: "var(--nav-icon-cobalt)" } : undefined}
              aria-hidden="true"
            />
            <span>MCP</span>
          </button>
        </div>
      </nav>

      {/* Persona Section Picker Sheet */}
      <Sheet open={sheet === "persona"} onOpenChange={(open) => !open && setSheet(null)}>
        <SheetContent side="bottom" className="max-h-[78dvh] overflow-y-auto px-4 pb-6 pt-5">
          <SheetHeader className="mb-3 pr-10 text-left">
            <SheetTitle>Persona sections</SheetTitle>
            <SheetDescription>Jump to any section of your persona.</SheetDescription>
          </SheetHeader>
          <ul className="space-y-1">
            {packs.map((pack) => {
              const Icon = packIcon(pack.key);
              const isActive = activeSection === pack.key;
              const bands = isActive ? outline(pack) : [];
              const count = sectionCounts[pack.key];
              return (
                <li key={pack.key}>
                  <button
                    type="button"
                    onClick={() => choose(pack.key, null)}
                    aria-current={isActive ? "page" : undefined}
                    style={{ "--nav-accent": "var(--nav-icon-cobalt)" }}
                    className={sheetItemClass(isActive)}
                  >
                    <Icon size={18} weight="regular" className="shrink-0" aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate">{pack.title}</span>
                    {typeof count === "number" && count > 0 && (
                      <span className="font-mono text-xs text-muted-foreground tabular-nums">
                        {count}
                      </span>
                    )}
                  </button>
                  {bands.length > 0 && (
                    <ul className="ml-6 mt-1 space-y-1 border-l border-border pl-3">
                      {bands.map((band) => (
                        <li key={band.id}>
                          <button
                            type="button"
                            onClick={() => choose(pack.key, band.id)}
                            aria-current={band.id === activeBand ? "true" : undefined}
                            className={`flex min-h-[44px] w-full items-center rounded-md px-2.5 text-left text-[13.5px] ${FOCUS_RING} ${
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
                  )}
                </li>
              );
            })}
          </ul>
          <hr className="my-3 border-border" />
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => choose("history", null)}
              aria-current={activeSection === "history" ? "page" : undefined}
              className={sheetItemClass(activeSection === "history")}
            >
              <HISTORY_ICON size={18} weight="regular" className="shrink-0" aria-hidden="true" />
              <span>Time Machine</span>
            </button>
            <button
              type="button"
              onClick={() => choose("settings", "sections")}
              className={sheetItemClass(false)}
            >
              <SlidersHorizontalIcon size={18} weight="regular" className="shrink-0" aria-hidden="true" />
              <span>Manage sections</span>
            </button>
          </div>
        </SheetContent>
      </Sheet>

      {/* MCP Control Picker Sheet */}
      <Sheet open={sheet === "mcp"} onOpenChange={(open) => !open && setSheet(null)}>
        <SheetContent side="bottom" className="max-h-[78dvh] overflow-y-auto px-4 pb-6 pt-5">
          <SheetHeader className="mb-3 pr-10 text-left">
            <SheetTitle>MCP Control Room</SheetTitle>
            <SheetDescription>Assistants, skills, cards, and data boundaries.</SheetDescription>
          </SheetHeader>
          <ul className="space-y-1">
            <li>
              <button
                type="button"
                onClick={() => choose("mcp", "assistants")}
                aria-current={
                  activeSection === "mcp" && (!activeBand || activeBand === "assistants")
                    ? "page"
                    : undefined
                }
                style={{ "--nav-accent": "var(--nav-icon-cobalt)" }}
                className={sheetItemClass(
                  activeSection === "mcp" && (!activeBand || activeBand === "assistants"),
                )}
              >
                <ASSISTANTS_ICON size={18} weight="regular" className="shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">Assistants</span>
                {assistantCount > 0 && (
                  <span className="font-mono text-xs text-muted-foreground tabular-nums">
                    {assistantCount}
                  </span>
                )}
              </button>
            </li>
            <li>
              <button
                type="button"
                onClick={() => choose("mcp", "portability")}
                aria-current={
                  activeSection === "mcp" && activeBand === "portability" ? "page" : undefined
                }
                style={{ "--nav-accent": "var(--nav-icon-cobalt)" }}
                className={sheetItemClass(activeSection === "mcp" && activeBand === "portability")}
              >
                <PORTABILITY_ICON size={18} weight="regular" className="shrink-0" aria-hidden="true" />
                <span>Skills &amp; Cards</span>
              </button>
            </li>
            <li>
              <button
                type="button"
                onClick={() => choose("mcp", "trust")}
                aria-current={activeSection === "mcp" && activeBand === "trust" ? "page" : undefined}
                style={{ "--nav-accent": "var(--nav-icon-verdigris)" }}
                className={sheetItemClass(activeSection === "mcp" && activeBand === "trust")}
              >
                <TRUST_ICON size={18} weight="regular" className="shrink-0" aria-hidden="true" />
                <span>Trust &amp; Privacy</span>
              </button>
            </li>
            <li>
              <button
                type="button"
                onClick={() => choose("history", null)}
                aria-current={activeSection === "history" ? "page" : undefined}
                style={{ "--nav-accent": "var(--nav-icon-cobalt)" }}
                className={sheetItemClass(activeSection === "history")}
              >
                <HISTORY_ICON size={18} weight="regular" className="shrink-0" aria-hidden="true" />
                <span>Time Machine</span>
              </button>
            </li>
          </ul>
          <hr className="my-3 border-border" />
          <button
            type="button"
            onClick={() => choose("settings", "account")}
            aria-current={activeSection === "settings" ? "page" : undefined}
            className={sheetItemClass(activeSection === "settings")}
          >
            <SETTINGS_ICON size={18} weight="regular" className="shrink-0" aria-hidden="true" />
            <span>Settings</span>
          </button>
        </SheetContent>
      </Sheet>
    </>
  );
}
